/**
 * Area `text`: the texts an assistant sends through Kilo for a founder, to leads, members and the team.
 * Written by: apps/nextjs/src/lib/texts (the text_send tool) only. Kilo stays the record of what was
 * said: neither the words nor a phone number is kept here. enableRLS keeps the table closed to
 * Supabase's public key, which the website and the TV app carry; the gym app connects as its owner.
 * Design: docs/TEXTING.md. Naming: packages/db/NAMING.md.
 */

import { index, pgTable, unique } from "drizzle-orm/pg-core";

import { user } from "../auth-schema";
import { Business } from "../schema";

/**
 * One text to one person. Everybody a send is for is written down before the first text goes out, so
 * nobody gets one twice, and a send that was cut off shows who is still without. It is also how the gym
 * app knows whose text it was: Kilo has no name for a text that came through its API.
 */
export const TextMessage = pgTable(
  "text_message",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    businessId: t
      .uuid()
      .notNull()
      .references(() => Business.id, { onDelete: "cascade" }),
    send: t.varchar({ length: 20 }).notNull(), // the code of the preview the founder said yes to: every text of one send has the same, and it is good once
    kiloId: t.varchar({ length: 40 }).notNull(), // who it is for: Kilo's contact id
    name: t.varchar({ length: 200 }).notNull(), // what they were called in the preview
    wordsHash: t.varchar({ length: 64 }).notNull(), // to know the same words again; the words themselves are in Kilo
    state: t.varchar({ length: 20 }).notNull(), // "waiting" (not tried yet) | "sending" | "sent" (Kilo took it) | "failed" | "unsure" (Kilo didn't answer: it may have gone out) | "skipped" (the send was stopped before them)
    why: t.varchar({ length: 300 }), // of failed, unsure and skipped
    messageId: t.varchar({ length: 40 }), // Kilo's id of the text
    delivery: t.varchar({ length: 20 }), // what Kilo last said about it: "delivered", "undelivered", ...; null = not asked yet
    leftFrom: t.varchar({ length: 20 }), // the gym's number it left from, as Kilo said afterwards; null = not seen
    card: t.varchar({ length: 80 }), // the column their open sales card was in before the text; null = no open card
    cardMovedTo: t.varchar({ length: 80 }), // where it was right after, when that is another column: Kilo's own automations move cards
    cardCheckedAt: t.timestamp({ withTimezone: true }), // when the board was looked at after the text; null = nobody knows whether the card moved
    isReply: t.boolean().notNull(), // it counts as us getting back to them. false: a greeting to a group, or a text to several that wasn't the answer this one waits for
    waitingSince: t.date(), // of one that is no reply: the day they last wrote or called, when nobody had since. They still wait. null = the last word was ours
    forUserId: t.text().references(() => user.id, { onDelete: "set null" }), // the founder it was sent for
    kiloLogin: t.varchar({ length: 40 }), // that founder's login in Kilo: where messages are read, the text counts as theirs
    sentThrough: t.varchar({ length: 80 }).notNull(), // the assistant and its trace in Langfuse: "bubbz:3f…"
    startedAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(), // when it was written down, then when it was handed to Kilo
    settledAt: t.timestamp({ withTimezone: true }), // when it was known how that went
  }),
  (table) => ({
    onePerPersonInASend: unique("text_message_send_person").on(table.businessId, table.send, table.kiloId),
    byPerson: index("idx_text_message_person").on(table.businessId, table.kiloId, table.startedAt),
    byTime: index("idx_text_message_started").on(table.businessId, table.startedAt),
  }),
).enableRLS();
