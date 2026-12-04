/**
 * Billed (GymMaster) against Charged (Stripe), for the Chief (read-only)
 * GET /api/agent/reconciliation?year=2026      each saved month of the P&L table: billed, charged, gap, status
 * GET /api/agent/reconciliation?month=2026-11  why that month's gap exists, payment by payment
 *
 * The year view reads the saved P&L months (what the dashboard's P&L tab shows). The month
 * view is live and pairs every payment with a Stripe charge: see ~/lib/revenue-gap.
 */

import { asc, eq } from "@acme/db";
import { db } from "@acme/db/client";
import { PnlMonthlySnapshot } from "@acme/db/schema";
import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { explainMonthGap, gymToday } from "~/lib/revenue-gap";
import type { MonthlyReconciliation } from "~/lib/revenue-reconciliation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const round = (n: number) => Math.round(n * 100) / 100;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const today = gymToday();
  const meta = { generatedAt: new Date().toISOString(), source: "GymMaster payments (report 103, both accounts during the move) against Stripe charges, G1 Fitness account" };
  const month = params.get("month");

  try {
    if (month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
      if (month > today.slice(0, 7)) return NextResponse.json({ status: "not_found", message: `${month} has not started.`, _meta: meta });
      return NextResponse.json({ status: "ok", view: "month", ...(await explainMonthGap(month)), _meta: meta });
    }

    const year = parseInt(params.get("year") ?? today.slice(0, 4), 10);
    const rows = await db.select().from(PnlMonthlySnapshot).where(eq(PnlMonthlySnapshot.year, year)).orderBy(asc(PnlMonthlySnapshot.month));
    const months = rows.map((r) => {
      const m = r.data as unknown as MonthlyReconciliation;
      const billed = round(m.gymMaster.gross - m.gymMaster.refunds);
      const charged = round(m.stripe.gross - m.stripe.refunds);
      const gap = round(charged - billed);
      const inProgress = m.month === today.slice(0, 7);
      return {
        month: m.month,
        billed,
        charged,
        gap,
        stripeFees: round(m.stripe.fees),
        payouts: round(m.payouts),
        agrees: !inProgress && Math.abs(gap) < 5,
        status: inProgress ? "month in progress" : Math.abs(gap) < 5 ? "agrees" : gap > 0 ? "charged more than billed" : "billed more than charged",
        saved: r.status,
        refreshedAt: r.refreshedAt,
      };
    });
    return NextResponse.json({ status: "ok", view: "year", year, months, open: months.filter((m) => !m.agrees && m.status !== "month in progress").map((m) => m.month), _meta: meta });
  } catch (err) {
    console.error("[API /agent/reconciliation] Error:", err);
    return NextResponse.json({ error: "Failed to read the reconciliation", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
