import { blankDraft } from '../../src/core/importReview';
import { LEARNING_LANGUAGES } from '../../src/core/languages/capabilities';
import { replay } from '../../src/core/scheduling/replay';
import { same } from '../../src/core/sync/same';
import { backupErrors } from '../../src/data/backupRules';
import { createBackup, parseBackup, restoreBackup, type BackupFile } from '../../src/data/backup';
import { addWordsToCollection, createCustomCollection, deleteCollections, removeWordsFromCollection, renameCollection } from '../../src/data/collections';
import type { AppDatabase } from '../../src/data/db';
import { addDismissals } from '../../src/data/dismissals';
import { commitImport } from '../../src/data/importCommit';
import { saveDailyGoal } from '../../src/data/learningMeta';
import { recordPracticeAttempt } from '../../src/data/repository';
import { saveReview } from '../../src/data/smartReview';
import { readSynced } from '../../src/data/sync/account';
import type { AnyRecord } from '../../src/data/sync/records';
import type { Card, LearningLanguage, ScheduledLog, Track, Word } from '../../src/data/types';
import { addWord, deleteWord, setFavorite, updateWord } from '../../src/data/words';

export type Random = () => number;
/** The same numbers for the same seed, on every machine. */
export function randomOf(seed: number): Random {
  let state = (seed % 2147483646) + 1;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Ids come from the seed too, or a failure could not be repeated: their order decides between equal moments. */
export function seedIds(seed: number): () => void {
  const original = crypto.getRandomValues;
  const random = randomOf(seed);
  Object.defineProperty(crypto, 'getRandomValues', {
    configurable: true,
    value: <T extends ArrayBufferView>(into: T): T => {
      const view = new Uint8Array(into.buffer, into.byteOffset, into.byteLength);
      for (let at = 0; at < view.length; at++) view[at] = Math.floor(random() * 256);
      return into;
    },
  });
  return () => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: original });
}

export const reviewOf = async (db: AppDatabase, word: Word, track: Track, at: number, good = true) =>
  saveReview(db, { word, track, expected: (await db.cards.get([word.id, track]))?.fsrs ?? null, result: good ? 'correct' : 'wrong', correct: good, hinted: false, at, retry: false });

const TERMS = Array.from({ length: 14 }, (_, at) => `wort${at}`);
const MEANINGS = ['ev', 'su', 'el', 'yol', 'taş', 'göz'];
const NAMES = ['Zor', 'Ev', 'Yol', 'Yeni'];
/** What the app itself refuses, as it would for a learner. */
const REFUSED = new Set(['DuplicateWordError', 'CollectionNameError', 'ImportNotReadyError', 'LanguageMismatchError']);

/** One thing a learner might do, through the functions the app uses. */
export async function act(db: AppDatabase, random: Random, at: number): Promise<void> {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const words = await db.words.toArray();
  const word = words.length ? pick(words) : null;
  const lists = (await db.collections.toArray()).filter((list) => list.kind === 'custom' && (!word || list.language === word.language));
  const list = lists.length ? pick(lists) : null;
  const language: LearningLanguage = random() < 0.7 ? 'de' : pick(LEARNING_LANGUAGES);
  const draft = (term: string) => ({ term, article: null, plural: null, meanings: [pick(MEANINGS)] });
  const what = random();
  try {
    if (what < 0.14 || !word) await addWord(db, draft(pick(TERMS)), random() < 0.2 ? 'separate' : null, [], at, language);
    else if (what < 0.24)
      await updateWord(db, word.id, { term: random() < 0.4 ? pick(TERMS) : word.term, article: word.language === 'de' && random() < 0.2 ? pick(['der', 'die']) : word.article, plural: random() < 0.3 ? pick(MEANINGS) : word.plural, meanings: random() < 0.5 ? [pick(MEANINGS)] : [...new Set([...word.meanings, pick(MEANINGS)])] }, at);
    else if (what < 0.29) await deleteWord(db, word.id, at);
    else if (what < 0.34) await setFavorite(db, word.id, !word.favoritedAt, at);
    else if (what < 0.38) await createCustomCollection(db, pick(NAMES), at, language);
    else if (what < 0.4 && list) await deleteCollections(db, [list.id], at);
    else if (what < 0.42 && list) await renameCollection(db, list.id, pick(NAMES), at);
    else if (what < 0.49 && list) await addWordsToCollection(db, list.id, [word.id], at);
    else if (what < 0.53 && list) await removeWordsFromCollection(db, list.id, [word.id], at);
    else if (what < 0.85) await reviewOf(db, word, pick(word.article ? (['to_meaning', 'to_word', 'article'] as const) : (['to_meaning', 'to_word'] as const)), at, random() < 0.8);
    else if (what < 0.92) await recordPracticeAttempt(db, { wordId: word.id, track: 'to_word', at, result: 'correct' });
    else if (what < 0.95)
      await commitImport(db, { source: { language, fileName: 'a.pdf', fileHash: pick(['h1', 'h2']) }, drafts: [blankDraft('r', 0, { page: 1, term: `${pick(TERMS)}x`, meaning: pick(MEANINGS) })], target: { kind: 'none' }, collections: { pdfName: 'a.pdf' } }, at);
    else if (what < 0.98) await saveDailyGoal(db, pick(['light', 'steady', 'strong']), at);
    else await addDismissals(db, [pick(['dict:de:a|x', 'dict:de:b|y'])], at);
  } catch (error) {
    if (!REFUSED.has((error as Error).name)) throw error;
  }
}

/** A backup as it would be read from a file. */
export async function backupOf(db: AppDatabase, now: number): Promise<BackupFile> {
  const parsed = parseBackup(JSON.stringify(await createBackup(db, now)));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.backup;
}
export const restoreEverywhere = async (db: AppDatabase, backup: BackupFile, now: number) => restoreBackup(db, structuredClone(backup), now, undefined, 'account');

/** What differs between a device and the cloud, for a message that says where to look. */
export async function differences(db: AppDatabase, server: { dump(userId: string): Map<string, AnyRecord> | Promise<Map<string, AnyRecord>> }, userId: string): Promise<string[]> {
  const [here, there] = [await readSynced(db), await server.dump(userId)];
  const out: string[] = [];
  for (const key of new Set([...here.keys(), ...there.keys()])) if (!same(here.get(key), there.get(key))) out.push(`${key}: ${JSON.stringify(here.get(key))} / ${JSON.stringify(there.get(key))}`);
  return out;
}

/** Every rule a backup must meet, which is every rule the data must. */
export async function problemsOf(db: AppDatabase, now: number): Promise<string[]> {
  const { tables } = await createBackup(db, now);
  return backupErrors(tables as never).map((error) => `${error.code} ${error.detail}`);
}

/** Cards that are not what their history leads to. */
export async function unexplained(db: AppDatabase): Promise<Card[]> {
  const logs = await db.reviewLogs.toArray();
  const out: Card[] = [];
  for (const card of await db.cards.toArray()) {
    const own = logs.filter((log) => log.wordId === card.wordId && log.track === card.track);
    if (card.fsrs.lastReviewAt === null ? own.some((log): log is ScheduledLog => log.mode === 'scheduled') && (await replay(own)) !== null : !same(await replay(own), card.fsrs)) out.push(card);
  }
  return out;
}
