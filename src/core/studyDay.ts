/**
 * The day a learner studies in, by the device's own clock. It turns at four in the morning, so a session that runs
 * past midnight still belongs to the evening it began in, and one before breakfast belongs to the new day.
 */
const TURNS_AT_HOUR = 4;
const DAY_MS = 86_400_000;

/** The local date a moment's study day carries, at midnight. */
function dateOf(ms: number): Date {
  const at = new Date(ms);
  const before = at.getHours() < TURNS_AT_HOUR ? 1 : 0;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() - before);
}

/** When the study day holding `ms` began, or one `days` later. Built from calendar fields, so a 23 or 25 hour day is right too. */
export function studyDayStart(ms: number, days = 0): number {
  const date = dateOf(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, TURNS_AT_HOUR).getTime();
}

/** Study days from one moment to another: 0 within one day, 1 for the next, however few hours lie between. Never negative. */
export function studyDaysBetween(from: number, to: number): number {
  const count = (ms: number) => {
    const date = dateOf(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
  };
  return Math.max(0, count(to) - count(from));
}
