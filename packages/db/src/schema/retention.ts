/**
 * Area `retention`: saved copies of the Retention tab's lists, so the page, G1 Bot and the
 * morning brief open them instantly and all read the same answer.
 * Written by: /api/cron/retention-lists (every 30 minutes) and the list routes themselves when a
 * founder presses Refresh (apps/nextjs/src/lib/saved-list.ts). Naming: packages/db/NAMING.md.
 * (`retention_event` predates the one-file-per-area rule and stays in schema.ts.)
 * And the daily record: every member as they stood at the end of each day, for what GymMaster and
 * Stripe only ever show as it is now. Written by /api/cron/history. Design: docs/GYM-HISTORY.md.
 * And the members on the sales list each day, and who was taken off it. Design: docs/SALES-PROCESS.md, "Members on the list".
 */

import { index, pgTable, unique } from "drizzle-orm/pg-core";

import { user } from "../auth-schema";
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

/**
 * One member on the sales list of one day (Pacific): at most four a day, saved once by the first list of the day, so every
 * later list ticks off the same four. Only somebody a founder took off the list (`retention_member_off`) is replaced. They are an
 * assistant's choice; whoever owes money is on a line of its own by a fixed rule and isn't kept here. Whether they are done isn't kept: it is worked out from Kilo and GymMaster each time.
 * Written by the assistants' member_picks tool (apps/nextjs/src/lib/member-list/store.ts).
 */
export const RetentionMemberPick = pgTable(
  "retention_member_pick",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    day: t.date().notNull(),
    place: t.integer().notNull(), // 1 to 4, from the top of the list
    memberId: t.varchar({ length: 20 }).notNull(), // GymMaster member number
    name: t.varchar({ length: 200 }).notNull(),
    reason: t.varchar({ length: 20 }).notNull(), // "welcome" (new) | "come_back" (get them into a class); decides what ticks them off
    line: t.varchar({ length: 80 }).notNull(), // what the list says behind the name: "3 weeks quiet"
    why: t.varchar({ length: 400 }).notNull(), // why them today
    pickedBy: t.varchar({ length: 80 }).notNull(), // the assistant and its trace in Langfuse: "grok:3f…"
    pickedAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => ({
    onceADay: unique("retention_member_pick_member").on(table.businessId, table.day, table.memberId),
    onePerPlace: unique("retention_member_pick_place").on(table.businessId, table.day, table.place),
  }),
).enableRLS();

/**
 * One member a founder took off the sales list, from then until they are put back: neither on the payments line nor among the
 * four of a day, however much they owe or however long they stay away. Putting them back fills in `backAt`; taken off again
 * they get a new row, so a member has at most one without `backAt` (the code sees to it). They don't count as owing anywhere
 * else either (apps/nextjs/src/lib/payments/rules.ts), and stay a member.
 * Written by the assistants' member_off tool (apps/nextjs/src/lib/member-list/store.ts).
 */
export const RetentionMemberOff = pgTable(
  "retention_member_off",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    memberId: t.varchar({ length: 20 }).notNull(), // GymMaster member number
    name: t.varchar({ length: 200 }).notNull(),
    reason: t.varchar({ length: 300 }), // in the founder's words, when they gave one; the Payments tab shows it
    offAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
    offBy: t.text().references(() => user.id, { onDelete: "set null" }), // the founder who asked for it
    backAt: t.timestamp({ withTimezone: true }), // empty = still off
    backBy: t.text().references(() => user.id, { onDelete: "set null" }),
  }),
  (table) => ({
    byMember: index("idx_retention_member_off_member").on(table.businessId, table.memberId),
  }),
).enableRLS();
