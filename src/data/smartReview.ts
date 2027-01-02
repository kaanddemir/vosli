import Dexie from 'dexie';
import { goalLeft, goalTarget, type DailyGoal } from '../core/dailyGoal';
import { goalOn } from '../core/goalHistory';
import { newId } from '../core/id';
import type { Issue, Validate } from '../core/issues';
import { answeredToday, applyGrade, createFsrsState, phaseOf, SCHEDULER_VERSION, type FsrsState } from '../core/scheduling/fsrs';
import { batchFrom, planReview, type Candidate, type ReviewPlan } from '../core/scheduling/queue';
import { gradeFor, isSlip, recalled, type FirstTry } from '../core/scheduling/rating';
import { isAccepted } from '../core/practice/answers';
import { doubtFrom, tracksFor } from '../core/practice/selection';
import { startOfStudyDay, studyDayOf, studyDayStart } from '../core/studyDay';
import { readDismissals } from './dismissals';
import type { AppDatabase } from './db';
import { noteGoal, readDailyGoal, readGoalHistory } from './learningMeta';
import { flagsFor, issuesOfWord } from './practice';
import { listWords } from './repository';
import { noteUnsaved } from './unsaved';
import type { AnswerResult, Card, LearningLanguage, PracticeLog, ScheduledLog, Track, Word } from './types';

/** Everything Smart Review chooses from, read at one moment. */
export interface ReviewData {
  words: Word[];
  cards: Card[];
  validate: Validate | null;
  dismissed: ReadonlySet<string>;
  flagged: ReadonlyMap<string, Issue[]>;
  /** The warnings above are known, rather than simply not looked for yet. */
  checked: boolean;
  goal: DailyGoal;
  /** When each word first asked today was, and on which study day. A later day is one from a zone further east, or from a clock set ahead. */
  introduced: readonly { at: number; day: number }[];
}

/**
 * The study day on which each of these words was first asked, for those first asked from one day up to another. Read
 * from history rather than counted as it happens, so it is right after a restore, in a second tab and for a word whose
 * card started over: one asked on an earlier day is not new again. An answer counts for the day it was given on, also
 * when it is looked at in another time zone. Only the entries around those days are read, then only the others of the
 * few words they name.
 */
async function introductions(db: AppDatabase, own: ReadonlySet<string>, from: number, to = Infinity): Promise<{ at: number; day: number }[]> {
  // A study day begins up to 26 hours earlier or later elsewhere, so the moments read reach two days further.
  const until = to === Infinity ? Infinity : startOfStudyDay(to + 2);
  return db.transaction('r', db.reviewLogs, async () => {
    const first = new Map<string, { at: number; day: number }>();
    for (const log of await db.reviewLogs.where('at').between(startOfStudyDay(from - 2), until).toArray()) {
      if (log.mode !== 'scheduled' || !log.wasNew || !own.has(log.wordId)) continue;
      const { at, day } = log;
      if (day >= from && day < to && at < (first.get(log.wordId)?.at ?? Infinity)) first.set(log.wordId, { at, day });
    }
    if (first.size === 0) return [];
    // Each word's entries at once: a filter would have the database hand them over one by one, which takes seconds for years of answers.
    const histories = await Promise.all([...first.keys()].map((wordId) => db.reviewLogs.where('wordId').equals(wordId).toArray()));
    for (const log of histories.flat()) if (log.mode === 'scheduled' && log.day < from) first.delete(log.wordId);
    return [...first.values()];
  });
}

/** The new words one learning language met on a study day, and what the goal of that day asked for. */
export interface LearnedDay {
  words: number;
  /** Null when none was noted for the day and nobody can say. */
  goal: number | null;
}

/** The days from one moment up to another on which new words were met, by the moment each day began. Counted as today's are. */
export async function loadLearnedDays(db: AppDatabase, language: LearningLanguage, from: number, to: number): Promise<Map<number, LearnedDay>> {
  const [words, history] = await Promise.all([listWords(db, language), readGoalHistory(db)]);
  const days = new Map<number, LearnedDay>();
  for (const { day } of await introductions(db, new Set(words.map((word) => word.id)), studyDayOf(from), studyDayOf(to))) {
    const start = startOfStudyDay(day);
    days.set(start, { words: (days.get(start)?.words ?? 0) + 1, goal: goalOn(history, day) ?? null });
  }
  return days;
}

/** One learning language's words, that language's dictionary, and only their cards, so counts and sessions never reach into another. */
export async function loadReviewData(db: AppDatabase, validate: Validate | null, language: LearningLanguage, now = Date.now()): Promise<ReviewData> {
  const [words, allCards, dismissed, goal] = await Promise.all([listWords(db, language), db.cards.toArray(), readDismissals(db), readDailyGoal(db)]);
  const own = new Set(words.map((word) => word.id));
  const cards = allCards.filter((card) => own.has(card.wordId));
  return { words, cards, validate, dismissed, goal, introduced: await introductions(db, own, studyDayOf(now)), ...flagsFor(words, validate, dismissed, language) };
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

/**
 * New words met today in this workspace. Data read yesterday and still on screen counts none of yesterday's. After a
 * flight west, words met on a date still to come here were met today; ones from a moment still to come were not, but
 * were dated by a clock set ahead, and leave today's goal alone.
 */
export function introducedToday(data: ReviewData, now: number): number {
  const today = studyDayOf(now);
  return data.introduced.filter(({ at, day }) => day === today || (day > today && at <= now)).length;
}

/**
 * The cards the next session starts with, and so every number that speaks of it. New words are offered up to the
 * daily goal; `more` is the learner choosing to go on past it.
 */
export function nextSession(data: ReviewData, now: number, { includeFlagged = false, more = false, random = () => 0 }: { includeFlagged?: boolean; more?: boolean; random?: () => number } = {}): Candidate[] {
  return batchFrom(planFrom(data, includeFlagged, now), random, { newWords: more ? Infinity : goalLeft(data.goal, introducedToday(data, now)) });
}

/** Nothing is left but new words beyond the goal: the day's goal is met, and going on is the learner's choice. */
export const onlyMoreLeft = (data: ReviewData, now: number, includeFlagged = false): boolean => nextSession(data, now, { includeFlagged }).length === 0 && nextSession(data, now, { includeFlagged, more: true }).length > 0;

/**
 * The new words of a session to show before asking. A word last answered right in Free Practice, with no hint and
 * since its text last changed, is already familiar and is asked straight away. A synonym alone is not the word.
 */
export async function unfamiliarWords(db: AppDatabase, batch: readonly Candidate[], words: readonly Word[]): Promise<Set<string>> {
  const unfamiliar = new Set(batch.filter((candidate) => candidate.newWord).map((candidate) => candidate.wordId));
  if (unfamiliar.size === 0) return unfamiliar;
  const changedAt = new Map(words.map((word) => [word.id, word.updatedAt]));
  const last = new Map<string, PracticeLog>();
  for (const log of await db.reviewLogs.where('wordId').anyOf([...unfamiliar]).toArray()) {
    if (log.mode === 'practice' && log.track !== 'article' && !log.retry && log.at >= (last.get(log.wordId)?.at ?? changedAt.get(log.wordId) ?? 0)) last.set(log.wordId, log);
  }
  for (const [wordId, log] of last) if (recalled({ result: log.result, correct: isAccepted(log.result) }) && !log.hinted) unfamiliar.delete(wordId);
  return unfamiliar;
}

/** Words held back by a warning that a plan would ask about, if they were included. */
export function flaggedWaiting(data: ReviewData, now: number): Word[] {
  const included = planFrom(data, true, now);
  const held = heldBack(data);
  const ids = new Set([...included.due, ...included.fresh].map((candidate) => candidate.wordId));
  return data.words.filter((word) => held.has(word.id) && ids.has(word.id));
}

/** Whether a stored card is one its word can still be asked. */
function askable(card: Card, words: ReadonlyMap<string, Word>, data: ReviewData): boolean {
  const word = words.get(card.wordId);
  return word !== undefined && isStarted(card) && tracksFor(word, 'mixed', doubtFrom(data.flagged.get(word.id) ?? [])).includes(card.track);
}

/** Learning steps still running: cards that come back later today, and when the first one does. A warning holds none of them back. */
export function waitingCards(data: ReviewData, now: number): { count: number; nextAt: number | null } {
  const words = new Map(data.words.map((word) => [word.id, word]));
  const times = data.cards.filter((card) => card.fsrs.dueAt > now && phaseOf(card.fsrs) === 'learning' && askable(card, words, data)).map((card) => card.fsrs.dueAt);
  return { count: times.length, nextAt: times.length ? Math.min(...times) : null };
}

export interface ReviewOverview {
  words: number;
  due: number;
  fresh: number;
  /** Any skill of any word has a schedule, so learning has begun. */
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
  /** Words with a review due now. */
  dueNow: number;
  /** Cards in learning that come back later today, and when the first one does. */
  later: number;
  laterAt: number | null;
  /** Words with a review the next study day, as schedules stand now. Answers can move them. */
  tomorrow: number;
  /** New words met today, and how many the goal asks for: null for no target. */
  introduced: number;
  goal: number;
  /** The goal is met and nothing else is due, while more new words wait. */
  goalMet: boolean;
}

/** Holds back what a session holds back: unstudied words with an open warning, and skills a word can no longer be asked. */
export function planPreviewOf(data: ReviewData, now: number): PlanPreview {
  const plan = planFrom(data, false, now);
  const words = new Map(data.words.map((word) => [word.id, word]));
  const offered = new Set(plan.due.map((candidate) => `${candidate.wordId}|${candidate.track}`));
  // A word is asked once a day, so what is due today beyond that is tomorrow's, with what falls due then.
  const until = studyDayStart(now, 2);
  const tomorrow = new Set(
    data.cards
      .filter((card) => askable(card, words, data) && phaseOf(card.fsrs) === 'review' && card.fsrs.dueAt < until && !offered.has(`${card.wordId}|${card.track}`))
      .map((card) => card.wordId),
  );
  // Which cards make the batch can depend on chance; how many of each kind cannot.
  const batch = nextSession(data, now);
  const reviews = batch.filter((candidate) => candidate.kind !== 'new').length;
  const newWords = batch.filter((candidate) => candidate.newWord).length;
  const waiting = waitingCards(data, now);
  return {
    session: batch.length,
    sessionReviews: reviews,
    sessionNewWords: newWords,
    sessionNewSkills: batch.length - reviews - newWords,
    notStarted: plan.fresh.filter((candidate) => candidate.newWord).length,
    dueNow: plan.due.length,
    later: waiting.count,
    laterAt: waiting.nextAt,
    tomorrow: tomorrow.size,
    introduced: introducedToday(data, now),
    goal: goalTarget(data.goal),
    goalMet: onlyMoreLeft(data, now),
  };
}

/** What Home says. Counts only what a session could really ask: saved words, eligible skills, nothing a warning holds back. */
export function overviewOf(data: ReviewData, now: number): ReviewOverview {
  const plan = planFrom(data, false, now);
  const own = new Set(data.words.map((word) => word.id));
  return {
    words: data.words.length,
    due: plan.due.length,
    fresh: plan.fresh.length,
    studied: data.cards.some((card) => own.has(card.wordId) && isStarted(card)),
    flagged: flaggedWaiting(data, now).length,
    plan: planPreviewOf(data, now),
  };
}

interface CardState {
  word: Word | null;
  card: Card | null;
  /** Another skill of the word was answered today. */
  siblingToday: boolean;
}

const cardsOfWord = (db: AppDatabase, wordId: string): Promise<Card[]> => db.cards.where('[wordId+track]').between([wordId, Dexie.minKey], [wordId, Dexie.maxKey]).toArray();

/** The skills of a word that have a schedule to lose: its cards that were answered at least once. */
export const startedTracks = async (db: AppDatabase, wordId: string): Promise<ReadonlySet<Track>> => new Set((await cardsOfWord(db, wordId)).filter(isStarted).map((card) => card.track));

export async function readCardState(db: AppDatabase, wordId: string, track: Track, now = Date.now()): Promise<CardState> {
  const [word, own] = await Promise.all([db.words.get(wordId), cardsOfWord(db, wordId)]);
  return {
    word: word ?? null,
    card: own.find((card) => card.track === track) ?? null,
    siblingToday: own.some((card) => card.track !== track && isStarted(card) && answeredToday(card.fsrs, now)),
  };
}

export interface ReviewAnswer {
  word: Word;
  track: Track;
  /** The card as it stood when the question was shown, or null if it had no schedule yet. */
  expected: FsrsState | null;
  result: AnswerResult;
  correct: boolean;
  hinted: boolean;
  /** The answer before this one, if it earned one more try. */
  firstTry?: FirstTry | null;
  /** The article was wrong, so the word gets a card for it unless it has one. */
  articleMissed?: boolean;
  at: number;
  retry: boolean;
}

type ReviewSaveResult = { status: 'saved'; next: FsrsState } | { status: 'conflict' };

const sameState = (a: FsrsState | null, b: FsrsState | null) => JSON.stringify(a) === JSON.stringify(b);

/** The moment a card's next answer must come after: when the card last started over. A clock set back since does not put the answer before it. */
async function lastResetOf(db: AppDatabase, wordId: string, track: Track): Promise<number> {
  const logs = await db.reviewLogs.where('wordId').equals(wordId).toArray();
  return logs.reduce((last, log) => (log.mode === 'reset' && log.track === track ? Math.max(last, log.at) : last), -1);
}
const sameMeanings = (a: Word, b: Word) => JSON.stringify(a.meanings) === JSON.stringify(b.meanings);

/**
 * Schedules one answer: the card and its history entry are stored together or not at all. The next state
 * is worked out first, then the transaction checks that the card and the word are still what the question
 * was based on. If not, a second press, a reload or another tab got there first, or the word changed,
 * and nothing is written: an answer never overwrites a newer schedule.
 */
export async function saveReview(db: AppDatabase, answer: ReviewAnswer): Promise<ReviewSaveResult> {
  const { word, track, expected, at } = answer;
  const firstTry = answer.firstTry ?? null;
  const grade = gradeFor(recalled(answer), answer.hinted || (firstTry !== null && isSlip(firstTry.result)));
  const before = expected ?? (await createFsrsState(at));
  const wasNew = phaseOf(before) === 'new';
  const resetAt = wasNew ? await lastResetOf(db, word.id, track) : -1;
  const next = await applyGrade(before, grade, Math.max(at, resetAt + 1));
  const wanted = await createFsrsState(at);
  return db.transaction('rw', db.words, db.cards, db.reviewLogs, db.meta, async (): Promise<ReviewSaveResult> => {
    const [stored, card] = await Promise.all([db.words.get(word.id), db.cards.get([word.id, track])]);
    const unchanged = stored && stored.term === word.term && stored.article === word.article && sameMeanings(stored, word);
    if (!unchanged || !sameState(card?.fsrs ?? null, expected)) return { status: 'conflict' };
    if (wasNew && (await lastResetOf(db, word.id, track)) !== resetAt) return { status: 'conflict' };
    // The entry says what the card says, so the one can always be worked out from the other.
    const log: ScheduledLog = { id: newId(), mode: 'scheduled', wordId: word.id, track, at: next.lastReviewAt, day: next.lastReviewDay, result: answer.result, grade, schedulerVersion: SCHEDULER_VERSION, ...(wasNew ? { wasNew } : {}), ...(answer.hinted ? { hinted: true } : {}), ...(answer.retry ? { retry: true } : {}) };
    await db.reviewLogs.add(log);
    await db.cards.put({ wordId: word.id, track, fsrs: next, schedulerVersion: SCHEDULER_VERSION });
    // A new word is what the goal counts, so the day is sure to have its goal noted, whoever set it and when.
    if (wasNew) await noteGoal(db, await readDailyGoal(db), at);
    // Counted later than the clock says now, it would not show the reminder that no backup holds it.
    if (next.lastReviewAt > at) await noteUnsaved(db, at);
    if (answer.articleMissed && track !== 'article' && !(await db.cards.get([word.id, 'article']))) {
      // Not studied yet, only wanted: the next plan introduces it like any other new skill.
      await db.cards.add({ wordId: word.id, track: 'article', fsrs: wanted, schedulerVersion: SCHEDULER_VERSION });
    }
    return { status: 'saved', next };
  });
}
