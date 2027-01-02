/**
 * A stamp of everything a founder sets by hand that the payments go by: who was taken off the sales list and why, the
 * corrections of the months, which months are finalized, and who pays for whom. A saved copy of the payments carries the one it
 * was built with, so that it isn't served any more once something was changed. Read from the database only, which is quick.
 */

import { createHash } from "node:crypto";

import { and, asc, eq, isNull } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiBillingLink, KpiMemberOverride, KpiMonthlySnapshot, RetentionMemberOff } from "@acme/db/schema";

import { getGymBusinessId } from "../business";
import { shortError } from "../error-text";

/** Null when it can't be read */
export async function byHand(): Promise<string | null> {
  try {
    const { id, businessId, offAt, reason, backAt } = RetentionMemberOff;
    const { month, year, finalizedAt } = KpiMonthlySnapshot;
    const set = await Promise.all([
      db.select({ id, offAt, reason }).from(RetentionMemberOff).where(and(eq(businessId, await getGymBusinessId()), isNull(backAt))).orderBy(asc(id)),
      db.select().from(KpiMemberOverride).orderBy(asc(KpiMemberOverride.id)),
      db.select({ month, year, finalizedAt }).from(KpiMonthlySnapshot).where(eq(KpiMonthlySnapshot.status, "finalized")).orderBy(asc(year), asc(month)),
      db.select().from(KpiBillingLink).orderBy(asc(KpiBillingLink.id)),
    ]);
    return createHash("sha256").update(JSON.stringify(set)).digest("hex").slice(0, 16);
  } catch (err) {
    console.warn("[payments] what was set by hand can't be read:", shortError(err));
    return null;
  }
}

/** Whether something was set by hand since this copy of the payments was built. When that can't be read, no: a copy of half an hour ago is better than none. */
export async function isOutdated(saved: { data: Record<string, unknown> }): Promise<boolean> {
  const now = await byHand();
  return now !== null && (saved.data._meta as { byHand?: string | null } | undefined)?.byHand !== now;
}
