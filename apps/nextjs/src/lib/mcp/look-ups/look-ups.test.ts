/**
 * Tests for the look-ups (no network, no database). Names and numbers are invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/*.test.ts src/lib/mcp/look-ups/*.test.ts src/lib/mcp/changes/*.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Json, Read } from "./read";
import { AskError } from "../gym-mcp";
import { checkDays } from "./classes";
import { gymLookUps } from "./index";
import { askedMonths } from "./look-up";
import { missing } from "./read";
import { pacificMonth, pacificToday } from "./wording";

const TONY = { id: "grok", owner: "Tony", traceId: "ab".repeat(16) };
/** Look-ups that read made-up pages; `asked` is what they asked for */
function setup(pages: Record<string, Json>) {
  const asked: unknown[][] = [];
  const read: Read = (page, query = {}, id) => {
    asked.push([page, Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)), ...(id === undefined ? [] : [id])]);
    return page in pages ? Promise.resolve(pages[page] as unknown) : Promise.reject(new Error(`no page ${page}`));
  };
  const tools = new Map(gymLookUps(read).map((t) => [t.name, t]));
  const ask = async (name: string, args: Record<string, unknown> = {}, caller = TONY) => {
    const answer = await tools.get(name)!.run(args, caller);
    return typeof answer === "string" ? answer : answer.text;
  };
  return { asked, ask };
}

test("the 32 look-ups G1 Bot has and ten of our own, each once, and nothing that sends or changes", () => {
  const tools = gymLookUps(() => Promise.reject(new Error("not read")));
  const names = tools.map((t) => t.name);
  assert.equal(names.length, 42);
  assert.equal(new Set(names).size, 42);
  for (const name of names) assert.doesNotMatch(name, /send|create|update|remind|note|edit|photo|rebuild|draft/);
  for (const t of tools) {
    assert.match(t.name, /^[a-z_]{3,40}$/);
    assert.ok(t.title && t.description.length > 60, t.name);
    // Nothing from G1 Bot's own setup that an outside assistant can't use
    assert.doesNotMatch(JSON.stringify([t.description, t.input]), /gym__|slackUserId|imessage|Competitor agent/i, t.name);
  }
});

const payer = (memberId: string, name: string, more: Json = {}) => ({
  memberId, name, flag: null, owed: 0, helper: "Open Gym · $64 / 28 days", next: { text: "Jan 20" }, chip: null, story: [{ when: "Since Nov 1", what: "Every charge went through" }], refused: null, cardStatus: "ok", ...(more as object),
});
const WHO_PAYS = {
  _meta: { generatedAt: "2026-12-24T20:00:00Z" },
  members: [
    payer("1", "Ada Owes", { flag: "owes", owed: 48, chip: { tone: "bad", text: "Owes $48" }, story: [{ when: "Dec 8", what: "$48 failed: not enough funds" }, { when: "Dec 10", what: "GymMaster should try the card again" }], refused: { date: "2026-12-08", reason: "not enough funds" } }),
    payer("2", "Bo Owes", { flag: "owes", owed: 132, chip: { tone: "bad", text: "Owes $132" } }),
    payer("3", "Cy Unsigned", { flag: "not_charged", chip: { tone: "warn", text: "Sign-up unfinished" } }),
    payer("4", "Di Held", { owed: 64, chip: { tone: "mute", text: "On hold to Jan 15" } }),
    payer("5", "Ed Off", { owed: 96, chip: { tone: "mute", text: "Taken off Dec 20" }, story: [{ when: "Dec 20", what: 'Taken off the sales list: "leaving"' }] }),
    payer("6", "Flo Paid"),
    payer("7", "Gus Cardless", { cardStatus: "none" }),
  ],
};
test("who owes money: by the one rule, the most first; whoever isn't asked for it now stands apart, with why", async () => {
  const { ask, asked } = setup({ payments: WHO_PAYS });
  const text = await ask("payments");
  assert.deepEqual(asked, [["payments", {}]], "one page, and no second opinion beside it");
  for (const part of [
    "PAYMENTS: 2 owe $180.00 in all, 1 isn't being charged\n\nOWE MONEY: a bill in GymMaster that isn't paid\n- Bo Owes (member #2) owes $132.00 | Open Gym · $64 / 28 days | ",
    "\n- Ada Owes (member #1) owes $48.00 | Open Gym · $64 / 28 days | Dec 8: $48 failed: not enough funds; Dec 10: GymMaster should try the card again\n\nNOT BEING CHARGED: ",
    "\n- Cy Unsigned (member #3) | Open Gym",
    "\n\nNOT ASKED FOR NOW, and why. They don't count as owing\n- Di Held (member #4): On hold to Jan 15, $64.00 unpaid | ",
    '\n- Ed Off (member #5): Taken off Dec 20, $96.00 unpaid | Open Gym · $64 / 28 days | Dec 20: Taken off the sales list: "leaving"\n',
    "\nNothing to say about the other 2: all paid.\n",
  ]) assert.ok(text.includes(part), `${part}\n---\n${text}`);
  assert.doesNotMatch(text, /Flo|Gus|undefined|null/);
  const all = await ask("payments", { scope: "all" });
  assert.match(all, /all paid\.\n- Flo Paid \(member #6\) \| Open Gym · \$64 \/ 28 days, next charge Jan 20\n- Gus Cardless \(member #7\)[^\n]*, next charge Jan 20, no card on file\n/);
  assert.match(await setup({ payments: { ...WHO_PAYS, members: [payer("6", "Flo Paid")] } }).ask("payments"), /^PAYMENTS: nobody owes anything\n\nNothing to say about the other 1: all paid\.\n/);
});

test("one member's billing says what is unpaid and whether anybody asks for it", async () => {
  const member = { memberId: "4", name: "Di Held", plans: [], flags: [], nextBills: [], unpaidCharges: [], failedAttempts: [], failedCount: 0, charges: [], payments: [], hold: null, signupIncomplete: false, owes: 0, unpaid: 64, flag: null, counts: true };
  const said = async (more: Json) => /\nUnpaid: [^\n]*/.exec(await setup({ billing: { status: "ok", member: { ...member, ...(more as object) }, _meta: { generatedAt: "2026-12-24T20:00:00Z" } } }).ask("billing", { member: "4" }))?.[0];
  assert.equal(await said({ flag: "owes" }), "\nUnpaid: $64.00; they owe it");
  assert.equal(await said({ hold: { from: "2026-12-20", to: "2027-01-15" } }), "\nUnpaid: $64.00; nobody asks for it during the hold, and it counts again after Fri, Jan 15");
  assert.match((await said({ counts: false }))!, /^\nUnpaid: \$64\.00; they don't count as owing \(not on the members' list/);
  assert.equal(await said({ unpaid: 0 }), "\nUnpaid: nothing");
  assert.match((await said({ unpaid: 0, flag: "not_charged" }))!, /the sign-up was never finished$/);
});

test("the morning brief has the same people under failed payments, without an amount", async () => {
  const { ask } = setup({ leads: { view: "brief", text: "LEADS: 3 came in" }, payments: WHO_PAYS });
  const text = await ask("lead_followup", { view: "brief" });
  assert.match(text, /\nFAILED PAYMENTS[^\n]*: 2\n- Ada Owes \(member #1\) \| card refused, last on 2026-12-08 \(not enough funds\)\n- Bo Owes \(member #2\) \| billed, not paid\nNot being charged, because their sign-up in GymMaster was never finished: Cy Unsigned \(member #3\)\n/);
  assert.doesNotMatch(text, /Di Held|Ed Off|\$/);
});

test("this month is Pacific's, even when the servers are already in the next one", () => {
  const newYearsEve = new Date("2027-01-01T03:00:00Z"); // 7 PM on Dec 31 in Anaheim
  assert.equal(pacificToday(newYearsEve), "2026-12-31");
  assert.deepEqual(pacificMonth(newYearsEve), { year: 2026, month: 12 });
  assert.deepEqual(askedMonths({}, newYearsEve), { year: 2026, startMonth: 1, endMonth: 12, single: false });
  assert.deepEqual(askedMonths({ month: 11 }, newYearsEve), { year: 2026, startMonth: 11, endMonth: 11, single: true });
  assert.deepEqual(askedMonths({ year: 2025 }, newYearsEve), { year: 2025, startMonth: 1, endMonth: 12, single: false });
  for (const asked of [{ startMonth: 3 }, { endMonth: 3 }, { startMonth: 11, endMonth: 2 }, { month: 1, startMonth: 1, endMonth: 2 }]) assert.throws(() => askedMonths(asked, newYearsEve), AskError, JSON.stringify(asked));
});

test("class dates are checked before anything is read", async () => {
  const today = "2026-12-24";
  checkDays({}, today);
  checkDays({ start: "2026-12-01", end: today }, today);
  checkDays({ start: "2025-12-24", end: today }, today); // 366 days
  for (const [start, end] of [["2026-12-01"], [undefined, "2026-12-01"], ["2026-02-30", "2026-03-01"], ["2026-13-01", "2026-13-02"], ["2026-12-07", "2026-12-01"], ["2026-12-20", "2026-12-25"], ["2025-12-23", today]])
    assert.throws(() => checkDays({ start, end }, today), AskError, `${start} to ${end}`);
  const { ask, asked } = setup({});
  await assert.rejects(ask("classes", { start: "2026-12-01" }), AskError);
  assert.deepEqual(asked, []);
});

const PROFILES = { profiles: [{ name: "Tony Example", slackUserId: "U1" }, { name: "Dana Example", slackUserId: "U2" }, { name: "Sam Example", slackUserId: null }] };

test("a founder is found by first name, and is the assistant's own founder when none is named", async () => {
  const { ask, asked } = setup({ "team/profile": PROFILES, nudges: { summary: {}, log: [] }, "team/activity": { activity: [], minutes: 1440 } });
  await ask("recent_activity");
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U1", minutes: 1440 }]);
  assert.match(await ask("recent_activity", { person: "dana" }), /for Dana/);
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U2", minutes: 1440 }]);
  await ask("recent_activity", { everyone: true });
  assert.deepEqual(asked.at(-1), ["team/activity", { all: 1, minutes: 1440 }]);
  await ask("recent_activity", {}, { ...TONY, owner: "Dana" });
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U2", minutes: 1440 }]);
  await assert.rejects(ask("nudge_log", { person: "Zelda" }), (err) => err instanceof AskError && /Tony, Dana, Sam/.test(err.message));
  await assert.rejects(ask("nudge_log", { person: "Sam" }), (err) => err instanceof AskError && /no Slack account/.test(err.message));
});

test("all of one founder's tasks come numbered, late ones marked; without a person the list is as it was", async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const task = (id: string, title: string, dueAt: string | null, over = {}) => ({ id, title, owner: "Dana Sample", dueAt, status: "open", hardDeadline: false, blockedReason: null, ...over });
  const tasks = [task("t1", "Set up the office Mac", day(-9)), task("t2", "Order towels", day(0), { hardDeadline: true }), task("t3", "Get a mat quote", day(9), { status: "blocked", blockedReason: "the shop" }), task("t4", "Fix the light", null, { status: "in_progress" })];
  const { asked, ask } = setup({ tasks: { person: "Dana", tasks, _meta: {} } });
  const text = await ask("tasks", { person: " Dee " });
  assert.match(text, /^SEND THEM ALL[^\n]*\nTasks \(Dana\): 4 open, 1 late\n1 Set up the office Mac ❗ \| due [^|]* \| id t1\n2 Order towels \| due [^|]*, hard deadline \| id t2\n3 Get a mat quote \| due [^|]*, blocked, waiting on: the shop \| id t3\n4 Fix the light \| no date, in progress \| id t4\n/);
  await ask("tasks", { person: "me" });
  assert.match(await ask("tasks", { scope: "all", person: "Dee" }), /^All team tasks/);
  assert.match(await ask("tasks"), /^Open team tasks/);
  assert.deepEqual(asked.map(([, query]) => query), [{ person: "Dee" }, { person: "Tony" }, { status: "all", person: "Dee" }, {}]);
  const none = setup({ tasks: { person: "Dana", tasks: [], _meta: {} } });
  assert.equal(await none.ask("tasks", { person: "Dana" }), "SEND THIS: Tasks (Dana): none open");
});

test("guidance goes under the worded answer only, and json is the page's own data", async () => {
  const meeting = { id: "m1", day: "2026-12-14", title: "Monday meeting", headings: ["Budget"], url: "https://notes.example/m1", notes: "### Budget\n- Signage" };
  const { ask, asked } = setup({ "meetings/[id]": { meetings: [meeting] } });
  assert.match(await ask("meeting", { meeting: "2026-12-14" }), /Signage[\s\S]*--- How to answer \(guidance for you; never send this block\) ---\n/);
  assert.deepEqual(JSON.parse(await ask("meeting", { meeting: "2026-12-14", format: "json" })), { meetings: [meeting] });
  assert.deepEqual(asked[0], ["meetings/[id]", {}, "2026-12-14"]);
});

test("one failed part of the outreach answer doesn't lose the rest", async () => {
  const { ask } = setup({ "retention-event": { events: [] } });
  assert.match(await ask("outreach"), /The at-risk list could not be read just now/);
});

test("a page that stops sending a field is caught, not printed as a blank", () => {
  assert.deepEqual(missing("churned-members", { summary: { totalLost: 0, byMonth: [] }, churnedMembers: [] }), []);
  assert.deepEqual(missing("churned-members", { summary: { totalLost: 0 } }), ["summary.byMonth", "churnedMembers"]);
  assert.deepEqual(missing("payments", { members: [{ flag: null, owed: 0, helper: "", next: { text: "None" }, chip: null, story: [] }] }), ["members[].refused"]);
  assert.deepEqual(missing("payments", { members: [] }), []);
  assert.deepEqual(missing("monthly-summary", { status: "no_data" }), []);
  assert.deepEqual(missing("tasks", null), ["tasks"]);
});

const FUNNEL = {
  view: "funnel",
  asOf: new Date().toISOString(),
  funnel: {
    by: "month",
    total: { cameIn: 50, reachedOut: 40, talked: 30, booked: 12, showed: 8, joined: 3, stayed: 2 },
    groups: [{ name: "2026-11", cameIn: 50, reachedOut: 40, talked: 30, booked: 12, showed: 8, joined: 3, stayed: 2 }],
    stops: [{ stop: "talked", label: "Talked to us, never booked", count: 18, waitingOnUs: 4 }, { stop: "coming", label: "Booked, visit still to come", count: 0, waitingOnUs: 0 }],
    oldList: { cameIn: 9, reachedOut: 1, talked: 1, booked: 0, showed: 0, joined: 0, stayed: 0 },
    leftOut: [{ reason: "unknown caller", count: 5 }],
    callsToReturn: 2,
    read: [{ stop: "talked", label: "Talked to us, never booked", toRead: 6, read: 12, answers: { blocker: [{ answer: "price", means: "what it costs", count: 7 }], wants: [], interest: [], promised: [] } }],
  },
  people: { at: "talked", list: [{ name: "Robin Vale", cameIn: "2026-11-12", source: "Google", wants: "open_gym", owner: null, lastWord: { by: "them", at: "2026-12-02T18:00:00Z" }, waitingOnUs: true, maybeNo: false, optedOut: false, nextVisitOn: null, read: { summary: "Asked about the price.", upToDate: false } }, { name: "Pat Later", cameIn: "2026-11-12", source: "Google", wants: null, owner: "Sam", lastWord: { by: "them", at: "2026-12-02T18:00:00Z" }, waitingOnUs: false, maybeNo: true, optedOut: false, nextVisitOn: null, read: null }] },
  memberLists: { months: [{ month: "2026-11", newMembers: 5, leads: 3, oldList: 1, others: [{ memberId: "77", name: "Pat Moss", why: "no matching contact in Kilo" }] }], notListed: [{ memberId: "78", name: "Jo Park", joinedOn: "2026-11-09" }] },
};

test("the funnel in words: the steps, where they are, the reasons with how many are unread, and what isn't counted", async () => {
  const { ask, asked } = setup({ "lead-record": FUNNEL });
  const text = await ask("lead_funnel", { at: "talked", source: "Google" });
  assert.deepEqual(asked, [["lead-record", { view: "funnel", at: "talked", source: "Google" }]]);
  for (const line of [
    "LEADS BY THE MONTH THEY CAME IN: came in | we reached out | talked to us | booked | showed up | joined | still a member",
    "- November 2026: 50 | 40 | 30 | 12 | 8 | 3 | 2",
    "- November 2026: 5 new on the list: 3 came in as leads, 1 from the old list, 1 not a lead: Pat Moss (#77, no matching contact in Kilo)",
    "- Paid for a membership and never on a finalized list: Jo Park (#78, Mon, Nov 9)",
    "- Talked to us, never booked: 18 (4 waiting on an answer from us)",
    "- Talked to us, never booked: 12 read, 6 not read yet",
    "    in the way: what it costs 7",
    "Not read yet: 6 leads who wrote something (lead_pages hands them out).",
    "TALKED TO US, NEVER BOOKED: 2",
    '- Robin Vale | lead since Thu, Nov 12 | Google | wants open gym | owner nobody | last word theirs, Wed, Dec 2 | WAITING ON US | "Asked about the price." (they wrote again since)',
    "- Pat Later | lead since Thu, Nov 12 | Google | owner Sam | last word theirs, Wed, Dec 2 | nobody answered their last message, but it MAY BE A NO: read it first",
  ])
    assert.ok(text.split("\n").includes(line), `missing: ${line}\n${text}`);
  assert.doesNotMatch(text, /visit still to come: 0/);
  assert.match(text, /old list .*: 9 \| 1 \| 1 \| 0 \| 0 \| 0 \| 0/);
  assert.doesNotMatch(await setup({ "lead-record": { ...FUNNEL, memberLists: null } }).ask("lead_funnel", { source: "Google" }), /FINALIZED MEMBER LISTS/);
  assert.match(text, /Not counted: unknown caller 5\. 2 of the unknown callers never got a call back/);
  assert.doesNotMatch(text, /hasn't been/);
});

test("a lead record that stopped being renewed says so, and an empty one says when it fills", async () => {
  const old = setup({ "lead-record": { ...FUNNEL, asOf: "2026-01-01T00:00:00Z" } });
  assert.match(await old.ask("lead_funnel"), /should be renewed every hour and hasn't been/);
  const empty = setup({ "lead-record": { status: "no_data", message: "The lead record is still empty." } });
  for (const tool of ["lead_funnel", "lead_pages", "lead_fixes"]) assert.match(await empty.ask(tool), /^The lead record is still empty\./, tool);
});

test("pages to read say how many are left, and what an earlier reading found", async () => {
  const page = { code: "a3f9c1d2-t3k9x1", name: "Robin Vale", text: "== Robin Vale · code a3f9c1d2-t3k9x1\n  them: Hi", lastRead: { at: "2026-12-02T18:00:00Z", summary: "Said hi." } };
  const { ask, asked } = setup({ "lead-record": { view: "pages", asOf: FUNNEL.asOf, pages: [page], unreadable: [], left: 7 } });
  assert.match(await ask("lead_pages"), /^1 lead to read; 7 more after these\.\n\n== Robin Vale · code a3f9c1d2-t3k9x1\n  them: Hi\n\(Read before, Wed, Dec 2: "Said hi\."\)/);
  await ask("lead_pages", { lead: "Robin" });
  assert.deepEqual(asked.at(-1), ["lead-record", { view: "pages", lead: "Robin" }]);
  assert.match(await setup({ "lead-record": { view: "pages", asOf: FUNNEL.asOf, pages: [], unreadable: [], left: 0 } }).ask("lead_pages"), /everyone who wrote has been read since/);
  assert.match(await setup({ "lead-record": { view: "pages", asOf: FUNNEL.asOf, pages: [page], unreadable: ["Kim Lane"], left: 0 } }).ask("lead_pages"), /these are the last[\s\S]*\n\nKilo didn't show the messages of Kim Lane just now: say so\./);
});

test("what to fix: an overview without links, and one kind with them", async () => {
  const fix = (n: number) => ({ kind: "no_source", kiloId: `k${n}`, name: `Lead ${n}`, owner: null, cameIn: "2026-12-01", detail: "ask them", url: `https://kilo.example/k${n}` });
  const data = { view: "fixes", asOf: FUNNEL.asOf, owner: null, leads: 6, counts: [{ kind: "no_source", label: "No source filled in", count: 6 }], fixes: [1, 2, 3, 4, 5, 6].map(fix) };
  const { ask } = setup({ "lead-record": data });
  const overview = await ask("lead_fixes");
  assert.match(overview, /^TO PUT RIGHT IN KILO: 6 LEADS[\s\S]*No source filled in: 6 \(kind no_source\)\n- Lead 1 \(no owner; lead since Tue, Dec 1\): ask them\n/);
  assert.match(overview, /and 2 more: ask with this kind/);
  assert.doesNotMatch(overview, /https:/);
  assert.match(await ask("lead_fixes", { kind: "no_source" }), /- Lead 6 \(no owner; lead since Tue, Dec 1\): ask them https:\/\/kilo\.example\/k6/);
  const nothing = (owner: string | null, args = {}) => setup({ "lead-record": { ...data, owner, counts: [], fixes: [], leads: 0 } }).ask("lead_fixes", args);
  assert.match(await nothing(null), /^Nothing to put right: Kilo says what happened\./);
  assert.match(await nothing("Dana S.", { owner: "dana" }), /^Nothing to put right on Dana S\.'s leads: /);
  assert.match(await nothing("nobody", { owner: "nobody", kind: "no_card" }), /^Nothing of this kind \(no_card\) to put right on the leads nobody has\./, "one kind says nothing about the others");
});

const span = (first: string, last: string, savedAt = new Date().toISOString()) => ({ first, last, savedAt });
const RECORD = {
  span: span("2026-12-01", "2026-12-24"), compared: { from: "2026-12-17", to: "2026-12-24", before: 44, now: 45 },
  changes: [{ kind: "joined", memberId: "1", name: "Robin Vale", day: "2026-12-20", detail: "Unlimited Classes, $148/mo" }, { kind: "left", memberId: "3", name: "Pat Moss", day: "2026-12-22", detail: "had Open Gym" }, { kind: "price", memberId: "2", name: "Kim Lane", day: "2026-12-21", detail: "$148/mo → $128/mo" }, { kind: "at_risk_on", memberId: "5", name: "Ash Dale", day: "2026-12-22", detail: "now 16 days gone" }],
};
const LEADS = { asOf: new Date().toISOString(), cameIn: 9, reachedOut: 8, talked: 5, booked: [{ name: "Alex Reed", day: "2026-12-19", source: "Google", owner: "Sam" }], showed: [], joined: [] };
const CHANGED = {
  from: "2026-12-18", to: "2026-12-24", record: RECORD, dated: null, holds: [{ memberId: "4", name: "Lou Marsh", from: "2026-12-19", until: "2027-01-15" }],
  payments: { count: 12, total: 1776 }, leads: LEADS, _meta: { generatedAt: "2026-12-24T20:00:00Z" },
};
const DATED = {
  joined: [{ memberId: "1", name: "Robin Vale", day: "2026-11-20", plan: "Open Gym" }], listed: [{ memberId: "4", name: "Lou Marsh", month: "2026-11" }], lost: [{ memberId: "3", name: "Pat Moss", month: "2026-11", type: "loss" }],
  monthsClosed: ["2026-11"], atRisk: { before: 10, now: 11, on: [{ memberId: "2", name: "Kim Lane", daysGone: 15 }], off: [] }, atRiskFrom: "2026-08-31",
};
const changed = (over: object = {}, args: Record<string, unknown> = {}) => setup({ "what-changed": { ...CHANGED, ...over } }).ask("what_changed", args);

test("what changed in a week that is on record", async () => {
  const text = await changed();
  for (const line of ["WHAT CHANGED, Fri, Dec 18 to Thu, Dec 24", "MEMBERS: 45 on the list, 44 at the end of Thu, Dec 17", "Joined: 1", "- Robin Vale (#1), Sun, Dec 20: Unlimited Classes, $148/mo", "- Kim Lane (#2), Mon, Dec 21: $148/mo → $128/mo", "- Lou Marsh (#4): Sat, Dec 19 to Fri, Jan 15", "- Alex Reed, Sat, Dec 19 (Google, Sam's)", "PAYMENTS: 12 membership payments, $1,776.00"])
    assert.ok(text.split("\n").includes(line), `missing: ${line}\n${text}`);
  assert.doesNotMatch(text, /Who left isn't known|aren't known|goes up to|Could not/);
  assert.match(await changed({ record: { ...RECORD, changes: [] }, holds: [] }), /at the end of Thu, Dec 17\nNothing changed\.\n/);
});

test("what changed for one member: only them, and nothing the gym's own counts would say", async () => {
  const one = await changed({}, { member: "kim" });
  assert.match(one, /Kim Lane/);
  assert.doesNotMatch(one, /Robin|Lou|LEADS|PAYMENTS|on the list/);
  assert.match(await changed({}, { member: "#4" }), /MEMBERS\nHolds: 1\n- Lou Marsh/);
  const none = await changed({ dated: { ...DATED, lost: [] } }, { member: "Zoe" });
  assert.match(none, /No change on record for anyone called Zoe\./);
  assert.doesNotMatch(none, /Nobody|Nothing changed|at-risk list, /);
});

test("what changed before the record began: what has a date, and plainly what isn't known", async () => {
  const past = { from: "2026-11-01", to: "2026-11-30", record: { ...RECORD, compared: null, changes: [] }, dated: DATED, holds: [] };
  const text = await changed(past);
  assert.match(text, /- Robin Vale \(#1\), Fri, Nov 20: Open Gym/);
  assert.match(text, /- Pat Moss \(#3\): lost in November 2026/);
  assert.match(text, /another member pays\): 1\n- Lou Marsh \(#4\): new on November 2026's list/);
  assert.match(text, /^MEMBERS: 11 on the at-risk list, 10 before$/m);
  assert.match(text, /aren't known for these days: the daily record runs from Tue, Dec 1 to Thu, Dec 24\./);
  const none = (over: object) => changed({ ...past, dated: { ...DATED, lost: [], ...over } });
  assert.match(await none({}), /^Nobody was lost in November 2026\.$/m);
  assert.match(await none({ monthsClosed: [] }), /^Who left isn't known for these days: .* A loss is counted when a month is finalized/m);
  assert.match(await none({ atRisk: null }), /can't be worked out for days before Mon, Aug 31/);
});

test("the record starts or stops halfway: its own part is added, nobody twice, and the days it lacks are named", async () => {
  const week = { ...DATED, joined: [{ memberId: "1", name: "Robin Vale", day: "2026-12-20", plan: "Unlimited Classes" }], listed: [], lost: [], monthsClosed: [], atRisk: { before: 10, now: 11, on: [{ memberId: "5", name: "Ash Dale", daysGone: 16 }], off: [] } };
  const began = await changed({ record: { ...RECORD, compared: { ...RECORD.compared, from: "2026-12-19" } }, dated: week });
  for (const name of ["Robin Vale", "Ash Dale", "Pat Moss"]) assert.equal(began.split(name).length, 2, `${name} once\n${began}`);
  assert.match(began, /Left, by the daily record: 1\n- Pat Moss \(#3\), Tue, Dec 22: had Open Gym/, "someone the record saw leave is told in its first week too");
  assert.match(began, /Who left isn't known before Sat, Dec 19\./);
  const stopped = await changed({ record: { span: span("2026-12-01", "2026-12-20", "2026-12-21T05:15:00Z"), compared: { from: "2026-12-17", to: "2026-12-20", before: 44, now: 45 }, changes: [] }, dated: week, holds: [] });
  assert.match(stopped, /aren't known after Sun, Dec 20\./);
  assert.match(stopped, /The daily record goes up to Dec 20, 2026, 9:15 PM\. It should be renewed every hour and hasn't been: say so\./);
  assert.doesNotMatch(stopped, /Nothing changed/);
  assert.match(await changed({ record: { span: null, compared: null, changes: [] }, dated: week, leads: null }), /aren't known yet: the daily record is still empty[\s\S]*LEADS: the lead record is still empty/);
});

test("a part that couldn't be read is named, and never passes for nothing changed", async () => {
  const text = await changed({ record: { failed: "the daily record" }, dated: { failed: "GymMaster's records" }, holds: { failed: "GymMaster's holds" }, payments: null, leads: { failed: "the lead record" } });
  for (const what of ["the daily record", "GymMaster's records", "GymMaster's holds", "the lead record"]) assert.match(text, new RegExp(`ould not read ${what} just now`));
  assert.match(text, /PAYMENTS: could not be read/);
  assert.doesNotMatch(text, /Nothing changed|still empty|No change/);
  assert.match(await changed({ record: { failed: "the daily record" }, dated: DATED }), /Could not read the daily record[\s\S]*Robin Vale|Robin Vale[\s\S]*Could not read the daily record/);
  assert.match(await changed({ leads: { ...LEADS, asOf: "2026-12-20T05:15:00Z" } }), /The lead record goes up to Dec 19, 2026, 9:15 PM\. It should be renewed/);
});

test("the lead record's three answers are each checked for their own fields", () => {
  assert.deepEqual(missing("lead-record", FUNNEL), []);
  assert.deepEqual(missing("lead-record", { view: "pages", asOf: "x", pages: [{}] }), ["pages[].text", "unreadable", "left"]);
  assert.deepEqual(missing("lead-record", {}), ["view"]);
});
