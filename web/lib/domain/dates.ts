/**
 * Pure date arithmetic on `YYYY-MM-DD` strings. No timezone, no locale, no
 * libraries: an ISODate is a calendar day in the user's local reality, and
 * timezone resolution ("what day is it for this user right now") happens once
 * at the edges, never in here.
 *
 * ISODate strings compare correctly with plain `<` / `>` (lexicographic order
 * equals chronological order); callers rely on that instead of a compare helper.
 */

export type ISODate = string; // strict 'YYYY-MM-DD'

/** 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(value: string): value is ISODate {
  if (!ISO_DATE_RE.test(value)) return false;
  const { year, month, day } = parts(value);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function assertISODate(value: string): asserts value is ISODate {
  if (!isISODate(value)) {
    throw new Error(`Invalid ISODate: expected a real 'YYYY-MM-DD' date, got '${value}'`);
  }
}

/** month is 1–12. Assumes an already-validated ISODate. */
export function parts(date: ISODate): { year: number; month: number; day: number } {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

/** month is 1–12. Does NOT clamp; day must be valid for the month. */
export function toISODate(year: number, month: number, day: number): ISODate {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** month is 1–12. Leap-year aware. */
export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month = last day of this month. UTC keeps it TZ-free.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDays(date: ISODate, days: number): ISODate {
  const { year, month, day } = parts(date);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return toISODate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

export function dayOfWeek(date: ISODate): Weekday {
  const { year, month, day } = parts(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() as Weekday;
}
