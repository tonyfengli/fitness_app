/**
 * The monthly P&L for the Chief (read-only)
 * GET /api/agent/pnl?year=2026                  every saved month: revenue, expenses, net income, margin
 * GET /api/agent/pnl?month=2026-11              one month line by line, against the month before and the usual
 * GET /api/agent/pnl?month=2026-11&accounts=1   plus the QuickBooks accounts behind the lines (live)
 *
 * Year and month views read the saved months the P&L tab shows. See ~/lib/pnl-report.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { pnlAccounts, pnlMonth, pnlYear } from "~/lib/pnl-report";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const meta = {
    generatedAt: new Date().toISOString(),
    source: "Saved P&L months (the dashboard's P&L tab): Stripe charges net of refunds + QuickBooks other income, less QuickBooks expenses and Stripe fees",
  };
  const month = params.get("month");

  try {
    if (!month) {
      const year = parseInt(params.get("year") ?? String(new Date().getFullYear()), 10);
      return NextResponse.json({ status: "ok", view: "year", ...(await pnlYear(year)), _meta: meta });
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
    const data = await pnlMonth(month);
    if (!data) return NextResponse.json({ status: "not_found", message: `No P&L is saved for ${month}. A month appears once it has been refreshed on the dashboard's P&L tab.`, _meta: meta });

    let accounts: Awaited<ReturnType<typeof pnlAccounts>> | undefined;
    let accountsNote: string | null = null;
    if (params.get("accounts") === "1") {
      accounts = await pnlAccounts(month);
      if (!accounts) accountsNote = "QuickBooks did not answer (not connected, or the login needs renewing on the dashboard's P&L tab), so the account lines are missing.";
    }
    return NextResponse.json({ status: "ok", view: "month", ...data, accounts: accounts ?? null, accountsNote, _meta: meta });
  } catch (err) {
    console.error("[API /agent/pnl] Error:", err);
    return NextResponse.json({ error: "Failed to read the P&L", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
