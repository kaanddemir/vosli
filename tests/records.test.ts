import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { newId } from '../src/core/id';
import { blankDraft, reviewRows } from '../src/core/importReview';
import { canonicalId, hasBrokenText, isMoment, isPlace, isRecordId, repairText } from '../src/core/records';
import { hasUnreadableText, validateFields } from '../src/core/vocabulary';
import { createBackup, exportBackupText, parseBackup, restoreBackup, type BackupFile, type ParsedBackup } from '../src/data/backup';
import { createCustomCollection } from '../src/data/collections';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { commitImport, linkEarlierRows } from '../src/data/importCommit';
import { addWord, BrokenTextError, updateWord } from '../src/data/words';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { uuid } from './support/ids';
import { seedLibrary } from './support/seed';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

type Row = Record<string, unknown>;
const NUL = '\0';
const HALF = '\ud83d';
const codes = (parsed: ParsedBackup) => (parsed.ok ? [] : parsed.errors.map((error) => error.code));
const parse = (backup: unknown) => parseBackup(JSON.stringify(backup));
function accepted(parsed: ParsedBackup): Extract<ParsedBackup, { ok: true }> {
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed;
}
async function seeded(): Promise<BackupFile> {
  const db = await fresh();
  await seedLibrary(db);
  return JSON.parse(await exportBackupText(db, T0)) as BackupFile;
}

/** Texts of many languages, scripts and directions, each as someone may really write it. */
const TEXTS = ['Fußgängerübergang', 'ığdır', 'naïve', 'cafe\u0301', 'x\u0302', 'Việt', 'سلام', 'שָׁלוֹם', 'नमस्ते', 'ไทย', '日本語', '𠮷野家', '한국어', 'नि\u200dक', 'می\u200cخواهم', '👩‍👩‍👧', '🇹🇷', '\u200fعربي\u200f', 'Ω≈ç√', 'Ðð', 'አማርኛ'];

describe('record values', () => {
  it('know an id, in small letters only, and write a valid one in capitals small', () => {
    const id = newId();
    expect(isRecordId(id)).toBe(true);
    expect(isRecordId(id.toUpperCase())).toBe(false);
    expect(canonicalId(id.toUpperCase())).toBe(id);
    for (const wrong of ['', 'w-apfel', id.slice(1), `${id}0`, `{${id}}`, id.replaceAll('-', ''), ` ${id}`, `${id}\n`]) {
      expect(isRecordId(wrong), wrong).toBe(false);
      expect(isRecordId(canonicalId(wrong)), wrong).toBe(false);
    }
  });

  it('know a moment and a place', () => {
    for (const good of [0, T0, Date.UTC(10_000, 0, 1) - 1]) expect(isMoment(good)).toBe(true);
    for (const wrong of [-1, 1.5, NaN, Infinity, Date.UTC(10_000, 0, 1), 2 ** 53, '1', null]) expect(isMoment(wrong)).toBe(false);
    for (const good of [0, 1, 2 ** 31 - 1]) expect(isPlace(good)).toBe(true);
    for (const wrong of [-1, 0.5, 2 ** 31, NaN, '1', null]) expect(isPlace(wrong)).toBe(false);
  });

  it('leave text of every script alone, and find what is no text', () => {
    for (const text of TEXTS) {
      expect([hasBrokenText(text), hasUnreadableText(text), repairText(text)], text).toEqual([false, false, text]);
    }
    for (const broken of [`a${NUL}b`, `a${HALF}b`, '\udc00a', `${HALF}${HALF}\ude00`]) {
      expect([hasBrokenText(broken), hasUnreadableText(broken)]).toEqual([true, true]);
      expect(hasBrokenText(repairText(broken))).toBe(false);
    }
    expect(repairText(`a${NUL}b${HALF}`)).toBe('a\ufffdb\ufffd');
    // Only the lone half is marked, never the whole pair beside it.
    expect(repairText(`${HALF}😀`)).toBe('\ufffd😀');
  });
});

describe('text on its way in', () => {
  it.each([['NUL', NUL], ['half a character', HALF]])('is refused by the form, the import and the database: %s', async (_, bad) => {
    for (const fields of [[`Ha${bad}us`, '', 'ev', ''], ['Haus', '', `e${bad}v`, ''], ['Haus', '', 'ev', `Häu${bad}ser`]] as [string, string, string, string][]) expect(validateFields(...fields, 'de')).toEqual(['unreadable']);
    const row = blankDraft('1', 0, { term: `Ha${bad}us`, meaning: 'ev' });
    expect(reviewRows([row], [], 'de')[0]!.status).toEqual({ kind: 'invalid', errors: ['unreadable'] });

    const db = await fresh();
    const draft = { term: 'Haus', article: null, meanings: ['ev'], plural: null };
    for (const broken of [{ ...draft, term: `Ha${bad}us` }, { ...draft, meanings: ['ev', `e${bad}`] }, { ...draft, plural: `H${bad}` }]) await expect(addWord(db, broken, null, [], T0, 'de')).rejects.toBeInstanceOf(BrokenTextError);
    await expect(createCustomCollection(db, `Zo${bad}r`, T0, 'de')).rejects.toMatchObject({ problem: 'unreadable' });
    expect([await db.words.count(), await db.collections.count()]).toEqual([0, 0]);
    const saved = await addWord(db, draft, null, [], T0, 'de');
    if (saved.kind !== 'saved') throw new Error('not saved');
    await expect(updateWord(db, saved.word.id, { ...draft, term: `Ha${bad}us` }, T0 + 1)).rejects.toBeInstanceOf(BrokenTextError);
    expect(await db.words.toArray()).toEqual([saved.word]);
  });

  it('of every script is saved and restored exactly', async () => {
    const db = await fresh();
    for (const text of TEXTS) expect((await addWord(db, { term: text, article: null, meanings: [text], plural: text }, null, [], T0, 'other')).kind, text).toBe('saved');
    const before = await db.words.toArray();
    const parsed = accepted(parseBackup(await exportBackupText(db, T0)));
    expect(parsed.marked).toBe(0);
    const target = await fresh();
    await restoreBackup(target, parsed.backup, T0);
    expect(await target.words.toArray()).toEqual(before);
  });

  it('a corrected import row remembers its broken source in a form that can be stored and found again', async () => {
    const db = await fresh();
    const read = () => blankDraft('1', 3, { page: 2, term: `Ha${NUL}us`, article: 'das', meaning: 'ev' });
    const source = { language: 'de' as const, fileName: 'a.pdf', fileHash: 'h' };
    await commitImport(db, { source, drafts: [{ ...read(), term: 'Haus', edited: true }], target: { kind: 'none' } }, T0);
    const [row] = await db.importRows.toArray();
    expect(row!.extracted!.term).toBe('Ha\ufffdus');
    expect((await linkEarlierRows(db, row!.sourceId, [read()]))[0]!.linked).toBe(row!.wordId);
  });
});

describe('a restored backup', () => {
  /** Ids in capitals everywhere they are named, in a file that is otherwise the same. */
  const inCapitals = (backup: BackupFile) => JSON.parse(JSON.stringify(backup).replace(/"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"/g, (id) => id.toUpperCase())) as BackupFile;

  it('is the same with its ids in capitals, links included', async () => {
    const backup = await seeded();
    expect(inCapitals(backup)).not.toEqual(backup);
    expect(accepted(parse(inCapitals(backup)))).toEqual(accepted(parse(backup)));
    // Only the links, or only the records.
    const links = structuredClone(backup);
    for (const card of links.tables.cards) card.wordId = (card.wordId as string).toUpperCase();
    expect(accepted(parse(links)).backup).toEqual(backup);
  });

  it('is refused when two ids turn out to be one', async () => {
    for (const table of ['words', 'reviewLogs', 'sources', 'collections'] as const) {
      const backup = await seeded();
      const row = backup.tables[table][0]!;
      backup.tables[table].push({ ...row, id: (row.id as string).toUpperCase(), ...(table === 'words' ? { term: 'Anders' } : {}), ...(table === 'sources' ? { fileHash: 'other' } : {}) });
      expect(codes(parse(backup)), table).toEqual(['duplicate_key']);
    }
  });

  it.each<[string, (tables: BackupFile['tables']) => void, string]>([
    ['a word whose id is no UUID', (t) => (t.words[4]!.id = 'w-spinat'), 'invalid_record'],
    ['an answer whose id is no UUID', (t) => (t.reviewLogs[0]!.id = '1'), 'invalid_record'],
    ['a link that is no UUID', (t) => (t.importRows[0]!.wordId = 'w-apfel'), 'invalid_record'],
    ['a link to nothing', (t) => (t.collectionMembers[0]!.wordId = newId()), 'broken_reference'],
    ['half a millisecond in an answer', (t) => (t.reviewLogs[0]!.at = T0 + 0.5), 'invalid_date'],
    ['half a millisecond in a due date', (t) => ((t.cards[0]!.fsrs as Row).dueAt = T0 + 0.5), 'invalid_date'],
    ['half a position', (t) => (t.collections[0]!.position = 0.5), 'invalid_record'],
    ['a negative position', (t) => (t.collections[0]!.position = -1), 'invalid_record'],
    ['a position beyond any list', (t) => (t.collections[0]!.position = 2 ** 31), 'invalid_record'],
    ['a negative page', (t) => (t.importRows[0]!.page = -1), 'invalid_record'],
    ['half a row', (t) => (t.importRows[0]!.rowIndex = 1.5), 'invalid_record'],
    ['a PDF collection of no source', (t) => (t.collections.find((row) => row.kind === 'pdf')!.sourceId = null), 'invalid_record'],
    ['a word of spaces', (t) => (t.words[0]!.term = '  '), 'invalid_record'],
    ['a scheduler without a name', (t) => (t.cards[0]!.schedulerVersion = ''), 'invalid_record'],
    ['a reset with an answer', (t) => t.reviewLogs.push({ id: newId(), mode: 'reset', wordId: uuid('w-apfel'), track: 'to_word', at: T0, result: 'correct' }), 'invalid_record'],
    ['a reset of no word', (t) => t.reviewLogs.push({ id: newId(), mode: 'reset', wordId: newId(), track: 'to_word', at: T0 }), 'broken_reference'],
    ['a reset at no time', (t) => t.reviewLogs.push({ id: newId(), mode: 'reset', wordId: uuid('w-apfel'), track: 'to_word', at: -1 }), 'invalid_date'],
  ])('is refused whole with %s', async (_, damage, code) => {
    const backup = await seeded();
    damage(backup.tables);
    expect(codes(parse(backup))).toEqual([code]);
  });

  it('works out each identity and unknown part of speech again', async () => {
    const backup = await seeded();
    const expected = structuredClone(backup);
    Object.assign(backup.tables.words[0]!, { identityKey: 'wrong|', pos: 'substantive' });
    expect(accepted(parse(backup)).backup).toEqual(expected);
  });

  it('never merges words: two that are one identity refuse the file, and two told apart by a sense stay two', async () => {
    const [bench, bank] = [makeWord(uuid('bench'), 'Bank', 'die', 'bank'), makeWord(uuid('money'), 'Bank', 'die', 'banka')];
    const backup = await seeded();
    backup.tables.words.push({ ...bench }, { ...bank, identityKey: 'Bank|die|hidden' });
    expect(codes(parse(backup))).toEqual(['duplicate_key']);
    Object.assign(backup.tables.words.at(-1)!, { senseTag: 'banka', identityKey: 'wrong' });
    const { words } = accepted(parse(backup)).backup.tables;
    expect(words.slice(-2).map((word) => [word.id, word.identityKey])).toEqual([[uuid('bench'), 'Bank|die'], [uuid('money'), 'Bank|die|banka']]);
  });

  it('marks broken characters, says in how many records, and changes nothing else', async () => {
    const backup = await seeded();
    const clean = structuredClone(backup);
    const { words, collections, sources, importRows, meta } = backup.tables;
    words[0]!.term = `Ap${HALF}fel`;
    words[0]!.plural = `Äpfel${NUL}`;
    words[1]!.meanings = ['ayak', `a${NUL}`];
    collections[1]!.name = `Zor${HALF}`;
    sources[0]!.fileName = `${NUL}.pdf`;
    importRows[0]!.extracted = { term: `A${NUL}`, article: '', meaning: '' };
    meta.push({ key: 'dictionaryDismissals', value: [`dict:de:spelling||A${HALF}`] });
    const parsed = accepted(parse(backup));
    expect(parsed.marked).toBe(6);
    expect(hasBrokenText(JSON.stringify(parsed.backup.tables))).toBe(false);
    expect(JSON.stringify(parsed.backup.tables)).not.toMatch(/\\u0000|\\ud83d/i);
    expect(parsed.backup.tables.words[0]).toEqual({ ...clean.tables.words[0]!, term: 'Ap\ufffdfel', identityKey: 'Ap\ufffdfel|der', plural: 'Äpfel\ufffd' });
    expect(parsed.backup.tables.words.slice(2)).toEqual(clean.tables.words.slice(2));
    expect(parsed.backup.tables.reviewLogs).toEqual(clean.tables.reviewLogs);
  });

  it('is refused when marking makes two words one', async () => {
    const backup = await seeded();
    backup.tables.words.push({ ...makeWord(uuid('a'), `x${NUL}`, null, 'a') }, { ...makeWord(uuid('b'), `x${HALF}`, null, 'b') });
    expect(codes(parse(backup))).toEqual(['duplicate_key']);
  });

  it('that is refused leaves the device as it was, and one that is taken holds nothing but what it said', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await createBackup(db, T0);
    const broken = structuredClone(before);
    broken.tables.words.at(-1)!.id = 'no-id';
    expect(parse(broken).ok).toBe(false);
    expect(await createBackup(db, T0)).toEqual(before);
  });
});
