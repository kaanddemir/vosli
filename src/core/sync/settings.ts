import { goalHistoryFrom, type GoalEntry } from '../goalHistory';

/** All study days of both. A day has one goal: the one set last. */
export function mergeGoalHistory(mine: unknown, theirs: unknown): GoalEntry[] {
  const days = new Map<number, GoalEntry>();
  for (const entry of [...goalHistoryFrom(theirs), ...goalHistoryFrom(mine)]) {
    const known = days.get(entry.day);
    if (!known || entry.at > known.at) days.set(entry.day, entry);
  }
  return goalHistoryFrom([...days.values()]);
}

/** Every accepted warning of both, the cloud's first. */
export const mergeLists = (mine: unknown, theirs: unknown): unknown[] => [...new Set([...(Array.isArray(theirs) ? theirs : []), ...(Array.isArray(mine) ? mine : [])])];
