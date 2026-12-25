import type { AnswerWord, DictionaryDoubt, Evaluation, Track } from '../practice/answers';
import { tracksFor } from '../practice/selection';
import { revivedHints, type Answered, type ItemProgress, type Outcome } from '../practice/session';
import { isDue, phaseOf, type FsrsState } from './fsrs';
import type { Candidate, ItemKind } from './queue';
import { isSlip, recalled, type FirstTry } from './rating';

/**
 * One Smart Review session as plain data, so it can be tested without a screen and survive a reload.
 * It only says what to ask next. Every schedule lives on the card and comes from the scheduler, so
 * leaving at any moment loses nothing but the place in this list.
 */
export interface ReviewItem extends ItemProgress<Track> {
  kind: ItemKind;
  /** When the scheduler wants it again, if that falls inside this session. */
  returnsAt: number | null;
  /** Removed before it was ever asked, so it does not count towards progress. */
  gone?: boolean;
  /** The first question ever of a word. */
  newWord?: true;
  /** Shown with its meaning before it is asked. Gone once seen. */
  introduce?: true;
}

type SaveStatus = 'saved' | 'conflict' | 'failed';

interface ReviewAnswered extends Answered {
  save: SaveStatus;
}

export interface ReviewSession {
  id: string;
  includeFlagged: boolean;
  items: ReviewItem[];
  /** Cards not yet asked, in order. */
  queue: number[];
  current: number | null;
  hinted: boolean;
  /** Hint stages shown for the question on screen. Any at all makes the attempt hinted. */
  hints: number;
  /** An answer that earned one more try. Kept, so a reload does not give another. */
  firstTry: FirstTry | null;
  answered: ReviewAnswered | null;
  ended: boolean;
}

/** A card stays in the session if the scheduler wants it back within this time. The longest step it can give is 15 minutes. */
export const RETURN_WINDOW_MS = 20 * 60_000;
/** Answers to one card in one session. A card still failing after that comes back in a later session instead. */
export const MAX_ASKS = 4;
/** Other cards between meeting a word and being asked it, when there are that many, so an answer is more than an echo. */
export const INTRODUCTION_GAP = 3;

export function createReviewSession(id: string, includeFlagged: boolean, batch: readonly Candidate[], unfamiliar: ReadonlySet<string> = new Set()): ReviewSession {
  return {
    id,
    includeFlagged,
    items: batch.map(({ wordId, track, kind, newWord }) => ({ wordId, track, kind, attempts: 0, first: null, last: null, returnsAt: null, ...(newWord ? { newWord } : {}), ...(newWord && unfamiliar.has(wordId) ? { introduce: true as const } : {}) })),
    queue: batch.map((_, index) => index),
    current: null,
    hinted: false,
    hints: 0,
    firstTry: null,
    answered: null,
    ended: false,
  };
}

type ReviewStep = { kind: 'question'; index: number } | { kind: 'waiting'; until: number; count: number } | { kind: 'finished' };

/**
 * What comes after the current question. A card the scheduler wants back goes first once its time has
 * come. Otherwise the next unasked card. When only cards with time still to run are left the session
 * waits for them: nothing is brought forward.
 */
export function nextStep(session: ReviewSession, now: number): ReviewStep {
  if (session.ended) return { kind: 'finished' };
  if (session.current !== null) return { kind: 'question', index: session.current };
  let soonest: number | null = null;
  let waiting = 0;
  session.items.forEach((item, index) => {
    if (item.returnsAt === null) return;
    waiting++;
    if (soonest === null || item.returnsAt < session.items[soonest]!.returnsAt!) soonest = index;
  });
  if (soonest !== null && session.items[soonest]!.returnsAt! <= now) return { kind: 'question', index: soonest };
  const unasked = session.queue[0];
  if (unasked !== undefined) return { kind: 'question', index: unasked };
  if (soonest !== null) return { kind: 'waiting', until: session.items[soonest]!.returnsAt!, count: waiting };
  return { kind: 'finished' };
}

const withItem = (session: ReviewSession, index: number, change: Partial<ReviewItem>): ReviewItem[] => session.items.map((item, at) => (at === index ? { ...item, ...change } : item));

/** Puts a question on screen. The same question after a reload keeps its hints, so a reload cannot wipe one from the rating. */
export function askItem(session: ReviewSession, index: number): ReviewSession {
  const same = session.current === index;
  return { ...session, items: withItem(session, index, { returnsAt: null }), queue: session.queue.filter((entry) => entry !== index), current: index, hinted: same && session.hinted, hints: same ? session.hints : 0, firstTry: same ? session.firstTry : null, answered: null };
}

/** Whether the card on screen is being shown to the learner rather than asked. */
export const isIntroducing = (session: ReviewSession): boolean => session.current !== null && session.items[session.current]!.introduce === true;

/** The word has been seen. It is not an answer: nothing is graded or counted, and it is asked a few cards later. */
export function leaveIntroduction(session: ReviewSession): ReviewSession {
  const index = session.current;
  if (index === null || !isIntroducing(session)) return session;
  const items = session.items.map((item, at) => {
    if (at !== index) return item;
    const { introduce: _seen, ...rest } = item;
    return rest;
  });
  return { ...session, items, current: null, queue: [...session.queue.slice(0, INTRODUCTION_GAP), index, ...session.queue.slice(INTRODUCTION_GAP)] };
}

/** Gives the question on screen its one more try. */
export const allowSecondTry = (session: ReviewSession, firstTry: FirstTry): ReviewSession => (session.current === null || session.answered || session.firstTry ? session : { ...session, firstTry });

export type SaveResult = { status: 'saved'; dueAt: number } | { status: 'conflict' | 'failed' };

/**
 * Applies an answer whose saving has finished. An answer that was not saved changes nothing about the
 * card, so it does not count and the card simply stays due for a later session.
 */
export function recordAnswer(session: ReviewSession, typed: string, evaluation: Evaluation, save: SaveResult, now: number): ReviewSession {
  const index = session.current;
  if (index === null || session.answered) return session;
  const item = session.items[index]!;
  const corrected = evaluation.correct && session.firstTry !== null && isSlip(session.firstTry.result);
  const answered: ReviewAnswered = { typed, hinted: session.hinted, evaluation, retry: item.attempts > 0, save: save.status, ...(corrected ? { corrected } : {}) };
  if (save.status !== 'saved') return { ...session, answered, items: withItem(session, index, item.attempts === 0 ? { gone: true } : {}) };
  const outcome: Outcome = !recalled(evaluation) ? 'wrong' : session.hinted ? 'hinted' : corrected ? 'corrected' : 'clean';
  const attempts = item.attempts + 1;
  const returnsAt = attempts < MAX_ASKS && save.dueAt - now <= RETURN_WINDOW_MS ? save.dueAt : null;
  return { ...session, answered, items: withItem(session, index, { attempts, first: item.first ?? outcome, last: outcome, returnsAt }) };
}

/** Moves on from the feedback. */
export const leaveFeedback = (session: ReviewSession): ReviewSession => ({ ...session, current: null, hinted: false, hints: 0, firstTry: null, answered: null });

/** Shows one more hint stage. The first one already makes the answer hinted; later ones stay part of that same answer. */
export const markReviewHint = (session: ReviewSession): ReviewSession => (session.answered ? session : { ...session, hinted: true, hints: session.hints + 1 });

export const endSession = (session: ReviewSession): ReviewSession => ({ ...session, current: null, hinted: false, hints: 0, firstTry: null, answered: null, ended: true });

/** Takes a card out, for one deleted, changed or already answered somewhere else. Earlier answers stay counted. */
export function dropItem(session: ReviewSession, index: number): ReviewSession {
  const asked = session.items[index]!.attempts > 0;
  const leaving = session.current === index;
  return {
    ...session,
    items: withItem(session, index, asked ? { returnsAt: null } : { returnsAt: null, gone: true }),
    queue: session.queue.filter((entry) => entry !== index),
    current: leaving ? null : session.current,
    hinted: leaving ? false : session.hinted,
    hints: leaving ? 0 : session.hints,
    firstTry: leaving ? null : session.firstTry,
    answered: leaving ? null : session.answered,
  };
}

/** The stored card says later than this session thought, because another tab answered it first. */
export function delayItem(session: ReviewSession, index: number, dueAt: number): ReviewSession {
  return { ...session, items: withItem(session, index, { returnsAt: dueAt }), queue: session.queue.filter((entry) => entry !== index), current: session.current === index ? null : session.current };
}

export const askedCount = (session: ReviewSession): number => session.items.filter((item) => item.first !== null).length;
export const totalCount = (session: ReviewSession): number => session.items.filter((item) => !item.gone).length;
/** Cards coming back, not counting the one whose feedback is on screen until it is left behind. */
export const returningCount = (session: ReviewSession): number => session.items.filter((item) => item.returnsAt !== null).length;

/** Cards this session can ask right now: those not yet asked, and those whose time to come back has come. */
export const readyCount = (session: ReviewSession, now: number): number => (session.ended ? 0 : session.queue.length + session.items.filter((item) => item.returnsAt !== null && item.returnsAt <= now).length);

interface ItemCheck {
  /** The stored word, or null if it is gone or deleted. */
  word: AnswerWord | null;
  card: { fsrs: FsrsState } | null;
  doubt: DictionaryDoubt;
  /** The word has an open warning and this session does not include those. */
  leftOut: boolean;
  /** Another skill of the word was answered today, so this one would only repeat what was just shown. */
  siblingToday?: boolean;
}

type Verdict = { kind: 'ask' } | { kind: 'drop' } | { kind: 'later'; dueAt: number };

/** Read against stored data just before a question is shown, which is what stops a replay after a reload or in a second tab. */
export function verdictFor(item: { track: Track; attempts: number }, { word, card, doubt, leftOut, siblingToday = false }: ItemCheck, now: number): Verdict {
  if (!word || leftOut || !tracksFor(word, 'mixed', doubt).includes(item.track)) return { kind: 'drop' };
  // Only a mistake makes a card for an article, so a session saved without one has nothing to ask.
  if (item.track === 'article' && card === null) return { kind: 'drop' };
  const isStarted = card !== null && phaseOf(card.fsrs) !== 'new';
  if (siblingToday && item.attempts === 0 && (!isStarted || phaseOf(card.fsrs) === 'review')) return { kind: 'drop' };
  // Answered here before, and now there is no schedule: its answer changed and it starts over later.
  if (!isStarted) return item.attempts > 0 ? { kind: 'drop' } : { kind: 'ask' };
  if (isDue(card.fsrs, now)) return { kind: 'ask' };
  return item.attempts > 0 && card.fsrs.dueAt - now <= RETURN_WINDOW_MS ? { kind: 'later', dueAt: card.fsrs.dueAt } : { kind: 'drop' };
}

export interface ReviewSummary {
  /** Words met for the first time. How they went says little yet, so they have no score. */
  newWords: ReviewItem[];
  /** Words already being learned: each first answer is a real test of memory. */
  reviewed: number;
  remembered: number;
  withHint: number;
  afterFix: number;
  notRemembered: number;
  /** Reviewed words that did not come clean at first. */
  toReview: ReviewItem[];
}

/** New words apart from reviewed ones: meeting a word and remembering one are different things. */
export function summarizeReview(session: Pick<ReviewSession, 'items'>): ReviewSummary {
  const asked = session.items.filter((item) => item.first !== null);
  const reviewed = asked.filter((item) => !item.newWord);
  const first = (outcome: Outcome) => reviewed.filter((item) => item.first === outcome).length;
  return { newWords: asked.filter((item) => item.newWord), reviewed: reviewed.length, remembered: first('clean'), withHint: first('hinted'), afterFix: first('corrected'), notRemembered: first('wrong'), toReview: reviewed.filter((item) => item.first !== 'clean') };
}

const isOutcome = (value: unknown) => value === null || value === 'clean' || value === 'hinted' || value === 'corrected' || value === 'wrong';

/** Brings back a saved session if it still makes sense. Whether its cards can still be asked is checked one by one, by verdictFor. */
export function reviveReviewSession(raw: unknown): ReviewSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Partial<ReviewSession>;
  if (typeof value.id !== 'string' || !Array.isArray(value.items) || !Array.isArray(value.queue)) return null;
  const size = value.items.length;
  const itemsOk = value.items.every((item: ReviewItem) => typeof item?.wordId === 'string' && ['de_tr', 'tr_de', 'article'].includes(item.track) && ['new', 'learning', 'review'].includes(item.kind) && Number.isInteger(item.attempts) && isOutcome(item.first) && isOutcome(item.last) && (item.returnsAt === null || typeof item.returnsAt === 'number'));
  const isIndex = (index: unknown) => Number.isInteger(index) && (index as number) >= 0 && (index as number) < size;
  const current = value.current ?? null;
  if (!itemsOk || !value.queue.every(isIndex) || (current !== null && !isIndex(current))) return null;
  return { id: value.id, includeFlagged: value.includeFlagged === true, items: value.items, queue: value.queue, current, hinted: value.hinted === true, hints: revivedHints(value), firstTry: current !== null && typeof value.firstTry?.typed === 'string' && typeof value.firstTry.result === 'string' ? value.firstTry : null, answered: current === null ? null : value.answered ?? null, ended: value.ended === true };
}
