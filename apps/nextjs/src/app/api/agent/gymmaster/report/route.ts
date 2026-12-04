/**
 * Raw GymMaster report rows for the Chief (read-only, new account, Anaheim)
 * GET /api/agent/gymmaster/report                              the reports that can be read
 * GET /api/agent/gymmaster/report?reportId=318&start=YYYY-MM-DD&end=YYYY-MM-DD[&memberId=12345][&limit=100]
 *
 * Default range: the last 30 days. Guard rails and the report list live in ~/lib/gymmaster-raw.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { MAX_ROWS, RAW_REPORTS, readRawReport } from "~/lib/gymmaster-raw";
import { pacificToday } from "~/lib/member-billing";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

function addDays(date: string, days: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const catalog = () => Object.entries(RAW_REPORTS).map(([id, r]) => ({ reportId: Number(id), ...r }));

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const meta = { generatedAt: new Date().toISOString(), source: "New GymMaster account, Anaheim members only. Raw rows, contact details removed." };
  const idText = params.get("reportId");
  if (!idText) return NextResponse.json({ status: "catalog", reports: catalog(), maxRows: MAX_ROWS, _meta: meta });

  const reportId = Number(idText);
  const known = RAW_REPORTS[reportId];
  if (!known) return NextResponse.json({ status: "not_allowed", message: `Report ${idText} is not on the list.`, reports: catalog(), _meta: meta });

  const today = pacificToday();
  const end = isoDate(params.get("end")) ?? today;
  const start = isoDate(params.get("start")) ?? addDays(end, -30);
  if (start > end) return NextResponse.json({ error: "start must be on or before end" }, { status: 400 });
  const memberId = params.get("memberId")?.trim() || undefined;
  if (memberId && !/^\d+$/.test(memberId)) return NextResponse.json({ error: "memberId must be a member number" }, { status: 400 });
  const limit = parseInt(params.get("limit") ?? "100", 10) || 100;

  try {
    const data = await readRawReport(reportId, start, end, memberId, limit);
    return NextResponse.json({ status: "ok", reportId, name: known.name, holds: known.holds, caution: known.caution ?? null, range: { start, end }, memberId: memberId ?? null, ...data, _meta: meta });
  } catch (err) {
    console.error("[API /agent/gymmaster/report] Error:", err);
    return NextResponse.json({ error: "Failed to read the report", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
