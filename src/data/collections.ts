import Dexie from 'dexie';
import { normalizeText } from '../core/identity';
import { newId } from '../core/id';
import { COLLECTION_NAME_MAX, fieldLength } from '../core/limits';
import { hasBrokenText } from '../core/records';
import type { AppDatabase } from './db';
import type { Collection, CollectionMember, LearningLanguage, Word } from './types';
import { noteUnsaved } from './unsaved';
import { LanguageMismatchError, purgeWords, WordNotFoundError, wordTables } from './words';

export type CollectionNameProblem = 'empty' | 'taken' | 'too_long' | 'unreadable';

export class CollectionNameError extends Error {
  override readonly name = 'CollectionNameError';
  constructor(readonly problem: CollectionNameProblem) {
    super(problem);
  }
}

/**
 * A PDF collection records where words came from, so its words cannot be changed, only the whole collection
 * deleted. It may be renamed, because a new import finds it by its source.
 */
export class ProtectedCollectionError extends Error {
  override readonly name = 'ProtectedCollectionError';
}

class CollectionNotFoundError extends Error {
  override readonly name = 'CollectionNotFoundError';
}

/**
 * Whether a learner would read two names as one: they differ in capitals at most. A capital I has two small letters,
 * i and Turkish ı, and nothing says which a name means, so either makes a match. Written small, the two stay apart,
 * as accents do.
 */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [normalizeText(a), normalizeText(b)];
  return x.toLowerCase() === y.toLowerCase() || x.toLocaleLowerCase('tr') === y.toLocaleLowerCase('tr');
}

/** What is wrong with a name by itself. Whether it is taken only the database knows. */
export function nameProblemOf(name: string): Exclude<CollectionNameProblem, 'taken'> | null {
  const clean = normalizeText(name);
  if (!clean) return 'empty';
  if (fieldLength(clean) > COLLECTION_NAME_MAX) return 'too_long';
  return hasBrokenText(clean) ? 'unreadable' : null;
}

/** Said at once, while the name is typed or pasted. Anything else waits until it is saved. */
export const liveNameProblem = (name: string): 'too_long' | null => (nameProblemOf(name) === 'too_long' ? 'too_long' : null);

/** The name as it is stored. */
export function cleanCollectionName(name: string): string {
  const problem = nameProblemOf(name);
  if (problem) throw new CollectionNameError(problem);
  return normalizeText(name);
}

/**
 * Names are unique within their kind and language, as the importer keeps PDF names unique: a list may share a name
 * with a PDF, and a German list with an English one.
 */
async function checkName(db: AppDatabase, name: string, ownId: string | null, language: LearningLanguage, kind: 'custom' | 'pdf' = 'custom'): Promise<string> {
  const clean = cleanCollectionName(name);
  const taken = await db.collections.where('kind').equals(kind).filter((collection) => collection.language === language && collection.id !== ownId && sameName(collection.name, clean)).count();
  if (taken) throw new CollectionNameError('taken');
  return clean;
}

async function customCollection(db: AppDatabase, id: string): Promise<Collection> {
  const collection = await db.collections.get(id);
  if (!collection) throw new CollectionNotFoundError(id);
  if (collection.kind !== 'custom') throw new ProtectedCollectionError(id);
  return collection;
}

/** A word and a collection may only be linked when they belong to the same learning language. */
export function assertSameLanguage(collection: Pick<Collection, 'id' | 'language'>, word: Pick<Word, 'id' | 'language'>): void {
  if (collection.language !== word.language) throw new LanguageMismatchError(`Word ${word.id} (${word.language}) cannot join collection ${collection.id} (${collection.language})`);
}

export async function createCustomCollection(db: AppDatabase, name: string, now: number, language: LearningLanguage): Promise<Collection> {
  return db.transaction('rw', db.collections, async () => {
    const clean = await checkName(db, name, null, language);
    const last = await db.collections.orderBy('position').last();
    const collection: Collection = { id: newId(), language, kind: 'custom', name: clean, position: (last?.position ?? -1) + 1, sourceId: null, createdAt: now };
    await db.collections.add(collection);
    return collection;
  });
}

/** Changes only the name. The id, the source and every membership stay, so nothing that points at the collection changes. */
export async function renameCollection(db: AppDatabase, id: string, name: string, now = Date.now()): Promise<void> {
  await db.transaction('rw', db.collections, db.meta, async () => {
    const collection = await db.collections.get(id);
    if (!collection) throw new CollectionNotFoundError(id);
    // Kept as it is, even where another collection was given a name that now counts as the same.
    if (normalizeText(name) === collection.name) return;
    const clean = await checkName(db, name, id, collection.language, collection.kind);
    await db.collections.update(id, { name: clean });
    await noteUnsaved(db, now);
  });
}

/**
 * Removes any collections, PDF ones included, with their memberships, all or none. Words, cards,
 * review logs, sources and import rows are outside the transaction, so they stay: a word shared with another
 * collection stays in it, and a PDF imported again is still recognized and gets its collection back.
 */
export async function deleteCollections(db: AppDatabase, ids: readonly string[], now = Date.now()): Promise<void> {
  await db.transaction('rw', db.collections, db.collectionMembers, db.meta, async () => {
    for (const id of ids) {
      await db.collectionMembers.where('[collectionId+wordId]').between([id, Dexie.minKey], [id, Dexie.maxKey]).delete();
      await db.collections.delete(id);
    }
    await noteUnsaved(db, now);
  });
}

export interface CollectionDeletionPreview {
  /** Words in these collections and no others. */
  ownWordIds: string[];
  /** Words in these collections that another collection also holds. They always stay. */
  sharedCount: number;
}

/** Runs inside the caller's transaction when there is one. */
export async function previewCollectionDeletion(db: AppDatabase, ids: readonly string[]): Promise<CollectionDeletionPreview> {
  const chosen = new Set(ids);
  const members = await db.collectionMembers.toArray();
  const inChosen = new Set(members.filter((member) => chosen.has(member.collectionId)).map((member) => member.wordId));
  const elsewhere = new Set(members.filter((member) => !chosen.has(member.collectionId)).map((member) => member.wordId));
  const held = await db.words.where('id').anyOf([...inChosen]).primaryKeys();
  return { ownWordIds: held.filter((id) => !elsewhere.has(id)), sharedCount: held.filter((id) => elsewhere.has(id)).length };
}

/**
 * Removes collections and, permanently, the words only they hold, all or none. Only words the learner was
 * shown are removed, and each is checked again here: one that joined another list since then stays.
 */
export async function deleteCollectionsWithWords(db: AppDatabase, ids: readonly string[], confirmedWordIds: readonly string[], now = Date.now()): Promise<void> {
  await db.transaction('rw', [db.collections, ...wordTables(db)], async () => {
    const confirmed = new Set(confirmedWordIds);
    const { ownWordIds } = await previewCollectionDeletion(db, ids);
    await purgeWords(db, ownWordIds.filter((id) => confirmed.has(id)));
    await deleteCollections(db, ids, now);
  });
}

export async function addWordsToCollection(db: AppDatabase, collectionId: string, wordIds: readonly string[], now: number): Promise<void> {
  await db.transaction('rw', db.collections, db.collectionMembers, db.words, async () => {
    const collection = await customCollection(db, collectionId);
    for (const wordId of wordIds) {
      const word = await db.words.get(wordId);
      if (!word) continue;
      assertSameLanguage(collection, word);
      // An existing membership keeps its date and its link to an import row.
      if (!(await db.collectionMembers.get([collectionId, wordId]))) await db.collectionMembers.add({ collectionId, wordId, addedAt: now });
    }
  });
}

/**
 * Takes words out of one list, all or none, and returns the memberships removed so they can be put back
 * exactly. Only memberships change: the words, their other collections, cards and history are outside the
 * transaction, so Dexie would refuse any write to them. A word no longer in the list is passed over.
 */
export async function removeWordsFromCollection(db: AppDatabase, collectionId: string, wordIds: readonly string[], now = Date.now()): Promise<CollectionMember[]> {
  return db.transaction('rw', db.collections, db.collectionMembers, db.meta, async () => {
    await customCollection(db, collectionId);
    const found = await db.collectionMembers.bulkGet([...new Set(wordIds)].map((wordId) => [collectionId, wordId]));
    const members = found.filter((member): member is CollectionMember => member !== undefined);
    await db.collectionMembers.bulkDelete(members.map((member) => [member.collectionId, member.wordId]));
    if (members.length) await noteUnsaved(db, now);
    return members;
  });
}

/**
 * Puts removed memberships back exactly as they were, all or none. A word deleted in the meantime is
 * passed over, so no membership ever points at a word that is gone. Words are only read here.
 */
export async function restoreCollectionMembers(db: AppDatabase, members: readonly CollectionMember[], now = Date.now()): Promise<void> {
  await db.transaction('rw', db.collections, db.collectionMembers, db.words, db.meta, async () => {
    const collections = new Map<string, Collection>();
    for (const collectionId of new Set(members.map((member) => member.collectionId))) collections.set(collectionId, await customCollection(db, collectionId));
    const words = await db.words.bulkGet(members.map((member) => member.wordId));
    const kept = members.filter((_, at) => words[at] !== undefined);
    members.forEach((member, at) => words[at] && assertSameLanguage(collections.get(member.collectionId)!, words[at]!));
    await db.collectionMembers.bulkPut(kept);
    if (kept.length) await noteUnsaved(db, now);
  });
}

/**
 * Makes a word's custom-list memberships match the choice. Memberships of PDF collections are left alone. A word or
 * collection deleted in the meantime, as in another tab, changes nothing: no membership ever points at what is gone.
 */
export async function setWordCustomCollections(db: AppDatabase, wordId: string, collectionIds: readonly string[], now: number): Promise<void> {
  await db.transaction('rw', db.collections, db.collectionMembers, db.words, db.meta, async () => {
    const wanted = new Set(collectionIds);
    const word = await db.words.get(wordId);
    if (!word) throw new WordNotFoundError(wordId);
    for (const id of wanted) assertSameLanguage(await customCollection(db, id), word);
    const custom = new Set(await db.collections.where('kind').equals('custom').primaryKeys());
    const members = await db.collectionMembers.where('wordId').equals(wordId).toArray();
    const left = members.filter((member) => custom.has(member.collectionId) && !wanted.has(member.collectionId));
    for (const member of left) await db.collectionMembers.delete([member.collectionId, wordId]);
    if (left.length) await noteUnsaved(db, now);
    const current = new Set(members.map((member) => member.collectionId));
    for (const id of wanted) if (!current.has(id)) await db.collectionMembers.add({ collectionId: id, wordId, addedAt: now });
  });
}
