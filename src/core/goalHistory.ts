import { studyDayOf } from './studyDay';

/**
 * From when a daily goal held. The number itself is kept, not the name of the goal, so a day keeps the target it
 * was studied with whatever the goals are later called or worth.
 */
export interface GoalEntry {
  at: number;
  /** The study day it was set on, where it was set. */
  day: number;
  target: number;
}

const inOrder = (a: GoalEntry, b: GoalEntry) => a.day - b.day || a.at - b.at;

const isEntry = (value: unknown): value is GoalEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const { at, day, target } = value as Record<string, unknown>;
  return Number.isFinite(at) && Number.isInteger(day) && Number.isInteger(target) && (target as number) > 0;
};

/** What can be read of a stored history, oldest first. Anything else in it is left out rather than guessed at. */
export const goalHistoryFrom = (value: unknown): GoalEntry[] => (Array.isArray(value) ? value.filter(isEntry).sort(inOrder) : []);

/** The target of a study day: the last one set by its end. Undefined for a day from before any was kept. */
export const goalOn = (history: readonly GoalEntry[], day: number): number | undefined => history.findLast((entry) => entry.day <= day)?.target;

/** The history with this day's target set. A day has one, the last chosen, so changing one's mind leaves a single entry. */
export function withGoal(history: readonly GoalEntry[], at: number, target: number, day = studyDayOf(at)): GoalEntry[] {
  return [...history.filter((entry) => entry.day !== day), { at, day, target }].sort(inOrder);
}
