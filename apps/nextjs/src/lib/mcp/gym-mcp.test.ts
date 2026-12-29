/**
 * Tests for the door outside assistants use (no network, no database). Numbers are invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/*.test.ts src/lib/mcp/look-ups/*.test.ts src/lib/mcp/changes/*.test.ts
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import type { Assistant, FinishedCall, GymTool, ToolCall } from "./gym-mcp";
import { addCall } from "./calls";
import { AskError, createGymMcp, ReadError, sayable } from "./gym-mcp";
import { sendTrace, traceOf } from "./trace";

const KEY = "k".repeat(40);
const OTHER = "o".repeat(40);
const URL_ = "https://gym.example/api/mcp";
const IDS = { "gen_ai.conversation.id": "chat-1", "gen_ai.tool.call.id": "call-1" };

const visits: GymTool = {
  name: "visits",
  title: "Visits",
  description: "Visits between two days.",
  input: { type: "object", properties: { start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, end: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, limit: { type: "integer", maximum: 60 } } },
  run: async (args, caller) => `ran with ${JSON.stringify(args)} for ${caller.owner}`,
};
const fails = (name: string, err: Error): GymTool => ({ ...visits, name, run: () => Promise.reject(err) });
// Tools that change something: one that works, one that breaks, one that never comes back
const addTask: GymTool = {
  ...visits, name: "add_task", changes: "adds", input: { type: "object", properties: { title: { type: "string" } } },
  run: async (args, caller) => `added "${String(args.title)}" for ${caller.owner} by ${caller.id}:${caller.traceId}`,
};
let startedOne = () => {};
const started = new Promise<void>((resolve) => (startedOne = resolve));
const showCard: GymTool = { ...visits, name: "show_card", input: { type: "object", properties: {} }, run: async () => ({ text: "Here it is.", pictures: [{ mimeType: "image/jpeg", data: "aGVsbG8=" }] }) };
const changing: GymTool[] = [addTask, { ...addTask, name: "private_words", notKept: ["title"] }, { ...fails("private_no", new AskError("Two people are called that: Robin Vale and Robin Moss.")), changes: "sends", notKept: ["title"] }, showCard, { ...addTask, name: "send_card", changes: "sends" }, { ...fails("broken_change", new Error("postgres://user:hunter2@db")), changes: "replaces" }, { ...addTask, name: "stuck_change", run: () => (startedOne(), new Promise(() => {})) }];
const tools = [...changing, visits, { ...visits, name: "secret_tool", run: async () => "member names" }, fails("broken_tool", new Error("postgres://user:hunter2@db")), fails("picky_tool", new AskError("Ask differently.")), fails("down_tool", new ReadError("billing: GymMaster answered 503")), fails("nobody_tool", new AskError('No lead on record is called "Robin Vale".')), fails("sql_tool", new Error('Failed query: insert into "lead_reading" values ($1)\nparams: Robin wants evenings', { cause: new Error("connection closed") }))];

function setup(over: { assistants?: Assistant[]; record?: (c: ToolCall, n: number) => Promise<number | null>; trace?: (c: FinishedCall) => void } = {}) {
  const calls: ToolCall[] = [];
  const traced: FinishedCall[] = [];
  const lines: string[] = [];
  const handle = createGymMcp({
    tools,
    assistants: over.assistants ?? [
      { id: "grok", owner: "Tony", key: KEY, tools: ["visits", "broken_tool", "picky_tool", "down_tool"], callsPerHour: 5 },
      { id: "other", owner: "Dana", key: OTHER, tools: ["secret_tool"], callsPerHour: 5 },
    ],
    record: over.record ?? (async (c) => (calls.push(c), null)),
    trace: over.trace ?? ((c) => void traced.push(c)),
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
  const call = async (name: string, args: unknown = {}, headers?: Record<string, string>) => (await rpc("tools/call", { name, arguments: args, _meta: IDS }, headers)).body;
  return { send, rpc, call, calls, traced, lines };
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
    const { send } = setup({ assistants: [{ id: "grok", owner: "Tony", key, tools: ["visits"], callsPerHour: 5 }] });
    for (const authorization of [`Bearer ${key}`, "Bearer ", ""]) assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization })).status, 401);
  }
});

test("an assistant sees and can use only its own tools, all marked read-only", async () => {
  const { rpc, call, calls } = setup();
  const mine = (await rpc("tools/list")).body!.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
  assert.deepEqual(mine.map((t) => t.name).sort(), ["broken_tool", "down_tool", "picky_tool", "visits"]);
  assert.ok(mine.every((t) => t.annotations.readOnlyHint));
  const theirs = (await rpc("tools/list", {}, { authorization: `Bearer ${OTHER}` })).body!.result.tools as { name: string }[];
  assert.deepEqual(theirs.map((t) => t.name), ["secret_tool"]);
  assert.doesNotMatch(JSON.stringify(await call("secret_tool")), /member names/);
  assert.equal(calls.length, 0);
});

test("a call is answered and written down: who, what, the question, the chat and from where; anything else is dropped", async () => {
  const { call, calls, traced, lines } = setup();
  const got = await call("visits", { start: "2026-12-01", end: "", limit: null, note: "x".repeat(100), question: "How was December?" });
  assert.equal(got!.result.content[0].text, 'ran with {"start":"2026-12-01"} for Tony');
  const written = { who: "grok", tool: "visits", args: { start: "2026-12-01" }, question: "How was December?", conversation: "chat-1", from: "203.0.113.7" };
  assert.deepEqual(calls, [written]);
  const [{ startedAt, endedAt, client: _client, traceId, ...rest } = {} as FinishedCall] = traced;
  assert.deepEqual(rest, { ...written, owner: "Tony", callId: "call-1", answer: 'ran with {"start":"2026-12-01"} for Tony', error: null });
  assert.ok(startedAt > 0 && endedAt >= startedAt);
  assert.match(traceId, /^[0-9a-f]{32}$/);
  assert.ok(!lines.join("\n").includes(KEY) && !lines.join("\n").includes("chat-1"));
  assert.match(lines.join("\n"), /grok POST 200 from 203\.0\.113\.7/);
  assert.match(lines.join("\n"), /ids sent: gen_ai\.conversation\.id,gen_ai\.tool\.call\.id/);
});

test("every tool asks for the person's question, and no tool is handed it", async () => {
  const { rpc, call } = setup();
  const list = (await rpc("tools/list")).body!.result.tools as { inputSchema: { properties: Record<string, unknown>; required?: string[] } }[];
  assert.ok(list.every((t) => "question" in t.inputSchema.properties && !t.inputSchema.required?.includes("question")));
  assert.doesNotMatch((await call("visits", { question: "Who came?" }))!.result.content[0].text, /Who came/);
});

test("inputs of the wrong shape never reach the tool; they are explained, counted, and not kept whole", async () => {
  const { call, calls, traced } = setup();
  const wrong = [{ start: "December" }, { start: 5 }, { start: "2026-12-01; drop table" }, { limit: 61 }, { limit: 1.5 }, { start: { $gt: "" } }, { start: "9".repeat(50_000) }];
  for (const args of wrong) {
    const got = (await call("visits", args))!.result;
    assert.equal(got.isError, true);
    assert.match(got.content[0].text, /^visits can't be asked that way: .+ Fix the inputs and ask again\.$/);
  }
  assert.equal(calls.length, wrong.length);
  assert.ok(JSON.stringify(calls).length < 5000 && JSON.stringify(traced).length < 10_000);
  // Names that mean something to JavaScript are just names nobody asked for
  assert.equal((await call("visits", JSON.parse('{"__proto__":{"start":"x"},"constructor":1}')))!.result.content[0].text, "ran with {} for Tony");
});

test("over the limit, or when the call can't be written down, the tool does not run", async () => {
  const full = setup({ record: async () => 12 });
  const text = (await full.call("visits"))!.result;
  assert.match(text.content[0].text, /Try again in 12 minutes/);
  assert.equal(text.isError, true);
  assert.equal(full.traced.length, 0);
  const down = await setup({ record: async () => Promise.reject(new Error("db down")) }).call("visits");
  assert.equal(down!.result.isError, true);
  assert.doesNotMatch(down!.result.content[0].text, /ran with|db down/);
});

test("a call that gets stuck being written down is given up on after 10 seconds, explained and traced", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reached = () => {};
  const writing = new Promise<void>((resolve) => (reached = resolve));
  const { call, traced, lines } = setup({ record: () => (reached(), new Promise(() => {})) });
  const answer = call("visits");
  await writing;
  t.mock.timers.tick(9_999);
  assert.equal(await Promise.race([answer, Promise.resolve("still waiting")]), "still waiting");
  t.mock.timers.tick(1);
  const { result } = (await answer) ?? {};
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^The gym system couldn't answer just now/);
  assert.equal(traced[0]?.error, "not written down after 10 seconds");
  assert.ok(lines.some((l) => l.includes("visits failed (not written down after 10 seconds)")));
});

test("a wrong question is explained, a page that failed is quoted, and a fault of ours stays in our records", async () => {
  const { call, traced } = setup();
  assert.equal((await call("picky_tool"))!.result.content[0].text, "Ask differently.");
  assert.match((await call("down_tool"))!.result.content[0].text, /It said: billing: GymMaster answered 503\n.*Never estimate/);
  const ours = JSON.stringify(await call("broken_tool"));
  assert.doesNotMatch(ours, /hunter2|postgres/);
  assert.match(ours, /Never estimate/);
  assert.deepEqual(traced.map((t) => t.error), ["Ask differently.", "billing: GymMaster answered 503", "postgres://user:hunter2@db"]);
});

test("the log holds no names and no values: those are only in our own records", async () => {
  const { call, traced, lines } = setup({ assistants: [{ id: "grok", owner: "Tony", key: KEY, tools: ["nobody_tool", "sql_tool"], callsPerHour: 5 }] });
  assert.match((await call("nobody_tool"))!.result.content[0].text, /"Robin Vale"/);
  await call("sql_tool");
  assert.ok(lines.some((l) => l.includes('nobody_tool turned down (No lead on record is called "…".)')), lines.join("\n"));
  assert.ok(lines.some((l) => l.includes("sql_tool failed (the database said: connection closed)")), lines.join("\n"));
  assert.doesNotMatch(lines.join("\n"), /Robin|insert into/);
  assert.deepEqual(traced.map((t) => t.error), ['No lead on record is called "Robin Vale".', "the database said: connection closed"]);
});

const CHANGER: Assistant[] = [{ id: "grok", owner: "Tony", key: KEY, tools: ["visits", "add_task", "send_card", "show_card", "broken_change", "stuck_change", "private_words", "private_no"], callsPerHour: 5 }];

test("a picture goes to the assistant as a picture, and is only counted in the trace", async () => {
  const { call, traced } = setup({ assistants: CHANGER });
  assert.deepEqual((await call("show_card"))!.result.content, [{ type: "text", text: "Here it is." }, { type: "image", mimeType: "image/jpeg", data: "aGVsbG8=" }]);
  assert.equal(traced[0]?.answer, "Here it is.\n[1 picture]");
  assert.equal(traced[0]?.error, null);
});

test("words that don't belong in our database are left out of the call log, and only there", async () => {
  const { call, calls, traced, lines } = setup({ assistants: CHANGER });
  await call("private_words", { title: "Bad knee", question: "Write down that her knee is bad" });
  assert.deepEqual([calls[0]!.tool, calls[0]!.args, calls[0]!.question], ["private_words", { title: "(not kept)" }, null]);
  assert.deepEqual([traced[0]!.args, traced[0]!.question], [{ title: "Bad knee" }, "Write down that her knee is bad"]);
  assert.match(traced[0]!.answer, /Bad knee/);
  await call("add_task", { title: "Buy mats", question: "Add it" });
  assert.deepEqual([calls[1]!.args, calls[1]!.question], [{ title: "Buy mats" }, "Add it"]);
  // Also when there is so much that the rest is cut to length, and when it is turned down with somebody's name in the reason
  await call("private_words", { title: "Bad knee ".repeat(500) });
  assert.deepEqual(calls[2]!.args, { title: "(not kept)" });
  assert.match((await call("private_no", {}))!.result.content[0].text, /Robin Moss/);
  assert.ok(lines.some((l) => l.includes("private_no turned down in ")), lines.join("\n"));
  assert.doesNotMatch(JSON.stringify([calls, lines]), /knee|Robin/);
});

test("an error's words are passed on without addresses or keys", () => {
  assert.equal(sayable("fetch https://user:pw@db.example/x failed for made_up_key_abcdefghijklmnopqrstuvwxyz: 503"), "fetch … failed for …: 503");
  assert.equal(sayable("x ".repeat(400)).length, 300);
});

test("a tool that changes something is marked so, and knows the call it is part of", async () => {
  const { rpc, call, traced } = setup({ assistants: CHANGER });
  const list = (await rpc("tools/list")).body!.result.tools as { name: string; annotations: Record<string, boolean> }[];
  assert.deepEqual(list.find((t) => t.name === "add_task")!.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  assert.equal(list.find((t) => t.name === "broken_change")!.annotations.destructiveHint, true);
  assert.deepEqual(list.find((t) => t.name === "send_card")!.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
  assert.deepEqual(list.find((t) => t.name === "visits")!.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.equal((await call("add_task", { title: "Call the landlord" }))!.result.content[0].text, `added "Call the landlord" for Tony by grok:${traced[0]!.traceId}`);
  await call("add_task", { title: "Call the landlord" });
  assert.notEqual(traced[0]!.traceId, traced[1]!.traceId);
  // Only an assistant that can change something is told how
  const told = async (over?: Parameters<typeof setup>[0]) => (await setup(over).rpc("initialize", HELLO)).body!.result.instructions as string;
  assert.match(await told({ assistants: CHANGER }), /founders, live: [\s\S]*use it only when the person you work for asks/);
  assert.match(await told(), /founders, live and read-only: /);
  assert.doesNotMatch(await told(), /change/);
});

test("a change is made as asked or not at all: an input it doesn't have is refused, not left out", async () => {
  const { call } = setup({ assistants: CHANGER });
  const said = async (args: Record<string, unknown>) => (await call("add_task", args))!.result;
  const extra = await said({ title: "Call the landlord", remind_at: "2026-12-26" });
  assert.equal(extra.isError, true);
  assert.equal(extra.content[0].text, "Nothing was changed: add_task has no input called remind_at.");
  assert.match((await said({ title: 5 })).content[0].text, /^Nothing was changed: add_task can't be asked that way: /);
  assert.match((await said({ title: "Call the landlord", question: "Can you add it?" })).content[0].text, /^added/);
});

test("a change that failed says whether it may have happened", async (t) => {
  const { call, traced } = setup({ assistants: CHANGER });
  const during = JSON.stringify(await call("broken_change"));
  assert.match(during, /may or may not have gone through\. Look it up before you try again/);
  assert.doesNotMatch(during, /hunter2|postgres|Nothing was changed/);
  const before = JSON.stringify(await setup({ assistants: CHANGER, record: async () => Promise.reject(new Error("db down")) }).call("add_task"));
  assert.match(before, /had a problem just now\.\\nNothing was changed\./);
  assert.doesNotMatch(before, /may or may not|db down/);

  // One that gets stuck is answered before the assistant stops waiting
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answer = call("stuck_change");
  await started;
  t.mock.timers.tick(55_000);
  assert.match(JSON.stringify(await answer), /may or may not have gone through/);
  assert.equal(traced.at(-1)?.error, "no answer after 55 seconds");
});

test("a tracer that breaks doesn't cost the answer", async () => {
  const got = await setup({ trace: () => { throw new Error("no tracing"); } }).call("visits");
  assert.match(got!.result.content[0].text, /^ran with/);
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
  const { send, calls } = setup();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": HELLO.clientInfo, "io.modelcontextprotocol/clientCapabilities": {} };
  const res = await send(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "visits", arguments: {}, _meta: { ...meta, ...IDS } } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "visits" },
  );
  const text = await res.text();
  assert.equal(res.status, 200, text);
  assert.match(text, /ran with \{\}/);
  assert.equal(calls[0]?.conversation, "chat-1");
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
  const ask = (who: string) => ({ who, tool: "visits", args: {}, question: null, conversation: null, from: null });
  const at = (who: string, minutesAgo: number) => ({ ...ask(who), at: new Date(now - minutesAgo * 60000).toISOString() });
  assert.deepEqual(addCall([at("grok", 50), at("grok", 10)], ask("grok"), 2, now), { wait: 10 });
  assert.ok("calls" in addCall([at("grok", 61), at("grok", 10)], ask("grok"), 2, now));
  assert.ok("calls" in addCall([at("other", 5), at("other", 5)], ask("grok"), 2, now));
  const kept = addCall(Array.from({ length: 500 }, () => at("grok", 90)), ask("grok"), 2, now);
  assert.equal("calls" in kept && kept.calls.length, 500);
});

const FINISHED: FinishedCall = {
  who: "grok", owner: "Tony", tool: "visits", args: { start: "2026-12-01" }, question: "How was December?", conversation: "chat-1", callId: "call-1",
  client: "Test/1", from: "203.0.113.7", traceId: "ab".repeat(16), startedAt: 1766600000123, endedAt: 1766600001456, answer: "52 visits", error: null,
};
type Attribute = { key: string; value: { stringValue?: string; arrayValue?: { values: { stringValue: string }[] } } };
const read = (body: ReturnType<typeof traceOf>) => {
  const span = body.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
  return { span, said: Object.fromEntries((span.attributes as Attribute[]).map((a) => [a.key, a.value.stringValue ?? a.value.arrayValue?.values.map((v) => v.stringValue)])) };
};

test("a trace holds the question, inputs, answer, times and chat, under the names Langfuse reads", () => {
  const { span, said } = read(traceOf(FINISHED));
  assert.equal(span.traceId, FINISHED.traceId);
  assert.match(span.spanId, /^[0-9a-f]{16}$/);
  assert.equal(span.startTimeUnixNano, "1766600000123000000");
  assert.equal(span.endTimeUnixNano, "1766600001456000000");
  assert.equal(said["langfuse.session.id"], "chat-1");
  assert.equal(said["langfuse.user.id"], "Tony");
  assert.deepEqual(said["langfuse.trace.tags"], ["grok"]);
  assert.equal(said["langfuse.observation.input"], '{"question":"How was December?","start":"2026-12-01"}');
  assert.equal(said["langfuse.observation.output"], "52 visits");
  assert.equal(said["langfuse.observation.level"], "DEFAULT");
  const failed = read(traceOf({ ...FINISHED, conversation: null, question: null, error: "billing: down" }));
  assert.equal(failed.said["langfuse.observation.level"], "ERROR");
  assert.equal(failed.said["langfuse.observation.status_message"], "billing: down");
  assert.ok(!("langfuse.session.id" in failed.said));
  assert.equal(failed.said["langfuse.observation.input"], '{"start":"2026-12-01"}');
});

test("traces go to Langfuse only when it is set up, and trouble there is only logged", async () => {
  const got: { url?: string; auth?: string; version?: unknown; body: ReturnType<typeof traceOf> }[] = [];
  let status = 200;
  const langfuse = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      got.push({ url: req.url, auth: req.headers.authorization, version: req.headers["x-langfuse-ingestion-version"], body: JSON.parse(body) as ReturnType<typeof traceOf> });
      res.writeHead(status).end("{}");
    });
  });
  await new Promise<void>((r) => langfuse.listen(0, "127.0.0.1", r));
  const { port } = langfuse.address() as { port: number };
  const names = ["LANGFUSE_HOST", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"] as const;
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => void warned.push(line);
  try {
    for (const n of names) delete process.env[n];
    await sendTrace(FINISHED);
    assert.equal(got.length, 0);
    Object.assign(process.env, { LANGFUSE_HOST: `http://127.0.0.1:${port}/`, LANGFUSE_PUBLIC_KEY: "pk-test", LANGFUSE_SECRET_KEY: "sk-test" });
    await sendTrace(FINISHED);
    assert.equal(got[0]?.url, "/api/public/otel/v1/traces");
    assert.equal(got[0]?.auth, `Basic ${Buffer.from("pk-test:sk-test").toString("base64")}`);
    assert.equal(got[0]?.version, "4");
    assert.equal(read(got[0]!.body).said["langfuse.observation.output"], "52 visits");
    assert.deepEqual(warned, []);
    // A routine's quiet checks for new notes stay out. One that fails, or one made in a chat, goes in.
    const check = { ...FINISHED, tool: "meeting_posts", conversation: null };
    await sendTrace(check);
    assert.equal(got.length, 1);
    await sendTrace({ ...check, error: "Slack: down" });
    await sendTrace({ ...check, conversation: "chat-1" });
    assert.equal(got.length, 3);
    status = 401;
    await sendTrace(FINISHED);
    await new Promise<void>((r) => (langfuse.closeAllConnections(), langfuse.close(() => r())));
    await sendTrace(FINISHED);
    assert.equal(warned.length, 2);
    assert.match(warned[0]!, /Langfuse answered 401/);
    assert.ok(!warned.join().includes("sk-test"));
  } finally {
    console.warn = warn;
    for (const n of names) delete process.env[n];
  }
});
