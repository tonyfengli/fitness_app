/**
 * Retention history for the Chief (gym__retention_history). Read-only; logic in ~/lib/retention-history.
 * GET /api/agent/retention-history?view=at-risk[&weeks=16]   the at-risk list week by week
 * GET /api/agent/retention-history?view=member&memberId=123  one member's attendance, habit, flags and outreach
 * GET /api/agent/retention-history?view=lost                 every lost member's last months, and the patterns
 * GET /api/agent/retention-history?view=classes              class slots month by month, weekly totals
 * GET /api/agent/retention-history?view=trials               trial visits by slot, and who then joined
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { atRiskHistory, classHistory, lostLifecycles, memberLifecycle, trialHistory } from "~/lib/retention-history";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const q = request.nextUrl.searchParams;
  const view = q.get("view") ?? "at-risk";
  try {
    const meta = { _meta: { generatedAt: new Date().toISOString() } };
    switch (view) {
      case "at-risk":
        return NextResponse.json({ ...(await atRiskHistory(Math.min(26, Math.max(2, Number(q.get("weeks")) || 16)))), ...meta });
      case "member": {
        const memberId = q.get("memberId")?.trim();
        if (!memberId || !/^\d+$/.test(memberId)) return NextResponse.json({ error: "memberId (a GymMaster member number) is required" }, { status: 400 });
        return NextResponse.json({ ...(await memberLifecycle(memberId)), ...meta });
      }
      case "lost":
        return NextResponse.json({ ...(await lostLifecycles()), ...meta });
      case "classes":
        return NextResponse.json({ ...(await classHistory()), ...meta });
      case "trials":
        return NextResponse.json({ ...(await trialHistory()), ...meta });
      default:
        return NextResponse.json({ error: "view must be at-risk, member, lost, classes or trials" }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[agent/retention-history] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
