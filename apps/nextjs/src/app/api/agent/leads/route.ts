/**
 * Lead follow-up from Kilo, for G1 Bot's gym__lead_followup tool (read-only)
 * GET /api/agent/leads?view=summary|waiting|new|appointments|activity|story|brief
 *     &date=YYYY-MM-DD (default today, Pacific) &person=<staff name> &lead=<name, phone or Kilo id>
 *
 * Returns { status, view, date, text, data }: `text` is the finished answer (the tool relays it),
 * `data` the same facts as JSON. Logic in ~/lib/kilo-leads; plan in docs/LEAD-FOLLOWUP-PLAN.md.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { leadFollowUp, oldestActivityDay, VIEWS, type View } from "~/lib/kilo-leads";
import { ptDay } from "~/lib/kilo-leads-core";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const p = request.nextUrl.searchParams;
  const view = (p.get("view") ?? "summary") as View;
  if (!VIEWS.includes(view)) {
    return NextResponse.json({ error: `Unknown view "${view}". Use one of: ${VIEWS.join(", ")}.` }, { status: 400 });
  }
  const date = p.get("date") ?? undefined;
  if (date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    if (date > ptDay(Date.now())) return NextResponse.json({ error: "date is in the future" }, { status: 400 });
    if ((view === "activity" || view === "summary" || view === "brief") && date < oldestActivityDay()) {
      return NextResponse.json({ error: `Activity goes back to ${oldestActivityDay()} only. For older days use Kilo's agent report.` }, { status: 400 });
    }
  }

  try {
    const answer = await leadFollowUp({ view, date, person: p.get("person") ?? undefined, lead: p.get("lead") ?? undefined });
    return NextResponse.json({ status: "ok", ...answer, _meta: { generatedAt: new Date().toISOString(), source: "kilo" } });
  } catch (err) {
    console.error("[API /agent/leads] Error:", err);
    return NextResponse.json(
      { error: "Failed to read Kilo", message: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 },
    );
  }
}
