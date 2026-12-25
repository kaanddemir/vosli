import Dexie from 'dexie';
import type { AppDatabase } from './db';
import type { Group, LearningLanguage, PracticeLog, Source, Word } from './types';
import { getLastBackupAt, getUnsavedSince } from './unsaved';
import { activeWordsOf } from './words';

export { getLastBackupAt };

/**
 * Records a Free Practice attempt. The transaction does not include cards, so this cannot change
 * scheduled state: Dexie rejects any write outside the declared tables. A word deleted while its
 * question was on screen gets no entry, because history must not outlive its word.
 */
export async function recordPracticeAttempt(db: AppDatabase, attempt: Omit<PracticeLog, 'mode' | 'seq'>): Promise<void> {
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    const word = await db.words.get(attempt.wordId);
    if (word && word.deletedAt === null) await db.reviewLogs.add({ ...attempt, mode: 'practice' });
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long new work may go without a backup before Home mentions it, and how long a learner's first work may. */
const BACKUP_REMINDER_MS = 7 * DAY_MS;
const FIRST_BACKUP_REMINDER_MS = 3 * DAY_MS;

/**
 * True when a change of at least that age is in no backup. Additions and answers are found by their own times, which
 * also covers libraries from before changes were noted; removals, new names and edits by the note (unsaved.ts).
 * No change since the last backup means nothing to lose, however long ago it was.
 */
export async function isBackupDue(db: AppDatabase, now: number): Promise<boolean> {
  return db.transaction('r', db.words, db.reviewLogs, db.groups, db.groupMembers, db.meta, async () => {
    const lastBackupAt = await getLastBackupAt(db);
    const since = lastBackupAt ?? -Infinity;
    const until = now - (lastBackupAt === null ? FIRST_BACKUP_REMINDER_MS : BACKUP_REMINDER_MS);
    if (until <= since) return false;
    const empty = (await db.words.filter((word) => word.deletedAt === null).first()) === undefined && (await db.groups.count()) === 0;
    if (empty) return false;
    const unsaved = (at: number) => at > since && at <= until;
    const noted = await getUnsavedSince(db);
    if (noted !== null && unsaved(noted)) return true;
    // The indexed tables first, and each stops at the first record it finds.
    if (await db.words.where('updatedAt').between(since, until, false, true).first()) return true;
    if (await db.reviewLogs.where('at').between(since, until, false, true).first()) return true;
    if (await db.groups.filter((group) => unsaved(group.createdAt)).first()) return true;
    return (await db.groupMembers.filter((member) => unsaved(member.addedAt)).first()) !== undefined;
  });
}

const COLLATORS: Readonly<Record<LearningLanguage, Intl.Collator>> = { de: new Intl.Collator('de'), en: new Intl.Collator('en'), other: new Intl.Collator('en') };

/** Alphabetical order of the word's own language, or the common order of all scripts, which English uses unchanged. Equal spellings fall back to article and id, so the order never shifts between visits. */
function compareWords(a: Word, b: Word): number {
  const collator = COLLATORS[a.language] ?? COLLATORS.de;
  return collator.compare(a.lemma, b.lemma) || collator.compare(a.article ?? '', b.article ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The active words of one learning language, in that language's alphabetical order. */
export async function listActiveWords(db: AppDatabase, language: LearningLanguage): Promise<Word[]> {
  return (await activeWordsOf(db, language)).sort(compareWords);
}

/** A word by its id, only if it is active and belongs to this learning language: another's is not there to show or change. */
export async function getActiveWord(db: AppDatabase, id: string, language: LearningLanguage): Promise<Word | null> {
  const word = await db.words.get(id);
  return word && word.deletedAt === null && word.language === language ? word : null;
}

export interface GroupSummary {
  group: Group;
  wordCount: number;
}

/** Every group of one learning language in its saved order. Deleted words are not counted. */
export async function listGroupSummaries(db: AppDatabase, language: LearningLanguage): Promise<GroupSummary[]> {
  const [all, members, words] = await Promise.all([db.groups.orderBy('order').toArray(), db.groupMembers.toArray(), activeWordsOf(db, language)]);
  const groups = all.filter((group) => group.language === language);
  const active = new Set(words.map((word) => word.id));
  const counts = new Map<string, number>();
  for (const member of members) {
    if (active.has(member.wordId)) counts.set(member.groupId, (counts.get(member.groupId) ?? 0) + 1);
  }
  return groups.map((group) => ({ group, wordCount: counts.get(group.id) ?? 0 }));
}

/** A collection by its id, only if it belongs to this learning language, with its active words. */
export async function getGroupWithWords(db: AppDatabase, groupId: string, language: LearningLanguage): Promise<{ group: Group; words: Word[] } | null> {
  const group = await db.groups.get(groupId);
  if (!group || group.language !== language) return null;
  const members = await db.groupMembers.where('[groupId+wordId]').between([groupId, Dexie.minKey], [groupId, Dexie.maxKey]).toArray();
  const found = await db.words.bulkGet(members.map((member) => member.wordId));
  const words = found.filter((word): word is Word => word !== undefined && word.deletedAt === null && word.language === language);
  return { group, words: words.sort(compareWords) };
}

export async function listGroupsOfWord(db: AppDatabase, wordId: string): Promise<Group[]> {
  const members = await db.groupMembers.where('wordId').equals(wordId).toArray();
  const groups = await db.groups.bulkGet(members.map((member) => member.groupId));
  return groups.filter((group): group is Group => group !== undefined).sort((a, b) => a.order - b.order);
}

export async function listCustomGroups(db: AppDatabase, language: LearningLanguage): Promise<Group[]> {
  return db.groups.where('kind').equals('custom').filter((group) => group.language === language).sortBy('order');
}

export interface LanguageCounts {
  /** Active words of each learning language. */
  words: Record<LearningLanguage, number>;
  groups: number;
  reviewLogs: number;
}

/** What the database holds now, for comparing with a backup before it replaces everything. */
export async function countLibrary(db: AppDatabase): Promise<LanguageCounts> {
  return db.transaction('r', db.words, db.groups, db.reviewLogs, async () => {
    const [de, en, other, groups, reviewLogs] = await Promise.all([activeWordsOf(db, 'de'), activeWordsOf(db, 'en'), activeWordsOf(db, 'other'), db.groups.count(), db.reviewLogs.count()]);
    return { words: { de: de.length, en: en.length, other: other.length }, groups, reviewLogs };
  });
}

/** The ids of every word in a group, deleted or not. */
export async function listGroupWordIds(db: AppDatabase, groupId: string): Promise<string[]> {
  const members = await db.groupMembers.where('[groupId+wordId]').between([groupId, Dexie.minKey], [groupId, Dexie.maxKey]).toArray();
  return members.map((member) => member.wordId);
}

/** The imports a word came from. Read from import rows, so no collection change can alter it. */
export async function listSourcesOfWord(db: AppDatabase, wordId: string): Promise<Source[]> {
  const rows = await db.importRows.filter((row) => row.wordId === wordId).toArray();
  const sources = await db.sources.bulkGet([...new Set(rows.map((row) => row.sourceId))]);
  return sources.filter((source): source is Source => source !== undefined).sort((a, b) => a.importedAt - b.importedAt);
}

interface WordOrigin {
  source: Source;
  /** The pages it is listed on, in order. Empty when the source has no pages. */
  pages: number[];
}

/** Where a word came from, down to the page. */
export async function listOriginsOfWord(db: AppDatabase, wordId: string): Promise<WordOrigin[]> {
  const rows = await db.importRows.filter((row) => row.wordId === wordId).toArray();
  const sources = await listSourcesOfWord(db, wordId);
  return sources.map((source) => ({ source, pages: [...new Set(rows.filter((row) => row.sourceId === source.id && row.page > 0).map((row) => row.page))].sort((a, b) => a - b) }));
}
