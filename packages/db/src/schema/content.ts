/**
 * Area `content`: the gym's own content calendar. What ELEV8 plans to post, when, why, and who
 * films it. A plan is one planning span (two weeks by default); its items are the posts.
 * Written by: the calendar library (apps/nextjs/src/lib/content) only, through
 * /api/agent/content: a founder on the dashboard's Content tab, or the gym Chief of Staff
 * acting for the founder who wrote to it.
 * An item's "who films" becomes a team task (team_task, source "content", sourceRef = item id),
 * so filming is chased by the same accountability layer as every other commitment.
 * No member data. Naming: packages/db/NAMING.md.
 */

import { index, pgEnum, pgTable, unique } from "drizzle-orm/pg-core";

import { user } from "../auth-schema";
import { Business } from "../schema";

/**
 * Why a post exists (the franchisor's planning system, agreed with HQ Nov 13 2026):
 * attract = pull new people to the page · grow = win followers · nurture = serve the people
 * already following (updates, tips, community) · convert = ask for the visit or the sale.
 * Aim: at least one of each every week. The same four values as intel_category (collected posts).
 */
export const contentCategoryEnum = pgEnum("content_category", ["attract", "grow", "nurture", "convert"]);

export const contentFormatEnum = pgEnum("content_format", ["reel", "carousel", "static", "story"]);

/** idea: on the calendar, not agreed yet · approved: agreed at the Monday review · filmed · edited · posted */
export const contentItemStatusEnum = pgEnum("content_item_status", ["idea", "approved", "filmed", "edited", "posted"]);

/** Whether to pay to boost the post. undecided = a candidate, settled at the review. */
export const contentBoostEnum = pgEnum("content_boost", ["yes", "no", "undecided"]);

/** draft: being filled in · ready: filled, waiting for the Monday review · reviewed: gone through at the meeting */
export const contentPlanStatusEnum = pgEnum("content_plan_status", ["draft", "ready", "reviewed"]);

/**
 * One planning span of the content calendar: the days it covers, when it should be filled in
 * and when the team reviews it. Two weeks by default; any span is allowed. A test plan
 * (isTest) is a rehearsal: it never shows among the real plans.
 */
export const ContentPlan = pgTable(
  "content_plan",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    startsOn: t.date().notNull(), // first day covered, a calendar day (Pacific)
    endsOn: t.date().notNull(), // last day covered, inclusive
    fillBy: t.date(), // the day the plan should be filled in by; null = not set
    reviewOn: t.date(), // the Monday meeting that reviews it; null = not set
    status: contentPlanStatusEnum().notNull().default("draft"),
    ownerId: t.text().references(() => user.id, { onDelete: "set null" }), // who fills it in (the marketing partner)
    note: t.text(),
    isTest: t.boolean().notNull().default(false),
    createdBy: t.text().references(() => user.id, { onDelete: "set null" }),
    createdAt: t.timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: t
      .timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  }),
  (table) => ({
    byStart: index("idx_content_plan_start").on(table.businessId, table.startsOn),
  }),
);

/**
 * What a post is about, as a list the founders manage (the gym's themes: faith, fitness,
 * recovery, …). Separate from the category, which says why the post exists. A retired topic
 * (active false) stays on past items and is no longer offered for new ones.
 */
export const ContentTopic = pgTable(
  "content_topic",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    name: t.varchar({ length: 60 }).notNull(),
    description: t.text(),
    sortOrder: t.smallint().notNull().default(0),
    active: t.boolean().notNull().default(true),
    createdAt: t.timestamp({ withTimezone: true }).defaultNow().notNull(),
  }),
  (table) => ({
    oneName: unique("content_topic_name").on(table.businessId, table.name),
  }),
);

/**
 * One planned post. Title, post date, category and format are required; the rest is filled in
 * as the plan firms up. filmerId and filmBy drive the filming task; postedUrl ties the item to
 * the real post once it is up (and later to its results in intel_post).
 */
export const ContentItem = pgTable(
  "content_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    planId: t
      .uuid()
      .notNull()
      .references(() => ContentPlan.id, { onDelete: "cascade" }),
    title: t.varchar({ length: 160 }).notNull(),
    postDate: t.date().notNull(), // the day it goes up, a calendar day (Pacific)
    category: contentCategoryEnum().notNull(),
    topicId: t.uuid().references(() => ContentTopic.id, { onDelete: "set null" }),
    format: contentFormatEnum().notNull(),
    notes: t.text(), // the hook (first line or first slide) and talking points
    inspirationUrl: t.text(), // where the idea came from: a post HQ shared, a competitor's reel
    boost: contentBoostEnum().notNull().default("undecided"),
    filmerId: t.text().references(() => user.id, { onDelete: "set null" }), // the founder who films it
    filmBy: t.date(), // footage due; defaults to a week before the post date
    status: contentItemStatusEnum().notNull().default("idea"),
    postedUrl: t.text(), // the post's link once it is up
    createdBy: t.text().references(() => user.id, { onDelete: "set null" }),
    updatedBy: t.text().references(() => user.id, { onDelete: "set null" }),
    createdAt: t.timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: t
      .timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  }),
  (table) => ({
    byPlan: index("idx_content_item_plan_date").on(table.planId, table.postDate),
  }),
);
