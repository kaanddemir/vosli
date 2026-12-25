import type { Issue } from '../core/issues';
import { applyGrade, createFsrsState, phaseOf, SCHEDULER_VERSION, type FsrsState } from '../core/scheduling/fsrs';
import { batchFrom, planReview, type ReviewPlan } from '../core/scheduling/queue';
import { gradeFor } from '../core/scheduling/rating';
import { doubtFrom, tracksFor } from '../core/practice/selection';
import type { Validate } from '../core/validation';
import { readDismissals } from './dismissals';
import type { AppDatabase } from './db';
import { flagsFor, issuesOfWord } from './practice';
import { listActiveWords } from './repository';
import type { AnswerResult, Card, LearningLanguage, ScheduledLog, Track, Word } from './types';

/** Everything Smart Review chooses from, read at one moment. */
export interface ReviewData {
  words: Word[];
  cards: Card[];
  validate: Validate | null;
  dismissed: ReadonlySet<string>;
  flagged: ReadonlyMap<string, Issue[]>;
  /** The warnings above are known, rather than simply not looked for yet. */
  checked: boolean;
}

/** One learning language's words, that language's dictionary, and only their cards, so counts and sessions never reach into another. */
export async function loadReviewData(db: AppDatabase, validate: Validate | null, language: LearningLanguage): Promise<ReviewData> {
  const [words, allCards, dismissed] = await Promise.all([listActiveWords(db, language), db.cards.toArray(), readDismissals(db)]);
  const own = new Set(words.map((word) => word.id));
  const cards = allCards.filter((card) => own.has(card.wordId));
  return { words, cards, validate, dismissed, ...flagsFor(words, validate, dismissed, language) };
}

/** The open warnings on a word as it stands now. Without the dictionary at hand, what was last found. */
export const issuesFor = (word: Word, data: ReviewData): Issue[] => (data.validate ? issuesOfWord(word, data.validate, data.dismissed) : [...(data.flagged.get(word.id) ?? [])]);

const isStarted = (card: Card) => phaseOf(card.fsrs) !== 'new';

/** Whether any skill of the word has a schedule. A dictionary warning never interrupts a word already being learned. */
export const isStudied = (wordId: string, data: ReviewData): boolean => data.cards.some((card) => card.wordId === wordId && isStarted(card));

/** The words a warning holds back: the ones not studied yet, so a likely mistake is settled before it is learned. */
function heldBack(data: ReviewData): Set<string> {
  const studied = new Set(data.cards.filter(isStarted).map((card) => card.wordId));
  return new Set([...data.flagged.keys()].filter((id) => !studied.has(id)));
}

export function planFrom(data: ReviewData, includeFlagged: boolean, now: number): ReviewPlan {
  const held = includeFlagged ? new Set<string>() : heldBack(data);
  return planReview({ words: data.words, cards: data.cards, now, doubtOf: (id) => doubtFrom(data.flagged.get(id) ?? []), leftOut: (id) => held.has(id) });
}

/** Words held back by a warning that a plan would ask about, if they were included. */
export function flaggedWaiting(data: ReviewData, now: number): Word[] {
  const included = planFrom(data, true, now);
  const held = heldBack(data);
  const ids = new Set([...included.due, ...included.fresh].map((candidate) => candidate.wordId));
  return data.words.filter((word) => held.has(word.id) && ids.has(word.id));
}

/** How many cards the scheduler wants back soon but not yet. They are all studied, so a warning holds none of them back. */
export function waitingCards(data: ReviewData, now: number): number {
  const words = new Map(data.words.map((word) => [word.id, word]));
  let count = 0;
  for (const card of data.cards) {
    const word = words.get(card.wordId);
    if (!word || card.fsrs.dueAt <= now || phaseOf(card.fsrs) !== 'learning') continue;
    if (!tracksFor(word, 'mixed', doubtFrom(data.flagged.get(word.id) ?? [])).includes(card.track)) continue;
    count++;
  }
  return count;
}

export interface ReviewOverview {
  words: number;
  due: number;
  fresh: number;
  /** Any skill of any active word has a schedule, so learning has begun. */
  studied: boolean;
  flagged: number;
  plan: PlanPreview;
}

/**
 * What the next Smart Review session holds and what waits beyond it, all read from stored schedules. A session
 * asks one card per word, so its size is never the same thing as the totals beside it.
 */
export interface PlanPreview {
  /** Cards the next session starts with. Answers the scheduler sends back within the session are not counted. */
  session: number;
  /** Of those, cards already studied and due again. */
  sessionReviews: number;
  /** Of those, the first question of a word never studied. */
  sessionNewWords: number;
  /** Of those, the next question type of a word already started. */
  sessionNewSkills: number;
  /** Words with nothing studied yet. */
  notStarted: number;
  /** Cards due now, several per word possible. */
  dueNow: number;
  /** Cards whose current schedule falls on tomorrow, in the device's time zone. Answers can move them. */
  tomorrow: number;
}

function startOfDayAfter(ms: number, days: number): number {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + days);
  return day.getTime();
}

/** Holds back what a session holds back: unstudied words with an open warning, and skills a word can no longer be asked. */
export function planPreviewOf(data: ReviewData, now: number): PlanPreview {
  const plan = planFrom(data, false, now);
  const words = new Map(data.words.map((word) => [word.id, word]));
  const startedWords = new Set<string>();
  const from = startOfDayAfter(now, 1);
  const to = startOfDayAfter(now, 2);
  let tomorrow = 0;
  for (const card of data.cards) {
    const word = words.get(card.wordId);
    if (!word || !isStarted(card)) continue;
    if (!tracksFor(word, 'mixed', doubtFrom(data.flagged.get(word.id) ?? [])).includes(card.track)) continue;
    startedWords.add(word.id);
    if (card.fsrs.dueAt >= from && card.fsrs.dueAt < to) tomorrow++;
  }
  // Which cards make the batch can depend on chance; how many of each kind cannot.
  const batch = batchFrom(plan, () => 0);
  const fresh = batch.filter((candidate) => candidate.kind === 'new');
  const sessionNewWords = fresh.filter((candidate) => !startedWords.has(candidate.wordId)).length;
  return {
    session: batch.length,
    sessionReviews: batch.length - fresh.length,
    sessionNewWords,
    sessionNewSkills: fresh.length - sessionNewWords,
    notStarted: plan.fresh.filter((candidate) => !startedWords.has(candidate.wordId)).length,
    dueNow: plan.due.length,
    tomorrow,
  };
}

/** What Home says. Counts only what a session could really ask: active words, eligible skills, nothing a warning holds back. */
export function overviewOf(data: ReviewData, now: number): ReviewOverview {
  const plan = planFrom(data, false, now);
  const active = new Set(data.words.map((word) => word.id));
  return {
    words: data.words.length,
    due: plan.due.length,
    fresh: plan.fresh.length,
    studied: data.cards.some((card) => active.has(card.wordId) && isStarted(card)),
    flagged: flaggedWaiting(data, now).length,
    plan: planPreviewOf(data, now),
  };
}

interface CardState {
  word: Word | null;
  card: Card | null;
}

export async function readCardState(db: AppDatabase, wordId: string, track: Track): Promise<CardState> {
  const [word, card] = await Promise.all([db.words.get(wordId), db.cards.get([wordId, track])]);
  return { word: word && word.deletedAt === null ? word : null, card: card ?? null };
}

export interface ReviewAnswer {
  word: Word;
  track: Track;
  /** The card as it stood when the question was shown, or null if it had no schedule yet. */
  expected: FsrsState | null;
  typed: string;
  result: AnswerResult;
  correct: boolean;
  hinted: boolean;
  at: number;
  sessionId: string;
  retry: boolean;
}

type ReviewSaveResult = { status: 'saved'; next: FsrsState } | { status: 'conflict' };

const sameState = (a: FsrsState | null, b: FsrsState | null) => JSON.stringify(a) === JSON.stringify(b);
const sameMeanings = (a: Word, b: Word) => JSON.stringify(a.meanings.map((meaning) => meaning.text)) === JSON.stringify(b.meanings.map((meaning) => meaning.text));

/**
 * Schedules one answer: the card and its history entry are stored together or not at all. The next state
 * is worked out first, then the transaction checks that the card and the word are still what the question
 * was based on. If not, a second press, a reload or another tab got there first, or the word changed,
 * and nothing is written: an answer never overwrites a newer schedule.
 */
export async function saveReview(db: AppDatabase, answer: ReviewAnswer): Promise<ReviewSaveResult> {
  const { word, track, expected, at } = answer;
  const grade = gradeFor(answer.correct, answer.hinted);
  const prevFsrs = expected ?? (await createFsrsState(at));
  const next = await applyGrade(prevFsrs, grade, at);
  return db.transaction('rw', db.words, db.cards, db.reviewLogs, async (): Promise<ReviewSaveResult> => {
    const [stored, card] = await Promise.all([db.words.get(word.id), db.cards.get([word.id, track])]);
    const unchanged = stored && stored.deletedAt === null && stored.lemma === word.lemma && stored.article === word.article && sameMeanings(stored, word);
    if (!unchanged || !sameState(card?.fsrs ?? null, expected)) return { status: 'conflict' };
    const log: ScheduledLog = { mode: 'scheduled', wordId: word.id, track, at, typed: answer.typed, result: answer.result, hintsUsed: answer.hinted ? 1 : 0, grade, prevFsrs, schedulerVersion: SCHEDULER_VERSION, sessionId: answer.sessionId, ...(answer.retry ? { retry: true } : {}) };
    await db.reviewLogs.add(log);
    await db.cards.put({ wordId: word.id, track, fsrs: next, due: next.dueAt, schedulerVersion: SCHEDULER_VERSION });
    return { status: 'saved', next };
  });
}
