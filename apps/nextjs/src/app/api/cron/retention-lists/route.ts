/**
 * Every 30 minutes: rebuild the Retention lists and save them (table retention_list_snapshot),
 * so the Retention tab, G1 Bot and the morning brief read a saved copy instead of waiting on
 * GymMaster and Stripe. GET /api/cron/retention-lists
 *
 * Vercel's scheduler calls it with "Authorization: Bearer <CRON_SECRET>" (vercel.json); a
 * signed-in founder can call it too. One list at a time, so GymMaster sees one reader and the
 * later lists reuse what the first one read. How the copy is served: ~/lib/saved-list.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { GET as atRisk } from "~/app/api/agent/at-risk/route";
import { GET as brief } from "~/app/api/agent/brief/route";
import { GET as frequencyAlerts } from "~/app/api/agent/frequency-alerts/route";
import { GET as payments } from "~/app/api/agent/payments/route";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// In order: the brief is built last, from the payments and at-risk copies saved just before it
const BUILDERS: Record<string, (request: NextRequest) => Promise<NextResponse>> = {
  payments,
  "at-risk": atRisk,
  "frequency-alerts": frequencyAlerts,
  brief,
};

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const fromScheduler = !!secret && request.headers.get("authorization") === `Bearer ${secret}`;
  if (!fromScheduler) {
    const authError = await validateFounderAccess(request);
    if (authError) return authError;
  }

  const results: Record<string, { ok: boolean; status: number; ms: number; listStatus?: string }> = {};
  for (const [list, build] of Object.entries(BUILDERS)) {
    const started = Date.now();
    try {
      // The list routes check access themselves: call them as the agent, asking for a live build
      const res = await build(
        new NextRequest(new URL(`/api/agent/${list}?fresh=1`, request.url), {
          headers: { "X-OPENCLAW-API-KEY": process.env.OPENCLAW_API_KEY ?? "" },
        }),
      );
      const body = (await res.json().catch(() => ({}))) as { status?: string };
      results[list] = { ok: res.status === 200, status: res.status, ms: Date.now() - started, listStatus: body.status };
    } catch (err) {
      console.error(`[cron/retention-lists] ${list} failed:`, err instanceof Error ? err.message : err);
      results[list] = { ok: false, status: 500, ms: Date.now() - started };
    }
  }
  console.log("[cron/retention-lists]", JSON.stringify(results));
  const allOk = Object.values(results).every((r) => r.ok);
  return NextResponse.json({ ranAt: new Date().toISOString(), results }, { status: allOk ? 200 : 500 });
}
