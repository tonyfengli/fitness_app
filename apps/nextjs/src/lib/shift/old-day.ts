/**
 * A lead as the record would have shown them at a moment in the past, for the practice shift. What the record
 * keeps without a time is left out: a star, an open task, a text that didn't arrive. Where their card stood isn't kept
 * either, so a practice makes up the board: whoever is new and silent goes by their day, and whoever waits for us needs
 * a human. No network; tests in shift.test.ts.
 */

import type { SavedLog, Visit } from "../lead-record/facts";
import type { LeadRow } from "../lead-record/store";
import type { Topic } from "../lead-record/words";
import { NOT_A_REAL_LEAD, standing } from "../lead-record/facts";
import { logOf, waitingOnUs } from "../lead-record/funnel";
import { ptDay } from "../kilo-leads-core";
import { WAITING_DAYS } from "../sales-process/call-list";
import { firstHalfDays } from "../sales-process/duties";
import { daysBetween } from "../sales-process/half-days";

const before = (at: string | null | undefined, now: number) => !!at && Date.parse(at) <= now;

function visitThen(v: Visit, now: number): Visit[] {
  if (v.bookedAt && !before(v.bookedAt, now)) return [];
  if (!before(v.at, now)) return v.result === "cancelled" && before(v.settledAt, now) ? [v] : [{ ...v, result: "ahead", settledAt: null }];
  return v.settledAt && !before(v.settledAt, now) ? [{ ...v, result: "unmarked", settledAt: null }] : [v];
}

/** The column their card would have stood in, by the rules Kilo moves cards by, or null when none of them asks for a call */
function columnThen(l: LeadRow, now: number): string | null {
  if (l.loaded || l.leftOut) return null;
  const { touches, visits, owed } = logOf(l);
  if (waitingOnUs(l) && daysBetween(ptDay(owed!.last), ptDay(now)) <= WAITING_DAYS) return "Needs Human Today";
  if (visits.length || touches.some((t) => t.by === "them" || t.spoke)) return null;
  const today = ptDay(now);
  const day = firstHalfDays(l).find((d) => d.due.day >= today)?.day;
  return day ? `Day ${day}` : null;
}

/** Null: they hadn't come in yet */
export function asOf(l: LeadRow, at: Date): LeadRow | null {
  const now = at.getTime();
  if (l.cameInAt.getTime() > now) return null;
  const log = logOf(l);
  const touches = log.touches.filter((t) => before(t.at, now));
  const visits = log.visits.flatMap((v) => visitThen(v, now));
  const theirs = touches.filter((t) => t.by === "them");
  const wrote = theirs.filter((t) => t.how !== "call");
  const last = touches.at(-1);
  const closed = log.closed?.at && before(log.closed.at, now) ? log.closed : null;
  const first = (of: typeof touches) => (of[0] ? new Date(of[0].at) : null);
  const day = (v?: Visit) => (v ? ptDay(v.at) : null);
  const then: SavedLog = {
    ...log,
    ...standing(touches),
    touches,
    visits,
    theirMessages: wrote.length,
    theirLastAt: wrote.at(-1)?.at ?? null,
    lastWordAt: last?.at ?? null,
    lastWordBy: last?.by ?? null,
    broughtUp: Object.fromEntries(Object.entries(log.broughtUp).filter(([, when]) => before(when, now))) as Partial<Record<Topic, string>>,
    comments: log.comments.filter((c) => before(c.at, now)),
    tab: log.tab && { ...log.tab, notes: log.tab.notes.filter((n) => before(n.at, now)) },
    starred: false,
    tasks: [],
    lastTaskDue: null,
    cardMovedAt: null,
    undelivered: false,
    closed,
  };
  const row: LeadRow = {
    ...l,
    log: { ...then },
    // Closed as not a real lead later on: that morning they were one
    leftOut: l.leftOut === NOT_A_REAL_LEAD && !closed ? null : l.leftOut,
    card: null,
    cardStatus: closed ? l.cardStatus : "open",
    joinedOn: l.joinedOn && l.joinedOn < ptDay(at) ? l.joinedOn : null,
    // They said so in a text: before their last one it can't have been
    optedOut: l.optedOut && (log.theirLastAt === null || before(log.theirLastAt, now)),
    reachedOutAt: first(touches.filter((t) => t.by === "us")),
    talkedAt: first(touches.filter((t) => t.by === "them" || t.spoke)),
    bookedOn: day(visits[0]),
    showedOn: day(visits.find((v) => v.result === "came")),
    noShowOn: day(visits.filter((v) => v.result === "missed").at(-1)),
    nextVisitOn: day(visits.find((v) => v.result === "ahead")),
    lastWordAt: last ? new Date(last.at) : null,
    lastWordBy: last?.by ?? null,
  };
  return { ...row, card: columnThen(row, now) };
}
