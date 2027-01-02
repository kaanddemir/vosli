import Dexie from 'dexie';
import { newId } from '../core/id';
import { LEARNING_LANGUAGES } from '../core/languages/capabilities';
import type { AppDatabase } from './db';
import type { Collection, LearningLanguage, PracticeLog, Source, Word } from './types';
import { getLastBackupAt, getUnsavedSince } from './unsaved';
import { wordsOf } from './words';

export { getLastBackupAt };

/**
 * Records a Free Practice attempt. The transaction does not include cards, so this cannot change
 * scheduled state: Dexie rejects any write outside the declared tables. A word deleted while its
 * question was on screen gets no entry, because history must not outlive its word.
 */
export async function recordPracticeAttempt(db: AppDatabase, attempt: Omit<PracticeLog, 'mode' | 'id'>): Promise<void> {
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    const word = await db.words.get(attempt.wordId);
    if (word) await db.reviewLogs.add({ ...attempt, id: newId(), mode: 'practice' });
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long new work may go without a backup before Home mentions it, and how long a learner's first work may. */
const BACKUP_REMINDER_MS = 7 * DAY_MS;
const FIRST_BACKUP_REMINDER_MS = 3 * DAY_MS;

/**
 * True when a change of at least that age is in no backup. Additions and answers are found by their own times;
 * removals, new names and edits by the note (unsaved.ts).
 * No change since the last backup means nothing to lose, however long ago it was. One dated more than a day from now
 * was saved while the clock was set ahead: when it really was is unknown, so it settles nothing.
 */
export async function isBackupDue(db: AppDatabase, now: number): Promise<boolean> {
  return db.transaction('r', db.words, db.reviewLogs, db.collections, db.collectionMembers, db.meta, async () => {
    const stored = await getLastBackupAt(db);
    const lastBackupAt = stored !== null && stored > now + DAY_MS ? null : stored;
    const since = lastBackupAt ?? -Infinity;
    const until = now - (lastBackupAt === null ? FIRST_BACKUP_REMINDER_MS : BACKUP_REMINDER_MS);
    if (until <= since) return false;
    const empty = (await db.words.count()) === 0 && (await db.collections.count()) === 0;
    if (empty) return false;
    const unsaved = (at: number) => at > since && at <= until;
    const noted = await getUnsavedSince(db);
    if (noted !== null && unsaved(noted)) return true;
    // The indexed tables first, and each stops at the first record it finds.
    if (await db.words.where('updatedAt').between(since, until, false, true).first()) return true;
    if (await db.reviewLogs.where('at').between(since, until, false, true).first()) return true;
    if (await db.collections.filter((collection) => unsaved(collection.createdAt)).first()) return true;
    return (await db.collectionMembers.filter((member) => unsaved(member.addedAt)).first()) !== undefined;
  });
}

const COLLATORS: Readonly<Record<LearningLanguage, Intl.Collator>> = { de: new Intl.Collator('de'), en: new Intl.Collator('en'), other: new Intl.Collator('en') };

/** Alphabetical order of the word's own language, or the common order of all scripts, which English uses unchanged. Equal spellings fall back to article and id, so the order never shifts between visits. */
function compareWords(a: Word, b: Word): number {
  const collator = COLLATORS[a.language];
  return collator.compare(a.term, b.term) || collator.compare(a.article ?? '', b.article ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The words of one learning language, in that language's alphabetical order. */
export async function listWords(db: AppDatabase, language: LearningLanguage): Promise<Word[]> {
  return (await wordsOf(db, language)).sort(compareWords);
}

/** A word by its id, only if it belongs to this learning language: another's is not there to show or change. */
export async function getWord(db: AppDatabase, id: string, language: LearningLanguage): Promise<Word | null> {
  const word = await db.words.get(id);
  return word && word.language === language ? word : null;
}

export interface CollectionSummary {
  collection: Collection;
  wordCount: number;
}

/** Every collection of one learning language in its saved order. */
export async function listCollectionSummaries(db: AppDatabase, language: LearningLanguage): Promise<CollectionSummary[]> {
  const [collections, members] = await Promise.all([db.collections.orderBy('position').filter((collection) => collection.language === language).toArray(), db.collectionMembers.toArray()]);
  const counts = new Map<string, number>();
  for (const member of members) counts.set(member.collectionId, (counts.get(member.collectionId) ?? 0) + 1);
  return collections.map((collection) => ({ collection, wordCount: counts.get(collection.id) ?? 0 }));
}

/** A collection by its id, only if it belongs to this learning language, with its words. */
export async function getCollectionWithWords(db: AppDatabase, collectionId: string, language: LearningLanguage): Promise<{ collection: Collection; words: Word[] } | null> {
  const collection = await db.collections.get(collectionId);
  if (!collection || collection.language !== language) return null;
  const members = await db.collectionMembers.where('[collectionId+wordId]').between([collectionId, Dexie.minKey], [collectionId, Dexie.maxKey]).toArray();
  const found = await db.words.bulkGet(members.map((member) => member.wordId));
  const words = found.filter((word): word is Word => word !== undefined && word.language === language);
  return { collection, words: words.sort(compareWords) };
}

export async function listCollectionsOfWord(db: AppDatabase, wordId: string): Promise<Collection[]> {
  const members = await db.collectionMembers.where('wordId').equals(wordId).toArray();
  const collections = await db.collections.bulkGet(members.map((member) => member.collectionId));
  return collections.filter((collection): collection is Collection => collection !== undefined).sort((a, b) => a.position - b.position);
}

export async function listCustomCollections(db: AppDatabase, language: LearningLanguage): Promise<Collection[]> {
  return db.collections.where('kind').equals('custom').filter((collection) => collection.language === language).sortBy('position');
}

/** A card starting over is no answer. */
export const countAnswers = (logs: readonly { mode?: unknown }[]): number => logs.filter((log) => log.mode !== 'reset').length;

export interface LanguageCounts {
  /** Words of each learning language. */
  words: Record<LearningLanguage, number>;
  collections: number;
  reviewLogs: number;
}

/** What the database holds now, for comparing with a backup before it replaces everything. */
export async function countLibrary(db: AppDatabase): Promise<LanguageCounts> {
  return db.transaction('r', db.words, db.collections, db.reviewLogs, async () => {
    const [words, collections, reviewLogs] = await Promise.all([Promise.all(LEARNING_LANGUAGES.map(async (language) => [language, await db.words.where('language').equals(language).count()])), db.collections.count(), db.reviewLogs.toArray()]);
    return { words: Object.fromEntries(words) as LanguageCounts['words'], collections, reviewLogs: countAnswers(reviewLogs) };
  });
}

/** The ids of every word in a collection. */
export async function listCollectionWordIds(db: AppDatabase, collectionId: string): Promise<string[]> {
  const members = await db.collectionMembers.where('[collectionId+wordId]').between([collectionId, Dexie.minKey], [collectionId, Dexie.maxKey]).toArray();
  return members.map((member) => member.wordId);
}

interface WordOrigin {
  source: Source;
  /** The pages it is listed on, in order. Empty when the source has no pages. */
  pages: number[];
}

/** The imports a word came from, down to the page. Read from import rows, so no collection change can alter it. */
export async function listOriginsOfWord(db: AppDatabase, wordId: string): Promise<WordOrigin[]> {
  const rows = await db.importRows.where('wordId').equals(wordId).toArray();
  const sources = await db.sources.bulkGet([...new Set(rows.map((row) => row.sourceId))]);
  return sources
    .filter((source): source is Source => source !== undefined)
    .sort((a, b) => a.importedAt - b.importedAt)
    .map((source) => ({ source, pages: [...new Set(rows.filter((row) => row.sourceId === source.id && row.page > 0).map((row) => row.page))].sort((a, b) => a - b) }));
}
