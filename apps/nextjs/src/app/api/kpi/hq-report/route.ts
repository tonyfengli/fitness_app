/**
 * Months for the KPI dashboard's "For Elev8 HQ" tab
 * GET /api/kpi/hq-report - every saved month, with the Overview's numbers
 *
 * Read from the saved snapshots through getDerivedKpi, the same calculation the Overview
 * and /api/agent/monthly-summary use, so the HQ report agrees with a finalized month.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { getDerivedKpi } from "~/lib/kpi-derived";
import { hqReportMonth } from "~/lib/kpi-hq-report";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  try {
    const { months, gaps } = await getDerivedKpi();
    return NextResponse.json({ months: months.map(hqReportMonth), gaps });
  } catch (error) {
    console.error("[API /kpi/hq-report] GET error:", error);
    return NextResponse.json({ error: "Failed to load the saved months" }, { status: 500 });
  }
}
