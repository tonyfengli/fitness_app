/**
 * The content calendar for the dashboard's Content tab and the gym Chief of Staff.
 *
 * GET /api/agent/content                 { today, plans[], topics[], founders[], calendar }
 *                                        calendar = the plan covering today, else the next one,
 *                                        else the latest; null when there are no plans.
 * GET /api/agent/content?plan=<id>       the same, with that plan as the calendar
 * GET /api/agent/content?test=1          also lists rehearsal plans (left out otherwise)
 * Founders, or the OpenClaw key (read-only).
 *
 * POST /api/agent/content                { action, ... } → { ok, plans?, calendar?, topics?, taskNote? }
 *   create_plan   { startsOn, endsOn?, fillBy?, reviewOn?, ownerId?, note?, isTest? }   endsOn defaults to two weeks
 *   update_plan   { planId, startsOn?, endsOn?, fillBy?, reviewOn?, status?, ownerId?, note? }
 *   delete_plan   { planId }              an empty plan or a rehearsal only
 *   add_item      { planId, title, postDate, category, format, topicId?, notes?, inspirationUrl?, boost?, filmerId?, filmBy?, status? }
 *   update_item   { itemId, ...any item field }
 *   delete_item   { itemId }
 *   add_topic     { name, description? }
 *   update_topic  { topicId, name?, description?, sortOrder?, active? }
 * A signed-in founder, or the Chief with X-TEAM-AGENT-KEY acting for a Slack user
 * (actorSlackUserId). Rules and what each field means: ~/lib/content/calendar.
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import type { Calendar, ItemInput, PlanInput, PlanLine } from "~/lib/content/calendar";
import { addItem, addTopic, ContentRuleError, createPlan, deleteItem, deletePlan, getCalendar, listFounders, listPlans, listTopics, updateItem, updatePlan, updateTopic } from "~/lib/content/calendar";
import { resolveWriter } from "~/lib/team/auth";
import type { Actor, Channel } from "~/lib/team/tasks";
import { TeamRuleError } from "~/lib/team/tasks";

export const dynamic = "force-dynamic";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** The plan to open first: the one covering today, else the next to start, else the most recent */
function defaultPlan(plans: PlanLine[], day: string): PlanLine | undefined {
  const real = plans.filter((p) => !p.isTest);
  const pool = real.length ? real : plans;
  return pool.find((p) => p.startsOn <= day && p.endsOn >= day) ?? [...pool].reverse().find((p) => p.startsOn > day) ?? pool[0];
}

async function view(opts: { planId?: string | null; includeTest: boolean }) {
  const day = today();
  const [plans, topics, founders] = await Promise.all([listPlans({ includeTest: opts.includeTest }), listTopics(), listFounders()]);
  const planId = opts.planId ?? defaultPlan(plans, day)?.id;
  let calendar: Calendar | null = null;
  if (planId) calendar = await getCalendar(planId);
  return { today: day, plans, topics, founders, calendar };
}

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const q = request.nextUrl.searchParams;
  try {
    return NextResponse.json(await view({ planId: q.get("plan"), includeTest: q.get("test") === "1" }));
  } catch (err) {
    if (err instanceof ContentRuleError) return NextResponse.json({ error: err.message }, { status: 404 });
    const message = err instanceof Error ? err.message : String(err);
    console.error("[agent/content] read failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

type Body = { action?: string; actorSlackUserId?: string; planId?: string; itemId?: string; topicId?: string; includeTest?: boolean } & PlanInput & ItemInput & { name?: unknown; description?: unknown; sortOrder?: unknown; active?: unknown };

export async function POST(request: NextRequest) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const writer = await resolveWriter(request, body.actorSlackUserId);
  if (writer instanceof NextResponse) return writer;
  const actor: Actor = { kind: "person", userId: writer.userId };
  const channel: Channel = writer.via === "agent" ? "slack" : "dashboard";
  const need = (value: string | undefined, what: string): string => {
    if (!value) throw new ContentRuleError(`${what} is required`);
    return value;
  };

  try {
    let planId = body.planId ?? null;
    let taskNote: string | null = null;
    switch (body.action) {
      case "create_plan":
        planId = (await createPlan(body, actor)).id;
        break;
      case "update_plan":
        await updatePlan(need(body.planId, "planId"), body);
        break;
      case "delete_plan":
        await deletePlan(need(body.planId, "planId"), actor, channel);
        planId = null;
        break;
      case "add_item":
        taskNote = (await addItem(need(body.planId, "planId"), body, actor, channel)).taskNote;
        break;
      case "update_item": {
        const result = await updateItem(need(body.itemId, "itemId"), body, actor, channel);
        planId = result.item.planId;
        taskNote = result.taskNote;
        break;
      }
      case "delete_item":
        await deleteItem(need(body.itemId, "itemId"), actor, channel);
        break;
      case "add_topic":
        await addTopic(body);
        break;
      case "update_topic":
        await updateTopic(need(body.topicId, "topicId"), body);
        break;
      default:
        return NextResponse.json({ error: `Unknown action ${String(body.action)}` }, { status: 400 });
    }
    // A rehearsal plan stays visible to whoever is working in it
    const includeTest = body.includeTest === true || body.isTest === true;
    return NextResponse.json({ ok: true, taskNote, ...(await view({ planId, includeTest })) });
  } catch (err) {
    if (err instanceof ContentRuleError || err instanceof TeamRuleError) return NextResponse.json({ error: err.message }, { status: 400 });
    const message = err instanceof Error ? err.message : String(err);
    console.error("[agent/content] write failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
