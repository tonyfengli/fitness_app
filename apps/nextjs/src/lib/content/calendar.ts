/**
 * The content calendar: the one way to read and change it (packages/db/src/schema/content.ts).
 * The dashboard's Content tab and the gym Chief of Staff both go through here, so they get the
 * same rules. Design: ai-crew/docs/CONTENT-CALENDAR.md.
 *
 * Rules:
 * - A plan is a span of days (two weeks unless said otherwise). Every item belongs to one plan
 *   and its post date falls inside the plan's span.
 * - Title, post date, category and format are required on an item. Topic is optional.
 * - Category is why the post exists: attract, grow, nurture or convert. The aim, from HQ, is at
 *   least one of each every week; `weeks[].missing` says which a week lacks.
 * - Boost starts from the category: attract and convert posts are candidates ("undecided"),
 *   grow and nurture posts are "no". A person may set anything.
 * - Setting who films makes a team task for that founder ("Film: <title>", due on film-by).
 *   Film-by defaults to FILM_LEAD_DAYS before the post date. The task follows the item:
 *   a new filmer reassigns it, no filmer cancels it, a status of filmed or later completes it.
 * - Any founder may change anything. Every change records who (updatedBy).
 * - A test plan is a rehearsal: left out of the list unless asked for.
 */

import { and, asc, desc, eq, inArray } from "@acme/db";
import { db } from "@acme/db/client";
import { ContentItem, ContentPlan, ContentTopic, TeamProfile, user } from "@acme/db/schema";

import { getGymBusinessId } from "../business";
import type { Actor, Channel, Task } from "../team/tasks";
import { cancel, complete, createTasks, edit, findTask, reassign, reopen, setDeadline } from "../team/tasks";

export const CATEGORIES = ["attract", "grow", "nurture", "convert"] as const;
export const FORMATS = ["reel", "carousel", "static", "story"] as const;
export const ITEM_STATUSES = ["idea", "approved", "filmed", "edited", "posted"] as const;
export const BOOSTS = ["yes", "no", "undecided"] as const;
export const PLAN_STATUSES = ["draft", "ready", "reviewed"] as const;

export type Category = (typeof CATEGORIES)[number];
export type Format = (typeof FORMATS)[number];
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export type Boost = (typeof BOOSTS)[number];
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** A plan covers this many days unless an end date is given */
export const DEFAULT_SPAN_DAYS = 14;
/** The longest span one plan may cover */
export const MAX_SPAN_DAYS = 92;
/** Footage is due this many days before the post date unless a date is given (HQ: batch a week ahead) */
export const FILM_LEAD_DAYS = 7;
/** The source name of filming tasks in team_task */
export const TASK_SOURCE = "content";

const TZ = "America/Los_Angeles";

/** A wrong value from a person: the message is shown to them as is */
export class ContentRuleError extends Error {}

/** Only attract and convert posts are worth boosting (HQ, Nov 13 2026); nothing is boosted until a person says yes */
export const boostDefault = (category: Category): Boost => (category === "attract" || category === "convert" ? "undecided" : "no");

// ── Calendar days ("YYYY-MM-DD", Pacific) ────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const asUtc = (day: string) => new Date(`${day}T00:00:00Z`);

export function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY.test(value) && !Number.isNaN(asUtc(value).getTime()) && asUtc(value).toISOString().slice(0, 10) === value;
}

export const addDays = (day: string, n: number): string => new Date(asUtc(day).getTime() + n * 864e5).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string): number => Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / 864e5);

/** The Monday of the week a day falls in */
export const weekStart = (day: string): string => addDays(day, -((asUtc(day).getUTCDay() + 6) % 7));

/** The end of a calendar day in Pacific time, as an instant: when a filming task is due */
export function endOfDay(day: string): Date {
  const guess = new Date(`${day}T23:59:00Z`);
  const wall = new Date(guess.toLocaleString("en-US", { timeZone: TZ }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() + (utc.getTime() - wall.getTime()));
}

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface PlanLine {
  id: string;
  startsOn: string;
  endsOn: string;
  fillBy: string | null;
  reviewOn: string | null;
  status: PlanStatus;
  ownerId: string | null;
  owner: string | null;
  note: string | null;
  isTest: boolean;
  items: number;
}

export interface CalendarItem {
  id: string;
  planId: string;
  title: string;
  postDate: string;
  category: Category;
  topicId: string | null;
  topic: string | null;
  format: Format;
  notes: string | null;
  inspirationUrl: string | null;
  boost: Boost;
  filmerId: string | null;
  filmer: string | null;
  filmBy: string | null;
  status: ItemStatus;
  postedUrl: string | null;
  updatedAt: string;
}

export interface CalendarWeek {
  startsOn: string; // the Monday
  days: string[]; // the days of this week that fall inside the plan
  items: number;
  missing: Category[]; // categories with no post this week
}

export interface Topic {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  active: boolean;
}

export interface Calendar {
  plan: PlanLine;
  items: CalendarItem[];
  weeks: CalendarWeek[];
  counts: { total: number; byFormat: Record<Format, number>; byCategory: Record<Category, number>; byStatus: Record<ItemStatus, number>; noFilmer: number };
}

export interface Founder {
  id: string;
  name: string;
}

/** What to say after a write when the item saved but its filming task could not follow */
export interface WriteResult {
  item: CalendarItem;
  taskNote: string | null;
}

// ── Reads ────────────────────────────────────────────────────────────────────

const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] ?? null;

async function planLines(businessId: string, where: ReturnType<typeof and>): Promise<PlanLine[]> {
  const plans = await db
    .select({ plan: ContentPlan, ownerName: user.name })
    .from(ContentPlan)
    .leftJoin(user, eq(user.id, ContentPlan.ownerId))
    .where(and(eq(ContentPlan.businessId, businessId), where))
    .orderBy(desc(ContentPlan.startsOn));
  if (!plans.length) return [];
  const items = await db
    .select({ planId: ContentItem.planId })
    .from(ContentItem)
    .where(
      inArray(
        ContentItem.planId,
        plans.map((p) => p.plan.id),
      ),
    );
  return plans.map(({ plan: p, ownerName }) => ({
    id: p.id,
    startsOn: p.startsOn,
    endsOn: p.endsOn,
    fillBy: p.fillBy,
    reviewOn: p.reviewOn,
    status: p.status,
    ownerId: p.ownerId,
    owner: firstName(ownerName),
    note: p.note,
    isTest: p.isTest,
    items: items.filter((i) => i.planId === p.id).length,
  }));
}

/** Every plan, newest span first. Test plans only when asked for. */
export async function listPlans(opts: { includeTest?: boolean } = {}): Promise<PlanLine[]> {
  const businessId = await getGymBusinessId();
  return planLines(businessId, opts.includeTest ? undefined : eq(ContentPlan.isTest, false));
}

async function planLine(planId: string): Promise<PlanLine> {
  const businessId = await getGymBusinessId();
  const [plan] = await planLines(businessId, eq(ContentPlan.id, planId));
  if (!plan) throw new ContentRuleError("That plan doesn't exist");
  return plan;
}

async function itemRows(where: ReturnType<typeof eq>): Promise<CalendarItem[]> {
  const rows = await db
    .select({ item: ContentItem, topicName: ContentTopic.name, filmerName: user.name })
    .from(ContentItem)
    .leftJoin(ContentTopic, eq(ContentTopic.id, ContentItem.topicId))
    .leftJoin(user, eq(user.id, ContentItem.filmerId))
    .where(where)
    .orderBy(asc(ContentItem.postDate), asc(ContentItem.createdAt));
  return rows.map(({ item: i, topicName, filmerName }) => ({
    id: i.id,
    planId: i.planId,
    title: i.title,
    postDate: i.postDate,
    category: i.category,
    topicId: i.topicId,
    topic: topicName ?? null,
    format: i.format,
    notes: i.notes,
    inspirationUrl: i.inspirationUrl,
    boost: i.boost,
    filmerId: i.filmerId,
    filmer: firstName(filmerName),
    filmBy: i.filmBy,
    status: i.status,
    postedUrl: i.postedUrl,
    updatedAt: i.updatedAt.toISOString(),
  }));
}

export async function itemById(id: string): Promise<CalendarItem> {
  const [item] = await itemRows(eq(ContentItem.id, id));
  if (!item) throw new ContentRuleError("That item doesn't exist");
  return item;
}

const tally = <K extends string>(keys: readonly K[], values: K[]) => Object.fromEntries(keys.map((k) => [k, values.filter((v) => v === k).length])) as Record<K, number>;

/** The weeks a span touches, Monday first, each with the days inside the span and the categories it lacks */
export function weeksOf(startsOn: string, endsOn: string, items: Pick<CalendarItem, "postDate" | "category">[]): CalendarWeek[] {
  const weeks: CalendarWeek[] = [];
  for (let monday = weekStart(startsOn); monday <= endsOn; monday = addDays(monday, 7)) {
    const days = Array.from({ length: 7 }, (_, n) => addDays(monday, n)).filter((d) => d >= startsOn && d <= endsOn);
    const inWeek = items.filter((i) => days.includes(i.postDate));
    weeks.push({ startsOn: monday, days, items: inWeek.length, missing: CATEGORIES.filter((c) => !inWeek.some((i) => i.category === c)) });
  }
  return weeks;
}

/** One plan with its items, week by week */
export async function getCalendar(planId: string): Promise<Calendar> {
  const plan = await planLine(planId);
  const items = await itemRows(eq(ContentItem.planId, planId));
  return {
    plan,
    items,
    weeks: weeksOf(plan.startsOn, plan.endsOn, items),
    counts: {
      total: items.length,
      byFormat: tally(
        FORMATS,
        items.map((i) => i.format),
      ),
      byCategory: tally(
        CATEGORIES,
        items.map((i) => i.category),
      ),
      byStatus: tally(
        ITEM_STATUSES,
        items.map((i) => i.status),
      ),
      noFilmer: items.filter((i) => !i.filmerId && (i.status === "idea" || i.status === "approved")).length,
    },
  };
}

export async function listTopics(): Promise<Topic[]> {
  const businessId = await getGymBusinessId();
  const rows = await db.select().from(ContentTopic).where(eq(ContentTopic.businessId, businessId)).orderBy(asc(ContentTopic.sortOrder), asc(ContentTopic.name));
  return rows.map((t) => ({ id: t.id, name: t.name, description: t.description, sortOrder: t.sortOrder, active: t.active }));
}

/** The founders, for "who films" and "who fills it in" */
export async function listFounders(): Promise<Founder[]> {
  const businessId = await getGymBusinessId();
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(TeamProfile)
    .innerJoin(user, eq(user.id, TeamProfile.userId))
    .where(and(eq(TeamProfile.businessId, businessId), eq(TeamProfile.active, true)))
    .orderBy(asc(user.name));
  return rows.map((r) => ({ id: r.id, name: firstName(r.name) ?? r.name }));
}

// ── Checking what a person sent ──────────────────────────────────────────────

const oneOf = <T extends string>(values: readonly T[], value: unknown, what: string): T => {
  if (typeof value === "string" && (values as readonly string[]).includes(value)) return value as T;
  throw new ContentRuleError(`${what} must be one of: ${values.join(", ")}`);
};

const dayOr = (value: unknown, what: string): string => {
  if (isDay(value)) return value;
  throw new ContentRuleError(`${what} must be a day like 2026-12-01`);
};

const textOrNull = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

const linkOrNull = (value: unknown, what: string): string | null => {
  const text = textOrNull(value);
  if (!text) return null;
  if (!/^https?:\/\/\S+$/i.test(text)) throw new ContentRuleError(`${what} must be a link starting with http`);
  return text;
};

async function founderOrNull(value: unknown, what: string): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  const founders = await listFounders();
  const hit = founders.find((f) => f.id === value);
  if (!hit) throw new ContentRuleError(`${what} must be one of the founders`);
  return hit.id;
}

async function topicOrNull(value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  const topics = await listTopics();
  const hit = topics.find((t) => t.id === value);
  if (!hit) throw new ContentRuleError("That topic isn't on the list");
  return hit.id;
}

const personId = (actor: Actor) => (actor.kind === "person" ? actor.userId : null);

// ── Plans ────────────────────────────────────────────────────────────────────

export interface PlanInput {
  startsOn?: unknown;
  endsOn?: unknown;
  fillBy?: unknown;
  reviewOn?: unknown;
  status?: unknown;
  ownerId?: unknown;
  note?: unknown;
  isTest?: unknown;
}

function checkSpan(startsOn: string, endsOn: string) {
  if (endsOn < startsOn) throw new ContentRuleError("A plan can't end before it starts");
  if (daysBetween(startsOn, endsOn) + 1 > MAX_SPAN_DAYS) throw new ContentRuleError(`A plan covers at most ${MAX_SPAN_DAYS} days`);
}

export async function createPlan(input: PlanInput, actor: Actor): Promise<PlanLine> {
  const businessId = await getGymBusinessId();
  const startsOn = dayOr(input.startsOn, "The start");
  const endsOn = input.endsOn ? dayOr(input.endsOn, "The end") : addDays(startsOn, DEFAULT_SPAN_DAYS - 1);
  checkSpan(startsOn, endsOn);
  const [row] = await db
    .insert(ContentPlan)
    .values({
      businessId,
      startsOn,
      endsOn,
      fillBy: input.fillBy ? dayOr(input.fillBy, "Fill by") : null,
      reviewOn: input.reviewOn ? dayOr(input.reviewOn, "The review day") : null,
      ownerId: await founderOrNull(input.ownerId, "The owner"),
      note: textOrNull(input.note),
      isTest: input.isTest === true,
      createdBy: personId(actor),
    })
    .returning({ id: ContentPlan.id });
  if (!row) throw new Error("The plan was not saved");
  return planLine(row.id);
}

export async function updatePlan(planId: string, patch: PlanInput): Promise<PlanLine> {
  const plan = await planLine(planId);
  const set: Partial<typeof ContentPlan.$inferInsert> = {};
  const startsOn = patch.startsOn !== undefined ? dayOr(patch.startsOn, "The start") : plan.startsOn;
  const endsOn = patch.endsOn !== undefined ? dayOr(patch.endsOn, "The end") : plan.endsOn;
  if (startsOn !== plan.startsOn || endsOn !== plan.endsOn) {
    checkSpan(startsOn, endsOn);
    const items = await itemRows(eq(ContentItem.planId, planId));
    const outside = items.filter((i) => i.postDate < startsOn || i.postDate > endsOn);
    if (outside.length) throw new ContentRuleError(`${outside.length} item${outside.length === 1 ? "" : "s"} would fall outside those dates (${outside.map((i) => i.title).join(", ")}). Move or remove them first.`);
    set.startsOn = startsOn;
    set.endsOn = endsOn;
  }
  if (patch.fillBy !== undefined) set.fillBy = patch.fillBy ? dayOr(patch.fillBy, "Fill by") : null;
  if (patch.reviewOn !== undefined) set.reviewOn = patch.reviewOn ? dayOr(patch.reviewOn, "The review day") : null;
  if (patch.status !== undefined) set.status = oneOf(PLAN_STATUSES, patch.status, "The plan's status");
  if (patch.ownerId !== undefined) set.ownerId = await founderOrNull(patch.ownerId, "The owner");
  if (patch.note !== undefined) set.note = textOrNull(patch.note);
  if (Object.keys(set).length) await db.update(ContentPlan).set(set).where(eq(ContentPlan.id, planId));
  return planLine(planId);
}

/** Remove a plan and its items. Open filming tasks are closed first. Only an empty plan or a test plan may go. */
export async function deletePlan(planId: string, actor: Actor, channel: Channel): Promise<void> {
  const plan = await planLine(planId);
  if (!plan.isTest && plan.items > 0) throw new ContentRuleError("This plan has items. Remove them first; a real plan is never deleted with its posts.");
  const items = await itemRows(eq(ContentItem.planId, planId));
  for (const item of items) await closeFilmingTask(item.id, actor, channel, "The plan was removed");
  await db.delete(ContentPlan).where(eq(ContentPlan.id, planId));
}

// ── Items ────────────────────────────────────────────────────────────────────

export interface ItemInput {
  title?: unknown;
  postDate?: unknown;
  category?: unknown;
  topicId?: unknown;
  format?: unknown;
  notes?: unknown;
  inspirationUrl?: unknown;
  boost?: unknown;
  filmerId?: unknown;
  filmBy?: unknown;
  status?: unknown;
  postedUrl?: unknown;
}

const titleOf = (value: unknown): string => {
  const title = textOrNull(value);
  if (!title) throw new ContentRuleError("An item needs a title");
  if (title.length > 160) throw new ContentRuleError("Keep the title under 160 characters");
  return title;
};

function checkInPlan(plan: PlanLine, postDate: string) {
  if (postDate < plan.startsOn || postDate > plan.endsOn) throw new ContentRuleError(`The post date must fall inside the plan (${plan.startsOn} to ${plan.endsOn})`);
}

export async function addItem(planId: string, input: ItemInput, actor: Actor, channel: Channel = "dashboard"): Promise<WriteResult> {
  const businessId = await getGymBusinessId();
  const plan = await planLine(planId);
  const postDate = dayOr(input.postDate, "The post date");
  checkInPlan(plan, postDate);
  const category = oneOf(CATEGORIES, input.category, "The category");
  const filmerId = await founderOrNull(input.filmerId, "Who films");
  const [row] = await db
    .insert(ContentItem)
    .values({
      businessId,
      planId,
      title: titleOf(input.title),
      postDate,
      category,
      topicId: await topicOrNull(input.topicId),
      format: oneOf(FORMATS, input.format, "The format"),
      notes: textOrNull(input.notes),
      inspirationUrl: linkOrNull(input.inspirationUrl, "The inspiration link"),
      boost: input.boost ? oneOf(BOOSTS, input.boost, "Boost") : boostDefault(category),
      filmerId,
      filmBy: input.filmBy ? dayOr(input.filmBy, "Film by") : filmerId ? addDays(postDate, -FILM_LEAD_DAYS) : null,
      status: input.status ? oneOf(ITEM_STATUSES, input.status, "The status") : "idea",
      postedUrl: linkOrNull(input.postedUrl, "The posted link"),
      createdBy: personId(actor),
      updatedBy: personId(actor),
    })
    .returning({ id: ContentItem.id });
  if (!row) throw new Error("The item was not saved");
  const item = await itemById(row.id);
  return { item, taskNote: await syncFilmingTask(item, actor, channel) };
}

export async function updateItem(itemId: string, patch: ItemInput, actor: Actor, channel: Channel = "dashboard"): Promise<WriteResult> {
  const before = await itemById(itemId);
  const plan = await planLine(before.planId);
  const set: Partial<typeof ContentItem.$inferInsert> = { updatedBy: personId(actor) };
  if (patch.title !== undefined) set.title = titleOf(patch.title);
  if (patch.postDate !== undefined) {
    set.postDate = dayOr(patch.postDate, "The post date");
    checkInPlan(plan, set.postDate);
  }
  if (patch.category !== undefined) {
    set.category = oneOf(CATEGORIES, patch.category, "The category");
    // The boost follows a new category only while nobody has chosen it
    if (patch.boost === undefined && before.boost === boostDefault(before.category)) set.boost = boostDefault(set.category);
  }
  if (patch.topicId !== undefined) set.topicId = await topicOrNull(patch.topicId);
  if (patch.format !== undefined) set.format = oneOf(FORMATS, patch.format, "The format");
  if (patch.notes !== undefined) set.notes = textOrNull(patch.notes);
  if (patch.inspirationUrl !== undefined) set.inspirationUrl = linkOrNull(patch.inspirationUrl, "The inspiration link");
  if (patch.boost !== undefined) set.boost = oneOf(BOOSTS, patch.boost, "Boost");
  if (patch.filmerId !== undefined) set.filmerId = await founderOrNull(patch.filmerId, "Who films");
  if (patch.filmBy !== undefined) set.filmBy = patch.filmBy ? dayOr(patch.filmBy, "Film by") : null;
  if (patch.status !== undefined) set.status = oneOf(ITEM_STATUSES, patch.status, "The status");
  if (patch.postedUrl !== undefined) set.postedUrl = linkOrNull(patch.postedUrl, "The posted link");
  // A filmer with no film-by date gets the default, counted from the (new) post date
  const filmerId = set.filmerId !== undefined ? set.filmerId : before.filmerId;
  const filmBy = set.filmBy !== undefined ? set.filmBy : before.filmBy;
  if (filmerId && !filmBy) set.filmBy = addDays(set.postDate ?? before.postDate, -FILM_LEAD_DAYS);
  await db.update(ContentItem).set(set).where(eq(ContentItem.id, itemId));
  const item = await itemById(itemId);
  return { item, taskNote: await syncFilmingTask(item, actor, channel) };
}

export async function deleteItem(itemId: string, actor: Actor, channel: Channel = "dashboard"): Promise<void> {
  const item = await itemById(itemId);
  await closeFilmingTask(item.id, actor, channel, "The item was removed from the calendar");
  await db.delete(ContentItem).where(eq(ContentItem.id, itemId));
}

// ── Topics ───────────────────────────────────────────────────────────────────

const topicName = (value: unknown): string => {
  const name = textOrNull(value);
  if (!name) throw new ContentRuleError("A topic needs a name");
  if (name.length > 60) throw new ContentRuleError("Keep the topic's name under 60 characters");
  return name;
};

async function assertNewTopicName(name: string, exceptId?: string) {
  const topics = await listTopics();
  if (topics.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase())) throw new ContentRuleError(`There is already a topic called ${name}`);
}

export async function addTopic(input: { name?: unknown; description?: unknown }): Promise<Topic[]> {
  const businessId = await getGymBusinessId();
  const name = topicName(input.name);
  await assertNewTopicName(name);
  const topics = await listTopics();
  await db.insert(ContentTopic).values({ businessId, name, description: textOrNull(input.description), sortOrder: Math.max(0, ...topics.map((t) => t.sortOrder)) + 1 });
  return listTopics();
}

export async function updateTopic(topicId: string, patch: { name?: unknown; description?: unknown; sortOrder?: unknown; active?: unknown }): Promise<Topic[]> {
  const topics = await listTopics();
  if (!topics.some((t) => t.id === topicId)) throw new ContentRuleError("That topic isn't on the list");
  const set: Partial<typeof ContentTopic.$inferInsert> = {};
  if (patch.name !== undefined) {
    set.name = topicName(patch.name);
    await assertNewTopicName(set.name, topicId);
  }
  if (patch.description !== undefined) set.description = textOrNull(patch.description);
  if (typeof patch.sortOrder === "number" && Number.isInteger(patch.sortOrder)) set.sortOrder = patch.sortOrder;
  if (typeof patch.active === "boolean") set.active = patch.active;
  if (Object.keys(set).length) await db.update(ContentTopic).set(set).where(eq(ContentTopic.id, topicId));
  return listTopics();
}

// ── The filming task ─────────────────────────────────────────────────────────

const OPEN_TASK = ["open", "in_progress", "blocked"];
/** From here on there is nothing left to film, so no filming task */
export const FILMED: ItemStatus[] = ["filmed", "edited", "posted"];

const taskTitle = (item: CalendarItem) => `Film: ${item.title}`;
const taskDetails = (item: CalendarItem) => [`${item.format} for ${item.postDate} (${item.category})`, item.notes].filter(Boolean).join("\n");

async function closeFilmingTask(itemId: string, actor: Actor, channel: Channel, reason: string): Promise<void> {
  const task = await findTask(TASK_SOURCE, itemId);
  if (task && OPEN_TASK.includes(task.status)) await cancel(task, actor, channel, reason);
}

/**
 * Bring the item's filming task in line with the item. Returns null when the task followed, or
 * one sentence for the person when it could not (the item itself is already saved).
 */
async function syncFilmingTask(item: CalendarItem, actor: Actor, channel: Channel): Promise<string | null> {
  try {
    let task: Task | null = await findTask(TASK_SOURCE, item.id);
    const filmed = FILMED.includes(item.status);
    const dueAt = item.filmBy ? endOfDay(item.filmBy) : null;

    if (!task) {
      if (!item.filmerId || filmed) return null;
      await createTasks([{ title: taskTitle(item), details: taskDetails(item), context: { contentItemId: item.id, planId: item.planId, postDate: item.postDate }, ownerId: item.filmerId, creatorId: personId(actor) ?? item.filmerId, dueAt, source: TASK_SOURCE, sourceRef: item.id }], actor, channel);
      return null;
    }

    if (!item.filmerId) {
      if (OPEN_TASK.includes(task.status)) await cancel(task, actor, channel, "Nobody is set to film this any more");
      return null;
    }
    if (filmed) {
      if (OPEN_TASK.includes(task.status)) await complete(task, actor, channel, `Marked ${item.status} on the content calendar`);
      return null;
    }
    // Not filmed yet and someone is set to film: the task must be open, theirs, and dated
    if (!OPEN_TASK.includes(task.status)) task = await reopen(task, actor, channel);
    if (task.ownerId !== item.filmerId) task = await reassign(task, actor, channel, item.filmerId, "Changed on the content calendar");
    if ((task.dueAt?.getTime() ?? null) !== (dueAt?.getTime() ?? null)) task = await setDeadline(task, actor, channel, { dueAt }, "Film-by date changed on the content calendar");
    const details = taskDetails(item);
    if (task.title !== taskTitle(item) || (task.details ?? "") !== details) await edit(task, actor, channel, { title: taskTitle(item), details });
    return null;
  } catch (err) {
    console.error("[content] filming task did not follow item", item.id, err);
    return `Saved, but the filming task could not be updated: ${err instanceof Error ? err.message : String(err)}`;
  }
}
