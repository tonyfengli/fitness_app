/**
 * Team tasks for the dashboard and the gym Chief of Staff.
 * GET /api/agent/tasks                 open tasks (owner, due, status, source), soonest first
 * GET /api/agent/tasks?status=all      every status, newest first
 * GET /api/agent/tasks?owner=<userId>  one person's
 * GET /api/agent/tasks?person=<name>   the same by a founder's first name or alias; 400 when it is nobody's
 * GET /api/agent/tasks?urgent=1        hard-deadline tasks due before the next Monday 7pm Pacific
 *                                      (the "one touch, day of" set; see BUSINESS-ACCOUNTABILITY.md)
 * Each task carries details and updatedAt: the Notion task sync on the personal side pairs on them.
 * Founders, or the OpenClaw key (read-only).
 * POST /api/agent/tasks                create tasks at the meeting (founder) or for a Slack user
 *                                      (COS with the write key). Body: { tasks: [{ title, details?,
 *                                      ownerUserId? | ownerSlackUserId?, dueAt?, hardDeadline? }] }.
 *                                      No owner = the unassigned backlog (assigned at the meeting).
 *                                      All or nothing; the creator is whoever is signed in.
 *                                      Meeting drafts (Granola, via the COS): { draft: true, source: "granola",
 *                                      meetingRef, meetingTitle, tasks: [{ title, ownerName?, dueAt?, quote? }] }.
 *                                      Drafts stay unassigned; the owner named is kept as a suggestion
 *                                      (context.suggestedOwnerId) for a one-tap Accept on the Team tab.
 *                                      Same meetingRef again = no duplicates.
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, asc, desc, eq, inArray } from "@acme/db";
import { db } from "@acme/db/client";
import { TeamTask, user } from "@acme/db/schema";
import { validateFounderAccess } from "~/lib/api-auth";
import { getGymBusinessId } from "~/lib/business";
import { recordActivity } from "~/lib/team/activity";
import { resolveWriter, userBySlackId } from "~/lib/team/auth";
import { draftContext, meetingDrafts, meetingRef } from "~/lib/team/drafts";
import { isUrgent, nextMeeting } from "~/lib/team/meeting";
import { firstName, founderNamed, founders } from "~/lib/team/people";
import { createTasks, TeamRuleError } from "~/lib/team/tasks";

export const dynamic = "force-dynamic";

const OPEN = ["open", "in_progress", "blocked"] as const;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const q = request.nextUrl.searchParams;
  try {
    const businessId = await getGymBusinessId();
    const all = q.get("status") === "all";
    const said = q.get("person")?.trim();
    const team = said ? await founders() : [];
    const person = said ? founderNamed(team, said) : undefined;
    if (said && !person) return NextResponse.json({ error: `"${said}" isn't one of the founders. Use a first name: ${team.map(firstName).join(", ")}.` }, { status: 400 });
    const owner = person?.userId ?? q.get("owner");
    const urgent = q.get("urgent") === "1";
    const conds = [eq(TeamTask.businessId, businessId)];
    if (!all) conds.push(inArray(TeamTask.status, [...OPEN]));
    if (owner) conds.push(eq(TeamTask.ownerId, owner));
    const rows = await db
      .select({ task: TeamTask, ownerName: user.name })
      .from(TeamTask)
      .leftJoin(user, eq(user.id, TeamTask.ownerId))
      .where(and(...conds))
      .orderBy(all ? desc(TeamTask.createdAt) : asc(TeamTask.dueAt));
    const cutoff = nextMeeting();
    const tasks = rows
      .filter((r) => !urgent || isUrgent(r.task))
      .map(({ task: t, ownerName }) => ({
        id: t.id,
        title: t.title,
        details: t.details,
        status: t.status,
        ownerId: t.ownerId,
        owner: ownerName ?? "unassigned",
        dueAt: t.dueAt?.toISOString() ?? null,
        hardDeadline: t.hardDeadline,
        blockedOnId: t.blockedOnId,
        blockedReason: t.blockedReason,
        source: t.source,
        sourceRef: t.sourceRef,
        workflowKey: t.workflowKey,
        context: t.context,
        createdAt: t.createdAt.toISOString(),
        completedAt: t.completedAt?.toISOString() ?? null,
        updatedAt: t.updatedAt.toISOString(),
      }));
    return NextResponse.json({ status: "ok", ...(person && { person: firstName(person) }), tasks, _meta: { generatedAt: new Date().toISOString(), nextMeeting: cutoff.toISOString(), urgent } });
  } catch (err) {
    console.error("[API /agent/tasks] Error:", err);
    return NextResponse.json({ error: "Failed to load tasks", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}

interface NewTaskBody {
  title?: string;
  details?: string;
  ownerUserId?: string;
  ownerSlackUserId?: string;
  ownerName?: string; // "David", "Richie": matched against founders' names and aliases; unclear = unassigned
  dueAt?: string | null;
  hardDeadline?: boolean;
  nudgeAt?: string | null;
  quote?: string; // the meeting line it came from (drafts)
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { tasks?: NewTaskBody[]; actorSlackUserId?: string; source?: string; draft?: boolean; meetingRef?: string; meetingTitle?: string };
  const writer = await resolveWriter(request, body.actorSlackUserId);
  if (writer instanceof NextResponse) return writer;
  if (!Array.isArray(body.tasks) || !body.tasks.length) return NextResponse.json({ error: "tasks[] is required" }, { status: 400 });
  try {
    const stamp = Date.now().toString(36);
    const source = body.source ?? (writer.via === "agent" ? "slack" : "meeting");
    // A meeting posted again adds nothing, unless every earlier draft from it was cleared
    const day = /^\d{4}-\d{2}-\d{2}(?=:)/.exec(body.meetingRef ?? "")?.[0];
    const said = day && body.meetingTitle ? meetingRef(day, body.meetingTitle) : body.meetingRef;
    const meeting = body.draft && said ? await meetingDrafts(source, said) : null;
    const filedUnder = meeting?.ref ?? body.meetingRef;
    const input = [];
    for (const [i, t] of body.tasks.entries()) {
      const title = t.title?.trim();
      if (!title) return NextResponse.json({ error: `tasks[${i}]: title is required` }, { status: 400 });
      const byName = !t.ownerUserId && !t.ownerSlackUserId && t.ownerName ? founderNamed(await founders(), t.ownerName)?.userId : undefined;
      const resolvedOwner = t.ownerUserId ?? (t.ownerSlackUserId ? (await userBySlackId(t.ownerSlackUserId))?.id : byName);
      const ownerId = body.draft ? undefined : resolvedOwner; // drafts wait for Tony's Accept
      if (t.ownerSlackUserId && !ownerId) return NextResponse.json({ error: `tasks[${i}]: unknown ownerSlackUserId` }, { status: 400 });
      const dueAt = t.dueAt ? new Date(t.dueAt) : null;
      if (dueAt && isNaN(dueAt.getTime())) return NextResponse.json({ error: `tasks[${i}]: bad dueAt` }, { status: 400 });
      const nudgeAt = t.nudgeAt ? new Date(t.nudgeAt) : null;
      if (nudgeAt && isNaN(nudgeAt.getTime())) return NextResponse.json({ error: `tasks[${i}]: bad nudgeAt` }, { status: 400 });
      input.push({
        title,
        // Meeting drafts: the quote is the details (one field to read, edit and remind with); context keeps the original
        details: t.details?.trim() ? t.details.trim() : body.draft && t.quote?.trim() ? t.quote.trim() : undefined,
        ownerId: ownerId ?? null,
        creatorId: writer.userId,
        dueAt,
        hardDeadline: !!t.hardDeadline,
        nudgeAt: body.draft ? null : nudgeAt,
        source,
        sourceRef: filedUnder ? `${filedUnder}:${i}` : `${stamp}:${i}:${Math.random().toString(36).slice(2, 8)}`,
        context: body.draft ? draftContext({ ownerId: resolvedOwner, ownerName: t.ownerName, meeting: body.meetingTitle, quote: t.quote }) : undefined,
      });
    }
    const created = await createTasks(input, { kind: "person", userId: writer.userId }, writer.via === "agent" ? "slack" : "dashboard", { together: meeting !== null });
    // Tasks the Chief created for the founder who asked (meeting drafts are reviewed on the Team tab, not remembered here)
    if (writer.via === "agent" && !body.draft) {
      await recordActivity(created.map((c) => ({ userId: writer.userId, slackUserId: body.actorSlackUserId, kind: "task_created" as const, subjectType: "task" as const, subjectId: c.id, summary: `Created the task "${c.title}"` })));
    }
    const names = await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, created.map((c) => c.ownerId).filter((x): x is string => !!x).concat(["-"])));
    return NextResponse.json({
      status: "ok",
      duplicatesSkipped: input.length - created.length,
      created: created.map((c) => ({ id: c.id, title: c.title, ownerId: c.ownerId, owner: names.find((n) => n.id === c.ownerId)?.name ?? "unassigned", suggestedOwner: (c.context as { suggestedOwnerName?: string } | null)?.suggestedOwnerName ?? null, dueAt: c.dueAt?.toISOString() ?? null, hardDeadline: c.hardDeadline, nudgeAt: c.nudgeAt?.toISOString() ?? null })),
    });
  } catch (err) {
    if (err instanceof TeamRuleError) return NextResponse.json({ status: "refused", reason: err.message }, { status: 403 });
    console.error("[API /agent/tasks] Error:", err);
    return NextResponse.json({ error: "Failed to create tasks", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
