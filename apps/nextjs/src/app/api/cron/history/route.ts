/**
 * Every hour at a quarter past, from 4 AM to 10 PM Pacific: keep the gym's history. GET /api/cron/history
 *   members  today's row for every member (table retention_member_snapshot): prices, plans, balances,
 *            cards and next charges can't be looked up later
 *   leads    how far every lead really got (table lead), worked out from Kilo and GymMaster
 * It only reads Kilo, GymMaster and the saved billing list, and writes to those two tables. No AI, no messages.
 *
 * Vercel's scheduler calls it with "Authorization: Bearer <CRON_SECRET>" (vercel.json); a signed-in
 * founder can call it too. A quarter past, so the half-hourly job has just saved the billing list.
 * Design: docs/GYM-HISTORY.md.
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { validateFounderAccess } from "~/lib/api-auth";
import { saveToday } from "~/lib/daily-record/store";
import { shortError } from "~/lib/error-text";
import { syncLeads } from "~/lib/lead-record/sync";

export const dynamic = "force-dynamic";
/** A normal run takes well under a minute. The first one, and one after a change of rules, reads every conversation. */
export const maxDuration = 300;

// The members first: a day that isn't saved is gone, the leads can be worked out again any time
const PARTS: Record<string, () => Promise<object>> = { members: saveToday, leads: syncLeads };

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const fromScheduler = !!secret && request.headers.get("authorization") === `Bearer ${secret}`;
  if (!fromScheduler) {
    const authError = await validateFounderAccess(request);
    if (authError) return authError;
  }

  const results: Record<string, object> = {};
  let allOk = true;
  for (const [part, run] of Object.entries(PARTS)) {
    const started = Date.now();
    try {
      results[part] = { ok: true, ...(await run()), ms: Date.now() - started };
    } catch (err) {
      allOk = false;
      results[part] = { ok: false, error: shortError(err), ms: Date.now() - started };
    }
  }
  console[allOk ? "log" : "error"]("[cron/history]", JSON.stringify(results));
  return NextResponse.json({ ranAt: new Date().toISOString(), results }, { status: allOk ? 200 : 500 });
}
