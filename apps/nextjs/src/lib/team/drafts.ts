/**
 * Draft tasks from a meeting's notes: they wait in Unassigned, with the owner the notes name as a
 * suggestion, until Tony accepts them on the Team tab. G1 Bot (POST /api/agent/tasks) and other
 * assistants (lib/mcp/changes/meetings.ts) file them the same way, so one meeting is drafted once,
 * by whichever of them gets there first: sourceRef is "<meeting's day>:<its title>:<item number>",
 * and a meeting's drafts are added together or not at all (createTasks, `together`).
 */

import { and, eq, like } from "@acme/db";
import { db } from "@acme/db/client";
import { TeamTask } from "@acme/db/schema";

import { getGymBusinessId } from "../business";
import { unescaped } from "./granola";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

/** What a meeting's drafts are filed under. G1 Bot is handed a title as its page has it ("Sales &amp; marketing"), others as it reads. */
export const meetingRef = (day: string, title: string) => `${day}:${slug(unescaped(title))}`;

export interface Draft {
  title: string;
  status: (typeof TeamTask.$inferSelect)["status"];
  createdAt: Date;
}
/** How far a meeting is with its drafts */
export interface MeetingDrafts {
  /** What it was drafted into. None when it never was, or when every one of them was cleared. */
  drafts: Draft[];
  /** What to file its drafts under: the same again when it is drafted, so nothing can be added twice, and a new round when all were cleared */
  ref: string;
  /** The other meetings of that day that are drafted */
  others: { title: string; drafts: Draft[] }[];
}

const cleared = (d: Draft) => d.status === "cancelled" || d.status === "declined";

/** `rows`: everything drafted from meetings of that day, oldest first */
export function draftsOf(ref: string, rows: (Draft & { sourceRef: string; context: unknown })[]): MeetingDrafts {
  const rounds = new Map<string, MeetingDrafts["others"][number]>();
  for (const { sourceRef, context, title, status, createdAt } of rows) {
    const filed = sourceRef.slice(0, sourceRef.lastIndexOf(":"));
    const round = rounds.get(filed) ?? { title: unescaped((context as { meeting?: string | null } | null)?.meeting ?? filed), drafts: [] };
    round.drafts.push({ title, status, createdAt });
    rounds.set(filed, round);
  }
  const mine = (filed: string) => filed === ref || filed.startsWith(`${ref}~`);
  const standing = [...rounds].filter(([, round]) => !round.drafts.every(cleared));
  const others = standing.filter(([filed]) => !mine(filed)).map(([, round]) => round);
  const drafted = standing.filter(([filed]) => mine(filed)).at(-1);
  if (drafted) return { drafts: drafted[1].drafts, ref: drafted[0], others };
  let next = ref;
  for (let round = 2; rounds.has(next); round++) next = `${ref}~${round}`;
  return { drafts: [], ref: next, others };
}

export async function meetingDrafts(source: string, ref: string): Promise<MeetingDrafts> {
  const businessId = await getGymBusinessId();
  const rows = await db
    .select({ title: TeamTask.title, status: TeamTask.status, createdAt: TeamTask.createdAt, sourceRef: TeamTask.sourceRef, context: TeamTask.context })
    .from(TeamTask)
    .where(and(eq(TeamTask.businessId, businessId), eq(TeamTask.source, source), like(TeamTask.sourceRef, `${ref.split(":")[0]}:%`)))
    .orderBy(TeamTask.createdAt);
  return draftsOf(ref, rows);
}

/** What makes a task a draft (the Team tab reads these) */
export const draftContext = (d: { ownerId?: string | null; ownerName?: string | null; meeting?: string | null; quote?: string | null }) => ({
  draft: true,
  suggestedOwnerId: d.ownerId ?? null,
  suggestedOwnerName: d.ownerName ?? null,
  meeting: d.meeting ?? null,
  quote: d.quote ?? null,
});
