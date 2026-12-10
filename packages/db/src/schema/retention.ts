/**
 * Area `retention`: saved copies of the Retention tab's lists, so the page, G1 Bot and the
 * morning brief open them instantly and all read the same answer.
 * Written by: /api/cron/retention-lists (every 30 minutes) and the list routes themselves when a
 * founder presses Refresh (apps/nextjs/src/lib/saved-list.ts). Naming: packages/db/NAMING.md.
 * (`retention_event` predates the one-file-per-area rule and stays in schema.ts.)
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
