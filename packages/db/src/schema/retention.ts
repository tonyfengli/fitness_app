/**
 * Area `retention`: saved copies of the Retention tab's lists, so the page, G1 Bot and the
 * morning brief open them instantly and all read the same answer.
 * Written by: /api/cron/retention-lists (every 30 minutes) and the list routes themselves when a
 * founder presses Refresh (apps/nextjs/src/lib/saved-list.ts). Naming: packages/db/NAMING.md.
 * (`retention_event` predates the one-file-per-area rule and stays in schema.ts.)
 * And the daily record: every member as they stood at the end of each day, for what GymMaster and
 * Stripe only ever show as it is now. Written by /api/cron/history. Design: docs/GYM-HISTORY.md.
 */

import { pgTable, unique } from "drizzle-orm/pg-core";

import { Business } from "../schema";

/** The latest good build of one list. One row per list: a new build replaces the last. */
export const RetentionListSnapshot = pgTable(
  "retention_list_snapshot",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    list: t.varchar({ length: 40 }).notNull(), // "payments" | "at-risk" | "frequency-alerts"
    data: t.jsonb().$type<Record<string, unknown>>().notNull(), // the list route's full answer
    builtAt: t.timestamp({ withTimezone: true }).notNull(), // when GymMaster and Stripe were read
    tookMs: t.integer().notNull(), // how long that build took
  }),
  (table) => ({
    oneRowPerList: unique("retention_list_snapshot_list").on(table.businessId, table.list),
  }),
);

/**
 * One member on one day (Pacific): how they stood at the day's last complete build. Kept because it
 * can't be looked up later: plans, prices, next charges, balances and cards have no history anywhere.
 * (Visits, payments and holds do, in GymMaster.) Rows from an earlier build of the same day, for
 * someone who has left the list since, have an older builtAt and don't count. An empty plan, price,
 * next charge, card or sign-up means nobody could tell that day; it is never read as a change.
 */
export const RetentionMemberSnapshot = pgTable(
  "retention_member_snapshot",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    day: t.date().notNull(),
    memberId: t.varchar({ length: 20 }).notNull(), // GymMaster member number
    name: t.varchar({ length: 200 }).notNull(),
    plan: t.varchar({ length: 200 }),
    planPrice: t.varchar({ length: 40 }), // as shown on the billing list: "$148/mo"
    nextCharge: t.date(),
    owed: t.numeric({ precision: 10, scale: 2, mode: "number" }).notNull(),
    cardStatus: t.varchar({ length: 20 }), // "ok" | "expired" | "none" (no card) | "wallet"
    signupIncomplete: t.boolean(), // the sign-up in GymMaster was never finished, so no card is charged
    monthlyRevenue: t.numeric({ precision: 10, scale: 2, mode: "number" }).notNull(),
    lastClass: t.date(), // the last class they came to; empty = none in the last 60 days
    daysGone: t.integer().notNull(), // counted as the at-risk list counts
    atRisk: t.boolean().notNull(), // on the at-risk list that day
    pt: t.boolean().notNull(), // personal training: their coach follows them, not the at-risk list
    excluded: t.boolean().notNull(), // taken off the at-risk list by a founder
    builtAt: t.timestamp({ withTimezone: true }).notNull(),
  }),
  (table) => ({
    oneRowPerDay: unique("retention_member_snapshot_day").on(table.businessId, table.day, table.memberId),
  }),
).enableRLS(); // closed to Supabase's public key, which the website carries
