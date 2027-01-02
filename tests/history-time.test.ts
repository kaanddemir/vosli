import 'fake-indexeddb/auto';
import { DefaultScheduler, Rating } from 'ts-fsrs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { goalOn, withGoal } from '../src/core/goalHistory';
import { applyGrade, createFsrsState, type FsrsState, type Grade } from '../src/core/scheduling/fsrs';
import { canBeStudyDayOf, startOfStudyDay, studyDayOf, studyDaysPassed, studyDayStart } from '../src/core/studyDay';
import { createBackup, parseBackup, restoreBackup } from '../src/data/backup';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { isBackupDue } from '../src/data/repository';
import { introducedToday, loadLearnedDays, loadReviewData, saveReview } from '../src/data/smartReview';
import type { ScheduledLog, Track, Word } from '../src/data/types';
import { deleteWords, updateWord } from '../src/data/words';
import { makeWord, uniqueDbName } from './support/fixtures';
import { replay } from './support/replay';
import { uuid } from './support/ids';

/** Moments and study days: what an answer says must stay true on another device, in another zone and after a clock changes. */

const MIN = 60_000;
const DAY = 86_400_000;
const ZONES = ['Europe/Berlin', 'America/New_York', 'Asia/Tokyo', 'Pacific/Honolulu', 'Pacific/Kiritimati', 'Asia/Kathmandu'];
const original = process.env.TZ;
const inZone = (zone: string) => {
  process.env.TZ = zone;
};
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const word: Word = makeWord(uuid('w'), 'Apfel', 'der', 'elma');

let db: AppDatabase;
beforeEach(async () => {
  inZone('Europe/Berlin');
  db = await openDatabase({ name: uniqueDbName() });
  await db.words.add(word);
});
afterEach(() => {
  db.close();
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

function randomOf(seed: number) {
  let value = seed;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}
const gradeOf = (random: () => number): Grade => (random() < 0.18 ? 'again' : random() < 0.2 ? 'hard' : 'good');

const cardOf = (track: Track = 'to_meaning', from = db, id = uuid('w')) => from.cards.get([id, track]);
const logsOf = async (track: Track = 'to_meaning', from = db) => (await from.reviewLogs.orderBy('at').toArray()).filter((log): log is ScheduledLog => log.mode === 'scheduled' && log.track === track);
const everythingOf = async (track: Track = 'to_meaning', from = db) => (await from.reviewLogs.toArray()).filter((log) => log.track === track);
async function answer(at: number, grade: Grade = 'good', { track = 'to_meaning' as Track, from = db, own = word } = {}) {
  const expected = (await cardOf(track, from, own.id))?.fsrs ?? null;
  const stored = (await from.words.get(own.id))!;
  const saved = await saveReview(from, { word: stored, track, expected, result: grade === 'again' ? 'wrong' : 'correct', correct: grade !== 'again', hinted: grade === 'hard', at, retry: false });
  if (saved.status !== 'saved') throw new Error(saved.status);
  return saved.next;
}

describe('a schedule kept in six values and a day', () => {
  it('is the one the library reaches with everything it keeps itself', async () => {
    const library = await DefaultScheduler({ version: 'FSRS-6', desiredRetention: 0.9, enableShortTerm: true, learningSteps: ['1m', '10m'], relearningSteps: ['10m'], enableFuzz: false, maximumInterval: 36_500 });
    const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good };
    const random = randomOf(11);
    inZone('UTC');
    for (let n = 0; n < 150; n++) {
      // Noon, so that the library's own UTC dates and the study days agree.
      let now = Date.UTC(2026, 0, 1 + n, 12);
      let full = library.newCard({ now: new Date(now) });
      let ours: FsrsState = await createFsrsState(now);
      for (let i = 0; i < 25; i++) {
        const grade = gradeOf(random);
        full = library.review({ card: full, grade: RATINGS[grade], now: new Date(now) }).card;
        ours = await applyGrade(JSON.parse(JSON.stringify(ours)) as FsrsState, grade, now);
        expect(ours).toEqual({ stability: full.stability, difficulty: full.difficulty, state: full.state, learningStep: full.learningStep, dueAt: full.dueAt.getTime(), lastReviewAt: now, lastReviewDay: Math.floor(now / DAY) });
        now = full.state === 2 ? full.dueAt.getTime() + Math.floor(random() * 4) * DAY : full.dueAt.getTime();
      }
    }
  });
});

describe('the card and its history', () => {
  it('always name the same moment and day', async () => {
    const random = randomOf(3);
    let now = local(2026, 3, 1, 22);
    for (let i = 0; i < 40; i++) {
      const next = await answer(now, gradeOf(random));
      const last = (await logsOf()).at(-1)!;
      expect(last).toMatchObject({ at: next.lastReviewAt, day: next.lastReviewDay });
      expect(canBeStudyDayOf(last.day!, last.at)).toBe(true);
      now = next.dueAt + Math.floor(random() * 30) * MIN;
    }
  });

  it.each([['an hour', 60 * MIN], ['three days', 3 * DAY], ['two years', 730 * DAY]])('keep their order when the clock is set back by %s, and still agree', async (_, back) => {
    let now = local(2026, 5, 10, 12);
    for (let i = 0; i < 3; i++) now = (await answer(now)).dueAt;
    const before = (await cardOf())!.fsrs;
    for (const at of [before.lastReviewAt! - back, before.lastReviewAt! - back + MIN, before.lastReviewAt! - back + 2 * MIN]) await answer(at, 'again');
    const logs = await logsOf();
    expect(logs.map((log) => log.at)).toEqual([...new Set(logs.map((log) => log.at))].sort((a, b) => a - b));
    expect(logs.at(-1)!.at).toBe(before.lastReviewAt! + 3);
    expect(await replay(logs)).toEqual((await cardOf())!.fsrs);
  });

  it('are in no backup after the clock was set back, and the reminder says so', async () => {
    const now = local(2026, 5, 10, 12);
    await db.words.update(uuid('w'), { updatedAt: 1, createdAt: 1 });
    await answer(now + 400 * DAY);
    await db.meta.put({ key: 'lastBackupAt', value: now - 1 });
    expect(await isBackupDue(db, now + 8 * DAY)).toBe(false);
    await answer(now);
    expect(await isBackupDue(db, now + 8 * DAY)).toBe(true);
  });

  it('a clock set ahead moves nothing already answered', async () => {
    const first = await answer(local(2026, 5, 10, 12));
    const [log] = await logsOf();
    const next = await answer(local(2027, 5, 10, 12));
    expect(next.lastReviewDay! - first.lastReviewDay!).toBe(365);
    expect((await logsOf())[0]).toEqual(log);
  });

  it('give the same schedule anywhere, for a learner who keeps changing zones', async () => {
    const random = randomOf(29);
    for (let n = 0; n < 40; n++) {
      const own = makeWord(`t${n}`, `Wort${n}`, null, `anlam${n}`);
      await db.words.add(own);
      let now = Date.UTC(2026, 0, 1 + n, Math.floor(random() * 24));
      for (let i = 0; i < 12; i++) {
        if (random() < 0.4) inZone(ZONES[Math.floor(random() * ZONES.length)]!);
        const next = await answer(now, gradeOf(random), { own });
        now = next.dueAt + (next.state === 2 ? Math.floor((random() - 0.4) * DAY) : Math.floor(random() * 20) * MIN);
        now = Math.max(now, next.lastReviewAt! + MIN);
      }
      const logs = (await logsOf()).filter((log) => log.wordId === own.id);
      const card = (await cardOf('to_meaning', db, own.id))!.fsrs;
      for (const zone of ZONES) {
        inZone(zone);
        expect(await replay(logs), `${own.id} in ${zone}`).toEqual(card);
      }
    }
  });
});

describe('days between answers', () => {
  const on = (zone: string, at: number) => {
    inZone(zone);
    return { at, day: studyDayOf(at) };
  };

  it('count whole days that passed, though a flight west repeats the date', () => {
    const tokyo = on('Asia/Tokyo', Date.UTC(2026, 4, 9, 23));
    expect(studyDaysPassed(tokyo, on('Pacific/Honolulu', tokyo.at + DAY + 60 * MIN))).toBe(1);
    expect(studyDaysPassed(tokyo, on('Pacific/Honolulu', tokyo.at + 2 * 60 * MIN))).toBe(0);
  });

  it.each(['Europe/Berlin', 'America/New_York', 'America/Santiago', 'Australia/Lord_Howe'])('agree with the calendar at home, all year and through the clock changes of %s', (zone) => {
    inZone(zone);
    const noon = (day: number) => local(2026, 1, 1 + day, 12);
    for (let day = 0; day < 365; day++) {
      const start = studyDayStart(noon(day));
      const end = studyDayStart(noon(day), 1) - 1;
      const of = (at: number) => ({ at, day: studyDayOf(at) });
      expect(studyDaysPassed(of(end), of(end + 1))).toBe(1);
      // Also on the one day of 25 hours.
      expect(studyDaysPassed(of(start), of(end))).toBe(0);
      expect(startOfStudyDay(studyDayOf(end))).toBe(start);
    }
  });

  it('turn over month and year ends at four in the morning', () => {
    for (const [y, m] of [[2026, 1], [2028, 3], [2026, 11], [2027, 1]] as const) {
      const [before, after] = [studyDayOf(local(y, m, 1, 3, 59)), studyDayOf(local(y, m, 1, 4))];
      expect(after - before).toBe(1);
      expect(after * DAY).toBe(Date.UTC(y, m - 1, 1));
      expect(studyDayOf(local(y, m, 1, 0))).toBe(before);
    }
  });
});

describe('days already studied', () => {
  /** The dates of a year that have new words, with their words and goal, as the calendar shows them here. */
  const dates = async (zone: string, year = 2026) => {
    inZone(zone);
    const days = await loadLearnedDays(db, 'de', studyDayStart(local(year, 1, 1, 12)), studyDayStart(local(year + 1, 1, 1, 12)));
    return [...days].map(([day, learned]) => [new Date(day).getMonth() + 1, new Date(day).getDate(), learned]).sort();
  };

  it('stay on their date, with their goal, in every other zone', async () => {
    const answered = [local(2026, 1, 1, 4), local(2026, 3, 29, 3, 30), local(2026, 10, 25, 23, 59), local(2026, 12, 31, 23), local(2027, 1, 1, 3, 59)];
    for (const [i, at] of answered.entries()) {
      const own = makeWord(`d${i}`, `Wort${i}`, null, 'x');
      await db.words.add(own);
      await db.meta.put({ key: 'dailyGoal', value: i % 2 ? 'strong' : 'steady' });
      await answer(at, 'good', { own });
    }
    const home = await dates('Europe/Berlin');
    expect(home).toEqual([[1, 1, { words: 1, goal: 10 }], [10, 25, { words: 1, goal: 10 }], [12, 31, { words: 2, goal: 10 }], [3, 28, { words: 1, goal: 20 }]].sort());
    for (const zone of ZONES) expect(await dates(zone), zone).toEqual(home);
  });

  it('survive a backup restored in another zone', async () => {
    await answer(local(2026, 6, 1, 4, 30));
    const parsed = parseBackup(JSON.stringify(await createBackup(db, Date.now())));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const home = await dates('Europe/Berlin');
    inZone('Pacific/Honolulu');
    await restoreBackup(db, parsed.backup);
    expect(await dates('Pacific/Honolulu')).toEqual(home);
    expect(await replay(await logsOf())).toEqual((await cardOf())!.fsrs);
  });

  it('leave the goal of today to today, after a flight', async () => {
    const at = local(2026, 6, 2, 0, 30);
    await answer(at);
    expect(introducedToday(await loadReviewData(db, null, 'de', at + MIN), at + MIN)).toBe(1);
    // The same moment is the morning of the next study day there.
    inZone('Asia/Tokyo');
    expect(introducedToday(await loadReviewData(db, null, 'de', at + MIN), at + MIN)).toBe(0);
  });

  it('count for today after a flight west, where their date is still to come', async () => {
    inZone('Pacific/Kiritimati');
    const at = local(2026, 6, 2, 4, 30);
    await answer(at);
    // The same moment is two study days earlier there, before four in the morning.
    inZone('Pacific/Pago_Pago');
    const now = at + MIN;
    expect(studyDayOf(now)).toBe((await logsOf())[0]!.day - 2);
    expect(introducedToday(await loadReviewData(db, null, 'de', now), now)).toBe(1);
  });

  it('a goal set after flying west belongs to its own date, not to the later one', () => {
    inZone('Asia/Tokyo');
    const tokyo = withGoal([], Date.UTC(2026, 5, 2, 0), 5);
    inZone('Pacific/Honolulu');
    const both = withGoal(tokyo, Date.UTC(2026, 5, 2, 8), 20);
    const day = studyDayOf(Date.UTC(2026, 5, 2, 8));
    expect([day - 1, day, day + 1, day + 2].map((each) => goalOn(both, each))).toEqual([undefined, 20, 5, 5]);
  });
});

describe('the history is enough to bring devices together', () => {
  /** Two devices with the same card, each answering offline. */
  async function twoDevices() {
    let now = local(2026, 5, 1, 12);
    for (let i = 0; i < 3; i++) now = (await answer(now)).dueAt;
    const other = await openDatabase({ name: uniqueDbName() });
    const parsed = parseBackup(JSON.stringify(await createBackup(db, now)));
    if (!parsed.ok) throw new Error('refused');
    await restoreBackup(other, parsed.backup);
    for (let i = 0; i < 2; i++) await answer(now + i * 12 * DAY, i ? 'good' : 'again');
    inZone('Asia/Tokyo');
    for (let i = 0; i < 3; i++) await answer(now + DAY + i * 9 * DAY, 'good', { from: other });
    const logs = [await logsOf(), await logsOf('to_meaning', other)];
    const cards = [(await cardOf())!.fsrs, (await cardOf('to_meaning', other))!.fsrs];
    other.close();
    return { logs, cards };
  }

  it('whatever order answers arrive in, however often, and in whichever zone', async () => {
    const { logs, cards } = await twoDevices();
    const merged = await replay([...logs[0]!, ...logs[1]!]);
    expect(new Set([...logs[0]!, ...logs[1]!].map((log) => log.id)).size).toBe(8);
    // Neither card alone knows what the other device answered.
    for (const card of cards) expect(merged).not.toEqual(card);
    const random = randomOf(5);
    for (const zone of ZONES) {
      inZone(zone);
      const delivered = [...logs[1]!, ...logs[0]!, ...logs[1]!].map((log) => ({ log, order: random() })).sort((a, b) => a.order - b.order).map(({ log }) => log);
      expect(await replay(delivered)).toEqual(merged);
    }
  });

  it('answers of the same millisecond have one order', async () => {
    const { logs } = await twoDevices();
    const [a, b] = [logs[0]!.at(-1)!, logs[1]!.at(-1)!];
    const same = [...logs[0]!.slice(0, -1), { ...a, grade: 'again' as const }, { ...b, at: a.at }];
    expect(await replay([...same].reverse())).toEqual(await replay(same));
  });

  it('a card that started over after an edit says so, and goes on from there', async () => {
    let now = local(2026, 5, 1, 12);
    for (let i = 0; i < 4; i++) now = (await answer(now)).dueAt;
    await updateWord(db, uuid('w'), { ...word, meanings: ['armut'] }, now);
    expect(await cardOf()).toBeUndefined();
    // Not asked again yet: every old answer is from before.
    expect(await replay(await everythingOf())).toBeNull();
    for (let i = 0; i < 3; i++) now = (await answer(now, 'good', { own: { ...word } })).dueAt;
    const logs = await everythingOf();
    expect(logs.map((log) => log.mode).sort()).toEqual(['reset', ...Array.from({ length: 7 }, () => 'scheduled')]);
    expect(await replay(logs)).toEqual((await cardOf())!.fsrs);
    expect(await replay(await logsOf())).not.toEqual((await cardOf())!.fsrs);
  });

  it('two first answers to one new card are no start over, and an edit on one device sets aside the answers of both', async () => {
    const other = await openDatabase({ name: uniqueDbName() });
    await other.words.add(word);
    const now = local(2026, 5, 1, 12);
    await answer((await answer(now)).dueAt);
    await answer(now + 5 * MIN, 'good', { from: other });
    const both = async () => [...(await everythingOf()), ...(await everythingOf('to_meaning', other))];
    expect((await logsOf()).concat(await logsOf('to_meaning', other)).filter((log) => log.wasNew)).toHaveLength(2);
    // All three answers count: replayed without the first, the card would be another.
    const all = await both();
    expect(await replay(all)).not.toEqual(await replay(all.filter((log) => log.at !== now)));
    await updateWord(other, uuid('w'), { ...word, meanings: ['armut'] }, now + DAY);
    expect(await replay(await both())).toBeNull();
    other.close();
  });

  it('a deleted word leaves nothing behind', async () => {
    await answer(local(2026, 5, 1, 12));
    await deleteWords(db, [uuid('w')], local(2026, 5, 2, 12));
    expect([await db.reviewLogs.count(), await db.cards.count()]).toEqual([0, 0]);
  });
});
