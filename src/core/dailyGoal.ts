/**
 * How many new words a learner means to meet in a day. It shapes what a session offers and never stops anyone: once
 * reached, more words are one press away. A word counts once, on the day it is first asked; its other question
 * types, its repeats and Free Practice do not count.
 */
export type DailyGoal = 'light' | 'steady' | 'strong';

/** The goals to choose from. */
export const DAILY_GOALS: readonly DailyGoal[] = ['light', 'steady', 'strong'];
/** Chosen at the first start unless changed, and what a learner who never chose has. */
export const DEFAULT_DAILY_GOAL: DailyGoal = 'light';

const TARGETS: Readonly<Record<DailyGoal, number>> = { light: 5, steady: 10, strong: 20 };

/** New words a day. */
export const goalTarget = (goal: DailyGoal): number => TARGETS[goal];

/** New words left until the goal. */
export const goalLeft = (goal: DailyGoal, introduced: number): number => Math.max(0, TARGETS[goal] - introduced);

export const isDailyGoal = (value: unknown): value is DailyGoal => typeof value === 'string' && Object.hasOwn(TARGETS, value);
