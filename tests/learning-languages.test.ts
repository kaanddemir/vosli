import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { blankDraft, SEPARATE } from '../src/core/importReview';
import { type AppDatabase, openDatabase } from '../src/data/db';
import { addWordsToCollection, createCustomCollection, CollectionNameError, restoreCollectionMembers, setWordCustomCollections } from '../src/data/collections';
import { commitImport, rowsOfSource } from '../src/data/importCommit';
import { completeOnboarding, readLearningLanguage, readOnboarding, saveLearningLanguage } from '../src/data/learningMeta';
import { loadPracticeData } from '../src/data/practice';
import { countLibrary, listWords, listCustomCollections, listCollectionSummaries } from '../src/data/repository';
import { loadReviewData } from '../src/data/smartReview';
import type { LearningLanguage } from '../src/data/types';
import { addWord, insertWord, LanguageMismatchError, updateWord } from '../src/data/words';
import { makeCard, makeWord, T0, uniqueDbName } from './support/fixtures';
import { seedLibrary } from './support/seed';
import { uuid } from './support/ids';

const open: AppDatabase[] = [];
const track = <T extends AppDatabase>(db: T): T => {
  open.push(db);
  return db;
};
afterEach(() => open.splice(0).forEach((db) => db.close()));

const draft = (term: string, article: 'der' | 'die' | 'das' | null, meaning: string) => ({ term, article, meanings: [meaning], plural: null });

describe('the learning language and the first-start choice', () => {
  it('leaves a new database without a first-start record, however often it opens, so the welcome appears', async () => {
    const name = uniqueDbName();
    const first = await openDatabase({ name });
    expect(await readOnboarding(first)).toBeNull();
    expect(await readLearningLanguage(first)).toBe('de');
    first.close();
    const again = track(await openDatabase({ name }));
    expect(await readOnboarding(again)).toBeNull();
    expect(await again.meta.get('learningLanguage')).toBeUndefined();
  });

  it('saves the welcome choice, language and record together, and never over a settled one', async () => {
    const db = track(await openDatabase({ name: uniqueDbName() }));
    expect(await completeOnboarding(db, 'en', 11)).toEqual({ via: 'welcome', at: 11 });
    expect(await readLearningLanguage(db)).toBe('en');
    // A second tab finishing the same welcome changes nothing that is settled.
    expect(await completeOnboarding(db, 'de', 12)).toEqual({ via: 'welcome', at: 11 });
    expect(await readLearningLanguage(db)).toBe('en');
  });

  it('writes neither part of the welcome choice when saving fails', async () => {
    const db = track(await openDatabase({ name: uniqueDbName() }));
    const failing = () => {
      throw new Error('quota exceeded');
    };
    db.meta.hook('creating', failing);
    await expect(completeOnboarding(db, 'en', 11)).rejects.toBeTruthy();
    db.meta.hook('creating').unsubscribe(failing);
    expect(await readOnboarding(db)).toBeNull();
    expect(await db.meta.get('learningLanguage')).toBeUndefined();
  });

  it('switches the workspace without touching how it was first settled, or any schedule', async () => {
    const db = track(await openDatabase({ name: uniqueDbName() }));
    await seedLibrary(db);
    await completeOnboarding(db, 'de', 1);
    const cards = await db.cards.toArray();
    await saveLearningLanguage(db, 'en');
    expect(await readLearningLanguage(db)).toBe('en');
    expect(await readOnboarding(db)).toEqual({ via: 'welcome', at: 1 });
    expect(await db.cards.toArray()).toEqual(cards);
  });

  it('never changes a settled learning language or onboarding on a later start', async () => {
    const name = uniqueDbName();
    const first = await openDatabase({ name });
    await first.meta.bulkPut([
      { key: 'learningLanguage', value: 'en' },
      { key: 'onboarding', value: { via: 'restore', at: 42 } },
    ]);
    first.close();
    const again = track(await openDatabase({ name }));
    expect(await readLearningLanguage(again)).toBe('en');
    expect(await readOnboarding(again)).toEqual({ via: 'restore', at: 42 });
  });
});

describe('the database keeps learning languages apart', () => {
  const fresh = async () => track(await openDatabase({ name: uniqueDbName() }));

  it('lets the same spelling be a word in both languages, once in each', async () => {
    const db = await fresh();
    await db.words.bulkAdd([makeWord(uuid('de-also'), 'also', null, 'yani'), makeWord(uuid('en-also'), 'also', null, 'ayrıca', 'en')]);
    await expect(db.words.add(makeWord(uuid('de-also-2'), 'also', null, 'öyleyse'))).rejects.toMatchObject({ name: 'ConstraintError' });
    await expect(db.words.add(makeWord(uuid('en-also-2'), 'also', null, 'de', 'en'))).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('lets the same file be a source in both languages, once in each', async () => {
    const db = await fresh();
    const source = (id: string, language: LearningLanguage) => ({ id, language, fileName: 'a.pdf', fileHash: 'same', importedAt: T0 });
    await db.sources.bulkAdd([source(uuid('s-de'), 'de'), source(uuid('s-en'), 'en')]);
    await expect(db.sources.add(source(uuid('s-de-2'), 'de'))).rejects.toMatchObject({ name: 'ConstraintError' });
  });

  it('compares a new word only with its own language', async () => {
    const db = await fresh();
    const german = await addWord(db, draft('also', null, 'yani'), null, [], T0, 'de');
    const english = await addWord(db, draft('also', null, 'yani'), null, [], T0, 'en');
    expect(german.kind).toBe('saved');
    expect(english.kind).toBe('saved');
    if (german.kind !== 'saved' || english.kind !== 'saved') return;
    expect(english.word.id).not.toBe(german.word.id);
    expect(english.word.language).toBe('en');
    expect(english.word.identityKey).toBe(german.word.identityKey);
    // Within a language the existing rules still apply: the same word again joins it.
    const repeat = await addWord(db, draft('also', null, 'yani'), null, [], T0, 'en');
    expect(repeat.kind).toBe('conflict');
  });

  it('refuses German articles on words of another language', async () => {
    const db = await fresh();
    await expect(addWord(db, draft('Apple', 'der', 'elma'), null, [], T0, 'en')).rejects.toBeInstanceOf(LanguageMismatchError);
    const saved = await addWord(db, draft('apple', null, 'elma'), null, [], T0, 'en');
    if (saved.kind !== 'saved') throw new Error('not saved');
    await expect(updateWord(db, saved.word.id, draft('apple', 'die', 'elma'), T0)).rejects.toBeInstanceOf(LanguageMismatchError);
    expect(await db.words.count()).toBe(1);
    expect((await db.words.get(saved.word.id))?.article).toBeNull();
  });

  it('never links a word to a collection of another language, and writes nothing when asked to', async () => {
    const db = await fresh();
    const germanList = await createCustomCollection(db, 'Liste', T0, 'de');
    const english = await db.transaction('rw', [db.words, db.cards, db.reviewLogs, db.collectionMembers, db.importRows], () => insertWord(db, draft('apple', null, 'elma'), T0, 'en'));

    await expect(addWordsToCollection(db, germanList.id, [english.id], T0)).rejects.toBeInstanceOf(LanguageMismatchError);
    await expect(setWordCustomCollections(db, english.id, [germanList.id], T0)).rejects.toBeInstanceOf(LanguageMismatchError);
    await expect(restoreCollectionMembers(db, [{ collectionId: germanList.id, wordId: english.id, addedAt: T0 }])).rejects.toBeInstanceOf(LanguageMismatchError);
    await expect(addWord(db, draft('pear', null, 'armut'), null, [germanList.id], T0, 'en')).rejects.toBeInstanceOf(LanguageMismatchError);
    expect(await db.collectionMembers.count()).toBe(0);
    expect((await db.words.toArray()).map((word) => word.term)).toEqual(['apple']);
  });

  it('keeps collection names unique within a language only', async () => {
    const db = await fresh();
    await createCustomCollection(db, 'Week 1', T0, 'de');
    await expect(createCustomCollection(db, 'Week 1', T0, 'en')).resolves.toMatchObject({ language: 'en' });
    await expect(createCustomCollection(db, 'week 1', T0, 'de')).rejects.toMatchObject({ problem: 'taken' } satisfies Partial<CollectionNameError>);
  });

  it('imports into one language: another language’s source, words and collections are never reused', async () => {
    const db = await fresh();
    const rows = [blankDraft('1', 0, { term: 'Apfel', article: 'der', meaning: 'elma' })];
    const german = await commitImport(db, { source: { language: 'de', fileName: 'a.csv', fileHash: 'same' }, drafts: rows, target: { kind: 'none' } }, T0);
    const englishRows = [blankDraft('2', 0, { term: 'apple', article: '', meaning: 'elma' })];
    const english = await commitImport(db, { source: { language: 'en', fileName: 'a.csv', fileHash: 'same' }, drafts: englishRows, target: { kind: 'new_collection', name: 'Fruit' } }, T0);

    expect(german.created).toBe(1);
    expect(english.created).toBe(1);
    expect(english.sourceReused).toBe(false);
    const sources = await db.sources.toArray();
    expect(sources.map((source) => source.language).sort()).toEqual(['de', 'en']);
    const englishWord = (await db.words.where('language').equals('en').toArray())[0]!;
    const englishSource = sources.find((source) => source.language === 'en')!;
    expect((await rowsOfSource(db, englishSource.id).toArray()).map((row) => row.wordId)).toEqual([englishWord.id]);
    expect(english.collection?.language).toBe('en');

    const germanList = await createCustomCollection(db, 'Liste', T0, 'de');
    await expect(commitImport(db, { source: { language: 'en', fileName: '', fileHash: 'other' }, drafts: [blankDraft('3', 0, { term: 'pear', meaning: 'armut' })], target: { kind: 'collection', id: germanList.id } }, T0)).rejects.toBeInstanceOf(LanguageMismatchError);
    expect(await db.words.where('language').equals('en').count()).toBe(1);
  });

  it('lists, counts and studies one language at a time', async () => {
    const db = await fresh();
    await seedLibrary(db);
    await db.words.bulkAdd([makeWord(uuid('en-apple'), 'apple', null, 'elma', 'en'), makeWord(uuid('en-pear'), 'pear', null, 'armut', 'en')]);
    await db.cards.add(makeCard(uuid('en-apple'), 'to_meaning'));
    const englishList = await createCustomCollection(db, 'Fruit', T0, 'en');
    await addWordsToCollection(db, englishList.id, [uuid('en-apple')], T0);

    expect((await listWords(db, 'en')).map((word) => word.id).sort()).toEqual([uuid('en-apple'), uuid('en-pear')]);
    expect((await listWords(db, 'de')).every((word) => word.language === 'de')).toBe(true);
    expect((await listCollectionSummaries(db, 'en')).map((summary) => [summary.collection.name, summary.wordCount])).toEqual([['Fruit', 1]]);
    expect((await listCollectionSummaries(db, 'de')).map((summary) => summary.collection.id)).toEqual([uuid('g-pdf'), uuid('g-custom')]);
    expect((await listCustomCollections(db, 'de')).map((collection) => collection.id)).toEqual([uuid('g-custom')]);

    const review = await loadReviewData(db, null, 'de');
    expect(review.cards.some((card) => card.wordId === uuid('en-apple'))).toBe(false);
    const english = await loadReviewData(db, null, 'en');
    expect(english.cards.map((card) => card.wordId)).toEqual([uuid('en-apple')]);
    const practice = await loadPracticeData(db, null, 'en');
    expect(practice.members.map((member) => member.wordId)).toEqual([uuid('en-apple')]);
    expect(practice.history).toEqual([]);

    expect(await countLibrary(db)).toEqual({ words: { de: 5, en: 2, other: 0 }, collections: 3, reviewLogs: 2 });
  });

  it('keeps the German rules for German words', async () => {
    const db = await fresh();
    const first = await addWord(db, draft('See', 'der', 'göl'), null, [], T0, 'de');
    const second = await addWord(db, draft('See', 'die', 'deniz'), null, [], T0, 'de');
    expect(first.kind).toBe('saved');
    expect(second.kind).toBe('conflict');
    const separate = await addWord(db, draft('See', 'die', 'deniz'), SEPARATE, [], T0, 'de');
    expect(separate.kind).toBe('saved');
    expect(await db.words.where('language').equals('de').count()).toBe(2);
  });
});
