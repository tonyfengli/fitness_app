/**
 * What changed at the gym between two days: members (from the daily record, and for the time before
 * it began from the records that carry a date), leads and membership payments. For
 * /api/agent/what-changed. Read-only.
 */

import type { LeadRow } from "../lead-record/store";
import { DATA_START } from "../class-attendance";
import { shortError } from "../error-text";
import { addDays, ptDay } from "../kilo-leads-core";
import { leftOutBecause } from "../lead-record/funnel";
import { lastChecked, latestReadings, savedLeads } from "../lead-record/store";
import { AT_RISK_FROM, datedChanges, holdsBetween } from "../retention-history";
import { changesBetween } from "./changes";
import { recordedDays, recordedSpan } from "./store";

const DAYS = 7;

/** A day that exists: February 30 is written like one, and would be read as a day in March */
const real = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) || 0).toISOString().startsWith(day);

/** The days asked for: the last seven, or from one day to today or another. */
export function askedDays(from: string | undefined, to: string | undefined, now: Date): { from: string; to: string } | { wrong: string } {
  for (const day of [from, to]) if (day && !real(day)) return { wrong: `${day} is not a real date.` };
  const today = ptDay(now);
  const end = to && to < today ? to : today;
  const start = from ?? addDays(end, 1 - DAYS);
  if (start > end) return { wrong: `The first day (${start}) is after the last (${end}).` };
  if (start <= DATA_START) return { wrong: `The gym's dated records are reliable from ${DATA_START}: ask from ${addDays(DATA_START, 1)} on.` };
  return { from: start, to: end };
}

interface LeadStep {
  name: string;
  day: string;
  source: string;
  owner: string | null;
}
function leadsBetween(leads: LeadRow[], from: string, to: string) {
  const step = (dayOf: (l: LeadRow) => string | null) =>
    leads
      .flatMap((l): LeadStep[] => {
        const day = dayOf(l);
        return day && day >= from && day <= to ? [{ name: l.name, day, source: l.source, owner: l.owner }] : [];
      })
      .sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
  return {
    cameIn: step((l) => (l.loaded ? null : ptDay(l.cameInAt))).length,
    reachedOut: step((l) => l.reachedOutAt && ptDay(l.reachedOutAt)).length,
    talked: step((l) => l.talkedAt && ptDay(l.talkedAt)).length,
    booked: step((l) => l.bookedOn),
    showed: step((l) => l.showedOn),
    joined: step((l) => l.joinedOn),
  };
}

async function leadPart(from: string, to: string) {
  const [rows, readings] = await Promise.all([savedLeads(), latestReadings()]);
  const asOf = lastChecked(rows);
  return asOf && { asOf: asOf.toISOString(), ...leadsBetween(rows.filter((l) => !leftOutBecause(l, readings.get(l.id))), from, to) };
}

/** The member changes the daily record can tell: between which two days, and how far it goes */
async function recordPart(before: string, to: string) {
  const [span, days] = await Promise.all([recordedSpan(), recordedDays(before, to)]);
  const [first, last] = [days[0], days.at(-1)];
  return {
    span: span && { first: span.first, last: span.last, savedAt: span.savedAt.toISOString() },
    /** Null when it has no two days to compare in the days asked for */
    compared: first && last && first !== last ? { from: first.day, to: last.day, before: first.members.size, now: last.members.size } : null,
    changes: changesBetween(days),
  };
}

export async function whatChanged(from: string, to: string) {
  const before = addDays(from, -1); // compared with how the day before ended
  const soft = async <T>(what: string, work: Promise<T>): Promise<T | { failed: string }> =>
    work.catch((err: unknown) => {
      console.error(`[what-changed] ${what}:`, shortError(err));
      return { failed: what };
    });

  const [record, leads, dated, holds] = await Promise.all([
    soft("the daily record", recordPart(before, to)),
    soft("the lead record", leadPart(from, to)),
    soft("GymMaster's records", datedChanges(before, to)),
    soft("GymMaster's holds", holdsBetween(before, to)),
  ]);
  // Today's first save is at a quarter past four: a record up to yesterday covers today
  const covered = !("failed" in record) && record.compared && record.compared.from <= before && record.compared.to >= addDays(to, -1);
  return {
    from,
    to,
    /** From the daily record: the only place that knows prices, plans, balances, cards and next charges */
    record,
    /** What carries a date anyway, for the days the record doesn't cover. Null when it covers them all. */
    dated: "failed" in dated ? dated : covered ? null : { joined: dated.joined, listed: dated.listed, lost: dated.lost, monthsClosed: dated.monthsClosed, atRisk: dated.atRisk, atRiskFrom: AT_RISK_FROM },
    holds,
    payments: "failed" in dated ? null : dated.payments,
    leads,
  };
}
export type WhatChanged = Awaited<ReturnType<typeof whatChanged>>;
