import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { goalOn } from '../src/core/goalHistory';
import type { Grade } from '../src/core/scheduling/fsrs';
import { replay } from '../src/core/scheduling/replay';
import { startOfStudyDay, studyDayOf } from '../src/core/studyDay';
import { createBackup, exportBackupText, parseBackup, restoreBackup } from '../src/data/backup';
import { findFutureRecords, movedBack, repairFutureRecords } from '../src/data/clockRepair';
import { openDatabase, type AppDatabase } from '../src/data/db';
import { completeOnboarding, readGoalHistory } from '../src/data/learningMeta';
import { countLibrary, isBackupDue, recordPracticeAttempt } from '../src/data/repository';
import { introducedToday, loadLearnedDays, loadReviewData, saveReview, unfamiliarWords } from '../src/data/smartReview';
import type { Track } from '../src/data/types';
import { setFavorite, updateWord } from '../src/data/words';
import { makeWord, uniqueDbName } from './support/fixtures';
import { uuid } from './support/ids';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 10, 12);
let db: AppDatabase;
beforeEach(async () => {
  db = await openDatabase({ name: uniqueDbName() });
  await completeOnboarding(db, 'de', NOW - 30 * DAY);
  await db.words.bulkAdd(['Apfel', 'Birne', 'Haus'].map((term) => ({ ...makeWord(uuid(term), term, null, `m-${term}`), createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY })));
});
afterEach(() => db.close());

const cardOf = async (term: string, track: Track = 'to_meaning') => (await db.cards.get([uuid(term), track]))?.fsrs ?? null;
async function answer(term: string, at: number, grade: Grade = 'good', track: Track = 'to_meaning') {
  const word = (await db.words.get(uuid(term)))!;
  const saved = await saveReview(db, { word, track, expected: await cardOf(term, track), result: grade === 'again' ? 'wrong' : 'correct', correct: grade !== 'again', hinted: grade === 'hard', at, retry: false });
  if (saved.status !== 'saved') throw new Error(saved.status);
  return saved.next;
}
const edit = (term: string, meanings: string[], at: number) => updateWord(db, uuid(term), { term, article: null, plural: null, meanings }, at);
const logs = () => db.reviewLogs.orderBy('at').toArray();
const everything = async () => (await createBackup(db, NOW)).tables;
/** Every card is what its history says. */
async function cardsFollowHistory() {
  const all = await db.reviewLogs.toArray();
  for (const card of await db.cards.toArray()) expect(card.fsrs, card.track).toEqual(await replay(all.filter((log) => log.wordId === card.wordId && log.track === card.track)));
}

describe('a card starting over', () => {
  it('is noted once per started skill, with the edit, and keeps every answer', async () => {
    await answer('Apfel', NOW - 2 * DAY);
    await answer('Apfel', NOW - DAY, 'good', 'to_word');
    const before = await logs();
    await edit('Apfel', ['armut'], NOW);
    const after = await logs();
    expect(after.slice(0, 2)).toEqual(before);
    expect(after.slice(2).map(({ id: _, ...log }) => log).sort((a, b) => (a.track < b.track ? -1 : 1))).toEqual([
      { mode: 'reset', wordId: uuid('Apfel'), track: 'to_meaning', at: NOW },
      { mode: 'reset', wordId: uuid('Apfel'), track: 'to_word', at: NOW },
    ]);
    // Nothing left to set aside, and an edit that resets nothing.
    await edit('Apfel', ['muz'], NOW + 1);
    await answer('Birne', NOW);
    await edit('Birne', ['m-Birne', 'more'], NOW + 2);
    expect(await db.reviewLogs.count()).toBe(5);
  });

  it('is no answer to anything that counts', async () => {
    await answer('Apfel', NOW - 3 * DAY, 'again');
    await recordPracticeAttempt(db, { wordId: uuid('Apfel'), track: 'to_word', at: NOW - 2 * DAY, result: 'correct' });
    const measure = async () => ({
      days: await loadLearnedDays(db, 'de', NOW - 10 * DAY, NOW + 10 * DAY),
      today: introducedToday(await loadReviewData(db, null, 'de', NOW + 1), NOW + 1),
      logs: (await countLibrary(db)).reviewLogs,
    });
    const before = await measure();
    await edit('Apfel', ['armut'], NOW);
    expect((await db.reviewLogs.toArray()).some((log) => log.mode === 'reset')).toBe(true);
    expect(await measure()).toEqual(before);
    const parsed = parseBackup(await exportBackupText(db, NOW));
    expect(parsed.ok && parsed.contents.reviewLogs).toBe(before.logs);
    // Nor does the word count as new again when it is asked again.
    await answer('Apfel', NOW + MIN);
    expect(introducedToday(await loadReviewData(db, null, 'de', NOW + 2 * MIN), NOW + 2 * MIN)).toBe(before.today);
  });

  it('comes after the last answer and before the next, whatever the clock says', async () => {
    const last = await answer('Apfel', NOW);
    // The clock is set back an hour, the word edited, and then asked again at once.
    await edit('Apfel', ['armut'], NOW - 60 * MIN);
    const first = await answer('Apfel', NOW - 59 * MIN);
    expect((await logs()).map((log) => [log.mode, log.at - NOW])).toEqual([['scheduled', 0], ['reset', 1], ['scheduled', 2]]);
    expect(first.lastReviewAt).toBe(last.lastReviewAt! + 2);
    await cardsFollowHistory();
    // Again within one millisecond.
    await edit('Apfel', ['kiraz'], NOW + 2);
    await answer('Apfel', NOW + 2);
    expect(new Set((await logs()).map((log) => log.at)).size).toBe(5);
    await cardsFollowHistory();
  });

  it('is written with the edit or not at all', async () => {
    await answer('Apfel', NOW - DAY);
    const before = await everything();
    const failing = () => { throw new Error('disk full'); };
    db.reviewLogs.hook('creating', failing);
    await expect(edit('Apfel', ['armut'], NOW)).rejects.toBeTruthy();
    db.reviewLogs.hook('creating').unsubscribe(failing);
    expect(await everything()).toEqual(before);
  });

  it('survives a backup', async () => {
    await answer('Apfel', NOW - DAY);
    await edit('Apfel', ['armut'], NOW);
    const parsed = parseBackup(await exportBackupText(db, NOW));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const before = await db.reviewLogs.toArray();
    await restoreBackup(db, parsed.backup, NOW);
    expect(await db.reviewLogs.toArray()).toEqual(before);
  });
});

describe('a favorite', () => {
  it('leaves the word’s own date, its cards and what is known of it alone, and still wants a backup', async () => {
    await recordPracticeAttempt(db, { wordId: uuid('Apfel'), track: 'to_word', at: NOW, result: 'correct' });
    await answer('Birne', NOW);
    await exportBackupText(db, NOW);
    const [word, cards] = [(await db.words.get(uuid('Apfel')))!, await db.cards.toArray()];
    const asked = [{ wordId: uuid('Apfel'), track: 'to_word', kind: 'new', since: 0, newWord: true }] as const;
    for (const on of [true, false]) {
      await setFavorite(db, uuid('Apfel'), on, NOW + 1);
      expect(await db.words.get(uuid('Apfel'))).toEqual({ ...word, favoritedAt: on ? NOW + 1 : null });
      expect(await unfamiliarWords(db, asked, await db.words.toArray())).toEqual(new Set());
    }
    expect(await db.cards.toArray()).toEqual(cards);
    expect(await isBackupDue(db, NOW + 6 * DAY)).toBe(false);
    expect(await isBackupDue(db, NOW + 8 * DAY)).toBe(true);
    // An edit does make old answers say nothing of the word.
    await edit('Apfel', ['armut'], NOW + 2);
    expect(await unfamiliarWords(db, asked, await db.words.toArray())).toEqual(new Set([uuid('Apfel')]));
  });
});

describe('dates still to come', () => {
  const YEAR = 365 * DAY;

  it('are only noticed from more than a day ahead', async () => {
    await answer('Apfel', NOW + DAY);
    expect(await findFutureRecords(db, NOW)).toBeNull();
    const before = await everything();
    expect(await repairFutureRecords(db, NOW)).toBe(false);
    expect(await everything()).toEqual(before);
    await answer('Birne', NOW + DAY + 1);
    expect(await findFutureRecords(db, NOW)).toEqual({ answers: 2, words: 0 });
    // A clock set back is no such case: everything is in the past.
    expect(await findFutureRecords(db, NOW + YEAR)).toBeNull();
  });

  it('move back together, in order, the last to now, and none before what was saved with the right clock', () => {
    expect([...movedBack([NOW + YEAR, NOW + YEAR - 5 * DAY, NOW + YEAR - DAY], NOW - 10 * DAY, NOW).values()]).toEqual([NOW - 5 * DAY, NOW - DAY, NOW]);
    expect([...movedBack([NOW + YEAR, NOW + YEAR - 5 * DAY, NOW + YEAR - DAY], NOW - 3 * DAY, NOW).values()]).toEqual([NOW - 3 * DAY + 1, NOW - DAY, NOW]);
    expect([...movedBack([NOW + 1, NOW + 2, NOW + YEAR], NOW, NOW).values()]).toEqual([NOW + 1, NOW + 2, NOW + 3]);
    expect(movedBack([], NOW, NOW).size).toBe(0);
  });

  it('are repaired with their intervals, days, resets and cards, and nothing else changes', async () => {
    await answer('Haus', NOW - 20 * DAY);
    await answer('Apfel', NOW - 20 * DAY);
    const untouched = [await cardOf('Haus'), (await logs()).filter((log) => log.wordId === uuid('Haus'))];
    // Nine days of study with a clock a year ahead.
    const ahead = NOW + YEAR;
    await answer('Apfel', ahead - 9 * DAY);
    await answer('Birne', ahead - 9 * DAY + MIN, 'again');
    await answer('Birne', ahead - 9 * DAY + 2 * MIN);
    await edit('Birne', ['armut'], ahead - 6 * DAY);
    await answer('Birne', ahead - 5 * DAY);
    await recordPracticeAttempt(db, { wordId: uuid('Apfel'), track: 'to_word', at: ahead, result: 'correct' });
    const [before, locked] = [await logs(), await cardOf('Apfel')];
    expect(locked!.dueAt).toBeGreaterThan(NOW + YEAR);
    expect(await findFutureRecords(db, NOW)).toEqual({ answers: 5, words: 1 });

    expect(await repairFutureRecords(db, NOW)).toBe(true);
    const after = await logs();
    expect(after.map((log) => log.id)).toEqual(before.map((log) => log.id));
    expect(after.map((log) => log.at - NOW)).toEqual([-20 * DAY, -20 * DAY, -9 * DAY, -9 * DAY + MIN, -9 * DAY + 2 * MIN, -6 * DAY, -5 * DAY, 0]);
    for (const [i, log] of after.entries()) {
      const { at: _at, day: _day, ...rest } = log as typeof log & { day?: number };
      expect(before[i]).toMatchObject(rest);
      if (log.mode === 'scheduled') expect(log.day).toBe(studyDayOf(log.at));
    }
    await cardsFollowHistory();
    expect((await cardOf('Apfel'))!.dueAt).toBeLessThan(NOW + YEAR / 2);
    expect([await cardOf('Haus'), after.filter((log) => log.wordId === uuid('Haus'))]).toEqual(untouched);
    expect((await db.words.get(uuid('Birne')))!.updatedAt).toBe(NOW - 6 * DAY);
    // The calendar shows the day it was learned.
    const days = await loadLearnedDays(db, 'de', NOW - 40 * DAY, NOW + 2 * YEAR);
    expect([...days].map(([start, { words }]) => [start, words])).toEqual([[startOfStudyDay(studyDayOf(NOW - 20 * DAY)), 2], [startOfStudyDay(studyDayOf(NOW - 9 * DAY)), 1]]);
    expect(await findFutureRecords(db, NOW)).toBeNull();
    expect(parseBackup(await exportBackupText(db, NOW)).ok).toBe(true);
  });

  it('keep each target with its day, and a backup made then does not hide the repair', async () => {
    await answer('Apfel', NOW + YEAR);
    await db.meta.put({ key: 'dailyGoal', value: 'strong' });
    await answer('Birne', NOW + YEAR + DAY);
    await db.meta.put({ key: 'lastBackupAt', value: NOW + YEAR + 2 * DAY });
    await repairFutureRecords(db, NOW);
    const goals = await readGoalHistory(db);
    expect(goals.every((goal) => goal.at <= NOW && goal.day === studyDayOf(goal.at))).toBe(true);
    expect(goalOn(goals, studyDayOf(NOW))).toBe(20);
    expect((await db.meta.get('lastBackupAt'))!.value).toBe(NOW);
    expect((await db.meta.get('unsavedSince'))!.value).toBe(NOW);
  });

  it('stay as they were when the repair stops halfway, and a second run finds nothing to do', async () => {
    await answer('Apfel', NOW - DAY);
    await answer('Apfel', NOW + YEAR);
    const before = await everything();
    const failing = () => { throw new Error('closed'); };
    db.cards.hook('updating', failing);
    await expect(repairFutureRecords(db, NOW)).rejects.toBeTruthy();
    db.cards.hook('updating').unsubscribe(failing);
    expect(await everything()).toEqual(before);
    expect(await repairFutureRecords(db, NOW)).toBe(true);
    const after = await everything();
    expect(await repairFutureRecords(db, NOW)).toBe(false);
    expect(await everything()).toEqual(after);
  });

  it('move on a card its history does not explain without taking what it knows', async () => {
    await answer('Apfel', NOW + YEAR);
    const fsrs = { stability: 40, difficulty: 6, state: 2, learningStep: 0, dueAt: NOW + YEAR + 40 * DAY, lastReviewAt: NOW + YEAR, lastReviewDay: studyDayOf(NOW + YEAR) };
    await db.cards.update([uuid('Apfel'), 'to_meaning'], { fsrs });
    await repairFutureRecords(db, NOW);
    expect(await cardOf('Apfel')).toEqual({ ...fsrs, dueAt: NOW + 40 * DAY, lastReviewAt: NOW, lastReviewDay: studyDayOf(NOW) });
  });

  it('are the same moments after a flight, so travel asks nothing', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    await answer('Apfel', NOW);
    process.env.TZ = 'Pacific/Pago_Pago';
    expect(await findFutureRecords(db, NOW)).toBeNull();
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  });

  it('take long histories in one go', async () => {
    let at = NOW + YEAR;
    for (let i = 0; i < 60; i++) at = Math.max(at + 1, (await answer('Apfel', at, i % 7 ? 'good' : 'again')).dueAt);
    await repairFutureRecords(db, NOW);
    await cardsFollowHistory();
    expect(await db.reviewLogs.count()).toBe(60);
    expect(await findFutureRecords(db, NOW)).toBeNull();
  });
});
