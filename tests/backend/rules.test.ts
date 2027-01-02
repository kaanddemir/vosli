import { describe, expect, inject, it } from 'vitest';
import { identityKey } from '../../src/core/identity';
import { articlesOf, LEARNING_LANGUAGES } from '../../src/core/languages/capabilities';
import { SCHEDULER_VERSION } from '../../src/core/scheduling/fsrs';
import { linkErrors, recordErrors, type Row } from '../../src/data/backupRules';
import { keyOf, SYNC_TABLES, SYNCED_SETTINGS, type SyncTable } from '../../src/data/sync/records';
import { randomOf } from '../support/syncDevices';
import { admin } from './local';

const local = inject('backend');
const NOW = Date.UTC(2026, 11, 31);
const DAY = 86_400_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What the device says of a record, by its own rules. */
function here(table: SyncTable, record: Row): string | null {
  const tables = (rows: Row[]) => Object.fromEntries(SYNC_TABLES.map((name) => [name, name === table ? rows : []]));
  const [error] = recordErrors(tables([record]));
  if (error) return error.code === 'too_large' ? 'too_large' : 'invalid';
  if (table === 'meta' && !(SYNCED_SETTINGS.has(record.key as string) && 'value' in record)) return 'invalid';
  if (table === 'words') {
    if (linkErrors({ ...tables([record]) } as never).length) return 'invalid';
    if (record.identityKey !== identityKey(record.term as string, record.article as string | null, record.senseTag as string | null)) return 'invalid';
    if ((record.updatedAt as number) > NOW + DAY) return 'future';
  }
  return table === 'reviewLogs' && (record.at as number) > NOW + DAY ? 'future' : null;
}

async function compare(cases: { table: SyncTable; record: Row }[]): Promise<string[]> {
  // As it crosses the network: undefined is gone.
  const sent = cases.map(({ table, record }) => ({ table, record: JSON.parse(JSON.stringify(record)) as Row }));
  const answer = await admin(local, `select json_agg(json_build_array(vosli.problem_of(c ->> 'table', c -> 'record', ${NOW}), vosli.key_of(c ->> 'table', c -> 'record')) order by at) from jsonb_array_elements($json$${JSON.stringify(sent)}$json$::jsonb) with ordinality e (c, at)`);
  const there = JSON.parse(answer) as [string | null, string][];
  return sent.flatMap(({ table, record }, at) => {
    const mine = here(table, record);
    const [problem, key] = there[at]!;
    if (problem !== mine) return [`${table} ${JSON.stringify(record).slice(0, 300)}: here ${mine}, there ${problem}`];
    return mine === null && key !== keyOf(table, record as never) ? [`${table} is named ${key}`] : [];
  });
}

const wordOf = (term: string, more: Row = {}): Row => {
  const word: Row = { id: id(1), language: 'de', term, article: null, pos: 'other', plural: null, meanings: ['x'], senseTag: null, favoritedAt: null, createdAt: 1, updatedAt: 2, ...more };
  return { identityKey: identityKey(word.term as string, word.article as string | null, word.senseTag as string | null), ...word };
};
const VALID: { table: SyncTable; record: Row }[] = [
  { table: 'words', record: wordOf('Apfel', { article: 'der', pos: 'noun', plural: 'Äpfel', meanings: ['elma', 'apple'], senseTag: 'fruit', favoritedAt: 5 }) },
  { table: 'words', record: wordOf('hand', { language: 'en', meanings: [] }) },
  { table: 'cards', record: { wordId: id(1), track: 'to_word', schedulerVersion: SCHEDULER_VERSION, fsrs: { stability: 2.3065, difficulty: 2.11810397, state: 1, learningStep: 1, dueAt: NOW, lastReviewAt: NOW, lastReviewDay: NOW / DAY } } },
  { table: 'cards', record: { wordId: id(1), track: 'article', schedulerVersion: 'later', fsrs: { stability: 0, difficulty: 0, state: 0, learningStep: 0, dueAt: NOW, lastReviewAt: null, lastReviewDay: null } } },
  { table: 'reviewLogs', record: { id: id(2), mode: 'scheduled', wordId: id(1), track: 'to_word', at: NOW, result: 'typo', grade: 'hard', day: NOW / DAY, wasNew: true, hinted: true, retry: true, schedulerVersion: SCHEDULER_VERSION } },
  { table: 'reviewLogs', record: { id: id(2), mode: 'practice', wordId: id(1), track: 'to_word', at: NOW, result: 'correct' } },
  { table: 'reviewLogs', record: { id: id(2), mode: 'reset', wordId: id(1), track: 'to_word', at: NOW } },
  { table: 'collections', record: { id: id(3), language: 'other', kind: 'custom', name: 'Zor', position: 0, sourceId: null, createdAt: 1 } },
  { table: 'collections', record: { id: id(3), language: 'de', kind: 'pdf', name: 'a.pdf', position: 2, sourceId: id(4), createdAt: 1 } },
  { table: 'collectionMembers', record: { collectionId: id(3), wordId: id(1), addedAt: 1 } },
  { table: 'sources', record: { id: id(4), language: 'en', fileName: '', fileHash: '', importedAt: 0 } },
  { table: 'importRows', record: { sourceId: id(4), page: 0, rowIndex: 3, wordId: id(1) } },
  { table: 'importRows', record: { sourceId: id(4), page: 1, rowIndex: 3, wordId: id(1), extracted: { term: '', article: 'der', meaning: 'x' } } },
  { table: 'meta', record: { key: 'dailyGoal', value: 'steady' } },
  { table: 'meta', record: { key: 'goalHistory', value: [{ at: 1, day: 1, goal: 'light' }] } },
  { table: 'meta', record: { key: 'dictionaryDismissals', value: ['a|b'] } },
];

describe('the database and the device', () => {
  it('know the same languages and articles', async () => {
    const there = JSON.parse(await admin(local, `select json_build_array(${[...LEARNING_LANGUAGES, 'fr', ''].map((language) => `vosli.articles_of('${language}')`).join(', ')})`)) as unknown;
    expect(there).toEqual([...LEARNING_LANGUAGES.map((language) => [...articlesOf(language)]), null, null]);
  });

  it('take the same records', async () => {
    expect(VALID.map(({ table, record }) => here(table, record))).toEqual(VALID.map(() => null));
    expect(await compare(VALID)).toEqual([]);
  });

  it('refuse the same ones, whatever is put into any field', { timeout: 60_000 }, async () => {
    const NASTY: unknown[] = [undefined, null, '', ' ', '\u00a0\ufeff', 'x', 'der', 'DER', id(9), id(9).toUpperCase(), 0, -1, 1, 1.5, 2, 3, 4, 0.0005, 36_500, 36_501, 11, 2 ** 31 - 1, 2 ** 31, NOW + DAY, NOW + DAY + 1, 253402300799999, 253402300800000, 1e300, true, false, [], ['x'], [' '], [1], [null], {}, { at: 1.5 }, [{ at: 1.5 }], [{ at: 'x' }], 'en', 'fr', 'custom', 'pdf', 'reset', 'practice', 'scheduled', 'noun', 'article', 'good', 'x'.repeat(200), 'x'.repeat(201), '😀'.repeat(101), 'ä'.repeat(2000), 'ä'.repeat(2001), 'e\u0301'.repeat(2000), '😀'.repeat(1001), '\u1112\u1161\u11ab'.repeat(2000)];
    const cases = VALID.flatMap(({ table, record }) => {
      const nested = table === 'cards' ? 'fsrs' : 'extracted';
      const fields = [...Object.keys(record), 'user_id', ...(table === 'reviewLogs' ? ['grade', 'day', 'hinted', 'wasNew', 'result'] : [])];
      return [
        ...fields.flatMap((field) => NASTY.map((value) => ({ table, record: { ...record, [field]: value } }))),
        ...(record[nested] ? [...Object.keys(record[nested]), 'more'].flatMap((field) => NASTY.map((value) => ({ table, record: { ...record, [nested]: { ...(record[nested] as Row), [field]: value } } }))) : []),
      ];
    });
    expect(cases.length).toBeGreaterThan(5000);
    expect((await compare(cases)).slice(0, 10)).toEqual([]);
  });

  it('read an identity the same, in any script and with any space', async () => {
    const PARTS = ['Was', '?', '!', ' ', '  ', '\u00a0', '\u2003', '\u3000', '\ufeff', '\u200b', '\u0085', '\t', '\n', '|', 'ß', 'ü', 'u\u0308', 'İ', 'ı', '각', '\u1100\u1161\u11a8', 'क\u093c', '\u0958', 'שׁ', '\ufb2a', 'أ', '\u0627\u0654', '日本', 'が', 'か\u3099', '😀', '👨‍👩‍👧', 'ﬁ', 'Å', '\u212b', '\\', '"', "'", '\u007f', '\u0001', 'Ω', '\u2126', '\u1e9b\u0323'];
    const random = randomOf(7);
    const text = () => Array.from({ length: 1 + Math.floor(random() * 5) }, () => PARTS[Math.floor(random() * PARTS.length)]!).join('');
    const cases = Array.from({ length: 4000 }, () => ({ table: 'words' as const, record: wordOf(text(), { article: random() < 0.3 ? 'die' : null, senseTag: random() < 0.4 ? text() : random() < 0.1 ? '' : null, plural: random() < 0.3 ? text() : null, meanings: [text(), text()] }) }));
    expect((await compare(cases)).slice(0, 10)).toEqual([]);
    expect(cases.filter(({ record }) => here('words', record) === null).length).toBeGreaterThan(1000);
  });

  it('measure a word the same, to the byte', async () => {
    const cases = ['x', 'ü', '😀', '"', '\u0001', '日'].flatMap((letter) => {
      const size = (word: Row) => new TextEncoder().encode(JSON.stringify([word.identityKey, word.term, word.plural, word.senseTag, word.meanings])).length;
      const each = new TextEncoder().encode(JSON.stringify(letter)).length - 2;
      const full = (extra: number) => {
        const meanings: string[] = [];
        for (;;) {
          const room = 65_024 + extra - size(wordOf('w', { meanings: [...meanings, ''] }));
          const count = Math.min(Math.floor(room / each), Math.floor(1990 / letter.length));
          if (count < 1) return wordOf('w', { meanings, plural: 'p'.repeat(Math.max(0, 65_024 + extra - size(wordOf('w', { meanings })) + 2)) });
          meanings.push(letter.repeat(count));
        }
      };
      return [-1, 0, 1, 2].map((extra) => ({ table: 'words' as const, record: full(extra) }));
    });
    expect(new Set(cases.map(({ record }) => here('words', record)))).toEqual(new Set([null, 'too_large']));
    expect(await compare([...cases, { table: 'words', record: wordOf('w', { meanings: Array(1000).fill('x') }) }, { table: 'words', record: wordOf('w', { meanings: Array(1001).fill('x') }) }])).toEqual([]);
  });
});
