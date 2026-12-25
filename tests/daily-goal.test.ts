import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAILY_GOALS, DEFAULT_DAILY_GOAL, goalLeft, goalTarget, isDailyGoal, isOffered, type DailyGoal } from '../src/core/dailyGoal';
import { SESSION_SIZE } from '../src/core/scheduling/queue';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { completeOnboarding, DAILY_GOAL_KEY, readDailyGoal, saveDailyGoal } from '../src/data/learningMeta';
import { recordPracticeAttempt } from '../src/data/repository';
import { introducedToday, loadReviewData, nextSession, onlyMoreLeft, planPreviewOf, saveReview } from '../src/data/smartReview';
import type { LearningLanguage, Word } from '../src/data/types';
import { makeWord, T0, uniqueDbName } from './support/fixtures';

const MIN = 60_000;
const DAY = 86_400_000;
const RETIRED: DailyGoal[] = ['balanced', 'intensive', 'unlimited'];
const LANGUAGES: LearningLanguage[] = ['de', 'en', 'other'];

let db: AppDatabase;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
});
afterEach(() => db.close());

const wordsOf = (language: LearningLanguage, count: number): Word[] => Array.from({ length: count }, (_, i) => ({ ...makeWord(`${language}-${i}`, `wort${language}${i}`, null, `anlam${i}`), language }));
const load = (language: LearningLanguage, now: number, from = db) => loadReviewData(from, null, language, now);

/** Answers one session, the way the screen does, and says how many cards it held. */
async function study(language: LearningLanguage, now: number, more = false, correct = true): Promise<number> {
  const batch = nextSession(await load(language, now), now, { more });
  for (const item of batch) {
    const word = (await db.words.get(item.wordId))!;
    const expected = (await db.cards.get([item.wordId, item.track]))?.fsrs ?? null;
    expect((await saveReview(db, { word, track: item.track, expected, typed: 'x', result: correct ? 'correct' : 'wrong', correct, hinted: false, at: now, sessionId: 's', retry: false })).status).toBe('saved');
  }
  return batch.length;
}

describe('the goals', () => {
  it('are 5, 10 and 20, with 5 for anyone who has not chosen', async () => {
    expect(DAILY_GOALS.map(goalTarget)).toEqual([5, 10, 20]);
    expect(DEFAULT_DAILY_GOAL).toBe('light');
    expect(goalLeft('light', 7)).toBe(0);
    expect(goalLeft('unlimited', 10_000)).toBe(Infinity);
    expect(isDailyGoal('toString')).toBe(false);
    expect(await readDailyGoal(db)).toBe('light');
  });

  it.each(RETIRED)('%s, chosen when it was offered, holds until another is chosen', async (goal) => {
    await db.meta.put({ key: DAILY_GOAL_KEY, value: goal });
    expect(isOffered(goal)).toBe(false);
    expect(await readDailyGoal(db)).toBe(goal);
    await db.words.bulkAdd(wordsOf('de', 40));
    const data = await load('de', T0);
    expect(planPreviewOf(data, T0)).toMatchObject({ goal: goalTarget(goal), sessionNewWords: Math.min(goalTarget(goal) ?? Infinity, SESSION_SIZE) });
    expect((await db.meta.get(DAILY_GOAL_KEY))!.value).toBe(goal);
    await saveDailyGoal(db, 'steady');
    expect(await readDailyGoal(db)).toBe('steady');
  });

  it('a value from elsewhere reads as the default', async () => {
    await db.meta.put({ key: DAILY_GOAL_KEY, value: 'heroic' });
    expect(await readDailyGoal(db)).toBe('light');
  });

  it('the first start saves the one chosen, and a repeated finish does not change it', async () => {
    await completeOnboarding(db, 'de', 1, 'light');
    expect(await readDailyGoal(db)).toBe('light');
    await completeOnboarding(db, 'de', 2, 'intensive');
    expect(await readDailyGoal(db)).toBe('light');
  });
});

describe.each(LANGUAGES)('in the %s workspace', (language) => {
  it.each([...DAILY_GOALS, ...RETIRED])('%s: a day offers the goal and no more, then goes on when asked', async (goal: DailyGoal) => {
    await db.words.bulkAdd(wordsOf(language, 200));
    await saveDailyGoal(db, goal);
    const target = goalTarget(goal);
    let met = 0;
    for (let session = 0; session < 3; session++) met += await study(language, T0);
    expect(met).toBe(Math.min(target ?? Infinity, 3 * SESSION_SIZE));
    const data = await load(language, T0);
    expect(introducedToday(data, T0)).toBe(met);
    expect(onlyMoreLeft(data, T0)).toBe(target !== null);
    expect(planPreviewOf(data, T0)).toMatchObject({ introduced: met, goal: target, goalMet: target !== null });
    // The goal is a target: the learner can always go on, and what they add is counted too.
    expect(await study(language, T0, true)).toBe(SESSION_SIZE);
    expect(introducedToday(await load(language, T0), T0)).toBe(met + SESSION_SIZE);
  });
});

describe('what counts', () => {
  it('words, once: not repeats, wrong answers, the next question type or Free Practice', async () => {
    await db.words.bulkAdd(wordsOf('de', 3));
    await study('de', T0, false, false);
    await study('de', T0 + 2 * MIN);
    await study('de', T0 + 20 * MIN);
    expect(introducedToday(await load('de', T0 + 30 * MIN), T0 + 30 * MIN)).toBe(3);
    const tomorrow = T0 + DAY;
    // The meaning-to-word question of words met yesterday.
    expect(await study('de', tomorrow)).toBeGreaterThan(0);
    await recordPracticeAttempt(db, { wordId: 'de-0', track: 'de_tr', at: tomorrow, typed: 'x', result: 'correct', hintsUsed: 0 });
    expect(introducedToday(await load('de', tomorrow), tomorrow)).toBe(0);
  });

  it('each workspace on its own', async () => {
    await db.words.bulkAdd(LANGUAGES.flatMap((language) => wordsOf(language, 40)));
    await saveDailyGoal(db, 'light');
    await study('de', T0);
    expect(await Promise.all(LANGUAGES.map(async (language) => introducedToday(await load(language, T0), T0)))).toEqual([5, 0, 0]);
    expect(await study('en', T0)).toBe(5);
    expect(await study('other', T0)).toBe(5);
  });

  it('starts over with the study day, even for data read the day before', async () => {
    await db.words.bulkAdd(wordsOf('de', 40));
    await study('de', T0);
    const stale = await load('de', T0);
    expect(introducedToday(stale, T0)).toBe(5);
    expect(introducedToday(stale, T0 + DAY)).toBe(0);
  });

  it('a word whose card started over is not new again', async () => {
    await db.words.bulkAdd(wordsOf('de', 1));
    await study('de', T0);
    await db.cards.clear();
    await study('de', T0 + DAY);
    expect(introducedToday(await load('de', T0 + DAY), T0 + DAY)).toBe(0);
  });

  it('due reviews come before new words, fill the session, and are never held back by the goal', async () => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await saveDailyGoal(db, 'unlimited');
    for (let session = 0; session < 2; session++) await study('de', T0);
    for (let session = 0; session < 2; session++) await study('de', T0 + 11 * MIN);
    await saveDailyGoal(db, 'light');
    // Two weeks missed.
    const back = T0 + 14 * DAY;
    const data = await load('de', back);
    expect(planPreviewOf(data, back)).toMatchObject({ dueNow: 40, session: SESSION_SIZE, sessionReviews: SESSION_SIZE, sessionNewWords: 0 });
    expect(nextSession(data, back).every((item) => item.kind === 'review')).toBe(true);
  });
});

describe('backups', () => {
  it('carry the goal and today\'s progress', async () => {
    await db.words.bulkAdd(wordsOf('en', 40));
    await saveDailyGoal(db, 'intensive');
    await study('en', T0);
    const parsed = parseBackup(await exportBackupText(db, T0));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect(await readDailyGoal(target)).toBe('intensive');
    expect(planPreviewOf(await load('en', T0, target), T0)).toEqual(planPreviewOf(await load('en', T0), T0));
    target.close();
  });

  it('from before goals and study days still restore, keep every card and entry as written, and get the default', async () => {
    await db.words.bulkAdd(wordsOf('de', 20));
    await study('de', T0);
    await study('de', T0 + 11 * MIN);
    const backup = await createBackup(db, T0);
    const old = JSON.parse(JSON.stringify(backup).replaceAll('FSRS-6/v2', 'FSRS-6/v1'));
    old.tables.meta = old.tables.meta.filter((row: { key: string }) => row.key !== DAILY_GOAL_KEY);
    const parsed = parseBackup(JSON.stringify(old));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const target = await openDatabase({ name: uniqueDbName() });
    await restoreBackup(target, parsed.backup);
    expect(await target.reviewLogs.toArray()).toEqual(old.tables.reviewLogs);
    expect((await target.cards.toArray()).every((card) => card.schedulerVersion.endsWith('/v1'))).toBe(true);
    expect(await readDailyGoal(target)).toBe('light');
    const later = T0 + 5 * DAY;
    expect(nextSession(await load('de', later, target), later)).toEqual(nextSession(await load('de', later), later));
    target.close();
  });
});
