/**
 * Which assistant may use which tool, on the real door (no network, no database: no tool is run).
 * Run with NODE_OPTIONS=--conditions=react-server.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

const GROK = "g".repeat(40);
const MUSE = "m".repeat(40);
const BUBBZ = "b".repeat(40);
process.env.GROK_MCP_KEY = GROK;
process.env.MUSE_MCP_KEY = MUSE;
process.env.BUBBZ_MCP_KEY = BUBBZ;
const DECK = ["deck", "deck_create", "deck_update"];
for (const name of ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"]) process.env[`GOOGLE_DECKS_${name}`] = "";
const { POST: withoutGoogle } = await import("./route");
for (const name of ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"]) process.env[`GOOGLE_DECKS_${name}`] = "made-up";
const { POST } = (await import(`./route?${"google"}`)) as { POST: typeof withoutGoogle };

async function ask(key: string, method: string, door = POST) {
  const response = await door(
    new Request("https://gym.example/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
    }),
  );
  const body = await response.text();
  const data = body.startsWith("{") ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? "{}");
  return { status: response.status, body, data: JSON.parse(data) as { result?: { tools?: { name: string }[] } } };
}

test("Grok and Muse have the same tools, all of them", async () => {
  const [grok, muse] = [await ask(GROK, "tools/list"), await ask(MUSE, "tools/list")];
  assert.equal(grok.data.result?.tools?.length, 63);
  assert.deepEqual(muse.data.result, grok.data.result);
});

const names = async (key: string, door = POST) => (await ask(key, "tools/list", door)).data.result?.tools?.map((t) => t.name) ?? [];

test("only bubbz can text people, and has everything else too but the Monday deck, which is Tony's", async () => {
  const [grok, bubbz] = [await names(GROK), await names(BUBBZ)];
  assert.deepEqual(bubbz, [...grok.filter((name) => !DECK.includes(name)), "text_audience", "text_send", "text_replies"]);
});

test("the deck tools don't exist until Google's three values are set", async () => {
  const [before, after] = [await names(GROK, withoutGoogle), await names(GROK)];
  assert.equal(before.length, 60);
  assert.deepEqual(after, [...before, ...DECK]);
});

test("each call is known by its own assistant", async () => {
  const lines: string[] = [];
  const usual = console.info;
  console.info = (line: string) => void lines.push(line);
  await ask(MUSE, "tools/list");
  await ask(GROK, "tools/list");
  console.info = usual;
  assert.match(lines[0] ?? "", /^\[mcp\] muse /);
  assert.match(lines[1] ?? "", /^\[mcp\] grok /);
});

test("a wrong key gets nothing", async () => {
  assert.equal((await ask("x".repeat(40), "tools/list")).status, 401);
});
