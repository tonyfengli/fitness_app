/**
 * How a text is handed to Kilo and looked up again, with a made-up Kilo (no network). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/texts/kilo-text.test.ts
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { KiloError } from "../kilo";
import { at } from "../sales-process/test-leads";
import { findText, sendText, textNow } from "./kilo-text";

Object.assign(process.env, { KILO_API_TOKEN: "made-up", KILO_LOCATION_ID: "gym" }); // eslint-disable-line no-restricted-properties -- made up, for this test alone

interface Asked {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}
let asked: Asked[] = [];
let answer: (a: Asked) => Response = () => Response.json({});
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const a = { method: init?.method ?? "GET", path: url.pathname.slice(1), query: Object.fromEntries(url.searchParams), body: typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null };
  asked.push(a);
  return Promise.resolve(answer(a));
};
beforeEach(() => {
  asked = [];
});

test("a text goes to a contact by its id, from the gym's own number, and is handed over once", async () => {
  answer = () => Response.json({ messageId: "m1" });
  assert.deepEqual(await sendText("kRobin", "Hey Robin"), { messageId: "m1" });
  assert.deepEqual(asked, [{ method: "POST", path: "conversations/messages", query: {}, body: { type: "SMS", contactId: "kRobin", message: "Hey Robin", fromNumber: "+17149022495" } }]);

  for (const status of [400, 401, 429, 500]) {
    asked = [];
    answer = () => new Response('{"message":"no"}', { status });
    await assert.rejects(sendText("kRobin", "Hey"), (err) => err instanceof KiloError && err.status === status);
    assert.equal(asked.length, 1, `${status}: never asked again by itself`);
  }
  answer = () => Response.json({});
  await assert.rejects(sendText("kRobin", "Hey"), (err) => !(err instanceof KiloError), "taken without an id: nobody knows");
});

test("what became of it, as Kilo says it", async () => {
  answer = () => Response.json({ message: { status: "Delivered", from: "+17149022495" } });
  assert.deepEqual(await textNow("m1"), { status: "delivered", from: "+17149022495" });
  answer = () => Response.json({ message: {} });
  assert.deepEqual(await textNow("m1"), { status: "unknown", from: null });
});

test("a text nobody answered for is found however much was said since", async () => {
  const texts = [
    ...Array.from({ length: 230 }, (_, i) => ({ id: `later ${i}`, direction: "inbound", messageType: "TYPE_SMS", dateAdded: at("12-28 10:30"), body: "Hey Robin" })),
    { id: "it", direction: "outbound", messageType: "TYPE_SMS", dateAdded: at("12-28 10:00"), body: "Hey  Robin\n\nReply STOP to stop" },
    { id: "an email", direction: "outbound", messageType: "TYPE_EMAIL", dateAdded: at("12-28 10:00"), body: "Hey Robin" },
    ...Array.from({ length: 300 }, (_, i) => ({ id: `earlier ${i}`, direction: "outbound", messageType: "TYPE_SMS", dateAdded: at("12-27 10:00"), body: "Hey Robin" })),
  ];
  answer = ({ path, query }) => {
    if (path === "conversations/search") return Response.json({ conversations: [{ id: "talk", contactId: "kRobin" }] });
    const from = query.lastMessageId ? texts.findIndex((t) => t.id === query.lastMessageId) + 1 : 0;
    const messages = texts.slice(from, from + Number(query.limit));
    return Response.json({ messages: { messages, lastMessageId: messages.at(-1)?.id, nextPage: from + 100 < texts.length } });
  };
  assert.equal(await findText("kRobin", "Hey Robin", new Date(at("12-28 10:00"))), "it");
  assert.equal(asked.length, 4, "one look for the conversation, three pages");
  assert.equal(await findText("kRobin", (body) => body.includes("STOP"), new Date(at("12-28 10:00"))), "it");
  asked = [];
  assert.equal(await findText("kRobin", "Something else", new Date(at("12-28 10:00"))), null);
  assert.equal(asked.length, 4, "and no further back than when it was sent");

  // A Kilo that shows the same page for ever is no reason to go on for ever
  asked = [];
  answer = ({ path }) => (path === "conversations/search" ? Response.json({ conversations: [{ id: "talk", contactId: "kRobin" }] }) : Response.json({ messages: { messages: texts.slice(0, 100), nextPage: true } }));
  assert.equal(await findText("kRobin", "Something else", new Date(at("12-28 10:00"))), null);
  assert.equal(asked.length, 11);
});
