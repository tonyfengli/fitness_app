/** The daily record in the database: table `retention_member_snapshot`, one row per member per day. */

import { and, desc, eq, gte, lte, max, min, sql } from "@acme/db";
import { db } from "@acme/db/client";
import { RetentionMemberSnapshot as Row } from "@acme/db/schema";

import type { PaymentRow } from "~/app/save-calls/types";
import type { MemberDay, RecordedDay } from "./changes";
import { computeAtRisk } from "../at-risk";
import { getGymBusinessId } from "../business";
import { ptDay } from "../kilo-leads-core";
import { readSaved } from "../saved-list";
import { takeKnown, takeNew } from "../upsert";
import { memberDays } from "./changes";

/**
 * Save today's members as they stand now, over an earlier save of today. The day keeps its last one.
 * From the billing list the half-hourly job just saved, and a fresh at-risk count. A partial answer is
 * never saved: a member missing from it would read as someone who left, and a day can't be done again.
 */
export async function saveToday(now = new Date()) {
  const day = ptDay(now);
  const billing = await readSaved("payments");
  if (!billing || ptDay(billing.builtAt) !== day) throw new Error("no billing list from today to save");
  const { members: billed, _meta } = billing.data as { members: PaymentRow[]; _meta?: { live?: boolean } };
  if (_meta?.live === false) throw new Error("the billing list has only the finalized month's members: GymMaster couldn't be read for the rest");
  // The count goes by days in UTC, where a Pacific evening is already tomorrow. Asked at noon, it is this day, and a class booked for tomorrow isn't one they came to.
  const counted = await computeAtRisk(new Date(`${day}T12:00:00Z`));
  if (!counted || counted.gymMasterError || !counted.roster.live) throw new Error(`GymMaster couldn't be read whole${counted?.gymMasterError ? `: ${counted.gymMasterError}` : ""}`);
  if (![...counted.standing.values()].some((s) => s.lastAttendance)) throw new Error("GymMaster answered without a single class: everyone would read as gone");
  const members = memberDays(billed, counted.standing);
  if (members.length < counted.standing.size * 0.9) throw new Error(`the billing list has ${members.length} of ${counted.standing.size} members`);

  const businessId = await getGymBusinessId();
  const rows = members.map((m) => ({ ...m, businessId, day, builtAt: now }));
  const { businessId: _, day: __, memberId: ___, ...changing } = rows[0]!;
  await db
    .insert(Row)
    .values(rows)
    .onConflictDoUpdate({
      target: [Row.businessId, Row.day, Row.memberId],
      // What couldn't be read this time stays as an earlier save of the day had it
      set: { ...takeNew(Object.keys(changing)), ...takeKnown({ plan: Row.plan, planPrice: Row.planPrice, nextCharge: Row.nextCharge, cardStatus: Row.cardStatus, signupIncomplete: Row.signupIncomplete }) },
      setWhere: sql`excluded.built_at >= ${Row.builtAt}`, // a run that began earlier and ended later changes nothing
    });
  return { day, members: rows.length };
}

/** The first and the last day on record and when the last one was saved, or null while there is none */
export async function recordedSpan(): Promise<{ first: string; last: string; savedAt: Date } | null> {
  const [span] = await db.select({ first: min(Row.day), last: max(Row.day), savedAt: max(Row.builtAt) }).from(Row).where(eq(Row.businessId, await getGymBusinessId()));
  return span?.first && span.last && span.savedAt ? { first: span.first, last: span.last, savedAt: span.savedAt } : null;
}

/** The recorded days from the last one on or before `start` to `end`, oldest first */
export async function recordedDays(start: string, end: string): Promise<RecordedDay[]> {
  const businessId = await getGymBusinessId();
  const [before] = await db
    .select({ day: Row.day })
    .from(Row)
    .where(and(eq(Row.businessId, businessId), lte(Row.day, start)))
    .orderBy(desc(Row.day))
    .limit(1);
  const rows = await db
    .select()
    .from(Row)
    .where(and(eq(Row.businessId, businessId), gte(Row.day, before?.day ?? start), lte(Row.day, end)));

  const days = new Map<string, typeof rows>();
  for (const r of rows) (days.get(r.day) ?? days.set(r.day, []).get(r.day)!).push(r);
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, list]) => {
      // Someone who left during the day still has a row from an earlier save of it
      const last = Math.max(...list.map((r) => r.builtAt.getTime()));
      return { day, members: new Map(list.filter((r) => r.builtAt.getTime() === last).map((r): [string, MemberDay] => [r.memberId, r])) };
    });
}
