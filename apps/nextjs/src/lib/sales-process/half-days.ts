/**
 * The working half-days the sales process counts in: mornings and afternoons, Monday to Friday, without
 * the holidays. Pacific time. No network; tests in half-days.test.ts.
 */

import { addDays, ptDay, ptInstant } from "../kilo-leads-core";

export type Half = "morning" | "afternoon";
export interface HalfDay {
  day: string; // YYYY-MM-DD
  half: Half;
}

/** From this day the founders' process counts. What was done before it is where they started from. */
export const AGREED = "2026-12-28";

const NOON = 12;
/** When calling starts in the morning */
const CALLING_FROM = 9;
/** What comes in at or after this hour is for the next half-day: there has to be about an hour left to get to it */
const TOO_LATE: Record<Half, number> = { morning: 11, afternoon: 16 };
/** From this hour the next thing to call for is tomorrow */
const EVENING = 18;

const FIXED = ["01-01", "07-04", "12-24", "12-25"]; // New Year's Day, Independence Day, Christmas Eve and Day
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** The n-th weekday of a month; the last one when n is -1 */
function nth(year: string, month: string, wanted: number, n: number): string {
  const days = Array.from({ length: 31 }, (_, i) => addDays(`${year}-${month}-01`, i)).filter((d) => d.startsWith(`${year}-${month}`) && weekday(d) === wanted);
  return days.at(n > 0 ? n - 1 : n)!;
}
const holidays = new Map<string, Set<string>>(); // by year, worked out once: one answer asks thousands of times
export function isHoliday(day: string): boolean {
  const year = day.slice(0, 4);
  let days = holidays.get(year);
  if (!days) {
    const thanksgiving = nth(year, "11", 4, 4);
    // Memorial Day, Labor Day, Thanksgiving and the Friday after it
    days = new Set([...FIXED.map((d) => `${year}-${d}`), nth(year, "05", 1, -1), nth(year, "09", 1, 1), thanksgiving, addDays(thanksgiving, 1)]);
    holidays.set(year, days);
  }
  return days.has(day);
}
const isWeekend = (day: string) => [0, 6].includes(weekday(day));
export const isWorkday = (day: string) => !isWeekend(day) && !isHoliday(day);
/** A holiday that takes a working day away */
export const isDayOff = (day: string) => isHoliday(day) && !isWeekend(day);
/** The last working day before this one */
export function workdayBefore(day: string): string {
  let d = addDays(day, -1);
  while (!isWorkday(d)) d = addDays(d, -1);
  return d;
}

export const isBefore = (a: HalfDay, b: HalfDay) => a.day < b.day || (a.day === b.day && a.half === "morning" && b.half === "afternoon");
export const isSame = (a: HalfDay, b: HalfDay) => a.day === b.day && a.half === b.half;

/** The half-day a moment is in, working day or not */
export const halfOf = (at: string | number): HalfDay => ({ day: ptDay(at), half: new Date(at).getTime() < ptInstant(ptDay(at), NOON) ? "morning" : "afternoon" });
/** A call counts for the morning until noon, and for the afternoon until midnight */
export const startOf = (h: HalfDay) => ptInstant(h.day, h.half === "morning" ? 0 : NOON);
export const endOf = (h: HalfDay) => (h.half === "morning" ? ptInstant(h.day, NOON) : ptInstant(addDays(h.day, 1)));

/** The working half-day after this one */
export function after(h: HalfDay): HalfDay {
  if (h.half === "morning" && isWorkday(h.day)) return { day: h.day, half: "afternoon" };
  let day = addDays(h.day, 1);
  while (!isWorkday(day)) day = addDays(day, 1);
  return { day, half: "morning" };
}

/** The first working half-day this moment is early enough for: before the hour given for its half */
function firstBefore(at: number, hours: Record<Half, number>): HalfDay {
  const day = ptDay(at);
  if (isWorkday(day)) for (const half of ["morning", "afternoon"] as const) if (at < ptInstant(day, hours[half])) return { day, half };
  return after({ day, half: "afternoon" });
}

/** The half-day that something new belongs to: the one it comes in, or the next when that is nearly over */
export const dueFor = (at: number) => firstBefore(at, TOO_LATE);
/** The first working morning whose calls start after this moment: for calling somebody about a visit that is over */
export function firstMorningAfter(at: number): HalfDay {
  const day = ptDay(at);
  return isWorkday(day) && at < ptInstant(day, CALLING_FROM) ? { day, half: "morning" } : after({ day, half: "afternoon" });
}
/** The half-day to call for now: the one we are in, or the next working one in the evening, at weekends and on holidays */
export const nowIn = (now: number) => firstBefore(now, { morning: NOON, afternoon: EVENING });
/** The next morning or afternoon to call for, the one we are in included */
export function next(half: Half, now: number): HalfDay {
  const from = nowIn(now);
  return from.half === half ? from : after(from);
}
/** Whole days from one day to a later one */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
