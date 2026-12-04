/**
 * From Stripe charges to the bank, for the Chief (read-only)
 * GET /api/agent/payouts?month=2026-09   why what Stripe charged in the month and what it paid out differ
 *
 * Live from Stripe (the G1 Fitness account). See ~/lib/stripe-payouts.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { chargesToBank } from "~/lib/stripe-payouts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Los_Angeles" });
  const month = request.nextUrl.searchParams.get("month") ?? today.slice(0, 7);
  const meta = { generatedAt: new Date().toISOString(), source: "Stripe, live (G1 Fitness account): balance movements and payouts" };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
  if (month > today.slice(0, 7)) return NextResponse.json({ status: "not_found", message: `${month} has not started.`, _meta: meta });

  try {
    return NextResponse.json({ status: "ok", ...(await chargesToBank(month)), _meta: meta });
  } catch (err) {
    console.error("[API /agent/payouts] Error:", err);
    return NextResponse.json({ error: "Failed to read Stripe payouts", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
