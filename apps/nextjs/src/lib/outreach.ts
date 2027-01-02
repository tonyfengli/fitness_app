/**
 * The retention record (retention_event): writing one line of it, and the checks on an outreach a
 * founder reports to an assistant. Read by the Retention tab and the outreach look-up.
 */

import { sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";

import { computeAtRisk } from "./at-risk";
import { getLiveRoster } from "./live-roster";
import { pacificToday } from "./member-billing";

export const EVENT_TYPES = ["flagged_at_risk", "outreach_sent", "returned", "churned", "onboarded", "milestone_celebrated"] as const;
export const OUTCOMES = ["reached", "no_answer", "voicemail", "texted", "emailed"] as const;
export const CONTEXTS = ["at_risk", "low_frequency", "new_members", "milestones"] as const;

export interface RetentionEvent {
  memberId: string;
  memberName: string;
  eventType: (typeof EVENT_TYPES)[number];
  eventDate?: string; // YYYY-MM-DD, defaults to today
  atRiskTier?: string;
  daysGone?: number;
  monthlyRevenue?: number;
  outreachMethod?: "sms" | "email" | "phone" | "in_person";
  outreachMessage?: string;
  notes?: string;
  createdBy?: string;
  // Save Calls logging
  outcome?: (typeof OUTCOMES)[number];
  context?: (typeof CONTEXTS)[number];
  milestone?: number; // milestone_celebrated: class count (25, 50, 60, ...)
  followUpOn?: string; // YYYY-MM-DD: when the member should come back to the list
}

/** Why an outreach wasn't saved. Its words are passed on. */
export class OutreachRefused extends Error {}

type Outreach = Pick<RetentionEvent, "outcome" | "notes" | "followUpOn" | "outreachMessage" | "context"> & { memberId: string; outreachMethod: NonNullable<RetentionEvent["outreachMethod"]>; eventDate?: string };

/**
 * An outreach a founder reported, ready for `saveOutreach`: to a current member, or one on the last
 * finalized list whose plan has ended (they can still owe a bill), on a day that has come. The member's name and revenue come from the member list and the founder's name from their
 * login, never from what an assistant typed.
 */
export async function checkedOutreach(said: Outreach, by: string): Promise<RetentionEvent> {
  const today = pacificToday();
  const eventDate = said.eventDate ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate > today) throw new OutreachRefused("The outreach date must be today or earlier (YYYY-MM-DD).");
  const roster = await getLiveRoster();
  const isMeant = (m: { memberId: string }) => m.memberId === said.memberId;
  const member = roster?.members.find(isMeant) ?? roster?.finalized.find((m) => isMeant(m) && !roster.off.has(m.memberId));
  if (!member) throw new OutreachRefused(`Member #${said.memberId} is not on the current member list, so nothing was saved.`);
  // Where the member stood when the founder reached out, when the at-risk list can say
  const atRisk = (await computeAtRisk().catch(() => null))?.members.find((m) => m.memberId === member.memberId);
  return {
    ...said,
    eventType: "outreach_sent",
    eventDate,
    memberId: member.memberId,
    memberName: member.name,
    monthlyRevenue: member.revenue,
    createdBy: by,
    atRiskTier: atRisk?.statusTier,
    daysGone: atRisk?.daysGone,
    context: said.context ?? (atRisk ? "at_risk" : undefined),
  };
}

export interface SavedEvent {
  id: unknown;
  memberId: unknown;
  eventType: unknown;
  eventDate: unknown;
  memberName: unknown;
  outreachMethod: unknown;
  outcome: unknown;
  followUpOn: unknown;
  notes: unknown;
  createdBy: unknown;
}

/** Add one line to the record */
export const saveRetentionEvent = (e: RetentionEvent) => insertEvent(db, e);

/** Add an outreach a founder reported, unless they already reported the same one. Of two at the same moment only one is saved. */
export async function saveOutreach(e: RetentionEvent): Promise<SavedEvent> {
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`outreach:${e.memberId}`}))`);
    const same = await tx.execute(sql`
      SELECT id FROM retention_event
      WHERE member_id = ${e.memberId} AND event_type = 'outreach_sent' AND event_date = ${e.eventDate}::date
        AND outreach_method = ${e.outreachMethod} AND coalesce(outcome, '') = ${e.outcome ?? ""} AND created_by = ${e.createdBy}
      LIMIT 1`);
    if (same.rows.length) throw new OutreachRefused(`Already on record: ${e.createdBy} logged this same outreach to ${e.memberName} on ${e.eventDate}. Nothing new was saved.`);
    return insertEvent(tx, e);
  });
}

async function insertEvent(to: Pick<typeof db, "execute">, e: RetentionEvent): Promise<SavedEvent> {
  const result = await to.execute(sql`
    INSERT INTO retention_event (
      member_id, member_name, event_type, event_date, at_risk_tier, days_gone, monthly_revenue,
      outreach_method, outreach_message, outcome, context, milestone, follow_up_on, notes, created_by
    ) VALUES (
      ${e.memberId},
      ${e.memberName},
      ${e.eventType}::retention_event_type,
      ${e.eventDate || new Date().toISOString().split("T")[0]}::date,
      ${e.atRiskTier || null},
      ${e.daysGone || null},
      ${e.monthlyRevenue || null},
      ${e.outreachMethod || null},
      ${e.outreachMessage || null},
      ${e.outcome || null},
      ${e.context || null},
      ${e.milestone ?? null},
      ${e.followUpOn || null}::date,
      ${e.notes || null},
      ${e.createdBy || "agent"}
    )
    RETURNING id, member_id, member_name, event_type, event_date, outreach_method, outcome, follow_up_on, notes, created_by
  `);
  const row = result.rows[0]!;
  return {
    id: row.id,
    memberId: row.member_id,
    eventType: row.event_type,
    eventDate: row.event_date,
    memberName: row.member_name,
    outreachMethod: row.outreach_method,
    outcome: row.outcome,
    followUpOn: row.follow_up_on,
    notes: row.notes,
    createdBy: row.created_by,
  };
}
