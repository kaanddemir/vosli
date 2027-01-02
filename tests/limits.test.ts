import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { blankDraft, keepsExtracted, reviewRows, type ImportDraft } from '../src/core/importReview';
import { isStorableText, isStorableWord, startOf, textLength } from '../src/core/limits';
import { MeaningSet, newMeanings, sameMeaning, splitMeanings } from '../src/core/meanings';
import { isTooMuchText, MAX_IMPORT_BYTES } from '../src/core/tabular';
import { checkDraft, type DraftText } from '../src/core/vocabulary';
import { createBackup, parseBackup, restoreBackup, type BackupFile } from '../src/data/backup';
import { cleanCollectionName, createCustomCollection, liveNameProblem } from '../src/data/collections';
import { isStorageFull, openDatabase, type AppDatabase } from '../src/data/db';
import { commitImport, linkEarlierRows } from '../src/data/importCommit';
import { addWord, insertWord, setFavorite, updateWord, WordTooLargeError } from '../src/data/words';
import { collectionNameOf } from '../src/pdf/importPdf';
import { makeWord, T0 } from './support/fixtures';
import { uuid } from './support/ids';
import { seedLibrary } from './support/seed';

const opened: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: `limits-${Math.random()}` });
  opened.push(db);
  return db;
}
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

const text = (over: Partial<DraftText> = {}): DraftText => ({ term: 'Haus', article: 'das', meaning: 'ev', plural: '', ...over });
const check = (over: Partial<DraftText>, before?: DraftText) => checkDraft(text(over), 'de', before);
const many = (count: number, make = (i: number) => `anlam ${i}`) => Array.from({ length: count }, (_, i) => make(i));

describe('what may be written', () => {
  it.each(['term', 'plural', 'meaning'] as const)('takes 300 characters in %s and names the field above that', (field) => {
    expect(check({ [field]: 'x'.repeat(299) })).toEqual([]);
    expect(check({ [field]: 'x'.repeat(300) })).toEqual([]);
    expect(check({ [field]: 'x'.repeat(301) })).toEqual([{ field, error: 'too_long', length: 301 }]);
  });

  it('measures each meaning by itself, never their sum', () => {
    expect(check({ meaning: many(40, (i) => `${i} ${'y'.repeat(290)}`).join(', ') })).toEqual([]);
    expect(check({ meaning: `kısa, ${'y'.repeat(320)}, ${'z'.repeat(310)}` })).toEqual([{ field: 'meaning', error: 'too_long', length: 320 }]);
  });

  it('counts after NFC, without the spaces around', () => {
    expect(check({ term: `  ${'u\u0308'.repeat(300)}  ` })).toEqual([]);
    expect(check({ term: 'u\u0308'.repeat(301) })).toEqual([{ field: 'term', error: 'too_long', length: 301 }]);
  });

  it.each([
    ['Chinese', '漢'.repeat(300)],
    ['rare Chinese, two units each', '𠀀'.repeat(150)],
    ['pointed Hebrew', 'שָׁ'.repeat(75)],
    ['pointed Arabic', 'كِ'.repeat(150)],
    ['Hindi', 'क्षि'.repeat(75)],
    ['emoji of a family', '👨‍👩‍👧‍👦'.repeat(27)],
  ])('takes %s, and PostgreSQL never counts more', (_, term) => {
    expect(checkDraft({ term, article: '', meaning: term, plural: '' }, 'other')).toEqual([]);
    expect([...term.normalize('NFC')].length).toBeLessThanOrEqual(textLength(term));
  });

  it('names the field that cannot be read', () => {
    expect(check({ meaning: 'e\ufffdv' })).toEqual([{ field: 'meaning', error: 'unreadable' }]);
    expect(check({ plural: 'H\ufffd' })).toEqual([{ field: 'plural', error: 'unreadable' }]);
  });

  it('leaves a longer stored text alone until it is changed', () => {
    const long = 'x'.repeat(1500);
    const before = text({ term: long, plural: long, meaning: `${'a'.repeat(900)}, ev` });
    expect(checkDraft({ ...before, article: 'der' }, 'de', before)).toEqual([]);
    expect(checkDraft({ ...before, meaning: `${before.meaning}, konut` }, 'de', before)).toEqual([]);
    expect(checkDraft({ ...before, term: `${long}y` }, 'de', before)).toEqual([{ field: 'term', error: 'too_long', length: 1501 }]);
    expect(checkDraft({ ...before, meaning: `${before.meaning}, ${'b'.repeat(301)}` }, 'de', before)).toEqual([{ field: 'meaning', error: 'too_long', length: 301 }]);
  });

  it('says that more meanings than a word can hold do not fit', () => {
    expect(check({ meaning: many(1000).join(', ') })).toEqual([]);
    expect(check({ meaning: many(1001).join(', ') })).toEqual([{ field: 'meaning', error: 'too_large' }]);
  });
});

describe('meanings', () => {
  /** The rule as it was first written: each one against all before it. */
  const slowly = (known: readonly string[], added: readonly string[]) => {
    const fresh: string[] = [];
    for (const one of added) if (![...known, ...fresh].some((other) => sameMeaning(other, one))) fresh.push(one);
    return fresh;
  };

  it('are told apart as one by one comparison tells them', () => {
    const forms = ['Idea', 'idea', 'ıdea', 'IDEA', 'İdea', 'IT', 'it', 'ıt', 'İt', 'It', 'kir', 'kır', 'KIR', 'Kir', 'Kır', 'Ispanak', 'ıspanak', 'ispanak', 'Big Idea', 'big idea', 'Big idea', 'çiçek', 'c\u0327ic\u0327ek', 'ÇİÇEK', ' ev ', 'ev', 'Ev', 'straße', 'STRASSE', '猫', 'año', 'ano'];
    let seed = 7;
    const pick = () => forms[(seed = (seed * 48271) % 2147483647) % forms.length]!;
    for (let round = 0; round < 500; round++) {
      const known = Array.from({ length: round % 7 }, pick);
      const added = Array.from({ length: 1 + (round % 23) }, pick);
      expect(newMeanings(known, added)).toEqual(slowly(known, added));
      expect(added.map((one) => new MeaningSet(known).has(one))).toEqual(added.map((one) => known.some((other) => sameMeaning(other, one))));
    }
  });

  it('are split in time that grows with the text, not with its square', () => {
    const time = (count: number) => {
      const line = many(count).join(',');
      const start = performance.now();
      expect(splitMeanings(line, 'de')).toHaveLength(count);
      return performance.now() - start;
    };
    time(1000);
    // The old way took close to a minute for 8,000. The bound is wide, for a busy machine.
    expect(time(8000)).toBeLessThan(2000);
  });
});

describe('what a record may hold', () => {
  const word = (over = {}) => ({ ...makeWord('w', 'Haus', 'das', 'ev'), ...over });

  it('is 2,000 characters of text, 1,000 meanings and 64 KB', () => {
    for (const field of ['term', 'plural', 'senseTag']) {
      expect(isStorableWord(word({ [field]: 'x'.repeat(2000) })), field).toBe(true);
      expect(isStorableWord(word({ [field]: 'x'.repeat(2001) })), field).toBe(false);
    }
    expect(isStorableWord(word({ meanings: ['x'.repeat(2000)] }))).toBe(true);
    expect(isStorableWord(word({ meanings: ['x'.repeat(2001)] }))).toBe(false);
    expect(isStorableWord(word({ meanings: [] }))).toBe(true);
    expect(isStorableWord(word({ meanings: many(1000) }))).toBe(true);
    expect(isStorableWord(word({ meanings: many(1001) }))).toBe(false);
    expect(isStorableText('u\u0308'.repeat(2000))).toBe(true);
    // 32 meanings of 2,000 letters are 64,000 bytes; in Chinese they are three times that.
    expect(isStorableWord(word({ meanings: many(32, (i) => `${i}`.padEnd(2000, 'x')) }))).toBe(true);
    expect(isStorableWord(word({ meanings: many(33, (i) => `${i}`.padEnd(2000, 'x')) }))).toBe(false);
    expect(isStorableWord(word({ meanings: many(11, (i) => `${i}`.padEnd(2000, '漢')) }))).toBe(false);
  });

  it('is never more than 64 KB as a whole record, favorite or not', async () => {
    const db = await fresh();
    const sized = (length: number) => word({ id: uuid('w'), favoritedAt: null, meanings: [...many(32, (i) => `${i}`.padEnd(2000, 'x')), 'y'.repeat(length)] });
    let length = 0;
    while (isStorableWord(sized(length + 1))) length++;
    await db.words.add(sized(length));
    await setFavorite(db, uuid('w'), true, 253_402_300_799_999);
    expect(new TextEncoder().encode(JSON.stringify(await db.words.get(uuid('w')))).length).toBeLessThanOrEqual(64 * 1024);
  });

  it('is asked of every writer, and nothing is written in part', async () => {
    const db = await fresh();
    const { id } = await insertWord(db, { term: 'Bank', article: 'die', meanings: ['banka', ...many(999)], plural: null }, T0, 'de');
    const before = await createBackup(db, T0);
    const refused = [
      insertWord(db, { term: 'x'.repeat(2001), article: null, meanings: ['a'], plural: null }, T0, 'de'),
      insertWord(db, { term: 'Haus', article: 'das', meanings: many(1001), plural: null }, T0, 'de'),
      updateWord(db, id, { term: 'Bank', article: 'die', meanings: many(1001), plural: null }, T0),
      updateWord(db, id, { term: 'Bank', article: 'die', meanings: ['banka'], plural: 'x'.repeat(2001) }, T0),
      addWord(db, { term: 'Bank', article: 'die', meanings: ['banka', 'yeni'], plural: null }, id, [], T0, 'de'),
      commitImport(db, { source: { language: 'de', fileName: 'a.csv', fileHash: 'h' }, drafts: [blankDraft('1', 0, { term: 'Neu', meaning: 'yeni' }), blankDraft('2', 1, { term: 'Bank', article: 'die', meaning: 'banka, yeni' })], target: { kind: 'new_collection', name: 'Liste' } }, T0),
    ];
    for (const attempt of refused) await expect(attempt).rejects.toBeInstanceOf(WordTooLargeError);
    expect(await createBackup(db, T0)).toEqual(before);
  });

  it('keeps a stored word with long joined meanings editable', async () => {
    const db = await fresh();
    const long = [`${'a'.repeat(280)} 1`, `${'b'.repeat(280)} 2`];
    const { id } = await insertWord(db, { term: 'See', article: 'der', meanings: ['göl'], plural: null }, T0, 'de');
    await addWord(db, { term: 'See', article: 'der', meanings: ['göl', ...long], plural: null }, id, [], T0, 'de');
    const before = text({ term: 'See', article: 'der', meaning: ['göl', ...long].join(', ') });
    expect(checkDraft({ ...before, article: 'die' }, 'de', before)).toEqual([]);
    expect((await updateWord(db, id, { term: 'See', article: 'die', meanings: splitMeanings(before.meaning, 'de'), plural: null }, T0)).meanings).toEqual(['göl', ...long]);
  });
});

describe('an import', () => {
  const source = { language: 'de' as const, fileName: 'a.csv', fileHash: 'h' };
  const corrected = (length: number): ImportDraft => ({ ...blankDraft('1', 3, { term: 'Haus', article: 'das', meaning: 'e'.repeat(length) }), meaning: 'ev', edited: true });

  it('keeps what the source said up to 2,000 characters, and stores nothing of a longer cell', async () => {
    for (const [length, kept] of [[2000, true], [2001, false], [5_000_000, false]] as const) {
      const db = await fresh();
      const draft = corrected(length);
      expect(keepsExtracted(draft)).toBe(kept);
      expect(await commitImport(db, { source, drafts: [draft], target: { kind: 'none' } }, T0)).toMatchObject({ created: 1 });
      const [row] = await db.importRows.toArray();
      expect('extracted' in row!).toBe(kept);
      expect(JSON.stringify(await createBackup(db, T0)).length).toBeLessThan(5000);
      // The row a longer cell came from is asked about again, never tied to a word by a guess.
      const again = await linkEarlierRows(db, row!.sourceId, [{ ...draft, edited: false }]);
      expect(again[0]!.linked !== null).toBe(kept);
    }
  });

  it('reports a cell larger than any record without taking it apart', () => {
    const start = performance.now();
    const [row] = reviewRows([blankDraft('1', 0, { term: 'Haus', article: 'das', meaning: 'a,'.repeat(2_500_000) })], [], 'de');
    expect(row!.status).toEqual({ kind: 'invalid', errors: ['too_large'] });
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('finds the words of rows answered before, whatever their number', () => {
    const stored = many(3000, (i) => `Wort${i}`).map((term, i) => ({ ref: `w${i}`, term, article: 'der', meanings: ['a'] }));
    const drafts = stored.map((entry, i) => ({ ...blankDraft(`${i}`, i, { term: 'anders', meaning: 'b' }), linked: entry.ref }));
    const rows = reviewRows([...drafts, { ...blankDraft('gone', 9999, { term: 'Neu', meaning: 'yeni' }), linked: 'gone' }], stored, 'de');
    expect(rows.slice(0, -1).every((row, i) => row.term === `Wort${i}` && row.status.kind === 'existing')).toBe(true);
    expect(rows.at(-1)!.status).toEqual({ kind: 'new' });
  });

  it('measures pasted text as a file of it would be', () => {
    expect(isTooMuchText('x'.repeat(MAX_IMPORT_BYTES))).toBe(false);
    expect(isTooMuchText('x'.repeat(MAX_IMPORT_BYTES + 1))).toBe(true);
    expect(isTooMuchText('ş'.repeat(MAX_IMPORT_BYTES / 2))).toBe(false);
    expect(isTooMuchText('ş'.repeat(MAX_IMPORT_BYTES / 2 + 1))).toBe(true);
  });
});

describe('names of collections', () => {
  it('take 80 characters and are refused, never cut, above that', async () => {
    const db = await fresh();
    expect(cleanCollectionName('ü'.repeat(80))).toBe('ü'.repeat(80));
    expect(liveNameProblem('u\u0308'.repeat(80))).toBe(null);
    expect(liveNameProblem('ü'.repeat(81))).toBe('too_long');
    expect(liveNameProblem('')).toBe(null);
    await expect(createCustomCollection(db, 'ü'.repeat(81), T0, 'de')).rejects.toMatchObject({ problem: 'too_long' });
    expect(await db.collections.count()).toBe(0);
  });

  it('suggested from a file end before a character, not inside one', () => {
    expect(collectionNameOf(`${'a'.repeat(79)}😀 test.pdf`)).toBe('a'.repeat(79));
    expect(collectionNameOf(`${'a'.repeat(75)}👨‍👩‍👧‍👦.pdf`)).toBe('a'.repeat(75));
    expect(startOf(`${'a'.repeat(79)}क्षि`, 80)).toBe('a'.repeat(79));
    // macOS hands over names taken apart.
    expect(collectionNameOf(`${'u\u0308'.repeat(80)}.pdf`)).toBe('ü'.repeat(80));
  });
});

describe('a backup', () => {
  const seeded = async (): Promise<BackupFile> => {
    const db = await fresh();
    await seedLibrary(db);
    return createBackup(db, T0);
  };
  const errorsOf = (backup: unknown) => {
    const parsed = parseBackup(JSON.stringify(backup));
    return parsed.ok ? [] : parsed.errors.map((error) => error.code);
  };
  type Tables = BackupFile['tables'];

  it.each<[string, (tables: Tables) => unknown, string]>([
    ['a word with a field it does not know', (t) => (t.words[0]!.note = 'x'), 'unknown_field'],
    ['a card with one', (t) => (t.cards[0]!.note = 'x'), 'unknown_field'],
    ['a collection with one', (t) => (t.collections[0]!.color = 'red'), 'unknown_field'],
    ['a member with one', (t) => (t.collectionMembers[0]!.note = 'x'), 'unknown_field'],
    ['a source with one', (t) => (t.sources[0]!.size = 1), 'unknown_field'],
    ['an import row with one', (t) => (t.importRows[0]!.note = 'x'), 'unknown_field'],
    ['a remembered correction with one', (t) => (t.importRows[0]!.extracted = { term: 'a', article: '', meaning: '', plural: '' }), 'unknown_field'],
    ['a setting it does not know', (t) => t.meta.push({ key: 'somethingElse', value: 'x'.repeat(5000) }), 'unknown_field'],
    ['a setting with a field it does not know', (t) => (t.meta[0]!.note = 'x'), 'unknown_field'],
    ['a table it does not know', (t) => ((t as Record<string, unknown>).notes = []), 'unknown_field'],
    ['a word of 2,001 characters', (t) => (t.words[0]!.term = 'x'.repeat(2001)), 'too_large'],
    ['a plural of 2,001 characters', (t) => (t.words[0]!.plural = 'x'.repeat(2001)), 'too_large'],
    ['a sense of 2,001 characters', (t) => (t.words[0]!.senseTag = 'x'.repeat(2001)), 'too_large'],
    ['a meaning of 2,001 characters', (t) => (t.words[0]!.meanings = ['x'.repeat(2001)]), 'too_large'],
    ['1,001 meanings', (t) => (t.words[0]!.meanings = many(1001)), 'too_large'],
    ['a word of more than 64 KB', (t) => (t.words[0]!.meanings = many(40, (i) => `${i}`.padEnd(2000, 'x'))), 'too_large'],
    ['a collection name of 2,001 characters', (t) => (t.collections[0]!.name = 'x'.repeat(2001)), 'too_large'],
    ['a file name of 2,001 characters', (t) => (t.sources[0]!.fileName = 'x'.repeat(2001)), 'too_large'],
    ['a source cell of 2,001 characters', (t) => (t.importRows[0]!.extracted = { term: 'x'.repeat(2001), article: '', meaning: '' }), 'too_large'],
    ['a meaning of spaces', (t) => (t.words[0]!.meanings = ['ev', ' ']), 'invalid_record'],
    ['a collection without a name', (t) => (t.collections[0]!.name = ' '), 'invalid_record'],
  ])('is refused whole with %s, and the device keeps what it had', async (_, damage, code) => {
    const backup = await seeded();
    damage(backup.tables);
    expect(errorsOf(backup)).toEqual([code]);
  });

  it('is refused with an unknown field of its own', async () => {
    expect(errorsOf({ ...(await seeded()), note: 'x' })).toEqual(['unknown_field']);
  });

  it('is taken at every limit, with every setting the app writes, and says how far it is', async () => {
    const backup = await seeded();
    const { words, collections, sources, importRows, meta } = backup.tables;
    Object.assign(words[0]!, { term: 'x'.repeat(2000), plural: 'x'.repeat(2000), senseTag: 'x'.repeat(2000), meanings: ['x'.repeat(2000)] });
    words[1]!.meanings = [];
    words[2]!.meanings = many(1000);
    collections[0]!.name = 'x'.repeat(2000);
    sources[0]!.fileName = 'x'.repeat(2000);
    importRows[0]!.extracted = { term: 'x'.repeat(2000), article: 'x'.repeat(2000), meaning: 'x'.repeat(2000) };
    const values: Record<string, unknown> = { onboarding: { via: 'welcome', at: T0 }, dailyGoal: 'steady', goalHistory: [], lastBackupAt: T0, unsavedSince: T0, dictionaryDismissals: many(5000, (i) => `dict:de:spelling||Wort${i}`) };
    for (const [key, value] of Object.entries(values)) if (!meta.some((row) => row.key === key)) meta.push({ key, value });
    const parsed = parseBackup(JSON.stringify(backup));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await fresh();
    const steps: number[] = [];
    await restoreBackup(target, parsed.backup, T0, (share) => steps.push(share));
    expect(await target.words.count()).toBe(words.length);
    expect(steps.at(-1)).toBe(1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});

describe('a device without room', () => {
  it('is known by its reason, however deep it is wrapped', () => {
    const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    expect(isStorageFull(quota)).toBe(true);
    expect(isStorageFull(Object.assign(new Error('aborted'), { name: 'AbortError', inner: quota }))).toBe(true);
    for (const other of [new Error('boom'), null, undefined, 'text']) expect(isStorageFull(other)).toBe(false);
  });
});
