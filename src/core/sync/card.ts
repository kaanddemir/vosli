import { applyGrade, SCHEDULER_VERSION, type FsrsState } from '../scheduling/fsrs';
import { inOrder, replay, type ReviewEvent } from '../scheduling/replay';
import { same } from './same';

export interface MergeableCard {
  fsrs: FsrsState;
  schedulerVersion: string;
}

/** An entry of a history, as either side holds it. */
export type HistoryEvent = ReviewEvent & { schedulerVersion?: string };

export interface CardSide<C> {
  card: C | null;
  /** Every answer and reset of this skill that this side knew. */
  history: readonly HistoryEvent[];
  /** This side did something to the card since both last agreed. */
  changed: boolean;
  /** Its answers were given to a text that no longer stands. */
  outdated: boolean;
}

export type CardDecision<C> =
  | { kind: 'card'; card: C | null }
  /** The skill starts over: a further reset belongs right after this moment. */
  | { kind: 'restart'; after: number; card: C | null }
  /** Neither card may be chosen for the learner, or not by this version of the app. */
  | { kind: 'held'; why: 'card' | 'scheduler' };

const isAnswered = (card: MergeableCard | null) => card !== null && card.fsrs.lastReviewAt !== null;
const isKnown = (version: string | undefined) => version === SCHEDULER_VERSION;

/** What forms the card: the answers since its last reset. */
function sinceReset(history: readonly HistoryEvent[]): Extract<HistoryEvent, { mode: 'scheduled' }>[] {
  const ordered = history.filter((event) => event.mode !== 'practice').sort(inOrder);
  return ordered.slice(ordered.findLastIndex((event) => event.mode === 'reset') + 1).filter((event) => event.mode === 'scheduled');
}

const explains = async (history: readonly HistoryEvent[], card: MergeableCard) => same(await replay(history), card.fsrs);

/**
 * Which schedule stands after two devices went apart. `base` is the card both last agreed on, `history` everything
 * either knows. `joined` says that the sides were two words until now. docs/synchronization.md gives the rules.
 */
export async function decideCard<C extends MergeableCard>(sides: { base: C | null; mine: CardSide<C>; theirs: CardSide<C>; history: readonly HistoryEvent[]; joined?: boolean }): Promise<CardDecision<C>> {
  const { base, mine, theirs, history, joined = false } = sides;

  if (mine.outdated || theirs.outdated) {
    const standing = mine.outdated ? (theirs.outdated ? null : theirs) : mine;
    const card = standing?.card ?? null;
    if (isAnswered(card)) return { kind: 'card', card };
    const last = sinceReset(history).at(-1);
    return last ? { kind: 'restart', after: last.at, card } : { kind: 'card', card };
  }

  if (!mine.changed) return { kind: 'card', card: theirs.card };
  if (!theirs.changed || same(mine.card, theirs.card)) return { kind: 'card', card: mine.card };
  if (!isAnswered(mine.card)) return { kind: 'card', card: theirs.card ?? mine.card };
  if (!isAnswered(theirs.card)) return { kind: 'card', card: mine.card };

  const [here, there] = [mine.card!, theirs.card!];
  if (joined && history.some((event) => event.mode === 'reset')) return { kind: 'held', why: 'card' };
  if (![here, there].every((card) => isKnown(card.schedulerVersion)) || !sinceReset(history).every((event) => isKnown(event.schedulerVersion))) return { kind: 'held', why: 'scheduler' };

  if ((await explains(mine.history, here)) && (await explains(theirs.history, there))) {
    const fsrs = await replay(history);
    return { kind: 'card', card: fsrs && { ...there, fsrs } };
  }

  // What the history cannot explain, the last agreed card still knows. Everything since then is answered on top of it.
  const agreedAt = base?.fsrs.lastReviewAt ?? null;
  if (base && agreedAt !== null) {
    const [ownIds, theirIds] = [mine, theirs].map((side) => new Set(side.history.map((event) => event.id)));
    const added = history.filter((event) => event.mode !== 'practice' && !(ownIds!.has(event.id) && theirIds!.has(event.id))).sort(inOrder);
    if (added.length && added.every((event) => event.mode === 'scheduled' && event.at > agreedAt)) {
      let fsrs = base.fsrs;
      for (const event of added) if (event.mode === 'scheduled') fsrs = await applyGrade(fsrs, event.grade, event.at, event.day);
      return { kind: 'card', card: { ...there, fsrs } };
    }
  }
  return { kind: 'held', why: 'card' };
}
