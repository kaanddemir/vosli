import Dexie from 'dexie';
import { classifyEntry, indexKnown, SEPARATE, type Classification, type KnownEntry } from '../core/importReview';
import { newId } from '../core/id';
import { hasArticles } from '../core/languages/capabilities';
import { affectedTracks } from '../core/scheduling/invalidation';
import { isStorableWord } from '../core/limits';
import { newMeanings } from '../core/meanings';
import { hasBrokenText } from '../core/records';
import { fieldsFor, type WordDraft } from '../core/vocabulary';
import type { AppDatabase } from './db';
import type { LearningLanguage, Word } from './types';
import { noteUnsaved } from './unsaved';

export class WordNotFoundError extends Error {
  override readonly name = 'WordNotFoundError';
}

/** Another word already has this identity. Nothing was changed. */
export class DuplicateWordError extends Error {
  override readonly name = 'DuplicateWordError';
  constructor(readonly existing: Word) {
    super(`Duplicate of ${existing.id}`);
  }
}

/**
 * Something would link records of two learning languages, or give a word what its language does not have, such as
 * an English word with a German article. Nothing was changed.
 */
export class LanguageMismatchError extends Error {
  override readonly name = 'LanguageMismatchError';
}

/** The text holds what no database is sure to keep. Forms and reviews ask about it before it gets here. */
export class BrokenTextError extends Error {
  override readonly name = 'BrokenTextError';
}

/** The word would hold more than one record may, as when meanings are joined. Nothing was changed. */
export class WordTooLargeError extends Error {
  override readonly name = 'WordTooLargeError';
  constructor(readonly term: string) {
    super('A word holds more than one record may');
  }
}

/** The last check before a word is written, whoever writes it. */
export function fitting(word: Word): Word {
  if (!isStorableWord(word)) throw new WordTooLargeError(word.term);
  return word;
}

/** What no writer may store. German nouns carry der, die or das; no other learning language has them. */
function assertDraftFits(language: LearningLanguage, { term, article, meanings, plural }: WordDraft): void {
  if (article !== null && !hasArticles(language)) throw new LanguageMismatchError(`A ${language} word cannot have the article ${article}`);
  if ([term, plural ?? '', ...meanings].some(hasBrokenText)) throw new BrokenTextError('A word holds broken text');
}

/** The word holding an identity within one language. The same spelling in another language is another word. */
const holderOf = (db: AppDatabase, language: LearningLanguage, key: string) => db.words.where('[language+identityKey]').equals([language, key]).first();

/** The words of one language, which are all a new entry is ever compared with. */
export const wordsOf = (db: AppDatabase, language: LearningLanguage): Promise<Word[]> => db.words.where('language').equals(language).toArray();

export const knownEntryOf = (word: Word): KnownEntry => ({ ref: word.id, term: word.term, article: word.article, meanings: word.meanings });

/** Adds meanings to a word without touching anything else. Refuses what no longer fits in it. */
export function withMeanings(word: Word, added: readonly string[], now: number): Word {
  const fresh = newMeanings(word.meanings, added);
  return fresh.length ? fitting({ ...word, meanings: [...word.meanings, ...fresh], updatedAt: now }) : word;
}

/**
 * Removes a word and everything that exists only because of it, inside the caller's transaction.
 * Collections and sources stay, because they do not belong to one word; neither do accepted dictionary
 * warnings, which are about a text and may apply to another word or a later import.
 */
export async function purgeWords(db: AppDatabase, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    await db.cards.where('[wordId+track]').between([id, Dexie.minKey], [id, Dexie.maxKey]).delete();
    await db.reviewLogs.where('wordId').equals(id).delete();
    await db.collectionMembers.where('wordId').equals(id).delete();
    await db.importRows.where('wordId').equals(id).delete();
    await db.words.delete(id);
  }
}

/** The tables a change to words writes to, its note for the backup reminder included. */
export const wordTables = (db: AppDatabase) => [db.words, db.cards, db.reviewLogs, db.collectionMembers, db.importRows, db.meta];

/**
 * Creates a word inside the caller's transaction. Words start with no history. If a word holds the identity, the first meaning becomes a sense tag
 * and the two stay separate.
 */
export async function insertWord(db: AppDatabase, draft: WordDraft, now: number, language: LearningLanguage): Promise<Word> {
  assertDraftFits(language, draft);
  let fields = fieldsFor(draft, null);
  let holder = await holderOf(db, language, fields.identityKey);
  if (holder) {
    fields = fieldsFor(draft, draft.meanings[0] ?? null);
    holder = await holderOf(db, language, fields.identityKey);
    if (holder) throw new DuplicateWordError(holder);
  }
  const word = fitting({ ...fields, id: newId(), language, meanings: [...draft.meanings], favoritedAt: null, createdAt: now, updatedAt: now });
  await db.words.add(word);
  return word;
}

export type AddOutcome = { kind: 'saved'; word: Word } | { kind: 'conflict'; found: Exclude<Classification, { kind: 'new' }> };

/**
 * Saves a manual entry, or reports what it collides with and writes nothing. Pass the person's
 * answer as choice: SEPARATE, or the id of the word to join. Runs in one transaction with the
 * collection choice, so a word never appears without the collections asked for.
 */
export async function addWord(db: AppDatabase, draft: WordDraft, choice: string | null, collectionIds: readonly string[], now: number, language: LearningLanguage): Promise<AddOutcome> {
  return db.transaction('rw', [...wordTables(db), db.collections], async (): Promise<AddOutcome> => {
    assertDraftFits(language, draft);
    const known = await wordsOf(db, language);
    const found = classifyEntry(draft.term, draft.article, draft.meanings, indexKnown(known.map(knownEntryOf)));

    let word: Word;
    if (found.kind === 'new' || (found.kind === 'ambiguous' && choice === SEPARATE)) {
      word = await insertWord(db, draft, now, language);
    } else {
      const target = found.kind === 'existing' ? (choice === found.entry.ref ? found.entry.ref : null) : found.candidates.find((entry) => entry.ref === choice)?.ref ?? null;
      const existing = target ? known.find((candidate) => candidate.id === target) : undefined;
      if (!existing) return { kind: 'conflict', found };
      word = withMeanings(existing, draft.meanings, now);
      if (word !== existing) {
        await db.words.put(word);
        await noteUnsaved(db, now);
      }
    }

    for (const collectionId of collectionIds) {
      const collection = await db.collections.get(collectionId);
      if (collection?.kind !== 'custom') continue;
      if (collection.language !== word.language) throw new LanguageMismatchError(`Collection ${collectionId} is not ${word.language}`);
      if (!(await db.collectionMembers.get([collectionId, word.id]))) await db.collectionMembers.add({ collectionId, wordId: word.id, addedAt: now });
    }
    return { kind: 'saved', word };
  });
}

/**
 * Changes what a word says, never what it is: the id stays and review history is kept. Schedules
 * measuring memory of an answer that is no longer right are removed in the same transaction, and
 * those skills start again as new. affectedTracks holds the rules. The history notes each start, after the last answer
 * even if the clock was set back since.
 */
export async function updateWord(db: AppDatabase, id: string, draft: WordDraft, now: number): Promise<Word> {
  return db.transaction('rw', wordTables(db), async () => {
    const word = await db.words.get(id);
    if (!word) throw new WordNotFoundError(id);
    assertDraftFits(word.language, draft);
    const fields = fieldsFor(draft, word.senseTag, word.pos);
    const holder = await holderOf(db, word.language, fields.identityKey);
    if (holder && holder.id !== id) throw new DuplicateWordError(holder);
    const updated = fitting({ ...word, ...fields, meanings: [...draft.meanings], updatedAt: now });
    await db.words.put(updated);
    for (const track of affectedTracks(word, updated)) {
      const card = await db.cards.get([id, track]);
      if (!card) continue;
      await db.cards.delete([id, track]);
      // A card never answered has nothing to set aside.
      if (card.fsrs.lastReviewAt !== null) await db.reviewLogs.add({ id: newId(), mode: 'reset', wordId: id, track, at: Math.max(now, card.fsrs.lastReviewAt + 1) });
    }
    await noteUnsaved(db, now);
    return updated;
  });
}

/** Leaves updatedAt alone: it says when the word's text changed, and with it which answers still speak of it. */
export async function setFavorite(db: AppDatabase, id: string, favorite: boolean, now: number): Promise<void> {
  await db.transaction('rw', db.words, db.meta, async () => {
    const word = await db.words.get(id);
    if (!word) throw new WordNotFoundError(id);
    await db.words.put({ ...word, favoritedAt: favorite ? now : null });
    await noteUnsaved(db, now);
  });
}

/** Permanently removes words and their learning data, all or none. One already gone is passed over. Only a restored backup can bring them back. */
export async function deleteWords(db: AppDatabase, ids: readonly string[], now = Date.now()): Promise<void> {
  await db.transaction('rw', wordTables(db), async () => {
    await purgeWords(db, ids);
    await noteUnsaved(db, now);
  });
}

/** The same for one word, which must still be there. */
export async function deleteWord(db: AppDatabase, id: string, now = Date.now()): Promise<void> {
  await db.transaction('rw', wordTables(db), async () => {
    if (!(await db.words.get(id))) throw new WordNotFoundError(id);
    await purgeWords(db, [id]);
    await noteUnsaved(db, now);
  });
}
