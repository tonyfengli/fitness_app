/**
 * Area `lead`: what really happened to each person who showed interest in the gym, worked out by code
 * from records nobody has to keep tidy: Kilo's message log and calendar, GymMaster's visits and
 * payments, and the member lists the founders finalize each month (kpi_monthly_snapshot). Kilo's sales
 * cards are only compared with it (the fix list), never counted. Next to it, what an assistant
 * answered after reading a lead's messages, so the same messages aren't read twice.
 * Written by: /api/cron/history every hour (apps/nextjs/src/lib/lead-record/sync.ts) and the
 * lead_answers tool (apps/nextjs/src/lib/mcp/changes/leads.ts). Nothing here goes back to Kilo.
 * No phone number, email or message is kept: those stay in Kilo and are read when asked for.
 * enableRLS keeps them closed to Supabase's public key, which the website and the TV app carry and
 * which can read a table without it. The gym app connects as the tables' owner, so it isn't held back.
 * Design: docs/GYM-HISTORY.md. Naming: packages/db/NAMING.md.
 */

import { index, pgTable, unique } from "drizzle-orm/pg-core";

import { Business } from "../schema";

/**
 * One Kilo contact and how far they got. Worked out again every hour from the records, so a rule that
 * changes applies to everyone, back to the first lead (October 2026). A step's date is the first time
 * it happened; empty means there is no sign of it. Someone who isn't a lead stays, with the reason in leftOut.
 */
export const Lead = pgTable(
  "lead",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    kiloId: t.varchar({ length: 40 }).notNull(), // Kilo's contact id
    name: t.varchar({ length: 200 }).notNull(),
    cameInAt: t.timestamp({ withTimezone: true }).notNull(), // when Kilo got the contact
    loaded: t.boolean().notNull().default(false), // put into Kilo with a whole list at once: cameInAt is that day, not the day they came in
    leftOut: t.varchar({ length: 60 }), // why they aren't counted as a lead ("already a member", "second contact of the same person", "no longer in Kilo"); null = counted
    source: t.varchar({ length: 60 }).notNull(), // where they came from, grouped ("Instagram ads")
    sourceFrom: t.varchar({ length: 20 }).notNull(), // "kilo": source or tags · "form": their own answer · "first_contact": how they first reached us · "none"
    wants: t.varchar({ length: 20 }), // "classes" | "open_gym" | "personal_training", from what they booked or ticked; null = never said
    owner: t.varchar({ length: 80 }), // who has them in Kilo, by name
    card: t.varchar({ length: 80 }), // the sales card's column now; null = no card
    cardStatus: t.varchar({ length: 20 }), // "open" | "won" | "lost" | "abandoned"
    reachedOutAt: t.timestamp({ withTimezone: true }), // the first text, email, Instagram message or call by a person; automatic ones don't count
    reachedOutBy: t.varchar({ length: 80 }), // null when it was sent from Instagram itself: Kilo doesn't know who
    talkedAt: t.timestamp({ withTimezone: true }), // the first time they wrote, or spoke on a call
    bookedOn: t.date(), // the day they first booked a visit. GymMaster doesn't say when a class was booked: then the day it was first seen here, or the day of the class
    showedOn: t.date(), // the first visit they came to
    joinedOn: t.date(), // the first membership payment since they came in; when another member pays for them, the end of the finalized month they came onto the member list
    joinedPlan: t.varchar({ length: 20 }), // what they bought, same words as `wants`
    listed: t.varchar({ length: 10 }), // the gym's member list, the finalized months brought up to today: "now" = on it · "left" = off it since they joined, their plan is over, or a member long ago · null = not on it (yet)
    noShowOn: t.date(), // the last visit they missed
    nextVisitOn: t.date(), // a visit still to come
    unmarkedOn: t.date(), // the oldest past appointment nobody marked as showed or no-show in Kilo
    lastWordAt: t.timestamp({ withTimezone: true }), // the last message or call by either side, automatic ones aside
    lastWordBy: t.varchar({ length: 10 }), // "them" | "us". Whether something of theirs still needs an answer is log.owed
    optedOut: t.boolean().notNull().default(false), // they asked not to be texted (Kilo's do-not-disturb, for texts or for everything): never chase them by text
    memberId: t.varchar({ length: 20 }), // their GymMaster number, once they are found there
    matchedBy: t.varchar({ length: 10 }), // how: "number" (Kilo has it) | "phone" | "email" | "name"
    log: t.jsonb().$type<Record<string, unknown>>().notNull(), // what their messages showed (LogFacts), so a quiet lead isn't read again
    seen: t.text().notNull(), // how their conversation and card stood when the log was read; different = read again
    checkedAt: t.timestamp({ withTimezone: true }).notNull(), // the last run that worked this row out
  }),
  (table) => ({
    oneRowPerContact: unique("lead_kilo_id").on(table.businessId, table.kiloId),
    byArrival: index("idx_lead_came_in").on(table.businessId, table.cameInAt),
  }),
).enableRLS();

/**
 * What an assistant answered after reading one lead's messages: picked from fixed lists
 * (apps/nextjs/src/lib/lead-record/answers.ts), so the answers can be counted. Only ever added to:
 * the newest one counts, the older ones stay. A lead who writes again after readUpTo is up for
 * reading again; what we write is nothing new to read.
 */
export const LeadReading = pgTable(
  "lead_reading",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    leadId: t
      .uuid()
      .notNull()
      .references(() => Lead.id, { onDelete: "cascade" }),
    isLead: t.boolean().notNull(), // false: someone selling, a job seeker, a friend, a member with a question
    wants: t.varchar({ length: 20 }).notNull(),
    blocker: t.varchar({ length: 20 }).notNull(), // what is in the way of booking or joining
    interest: t.varchar({ length: 20 }).notNull(),
    promised: t.varchar({ length: 20 }).notNull(), // the last thing we said we'd do that the messages don't show done
    summary: t.varchar({ length: 300 }).notNull(), // one sentence, so it doesn't have to be read again
    readUpTo: t.timestamp({ withTimezone: true }).notNull(), // everything said until then was read
    readBy: t.varchar({ length: 80 }).notNull(), // the assistant and its trace in Langfuse: "grok:3f…"
    readAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => ({
    byLead: index("idx_lead_reading_lead").on(table.businessId, table.leadId, table.readAt),
  }),
).enableRLS();
