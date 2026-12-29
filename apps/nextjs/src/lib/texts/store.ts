/**
 * The texts on record (table text_message; what the rows mean: packages/db/src/schema/text.ts), and what they
 * are for: nobody gets a text twice, a send that was cut off can be told from one that is done, and a text
 * that went out through Kilo's API counts as the founder's it was sent for.
 */

import { and, desc, eq, gte, inArray, isNotNull, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { TeamProfile, TextMessage, user } from "@acme/db/schema";

import type { KiloMessage } from "../kilo-leads-core";
import { getGymBusinessId } from "../business";
import { kindOf } from "../kilo-leads-core";

export type TextRow = typeof TextMessage.$inferSelect;
export type TextState = "waiting" | "sending" | "sent" | "failed" | "unsure" | "skipped";
type NewText = Pick<TextRow, "kiloId" | "name" | "wordsHash" | "card" | "isReply" | "waitingSince">;
type Send = Pick<TextRow, "send" | "forUserId" | "kiloLogin" | "sentThrough">;

/** Someone on the list of a send that began longer ago than this was never reached: /api/mcp gets five minutes */
const CUT_OFF_MS = 5.5 * 60_000;
/** One text is handed over within a minute, with every try. After this, whoever was at it was cut off. */
export const DOUBT_MS = 2 * 60_000;
const COUNTS: TextState[] = ["waiting", "sending", "sent", "unsure"];
/** Kilo won't say anything else about a text any more */
export const isFinal = (delivery: string | null) => /^(delivered|undelivered|failed|opt_out|read|opened)$/.test(delivery ?? "");
/** It went out and never arrived */
export const isLost = (delivery: string | null) => /^(undelivered|failed|opt_out)$/.test(delivery ?? "");
/** They got it, may have got it, or are about to: not a text that failed or didn't arrive, nor one nobody got round to */
export const mayHaveGone = (t: Pick<TextRow, "state" | "startedAt" | "delivery">, now = Date.now()) =>
  COUNTS.includes(t.state as TextState) && !isLost(t.delivery) && (t.state !== "waiting" || now - t.startedAt.getTime() < CUT_OFF_MS);

/** Email address and phone number of every founder: how their own contact in Kilo is recognized */
export async function teamAddresses(): Promise<{ userId: string; name: string; email: string; phone: string | null }[]> {
  return db
    .select({ userId: user.id, name: user.name, email: user.email, phone: user.phone })
    .from(TeamProfile)
    .innerJoin(user, eq(user.id, TeamProfile.userId))
    .where(and(eq(TeamProfile.businessId, await getGymBusinessId()), eq(TeamProfile.active, true)));
}

export async function textsSince(since: Date): Promise<TextRow[]> {
  return db
    .select()
    .from(TextMessage)
    .where(and(eq(TextMessage.businessId, await getGymBusinessId()), gte(TextMessage.startedAt, since)))
    .orderBy(desc(TextMessage.startedAt));
}

/** Everybody one send was for */
export async function textsOfSend(send: string): Promise<TextRow[]> {
  return db
    .select()
    .from(TextMessage)
    .where(and(eq(TextMessage.businessId, await getGymBusinessId()), eq(TextMessage.send, send)))
    .orderBy(TextMessage.name);
}

/**
 * Write down everybody a send is for, before the first text goes out. Answers with why it can't begin
 * instead, and writes nothing, when that code was used before, or when one of them got the same words since
 * `sameSince` or is about to. One at a time, so of two calls in the same moment only one gets to send.
 */
export async function beginSend(send: Send, people: NewText[], sameSince: Date): Promise<{ rows: TextRow[] } | { used: TextRow[] } | { same: TextRow[] }> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('text_message'))`);
    const used = await tx.select().from(TextMessage).where(and(eq(TextMessage.businessId, businessId), eq(TextMessage.send, send.send)));
    if (used.length) return { used };
    const lately = await tx
      .select()
      .from(TextMessage)
      .where(and(eq(TextMessage.businessId, businessId), gte(TextMessage.startedAt, sameSince), inArray(TextMessage.kiloId, people.map((p) => p.kiloId))));
    const same = lately.filter((t) => mayHaveGone(t) && people.some((p) => p.kiloId === t.kiloId && p.wordsHash === t.wordsHash));
    if (same.length) return { same };
    return { rows: await tx.insert(TextMessage).values(people.map((p) => ({ ...p, ...send, businessId, state: "waiting" satisfies TextState }))).returning() };
  });
}

/** Take one text to send. False when somebody else has it already. */
export async function takeTurn(id: string): Promise<boolean> {
  const taken = await db
    .update(TextMessage)
    .set({ state: "sending" satisfies TextState, startedAt: new Date() })
    .where(and(eq(TextMessage.id, id), eq(TextMessage.state, "waiting")))
    .returning({ id: TextMessage.id });
  return taken.length === 1;
}

/** How a text went, as far as it is known now */
export async function settle(id: string, how: { state: TextState; messageId?: string; why?: string }): Promise<void> {
  await db.update(TextMessage).set({ ...how, why: how.why?.slice(0, 300) ?? null, settledAt: new Date() }).where(eq(TextMessage.id, id));
  known.at = 0; // whoever reads messages next has to know this one
}

/** What was seen in Kilo afterwards: whether it arrived, from which number it left, and where the card is now */
export async function noteAfter(ids: string[], seen: Partial<Pick<TextRow, "delivery" | "leftFrom" | "cardMovedTo" | "cardCheckedAt">>): Promise<void> {
  const { leftFrom, delivery } = seen;
  if (ids.length) await db.update(TextMessage).set({ ...seen, ...(delivery && { delivery: delivery.slice(0, 20) }), ...(leftFrom && { leftFrom: leftFrom.slice(0, 20) }) }).where(inArray(TextMessage.id, ids));
}

/** The send was stopped: whoever is still waiting won't get it */
export async function skipRest(send: string, why: string): Promise<void> {
  await db
    .update(TextMessage)
    .set({ state: "skipped" satisfies TextState, why: why.slice(0, 300), settledAt: new Date() })
    .where(and(eq(TextMessage.businessId, await getGymBusinessId()), eq(TextMessage.send, send), eq(TextMessage.state, "waiting")));
}

// ---------------------------------------------------------------------------
// Whose text it was

interface Ours {
  kiloId: string;
  kiloLogin: string | null;
  isReply: boolean;
}
/** Our note of Kilo's id for a text is written a moment after Kilo has the text */
const LATE_MS = 60_000;
const FRESH_MS = 5_000;
/** One that Kilo didn't answer for may be found, and written down, a good while after it went out */
const STALE_MS = 5 * 60_000;
const known: { at: number; texts: Map<string, Ours> } = { at: 0, texts: new Map() };
let failedAt = 0;
let reading: Promise<void> | null = null;

/** Reading Kilo's messages never waits long for this, and never fails over it: every tool of the gym app that shows them goes through here */
const GIVE_UP_MS = 2_000;
/** What goes on to say who waits for an answer has more time: a database that just woke up takes a few seconds */
const PATIENT_MS = 10_000;
async function orElse<T>(work: Promise<T>, otherwise: T, giveUpMs = GIVE_UP_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), giveUpMs);
  });
  try {
    return await Promise.race([work, tooSlow]);
  } catch (err) {
    console.warn("[texts] our own texts couldn't be read:", err instanceof Error ? err.message.slice(0, 120) : err);
    return otherwise;
  } finally {
    clearTimeout(timer);
  }
}

async function readOurTexts(giveUpMs?: number): Promise<void> {
  const at = Date.now();
  const read = async () =>
    db
      .select({ messageId: TextMessage.messageId, kiloId: TextMessage.kiloId, kiloLogin: TextMessage.kiloLogin, isReply: TextMessage.isReply })
      .from(TextMessage)
      .where(and(eq(TextMessage.businessId, await getGymBusinessId()), isNotNull(TextMessage.messageId)));
  const rows = await orElse(read(), null, giveUpMs);
  // Without it, a text looks like one Kilo sent by itself
  if (rows) Object.assign(known, { at, texts: new Map(rows.map(({ messageId, ...ours }) => [messageId ?? "", ours])) });
  else failedAt = at;
}

/** Our texts by Kilo's id for them. What was read stays good for a while, for messages from before it was read. */
async function ourTexts(newest: number): Promise<Map<string, Ours>> {
  const now = Date.now();
  const age = now - known.at;
  const isGood = age < FRESH_MS || (age < STALE_MS && known.at - LATE_MS > newest);
  if (!isGood && now - failedAt > LATE_MS) await (reading ??= readOurTexts().finally(() => (reading = null)));
  return known.texts;
}

/**
 * How many of our texts each contact got, read just now: the hourly record reads a conversation again when one
 * more is known. Ask this before reading conversations to say who waits: whose text was whose is known then.
 */
export async function ourTextsEach(): Promise<Map<string, number>> {
  await readOurTexts(PATIENT_MS);
  const each = new Map<string, number>();
  for (const { kiloId } of known.texts.values()) each.set(kiloId, (each.get(kiloId) ?? 0) + 1);
  return each;
}

/**
 * Who had the last word when a text of ours went to them that was no answer (a greeting to a group), and Kilo's
 * ids of those texts. In Kilo the last word is ours since then, and they still wait.
 */
export async function passedOver(since: Date): Promise<Map<string, Set<string>>> {
  const read = async () =>
    db
      .select({ kiloId: TextMessage.kiloId, messageId: TextMessage.messageId })
      .from(TextMessage)
      .where(and(eq(TextMessage.businessId, await getGymBusinessId()), gte(TextMessage.startedAt, since), isNotNull(TextMessage.waitingSince), isNotNull(TextMessage.messageId)));
  const byContact = new Map<string, Set<string>>();
  for (const { kiloId, messageId } of await orElse(read(), [], PATIENT_MS)) byContact.set(kiloId, (byContact.get(kiloId) ?? new Set()).add(messageId ?? ""));
  return byContact;
}

/**
 * Kilo has no name on a text that came through its API, and one without a name counts as automatic. The ones
 * we sent for a founder get that founder's login, as if typed in Kilo. One that is no answer to them (a greeting
 * to a group) stays automatic, so whoever is waiting for an answer isn't taken for answered.
 */
export async function creditTexts<M extends Pick<KiloMessage, "id" | "direction" | "messageType" | "dateAdded">>(messages: M[]): Promise<M[]> {
  const texts = messages.filter((m) => m.direction === "outbound" && kindOf(m) === "text");
  if (!texts.length) return messages;
  const ours = await ourTexts(Math.max(...texts.map((m) => Date.parse(m.dateAdded))));
  if (!ours.size) return messages;
  return messages.map((m) => {
    const text = ours.get(m.id);
    return text ? { ...m, ...(text.kiloLogin && { userId: text.kiloLogin }), source: text.isReply ? "app" : "workflow" } : m;
  });
}
