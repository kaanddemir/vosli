import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { goalTarget, type DailyGoal } from '../src/core/dailyGoal';
import { goalHistoryFrom, goalOn, withGoal } from '../src/core/goalHistory';
import { studyMonth } from '../src/core/studyCalendar';
import { studyDayOf, studyDayStart } from '../src/core/studyDay';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { completeOnboarding, DAILY_GOAL_KEY, GOAL_HISTORY_KEY, readGoalHistory, saveDailyGoal } from '../src/data/learningMeta';
import { recordPracticeAttempt } from '../src/data/repository';
import { introducedToday, loadLearnedDays, loadReviewData, nextSession, saveReview } from '../src/data/smartReview';
import type { LearningLanguage, ReviewLog, Word } from '../src/data/types';
import { makeWord, uniqueDbName } from './support/fixtures';
import { uuid } from './support/ids';

const MIN = 60_000;
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
const dayOf = (month: number, day: number) => at(month, day, 4);
const zone = process.env.TZ;

let db: AppDatabase;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
});
afterEach(() => {
  db.close();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const wordsOf = (language: LearningLanguage, count: number): Word[] => Array.from({ length: count }, (_, i) => ({ ...makeWord(uuid(`${language}-${i}`), `wort${language}${i}`, null, `anlam${i}`), language }));

/** Answers one session of up to `limit` cards. */
async function study(language: LearningLanguage, now: number, { more = false, limit = Infinity, correct = true } = {}): Promise<number> {
  const batch = nextSession(await loadReviewData(db, null, language, now), now, { more }).slice(0, limit);
  for (const { wordId, track } of batch) {
    const word = (await db.words.get(wordId))!;
    const expected = (await db.cards.get([wordId, track]))?.fsrs ?? null;
    const saved = await saveReview(db, { word, track, expected, result: correct ? 'correct' : 'wrong', correct, hinted: false, at: now, retry: false });
    expect(saved.status).toBe('saved');
  }
  return batch.length;
}

const december = async (language: LearningLanguage = 'de', from = db) => Object.fromEntries([...(await loadLearnedDays(from, language, dayOf(12, 1), at(1 + 12, 1, 4)))].map(([day, learned]) => [new Date(day).getDate(), learned]));

describe('counting new words', () => {
  it('finds the same days as going through the whole history, over months of answers and two languages', async () => {
    await db.words.bulkAdd([...wordsOf('de', 40), ...wordsOf('en', 10)]);
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const logs = Array.from({ length: 1500 }, (_, i): ReviewLog => {
      const base = { id: `log-${i}`, wordId: uuid(i % 5 ? `de-${pick(40)}` : `en-${pick(10)}`), track: i % 2 ? ('to_word' as const) : ('to_meaning' as const), at: at(9, 1, 0) + pick(120 * 24 * 60) * MIN, result: 'correct' as const };
      return i % 7 === 0 ? { ...base, mode: 'practice' } : { ...base, mode: 'scheduled', grade: 'good', day: studyDayOf(base.at), ...(pick(3) ? {} : { wasNew: true }), schedulerVersion: 'x' };
    });
    await db.reviewLogs.bulkAdd(logs);
    for (const [from, to] of [[dayOf(9, 1), dayOf(10, 1)], [dayOf(10, 1), dayOf(11, 1)], [dayOf(12, 1), dayOf(12, 31)]] as const) {
      for (const language of ['de', 'en'] as const) {
        const expected = new Map<number, number>();
        for (const id of new Set(logs.map((log) => log.wordId).filter((wordId) => wordId.startsWith(uuid(language).slice(0, 4))))) {
          const own = logs.filter((log) => log.wordId === id && log.mode === 'scheduled');
          const first = Math.min(...own.filter((log) => log.at >= from && log.at < to && log.mode === 'scheduled' && log.wasNew).map((log) => log.at));
          if (first === Infinity || own.some((log) => log.at < from)) continue;
          expected.set(studyDayStart(first), (expected.get(studyDayStart(first)) ?? 0) + 1);
        }
        const found = new Map([...(await loadLearnedDays(db, language, from, to))].map(([day, { words }]) => [day, words]));
        expect([...found].sort()).toEqual([...expected].sort());
      }
    }
  });
});

describe('the month', () => {
  it('holds each of its days once, in whole weeks from the chosen first day', () => {
    for (const weekStart of [0, 1]) {
      for (let offset = -24; offset <= 0; offset++) {
        const { weeks, from, to } = studyMonth(at(12, 25), offset, weekStart);
        const days = weeks.flat().filter((day) => day !== null);
        expect(weeks.every((week) => week.length === 7)).toBe(true);
        expect(weeks.length).toBeLessThanOrEqual(6);
        expect(days.map((day) => new Date(day).getDate())).toEqual(days.map((_, i) => i + 1));
        expect([days[0], studyDayStart(days.at(-1)!, 1)]).toEqual([from, to]);
        weeks.forEach((week) => week.forEach((day, column) => day !== null && expect(new Date(day).getDay()).toBe((column + weekStart) % 7)));
      }
    }
  });

  it('is still the last one before four in the morning of the first', () => {
    expect(studyMonth(at(12, 1, 3, 59), 0, 1).from).toBe(dayOf(11, 1));
    expect(studyMonth(at(12, 1, 4), 0, 1).from).toBe(dayOf(12, 1));
  });

  it.each(['America/New_York', 'Europe/Berlin', 'Pacific/Apia', 'Asia/Kathmandu', 'America/Santiago'])('is whole through the clock changes of %s', (tz) => {
    process.env.TZ = tz;
    for (let offset = -11; offset <= 0; offset++) {
      const { weeks, to } = studyMonth(at(12, 25), offset, 1);
      const days = weeks.flat().filter((day) => day !== null);
      // Each day is the very moment an answer of that day is filed under.
      for (const [i, day] of days.entries()) {
        expect(studyDayStart(day)).toBe(day);
        expect(studyDayStart(day, 1)).toBe(days[i + 1] ?? to);
      }
    }
  });
});

describe('the goal of a past day', () => {
  it('is the last one set by its end, and unknown before any was', () => {
    const history = [{ at: at(12, 10, 22), target: 10 }, { at: at(12, 12, 9), target: 5 }, { at: at(12, 14, 2), target: 20 }].map((entry) => ({ ...entry, day: studyDayOf(entry.at) }));
    expect([9, 10, 11, 12, 13, 14].map((day) => goalOn(history, studyDayOf(at(12, day))))).toEqual([undefined, 10, 10, 5, 20, 20]);
  });

  it('is kept once a day, however often it changes', () => {
    const once = withGoal(withGoal([], at(12, 10, 9), 5), at(12, 10, 21), 20);
    expect(once).toEqual([{ at: at(12, 10, 21), day: studyDayOf(at(12, 10)), target: 20 }]);
    expect(withGoal(once, at(12, 9), 10).map((entry) => entry.target)).toEqual([10, 20]);
  });

  it('is never read from a damaged record', async () => {
    for (const value of [undefined, null, 'x', {}, 7]) expect(goalHistoryFrom(value)).toEqual([]);
    expect(goalHistoryFrom([null, { at: 'x', day: 0, target: 5 }, { at: 1, day: 0, target: -5 }, { at: 1, day: 0, target: 0 }, { at: NaN, day: 0, target: 5 }, { at: 1, target: 5 }, { at: 3, day: 0, target: 10 }, { at: 4, day: 0, target: null }, { at: 2, day: 0, target: 5 }])).toEqual([{ at: 2, day: 0, target: 5 }, { at: 3, day: 0, target: 10 }]);
    await db.meta.put({ key: GOAL_HISTORY_KEY, value: 'broken' });
    await saveDailyGoal(db, 'steady', at(12, 10));
    expect(await readGoalHistory(db)).toEqual([{ at: at(12, 10), day: studyDayOf(at(12, 10)), target: 10 }]);
  });

  it('is not written over where an entry cannot be read', async () => {
    const stored = { key: GOAL_HISTORY_KEY, value: [{ at: at(12, 1), target: 20 }] };
    await db.meta.put(stored);
    await saveDailyGoal(db, 'steady', at(12, 10));
    expect(await db.meta.get(GOAL_HISTORY_KEY)).toEqual(stored);
  });

  it('is noted at the first start', async () => {
    await completeOnboarding(db, 'de', at(12, 1), 'strong');
    expect(await readGoalHistory(db)).toEqual([{ at: at(12, 1), day: studyDayOf(at(12, 1)), target: 20 }]);
  });
});

describe('the days', () => {
  it('keep the goal they were studied with when it changes later', async () => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await saveDailyGoal(db, 'light', at(12, 1, 9));
    await study('de', at(12, 1));
    await saveDailyGoal(db, 'strong', at(12, 3, 9));
    await study('de', at(12, 3), { limit: 7 });
    await saveDailyGoal(db, 'steady', at(12, 5));
    expect(await december()).toEqual({ 1: { words: 5, goal: 5 }, 3: { words: 7 - (await repeats(3)), goal: 20 } });
  });

  it('go beyond the goal by what was really learned', async () => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await saveDailyGoal(db, 'light', at(12, 1, 9));
    await study('de', at(12, 1));
    const more = await study('de', at(12, 1), { more: true });
    expect(await december()).toEqual({ 1: { words: 5 + more, goal: 5 } });
  });

  it.each(['light', 'strong'] as DailyGoal[])('note a goal of %s again from the next new word on, when the notes are missing', async (goal) => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await study('de', at(12, 1), { limit: 2 });
    await db.meta.delete(GOAL_HISTORY_KEY);
    await db.meta.put({ key: DAILY_GOAL_KEY, value: goal });
    expect(await december()).toEqual({ 1: { words: 2, goal: null } });
    await study('de', at(12, 2), { limit: 20 });
    expect(await readGoalHistory(db)).toEqual([{ at: at(12, 2), day: studyDayOf(at(12, 2)), target: goalTarget(goal) }]);
    // The day before stays unknown rather than being measured by it.
    expect((await december())[1]).toEqual({ words: 2, goal: null });
    expect((await december())[2]!.goal).toBe(goalTarget(goal));
  });

  it('count a word once, on the day it was first asked, and nothing else', async () => {
    await db.words.bulkAdd(wordsOf('de', 3));
    await recordPracticeAttempt(db, { wordId: uuid('de-0'), track: 'to_meaning', at: at(12, 1), result: 'correct' });
    expect(await december()).toEqual({});
    await study('de', at(12, 2), { correct: false });
    await study('de', at(12, 2) + 2 * MIN);
    await study('de', at(12, 2) + 20 * MIN);
    expect(await study('de', at(12, 3))).toBeGreaterThan(0);
    // A card started over is not a new word again.
    await db.cards.clear();
    await study('de', at(12, 5));
    expect(await december()).toEqual({ 2: { words: 3, goal: 5 } });
  });

  it('turn at four in the morning and agree with today\'s count', async () => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await saveDailyGoal(db, 'strong', at(11, 1));
    await study('de', at(12, 1, 3, 59), { limit: 2 });
    await study('de', at(12, 1, 4), { limit: 3 });
    await study('de', at(12, 2, 3, 59), { limit: 4 });
    const now = at(12, 2, 3, 59);
    const today = introducedToday(await loadReviewData(db, null, 'de', now), now);
    expect(today).toBeGreaterThan(0);
    expect((await december())[1]!.words).toBe(today);
    expect((await december())[2]).toBeUndefined();
    expect([...(await loadLearnedDays(db, 'de', dayOf(11, 1), dayOf(12, 1))).entries()]).toEqual([[dayOf(11, 30), { words: 2, goal: 20 }]]);
  });

  it('belong to one learning language each', async () => {
    await db.words.bulkAdd((['de', 'en', 'other'] as const).flatMap((language) => wordsOf(language, 20)));
    await study('de', at(12, 1));
    await study('other', at(12, 2), { limit: 2 });
    expect(await Promise.all((['de', 'en', 'other'] as const).map((language) => december(language)))).toEqual([{ 1: { words: 5, goal: 5 } }, {}, { 2: { words: 2, goal: 5 } }]);
  });

  it('come back the same from a backup, and without goals from one that holds no notes of them', async () => {
    await db.words.bulkAdd(wordsOf('de', 60));
    await saveDailyGoal(db, 'light', at(12, 1, 9));
    await study('de', at(12, 1));
    await saveDailyGoal(db, 'steady', at(12, 3));
    const restored = async (text: string) => {
      const parsed = parseBackup(text);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
      const target = await openDatabase({ name: uniqueDbName() });
      await restoreBackup(target, parsed.backup);
      const days = await december('de', target);
      target.close();
      return days;
    };
    expect(await restored(await exportBackupText(db, at(12, 4)))).toEqual({ 1: { words: 5, goal: 5 } });
    const old = JSON.parse(JSON.stringify(await createBackup(db, at(12, 4))));
    old.tables.meta = old.tables.meta.filter((row: { key: string }) => row.key !== GOAL_HISTORY_KEY);
    expect(await restored(JSON.stringify(old))).toEqual({ 1: { words: 5, goal: null } });
  });
});

/** Cards of words already started that a December day also asked, which are no new words. */
async function repeats(day: number): Promise<number> {
  const logs = await db.reviewLogs.where('at').between(dayOf(12, day), dayOf(12, day + 1)).toArray();
  const before = new Set((await db.reviewLogs.where('at').below(dayOf(12, day)).toArray()).map((log) => log.wordId));
  return logs.filter((log) => before.has(log.wordId)).length;
}
