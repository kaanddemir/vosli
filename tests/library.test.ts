import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { blankDraft, rowRef, SEPARATE, type ImportDraft } from '../src/core/importReview';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { addWordsToCollection, createCustomCollection, deleteCollections, deleteCollectionsWithWords, CollectionNameError, previewCollectionDeletion, ProtectedCollectionError, removeWordsFromCollection, renameCollection, restoreCollectionMembers, sameName, setWordCustomCollections } from '../src/data/collections';
import { commitImport, ImportNotReadyError, rowsOfSource, type ImportTarget } from '../src/data/importCommit';
import { getWord, getCollectionWithWords, listWords, listCollectionsOfWord, listCollectionSummaries, listOriginsOfWord } from '../src/data/repository';
import { saveReview } from '../src/data/smartReview';
import { addWord, deleteWord, DuplicateWordError, setFavorite, updateWord, WordNotFoundError } from '../src/data/words';
import { T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const open: AppDatabase[] = [];
async function fresh(): Promise<AppDatabase> {
  const db = await openDatabase({ name: uniqueDbName() });
  open.push(db);
  return db;
}
afterEach(() => open.splice(0).forEach((db) => db.close()));

const entry = (term: string, article: 'der' | 'die' | 'das' | null, ...meanings: string[]) => ({ term, article, meanings, plural: null });

async function save(db: AppDatabase, ...args: Parameters<typeof entry>) {
  const outcome = await addWord(db, entry(...args), null, [], T0, 'de');
  if (outcome.kind !== 'saved') throw new Error('expected a save');
  return outcome.word;
}

/** Everything a word's learning history is made of. */
const history = async (db: AppDatabase, wordId: string) => ({
  cards: await db.cards.where('[wordId+track]').between([wordId, ''], [wordId, '￿']).toArray(),
  logs: await db.reviewLogs.where('wordId').equals(wordId).toArray(),
});

describe('creating words', () => {
  it('stores article and term separately, with a stable id', async () => {
    const db = await fresh();
    const word = await save(db, 'Apfel', 'der', 'elma');
    expect(word).toMatchObject({ term: 'Apfel', article: 'der', pos: 'noun', identityKey: 'Apfel|der', meanings: ['elma'] });
    expect(word.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await getWord(db, word.id, 'de')).toEqual(word);
  });

  it('does not assume a word is a noun', async () => {
    const db = await fresh();
    expect((await save(db, 'schnell', null, 'hızlı')).pos).toBe('other');
    expect((await save(db, 'guten Tag', null, 'iyi günler')).pos).toBe('phrase');
  });

  it('keeps essen and das Essen as two records', async () => {
    const db = await fresh();
    const noun = await save(db, 'Essen', 'das', 'yemek');
    const verb = await save(db, 'essen', null, 'yemek yemek');
    expect(noun.id).not.toBe(verb.id);
    expect((await listWords(db, 'de')).length).toBe(2);
  });

  it('refuses a duplicate and writes nothing until told what to do', async () => {
    const db = await fresh();
    const apple = await save(db, 'Apfel', 'der', 'elma');
    const outcome = await addWord(db, entry('Apfel', 'der', 'elma'), null, [], T0 + 1, 'de');
    expect(outcome).toMatchObject({ kind: 'conflict', found: { kind: 'existing', entry: { ref: apple.id }, newMeanings: [] } });
    expect(await db.words.count()).toBe(1);
    expect((await db.words.get(apple.id))?.updatedAt).toBe(T0);
  });

  it('joins an existing word when asked, adding the new meaning', async () => {
    const db = await fresh();
    const apple = await save(db, 'Apfel', 'der', 'elma');
    await addWord(db, entry('Apfel', 'der', 'elma', 'alma'), apple.id, [], T0, 'de');
    expect((await db.words.get(apple.id))?.meanings).toEqual(['elma', 'alma']);
    expect(await db.words.count()).toBe(1);
  });

  it('keeps a real homonym as a separate word through a sense tag', async () => {
    const db = await fresh();
    await save(db, 'Bank', 'die', 'banka');
    expect((await addWord(db, entry('Bank', 'die', 'sıra'), null, [], T0, 'de')).kind).toBe('conflict');
    const outcome = await addWord(db, entry('Bank', 'die', 'sıra'), SEPARATE, [], T0, 'de');
    expect(outcome).toMatchObject({ kind: 'saved', word: { senseTag: 'sıra', identityKey: 'Bank|die|sıra' } });
    expect((await listWords(db, 'de')).length).toBe(2);
  });

  it('does not create a word when a chosen collection fails', async () => {
    const db = await fresh();
    const failing = () => {
      throw new Error('disk full');
    };
    const collection = await createCustomCollection(db, 'Zor', T0, 'de');
    db.collectionMembers.hook('creating', failing);
    await expect(addWord(db, entry('Apfel', 'der', 'elma'), null, [collection.id], T0, 'de')).rejects.toThrow('disk full');
    db.collectionMembers.hook('creating').unsubscribe(failing);
    expect(await db.words.count()).toBe(0);
  });

  it('assigns the chosen custom lists, and ignores protected ones', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const outcome = await addWord(db, entry('Birne', 'die', 'armut'), null, [uuid('g-custom'), uuid('g-pdf')], T0, 'de');
    if (outcome.kind !== 'saved') throw new Error('expected a save');
    expect((await listCollectionsOfWord(db, outcome.word.id)).map((g) => g.id)).toEqual([uuid('g-custom')]);
  });
});

describe('editing words', () => {
  it('keeps the id and the whole learning history', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await history(db, uuid('w-apfel'));
    expect(before.logs.length).toBeGreaterThan(0);
    const updated = await updateWord(db, uuid('w-apfel'), entry('Äpfelchen', 'das', 'elmacık'), T0 + 5);
    expect(updated).toMatchObject({ id: uuid('w-apfel'), term: 'Äpfelchen', article: 'das', identityKey: 'Äpfelchen|das', createdAt: T0, updatedAt: T0 + 5 });
    const after = await history(db, uuid('w-apfel'));
    expect(after.logs).toEqual(before.logs);
    // Word, meaning and article all changed, so this is now a different word to remember.
    expect(after.cards).toEqual([]);
  });

  it('keeps memberships and favorites', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await setFavorite(db, uuid('w-apfel'), true, T0 + 1);
    const updated = await updateWord(db, uuid('w-apfel'), entry('Apfel', 'der', 'Elma', 'alma'), T0 + 2);
    expect(updated.favoritedAt).toBe(T0 + 1);
    expect(updated.meanings).toEqual(['Elma', 'alma']);
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((g) => g.id)).toEqual([uuid('g-pdf'), uuid('g-custom')]);
  });

  it('refuses to take the identity of another active word', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const error = await updateWord(db, uuid('w-fuss'), entry('Apfel', 'der', 'x'), T0).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DuplicateWordError);
    expect((error as DuplicateWordError).existing.id).toBe(uuid('w-apfel'));
    expect((await db.words.get(uuid('w-fuss')))?.term).toBe('Fuß');
  });

  it('refuses a missing or deleted word', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteWord(db, uuid('w-fuss'));
    await expect(updateWord(db, uuid('w-fuss'), entry('a', null, 'b'), T0)).rejects.toBeInstanceOf(WordNotFoundError);
    await expect(updateWord(db, 'nope', entry('a', null, 'b'), T0)).rejects.toBeInstanceOf(WordNotFoundError);
  });
});

describe('favorites', () => {
  it('marks and unmarks', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await setFavorite(db, uuid('w-apfel'), true, T0 + 1);
    expect((await db.words.get(uuid('w-apfel')))?.favoritedAt).toBe(T0 + 1);
    expect((await db.words.toArray()).filter((word) => word.favoritedAt).map((word) => word.id)).toEqual([uuid('w-apfel')]);
    await setFavorite(db, uuid('w-apfel'), false, T0 + 2);
    expect((await db.words.get(uuid('w-apfel')))?.favoritedAt).toBeNull();
  });
});

describe('deleting words', () => {
  it('removes the word and everything that exists only because of it', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteWord(db, uuid('w-apfel'));
    expect(await db.words.get(uuid('w-apfel'))).toBeUndefined();
    expect((await listWords(db, 'de')).map((w) => w.id)).not.toContain(uuid('w-apfel'));
    expect((await getCollectionWithWords(db, uuid('g-custom'), 'de'))?.words).toEqual([]);
    expect((await listCollectionSummaries(db, 'de')).map((s) => s.wordCount)).toEqual([0, 0]);
    expect(await history(db, uuid('w-apfel'))).toEqual({ cards: [], logs: [] });
    expect(await db.collectionMembers.where('wordId').equals(uuid('w-apfel')).count()).toBe(0);
    expect(await db.importRows.filter((row) => row.wordId === uuid('w-apfel')).count()).toBe(0);
    expect(await listOriginsOfWord(db, uuid('w-apfel'))).toEqual([]);
  });

  it('stops counting its cards as due', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const due = () => db.cards.filter((card) => card.fsrs.dueAt <= T0 + 2 * 86_400_000).count();
    const before = await due();
    await deleteWord(db, uuid('w-fuss'));
    expect(await due()).toBe(before - 1);
  });

  it('adding the same word again makes a fresh record with no history', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteWord(db, uuid('w-apfel'));
    const outcome = await addWord(db, entry('Apfel', 'der', 'kırmızı elma'), null, [], T0 + 10, 'de');
    if (outcome.kind !== 'saved') throw new Error('not saved');
    expect(outcome.word.id).not.toBe(uuid('w-apfel'));
    expect(outcome.word).toMatchObject({ createdAt: T0 + 10, favoritedAt: null });
    expect(await history(db, outcome.word.id)).toEqual({ cards: [], logs: [] });
    expect(await db.words.count()).toBe(5);
  });

  it('a deleted word does not make a new entry ambiguous', async () => {
    const db = await fresh();
    const word = await save(db, 'See', 'der', 'göl');
    await deleteWord(db, word.id);
    expect((await addWord(db, entry('See', 'die', 'deniz'), null, [], T0, 'de')).kind).toBe('saved');
  });
});

describe('custom collections', () => {
  it('creates, renames and refuses bad names', async () => {
    const db = await fresh();
    const collection = await createCustomCollection(db, '  Zor   kelimeler ', T0, 'de');
    expect(collection).toMatchObject({ kind: 'custom', name: 'Zor kelimeler', sourceId: null });
    await expect(createCustomCollection(db, 'ZOR KELİMELER', T0, 'de').catch((e: CollectionNameError) => e.problem)).resolves.toBe('taken');
    await expect(createCustomCollection(db, 'zor kelimeler', T0, 'de').catch((e: CollectionNameError) => e.problem)).resolves.toBe('taken');
    await expect(createCustomCollection(db, '   ', T0, 'de').catch((e: CollectionNameError) => e.problem)).resolves.toBe('empty');
    await expect(createCustomCollection(db, 'x'.repeat(81), T0, 'de').catch((e: CollectionNameError) => e.problem)).resolves.toBe('too_long');
    await renameCollection(db, collection.id, 'Kolay');
    expect((await db.collections.get(collection.id))?.name).toBe('Kolay');
    await renameCollection(db, collection.id, 'kolay');
    expect((await db.collections.get(collection.id))?.name).toBe('kolay');
  });

  it('reads names that differ only in capitals as one, in any script, and keeps other differences', () => {
    for (const [a, b] of [['TITLE', 'title'], ['Idioms', 'IDIOMS'], ['ÄPFEL', 'äpfel'], ['İSTANBUL', 'istanbul'], ['IŞIK', 'ışık'], ['ГЛАГОЛЫ', 'глаголы'], ['ΛΈΞΕΙΣ', 'λέξεις'], ['Cafe\u0301', 'CAFÉ'], [' A  1 ', 'a 1'], ['動詞', '動詞']] as const) {
      expect(sameName(a, b), `${a} ${b}`).toBe(true);
      expect(sameName(b, a), `${b} ${a}`).toBe(true);
    }
    for (const [a, b] of [['kır', 'kir'], ['ölü', 'olu'], ['Maße', 'Masse'], ['resume', 'résumé'], ['A1', 'A2'], ['が', 'か']] as const) expect(sameName(a, b), `${a} ${b}`).toBe(false);
  });

  it('collections already named alike stay as they are, and each can still be renamed', async () => {
    const db = await fresh();
    const collections = ['TITLE', 'title'].map((name, position) => ({ id: uuid(name), language: 'en' as const, kind: 'custom' as const, name, position, sourceId: null, createdAt: T0 }));
    await db.collections.bulkAdd(collections);
    const problem = (work: Promise<unknown>) => work.then(() => null, (error: CollectionNameError) => error.problem);
    expect(await problem(createCustomCollection(db, 'Title', T0, 'en'))).toBe('taken');
    expect(await problem(renameCollection(db, uuid('title'), 'title'))).toBeNull();
    expect(await problem(renameCollection(db, uuid('title'), 'Title'))).toBe('taken');
    expect(await db.collections.orderBy('position').toArray()).toEqual(collections);
    const target = await fresh();
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error('refused');
    await restoreBackup(target, parsed.backup, T0);
    expect(await target.collections.orderBy('position').toArray()).toEqual(collections);
    await renameCollection(db, uuid('title'), 'Other');
    expect((await db.collections.get(uuid('title')))?.name).toBe('Other');
  });

  it('a word can sit in several lists as one record, counted correctly', async () => {
    const db = await fresh();
    const word = await save(db, 'Apfel', 'der', 'elma');
    const [a, b] = [await createCustomCollection(db, 'A', T0, 'de'), await createCustomCollection(db, 'B', T0, 'de')];
    await addWordsToCollection(db, a.id, [word.id], T0);
    await addWordsToCollection(db, b.id, [word.id, word.id], T0);
    expect(await db.words.count()).toBe(1);
    expect((await listCollectionSummaries(db, 'de')).map((s) => s.wordCount)).toEqual([1, 1]);
    expect((await listCollectionsOfWord(db, word.id)).map((g) => g.name)).toEqual(['A', 'B']);
  });

  it('removing from one list leaves other lists, the word and its history', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const second = await createCustomCollection(db, 'İkinci', T0, 'de');
    await addWordsToCollection(db, second.id, [uuid('w-apfel')], T0);
    const before = await history(db, uuid('w-apfel'));
    await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')]);
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((g) => g.id)).toEqual([uuid('g-pdf'), second.id]);
    expect(await getWord(db, uuid('w-apfel'), 'de')).not.toBeNull();
    expect(await history(db, uuid('w-apfel'))).toEqual(before);
  });

  it('undoing a removal restores the exact membership', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await db.collectionMembers.get([uuid('g-custom'), uuid('w-apfel')]);
    const removed = await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')]);
    await restoreCollectionMembers(db, removed);
    expect(await db.collectionMembers.get([uuid('g-custom'), uuid('w-apfel')])).toEqual(before);
  });

  it('removes several words from one list at once, and only their memberships there', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss'), uuid('w-spinat'), uuid('w-morgen')], T0 + 5);
    const second = await createCustomCollection(db, 'İkinci', T0, 'de');
    await addWordsToCollection(db, second.id, [uuid('w-apfel'), uuid('w-fuss')], T0);
    const tables = async () => ({ words: await db.words.toArray(), cards: await db.cards.toArray(), logs: await db.reviewLogs.toArray(), rows: await db.importRows.toArray() });
    const before = await tables();
    const kept = (await db.collectionMembers.toArray()).filter((member) => member.collectionId !== uuid('g-custom') || member.wordId === uuid('w-morgen'));

    const removed = await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel'), uuid('w-fuss'), uuid('w-spinat'), uuid('w-apfel'), 'not-there']);
    expect(removed.map((member) => member.wordId).sort()).toEqual([uuid('w-apfel'), uuid('w-fuss'), uuid('w-spinat')]);
    expect(await db.collectionMembers.toArray()).toEqual(kept);
    expect(await tables()).toEqual(before);
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((collection) => collection.id)).toEqual([uuid('g-pdf'), second.id]);
    // Asked again, nothing is left to remove.
    expect(await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')])).toEqual([]);
  });

  it('undoing a batch puts back exactly what was removed, and skips a word deleted since', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss'), uuid('w-spinat')], T0 + 5);
    const before = await db.collectionMembers.toArray();
    const removed = await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel'), uuid('w-fuss'), uuid('w-spinat')]);
    await restoreCollectionMembers(db, removed);
    expect(await db.collectionMembers.toArray()).toEqual(before);

    const again = await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel'), uuid('w-spinat')]);
    await deleteWord(db, uuid('w-spinat'));
    await restoreCollectionMembers(db, again);
    expect((await db.collectionMembers.where('wordId').equals(uuid('w-spinat')).toArray())).toEqual([]);
    expect(await db.collectionMembers.get([uuid('g-custom'), uuid('w-apfel')])).toEqual(before.find((member) => member.collectionId === uuid('g-custom') && member.wordId === uuid('w-apfel')));
  });

  it('a batch removal that fails partway changes nothing', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss'), uuid('w-spinat')], T0 + 5);
    const before = await db.collectionMembers.toArray();
    const failing = (key: unknown) => {
      if (Array.isArray(key) && key[1] === uuid('w-spinat')) throw new Error('disk full');
    };
    db.collectionMembers.hook('deleting', failing);
    await expect(removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel'), uuid('w-fuss'), uuid('w-spinat')])).rejects.toThrow('disk full');
    db.collectionMembers.hook('deleting').unsubscribe(failing);
    expect(await db.collectionMembers.toArray()).toEqual(before);
  });

  it('a removal never touches learning data: the transaction cannot write to it', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await history(db, uuid('w-apfel'));
    await removeWordsFromCollection(db, uuid('g-custom'), [uuid('w-apfel')]);
    expect(await history(db, uuid('w-apfel'))).toEqual(before);
    expect(await getWord(db, uuid('w-apfel'), 'de')).not.toBeNull();
  });

  it('deleting a list removes memberships only', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const words = await db.words.toArray();
    const cards = await db.cards.toArray();
    const logs = await db.reviewLogs.toArray();
    const rows = await db.importRows.toArray();
    const sources = await db.sources.toArray();
    await deleteCollections(db, [uuid('g-custom')]);
    expect(await db.collections.get(uuid('g-custom'))).toBeUndefined();
    expect(await db.collectionMembers.filter((member) => member.collectionId === uuid('g-custom')).count()).toBe(0);
    expect(await db.words.toArray()).toEqual(words);
    expect(await db.cards.toArray()).toEqual(cards);
    expect(await db.reviewLogs.toArray()).toEqual(logs);
    expect(await db.importRows.toArray()).toEqual(rows);
    expect(await db.sources.toArray()).toEqual(sources);
    expect(await db.collectionMembers.get([uuid('g-pdf'), uuid('w-apfel')])).toBeTruthy();
  });

  it('deleting a source collection removes memberships only, and its source stays', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const words = await db.words.toArray();
    const rows = await db.importRows.toArray();
    const sources = await db.sources.toArray();
    await deleteCollections(db, [uuid('g-pdf')]);
    expect(await db.collections.get(uuid('g-pdf'))).toBeUndefined();
    expect(await db.collectionMembers.filter((member) => member.collectionId === uuid('g-pdf')).count()).toBe(0);
    expect(await db.collectionMembers.get([uuid('g-custom'), uuid('w-apfel')])).toBeTruthy();
    expect(await db.words.toArray()).toEqual(words);
    expect(await db.importRows.toArray()).toEqual(rows);
    expect(await db.sources.toArray()).toEqual(sources);
  });

  it('a delete that fails partway changes nothing', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const failing = (key: string) => {
      if (key === uuid('g-custom')) throw new Error('disk full');
    };
    db.collections.hook('deleting', failing);
    await expect(deleteCollections(db, [uuid('g-pdf'), uuid('g-custom')])).rejects.toThrow('disk full');
    db.collections.hook('deleting').unsubscribe(failing);
    expect(await db.collections.get(uuid('g-pdf'))).toBeTruthy();
    expect(await db.collectionMembers.get([uuid('g-pdf'), uuid('w-apfel')])).toBeTruthy();
    expect(await db.collectionMembers.get([uuid('g-custom'), uuid('w-apfel')])).toBeTruthy();
  });

  it('counts words as their own only when no other collection holds them', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss')], T0);
    expect(await previewCollectionDeletion(db, [uuid('g-custom')])).toEqual({ ownWordIds: [uuid('w-fuss')], sharedCount: 1 });
    const both = await previewCollectionDeletion(db, [uuid('g-custom'), uuid('g-pdf')]);
    expect(both.ownWordIds.sort()).toEqual([uuid('w-apfel'), uuid('w-fuss')]);
    expect(both.sharedCount).toBe(0);
  });

  it('deleting with words removes own words and everything of theirs, and nothing else', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss')], T0);
    const others = (await db.words.toArray()).filter((word) => word.id !== uuid('w-fuss'));
    const { ownWordIds } = await previewCollectionDeletion(db, [uuid('g-custom')]);
    await deleteCollectionsWithWords(db, [uuid('g-custom')], ownWordIds);
    expect(await db.words.toArray()).toEqual(others);
    expect(await db.cards.where('wordId').equals(uuid('w-fuss')).count()).toBe(0);
    expect(await db.cards.where('wordId').equals(uuid('w-apfel')).count()).toBe(2);
    expect(await db.collections.get(uuid('g-custom'))).toBeUndefined();
    expect(await db.collectionMembers.get([uuid('g-pdf'), uuid('w-apfel')])).toBeTruthy();
    expect(await db.importRows.get([uuid('s1'), 1, 0, uuid('w-apfel')])).toBeTruthy();
  });

  it('a word not shown, or one that joined another list since, is never deleted', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await addWordsToCollection(db, uuid('g-custom'), [uuid('w-fuss'), uuid('w-morgen')], T0);
    const { ownWordIds } = await previewCollectionDeletion(db, [uuid('g-custom')]);
    const later = await createCustomCollection(db, 'Sonra', T0, 'de');
    await addWordsToCollection(db, later.id, [uuid('w-fuss')], T0);
    await deleteCollectionsWithWords(db, [uuid('g-custom')], ownWordIds.filter((id) => id !== uuid('w-morgen')).concat(uuid('w-spinat')));
    expect(await db.words.get(uuid('w-fuss'))).toBeTruthy();
    expect(await db.words.get(uuid('w-morgen'))).toBeTruthy();
    expect(await db.words.get(uuid('w-spinat'))).toBeTruthy();
    expect(await db.collections.get(uuid('g-custom'))).toBeUndefined();
  });

  it('deleting with words rolls back completely when any step fails', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = { words: await db.words.toArray(), cards: await db.cards.toArray(), logs: await db.reviewLogs.toArray(), rows: await db.importRows.toArray(), collections: await db.collections.toArray(), members: await db.collectionMembers.toArray() };
    const failing = () => {
      throw new Error('disk full');
    };
    db.collections.hook('deleting', failing);
    await expect(deleteCollectionsWithWords(db, [uuid('g-pdf'), uuid('g-custom')], [uuid('w-apfel')])).rejects.toThrow('disk full');
    db.collections.hook('deleting').unsubscribe(failing);
    expect({ words: await db.words.toArray(), cards: await db.cards.toArray(), logs: await db.reviewLogs.toArray(), rows: await db.importRows.toArray(), collections: await db.collections.toArray(), members: await db.collectionMembers.toArray() }).toEqual(before);
  });

  it('a missing collection is passed over, so another tab having deleted it first is no error', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteCollections(db, ['gone', uuid('g-custom')]);
    expect(await db.collections.get(uuid('g-custom'))).toBeUndefined();
  });

  it('protects the words of a source collection from every edit', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await db.collectionMembers.toArray();
    await expect(addWordsToCollection(db, uuid('g-pdf'), [uuid('w-fuss')], T0)).rejects.toBeInstanceOf(ProtectedCollectionError);
    await expect(removeWordsFromCollection(db, uuid('g-pdf'), [uuid('w-apfel')])).rejects.toBeInstanceOf(ProtectedCollectionError);
    await expect(removeWordsFromCollection(db, uuid('g-pdf'), [uuid('w-apfel')])).rejects.toBeInstanceOf(ProtectedCollectionError);
    await expect(restoreCollectionMembers(db, [{ collectionId: uuid('g-pdf'), wordId: uuid('w-fuss'), addedAt: T0 }])).rejects.toBeInstanceOf(ProtectedCollectionError);
    await expect(setWordCustomCollections(db, uuid('w-apfel'), [uuid('g-pdf')], T0)).rejects.toBeInstanceOf(ProtectedCollectionError);
    await expect(renameCollection(db, 'gone', 'x')).rejects.toThrow();
    expect(await db.collectionMembers.toArray()).toEqual(before);
    // A PDF collection may be renamed; its memberships stay as they were.
    await renameCollection(db, uuid('g-pdf'), 'Bölüm 1');
    expect(await db.collections.get(uuid('g-pdf'))).toMatchObject({ kind: 'pdf', name: 'Bölüm 1', sourceId: uuid('s1') });
    expect(await db.collectionMembers.toArray()).toEqual(before);
  });

  it('setting a word\'s lists leaves source memberships alone', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const second = await createCustomCollection(db, 'İkinci', T0, 'de');
    await setWordCustomCollections(db, uuid('w-apfel'), [second.id], T0 + 1);
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((g) => g.id)).toEqual([uuid('g-pdf'), second.id]);
    await setWordCustomCollections(db, uuid('w-apfel'), [], T0 + 1);
    expect((await listCollectionsOfWord(db, uuid('w-apfel'))).map((g) => g.id)).toEqual([uuid('g-pdf')]);
  });

  it('setting the lists of a word deleted meanwhile writes nothing, and backups stay good', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteWord(db, uuid('w-fuss'));
    const before = await db.collectionMembers.toArray();
    await expect(setWordCustomCollections(db, uuid('w-fuss'), [uuid('g-custom')], T0 + 1)).rejects.toBeInstanceOf(WordNotFoundError);
    expect(await db.collectionMembers.toArray()).toEqual(before);
    expect(parseBackup(await exportBackupText(db, T0 + 2)).ok).toBe(true);
  });

  it('setting a word\'s lists changes none of them when one was deleted meanwhile', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const gone = await createCustomCollection(db, 'Gone', T0, 'de');
    const kept = await createCustomCollection(db, 'Kept', T0, 'de');
    await deleteCollections(db, [gone.id]);
    const before = await db.collectionMembers.toArray();
    await expect(setWordCustomCollections(db, uuid('w-apfel'), [kept.id, gone.id], T0 + 1)).rejects.toThrow();
    expect(await db.collectionMembers.toArray()).toEqual(before);
  });

  it('deleting a word and setting its lists at the same moment never leaves a membership behind', async () => {
    for (const deleteFirst of [true, false]) {
      const db = await fresh();
      await seedLibrary(db);
      const remove = () => deleteWord(db, uuid('w-fuss'));
      const set = () => setWordCustomCollections(db, uuid('w-fuss'), [uuid('g-custom')], T0 + 1);
      await Promise.allSettled(deleteFirst ? [remove(), set()] : [set(), remove()]);
      expect(await db.words.get(uuid('w-fuss'))).toBeUndefined();
      expect(await db.collectionMembers.where('wordId').equals(uuid('w-fuss')).count()).toBe(0);
    }
  });
});

describe('committing an import', () => {
  const source = { language: 'de' as const, fileName: 'liste.csv', fileHash: 'hash-a' };
  const draft = (id: string, term: string, article: string, meaning: string, extra: Partial<ImportDraft> = {}) => blankDraft(id, Number(id), { term, article, meaning, ...extra });
  const commit = (db: AppDatabase, drafts: ImportDraft[], target: ImportTarget = { kind: 'none' }, fileHash = 'hash-a') => commitImport(db, { source: { ...source, fileHash }, drafts, target }, T0);

  it('creates new words, links existing ones and records the source', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await history(db, uuid('w-apfel'));
    const summary = await commit(db, [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Apfel', 'der', 'elma, alma'), draft('3', 'x', '', '', { excluded: true })]);
    expect(summary).toMatchObject({ rows: 3, created: 1, existing: 1, repeats: 0, linked: 1, meaningsAdded: 1, excluded: 0, invalid: 1, collection: null });
    expect(await db.words.where('[language+identityKey]').equals(['de', 'Apfel|der']).count()).toBe(1);
    expect((await db.words.get(uuid('w-apfel')))?.meanings).toEqual(['elma', 'alma']);
    expect(await history(db, uuid('w-apfel'))).toEqual(before);
    expect((await listOriginsOfWord(db, uuid('w-apfel'))).map(({ source }) => source.fileName).sort()).toEqual(['bolum-1.pdf', 'liste.csv']);
    // The rows that became words, and nothing of the one left out.
    const birne = (await listWords(db, 'de')).find((word) => word.term === 'Birne')!;
    const added = (await db.sources.where('[language+fileHash]').equals(['de', 'hash-a']).first())!;
    expect(await rowsOfSource(db, added.id).toArray()).toEqual([
      { sourceId: added.id, page: 0, rowIndex: 1, wordId: birne.id },
      { sourceId: added.id, page: 0, rowIndex: 2, wordId: uuid('w-apfel') },
    ]);
  });

  it('makes one record for repeats in a batch, keeping every meaning', async () => {
    const db = await fresh();
    const summary = await commit(db, [draft('1', 'Apfel', 'der', 'elma'), draft('2', 'Apfel', 'der', 'elma, alma')]);
    expect(summary).toMatchObject({ rows: 2, created: 1, existing: 0, repeats: 1, linked: 0 });
    expect((await listWords(db, 'de')).map((w) => w.meanings)).toEqual([['elma', 'alma']]);
  });

  it('applies answers to ambiguous rows', async () => {
    const db = await fresh();
    const bank = await save(db, 'Bank', 'die', 'banka');
    const see = await save(db, 'See', 'der', 'göl');
    const summary = await commit(db, [draft('1', 'Bank', 'die', 'sıra', { choice: SEPARATE }), draft('2', 'See', 'die', 'deniz', { choice: SEPARATE }), draft('3', 'Bank', 'die', 'kurum', { choice: bank.id })]);
    expect(summary).toMatchObject({ created: 2, existing: 1, repeats: 0, linked: 1, meaningsAdded: 1 });
    expect((await db.words.get(bank.id))?.meanings).toEqual(['banka', 'kurum']);
    expect((await db.words.get(see.id))?.meanings).toEqual(['göl']);
    expect((await listWords(db, 'de')).length).toBe(4);
  });

  it('joins a batch row when asked', async () => {
    const db = await fresh();
    const summary = await commit(db, [draft('1', 'Bank', 'die', 'banka'), draft('2', 'Bank', 'die', 'sıra', { choice: rowRef('1') })]);
    expect(summary).toMatchObject({ created: 1, existing: 0, repeats: 1, linked: 0, meaningsAdded: 1 });
    expect((await listWords(db, 'de'))[0]?.meanings).toEqual(['banka', 'sıra']);
  });

  it('refuses unresolved or invalid rows and writes nothing', async () => {
    const db = await fresh();
    await save(db, 'Bank', 'die', 'banka');
    await expect(commit(db, [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Bank', 'die', 'sıra')])).rejects.toBeInstanceOf(ImportNotReadyError);
    await expect(commit(db, [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Elma', '', '')])).rejects.toBeInstanceOf(ImportNotReadyError);
    expect(await db.words.count()).toBe(1);
    expect(await db.sources.count()).toBe(0);
    expect(await db.importRows.count()).toBe(0);
  });

  it('judges again at commit time, so a stale review cannot duplicate', async () => {
    const db = await fresh();
    const drafts = [draft('1', 'Apfel', 'der', 'elma')];
    await save(db, 'Apfel', 'der', 'elma');
    expect(await commit(db, drafts)).toMatchObject({ created: 0, existing: 1, linked: 1 });
    expect(await db.words.count()).toBe(1);
  });

  it('rolls everything back when a write fails', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const before = await createBackup(db, T0);
    const failing = () => {
      throw new Error('disk full');
    };
    let calls = 0;
    const failSecond = () => {
      if (++calls === 2) failing();
    };
    db.importRows.hook('creating', failSecond);
    await expect(commit(db, [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Apfel', 'der', 'elma, alma'), draft('3', 'Kirsche', 'die', 'kiraz')], { kind: 'new_collection', name: 'Yeni' })).rejects.toThrow('disk full');
    db.importRows.hook('creating').unsubscribe(failSecond);
    expect(await createBackup(db, T0)).toEqual(before);
  });

  it('puts words in a chosen or new list, without changing source collections', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const summary = await commit(db, [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Apfel', 'der', 'elma')], { kind: 'new_collection', name: 'Meyveler' });
    expect(summary.collection?.name).toBe('Meyveler');
    const opened = await getCollectionWithWords(db, summary.collection!.id, 'de');
    expect(opened?.words.map((w) => w.term)).toEqual(['Apfel', 'Birne']);
    expect(await db.collectionMembers.get([uuid('g-pdf'), uuid('w-apfel')])).toEqual({ collectionId: uuid('g-pdf'), wordId: uuid('w-apfel'), addedAt: T0 });
    const again = await commit(db, [draft('1', 'Kirsche', 'die', 'kiraz')], { kind: 'collection', id: uuid('g-custom') }, 'hash-b');
    expect(again.collection?.id).toBe(uuid('g-custom'));
    await expect(commit(db, [draft('1', 'Pflaume', 'die', 'erik')], { kind: 'collection', id: uuid('g-pdf') }, 'hash-c')).rejects.toBeInstanceOf(ImportNotReadyError);
    expect(await db.words.filter((w) => w.term === 'Pflaume').count()).toBe(0);
  });

  it('removing a word from a list keeps its source', async () => {
    const db = await fresh();
    const summary = await commit(db, [draft('1', 'Birne', 'die', 'armut')], { kind: 'new_collection', name: 'Meyveler' });
    const [word] = await listWords(db, 'de');
    await removeWordsFromCollection(db, summary.collection!.id, [word!.id]);
    expect((await listOriginsOfWord(db, word!.id)).map(({ source }) => source.fileName)).toEqual(['liste.csv']);
    await deleteCollections(db, [summary.collection!.id]);
    expect((await listOriginsOfWord(db, word!.id)).map(({ source }) => source.fileName)).toEqual(['liste.csv']);
  });

  it('importing the same source twice reuses its record and adds no duplicates', async () => {
    const db = await fresh();
    const drafts = [draft('1', 'Birne', 'die', 'armut'), draft('2', 'Apfel', 'der', 'elma')];
    await commit(db, drafts);
    const again = await commit(db, drafts);
    expect(again).toMatchObject({ created: 0, existing: 2, linked: 0, sourceReused: true });
    expect(await db.sources.count()).toBe(1);
    expect(await db.importRows.count()).toBe(2);
    expect(await db.words.count()).toBe(2);
  });

  it('counts every row once: saved words, batch repeats, excluded and invalid stay apart', async () => {
    const db = await fresh();
    await seedLibrary(db);
    const summary = await commit(db, [
      draft('1', 'Apfel', 'der', 'elma'),
      draft('2', 'Apfel', 'der', 'elma'),
      draft('3', 'Birne', 'die', 'armut'),
      draft('4', 'Birne', 'die', 'armut'),
      draft('5', 'Kirsche', 'die', 'kiraz', { excluded: true }),
      draft('6', 'Pflaume', 'die', '', { excluded: true }),
    ]);
    expect(summary).toMatchObject({ rows: 6, created: 1, existing: 1, repeats: 2, excluded: 1, invalid: 1, linked: 1 });
    expect(summary.created + summary.existing + summary.repeats + summary.excluded + summary.invalid).toBe(summary.rows);
  });

  it('counts a saved word as linked only when it gains a source or a collection', async () => {
    const db = await fresh();
    const drafts = [draft('1', 'Apfel', 'der', 'elma')];
    await save(db, 'Apfel', 'der', 'elma');
    expect(await commit(db, drafts)).toMatchObject({ existing: 1, linked: 1 });
    expect(await commit(db, drafts)).toMatchObject({ existing: 1, linked: 0 });
    expect(await commit(db, drafts, { kind: 'new_collection', name: 'Meyveler' })).toMatchObject({ existing: 1, linked: 1 });
  });

  it('keeps every place a word is listed in, without doubling them on a second import', async () => {
    const db = await fresh();
    const drafts = [draft('1', 'Apfel', 'der', 'elma'), draft('2', 'Apfel', 'der', 'elma')];
    await commit(db, drafts);
    expect((await db.importRows.toArray()).map((row) => row.rowIndex).sort()).toEqual([1, 2]);
    await commit(db, drafts);
    expect(await db.importRows.count()).toBe(2);
  });

  it('makes a fresh word from a deleted one, with no history, instead of colliding', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await deleteWord(db, uuid('w-apfel'));
    expect(await commit(db, [draft('1', 'Apfel', 'der', 'elma')])).toMatchObject({ created: 1 });
    const again = (await listWords(db, 'de')).find((word) => word.term === 'Apfel')!;
    expect(again.id).not.toBe(uuid('w-apfel'));
    expect(await history(db, again.id)).toEqual({ cards: [], logs: [] });
  });

  it('keeps German and Turkish characters exactly', async () => {
    const db = await fresh();
    await commit(db, [draft('1', 'Größe', 'die', 'büyüklük, ıspanak, İnce')]);
    const [word] = await listWords(db, 'de');
    expect(word).toMatchObject({ term: 'Größe', meanings: ['büyüklük', 'ıspanak', 'İnce'] });
  });
});

describe('collections, sources and warnings in backups', () => {
  it('survives a full round trip with history, and the restored data still behaves', async () => {
    const source = await fresh();
    await seedLibrary(source);
    await setFavorite(source, uuid('w-apfel'), true, T0 + 1);
    const list = await createCustomCollection(source, 'Şık kelimeler', T0, 'de');
    const bank = await save(source, 'Bank', 'die', 'banka');
    await addWord(source, entry('Bank', 'die', 'sıra'), SEPARATE, [list.id], T0, 'de');
    await commitImport(source, { source: { language: 'de', fileName: '', fileHash: 'paste-1' }, drafts: [blankDraft('1', 0, { term: 'Größe', article: 'die', meaning: 'boy' }), blankDraft('2', 1, { term: 'Apfel', article: 'der', meaning: 'elma, alma' })], target: { kind: 'collection', id: list.id } }, T0);
    await deleteWord(source, uuid('w-fuss'));

    const before = await createBackup(source, T0);
    const parsed = parseBackup(await exportBackupText(source, T0));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await fresh();
    await restoreBackup(target, parsed.backup);
    const after = await createBackup(target, T0);

    for (const table of ['words', 'cards', 'reviewLogs', 'collections', 'collectionMembers', 'sources', 'importRows'] as const) expect(after.tables[table], table).toEqual(before.tables[table]);

    expect((await target.words.get(uuid('w-apfel')))?.favoritedAt).toBe(T0 + 1);
    expect((await target.words.get(bank.id))?.article).toBe('die');
    expect(await target.words.get(uuid('w-fuss'))).toBeUndefined();
    expect((await listOriginsOfWord(target, uuid('w-apfel'))).map(({ source }) => source.fileName).sort()).toEqual(['', 'bolum-1.pdf']);
    const again = await addWord(target, entry('Fuß', 'der', 'ayak'), null, [], T0, 'de');
    if (again.kind !== 'saved') throw new Error('not saved');
    await saveReview(target, { word: again.word, track: 'to_word', expected: null, result: 'correct', correct: true, hinted: false, at: T0, retry: false });
    expect(await target.reviewLogs.where('wordId').equals(again.word.id).count()).toBe(1);
  });

  it('accepts an older backup without those records', async () => {
    const source = await fresh();
    await seedLibrary(source);
    const parsed = parseBackup(await exportBackupText(source, T0));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const target = await fresh();
    await restoreBackup(target, parsed.backup);
    // The seed was never saved by the current code, like a backup from an older version.
    expect((await updateWord(target, uuid('w-apfel'), entry('Apfel', 'der', 'elma'), T0)).id).toBe(uuid('w-apfel'));
  });
});

describe('sorting', () => {
  it('is alphabetical in German and stable for equal spellings', async () => {
    const db = await fresh();
    await save(db, 'Zebra', 'das', 'zebra');
    await save(db, 'Äpfel', null, 'elmalar');
    await save(db, 'See', 'die', 'deniz');
    await addWord(db, entry('See', 'der', 'göl'), SEPARATE, [], T0, 'de');
    await save(db, 'Apfel', 'der', 'elma');
    const list = await listWords(db, 'de');
    expect(list.map((w) => `${w.article ?? ''} ${w.term}`.trim())).toEqual(['der Apfel', 'Äpfel', 'der See', 'die See', 'das Zebra']);
  });
});
