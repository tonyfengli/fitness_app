/**
 * Retention Event API for OpenClaw Retention Specialist
 *
 * POST /api/agent/retention-event - Log a retention event
 * GET /api/agent/retention-event?memberId=123 - Get events for a member
 *   (optional filters, combinable: memberId, eventType, context; limit)
 *
 * Used to track retention activities: flagging at-risk, sending outreach,
 * recording returns and churns, onboarding new members and celebrating milestones.
 * Save Calls fields (outcome, context, milestone, followUpOn) are optional.
 *
 * POST is for a signed-in founder (the dashboard), or the Chief with X-TEAM-AGENT-KEY acting
 * for the founder who told it about an outreach (actorSlackUserId). The Chief may only log
 * outreach_sent, only for a current member, and the record carries the founder's name and
 * the member's name from the member list, never what the model typed. The same outreach
 * reported twice is refused (409).
 * GET also takes since=YYYY-MM-DD (events on or after that day).
 */

import { sql, type SQL } from "@acme/db";
import { db } from "@acme/db/client";
import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import type { RetentionEvent } from "~/lib/outreach";
import { checkedOutreach, CONTEXTS, EVENT_TYPES, OUTCOMES, OutreachRefused, saveOutreach, saveRetentionEvent } from "~/lib/outreach";
import { resolveWriter } from "~/lib/team/auth";

export const dynamic = "force-dynamic";

/** actorSlackUserId: the founder the Chief is logging for */
type RetentionEventInput = RetentionEvent & { actorSlackUserId?: string };

export async function POST(request: NextRequest) {
  let body: RetentionEventInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const writer = await resolveWriter(request, body.actorSlackUserId);
  if (writer instanceof NextResponse) return writer;

  try {
    if (writer.via === "agent") {
      // The Chief logs what a founder reports: an outreach to a current member, nothing else
      if (body.eventType !== "outreach_sent") return NextResponse.json({ reason: "G1 Bot can only log an outreach." }, { status: 403 });
      if (!body.outreachMethod) return NextResponse.json({ error: "outreachMethod is required (phone, sms, email or in_person)" }, { status: 400 });
      body = await checkedOutreach({ ...body, memberId: String(body.memberId), outreachMethod: body.outreachMethod, eventDate: body.eventDate || undefined }, writer.name);
    }

    // Validate required fields
    if (!body.memberId || !body.memberName || !body.eventType) {
      return NextResponse.json(
        { error: "memberId, memberName, and eventType are required" },
        { status: 400 }
      );
    }

    if (!EVENT_TYPES.includes(body.eventType)) {
      return NextResponse.json(
        { error: `eventType must be one of: ${EVENT_TYPES.join(", ")}` },
        { status: 400 }
      );
    }
    if (body.outcome && !OUTCOMES.includes(body.outcome)) {
      return NextResponse.json({ error: `outcome must be one of: ${OUTCOMES.join(", ")}` }, { status: 400 });
    }
    if (body.context && !CONTEXTS.includes(body.context)) {
      return NextResponse.json({ error: `context must be one of: ${CONTEXTS.join(", ")}` }, { status: 400 });
    }
    if (body.eventType === "milestone_celebrated" && !Number.isInteger(body.milestone)) {
      return NextResponse.json({ error: "milestone (class count) is required for milestone_celebrated" }, { status: 400 });
    }
    if (body.followUpOn && !/^\d{4}-\d{2}-\d{2}$/.test(body.followUpOn)) {
      return NextResponse.json({ error: "followUpOn must be YYYY-MM-DD" }, { status: 400 });
    }

    const event = await (writer.via === "agent" ? saveOutreach(body) : saveRetentionEvent(body));

    return NextResponse.json({
      status: "success",
      message: `Retention event logged: ${body.eventType} for ${body.memberName}`,
      event,
    });
  } catch (error) {
    if (error instanceof OutreachRefused) return NextResponse.json({ reason: error.message }, { status: 409 });
    console.error("[API /agent/retention-event POST] Error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";

    return NextResponse.json(
      { error: `Failed to log retention event: ${message}` },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const searchParams = request.nextUrl.searchParams;
  const memberId = searchParams.get("memberId");
  const eventType = searchParams.get("eventType");
  const context = searchParams.get("context");
  const since = searchParams.get("since");
  const limit = Math.min(parseInt(searchParams.get("limit") || "50") || 50, 500);
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return NextResponse.json({ error: "since must be YYYY-MM-DD" }, { status: 400 });

  try {
    const conditions: SQL[] = [];
    if (memberId) conditions.push(sql`member_id = ${memberId}`);
    if (eventType) conditions.push(sql`event_type = ${eventType}::retention_event_type`);
    if (context) conditions.push(sql`context = ${context}`);
    if (since) conditions.push(sql`event_date >= ${since}::date`);
    const where = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;

    const query = sql`
      SELECT
        id,
        member_id,
        member_name,
        event_type,
        event_date,
        at_risk_tier,
        days_gone,
        monthly_revenue,
        outreach_method,
        outreach_message,
        outcome,
        context,
        milestone,
        follow_up_on,
        notes,
        created_by,
        created_at
      FROM retention_event
      ${where}
      ORDER BY event_date DESC, created_at DESC
      LIMIT ${limit}
    `;

    const result = await db.execute(query);

    const events = result.rows.map(row => ({
      id: row.id,
      memberId: row.member_id,
      memberName: row.member_name,
      eventType: row.event_type,
      eventDate: row.event_date,
      atRiskTier: row.at_risk_tier,
      daysGone: row.days_gone,
      monthlyRevenue: row.monthly_revenue ? Number(row.monthly_revenue) : null,
      outreachMethod: row.outreach_method,
      outreachMessage: row.outreach_message,
      outcome: row.outcome,
      context: row.context,
      milestone: row.milestone,
      followUpOn: row.follow_up_on,
      notes: row.notes,
      createdBy: row.created_by,
      createdAt: row.created_at,
    }));

    return NextResponse.json({
      status: "success",
      count: events.length,
      events,
      _meta: {
        generatedAt: new Date().toISOString(),
        filters: { memberId, eventType, context, since, limit },
      },
    });
  } catch (error) {
    console.error("[API /agent/retention-event GET] Error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";

    return NextResponse.json(
      { error: `Failed to fetch retention events: ${message}` },
      { status: 500 }
    );
  }
}
