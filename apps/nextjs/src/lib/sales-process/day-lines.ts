/**
 * How far a line of the sales list is today (Tony, December 29, 2026). Day 1, 2 and 3 need a call, picked up or not; when
 * nobody picked up in the morning, another one from noon on, until they are in touch. For Needs human a call or a text will
 * do. Whoever writes or rings after that is open again until somebody answers. The next morning it all begins again.
 * What isn't in Kilo, like a call from someone's own phone, isn't known here. No network; tests in day-lines.test.ts.
 */

import type { Touch } from "../lead-record/facts";
import type { Column, DayLine, OnBoard } from "./board";
import type { Carded } from "./history";
import { ptDay, ptHour, ptInstant, ptTime } from "../kilo-leads-core";
import { needsCall, TITLES } from "./board";
import { isTalk, stepAt, stepsOf } from "./history";

const NOON = 12;

export interface Standing {
  /** Nothing left to do with them for now */
  isDone: boolean;
  /** We called them today, or talked on the phone */
  isCalled: boolean;
  /** For who asks about them: "called at 8:45 AM, nobody picked up" */
  why: string;
}

/** A text that never arrived is none */
const isOurs = (t: Touch) => (t.by === "us" && !t.lost) || isTalk(t);
const theyDid = (t: Touch) => (t.how === "call" ? "they called" : "they wrote");
const weDid = (t: Touch) => (t.how !== "call" ? `texted at ${ptTime(t.at)}` : isTalk(t) ? `talked at ${ptTime(t.at)}` : `called at ${ptTime(t.at)}, nobody picked up`);

/** How somebody on this line stood at `now` */
export function standingOf(title: string, touches: Touch[], now: number): Standing {
  const sofar = touches.filter((t) => Date.parse(t.at) <= now).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const today = sofar.filter((t) => Date.parse(t.at) >= ptInstant(ptDay(now)));
  const calls = today.filter((t) => isOurs(t) && t.how === "call");
  const lastOurs = today.filter(isOurs).at(-1);
  const [firstCall, lastCall] = [calls.at(0), calls.at(-1)];
  const isCalled = !!firstCall;
  const open = (why: string): Standing => ({ isDone: false, isCalled, why });

  // Whatever they said since we were last in touch, today or before
  const answeredTo = sofar.map(isOurs).lastIndexOf(true);
  const since = sofar.slice(answeredTo + 1).filter((t) => t.by === "them" && t.asks !== "no");
  const theirs = since.at(-1);
  if (theirs) return open(`${theyDid(theirs)} and nobody answered yet`);
  if (!lastOurs) return open(needsCall(title) ? "needs a call" : "nobody got in touch today yet");
  if (needsCall(title)) {
    if (!firstCall || !lastCall) return open(`${weDid(lastOurs)}, still needs a call`);
    const isInTouch = calls.some(isTalk) || today.some((t) => t.by === "them" && t.at > firstCall.at);
    const isMorningOnly = calls.every((t) => ptHour(t.at) < NOON);
    if (ptHour(now) >= NOON && isMorningOnly && !isInTouch) return open(`${weDid(lastCall)}: one more call this afternoon`);
  }
  return { isDone: true, isCalled, why: weDid(calls.filter(isTalk).at(-1) ?? lastCall ?? lastOurs) };
}

/** Everybody on a line, and whoever left it today after we got in touch: Kilo moves cards on by itself too, and that is no work done */
const lineOf = (title: string, on: Standing[], gone: Standing[]): DayLine => ({
  title,
  total: on.length + gone.length,
  left: on.filter((s) => !s.isDone).length,
  allCalled: [...on, ...gone].every((s) => s.isCalled),
});

/** Who was on a line today and isn't on the list any more at `now`, by the line they were on last */
function goneFrom(all: Carded[], now: number): Map<string, Standing[]> {
  const gone = new Map<string, Standing[]>();
  const midnight = ptInstant(ptDay(now));
  for (const c of all) {
    const steps = stepsOf(c).filter((s) => s.at <= now);
    const last = steps.map((s) => !!s.line).lastIndexOf(true);
    const [title, next] = [steps[last]?.line, steps[last + 1]];
    if (!title || !next || next.at < midnight) continue;
    const isTouched = c.touches.some((t) => isOurs(t) && Date.parse(t.at) >= midnight && Date.parse(t.at) <= now);
    if (isTouched) gone.set(title, [...(gone.get(title) ?? []), standingOf(title, c.touches, now)]);
  }
  return gone;
}

export type Placed = DayLine & { leads: (OnBoard & Standing)[] };
/** The lines as the board has them now */
export function linesNow(columns: Column[], all: Carded[], now: number): Placed[] {
  const touches = new Map(all.map((c) => [c.kiloId, c.touches]));
  const onIt = new Set(columns.flatMap((c) => c.leads.map((l) => l.kiloId)));
  const gone = goneFrom(all.filter((c) => !onIt.has(c.kiloId)), now);
  return columns.map(({ title, leads }) => {
    const on = leads.map((l) => ({ ...l, ...standingOf(title, touches.get(l.kiloId) ?? [], now) }));
    return { ...lineOf(title, on, gone.get(title) ?? []), leads: on };
  });
}

/** The lines at any moment, from the moves Kilo wrote down. `count`: how many were on it. */
export function linesAt(all: Carded[], now: number): (DayLine & { count: number })[] {
  const gone = goneFrom(all, now);
  const placed = all.map((c) => ({ line: stepAt(stepsOf(c), now)?.line, touches: c.touches }));
  return TITLES.map((title) => {
    const on = placed.filter((p) => p.line === title).map((p) => standingOf(title, p.touches, now));
    return { ...lineOf(title, on, gone.get(title) ?? []), count: on.length };
  });
}
