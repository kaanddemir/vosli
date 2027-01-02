import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { blankDraft } from '../src/core/importReview';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { addDismissals } from '../src/data/dismissals';
import { addWordsToCollection, createCustomCollection, deleteCollections, deleteCollectionsWithWords, removeWordsFromCollection, renameCollection, restoreCollectionMembers, setWordCustomCollections } from '../src/data/collections';
import { commitImport } from '../src/data/importCommit';
import { saveDailyGoal, saveLearningLanguage } from '../src/data/learningMeta';
import { isBackupDue, recordPracticeAttempt } from '../src/data/repository';
import { saveReview } from '../src/data/smartReview';
import { addStarterCollection } from '../src/data/starter';
import { addWord, deleteWord, deleteWords, setFavorite, updateWord } from '../src/data/words';
import { makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const DAY = 86_400_000;
const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

/** A library whose last backup, at T0, holds all of it. */
async function backedUp(): Promise<AppDatabase> {
  const db = await fresh();
  await seedLibrary(db);
  await exportBackupText(db, T0);
  return db;
}
/** What a backup would hold, but for the two times that only say when. */
const contents = async (db: AppDatabase) => {
  const { tables } = await createBackup(db, 0);
  return { ...tables, meta: tables.meta.filter((row) => row.key !== 'lastBackupAt' && row.key !== 'unsavedSince') };
};
const word = (term: string) => ({ term, article: null, plural: null, meanings: ['anlam'] });
const importOf = (term: string, meaning: string, fileHash: string) => ({ source: { language: 'de' as const, fileName: '', fileHash }, drafts: [blankDraft('r', 0, { term, meaning })], target: { kind: 'none' as const } });

type Change = (db: AppDatabase, at: number) => Promise<unknown>;
const CHANGES: [string, Change][] = [
  ['a new word', (db, at) => addWord(db, word('laufen'), null, [], at, 'de')],
  ['a word of another workspace', (db, at) => addWord(db, word('tree'), null, [], at, 'en')],
  ['a starter set', (db, at) => addStarterCollection(db, 'de', 'A1', 'tr', at)],
  ['an edited word', (db, at) => updateWord(db, uuid('w-morgen'), { ...word('morgen'), meanings: ['yarın', 'ertesi gün'] }, at)],
  ['a favorite', (db, at) => setFavorite(db, uuid('w-apfel'), true, at)],
  ['a deleted word', (db, at) => deleteWord(db, uuid('w-apfel'), at)],
  ['several deleted words', (db, at) => deleteWords(db, [uuid('w-apfel'), uuid('w-fuss')], at)],
  ['a new collection', (db, at) => createCustomCollection(db, 'Yeni', at, 'de')],
  ['a renamed collection', (db, at) => renameCollection(db, uuid('g-custom'), 'Kolay', at)],
  ['a deleted collection', (db, at) => deleteCollections(db, [uuid('g-custom')], at)],
  ['a collection deleted with its words', (db, at) => deleteCollectionsWithWords(db, [uuid('g-pdf'), uuid('g-custom')], [uuid('w-apfel')], at)],
  ['words put in a collection', (db, at) => addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss')], at)],
  ['words taken out of a collection', (db, at) => removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')], at)],
  ['a word’s collections, one left', (db, at) => setWordCustomCollections(db, uuid('w-apfel'), [], at)],
  ['a word’s collections, one joined', (db, at) => setWordCustomCollections(db, uuid('w-fuss'), [uuid('g-custom')], at)],
  ['an import of new words', (db, at) => commitImport(db, importOf('laufen', 'koşmak', 'h-new'), at)],
  ['an import that only adds a source', (db, at) => commitImport(db, importOf('morgen', 'yarın', 'h-known'), at)],
  ['a Free Practice answer', (db, at) => recordPracticeAttempt(db, { wordId: uuid('w-apfel'), track: 'to_meaning', at, result: 'wrong' })],
  ['a Smart Review answer', async (db, at) => saveReview(db, { word: (await db.words.get(uuid('w-morgen')))!, track: 'to_meaning', expected: null, result: 'correct', correct: true, hinted: false, at, retry: false })],
  ['a changed daily goal', (db, at) => saveDailyGoal(db, 'strong', at)],
  ['an accepted dictionary warning', (db, at) => addDismissals(db, ['key'], at)],
];

describe('backup reminder', () => {
  it('stays quiet with nothing to lose', async () => {
    const db = await fresh();
    expect(await isBackupDue(db, T0 + 100 * DAY)).toBe(false);
    await saveDailyGoal(db, 'strong', T0);
    expect(await isBackupDue(db, T0 + 100 * DAY)).toBe(false);
  });

  it('gives a new learner three days before the first one', async () => {
    const db = await fresh();
    await db.words.add(makeWord(uuid('w-apfel'), 'Apfel', 'der', 'elma'));
    expect(await isBackupDue(db, T0)).toBe(false);
    expect(await isBackupDue(db, T0 + 3 * DAY - 1)).toBe(false);
    expect(await isBackupDue(db, T0 + 3 * DAY)).toBe(true);
  });

  it('never returns while nothing has changed since the last backup', async () => {
    expect(await isBackupDue(await backedUp(), T0 + 365 * DAY)).toBe(false);
  });

  it.each(CHANGES)('asks once %s has waited seven days, until the next backup', async (_, change) => {
    const db = await backedUp();
    const before = await contents(db);
    const at = T0 + 20 * DAY;
    await change(db, at);
    // The change is one a backup would hold.
    expect(await contents(db)).not.toEqual(before);
    expect(await isBackupDue(db, at + 7 * DAY - 1)).toBe(false);
    expect(await isBackupDue(db, at + 7 * DAY)).toBe(true);
    await exportBackupText(db, at + 7 * DAY);
    expect(await isBackupDue(db, at + 100 * DAY)).toBe(false);
  });

  it('puts words back into a collection as a change of its own', async () => {
    const db = await backedUp();
    const members = await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')], T0 + DAY);
    await exportBackupText(db, T0 + 2 * DAY);
    await restoreCollectionMembers(db, members, T0 + 3 * DAY);
    expect(await isBackupDue(db, T0 + 10 * DAY - 1)).toBe(false);
    expect(await isBackupDue(db, T0 + 10 * DAY)).toBe(true);
  });

  it('ignores what changes nothing', async () => {
    const db = await backedUp();
    await commitImport(db, importOf('morgen', 'yarın', 'h'), T0 + 1);
    await addDismissals(db, ['key'], T0 + 1);
    await exportBackupText(db, T0 + 2);
    const before = await contents(db);
    const at = T0 + DAY;
    await renameCollection(db, uuid('g-custom'), 'Zor', at);
    await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-fuss')], at);
    await setWordCustomCollections(db, uuid('w-apfel'), [uuid('g-custom')], at);
    await commitImport(db, importOf('morgen', 'yarın', 'h'), at);
    await addDismissals(db, ['key'], at);
    await saveDailyGoal(db, 'light', at);
    await saveLearningLanguage(db, 'en');
    expect({ ...(await contents(db)), meta: [] }).toEqual({ ...before, meta: [] });
    expect(await isBackupDue(db, at + 100 * DAY)).toBe(false);
  });

  it('counts from the oldest change, however often newer ones follow', async () => {
    const db = await backedUp();
    for (let day = 1; day <= 8; day++) await updateWord(db, uuid('w-morgen'), { ...word('morgen'), meanings: [`anlam ${day}`] }, T0 + day * DAY);
    expect(await isBackupDue(db, T0 + 8 * DAY - 1)).toBe(false);
    expect(await isBackupDue(db, T0 + 8 * DAY)).toBe(true);
  });

  it('is not silenced by a backup dated by a clock set ahead', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await exportBackupText(db, T0 + 365 * DAY);
    expect(await isBackupDue(db, T0 + 10 * DAY)).toBe(true);
    await exportBackupText(db, T0 + 10 * DAY);
    expect(await isBackupDue(db, T0 + 11 * DAY)).toBe(false);
  });

  it('takes a backup a little ahead of the clock for what it is', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await exportBackupText(db, T0 + 10 * DAY + 5 * 60_000);
    expect(await isBackupDue(db, T0 + 10 * DAY)).toBe(false);
  });

  it('a removal noted by a clock set ahead does not hide the next one', async () => {
    const db = await backedUp();
    await deleteWord(db, uuid('w-apfel'), T0 + 365 * DAY);
    await deleteWord(db, uuid('w-fuss'), T0 + DAY);
    expect(await isBackupDue(db, T0 + 8 * DAY - 1)).toBe(false);
    expect(await isBackupDue(db, T0 + 8 * DAY)).toBe(true);
  });

  it('notes nothing for a change that failed', async () => {
    const db = await backedUp();
    const failing = () => {
      throw new Error('disk full');
    };
    db.words.hook('deleting', failing);
    await expect(deleteWord(db, uuid('w-apfel'), T0 + DAY)).rejects.toBeTruthy();
    db.words.hook('deleting').unsubscribe(failing);
    expect(await isBackupDue(db, T0 + 100 * DAY)).toBe(false);
  });

  it('starts afresh from a restored backup, even one saved while a change was waiting', async () => {
    const db = await backedUp();
    await deleteWord(db, uuid('w-apfel'), T0 + DAY);
    const parsed = parseBackup(await exportBackupText(db, T0 + 2 * DAY));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await fresh();
    await restoreBackup(target, parsed.backup);
    expect(await isBackupDue(target, T0 + 100 * DAY)).toBe(false);
    await deleteWord(target, uuid('w-fuss'), T0 + 100 * DAY);
    expect(await isBackupDue(target, T0 + 107 * DAY)).toBe(true);
  });
});
