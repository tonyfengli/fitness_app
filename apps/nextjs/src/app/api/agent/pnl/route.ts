/**
 * The monthly P&L for the Chief (read-only)
 * GET /api/agent/pnl?year=2026                  every saved month: revenue, expenses, net income, margin
 * GET /api/agent/pnl?month=2026-11              one month line by line, against the month before and the usual
 * GET /api/agent/pnl?month=2026-11&accounts=1   plus the QuickBooks accounts behind the lines (live)
 * GET /api/agent/pnl?month=2026-11&transactions=1[&account=utilit][&vendor=edison]
 * GET /api/agent/pnl?year=2026&transactions=1&vendor=edison
 *                                               the QuickBooks transactions behind the lines (live)
 *
 * Year and month views read the saved months the P&L tab shows. See ~/lib/pnl-report.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { pnlAccounts, pnlMonth, pnlTransactions, pnlYear } from "~/lib/pnl-report";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const QB_DOWN = "QuickBooks did not answer (not connected, or the login needs renewing on the dashboard's P&L tab).";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const meta = {
    generatedAt: new Date().toISOString(),
    source: "Saved P&L months (the dashboard's P&L tab): Stripe charges net of refunds + QuickBooks other income, less QuickBooks expenses and Stripe fees",
  };
  const month = params.get("month");
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Los_Angeles" });
  const year = parseInt(params.get("year") ?? today.slice(0, 4), 10);

  try {
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

    if (params.get("transactions") === "1") {
      let start = `${year}-01-01`;
      let end = year === Number(today.slice(0, 4)) ? today : `${year}-12-31`;
      if (month) {
        const [y, m] = month.split("-").map(Number) as [number, number];
        start = `${month}-01`;
        end = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
      }
      const data = await pnlTransactions(start, end, params.get("account")?.trim() || undefined, params.get("vendor")?.trim() || undefined);
      const qbMeta = { ...meta, source: "QuickBooks, live: the Profit and Loss Detail report" };
      if (!data) return NextResponse.json({ status: "unavailable", message: `${QB_DOWN} The transactions cannot be read right now.`, _meta: qbMeta });
      return NextResponse.json({ status: "ok", view: "transactions", ...data, _meta: qbMeta });
    }

    if (!month) return NextResponse.json({ status: "ok", view: "year", ...(await pnlYear(year)), _meta: meta });

    const data = await pnlMonth(month);
    if (!data) return NextResponse.json({ status: "not_found", message: `No P&L is saved for ${month}. A month appears once it has been refreshed on the dashboard's P&L tab.`, _meta: meta });

    let accounts: Awaited<ReturnType<typeof pnlAccounts>> | undefined;
    let accountsNote: string | null = null;
    if (params.get("accounts") === "1") {
      accounts = await pnlAccounts(month);
      if (!accounts) accountsNote = `${QB_DOWN} The account lines are missing.`;
    }
    return NextResponse.json({ status: "ok", view: "month", ...data, accounts: accounts ?? null, accountsNote, _meta: meta });
  } catch (err) {
    console.error("[API /agent/pnl] Error:", err);
    return NextResponse.json({ error: "Failed to read the P&L", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
