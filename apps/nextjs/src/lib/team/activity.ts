/**
 * The shared activity record (team_activity_event): what the Chief of Staff recently sent to a
 * person or changed for them. Every conversation with the Chief starts without the others'
 * history, so this is where "her card" / "that task" gets resolved: the card or task it most
 * recently touched for the person asking.
 *
 * Record sends and changes only, never questions answered. recordActivity never throws: a
 * missing line must not fail the send or change it describes.
 */

import { and, desc, eq, gte, inArray, notInArray, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { TeamActivityEvent, TeamProfile } from "@acme/db/schema";

import { getGymBusinessId } from "../business";

export type ActivityKind =
  | "card_sent"
  | "card_send_started"
  | "card_send_failed"
  | "card_changed"
  | "card_change_started"
  | "card_change_failed"
  | "card_photo_shown"
  | "card_photo_decided"
  | "reminder_sent"
  | "task_created"
  | "task_updated"
  | "profile_updated"
  | "outreach_logged"
  | "member_list_changed"
  | "content_changed"
  | "deck_changed"
  | "lead_note_added"
  | "text_sent";

export interface ActivityInput {
  /** Who it was sent to or done for: a Slack user id, or a login when the Slack id isn't at hand */
  slackUserId?: string | null;
  userId?: string | null;
  kind: ActivityKind;
  subjectType: "card" | "task" | "profile" | "member" | "post" | "plan" | "lead" | "text" | "deck";
  subjectId: string;
  /** One readable line, past tense: "Sent Alex Kim's birthday card (2026-11-16)" */
  summary: string;
}

export async function recordActivity(input: ActivityInput | ActivityInput[]): Promise<void> {
  try {
    const items = Array.isArray(input) ? input : [input];
    if (!items.length) return;
    const businessId = await getGymBusinessId();
    const profiles = await db.select({ userId: TeamProfile.userId, slackUserId: TeamProfile.slackUserId }).from(TeamProfile).where(eq(TeamProfile.businessId, businessId));
    const rows = items.flatMap((i) => {
      const slackUserId = i.slackUserId ?? profiles.find((p) => p.userId === i.userId)?.slackUserId ?? null;
      if (!slackUserId) return []; // nobody to remember it for (a founder with no Slack yet)
      const userId = i.userId ?? profiles.find((p) => p.slackUserId === slackUserId)?.userId ?? null;
      return [{ businessId, slackUserId, userId, kind: i.kind, subjectType: i.subjectType, subjectId: i.subjectId, summary: i.summary.slice(0, 500) }];
    });
    if (rows.length) await db.insert(TeamActivityEvent).values(rows);
  } catch (err) {
    console.warn("[team/activity] not recorded:", err instanceof Error ? err.message : err);
  }
}

export interface Activity {
  at: string;
  minutesAgo: number;
  slackUserId: string;
  kind: string;
  subjectType: string;
  subjectId: string;
  summary: string;
}

/** Newest first. One person's activity, or everyone's when slackUserId is omitted. */
export async function recentActivity(opts: { slackUserId?: string; minutes: number; limit?: number }, now = new Date()): Promise<Activity[]> {
  const businessId = await getGymBusinessId();
  const since = new Date(now.getTime() - opts.minutes * 60_000);
  // What has only begun isn't something done yet: how it ended is a line of its own
  const begun: ActivityKind[] = ["card_change_started", "card_send_started"];
  const conds = [eq(TeamActivityEvent.businessId, businessId), gte(TeamActivityEvent.createdAt, since), notInArray(TeamActivityEvent.kind, begun)];
  if (opts.slackUserId) conds.push(eq(TeamActivityEvent.slackUserId, opts.slackUserId));
  const rows = await db.select().from(TeamActivityEvent).where(and(...conds)).orderBy(desc(TeamActivityEvent.createdAt)).limit(opts.limit ?? 50);
  return rows.map((r) => ({
    at: r.createdAt.toISOString(),
    minutesAgo: Math.max(0, Math.round((now.getTime() - r.createdAt.getTime()) / 60_000)),
    slackUserId: r.slackUserId,
    kind: r.kind,
    subjectType: r.subjectType,
    subjectId: r.subjectId,
    summary: r.summary,
  }));
}

const CARD_CHANGE: ActivityKind[] = ["card_change_started", "card_change_failed", "card_changed", "card_photo_decided"];

/** The last that is known of a change to a card's picture: begun, done or failed */
export async function lastCardChange(cardId: string, from: Pick<typeof db, "select"> = db): Promise<{ kind: string; at: Date; summary: string } | null> {
  const businessId = await getGymBusinessId();
  const [row] = await from
    .select({ kind: TeamActivityEvent.kind, at: TeamActivityEvent.createdAt, summary: TeamActivityEvent.summary })
    .from(TeamActivityEvent)
    .where(and(eq(TeamActivityEvent.businessId, businessId), eq(TeamActivityEvent.subjectType, "card"), eq(TeamActivityEvent.subjectId, cardId), inArray(TeamActivityEvent.kind, CARD_CHANGE)))
    .orderBy(desc(TeamActivityEvent.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Set a card aside for one change to its picture, and record that it has begun. When another one began
 * less than `withinMs` ago and hasn't ended, answers since when, and records nothing. Of two calls in
 * the same moment only one gets the card.
 */
export async function claimCard(cardId: string, by: { userId: string; slackUserId: string }, summary: string, withinMs: number): Promise<Date | null> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`card:${cardId}`}))`);
    const last = await lastCardChange(cardId, tx);
    if (last?.kind === "card_change_started" && Date.now() - last.at.getTime() < withinMs) return last.at;
    await tx.insert(TeamActivityEvent).values({ businessId, ...by, kind: "card_change_started" satisfies ActivityKind, subjectType: "card", subjectId: cardId, summary: summary.slice(0, 500) });
    return null;
  });
}

const CARD_SEND: ActivityKind[] = ["card_send_started", "card_sent", "card_send_failed"];
/** Slack takes seconds. A send that began longer ago than this and has no ending was cut off. */
const SENDING_MS = 2 * 60_000;

/**
 * Set aside the sending of one card to one person, and record that it has begun. When the same picture went to
 * them less than `withinMs` ago, or is on its way now, answers that instead and records nothing. Of two
 * calls in the same moment only one gets to send.
 */
export async function claimSend(card: { id: string; renderedAt: Date | null }, to: { userId: string; slackUserId: string }, summary: string, withinMs: number): Promise<{ sent: boolean; at: Date } | null> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`card-send:${card.id}:${to.slackUserId}`}))`);
    const [last] = await tx
      .select({ kind: TeamActivityEvent.kind, at: TeamActivityEvent.createdAt })
      .from(TeamActivityEvent)
      .where(and(eq(TeamActivityEvent.businessId, businessId), eq(TeamActivityEvent.subjectType, "card"), eq(TeamActivityEvent.subjectId, card.id), eq(TeamActivityEvent.slackUserId, to.slackUserId), inArray(TeamActivityEvent.kind, CARD_SEND)))
      .orderBy(desc(TeamActivityEvent.createdAt))
      .limit(1);
    const age = last ? Date.now() - last.at.getTime() : Infinity;
    if (last?.kind === "card_sent" && age < withinMs && last.at > (card.renderedAt ?? new Date(0))) return { sent: true, at: last.at };
    if (last?.kind === "card_send_started" && age < SENDING_MS) return { sent: false, at: last.at };
    await tx.insert(TeamActivityEvent).values({ businessId, ...to, kind: "card_send_started" satisfies ActivityKind, subjectType: "card", subjectId: card.id, summary: summary.slice(0, 500) });
    return null;
  });
}
