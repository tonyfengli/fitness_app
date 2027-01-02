/**
 * What is kept about the members on the sales list: the four of each day (`retention_member_pick`), and who a founder took off
 * it (`retention_member_off`). What a row means: packages/db/src/schema/retention.ts.
 */

import { and, asc, eq, gte, inArray, isNull, lt, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { RetentionMemberOff, RetentionMemberPick } from "@acme/db/schema";

import type { MemberPick, Named, Reason, TakenOff } from "./facts";
import { getGymBusinessId } from "../business";
import { PICKS } from "./facts";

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

/**
 * Save the ones of a day, once: when there are some already, those stay and are the answer. Only the places of `off`, whoever
 * was taken off the list since, are given to somebody else. Of two calls in the same moment only one saves.
 */
export async function savePicks(day: string, picks: Omit<MemberPick, "pickedAt" | "place">[], pickedBy: string, off: string[] = []): Promise<{ saved: boolean }> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`member-picks:${day}`}))`);
    const there = await picksOf(day, tx);
    const left = there.filter((p) => off.includes(p.memberId));
    const places = there.length ? left.map((p) => p.place) : Array.from({ length: PICKS }, (_, i) => i + 1);
    const isTwice = picks.some((p) => there.some((t) => t.memberId === p.memberId));
    if (!picks.length || picks.length > places.length || isTwice) return { saved: false };
    const filled = places.slice(0, picks.length);
    if (left.length) await tx.delete(RetentionMemberPick).where(and(eq(RetentionMemberPick.businessId, businessId), eq(RetentionMemberPick.day, day), inArray(RetentionMemberPick.place, filled)));
    await tx.insert(RetentionMemberPick).values(picks.map((p, i) => ({ businessId, day, ...p, place: filled[i]!, pickedBy })));
    return { saved: true };
  });
}

// ---------------------------------------------------------------------------
// Taken off the list

const asOff = ({ memberId, name, reason, offAt }: typeof RetentionMemberOff.$inferSelect): TakenOff => ({ memberId, name, reason, since: offAt });
const stillOff = (businessId: string) => and(eq(RetentionMemberOff.businessId, businessId), isNull(RetentionMemberOff.backAt));

/** Everybody who is off the list now, in the order they were taken off */
export async function offNow(): Promise<TakenOff[]> {
  const rows = await db.select().from(RetentionMemberOff).where(stillOff(await getGymBusinessId())).orderBy(asc(RetentionMemberOff.offAt));
  return rows.map(asOff);
}

/** Take a member off until they are put back. Somebody who is off already stays off, and `isNew` says so; a reason told later is kept then. */
export async function takeOff({ memberId, name }: Named, reason: string | null, by: string): Promise<TakenOff & { isNew: boolean }> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`member-off:${memberId}`}))`);
    const [there] = await tx.select().from(RetentionMemberOff).where(and(stillOff(businessId), eq(RetentionMemberOff.memberId, memberId)));
    if (there) {
      const [now] = reason ? await tx.update(RetentionMemberOff).set({ reason }).where(eq(RetentionMemberOff.id, there.id)).returning() : [there];
      return { ...asOff(now!), isNew: false };
    }
    const [made] = await tx.insert(RetentionMemberOff).values({ businessId, memberId, name, reason, offBy: by }).returning();
    return { ...asOff(made!), isNew: true };
  });
}

/** Put a member back. False when they weren't off. */
export async function putBack(memberId: string, by: string): Promise<boolean> {
  const rows = await db
    .update(RetentionMemberOff)
    .set({ backAt: new Date(), backBy: by })
    .where(and(stillOff(await getGymBusinessId()), eq(RetentionMemberOff.memberId, memberId)))
    .returning({ id: RetentionMemberOff.id });
  return rows.length > 0;
}
