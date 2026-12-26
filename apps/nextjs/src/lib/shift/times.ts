/**
 * When the shift thread says something: the hours of a shift, and how long it waits before it speaks up
 * again. Pacific time, working days only. No network; tests in stories.test.ts.
 */

import type { Half, HalfDay } from "../sales-process/half-days";
import { addDays, ptDay, ptInstant } from "../kilo-leads-core";
import { after, daysBetween, isWorkday } from "../sales-process/half-days";

const MINUTE = 60_000;
/** Tony, December 2026: a shift is four hours */
const HOURS: Record<Half, { from: number; to: number; firstTextBefore: number }> = {
  morning: { from: 9, to: 13, firstTextBefore: 15 },
  afternoon: { from: 13, to: 17, firstTextBefore: 0 },
};
/** What is left is handed over this long before the end */
const HANDOVER_BEFORE = 15;
/** From here on it is about what can still be done, or is handed over */
const LAST_PART = 30;
/** Nobody wrote for this long: then it asks */
export const QUIET_MS = 90 * MINUTE;
/** In the last part it asks sooner, but never right after they wrote */
export const JUST_WROTE_MS = 10 * MINUTE;
/** With less than this left, nobody is offered more people to call */
export const ROOM_FOR_MORE_MS = 60 * MINUTE;
/** A practice somebody forgot to end stops counting after this long */
export const PRACTICE_MS = 6 * 60 * MINUTE;

export interface Times {
  first: number;
  from: number;
  lastPart: number;
  handover: number;
  to: number;
}
export function timesOf({ day, half }: HalfDay): Times {
  const { from, to, firstTextBefore } = HOURS[half];
  const [start, end] = [ptInstant(day, from), ptInstant(day, to)];
  return { first: start - firstTextBefore * MINUTE, from: start, lastPart: end - LAST_PART * MINUTE, handover: end - HANDOVER_BEFORE * MINUTE, to: end };
}

/** The shift that is on, from its first text to its last minute. Null between shifts, in the evening and on days off. */
export function shiftAt(now: number): HalfDay | null {
  const day = ptDay(now);
  if (!isWorkday(day)) return null;
  for (const half of ["afternoon", "morning"] as const) {
    const { first, to } = timesOf({ day, half });
    if (now >= first && now < to) return { day, half };
  }
  return null;
}

/** The working day after this one */
export const nextDay = (day: string) => after({ day, half: "afternoon" }).day;
/** Which working day it is, counted from a first one: 1 on the day itself, or before it */
export function dayNumber(first: string, today: string): number {
  let n = 1;
  for (let d = isWorkday(first) ? first : nextDay(first); d < today; d = nextDay(d)) n++;
  return n;
}
/** So many working days further */
export function workdaysOn(day: string, n: number): string {
  let d = day;
  for (let i = 0; i < n; i++) d = nextDay(d);
  return d;
}

// ---------------------------------------------------------------------------
// Days and times as people say them

const long = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const monthDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
export const weekdayOf = (day: string) => long.format(noon(day));

/** "Dec 12" */
export const dateOf = (day: string) => monthDay.format(noon(day));

/** "today", "yesterday", "Saturday", "Dec 12" for a day that has been */
export function dayBefore(day: string, today: string): string {
  const ago = daysBetween(day, today);
  if (ago <= 0) return ago === 0 ? "today" : dayAhead(day, today);
  if (ago === 1) return "yesterday";
  return ago < 7 ? weekdayOf(day) : monthDay.format(noon(day));
}
/** The same in one word always: "yesterday", "Saturday", "12/12" */
export const shortDay = (day: string, today: string): string => (Math.abs(daysBetween(day, today)) < 7 ? dayBefore(day, today) : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`);
/** "today", "tomorrow", "Friday" (or "Fri"), "Jan 4" for a day to come */
export function dayAhead(day: string, today: string, short = false): string {
  const ahead = daysBetween(today, day);
  if (ahead < 0) return dayBefore(day, today);
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  if (ahead >= 7) return monthDay.format(noon(day));
  return short ? weekdayOf(day).slice(0, 3) : weekdayOf(day);
}
const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
/** "6 PM", "5:30 PM" */
export const timeOf = (at: number) => clock.format(at).replace(":00", "").replace(/\s/, " ");
const EVENING = 17;
/** "tonight 6 PM", "tomorrow 10 AM", "Thu 6 PM" */
export function whenAhead(at: number, today: string, short = false): string {
  const day = ptDay(at);
  const word = day === today && at >= ptInstant(day, EVENING) ? "tonight" : dayAhead(day, today, short);
  return `${word} ${timeOf(at)}`;
}

/** A day as it is typed, or null when there is no such day */
export const realDay = (day: string): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(noon(day).getTime()) && addDays(day, 0) === day ? day : null);
