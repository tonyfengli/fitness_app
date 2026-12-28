/**
 * What the sales process asks for each lead, and whether it happened. Agreed by the founders in
 * December 2026 (docs/SALES-PROCESS.md):
 *
 *   new      Someone new who hasn't been in touch gets a call every morning and every afternoon of their
 *            first three working days. It stops when they write, pick up, book, come or say no.
 *   answer   Someone who wrote or rang gets an answer in that half-day, or in the next when it was late.
 *   visit    The working morning after a visit, whether they came, missed it or cancelled: a call, to sign
 *            them up or to find another day. After an early class it is the same morning. Not when they
 *            joined, said no or have the next visit booked.
 *
 * What was done comes first, then the reasons not to do it: a call that got them to join, to book again or
 * to say no was made, and somebody who settled it themselves before anyone called was nobody's miss.
 *
 * Worked out from the lead record (when each side got in touch, the visits, the first payment), so it is
 * the same rule for the list of today and for any day since October. Weekends and holidays don't count.
 * Only what goes through Kilo can be seen: a call from someone's own phone looks like no call. Pure rules:
 * no network, no database, no AI (duties.test.ts).
 */

import type { SavedLog, Touch, Visit } from "../lead-record/facts";
import type { LeadRow } from "../lead-record/store";
import type { HalfDay } from "./half-days";
import { logOf } from "../lead-record/funnel";
import { addDays, ptDay, ptInstant } from "../kilo-leads-core";
import { after, daysBetween, dueFor, endOf, firstMorningAfter, halfOf, isBefore, isSame, isWorkday, startOf } from "./half-days";

/** The working days somebody new is called, twice a day */
export const CALL_DAYS = 3;
/** For this many days after a visit a call is still about it */
export const VISIT_DAYS = 7;
/** Somebody who came on this many days, over more than this many days, trains here without a plan: a guest, or on free classes */
const REGULAR = { days: 5, over: 14 };
/** A visit is taken to be over this long after it starts */
const VISIT_MS = 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export type Kind = "new" | "answer" | "visit";
/**
 * done     it happened in its half-day or before: a call, or for an answer anything a person sent
 * late     it happened after that
 * written  someone wrote to them, but nobody called (new, visit)
 * missed   nothing, and its half-day is over
 * open     nothing yet, and there is still time
 */
export type Status = "done" | "late" | "written" | "missed" | "open";

export interface Duty {
  kind: Kind;
  due: HalfDay;
  status: Status;
  /** What it is about: when they came in, wrote or rang, or the visit started */
  from: string;
  doneAt: string | null;
  /** Of someone new: which of the three days */
  day?: number;
  /** Of a visit */
  visit?: Visit;
}

/** What the rules need of a lead: a saved row, or one just worked out */
export type Worked = Pick<LeadRow, "kiloId" | "cameInAt" | "loaded" | "joinedOn" | "optedOut" | "log">;

const ms = (iso: string) => Date.parse(iso);
const isCall = (t: Touch) => t.how === "call";
const first = (times: number[]) => Math.min(Infinity, ...times);

/** The first contact of ours in a stretch of time: the call, and whether anybody wrote */
function ours(log: SavedLog, from: number, to: number): { call: string | null; wrote: string | null } {
  const mine = log.touches.filter((t) => t.by === "us" && ms(t.at) >= from && ms(t.at) < to);
  return { call: mine.find(isCall)?.at ?? null, wrote: mine.find((t) => !isCall(t))?.at ?? null };
}

/** Somebody opted them out in Kilo, and nothing says when: then nothing was asked for */
const outSilently = (l: Worked, log: SavedLog) => l.optedOut && !log.touches.some((t) => t.refused);

/** Joining only has a day. What was done on it counts, what wasn't done is no miss. */
const joinedBy = (l: Worked) => (l.joinedOn ? ptInstant(addDays(l.joinedOn, 1)) : Infinity);

// ---------------------------------------------------------------------------
// Someone new

/** The first time they wrote, rang, picked up or booked, or the end of the day they joined: no longer someone new to call */
function settledAt(l: Worked, log: SavedLog): number {
  const said = log.touches.filter((t) => t.by === "them" || t.spoke).map((t) => ms(t.at));
  // GymMaster doesn't say when a class was booked: then they are taken to have had it from the start
  const booked = log.visits.map((v) => (v.bookedAt ? ms(v.bookedAt) : l.cameInAt.getTime()));
  return first([...said, ...booked, joinedBy(l)]);
}

/** The mornings and afternoons of somebody's first three working days */
export function firstHalfDays(l: Pick<Worked, "cameInAt">): { due: HalfDay; day: number }[] {
  const all: { due: HalfDay; day: number }[] = [];
  for (let due = dueFor(l.cameInAt.getTime()), day = 1; day <= CALL_DAYS; ) {
    all.push({ due, day });
    const next = after(due);
    if (next.day !== due.day) day++;
    due = next;
  }
  return all;
}

function newLead(l: Worked, log: SavedLog, now: number, until: HalfDay): Duty[] {
  if (l.loaded || !log.canCall || outSilently(l, log)) return []; // an old list, or somebody on Instagram without a number
  const cameIn = l.cameInAt.getTime();
  const settled = settledAt(l, log);
  const duties: Duty[] = [];
  const about = { kind: "new" as const, from: l.cameInAt.toISOString() };
  const halfDays = firstHalfDays(l);
  // Called right away, though the half-day they came in was nearly over: that counts as well
  const own = halfOf(cameIn);
  const { call: quick } = ours(log, cameIn, startOf(halfDays[0]!.due));
  if (quick && isWorkday(own.day) && !isBefore(until, own) && ms(quick) <= settled) duties.push({ ...about, due: own, status: "done", doneAt: quick, day: 1 });
  for (const { due, day } of halfDays) {
    const [from, to] = [Math.max(startOf(due), cameIn), endOf(due)];
    if (settled < from || isBefore(until, due)) break;
    const { call, wrote } = ours(log, from, to);
    // Once they have been in touch, a call is an answer or a confirmation and not one of these
    if (call && ms(call) <= settled) duties.push({ ...about, due, status: "done", doneAt: call, day });
    else if (settled >= to && l.joinedOn !== due.day) duties.push({ ...about, due, status: now < to ? "open" : wrote ? "written" : "missed", doneAt: null, day });
  }
  return duties;
}

/** What somebody new got in their first half-day, until they were in touch themselves. Null when they were before anybody did anything, or when it isn't over. */
export function firstTry(l: Worked, now: number): "called" | "written" | "nothing" | null {
  const log = logOf(l);
  if (l.loaded || !log.canCall || outSilently(l, log)) return null;
  const due = dueFor(l.cameInAt.getTime());
  const to = endOf(due);
  if (now < to) return null;
  const settled = settledAt(l, log);
  const { call, wrote } = ours(log, l.cameInAt.getTime(), Math.min(to, settled + 1));
  if (call) return "called";
  if (wrote) return "written";
  return settled < to || (l.joinedOn && l.joinedOn <= due.day) ? null : "nothing";
}

// ---------------------------------------------------------------------------
// Answers

function answers(l: Worked, log: SavedLog, now: number): Duty[] {
  const duties: Duty[] = [];
  // Someone who comes in is talked to there
  const came = log.visits.filter((v) => v.result === "came").map((v): Touch => ({ at: v.at, by: "us", how: "visit" }));
  let asked: Touch | null = null;
  const close = (question: Touch, doneAt: string | null) => {
    const due = dueFor(ms(question.at));
    const to = endOf(due);
    const status = doneAt ? (ms(doneAt) < to ? "done" : "late") : now < to ? "open" : "missed";
    // A chat back and forth is one answer to give in that half-day, and it is only in time when all of it was
    const same = duties.at(-1);
    if (same && isSame(same.due, due)) Object.assign(same, { status, doneAt });
    else duties.push({ kind: "answer", due, status, from: question.at, doneAt });
  };
  for (const t of [...log.touches, ...came].sort((a, b) => a.at.localeCompare(b.at))) {
    if (ms(t.at) >= joinedBy(l)) break;
    if (t.by === "us" || (isCall(t) && t.asks === "no")) {
      if (asked) close(asked, t.at);
      asked = null;
    } else if (t.refused) asked = null;
    else if (t.asks === "yes") asked ??= t;
  }
  // Joining settles what was still open. So does opting out, unless they rang: they can still be called.
  if (asked && !l.joinedOn && (!l.optedOut || isCall(asked))) close(asked, null);
  return duties;
}

// ---------------------------------------------------------------------------
// Visits

const FURTHEST: Visit["result"][] = ["came", "missed", "unmarked", "ahead", "cancelled"];
/** One visit a day: somebody who cancels the 5 PM class and comes at 6 came */
export function byDay(visits: Visit[]): Visit[] {
  const days = new Map<string, Visit>();
  for (const v of visits) {
    const other = days.get(ptDay(v.at));
    if (!other || FURTHEST.indexOf(v.result) < FURTHEST.indexOf(other.result)) days.set(ptDay(v.at), v);
  }
  return [...days.values()];
}

/** They train here already, as things stood at `by`: nobody calls them to ask how a class was, or to sign up a new lead */
export function isRegular(log: Pick<SavedLog, "visits">, by: number): boolean {
  const days = [...new Set(log.visits.filter((v) => v.result === "came" && ms(v.at) <= by).map((v) => ptDay(v.at)))].sort();
  return days.length >= REGULAR.days && daysBetween(days[0]!, days[days.length - 1]!) > REGULAR.over;
}

/** When somebody could first call about it: once it is over, or once it was called off */
export function overAt(v: Visit): number {
  const off = (v.result === "cancelled" || v.result === "missed") && v.settledAt ? ms(v.settledAt) : Infinity;
  return Math.min(off, ms(v.at) + VISIT_MS);
}
/** From when a call is about it. Somebody who isn't there can be rung before anyone marks it. */
export const aboutFrom = (v: Visit) => (v.result === "came" ? overAt(v) : Math.min(overAt(v), ms(v.at)));
/** The morning to call about it. A visit from before Kilo had them counts from when they were added. */
export const callAbout = (v: Visit, cameInAt: Date) => firstMorningAfter(Math.max(overAt(v), cameInAt.getTime()));

/**
 * When they had booked the next visit, as things stood at `by`, or null. It is one that was still to come
 * then (called off later or not), or that was over with a call of its own to make on another morning.
 * GymMaster doesn't say when a class was booked: that counts from the start. Nor when it was called off:
 * such a class counts as off, unless the question is whether it `mayHaveStood`.
 */
export function nextBooked(visits: Visit[], visit: Visit, by: number, cameInAt: Date, mayHaveStood = false): number | null {
  const morning = (v: Visit) => callAbout(v, cameInAt).day;
  const times = visits
    .filter((v) => v !== visit && ms(v.at) > aboutFrom(visit) && (mayHaveStood || v.result !== "cancelled" || !!v.settledAt))
    .filter((v) => overAt(v) > by || (v.result !== "cancelled" && morning(v) !== morning(visit)))
    .map((v) => (v.bookedAt ? ms(v.bookedAt) : 0));
  const soonest = first(times);
  return soonest < by ? soonest : null;
}

/** When they said no, as things stood at `by`, or null: when they asked for something, rang or came in after it. A visit they missed or called off takes nothing back. */
export function saidNoBy(log: SavedLog, visit: Visit, by: number): number | null {
  let no: number | null = null;
  for (const t of log.touches) {
    if (ms(t.at) >= by) break;
    if (t.refused) no = ms(t.at);
    else if (t.by === "them" && (t.asks === "yes" || isCall(t))) no = null;
  }
  return no !== null && log.visits.some((v) => v.result === "came" && ms(v.at) > no! && ms(v.at) <= ms(visit.at)) ? null : no;
}

/** Which of two visits a call is about, when it is the same morning's: the one they came to, or else the later */
export const tellsMore = (a: Visit, b: Visit) => Number(a.result === "came") - Number(b.result === "came") || overAt(a) - overAt(b);

function visitCalls(l: Worked, log: SavedLog, now: number, until: HalfDay): Duty[] {
  if (outSilently(l, log)) return [];
  const calls = new Map<string, Duty>(); // by morning: two visits to call about are one call
  for (const visit of log.visits) {
    const due = callAbout(visit, l.cameInAt);
    if (overAt(visit) > now || isBefore(until, due) || isRegular(log, ms(visit.at))) continue;
    const to = endOf(due);
    const settled = first([joinedBy(l), nextBooked(log.visits, visit, to, l.cameInAt) ?? Infinity, saidNoBy(log, visit, to) ?? Infinity]);
    const inTime = ours(log, aboutFrom(visit), Math.min(to, settled + 1));
    const later = ours(log, to, Math.min(joinedBy(l), overAt(visit) + VISIT_DAYS * DAY_MS));
    // Somebody on Instagram without a number can only be written to
    const [soon, late] = [inTime, later].map((o) => o.call ?? (log.canCall ? null : o.wrote));
    // The next class was called off, and nobody knows when: that morning they may still have been booked, and on no list. No miss.
    const unsure = now >= to && nextBooked(log.visits, visit, to, l.cameInAt, true) !== null;
    if (!soon && (settled < to || unsure || (l.joinedOn && l.joinedOn <= due.day))) continue;
    const status = soon ? "done" : now < to ? "open" : late ? "late" : (inTime.wrote ?? later.wrote) ? "written" : "missed";
    const other = calls.get(due.day);
    if (!other || tellsMore(visit, other.visit!) > 0) calls.set(due.day, { kind: "visit", due, status, from: visit.at, doneAt: soon ?? late ?? null, visit });
  }
  return [...calls.values()];
}

/**
 * Everything the process asked for this lead up to and including the half-day `until`, oldest first. Later
 * than now, it shows what will be due then if nothing changes. Who counts as a lead is up to the caller.
 */
export function dutiesOf(l: Worked, now: Date, until: HalfDay): Duty[] {
  const log = logOf(l);
  const at = now.getTime();
  return [...newLead(l, log, at, until), ...answers(l, log, at), ...visitCalls(l, log, at, until)].sort((a, b) => a.from.localeCompare(b.from) || Number(isBefore(b.due, a.due)) - Number(isBefore(a.due, b.due)));
}
