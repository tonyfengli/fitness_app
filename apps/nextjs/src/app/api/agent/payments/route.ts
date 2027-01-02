/**
 * The Payments tab on /kpi (Retention)
 * GET /api/agent/payments
 *
 * One row per person: everybody on the last finalized list, and below it whoever isn't on it and has signed up or paid, each
 * with what the charges of three months say, a label and a story. Built in lib/payments/rows.ts by the one payments rule
 * (lib/payments/rules.ts), which the sales list, Grok and the morning brief go by too.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { byHand, isOutdated } from "~/lib/payments/by-hand";
import { getPayments } from "~/lib/payments/rows";
import { savedOrLive } from "~/lib/saved-list";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  // Answered from the saved copy, unless it is stale, a founder has set something by hand since, or the request asks for a live build
  return savedOrLive(request, "payments", buildLive, isOutdated);
}

async function buildLive(): Promise<NextResponse> {
  try {
    const setByHand = await byHand(); // read first: what is set during the build may not be in it
    const payments = await getPayments();
    if (!payments) {
      return NextResponse.json({ status: "no_data", message: "No finalized KPI snapshot found. Please finalize a month first.", members: [] });
    }
    const { roster, months, rows } = payments;
    return NextResponse.json({
      status: "ok",
      members: rows,
      _meta: {
        generatedAt: new Date().toISOString(),
        snapshotMonth: roster.month,
        snapshotYear: roster.year,
        live: roster.live,
        ledgerMonths: months,
        byHand: setByHand,
      },
    });
  } catch (err) {
    console.error("[API /agent/payments] Error:", err);
    return NextResponse.json({ error: "Failed to load payments", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
