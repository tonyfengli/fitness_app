/**
 * Who waits for an answer, from made-up conversations in Kilo (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/kilo-leads.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { KiloMessage } from "./kilo-leads-core";
import { waitingLeads } from "./kilo-leads";
import { MEMBER_TAG } from "./kilo-leads-core";

Object.assign(process.env, { KILO_API_TOKEN: "made-up", KILO_LOCATION_ID: "gym" }); // eslint-disable-line no-restricted-properties -- made up, for this test alone

const HOUR = 3600_000;
const now = Date.now();
type Said = [hoursAgo: number, direction: "inbound" | "outbound", body: string, over?: Partial<KiloMessage>];
const GREETING: Partial<KiloMessage> = { source: "api" };
const BY_HAND: Partial<KiloMessage> = { source: "app", userId: "u-dana" };
/** What was said with everyone, newest first; `greeting` is a text of ours to a group */
const TALKS: Record<string, { tags?: string[]; said: Said[] }> = {
  kWaits: { said: [[1, "outbound", "Happy New Year!", GREETING], [30, "inbound", "Can I still come on Monday?"], [40, "outbound", "Hi there", BY_HAND]] },
  kAnswered: { said: [[1, "outbound", "Yes, see you then", BY_HAND], [2, "outbound", "Happy New Year!", GREETING], [30, "inbound", "Is there parking?"]] },
  kWroteAgain: { said: [[1, "inbound", "Same to you! And my question?"], [2, "outbound", "Happy New Year!", GREETING], [30, "inbound", "Do you have childcare?"]] },
  kClient: { tags: [MEMBER_TAG], said: [[1, "outbound", "Happy New Year!", GREETING], [30, "inbound", "Freeze me please"]] },
  kQuiet: { said: [[1, "outbound", "Happy New Year!", GREETING], [50, "outbound", "Come try a class", BY_HAND]] },
  kLongAgo: { said: [[1, "outbound", "Happy New Year!", GREETING], [24 * 20, "inbound", "Hello?"]] },
};
const messages = (contact: string) =>
  TALKS[contact]!.said.map(([ago, direction, body, over], i) => ({ id: `${contact} ${i}`, direction, body, dateAdded: new Date(now - ago * HOUR).toISOString(), messageType: "TYPE_SMS", ...over }));
const CONVERSATIONS = Object.entries(TALKS).map(([contactId, { tags = [], said }]) => ({
  id: `talk-${contactId}`, contactId, fullName: contactId, tags, unreadCount: 0,
  lastMessageDate: now - said[0]![0] * HOUR, lastMessageDirection: said[0]![1], lastMessageType: "TYPE_SMS", lastMessageBody: said[0]![2],
}));

let asked: string[] = [];
globalThis.fetch = (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  asked.push(url.pathname);
  const talk = /conversations\/talk-(\w+)\/messages/.exec(url.pathname)?.[1];
  if (talk) return Promise.resolve(Response.json({ messages: { messages: messages(talk), nextPage: false } }));
  if (url.pathname.endsWith("/conversations/search")) {
    const wanted = url.searchParams.get("lastMessageDirection");
    return Promise.resolve(Response.json({ conversations: CONVERSATIONS.filter((c) => !wanted || c.lastMessageDirection === wanted) }));
  }
  if (url.pathname.endsWith("/pipelines")) return Promise.resolve(Response.json({ pipelines: [{ id: "s2c", name: "S2C", stages: [] }] }));
  if (url.pathname.endsWith("/users/")) return Promise.resolve(Response.json({ users: [{ id: "u-dana", name: "Dana Sample" }] }));
  return Promise.resolve(Response.json({ opportunities: [] }));
};
/** Everyone but one of them was waiting when the greeting went out */
const greeted = () => Promise.resolve(new Map(Object.keys(TALKS).filter((k) => k !== "kQuiet").map((k) => [k, new Set(messages(k).filter((m) => m.source === "api").map((m) => m.id))])));
const nobody = () => Promise.resolve(new Map<string, Set<string>>());

test("a lead who waits for an answer is still on the list after a greeting to a group", async () => {
  const { rows } = await waitingLeads(undefined, 100, greeted);
  assert.deepEqual(rows.map((r) => [r.contactId, r.said, r.lastWroteAt]), [
    ["kWaits", "Can I still come on Monday?", new Date(now - 30 * HOUR).toISOString()],
    ["kWroteAgain", "Same to you! And my question?", new Date(now - HOUR).toISOString()],
  ]);
  assert.equal(rows[0]!.lastFromUs?.said, "Hi there", "the greeting isn't taken for something said by hand");
  assert.ok(!asked.some((path) => /kQuiet|kClient/.test(path)), "nobody else is read for it");
});

test("the same for a moment in the past", async () => {
  const waiting = async (hoursAgo: number) => (await waitingLeads(now - hoursAgo * HOUR, 100, greeted)).rows.map((r) => r.contactId).sort();
  assert.deepEqual(await waiting(0.5), ["kWaits", "kWroteAgain"]);
  assert.deepEqual(await waiting(1.5), ["kAnswered", "kWaits", "kWroteAgain"], "after the greeting, before anybody answered");
  assert.deepEqual(await waiting(35), []);
});

test("without such a text nothing more is asked of Kilo", async () => {
  asked = [];
  assert.deepEqual((await waitingLeads(undefined, 100, nobody)).rows.map((r) => r.contactId), ["kWroteAgain"]);
  assert.equal(asked.filter((path) => path.endsWith("/conversations/search")).length, 1);
});
