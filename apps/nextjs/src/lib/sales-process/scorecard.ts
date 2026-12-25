/**
 * How the follow-up went: what the process asked for in each half-day and what happened, by day, week or month,
 * mornings and afternoons apart. Counted from the lead record every time it is asked for, so a rule that
 * changes applies back to October. Never by person: Kilo shows a call, not whose turn it was, and a call
 * from someone's own phone not at all. No network; tests in scorecard.test.ts.
 */

import type { Duty, Kind, Status, Worked } from "./duties";
import type { Half, HalfDay } from "./half-days";
import type { NoteKind } from "./notes-due";
import { logOf } from "../lead-record/funnel";
import { addDays, ptDay } from "../kilo-leads-core";
import { dutiesOf } from "./duties";
import { AGREED, daysBetween, halfOf, isDayOff, isWorkday, workdayBefore } from "./half-days";
import { notesDue } from "./notes-due";

export type Tally = Record<Status, number> & {
  due: number;
  /** Of the late ones: still on the day it was due */
  sameDay: number;
};
export interface Calls {
  /** Calls to one lead within a few minutes are one */
  made: number;
  answered: number;
}
export type ByHalf<T> = Record<Half, T>;
export interface Period {
  from: string; // YYYY-MM-DD
  to: string;
  /** How many leads the calls to someone new were due to: each gets up to six */
  newLeads: number;
  /** What was due: calls, answers, and since the process started the notes */
  duties: Record<Kind | NoteKind, ByHalf<Tally>>;
  calls: ByHalf<Calls>;
}
export interface Slip {
  kiloId: string;
  name: string;
  kind: Kind | NoteKind;
  due: HalfDay;
  status: Status;
  from: string;
}

export const KINDS: Kind[] = ["new", "answer", "visit"];
export const HALVES: Half[] = ["morning", "afternoon"];
const REDIAL_MS = 10 * 60_000; // ringing somebody again right away is the same try

type Named = Worked & { name: string };

/** Our calls to a lead, the ones right after each other as one */
export function callsTo(l: Worked): { at: string; answered: boolean }[] {
  const tries: { at: string; last: number; answered: boolean }[] = [];
  for (const t of logOf(l).touches) {
    if (t.by !== "us" || t.how !== "call") continue;
    const last = tries.at(-1);
    if (last && Date.parse(t.at) - last.last < REDIAL_MS) Object.assign(last, { last: Date.parse(t.at), answered: last.answered || !!t.spoke });
    else tries.push({ at: t.at, last: Date.parse(t.at), answered: !!t.spoke });
  }
  return tries.map(({ at, answered }) => ({ at, answered }));
}

/** The first day anybody called a lead through Kilo. Before it there is nothing to score. */
export function callingSince(leads: Worked[]): string | null {
  const first = leads.flatMap((l) => callsTo(l)[0]?.at ?? []).sort()[0];
  return first ? ptDay(first) : null;
}

export const monday = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
export type By = "day" | "week" | "month";
const firstOf = (day: string) => `${day.slice(0, 7)}-01`;
/** The first and last day of the day, week or month a day is in */
const around = (day: string, by: By): [string, string] => {
  if (by === "day") return [day, day];
  if (by === "week") return [monday(day), addDays(monday(day), 6)];
  return [firstOf(day), addDays(firstOf(addDays(firstOf(day), 31)), -1)];
};
const none = (): Tally => ({ due: 0, done: 0, late: 0, written: 0, missed: 0, open: 0, sameDay: 0 });
const byHalf = <T>(make: () => T): ByHalf<T> => ({ morning: make(), afternoon: make() });
const empty = (from: string, to: string): Period => ({ from, to, newLeads: 0, duties: { new: byHalf(none), answer: byHalf(none), visit: byHalf(none), talk_note: byHalf(none), visit_note: byHalf(none) }, calls: byHalf(() => ({ made: 0, answered: 0 })) });

export interface Scorecard {
  since: string | null;
  total: Period;
  periods: Period[];
  slips: Slip[];
  /** The holidays in it, and when there is no working day in it at all, the last one before it */
  holidays: string[];
  workdayBefore: string | null;
}

/** `leads`: everyone who counts as one. Both days included. */
export function scorecard(leads: Named[], asked: { from: string; to: string; by: By }, now: Date): Scorecard {
  const since = callingSince(leads);
  const from = since && since > asked.from ? since : asked.from;
  const to = asked.to;
  const until: HalfDay = { day: to, half: "afternoon" };
  const inside = (day: string) => !!since && day >= from && day <= to;
  const total = empty(from, to);
  const periods = new Map<string, Period>();
  const at = (day: string) => {
    const [start, end] = around(day, asked.by);
    const known = periods.get(start) ?? empty(start < from ? from : start, end < to ? end : to);
    periods.set(start, known);
    return [total, known];
  };

  const slips: Slip[] = [];
  const add = (l: Named, d: Pick<Duty, "due" | "status" | "from" | "doneAt"> & { kind: Kind | NoteKind }, called?: Set<Period>) => {
    for (const p of at(d.due.day)) {
      if (d.kind === "new") called?.add(p);
      const tally = p.duties[d.kind][d.due.half];
      tally.due++;
      tally[d.status]++;
      if (d.status === "late" && ptDay(d.doneAt!) === d.due.day) tally.sameDay++;
    }
    if (d.status === "missed" || d.status === "written") slips.push({ kiloId: l.kiloId, name: l.name, kind: d.kind, due: d.due, status: d.status, from: d.from });
  };
  for (const l of leads) {
    const called = new Set<Period>();
    for (const d of dutiesOf(l, now, until)) if (inside(d.due.day)) add(l, d, called);
    for (const p of called) p.newLeads++;
    for (const { status, ...n } of notesDue(l, now)) if (status !== "unknown" && n.due.day >= AGREED && inside(n.due.day) && isWorkday(n.due.day)) add(l, { ...n, status });
    for (const c of callsTo(l)) {
      const h = halfOf(c.at);
      if (!inside(h.day) || !isWorkday(h.day)) continue;
      for (const p of at(h.day)) {
        p.calls[h.half].made++;
        if (c.answered) p.calls[h.half].answered++;
      }
    }
  }
  const days = Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
  return {
    since,
    holidays: days.filter(isDayOff),
    workdayBefore: days.some(isWorkday) ? null : workdayBefore(from),
    total,
    periods: [...periods].sort(([a], [b]) => a.localeCompare(b)).map(([, p]) => p),
    slips: slips.sort((a, b) => b.due.day.localeCompare(a.due.day) || a.due.half.localeCompare(b.due.half) || a.name.localeCompare(b.name)),
  };
}
