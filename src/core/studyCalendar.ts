import { studyDayStart } from './studyDay';

/** A month of study days. Each is named by the moment it begins, as `studyDayStart` gives it. */
export interface StudyMonth {
  /** The first day, and the first day of the month after. */
  from: number;
  to: number;
  /** Whole weeks, with null where a week reaches into another month. */
  weeks: (number | null)[][];
}

/** The month `offset` months from the one the study day of `now` is in. Weeks begin on `weekStart`, 0 for Sunday. */
export function studyMonth(now: number, offset: number, weekStart: number): StudyMonth {
  const today = new Date(studyDayStart(now));
  const year = today.getFullYear();
  const month = today.getMonth() + offset;
  // Noon is inside the study day of its own date, in every zone and on every clock change.
  const day = (date: number, inMonth = month) => studyDayStart(new Date(year, inMonth, date, 12).getTime());
  const length = new Date(year, month + 1, 0).getDate();
  const lead = (new Date(year, month, 1).getDay() - weekStart + 7) % 7;
  const cells = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, i) => (i >= lead && i < lead + length ? day(i - lead + 1) : null));
  return { from: day(1), to: day(1, month + 1), weeks: Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7)) };
}
