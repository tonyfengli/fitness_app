/**
 * Changing the content calendar, for an assistant that works for one of the founders. The rules are the
 * calendar's own (lib/content/calendar.ts), as on the dashboard's Content tab; this file turns names
 * into ids and says what changed.
 *
 *  - The calendar keeps no history, so the answer (kept in Langfuse) and the activity record say what
 *    was there before: a post that was changed or removed can be put back.
 *  - The same post on the same day twice is one post, so a repeated call can't double it.
 */

import { z } from "zod/v4";

import type * as Library from "../../content/calendar";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import type { Read } from "../look-ups/read";
import type { Acting } from "./acting";
import { BOOSTS, CATEGORIES, ContentRuleError, FILMED, FORMATS, ITEM_STATUSES, PLAN_STATUSES } from "../../content/calendar";
import { TeamRuleError } from "../../team/tasks";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { formatContent, PLAN_STATUS, planSpan, ymdDay } from "../look-ups/marketing";
import { actingFor, CHANNEL, isNobody, named, through } from "./acting";

export type Content = Pick<typeof Library, "addItem" | "createPlan" | "deleteItem" | "getCalendar" | "itemById" | "listPlans" | "listTopics" | "updateItem" | "updatePlan"> & {
  founders: typeof founders;
  recordActivity: typeof recordActivity;
  read: Read;
};

type Item = Library.CalendarItem;
type Plan = Library.PlanLine;

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const POST = {
  title: z.string().min(2).max(160).optional().describe("The post's name on the calendar, a few words, in their words: 'Demolition Day'"),
  postDate: DAY.optional(),
  category: z.enum(CATEGORIES).optional().describe("Why the post exists: attract = pull new people to the page; grow = win followers; nurture = for people who already follow (updates, tips, community); convert = ask for the visit or the sale"),
  format: z.enum(FORMATS).optional(),
  topicName: z.string().max(60).optional().describe("One of the topics content_calendar lists, or 'none' to take it off. Leave out when none fits."),
  notes: z.string().max(2000).optional().describe("The hook (first line or first slide) and the points to cover. Replaces what was there; 'none' takes it off."),
  inspirationUrl: z.string().url().max(500).optional(),
  boost: z.enum(BOOSTS).optional().describe("Only when they say so. Otherwise it follows the category."),
  filmerName: z.string().max(60).optional().describe("Who films it, by first name, only when they say who. That founder gets a filming task. 'nobody' takes it off."),
  filmBy: DAY.optional().describe("When the footage is due. Left out: a week before the post."),
  status: z.enum(ITEM_STATUSES).optional().describe("Only when they say so. A new post is an idea until the Monday review agrees it (approved)."),
  postedUrl: z.string().url().max(500).optional(),
};
const PLAN = {
  startsOn: DAY.optional(),
  endsOn: DAY.optional().describe("Left out for a new plan: two weeks"),
  fillBy: DAY.optional(),
  reviewOn: DAY.optional(),
  planStatus: z.enum(PLAN_STATUSES).optional().describe("draft = being filled in; ready = filled in, waiting for the review; reviewed = gone through at the meeting"),
  ownerName: z.string().max(60).optional().describe("The founder who fills the plan in, by first name"),
};
const POST_FIELDS = Object.keys(POST);
const PLAN_FIELDS = Object.keys(PLAN);

/** Each change: the inputs it needs, and the ones it can also take */
const CHANGES = {
  add_post: { needs: ["planId", "title", "postDate", "category", "format"], takes: POST_FIELDS },
  update_post: { needs: ["itemId"], takes: POST_FIELDS },
  remove_post: { needs: ["itemId"], takes: [] },
  create_plan: { needs: ["startsOn"], takes: ["endsOn", "fillBy", "reviewOn", "ownerName"] },
  update_plan: { needs: ["planId"], takes: PLAN_FIELDS },
} satisfies Record<string, { needs: string[]; takes: string[] }>;
type Action = keyof typeof CHANGES;

const CONTENT_CHANGE = {
  action: z.enum(Object.keys(CHANGES) as [Action, ...Action[]]),
  planId: z.string().uuid().optional().describe("add_post, update_plan: the plan, from content_calendar"),
  itemId: z.string().uuid().optional().describe("update_post, remove_post: the post, from content_calendar"),
  ...POST,
  ...PLAN,
  rehearsal: z.boolean().optional().describe("true while they say they are rehearsing, and only then: a new plan is a practice plan, and the real one can't be changed."),
};
type Asked = z.infer<z.ZodObject<typeof CONTENT_CHANGE>>;

/** All of what was asked, or none of it */
function checkAsked({ action, rehearsal: _rehearsal, ...rest }: Asked) {
  const { needs, takes }: { needs: readonly string[]; takes: readonly string[] } = CHANGES[action];
  const given = Object.keys(rest).filter((name) => rest[name as keyof typeof rest] !== undefined);
  const missing = needs.filter((name) => !given.includes(name));
  if (missing.length) {
    const how = missing.some((name) => name.endsWith("Id")) ? " Read content_calendar for the id." : action === "add_post" ? " Ask them for what is missing; never guess the category." : "";
    throw new AskError(`Nothing was changed: ${action} needs ${missing.join(", ")}.${how}`);
  }
  const unused = given.filter((name) => !needs.includes(name) && !takes.includes(name));
  if (unused.length) throw new AskError(`Nothing was changed: ${action} doesn't use ${unused.join(" or ")}.`);
  if (action.startsWith("update") && given.length === 1) throw new AskError(`Nothing was changed: say what to change about the ${action === "update_plan" ? "plan" : "post"}.`);
}

/** Everything about a post, so it can be put back as it was */
const whole = (i: Item) =>
  [
    `"${i.title}" — ${ymdDay(i.postDate)} — ${i.category} — ${i.format}${i.topic ? ` — topic ${i.topic}` : ""} — ${i.status} — ${i.filmer ? `${i.filmer} films${i.filmBy ? ` by ${ymdDay(i.filmBy)}` : ""}` : "nobody films"} — boost ${i.boost}`,
    ...(i.notes ? [`notes: ${i.notes}`] : []),
    ...(i.inspirationUrl ? [`inspiration: ${i.inspirationUrl}`] : []),
    ...(i.postedUrl ? [`posted: ${i.postedUrl}`] : []),
  ].join("; ");

const day = (value: string | null) => (value ? ymdDay(value) : "not set");
const either = (value: string | null) => value ?? "none";
/** What a founder sees of a post or a plan, by name, to say what changed */
const postParts = (i: Item): Record<string, string> => ({
  title: `"${i.title}"`, "post date": day(i.postDate), category: i.category, format: i.format, topic: either(i.topic), "filmed by": i.filmer ?? "nobody", "film by": day(i.filmBy),
  status: i.status, boost: i.boost, notes: i.notes ? `"${i.notes}"` : "none", inspiration: either(i.inspirationUrl), "posted at": either(i.postedUrl),
});
const planParts = (p: Plan): Record<string, string> => ({
  starts: day(p.startsOn), ends: day(p.endsOn), "fill in by": day(p.fillBy), review: day(p.reviewOn), status: PLAN_STATUS[p.status] ?? p.status, "filled in by": p.owner ?? "not set",
});
const differences = (before: Record<string, string>, after: Record<string, string>) => Object.keys(after).flatMap((name) => (before[name] === after[name] ? [] : [`${name} from ${before[name]} to ${after[name]}`]));

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function topicId(gym: Content, said: string): Promise<string | null> {
  if (isNobody(said)) return null;
  const topics = (await gym.listTopics()).filter((t) => t.active);
  const hit = topics.find((t) => sameTitle(t.name, said));
  if (!hit) throw new AskError(`Nothing was changed: "${said}" isn't on the topic list (${topics.map((t) => t.name).join(", ") || "the list is empty"}). Leave the topic out when none fits.`);
  return hit.id;
}

interface Done {
  /** What changed, in one line */
  said: string;
  planId: string;
  subject: { subjectType: "post" | "plan"; subjectId: string };
  /** Anything more they should know */
  also?: string[];
}

async function change(gym: Content, args: Asked, { all, me, actor }: Acting): Promise<Done | string> {
  const { action, planId = "", itemId = "", topicName, filmerName, ownerName, planStatus, startsOn, endsOn, fillBy, reviewOn, rehearsal, ...fields } = args;
  const founderId = (said: string) => (isNobody(said) ? null : named(said, { all, me }).userId);
  const post = {
    ...fields,
    ...(fields.notes && isNobody(fields.notes) ? { notes: "" } : {}),
    ...(topicName === undefined ? {} : { topicId: await topicId(gym, topicName) }),
    ...(filmerName === undefined ? {} : { filmerId: founderId(filmerName) }),
  };
  const plan = { startsOn, endsOn, fillBy, reviewOn, ...(ownerName === undefined ? {} : { ownerId: founderId(ownerName) }) };

  const before = itemId ? await gym.itemById(itemId) : null;
  const plans = await gym.listPlans({ includeTest: true });
  if (action === "create_plan") {
    const there = plans.find((p) => p.startsOn === startsOn && p.isTest === (rehearsal === true));
    if (there) return `Not made again: there is already a ${there.isTest ? "practice " : ""}plan for ${planSpan(there)}. planId ${there.id}`;
    const made = await gym.createPlan({ ...plan, isTest: rehearsal === true }, actor);
    return { said: `Made a ${made.isTest ? "practice " : ""}plan for ${planSpan(made)}`, planId: made.id, subject: { subjectType: "plan", subjectId: made.id } };
  }
  const old = plans.find((p) => p.id === (before?.planId ?? planId));
  if (!old) throw new AskError("Nothing was changed: no plan has that id. Read content_calendar for it.");
  if (rehearsal && !old.isTest) throw new AskError("Nothing was changed: that is the real plan, not the practice one. Read content_calendar with rehearsal for the practice plan.");

  /** The filming task that came with the change. `note`: the calendar's own words when there couldn't be one. */
  const filming = (i: Item, was: string | null, note: string | null) => {
    if (note) return [note];
    if (!i.filmerId || i.filmerId === was || FILMED.includes(i.status)) return [];
    return [`${i.filmer} has a filming task for it now${i.filmBy ? `, due ${ymdDay(i.filmBy)}` : ""}.${i.filmerId === me.userId ? "" : ` ${i.filmer} hasn't been told: nobody is messaged about this.`}`];
  };

  switch (action) {
    case "add_post": {
      const { items } = await gym.getCalendar(planId);
      const there = items.find((i) => i.postDate === fields.postDate && sameTitle(i.title, fields.title ?? ""));
      if (there) return `Not added again: it's already on the calendar. ${whole(there)}. itemId ${there.id}`;
      const { item, taskNote } = await gym.addItem(planId, post, actor, CHANNEL);
      return { said: `Added ${whole(item)}`, planId, subject: { subjectType: "post", subjectId: item.id }, also: filming(item, null, taskNote) };
    }
    case "update_post": {
      if (!before) throw new ContentRuleError("That post doesn't exist");
      const { item, taskNote } = await gym.updateItem(itemId, post, actor, CHANNEL);
      const changed = differences(postParts(before), postParts(item));
      if (!changed.length) return `Nothing to change, it was like that already: ${whole(item)}. itemId ${item.id}`;
      return { said: `Changed "${before.title}" (${ymdDay(before.postDate)}): ${changed.join("; ")}`, planId: item.planId, subject: { subjectType: "post", subjectId: item.id }, also: filming(item, before.filmerId, taskNote) };
    }
    case "remove_post": {
      if (!before) throw new ContentRuleError("That post doesn't exist");
      await gym.deleteItem(itemId, actor, CHANNEL);
      return { said: `Removed ${whole(before)}`, planId: before.planId, subject: { subjectType: "post", subjectId: itemId }, also: ["To put it back, add it again with the same details."] };
    }
    case "update_plan": {
      const now = await gym.updatePlan(planId, { ...plan, status: planStatus });
      const changed = differences(planParts(old), planParts(now));
      if (!changed.length) return `Nothing to change, the plan for ${planSpan(now)} was like that already.`;
      return { said: `Changed the plan for ${planSpan(old)}: ${changed.join("; ")}`, planId, subject: { subjectType: "plan", subjectId: planId } };
    }
  }
}

const contentUpdate = (gym: Content): GymTool => ({
  name: "content_update",
  title: "Change the content calendar",
  description:
    "CHANGES the gym's content calendar (the Content tab). Only when the person you work for asks for it, never on your own idea: suggest a post, and add it when they say yes. Read content_calendar first, for what is there and for the ids. Each call makes one change:\n" +
    "add_post = a new post (planId, title, postDate, category, format; the rest only when they said it). update_post = only what changes. remove_post = take it off. create_plan = a new plan, two weeks from startsOn unless they say otherwise. update_plan = its dates, who fills it in, where it stands.\n" +
    "Never invent a post, a person or a date. Every post needs its category: when it is obvious, choose it and say which; when it isn't, ask. " +
    "Days are YYYY-MM-DD, Pacific. If it says no, that is final: say why. The answer ends with the calendar as it is now.",
  input: inputOf(CONTENT_CHANGE),
  changes: "replaces",
  run: async (given, caller) => {
    const args = given as Asked; // checked against `input` before it gets here
    checkAsked(args);
    try {
      const acting = await actingFor(caller, gym.founders);
      const done = await change(gym, args, acting);
      if (typeof done === "string") return done;
      await gym.recordActivity({ userId: acting.me.userId, kind: "content_changed", ...done.subject, summary: `Content calendar ${through(caller)}: ${done.said}` });
      // The change is made: a calendar that can't be read back must not make it look otherwise
      const now = await gym.read("content", { plan: done.planId }).then(formatContent, () => "The calendar couldn't be read back just now. Look it up with content_calendar.");
      return [`${done.said}.`, ...(done.also ?? []), "", now].join("\n");
    } catch (err) {
      if (err instanceof ContentRuleError || err instanceof TeamRuleError) throw new AskError(`Nothing was changed: ${err.message.replace(/\.$/, "")}.`);
      throw err;
    }
  },
});

export const contentTools = (gym: Content): GymTool[] => [contentUpdate(gym)];
