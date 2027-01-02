import { afterEach, describe, expect, it } from 'vitest';
import { applyGrade, createFsrsState, isDue, phaseOf, type FsrsState } from '../src/core/scheduling/fsrs';
import { studyDayOf, studyDaysPassed, studyDayStart } from '../src/core/studyDay';

/** Node reads the zone afresh, so one process can stand anywhere in the world. */
const ZONES = ['Europe/Berlin', 'Europe/Istanbul', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC'];
const original = process.env.TZ;
afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

/** Study days from one moment to another, both on this device. */
const studyDaysBetween = (from: number, to: number) => studyDaysPassed({ at: from, day: studyDayOf(from) }, { at: to, day: studyDayOf(to) });

/** A review card last answered at a moment. */
async function reviewCard(answeredAt: number): Promise<FsrsState> {
  const TEN = 600_000;
  let state = await applyGrade(await createFsrsState(answeredAt - TEN), 'good', answeredAt - TEN);
  state = await applyGrade(state, 'good', answeredAt);
  expect(phaseOf(state)).toBe('review');
  return state;
}

for (const zone of ZONES) {
  describe(`the study day in ${zone}`, () => {
    it('turns at four in the morning, not at midnight', () => {
      process.env.TZ = zone;
      expect(studyDayStart(local(2026, 5, 10, 3, 59))).toBe(local(2026, 5, 9, 4));
      expect(studyDayStart(local(2026, 5, 10, 4))).toBe(local(2026, 5, 10, 4));
      expect(studyDaysBetween(local(2026, 5, 9, 23, 50), local(2026, 5, 10, 0, 10))).toBe(0);
      expect(studyDaysBetween(local(2026, 5, 10, 1, 30), local(2026, 5, 10, 8))).toBe(1);
      expect(studyDaysBetween(local(2026, 5, 10, 8), local(2026, 5, 1, 8))).toBe(0);
    });

    it('counts every day of a year once, through both clock changes, month ends and the new year', () => {
      process.env.TZ = zone;
      for (let day = 0; day < 366; day++) {
        const noon = local(2026, 1, 1 + day, 12);
        expect(studyDaysBetween(local(2026, 1, 1, 12), noon)).toBe(day);
        expect(studyDayStart(noon, 1)).toBe(studyDayStart(local(2026, 1, 2 + day, 12)));
      }
    });

    it('a review is due from the start of its day, whatever the hour it was last answered, and never on the same day', async () => {
      process.env.TZ = zone;
      const state = await reviewCard(local(2026, 5, 10, 21));
      const due = studyDayStart(state.dueAt);
      expect(isDue(state, due - 1)).toBe(false);
      expect(isDue(state, due)).toBe(true);
      expect(isDue(state, local(2026, 5, 10, 21, 1))).toBe(false);
    });

    it('a late answer reviewed the next morning teaches the model as much as one a full day later', async () => {
      process.env.TZ = zone;
      const state = await reviewCard(local(2026, 5, 10, 1, 30));
      const morning = await applyGrade(state, 'good', local(2026, 5, 10, 8));
      const fullDay = await applyGrade(state, 'good', local(2026, 5, 11, 1, 30));
      expect(morning.stability).toBeGreaterThan(state.stability);
      expect(morning.stability).toBe(fullDay.stability);
    });
  });
}

it('travel between zones never leaves a card behind or moves its time backwards', async () => {
  process.env.TZ = 'Asia/Tokyo';
  const state = await reviewCard(Date.UTC(2026, 4, 10, 12));
  process.env.TZ = 'America/Los_Angeles';
  expect(isDue(state, state.dueAt)).toBe(true);
  const next = await applyGrade(state, 'good', state.dueAt);
  expect(next.dueAt).toBeGreaterThan(state.dueAt);
});
