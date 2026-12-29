/** The four of each day in the database, table `retention_member_pick`. What a row means: packages/db/src/schema/retention.ts. */

import { and, asc, eq, gte, lt, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { RetentionMemberPick } from "@acme/db/schema";

import type { MemberPick, Reason } from "./facts";
import { getGymBusinessId } from "../business";

const asPick = (r: typeof RetentionMemberPick.$inferSelect): MemberPick => ({ memberId: r.memberId, name: r.name, place: r.place, reason: r.reason as Reason, line: r.line, why: r.why, pickedAt: r.pickedAt });

/** The ones of a day in the order they are listed, or none as long as nobody picked */
export async function picksOf(day: string, from: Pick<typeof db, "select"> = db): Promise<MemberPick[]> {
  const rows = await from
    .select()
    .from(RetentionMemberPick)
    .where(and(eq(RetentionMemberPick.businessId, await getGymBusinessId()), eq(RetentionMemberPick.day, day)))
    .orderBy(asc(RetentionMemberPick.place));
  return rows.map(asPick);
}

/** The days each member was on the list, from one day on and before another, by member number, the oldest first */
export async function pickedDays(from: string, before: string): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ memberId: RetentionMemberPick.memberId, day: RetentionMemberPick.day })
    .from(RetentionMemberPick)
    .where(and(eq(RetentionMemberPick.businessId, await getGymBusinessId()), gte(RetentionMemberPick.day, from), lt(RetentionMemberPick.day, before)))
    .orderBy(asc(RetentionMemberPick.day));
  const days = new Map<string, string[]>();
  for (const r of rows) days.set(r.memberId, [...(days.get(r.memberId) ?? []), r.day]);
  return days;
}

/** Save the ones of a day, once: when there are some already, those stay and are the answer. Of two calls in the same moment only one saves. */
export async function savePicks(day: string, picks: Omit<MemberPick, "pickedAt">[], pickedBy: string): Promise<{ saved: boolean; picks: MemberPick[] }> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`member-picks:${day}`}))`);
    const there = await picksOf(day, tx);
    if (there.length || !picks.length) return { saved: false, picks: there };
    const rows = await tx.insert(RetentionMemberPick).values(picks.map((p) => ({ businessId, day, ...p, pickedBy }))).returning();
    return { saved: true, picks: rows.map(asPick).sort((a, b) => a.place - b.place) };
  });
}
