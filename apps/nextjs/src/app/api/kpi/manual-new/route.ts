/**
 * Manual additions for the KPI Membership Overview
 * GET /api/kpi/manual-new?year=2026 - Members counted as new by hand
 * POST /api/kpi/manual-new - { memberId, memberName, month, year } count as new in that month
 * DELETE /api/kpi/manual-new?memberId=123&month=11&year=2026 - undo
 *
 * For someone who pays but whom the automatic rule misses (new = paid this month, not
 * last month), e.g. excluded when they first paid a token amount. Stored as
 * kpi_member_override rows of type "mark_new" (reason holds the member's name). Saved
 * immediately, independent of the month's snapshot save. It only takes effect in a
 * month the member paid and isn't already in the total (see deriveMonths).
 */

import { and, eq } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiMemberOverride } from "@acme/db/schema";
import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const year = request.nextUrl.searchParams.get("year");
  try {
    const rows = await db
      .select()
      .from(KpiMemberOverride)
      .where(
        year
          ? and(eq(KpiMemberOverride.overrideType, "mark_new"), eq(KpiMemberOverride.year, Number(year)))
          : eq(KpiMemberOverride.overrideType, "mark_new")
      );
    return NextResponse.json({
      manualNew: rows.map((r) => ({ memberId: r.memberId, name: r.reason || `Member ${r.memberId}`, month: r.month, year: r.year })),
    });
  } catch (error) {
    console.error("[API /kpi/manual-new] GET error:", error);
    return NextResponse.json({ error: "Failed to load manual additions" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const memberId = String(body?.memberId ?? "").trim();
  const memberName = String(body?.memberName ?? "").trim();
  const month = Number(body?.month);
  const year = Number(body?.year);
  if (!memberId || !memberName || !(month >= 1 && month <= 12) || !year) {
    return NextResponse.json({ error: "memberId, memberName, month (1-12) and year are required" }, { status: 400 });
  }

  try {
    await db
      .insert(KpiMemberOverride)
      .values({ memberId, month, year, overrideType: "mark_new", reason: memberName })
      .onConflictDoNothing();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[API /kpi/manual-new] POST error:", error);
    return NextResponse.json({ error: "Failed to add member" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const memberId = params.get("memberId");
  const month = Number(params.get("month"));
  const year = Number(params.get("year"));
  if (!memberId || !month || !year) {
    return NextResponse.json({ error: "memberId, month and year are required" }, { status: 400 });
  }

  try {
    await db
      .delete(KpiMemberOverride)
      .where(
        and(
          eq(KpiMemberOverride.memberId, memberId),
          eq(KpiMemberOverride.month, month),
          eq(KpiMemberOverride.year, year),
          eq(KpiMemberOverride.overrideType, "mark_new")
        )
      );
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[API /kpi/manual-new] DELETE error:", error);
    return NextResponse.json({ error: "Failed to undo manual addition" }, { status: 500 });
  }
}
