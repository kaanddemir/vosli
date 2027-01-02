/**
 * The day a learner studies in, by the device's own clock. It turns at four in the morning, so a session that runs
 * past midnight still belongs to the evening it began in, and one before breakfast belongs to the new day.
 */
const TURNS_AT_HOUR = 4;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The local date a moment's study day carries, at midnight. */
function dateOf(ms: number): Date {
  const at = new Date(ms);
  const before = at.getHours() < TURNS_AT_HOUR ? 1 : 0;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() - before);
}

/**
 * The number of the study day holding `ms`: the days from 1 January 1970 to its date on this device. A moment is the
 * same everywhere, but its study day is not, so an answer keeps the day it was given on, wherever it is looked at later.
 */
export function studyDayOf(ms: number): number {
  const date = dateOf(ms);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

/** When a study day begins on this device. Built from calendar fields, so a 23 or 25 hour day is right too. */
export function startOfStudyDay(day: number): number {
  const date = new Date(day * DAY_MS);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), TURNS_AT_HOUR).getTime();
}

/** When the study day holding `ms` began, or one `days` later. */
export const studyDayStart = (ms: number, days = 0): number => startOfStudyDay(studyDayOf(ms) + days);

/**
 * Study days from one answer to the next: 0 within one day, 1 for the next, however few hours lie between. Each answer
 * brings its own day, so every device counts the same. A flight west can repeat a date, so whole days that really
 * passed always count, less the hour by which a day at home can be longer than 24. Never negative.
 */
export const studyDaysPassed = (last: { at: number; day: number }, next: { at: number; day: number }): number => Math.max(0, next.day - last.day, Math.floor((next.at - last.at - HOUR_MS) / DAY_MS));

/** Whether a moment can have fallen on a study day anywhere on earth. */
export const canBeStudyDayOf = (day: number, ms: number): boolean => Number.isInteger(day) && Math.abs(day - Math.floor(ms / DAY_MS)) <= 1;
