/**
 * Area `sales`: NOT IN USE since December 28, 2026. Both tables were the memory of the shift thread, the texts to whoever
 * makes the calls. That is gone: the list is the board in Kilo, read each time (docs/SALES-PROCESS.md, "The list").
 * Nothing reads or writes them any more. They stand here so that `pnpm db:push` doesn't drop them unasked.
 * enableRLS keeps both closed to Supabase's public key, which the website and the TV app carry.
 */

import { index, pgTable, unique } from "drizzle-orm/pg-core";

import { Business } from "../schema";

/** One morning or afternoon. A practice shift stands beside the real one of the same day and never counts for the next list. */
export const SalesShift = pgTable(
  "sales_shift",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    day: t.date().notNull(),
    half: t.varchar({ length: 10 }).notNull(), // "morning" | "afternoon"
    practice: t.boolean().notNull().default(false),
    clockAt: t.timestamp({ withTimezone: true }), // practice only: what time it is in the practice; null = the practice is over
    heardAt: t.timestamp({ withTimezone: true }), // when the caller last said something; null = not once this shift
    busyUntil: t.timestamp({ withTimezone: true }), // "in class until 10": nothing is sent before it
    texts: t.jsonb().$type<Record<string, unknown>[]>().notNull().default([]), // what the caller was sent, oldest first: { id, at, kind, to, text }
    draft: t.jsonb().$type<Record<string, unknown>>(), // what they were asked to confirm; emptied when it is saved
    met: t.jsonb().$type<string[]>().notNull().default([]), // Kilo ids that came in during the shift and were looked at, so nobody is announced twice
    closedAt: t.timestamp({ withTimezone: true }), // when what was left was handed over
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => ({
    oneRowPerShift: unique("sales_shift_half").on(table.businessId, table.day, table.half, table.practice),
  }),
).enableRLS();

/** One person or task of a shift: on its list, or in the pile behind it that is only shown when the caller wants more */
export const SalesShiftItem = pgTable(
  "sales_shift_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    shiftId: t
      .uuid()
      .notNull()
      .references(() => SalesShift.id, { onDelete: "cascade" }),
    kind: t.varchar({ length: 10 }).notNull(), // "lead" | "payment" | "quiet" | "welcome" | "task"
    ref: t.varchar({ length: 40 }).notNull(), // Kilo's contact id, the GymMaster member number, or the team_task id
    name: t.varchar({ length: 200 }).notNull(), // the full name, or the task's title
    label: t.varchar({ length: 200 }).notNull(), // what the thread calls them: "Dana", or "Dana S." when there are two
    why: t.varchar({ length: 160 }).notNull(), // "new today", "card declined", "16 days away"
    cantWait: t.boolean().notNull(), // left over, it goes to the next caller; the rest waits for the next day
    place: t.integer().notNull(), // the order of the list, the pile after it
    status: t.varchar({ length: 12 }).notNull(), // "pile" | "open" | "done" | "handed_over" | "tomorrow"
    shownAt: t.timestamp({ withTimezone: true }), // when the caller first saw it
    outcome: t.varchar({ length: 12 }), // "visit" | "closed" | "talked" | "no_answer" | "voicemail" | "texted" | "done" | "moved"
    said: t.varchar({ length: 300 }), // what the caller told about it, in a few words
    backOn: t.date(), // not on a list again before this day
    visitAt: t.timestamp({ withTimezone: true }), // when a lead said they are coming
    savedTo: t.varchar({ length: 12 }), // "kilo" | "outreach" | "tasks" | "practice"; null = nowhere but here
    doneAt: t.timestamp({ withTimezone: true }),
    about: t.jsonb().$type<Record<string, unknown>>().notNull().default({}), // the facts behind it: which conversation, which visit, the call Kilo shows. Never anybody's words
  }),
  (table) => ({
    oncePerShift: unique("sales_shift_item_ref").on(table.shiftId, table.kind, table.ref),
    byPerson: index("idx_sales_shift_item_ref").on(table.businessId, table.kind, table.ref),
  }),
).enableRLS();
