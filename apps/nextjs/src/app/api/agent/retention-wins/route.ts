/**
 * Retention Wins API for OpenClaw Retention Specialist
 * GET /api/agent/retention-wins?startMonth=1&endMonth=9&year=2026
 *
 * Returns each stretch a member spent flagged at risk and how it ended: came back, left, or
 * still at risk. A member flagged twice counts twice.
 * Tracks retention wins to measure intervention effectiveness.
 */

import { sql } from "@acme/db";
import { db } from "@acme/db/client";
import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { lostMembers } from "~/lib/retention-history";

export const dynamic = "force-dynamic";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

interface RetentionWin {
  memberId: string;
  memberName: string;
  flaggedDate: string;
  returnedDate: string;
  daysToReturn: number;
  atRiskTier: string | null;
  monthlyRevenue: number | null;
  outreachSent: boolean;
}

interface RetentionLoss {
  memberId: string;
  memberName: string;
  flaggedDate: string;
  churnedDate: string;
  daysToChurn: number;
  atRiskTier: string | null;
  monthlyRevenue: number | null;
  outreachSent: boolean;
}

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const searchParams = request.nextUrl.searchParams;
  const startMonthStr = searchParams.get("startMonth");
  const endMonthStr = searchParams.get("endMonth");
  const yearStr = searchParams.get("year");

  const now = new Date();
  const year = yearStr ? parseInt(yearStr, 10) : now.getFullYear();
  const startMonth = startMonthStr ? parseInt(startMonthStr, 10) : 1;
  const endMonth = endMonthStr ? parseInt(endMonthStr, 10) : now.getMonth() + 1;

  // Validate months
  if (startMonth < 1 || startMonth > 12 || endMonth < 1 || endMonth > 12) {
    return NextResponse.json(
      { error: "Invalid month. Must be 1-12." },
      { status: 400 }
    );
  }

  const startDate = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  // The month's real last day: "-31" is not a date in a 30-day month and the query failed
  const endDate = `${year}-${String(endMonth).padStart(2, "0")}-${new Date(Date.UTC(year, endMonth, 0)).getUTCDate()}`;

  try {
    // Get all retention events in the date range
    const events = await db.execute(sql`
      SELECT
        member_id,
        member_name,
        event_type,
        event_date,
        at_risk_tier,
        days_gone,
        monthly_revenue,
        outreach_method,
        notes
      FROM retention_event
      WHERE event_date >= ${startDate}::date
        AND event_date <= ${endDate}::date
      ORDER BY member_id, event_date, created_at
    `);

    const lostList = await lostMembers();

    // Group events by member
    const memberEvents = new Map<string, Array<{
      eventType: string;
      eventDate: string;
      atRiskTier: string | null;
      monthlyRevenue: number | null;
      outreachMethod: string | null;
      memberName: string;
    }>>();

    for (const row of events.rows) {
      const memberId = String(row.member_id);
      if (!memberEvents.has(memberId)) {
        memberEvents.set(memberId, []);
      }
      memberEvents.get(memberId)!.push({
        eventType: String(row.event_type),
        eventDate: row.event_date instanceof Date ? row.event_date.toISOString().slice(0, 10) : String(row.event_date),
        atRiskTier: row.at_risk_tier ? String(row.at_risk_tier) : null,
        monthlyRevenue: row.monthly_revenue ? Number(row.monthly_revenue) : null,
        outreachMethod: row.outreach_method ? String(row.outreach_method) : null,
        memberName: String(row.member_name),
      });
    }

    // Analyze each member's journey
    const wins: RetentionWin[] = [];
    const losses: RetentionLoss[] = [];
    const stillAtRisk: Array<{
      memberId: string;
      memberName: string;
      flaggedDate: string;
      daysSinceFlagged: number;
      atRiskTier: string | null;
      monthlyRevenue: number | null;
      outreachSent: boolean;
    }> = [];

    // One episode per stretch at risk: it opens at a flag and closes at the next return or loss.
    // A member flagged, back, and flagged again has two episodes (the old rule kept only the last
    // flag, so an earlier return was dropped). Outreach counts for the episode it falls in.
    const day = (d: string) => d.slice(0, 10);
    const daysApart = (from: string, to: string) => Math.max(0, Math.round((Date.parse(day(to)) - Date.parse(day(from))) / 864e5));
    const today = now.toISOString().slice(0, 10);
    for (const [memberId, events] of memberEvents) {
      let open: { flag: (typeof events)[number]; outreachSent: boolean } | null = null;
      const facts = () => ({ memberId, memberName: open!.flag.memberName, flaggedDate: day(open!.flag.eventDate), atRiskTier: open!.flag.atRiskTier, monthlyRevenue: open!.flag.monthlyRevenue, outreachSent: open!.outreachSent });
      for (const e of events) {
        if (e.eventType === "flagged_at_risk") {
          open ??= { flag: e, outreachSent: false }; // a second flag with no outcome between is the same stretch
        } else if (!open) {
          continue;
        } else if (e.eventType === "outreach_sent") {
          open.outreachSent = true;
        } else if (e.eventType === "returned") {
          wins.push({ ...facts(), returnedDate: day(e.eventDate), daysToReturn: daysApart(open.flag.eventDate, e.eventDate) });
          open = null;
        } else if (e.eventType === "churned") {
          losses.push({ ...facts(), churnedDate: day(e.eventDate), daysToChurn: daysApart(open.flag.eventDate, e.eventDate) });
          open = null;
        }
      }
      if (!open) continue;
      // Still open: a loss when the Overview counted them lost in the flag's month or later
      // (the board sync writes no "churned" row until the month is finalized and the card closes)
      const lost = lostList.find((l) => l.memberId === memberId && l.month >= day(open!.flag.eventDate).slice(0, 7));
      if (lost) {
        const [y, m] = lost.month.split("-").map(Number) as [number, number];
        const end = `${lost.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
        losses.push({ ...facts(), churnedDate: end, daysToChurn: daysApart(open.flag.eventDate, end) });
      } else {
        stillAtRisk.push({ ...facts(), daysSinceFlagged: daysApart(open.flag.eventDate, today) });
      }
    }

    // Calculate summary statistics
    const totalFlagged = wins.length + losses.length + stillAtRisk.length; // stretches at risk, not people
    const winRate = totalFlagged > 0
      ? Math.round((wins.length / totalFlagged) * 10000) / 100
      : 0;

    const revenueSaved = wins.reduce(
      (sum, w) => sum + (w.monthlyRevenue || 0), 0
    );
    const revenueLost = losses.reduce(
      (sum, l) => sum + (l.monthlyRevenue || 0), 0
    );
    const revenueAtRisk = stillAtRisk.reduce(
      (sum, s) => sum + (s.monthlyRevenue || 0), 0
    );

    // Outreach effectiveness
    const winsWithOutreach = wins.filter(w => w.outreachSent).length;
    const lossesWithOutreach = losses.filter(l => l.outreachSent).length;
    const outreachWinRate = (winsWithOutreach + lossesWithOutreach) > 0
      ? Math.round((winsWithOutreach / (winsWithOutreach + lossesWithOutreach)) * 10000) / 100
      : 0;

    return NextResponse.json({
      status: "success",
      year,
      startMonth,
      endMonth,
      period: `${MONTH_NAMES[startMonth - 1]} - ${MONTH_NAMES[endMonth - 1]} ${year}`,

      summary: {
        totalFlagged,
        wins: wins.length,
        losses: losses.length,
        stillAtRisk: stillAtRisk.length,
        winRate,
        revenueSaved: Math.round(revenueSaved * 100) / 100,
        revenueLost: Math.round(revenueLost * 100) / 100,
        revenueAtRisk: Math.round(revenueAtRisk * 100) / 100,
        outreach: {
          winsWithOutreach,
          lossesWithOutreach,
          outreachWinRate,
        },
      },

      wins,
      losses,
      stillAtRisk,

      _meta: {
        generatedAt: new Date().toISOString(),
        dataSource: "supabase",
      },
    });
  } catch (error) {
    console.error("[API /agent/retention-wins] Error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";

    return NextResponse.json(
      { error: `Failed to fetch retention wins: ${message}` },
      { status: 500 }
    );
  }
}
