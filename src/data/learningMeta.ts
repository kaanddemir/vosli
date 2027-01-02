import { DEFAULT_DAILY_GOAL, goalTarget, isDailyGoal, type DailyGoal } from '../core/dailyGoal';
import { goalHistoryFrom, goalOn, withGoal, type GoalEntry } from '../core/goalHistory';
import { isLearningLanguage, type LearningLanguage } from '../core/languages/capabilities';
import { studyDayOf } from '../core/studyDay';
import type { AppDatabase } from './db';
import { DAILY_GOAL_KEY, GOAL_HISTORY_KEY } from './settingKeys';
import type { Onboarding } from './types';
import { noteUnsaved } from './unsaved';

/**
 * Two records in meta that belong together: which learning language is active, and how that was settled. Both are
 * learning data, so a backup carries them and a reset removes them. The interface language is not here: it is a
 * setting of this device, kept in localStorage.
 */
export const LEARNING_LANGUAGE_KEY = 'learningLanguage';
export const ONBOARDING_KEY = 'onboarding';

export { DAILY_GOAL_KEY, GOAL_HISTORY_KEY };

const ONBOARDING_VIA: ReadonlySet<string> = new Set<Onboarding['via']>(['welcome', 'restore']);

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

/** Which workspace is open behind the first-start welcome, before the learner has chosen one. */
const FIRST_LANGUAGE: LearningLanguage = 'de';

export async function readLearningLanguage(db: AppDatabase): Promise<LearningLanguage> {
  const entry = await db.meta.get(LEARNING_LANGUAGE_KEY);
  return isLearningLanguage(entry?.value) ? entry.value : FIRST_LANGUAGE;
}

export async function readOnboarding(db: AppDatabase): Promise<Onboarding | null> {
  const entry = await db.meta.get(ONBOARDING_KEY);
  return isOnboarding(entry?.value) ? entry.value : null;
}

/** Missing until the learner chooses one, and then read as the recommended one, as is anything unknown. */
export async function readDailyGoal(db: AppDatabase): Promise<DailyGoal> {
  const entry = await db.meta.get(DAILY_GOAL_KEY);
  return isDailyGoal(entry?.value) ? entry.value : DEFAULT_DAILY_GOAL;
}

export async function readGoalHistory(db: AppDatabase): Promise<GoalEntry[]> {
  return goalHistoryFrom((await db.meta.get(GOAL_HISTORY_KEY))?.value);
}

/** Notes the goal a day is studied with, unless the history already says so. Runs inside the caller's transaction. */
export async function noteGoal(db: AppDatabase, goal: DailyGoal, at: number): Promise<void> {
  const stored = (await db.meta.get(GOAL_HISTORY_KEY))?.value;
  const history = goalHistoryFrom(stored);
  // An entry this version cannot read is left alone rather than lost.
  if (Array.isArray(stored) && stored.length !== history.length) return;
  const target = goalTarget(goal);
  if (goalOn(history, studyDayOf(at)) !== target) await db.meta.put({ key: GOAL_HISTORY_KEY, value: withGoal(history, at, target) });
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
