import { studyDayStart } from './studyDay';

/**
 * From when a daily goal held. The number itself is kept, not the name of the goal, so a day keeps the target it
 * was studied with whatever the goals are later called or worth. Null is a goal without a target.
 */
export interface GoalEntry {
  at: number;
  target: number | null;
}

const isEntry = (value: unknown): value is GoalEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const { at, target } = value as Record<string, unknown>;
  return Number.isFinite(at) && (target === null || (Number.isInteger(target) && (target as number) > 0));
};

/** What can be read of a stored history, oldest first. Anything else in it is left out rather than guessed at. */
export const goalHistoryFrom = (value: unknown): GoalEntry[] => (Array.isArray(value) ? value.filter(isEntry).sort((a, b) => a.at - b.at) : []);

/** The target of the study day holding `ms`: the last one set by its end. Undefined for a day from before any was kept. */
export function goalOn(history: readonly GoalEntry[], ms: number): number | null | undefined {
  const end = studyDayStart(ms, 1);
  return history.findLast((entry) => entry.at < end)?.target;
}

/** The history with this day's target set. A day has one, the last chosen, so changing one's mind leaves a single entry. */
export function withGoal(history: readonly GoalEntry[], at: number, target: number | null): GoalEntry[] {
  const day = studyDayStart(at);
  return [...history.filter((entry) => studyDayStart(entry.at) !== day), { at, target }].sort((a, b) => a.at - b.at);
}
