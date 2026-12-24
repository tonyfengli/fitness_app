/**
 * Tests for the door outside assistants use (no network, no database). Numbers are invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/gym-mcp.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ClassAttendance } from "../class-attendance";
import { addCall } from "./calls";
import { askedRange, attendanceText, classAttendanceTool } from "./class-attendance-tool";
import type { Assistant, GymTool, ToolCall } from "./gym-mcp";
import { AskError, createGymMcp } from "./gym-mcp";

const KEY = "k".repeat(40);
const OTHER = "o".repeat(40);
const URL_ = "https://gym.example/api/mcp";

const attendance: GymTool = { ...classAttendanceTool, run: async (a) => `ran with ${JSON.stringify(a)}` };
const secret: GymTool = { ...attendance, name: "secret_tool", run: async () => "member names" };
const broken: GymTool = { ...attendance, name: "broken_tool", run: async () => Promise.reject(new Error("postgres://user:hunter2@db")) };
const picky: GymTool = { ...attendance, name: "picky_tool", run: async () => Promise.reject(new AskError("Ask differently.")) };

function setup(over: { assistants?: Assistant[]; record?: (c: ToolCall, n: number) => Promise<number | null> } = {}) {
  const calls: ToolCall[] = [];
  const lines: string[] = [];
  const handle = createGymMcp({
    tools: [attendance, secret, broken, picky],
    assistants: over.assistants ?? [
      { id: "grok", key: KEY, tools: ["class_attendance", "broken_tool", "picky_tool"], callsPerHour: 5 },
      { id: "other", key: OTHER, tools: ["secret_tool"], callsPerHour: 5 },
    ],
    record: over.record ?? (async (c) => (calls.push(c), null)),
    log: { info: (l: string) => lines.push(l), warn: (l: string) => lines.push(l) },
  });
  const send = (body: unknown, headers: Record<string, string> = {}, method = "POST") =>
    handle(
      new Request(URL_, {
        method,
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${KEY}`, "x-real-ip": "203.0.113.7", ...headers },
        ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
      }),
    );
  const rpc = async (method: string, params: unknown = {}, headers?: Record<string, string>) => {
    const res = await send({ jsonrpc: "2.0", id: 1, method, params }, headers);
    const text = await res.text();
    const json = text.startsWith("{") ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? "null");
    return { status: res.status, headers: res.headers, body: JSON.parse(json) as { result?: any; error?: { message: string } } | null };
  };
  const call = async (name: string, args: unknown = {}, headers?: Record<string, string>) => (await rpc("tools/call", { name, arguments: args }, headers)).body;
  return { send, rpc, call, calls, lines };
}

const HELLO = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } };

test("only the right key gets in, and a refusal says nothing and records nothing", async () => {
  const { send, calls } = setup();
  const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: HELLO };
  for (const authorization of ["", "Bearer", "Bearer ", KEY, `Basic ${KEY}`, `Bearer ${KEY}x`, `Bearer ${KEY.slice(1)}`, `Bearer ${KEY} x`, "Bearer undefined"]) {
    const res = await send(hello, { authorization });
    assert.equal(res.status, 401, authorization);
    assert.deepEqual(await res.json(), { error: "unauthorized" });
  }
  // The key in the address, or a login cookie, is not a way in
  const res = await send(hello, { authorization: "", cookie: "better-auth.session_token=abc", "x-openclaw-api-key": KEY });
  assert.equal(res.status, 401);
  assert.equal((await send(hello)).status, 200);
  assert.equal((await send(hello, { authorization: `bearer ${KEY}` })).status, 200);
  assert.equal(calls.length, 0);
});

test("a missing or short key lets nobody in", async () => {
  for (const key of [undefined, "", "short"]) {
    const { send } = setup({ assistants: [{ id: "grok", key, tools: ["class_attendance"], callsPerHour: 5 }] });
    for (const authorization of [`Bearer ${key}`, "Bearer ", ""]) assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization })).status, 401);
  }
});

test("an assistant sees and can use only its own tools, all marked read-only", async () => {
  const { rpc, call, calls } = setup();
  const mine = (await rpc("tools/list")).body!.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
  assert.deepEqual(mine.map((t) => t.name).sort(), ["broken_tool", "class_attendance", "picky_tool"]);
  assert.ok(mine.every((t) => t.annotations.readOnlyHint));
  const theirs = (await rpc("tools/list", {}, { authorization: `Bearer ${OTHER}` })).body!.result.tools as { name: string }[];
  assert.deepEqual(theirs.map((t) => t.name), ["secret_tool"]);
  assert.doesNotMatch(JSON.stringify(await call("secret_tool")), /member names/);
  assert.equal(calls.length, 0);
});

test("a call is answered and written down with who, what and from where, and extra inputs are dropped", async () => {
  const { call, calls, lines } = setup();
  const got = await call("class_attendance", { start: "2026-12-01", end: "2026-12-07", note: "x".repeat(100) });
  assert.equal(got!.result.content[0].text, 'ran with {"start":"2026-12-01","end":"2026-12-07"}');
  assert.deepEqual(calls, [{ who: "grok", tool: "class_attendance", args: { start: "2026-12-01", end: "2026-12-07" }, from: "203.0.113.7" }]);
  assert.ok(!lines.join("\n").includes(KEY));
  assert.match(lines.join("\n"), /grok POST 200 from 203\.0\.113\.7/);
});

test("inputs of the wrong shape never reach the tool", async () => {
  const { call, calls } = setup();
  for (const args of [{ start: "December" }, { start: 5 }, { start: "2026-12-01; drop table", end: "2026-12-07" }]) assert.ok((await call("class_attendance", args))!.result?.isError ?? true);
  assert.equal(calls.length, 0);
});

test("over the limit, or when the call can't be written down, the tool does not run", async () => {
  const full = await setup({ record: async () => 12 }).call("class_attendance");
  assert.match(full!.result.content[0].text, /Try again in 12 minutes/);
  assert.equal(full!.result.isError, true);
  const down = await setup({ record: async () => Promise.reject(new Error("db down")) }).call("class_attendance");
  assert.equal(down!.result.isError, true);
  assert.doesNotMatch(down!.result.content[0].text, /ran with|db down/);
});

test("an internal error stays in our log; a wrong question is explained", async () => {
  const { call } = setup();
  const text = JSON.stringify(await call("broken_tool"));
  assert.doesNotMatch(text, /hunter2|postgres/);
  assert.match(text, /don't guess/);
  assert.match(JSON.stringify(await call("picky_tool")), /Ask differently/);
});

test("web pages, other methods, big bodies and junk are turned away", async () => {
  const { send, calls } = setup();
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  for (const origin of ["https://evil.example", "null"]) assert.equal((await send(list, { origin })).status, 403, origin);
  assert.equal((await send(list, { origin: "https://gym.example" })).status, 200);
  for (const method of ["GET", "DELETE"]) assert.equal((await send(null, {}, method)).status, 405, method);
  assert.equal((await send({ ...list, params: { pad: "x".repeat(70_000) } })).status, 413);
  assert.equal((await send("not json")).status, 400);
  assert.equal((await send(list, { "content-type": "text/plain" })).status, 415);
  assert.equal(calls.length, 0);
});

test("the newer connection format (2026-07-28) works too", async () => {
  const { send } = setup();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": HELLO.clientInfo, "io.modelcontextprotocol/clientCapabilities": {} };
  const res = await send(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "class_attendance", arguments: {}, _meta: meta } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "class_attendance" },
  );
  const text = await res.text();
  assert.equal(res.status, 200, text);
  assert.match(text, /ran with \{\}/);
});

test("nobody can hold a line open", async () => {
  const { send } = setup();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": HELLO.clientInfo, "io.modelcontextprotocol/clientCapabilities": {} };
  const res = await send(
    { jsonrpc: "2.0", id: 1, method: "subscriptions/listen", params: { notifications: { toolsListChanged: true }, _meta: meta } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "subscriptions/listen" },
  );
  const text = await Promise.race([res.text(), new Promise<string>((r) => setTimeout(() => r("still open"), 1000))]);
  assert.match(text, /limit reached/i);
});

test("the hourly limit counts one assistant's last hour and keeps the last 500", () => {
  const now = Date.parse("2026-12-24T20:00:00Z");
  const ask = (who: string) => ({ who, tool: "class_attendance", args: {}, from: null });
  const at = (who: string, minutesAgo: number) => ({ ...ask(who), at: new Date(now - minutesAgo * 60000).toISOString() });
  assert.deepEqual(addCall([at("grok", 50), at("grok", 10)], ask("grok"), 2, now), { wait: 10 });
  assert.ok("calls" in addCall([at("grok", 61), at("grok", 10)], ask("grok"), 2, now));
  assert.ok("calls" in addCall([at("other", 5), at("other", 5)], ask("grok"), 2, now));
  const kept = addCall(Array.from({ length: 500 }, () => at("grok", 90)), ask("grok"), 2, now);
  assert.equal("calls" in kept && kept.calls.length, 500);
});

test("dates are checked before anything is read", () => {
  const today = "2026-12-24";
  assert.deepEqual(askedRange({ start: "2026-12-01", end: "2026-12-07" }, today), { start: "2026-12-01", end: "2026-12-07" });
  assert.equal(askedRange({ start: "2026-07-01", end: "2026-08-10" }, today).start, "2026-08-01");
  for (const [start, end] of [["2026-12-01"], ["2026-02-30", "2026-03-01"], ["2026-13-01", "2026-13-02"], ["2026-12-07", "2026-12-01"], ["2026-12-20", "2026-12-25"], ["2026-01-01", "2026-12-01"]])
    assert.throws(() => askedRange({ start, end }, today), AskError, `${start} to ${end}`);
});

test("the answer adds up and carries no names", () => {
  const slot = (weekday: number, weekdayLabel: string, timeSort: number, visits: number, before: number | null) => ({
    classType: "Strength", weekday, weekdayLabel, time: "5 pm", timeSort,
    current: { sessions: 4, visits, avg: visits / 4 },
    previous: before === null ? null : { sessions: 4, visits: before, avg: before / 4 },
    sessionList: [{ date: "2026-12-01", attended: visits }],
  });
  const data: ClassAttendance = { range: { start: "2026-11-26", end: "2026-12-23", days: 28 }, previousRange: { start: "2026-10-29", end: "2026-11-25" }, slots: [slot(3, "Wed", 1700, 36, 28), slot(1, "Mon", 600, 16, null)] };
  const lines = attendanceText(data, new Date("2026-12-24T20:00:00Z")).split("\n");
  assert.equal(lines[3], "All classes: 52 visits over 8 sessions, avg 6.5 per session; previous period avg 7.0");
  assert.match(lines[4]!, /^- Mon/);
  assert.match(lines.at(-1)!, /Dec 24, 2026, 12:00 PM \(Pacific\)/);
  assert.match(attendanceText({ ...data, previousRange: null, slots: [] }), /0 visits over 0 sessions, avg — per session/);
});
