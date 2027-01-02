import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { affectedTracks, type WordText } from '../src/core/scheduling/invalidation';
import { createBackup, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { recordPracticeAttempt } from '../src/data/repository';
import { saveReview } from '../src/data/smartReview';
import { deleteWord, deleteWords, updateWord, WordNotFoundError } from '../src/data/words';
import { withMeanings } from '../src/data/words';
import { makeCard, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const text = (term: string, article: WordText['article'], ...meanings: string[]): WordText => ({ language: 'de', term, article, meanings });
const APFEL = text('Apfel', 'der', 'elma');

let db: AppDatabase;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
  await seedLibrary(db);
});
afterEach(() => db.close());

describe('which schedules an edit makes worthless', () => {
  const cases: [string, WordText, WordText, string[]][] = [
    ['nothing changed', APFEL, APFEL, []],
    ['spacing in the German', APFEL, text('  Apfel ', 'der', 'elma'), []],
    ['closing punctuation', text('Was?', null, 'ne?'), text('Was', null, 'ne'), []],
    ['Turkish capitals', APFEL, text('Apfel', 'der', 'Elma'), []],
    ['a note added to a meaning', APFEL, text('Apfel', 'der', 'elma (meyve)'), []],
    ['another meaning added', APFEL, text('Apfel', 'der', 'elma', 'alma'), []],
    ['one meaning of two removed', text('Apfel', 'der', 'elma', 'alma'), APFEL, []],
    ['the first meaning of two removed', text('Apfel', 'der', 'alma', 'elma'), text('Apfel', 'der', 'elma'), []],
    ['one of two written with a slash removed', text('Apfel', 'der', 'elma/alma'), APFEL, []],
    ['one of two replaced by a new meaning', text('Apfel', 'der', 'elma', 'alma'), text('Apfel', 'der', 'elma', 'armut'), []],
    ['an alternative spelling added', text('Foto', 'das', 'fotoğraf'), text('Foto/Photo', 'das', 'fotoğraf'), []],
    ['a German spelling correction', text('Fus', 'der', 'ayak'), text('Fuß', 'der', 'ayak'), ['to_word']],
    ['an umlaut', text('Tur', 'die', 'kapı'), text('Tür', 'die', 'kapı'), ['to_word']],
    ['a capital, which German spelling counts', text('morgen', null, 'yarın'), text('Morgen', null, 'yarın'), ['to_word']],
    ['every meaning replaced', APFEL, text('Apfel', 'der', 'armut'), ['to_word', 'to_meaning']],
    ['article changed', APFEL, text('Apfel', 'die', 'elma'), ['to_word', 'article']],
    ['article added', text('Lampe', null, 'lamba'), text('Lampe', 'die', 'lamba'), ['to_word', 'article']],
    ['article removed', APFEL, text('Apfel', null, 'elma'), ['to_word', 'article']],
    ['German and Turkish both: a different word', APFEL, text('Tisch', 'der', 'masa'), ['to_word', 'to_meaning', 'article']],
  ];
  for (const [name, before, after, tracks] of cases) {
    it(name, () => expect(affectedTracks(before, after).sort()).toEqual([...tracks].sort()));
  }
});

describe('applying those rules', () => {
  const entry = (term: string, article: 'der' | 'die' | 'das' | null, ...meanings: string[]) => ({ term, article, meanings, plural: null });
  beforeEach(async () => {
    await db.cards.clear();
    await db.cards.bulkAdd([makeCard(uuid('w-apfel'), 'to_meaning'), makeCard(uuid('w-apfel'), 'to_word'), makeCard(uuid('w-apfel'), 'article')]);
  });
  const tracks = async () => (await db.cards.where('wordId').equals(uuid('w-apfel')).toArray()).map((card) => card.track).sort();

  it('keeps every schedule and every log for a harmless edit', async () => {
    const [cards, logs] = [await db.cards.toArray(), await db.reviewLogs.toArray()];
    await updateWord(db, uuid('w-apfel'), entry('Apfel', 'der', 'Elma', 'alma'), T0);
    expect(await db.cards.toArray()).toEqual(cards);
    expect(await db.reviewLogs.toArray()).toEqual(logs);
  });

  it('removes only the affected schedules, keeps the logs, and touches no other word', async () => {
    await db.cards.add(makeCard(uuid('w-fuss'), 'to_word'));
    const logs = await db.reviewLogs.toArray();
    await updateWord(db, uuid('w-apfel'), entry('Äpfel', 'der', 'elma'), T0);
    expect(await tracks()).toEqual(['article', 'to_meaning']);
    expect(await db.reviewLogs.toArray()).toEqual(logs);
    expect(await db.cards.get([uuid('w-fuss'), 'to_word'])).toBeDefined();
  });

  it('removing one meaning keeps every schedule and log exactly', async () => {
    await updateWord(db, uuid('w-apfel'), entry('Apfel', 'der', 'elma', 'alma'), T0);
    const [cards, logs] = [await db.cards.toArray(), await db.reviewLogs.toArray()];
    await updateWord(db, uuid('w-apfel'), entry('Apfel', 'der', 'alma'), T0);
    expect((await db.words.get(uuid('w-apfel')))?.meanings).toEqual(['alma']);
    expect(await db.cards.toArray()).toEqual(cards);
    expect(await db.reviewLogs.toArray()).toEqual(logs);
  });

  it('replacing every meaning resets only the two language skills, and keeps article and logs', async () => {
    const article = await db.cards.get([uuid('w-apfel'), 'article']);
    const logs = await db.reviewLogs.toArray();
    await updateWord(db, uuid('w-apfel'), entry('Apfel', 'der', 'armut'), T0);
    expect(await tracks()).toEqual(['article']);
    expect(await db.cards.get([uuid('w-apfel'), 'article'])).toEqual(article);
    expect(await db.reviewLogs.toArray()).toEqual(logs);
  });

  it('an added meaning from an import keeps every schedule', async () => {
    const word = (await db.words.get(uuid('w-apfel')))!;
    const before = await db.cards.toArray();
    await db.words.put(withMeanings(word, ['alma'], T0));
    expect(await db.cards.toArray()).toEqual(before);
  });

  it('a failed edit keeps both the word and the schedules', async () => {
    const failing = () => {
      throw new Error('boom');
    };
    db.cards.hook('deleting', failing);
    await expect(updateWord(db, uuid('w-apfel'), entry('Apfel', 'die', 'armut'), T0)).rejects.toThrow();
    db.cards.hook('deleting').unsubscribe(failing);
    expect(await tracks()).toEqual(['article', 'to_meaning', 'to_word']);
    expect((await db.words.get(uuid('w-apfel')))?.article).toBe('der');
  });
});

describe('permanent deletion', () => {
  const snapshot = async () => {
    const backup = await createBackup(db, T0);
    return backup.tables;
  };

  it('leaves no reference to the word in any table', async () => {
    await deleteWord(db, uuid('w-apfel'));
    const tables = await snapshot();
    expect(JSON.stringify(tables)).not.toContain(uuid('w-apfel'));
  });

  it('leaves everything unrelated exactly as it was', async () => {
    const before = await snapshot();
    await deleteWord(db, uuid('w-apfel'));
    const after = await snapshot();
    const without = (rows: Record<string, unknown>[]) => rows.filter((row) => row.wordId !== uuid('w-apfel') && row.id !== uuid('w-apfel'));
    for (const table of ['words', 'cards', 'reviewLogs', 'collectionMembers', 'importRows'] as const) expect(after[table]).toEqual(without(before[table]));
    expect(after.collections).toEqual(before.collections);
    expect(after.sources).toEqual(before.sources);
    // Only the note that something is not backed up yet is new.
    expect(after.meta.filter((row) => row.key !== 'unsavedSince')).toEqual(before.meta);
  });

  it('a backup taken after it is valid, so nothing is left broken', async () => {
    await deleteWord(db, uuid('w-apfel'));
    expect(parseBackup(JSON.stringify(await createBackup(db, T0))).ok).toBe(true);
  });

  it('deleting several removes each with everything of theirs, and leaves collections, sources and other words', async () => {
    const before = await snapshot();
    await deleteWords(db, [uuid('w-apfel'), uuid('w-spinat'), 'already-gone']);
    const after = await snapshot();
    const gone = (row: { wordId?: string | null; id?: unknown }) => row.wordId === uuid('w-apfel') || row.wordId === uuid('w-spinat') || row.id === uuid('w-apfel') || row.id === uuid('w-spinat');
    for (const table of ['words', 'cards', 'reviewLogs', 'collectionMembers', 'importRows'] as const) expect(after[table]).toEqual((before[table] as { wordId?: string | null; id?: unknown }[]).filter((row) => !gone(row)));
    expect(after.collections).toEqual(before.collections);
    expect(after.sources).toEqual(before.sources);
  });

  it('deleting several is all or nothing, even when the last word fails', async () => {
    const before = await snapshot();
    const failing = (key: string) => {
      if (key === uuid('w-spinat')) throw new Error('boom');
    };
    db.words.hook('deleting', failing);
    await expect(deleteWords(db, [uuid('w-apfel'), uuid('w-spinat')])).rejects.toThrow('boom');
    db.words.hook('deleting').unsubscribe(failing);
    expect(await snapshot()).toEqual(before);
  });

  it('is all or nothing', async () => {
    const before = await snapshot();
    const failing = () => {
      throw new Error('boom');
    };
    db.importRows.hook('deleting', failing);
    await expect(deleteWord(db, uuid('w-apfel'))).rejects.toThrow();
    db.importRows.hook('deleting').unsubscribe(failing);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a word that is not there, and a second delete changes nothing', async () => {
    await deleteWord(db, uuid('w-apfel'));
    const before = await snapshot();
    await expect(deleteWord(db, uuid('w-apfel'))).rejects.toBeInstanceOf(WordNotFoundError);
    expect(await snapshot()).toEqual(before);
  });

  it('a late answer from a session leaves no record of a word now gone', async () => {
    const word = (await db.words.get(uuid('w-spinat')))!;
    await deleteWord(db, uuid('w-spinat'));
    await recordPracticeAttempt(db, { wordId: uuid('w-spinat'), track: 'to_word', at: T0, result: 'wrong' });
    const result = await saveReview(db, { word, track: 'to_meaning', expected: null, result: 'wrong', correct: false, hinted: false, at: T0, retry: false });
    expect(result.status).toBe('conflict');
    expect(await db.reviewLogs.where('wordId').equals(uuid('w-spinat')).count()).toBe(0);
    expect(await db.cards.where('wordId').equals(uuid('w-spinat')).count()).toBe(0);
  });

  it('restoring a backup taken before the delete brings the word back, as a backup should', async () => {
    const backup = await createBackup(db, T0);
    await deleteWord(db, uuid('w-apfel'));
    await restoreBackup(db, backup);
    expect(await db.words.get(uuid('w-apfel'))).toBeDefined();
    expect(await db.cards.where('wordId').equals(uuid('w-apfel')).count()).toBeGreaterThan(0);
  });
});

