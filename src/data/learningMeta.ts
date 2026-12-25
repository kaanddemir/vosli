import { DEFAULT_DAILY_GOAL, goalTarget, isDailyGoal, type DailyGoal } from '../core/dailyGoal';
import { goalHistoryFrom, goalOn, withGoal, type GoalEntry } from '../core/goalHistory';
import { isLearningLanguage, type LearningLanguage } from '../core/learningLanguage';
import type { AppDatabase } from './db';
import type { Onboarding } from './types';
import { noteUnsaved } from './unsaved';

/**
 * Two records in meta that belong together: which learning language is active, and how that was settled. Both are
 * learning data, so a backup carries them and a reset removes them. The interface language is not here: it is a
 * setting of this device, kept in localStorage.
 */
export const LEARNING_LANGUAGE_KEY = 'learningLanguage';
export const ONBOARDING_KEY = 'onboarding';
/** One goal for the learner, whichever language is open. How far each language is today is read from its own history. */
export const DAILY_GOAL_KEY = 'dailyGoal';
/** Which target held from when, so a past day is measured by its own goal. Days from before it was kept have none. */
export const GOAL_HISTORY_KEY = 'goalHistory';

const ONBOARDING_VIA: ReadonlySet<string> = new Set<Onboarding['via']>(['legacy', 'default', 'welcome', 'restore']);

export function isOnboarding(value: unknown): value is Onboarding {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { via, at } = value as Record<string, unknown>;
  return typeof via === 'string' && ONBOARDING_VIA.has(via) && typeof at === 'number' && Number.isFinite(at);
}

/** The records to write together, in one transaction. */
export const learningMetaEntries = (language: LearningLanguage, onboarding: Onboarding) => [
  { key: LEARNING_LANGUAGE_KEY, value: language },
  { key: ONBOARDING_KEY, value: onboarding },
];

/** The stored learning language. Anything missing or unknown reads as German, the only one there was before. */
export async function readLearningLanguage(db: AppDatabase): Promise<LearningLanguage> {
  const entry = await db.meta.get(LEARNING_LANGUAGE_KEY);
  return isLearningLanguage(entry?.value) ? entry.value : 'de';
}

export async function readOnboarding(db: AppDatabase): Promise<Onboarding | null> {
  const entry = await db.meta.get(ONBOARDING_KEY);
  return isOnboarding(entry?.value) ? entry.value : null;
}

/** Missing for anyone from before goals and in their backups, and read as the recommended one, as is anything unknown. */
export async function readDailyGoal(db: AppDatabase): Promise<DailyGoal> {
  const entry = await db.meta.get(DAILY_GOAL_KEY);
  return isDailyGoal(entry?.value) ? entry.value : DEFAULT_DAILY_GOAL;
}

export async function readGoalHistory(db: AppDatabase): Promise<GoalEntry[]> {
  return goalHistoryFrom((await db.meta.get(GOAL_HISTORY_KEY))?.value);
}

/** Notes the goal a day is studied with, unless the history already says so. Runs inside the caller's transaction. */
export async function noteGoal(db: AppDatabase, goal: DailyGoal, at: number): Promise<void> {
  const history = await readGoalHistory(db);
  const target = goalTarget(goal);
  if (goalOn(history, at) !== target) await db.meta.put({ key: GOAL_HISTORY_KEY, value: withGoal(history, at, target) });
}

export async function saveDailyGoal(db: AppDatabase, goal: DailyGoal, now = Date.now()): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    if ((await readDailyGoal(db)) !== goal) await noteUnsaved(db, now);
    await db.meta.put({ key: DAILY_GOAL_KEY, value: goal });
    await noteGoal(db, goal, now);
  });
}

/** Switches the active workspace. How the first choice was made stays as it was. */
export async function saveLearningLanguage(db: AppDatabase, language: LearningLanguage): Promise<void> {
  await db.meta.put({ key: LEARNING_LANGUAGE_KEY, value: language });
}

/**
 * The first-start choice: the learning language, the daily goal and the record that they were made, together or not at all. A database
 * that already has a record keeps it, so a second tab finishing the same welcome changes nothing that is settled.
 */
export async function completeOnboarding(db: AppDatabase, language: LearningLanguage, now: number, goal: DailyGoal = DEFAULT_DAILY_GOAL): Promise<Onboarding> {
  return db.transaction('rw', db.meta, async () => {
    const existing = await readOnboarding(db);
    if (existing) return existing;
    const onboarding: Onboarding = { via: 'welcome', at: now };
    await db.meta.bulkPut([...learningMetaEntries(language, onboarding), { key: DAILY_GOAL_KEY, value: goal }]);
    await noteGoal(db, goal, now);
    return onboarding;
  });
}
