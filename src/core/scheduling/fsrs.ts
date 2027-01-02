import { DefaultScheduler, Rating } from 'ts-fsrs';
import { canBeStudyDayOf, studyDayOf, studyDaysPassed, studyDayStart } from '../studyDay';

/**
 * The only module that talks to ts-fsrs. Everything else uses plain, JSON-safe state, so
 * stored cards and backups contain no Date objects and a library upgrade stays contained.
 *
 * The model is pinned on purpose: DefaultScheduler() alone would select FSRS-7, which
 * sends a first correct answer straight to a multi-day interval and skips learning steps.
 *
 * The first part counts how Vosli feeds the model, by the learner's own study days, and rises when that changes.
 */
export const SCHEDULER_VERSION = 'vosli-v1/FSRS-6/ts-fsrs@6.0.0';

const DAY_MS = 86_400_000;

const CONFIG = {
  version: 'FSRS-6',
  desiredRetention: 0.9,
  enableShortTerm: true,
  learningSteps: ['1m', '10m'],
  relearningSteps: ['10m'],
  enableFuzz: false,
  maximumInterval: 36_500,
} as const;

export type Grade = 'again' | 'hard' | 'good';

const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good } as const;

/** What the next answer and the queue need of a card. The library's other fields follow from these or change nothing. */
export interface FsrsState {
  stability: number;
  difficulty: number;
  /** New 0, Learning 1, Review 2, Relearning 3. */
  state: number;
  learningStep: number;
  dueAt: number;
  lastReviewAt: number | null;
  /** The study day of the last answer where it was given. Null for a card never answered. */
  lastReviewDay: number | null;
}

export const isGrade = (value: unknown): value is Grade => typeof value === 'string' && Object.hasOwn(RATINGS, value);

const between = (value: number, least: number, most: number) => value >= least && value <= most;
/** The learning step a card can be at in each state: 0 is the first, and a card that is new or in review has no other. */
const LAST_STEP: Readonly<Record<number, number>> = { 0: 0, 1: CONFIG.learningSteps.length - 1, 2: 0, 3: CONFIG.relearningSteps.length - 1 };

/**
 * Whether a state of the right shape is one FSRS-6 can reach: a new card has no memory and no answer, and any other has
 * both, within the model's bounds. The library refuses some others only when the card is answered, and quietly
 * schedules the rest wrong. Steps taken out of CONFIG must stay allowed here, for the backups that hold them.
 */
export function isSupportedState({ stability, difficulty, state, learningStep, lastReviewAt, lastReviewDay }: FsrsState): boolean {
  const lastStep = LAST_STEP[state];
  if (lastStep === undefined || !Number.isInteger(learningStep) || !between(learningStep, 0, lastStep)) return false;
  if (state === 0) return stability === 0 && difficulty === 0 && lastReviewAt === null && lastReviewDay === null;
  return between(stability, 0.001, 36_500) && between(difficulty, 1, 10) && lastReviewAt !== null && lastReviewDay !== null && canBeStudyDayOf(lastReviewDay, lastReviewAt);
}

type Scheduler = Awaited<ReturnType<typeof createLibraryScheduler>>;
type LibraryCard = ReturnType<Scheduler['newCard']>;

function createLibraryScheduler() {
  return DefaultScheduler({ ...CONFIG, learningSteps: [...CONFIG.learningSteps], relearningSteps: [...CONFIG.relearningSteps] });
}

let schedulerPromise: Promise<Scheduler> | undefined;
function getScheduler(): Promise<Scheduler> {
  return (schedulerPromise ??= createLibraryScheduler());
}

const toState = ({ stability, difficulty, state, learningStep, dueAt, lastReviewAt }: LibraryCard, day: number | null): FsrsState => ({
  stability,
  difficulty,
  state,
  learningStep,
  dueAt: dueAt.getTime(),
  lastReviewAt: lastReviewAt ? lastReviewAt.getTime() : null,
  lastReviewDay: day,
});

/**
 * The library counts the days since the last answer by UTC dates. Reviews are due by the learner's own day, so an
 * answer at one in the morning in Berlin and one after breakfast would be zero days apart to it, and teach the model
 * nothing. It is given the last answer as that many whole days before now, which it counts exactly.
 *
 * Its counts of answers and lapses are not kept: they feed only fuzz and leeches, both off, and history holds them.
 */
function toLibraryCard(scheduler: Scheduler, { stability, difficulty, state, learningStep, dueAt, lastReviewAt, lastReviewDay }: FsrsState, at: number, day: number): LibraryCard {
  const passed = lastReviewAt === null || lastReviewDay === null ? 0 : studyDaysPassed({ at: lastReviewAt, day: lastReviewDay }, { at, day });
  return {
    ...scheduler.newCard({ now: new Date(at) }),
    stability,
    difficulty,
    state,
    learningStep,
    scheduleStatus: phaseOf({ state }),
    dueAt: new Date(dueAt),
    lastReviewAt: lastReviewAt === null ? null : new Date(at - passed * DAY_MS),
  } as LibraryCard;
}

export async function createFsrsState(now: number): Promise<FsrsState> {
  const scheduler = await getScheduler();
  return toState(scheduler.newCard({ now: new Date(now) }), null);
}

/**
 * Pure with respect to its input: returns the next state and leaves `state` untouched. The answers of a card always
 * follow one another: one given after the clock was set back counts as just after the last. So the state, and not
 * `now`, says when and on which day the answer was counted.
 */
export async function applyGrade(state: FsrsState, grade: Grade, now: number, on?: number): Promise<FsrsState & { lastReviewAt: number; lastReviewDay: number }> {
  const scheduler = await getScheduler();
  const at = state.lastReviewAt === null ? now : Math.max(now, state.lastReviewAt + 1);
  const day = on ?? studyDayOf(at);
  const { card } = scheduler.review({ card: toLibraryCard(scheduler, state, at, day), grade: RATINGS[grade], now: new Date(at) });
  return { ...toState(card, day), lastReviewAt: at, lastReviewDay: day };
}

/** Where a card stands. */
type CardPhase = 'new' | 'learning' | 'review';

export function phaseOf(state: Pick<FsrsState, 'state'>): CardPhase {
  if (state.state === 0) return 'new';
  return state.state === 2 ? 'review' : 'learning';
}

/**
 * Whether a card can be asked now. Learning steps are minutes and keep their exact time. A review is days away, so it
 * is due for the whole of its day, whatever the hour it was last answered. One answered today never comes back today,
 * not even on the long day when clocks go back.
 */
export function isDue(state: Pick<FsrsState, 'state' | 'dueAt' | 'lastReviewAt'>, now: number): boolean {
  if (state.dueAt <= now) return true;
  return phaseOf(state) === 'review' && state.dueAt < studyDayStart(now, 1) && !answeredToday(state, now);
}

/** A clock set back leaves a last answer in the future, which is not today. */
export const answeredToday = ({ lastReviewAt }: Pick<FsrsState, 'lastReviewAt'>, now: number): boolean => lastReviewAt !== null && lastReviewAt >= studyDayStart(now) && lastReviewAt < studyDayStart(now, 1);
