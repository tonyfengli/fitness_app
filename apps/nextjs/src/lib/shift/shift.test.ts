/** The rules around the three stories: who is on the list, what is asked when something is missing, what an old day may show, and that a practice stays a practice */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Systems } from "./saves";
import type { HalfDay } from "../sales-process/half-days";
import type { Column } from "../sales-process/call-list";
import type { Candidate, Item, Result } from "./types";
import { callList } from "../sales-process/call-list";
import { at, call, lead, them, us, visit } from "../sales-process/test-leads";
import { FOUNDERS } from "../mcp/changes/test-door";
import { OutreachRefused } from "../outreach";
import { TeamRuleError } from "../team/tasks";
import { labels, leadCandidate, paymentCandidates, pick, quietCandidates, welcomeCandidates, whyPayment } from "./list";
import { remember } from "./memory";
import { asOf } from "./old-day";
import { realSaves } from "./saves";
import { lastWords, tracesIn } from "./sources";
import { begin, due, heard, look, toItem } from "./talk";
import { restsUntil } from "./tell";
import { board, DANA, MATS, MEMBERS, play, rang, said, SAM } from "./test-shift";
import { shiftAt } from "./times";
import { noteFor, stillNeed } from "./words";

const someone = (kind: Candidate["kind"], ref: string, over: Partial<Candidate> = {}): Candidate => ({ kind, ref, name: `${kind} ${ref}`, why: "why", cantWait: kind !== "quiet" && kind !== "task", about: {}, ...over });
const many = (kind: Candidate["kind"], n: number, over: Partial<Candidate> = {}) => Array.from({ length: n }, (_, i) => someone(kind, `${kind}${i}`, over));
const kinds = (list: Candidate[]) => list.map((c) => c.kind).join(" ");
const NOW = Date.parse(at("12-14 09:40"));
const conversation = (l: typeof DANA) => (l.log as { conversationId: string }).conversationId;

void describe("who is on the list", () => {
  const inColumn = (column: Column): Partial<Candidate> => ({ about: { spot: column, section: column } });
  const refs = (list: Candidate[]) => list.map((c) => c.ref).join(" ");
  const MEMBERS_AND_TASKS = [...many("payment", 5), ...many("quiet", 13), ...many("welcome", 4), ...many("task", 3)];
  void it("everybody on the board, however many, then four of the others", () => {
    const { list, pile } = pick([...many("lead", 27, inColumn("human")), ...MEMBERS_AND_TASKS]);
    assert.equal(kinds(list), `task payment welcome quiet${" lead".repeat(27)}`);
    assert.equal(list.length + pile.length, 52);
  });
  void it("with few leads the others fill it up to eight", () => {
    assert.equal(kinds(pick([...many("lead", 2, inColumn("day3")), ...MEMBERS_AND_TASKS]).list), "lead lead task payment payment welcome quiet quiet");
    assert.equal(kinds(pick(MEMBERS_AND_TASKS).list), "task payment payment welcome welcome quiet quiet quiet");
  });
  void it("in the order of the checklist: Day 1, 2 and 3, the visits, the calls we promised, and at the end awaiting a reply and needs a human", () => {
    const some = [someone("lead", "promised", { about: { spot: "callback", section: "waiting" } }), someone("lead", "visit", { about: { spot: "visit", section: "visits" } }), ...(["human", "awaiting", "day3", "day2", "day1"] as const).map((c) => someone("lead", c, inColumn(c)))];
    assert.equal(refs(pick(some).list), "day1 day2 day3 visit promised awaiting human");
  });
  void it("whoever isn't on the board is behind the list, first in line for a caller who wants more", () => {
    const other = (["new", "waiting", "not_reached", "starred", "task"] as const).map((spot) => someone("lead", spot, { about: { spot, section: ({ new: "new", waiting: "waiting", not_reached: "earlier", starred: "starred", task: "kilo" } as const)[spot] } }));
    const { list, pile } = pick([someone("lead", "on", inColumn("day1")), ...other, ...many("quiet", 9)]);
    assert.equal(refs(list), "on quiet0 quiet1 quiet2 quiet3 quiet4 quiet5 quiet6");
    assert.equal(refs(pile), "new waiting quiet7 not_reached starred quiet8 task");
    // Left over from the shift before they are on it, unless Kilo has moved their card on
    assert.equal(refs(pick(other, new Set(["lead:waiting", "lead:new"])).list), "waiting");
  });
  void it("a member with two reasons is called once, and whoever was left over comes first", () => {
    const { list } = pick([someone("payment", "7"), someone("quiet", "7"), someone("lead", "a", inColumn("day1")), someone("lead", "b", inColumn("day1"))], new Set(["lead:b"]));
    assert.deepEqual(list.map((c) => `${c.kind} ${c.ref}`), ["lead b", "lead a", "payment 7"]);
  });
  void it("two people with one first name can be told apart", () => {
    const people = [someone("lead", "1", { name: "maria lopez" }), someone("quiet", "2", { name: "Maria Kim" }), someone("lead", "3", { name: "Maria" }), someone("lead", "4", { name: "Maria" }), someone("lead", "5", { name: "Joe Chan" })];
    assert.deepEqual([...labels(people).values()], ["Maria L.", "Maria K.", "Maria", "Maria 2", "Joe"]);
  });
  void it("why somebody has to be called about a payment", () => {
    const base = (MEMBERS.payments as { members: Parameters<typeof whyPayment>[0][] }).members[0]!;
    assert.equal(whyPayment(base), "card declined Dec 10");
    assert.deepEqual(paymentCandidates([{ ...base, paidBy: { memberId: "9", name: "PAT SAMPLE" } } as typeof base]).map((c) => [c.why, c.about.fact, c.about.act]), [["call, card declined Dec 10", "Card declined Dec 10, $148, Pat pays", "Call"]]);
    assert.equal(whyPayment({ ...base, onHold: true }), null);
    assert.equal(whyPayment({ ...base, ledger: [], owed: 40 }), "owes $40");
    assert.equal(whyPayment({ ...base, ledger: [], signupIncomplete: true }), "sign-up not finished");
    assert.equal(whyPayment({ ...base, ledger: [], billingGaps: [{ date: "2026-11-01", kind: "missed", expected: 148, charged: 0, chargedOn: null }] }), "November not charged");
    assert.equal(whyPayment({ ...base, ledger: [] }), null);
  });
  void it("a welcome call is for the first two weeks", () => {
    const m = (daysAgo: number, onboardedOn: string | null = null) => ({ memberId: `${daysAgo}`, name: "x", signedUp: `2026-12-${20 - daysAgo}`.replace(/-(\d)$/, "-0$1"), onboardedOn, membershipType: null, phone: null });
    assert.deepEqual(welcomeCandidates([m(3), m(14), m(15), m(5, "2026-12-02")], "2026-12-20").map((c) => [c.ref, c.why]), [["14", "welcome call, joined Dec 6"], ["3", "welcome call, joined Dec 17"]]);
  });
  void it("nobody is welcomed before their plan starts, and the two weeks count from then", () => {
    const m = { memberId: "1", name: "x", signedUp: "2026-12-10", memberSince: "2026-12-28", onboardedOn: null, membershipType: null, phone: null };
    const on = (today: string, over = {}) => welcomeCandidates([{ ...m, ...over }], today).map((c) => c.why);
    assert.deepEqual([on("2026-12-27"), on("2026-12-28"), on("2027-01-11"), on("2027-01-12")], [[], ["welcome call, started Dec 28"], ["welcome call, started Dec 28"], []]);
    assert.deepEqual(on("2026-12-20", { memberSince: "2026-12-10" }), ["welcome call, joined Dec 10"]);
    assert.deepEqual(on("2026-12-20", { memberSince: "2025-01-10" }), ["welcome call, joined Dec 10"]); // back after a break
  });
});

void describe("when it speaks", () => {
  void it("only on working days, 8:45 to 1 and 1 to 5", () => {
    const on = (when: string) => shiftAt(Date.parse(at(when)))?.half ?? null;
    assert.deepEqual(["12-14 08:44", "12-14 08:45", "12-14 12:59", "12-14 13:00", "12-14 16:59", "12-14 17:00", "12-12 10:00", "12-25 10:00"].map(on), [null, "morning", "morning", "afternoon", "afternoon", null, null, null]);
  });

  const state = (...items: Candidate[]) => {
    const { shift, items: all } = begin({ day: "2026-12-14", half: "morning" }, false, { list: items, pile: [] });
    return { shift: { ...shift, id: "s" }, items: all };
  };
  const minute = (time: string) => Date.parse(at(`12-14 ${time}`));
  /** The whole shift, looked at every ten minutes: when what was sent */
  const run = (from: ReturnType<typeof state>, events: Record<string, (s: ReturnType<typeof state>, now: number) => ReturnType<typeof state>> = {}) => {
    let s = from;
    const sent: string[] = [];
    for (let now = minute("08:40"); now < minute("13:00"); now += 600_000) {
      const time = new Date(now).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles" }).slice(0, 5);
      if (events[time]) s = events[time](s, now);
      const { state: next, texts } = due(s, now);
      s = next;
      sent.push(...texts.map((t) => `${time} ${t.kind}`));
    }
    return sent;
  };
  void it("nobody answers: three more texts, then the founder is told", () => assert.deepEqual(run(state(someone("lead", "a"))), ["08:50 start", "10:20 check", "11:50 cant_wait", "12:50 handover", "12:50 to_founder"]));
  void it("somebody who wrote isn't asked for 90 minutes, and gets no more than two questions in a row", () => assert.deepEqual(run(state(someone("lead", "a")), { "09:00": heard }), ["08:50 start", "10:30 check", "12:00 cant_wait", "12:50 handover"]));
  void it("busy until 11: quiet until then, and asked right after", () => assert.deepEqual(run(state(someone("lead", "a")), { "09:00": (s, now) => ({ ...heard(s, now), shift: { ...s.shift, heardAt: now, busyUntil: minute("11:00") } }) }).slice(0, 2), ["08:50 start", "11:00 check"]));
  void it("nothing on the list: says so, and nothing after it", () => assert.deepEqual(run(state()), ["08:50 start"]));
  void it("a shift nobody asked for until its last half hour stays silent", () => assert.deepEqual(due(state(someone("lead", "a")), minute("12:35")).texts, []));
  void it("what is left says it once for several people", () => {
    const [a, b, c, d] = [someone("lead", "a", { about: { spot: "new" } }), someone("lead", "b", { about: { spot: "new" } }), someone("payment", "c", { why: "call, card declined Dec 10" }), someone("lead", "d", { why: "text, waiting since yesterday", about: { spot: "waiting" } })].map((x) => toItem(x, x.ref.toUpperCase(), 0, "open"));
    assert.equal(stillNeed([a!, b!, c!]), "A and B still need a first call, and C's card was declined");
    assert.equal(stillNeed([a!, c!, d!]), "A still needs a first call, C's card was declined, and D is still waiting for an answer");
  });
  void it("each text once, however often it is asked", () => {
    const first = due(state(someone("lead", "a")), minute("08:45"));
    assert.equal(first.texts.length, 1);
    assert.equal(due(first.state, minute("08:46")).texts.length, 0);
  });
  void it("a call Kilo shows settles a try, and a later talk opens it again", () => {
    const s = state(someone("lead", "a", { about: { spot: "new" } }));
    const tried = look(s, new Map([["a", { call: { at: at("12-14 09:10"), answered: false, minutes: 0 } }]]));
    assert.deepEqual([tried.items[0]!.status, tried.items[0]!.outcome], ["done", "no_answer"]);
    const talked = look(tried, new Map([["a", { call: { at: at("12-14 10:10"), answered: true, minutes: 4 } }]]));
    assert.deepEqual([talked.items[0]!.status, talked.items[0]!.outcome], ["open", null]);
  });
});

void describe("what is asked before anything is saved", () => {
  const started = async (given: Parameters<typeof play>[0] = {}) => {
    const g = play(given);
    await g.start();
    return g;
  };
  void it("one question for what is missing, and nothing filled in", async () => {
    const g = await started();
    const asks = async (result: Record<string, unknown>) => (await g.tell({ results: [result] })).texts[0];
    assert.equal(await asks({ who: "Dana", outcome: "visit" }), "What day and time is Dana coming?");
    assert.equal(await asks({ who: "Robin", outcome: "closed" }), "Why did Robin stop? Price, hours, too far, another gym, or something else?");
    assert.equal(await asks({ who: "Casey", outcome: "talked" }), "What did Casey say?");
    assert.equal(await asks({ who: "mats", outcome: "moved" }), 'Which day should "Order the new mats" move to?');
    assert.ok(g.store.shifts[0]!.items.every((i) => i.status !== "done"));
  });
  void it("what is known waits while something is asked, and comes back with it", async () => {
    const g = await started();
    assert.deepEqual((await g.tell({ results: [{ who: "Dana", outcome: "texted" }, { who: "Robin", outcome: "closed" }] })).texts, ["Why did Robin stop? Price, hours, too far, another gym, or something else?"]);
    assert.deepEqual((await g.tell({ results: [{ who: "Robin", outcome: "closed", reason: "hours" }] })).texts, ["Save this?\nDana, texted\nRobin, closed, hours don't fit"]);
  });
  void it("days and names that can't be are for the assistant, not for the caller", async () => {
    const g = await started();
    for (const [result, says] of [
      [{ who: "Dana", outcome: "visit", visit: "2026-12-11T18:00" }, /is over/],
      [{ who: "Dana", outcome: "talked", back: "2026-02-30" }, /isn't a real day/],
      [{ who: "Nobody", outcome: "texted" }, /Nobody called "Nobody" is on this shift/],
      [{ who: "Casey", outcome: "closed", reason: "price" }, /a member: outcome is one of/],
    ] as const) {
      const { texts, text } = await g.tell({ results: [result] });
      assert.deepEqual(texts, []);
      assert.match(text, says);
    }
  });
  void it("a wrong or used code saves nothing", async () => {
    const g = await started();
    const { code } = await g.tell({ results: [{ who: "Dana", outcome: "texted" }] });
    const wrong = await g.yes("ffffff");
    assert.match(wrong.text, /NOT SAVED/);
    assert.equal(g.item("Dana").status, "open");
    await g.yes(code);
    assert.equal(g.item("Dana").status, "done");
    assert.match((await g.yes(code)).text, /Nothing is waiting for a yes/);
  });
  void it("somebody new beside a yes is shown before they are saved", async () => {
    const g = await started();
    const { code } = await g.tell({ results: [{ who: "Dana", outcome: "texted" }] });
    const both = await g.yes(code, [{ who: "Robin", outcome: "closed", reason: "price" }]);
    assert.deepEqual(both.texts, ["Saved. Save for Robin: closed, price?"]);
    assert.deepEqual([g.item("Dana").status, g.item("Robin").status], ["done", "open"]);
    assert.ok(both.code);
  });
  void it("never mind: what waited is dropped", async () => {
    const g = await started();
    const { code } = await g.tell({ results: [{ who: "Dana", outcome: "texted" }] });
    await g.tell({ drop: ["all"] });
    assert.match((await g.yes(code)).text, /Nothing is waiting/);
  });
  void it("pass: who can't wait is handed over, the rest goes on", async () => {
    const g = await started({ leads: [DANA, SAM] });
    assert.deepEqual((await g.tell({ hand_over: ["all"] })).texts, ["Done. Now your task:\nOrder the new mats: due yesterday"]);
    assert.deepEqual((await g.tell({ results: [{ who: "mats", outcome: "done" }] })).texts, ["Done. Now members:\nJordan: text, no class in 16 days\nAlex: text, no class in 12 days"]);
    assert.deepEqual(["Dana", "Sam", "Casey", "Riley"].map((n) => g.item(n).status), ["handed_over", "handed_over", "handed_over", "handed_over"]);
  });
  void it("more: offered once the list is done, and shown after a yes", async () => {
    const all = ["Ana", "Ben", "Cy", "Di", "Ed", "Flo", "Gus", "Hal", "Ida", "Jo"];
    const atRiskMembers = all.map((n, i) => ({ memberId: n, name: `${n} Sample`, daysGone: 10 + i, returnRate: 0.5, monthlyRevenue: 100, lastClass: null, phone: null, membershipType: null }));
    const g = await started({ leads: [], members: { payments: { members: [] }, "at-risk": { atRiskMembers }, "new-members": { newMembers: [] } }, tasks: [] });
    const first = all.filter((n) => g.item(n).status === "open");
    assert.equal(first.length, 8);
    const { code } = await g.tell({ results: first.map((who) => ({ who, outcome: "texted" })) });
    assert.deepEqual((await g.yes(code)).texts, ["Saved. That's the list. Want 2 more?"]);
    assert.match((await g.look({ they_wrote: "sure", more: true })).texts[0]!, /^2 more:\nIda: text, no class in 18 days\nJo: text, no class in 19 days$/);
  });
  void it("a page that is down doesn't stop the shift", async () => {
    const g = play({ members: { payments: MEMBERS.payments } });
    await g.start();
    assert.deepEqual(g.list().filter((l) => l.includes(" | ")).map((l) => l.split(" | ")[0]), ["Dana", "Sam", "Order the new mats", "Casey", "Robin"]);
  });
});

void describe("an old day", () => {
  void it("knows nothing of what came later", () => {
    const l = lead("12-10 10:00", { touches: [them("12-13 20:00"), us("12-14 09:30"), them("12-14 11:00")], visits: [visit("12-12 10:00", "came", { bookedAt: at("12-10 11:00") }), visit("12-14 18:00", "missed", { bookedAt: at("12-13 21:00"), settledAt: at("12-15 09:00") }), visit("12-20 10:00", "came", { bookedAt: at("12-15 10:00") })], joinedOn: "2026-12-20", log: { starred: true, broughtUp: { price: at("12-14 11:00"), hours: at("12-13 20:00") } } });
    const then = asOf(l, new Date(at("12-14 08:45")))!;
    const log = then.log as unknown as { touches: unknown[]; visits: { result: string }[]; owed: { at: string } | null; starred: boolean; broughtUp: object };
    assert.equal(log.touches.length, 1);
    assert.deepEqual(log.visits.map((v) => v.result), ["came", "ahead"]);
    assert.equal(log.owed?.at, at("12-13 20:00"));
    assert.deepEqual([then.joinedOn, log.starred, Object.keys(log.broughtUp)], [null, false, ["hours"]]);
    assert.equal(asOf(l, new Date(at("12-09 08:45"))), null);
  });
  void it("words and calls stop at the practice clock", () => {
    const log = [said("12-13 20:00", "How much?"), rang("12-14 09:20", 372), rang("12-14 09:50", 0), said("12-14 11:00", "later words")];
    assert.deepEqual(lastWords(log, NOW), ['Dec 13, 8:00 PM, they wrote (text): "How much?"']);
    assert.deepEqual(tracesIn(log, Date.parse(at("12-14 08:45")), NOW).map((t) => t.call), [{ answered: true, minutes: 6.2 }]);
  });
  void it("only a working day that is over, and time only moves forward", async () => {
    const g = play();
    for (const [day, says] of [["2026-12-12", /day off/], ["2026-12-25", /day off/], ["2026-12-28", /isn't over yet/]] as const) assert.match((await g.start("morning", day)).text, says);
    await g.start();
    await g.clock("10:00");
    assert.match((await g.clock("09:00")).text, /only moves forward/);
    await g.stop();
    assert.match((await g.look({ they_wrote: "hi" })).text, /No practice is on, and real shifts are switched off/);
    assert.equal((await g.tell({ results: [{ who: "Dana", outcome: "texted" }] })).isError, true);
  });
  void it("a routine gets every text with an id that stays, and nothing when no shift is on", async () => {
    const g = play();
    const texts = async () => (JSON.parse((await g.look({ format: "json" })).text) as { texts: { id: string; text: string }[] }).texts;
    assert.deepEqual(await texts(), []);
    await g.start();
    const [first] = await texts();
    await g.clock("10:15");
    const both = await texts();
    assert.equal(both.length, 2);
    assert.deepEqual(both[0], first);
  });
});

void describe("off the list", () => {
  const LIVE = { live: "12-14 08:50" };
  const on = async (g: ReturnType<typeof play>, when: string) => {
    g.at(when);
    await g.look({ they_wrote: "start my shift" });
    return g.store.shifts.at(-1)!.items.filter((i) => i.status === "open").map((i) => i.label);
  };
  void it("somebody on the board is off for the day, and back the next as long as their card is there", async () => {
    const g = play({ ...LIVE, leads: [{ ...DANA }, SAM], members: {}, tasks: [] });
    assert.deepEqual(await on(g, "12-14 08:50"), ["Dana", "Sam"]);
    const { texts, code } = await g.tell({ take_off: ["Dana"] });
    assert.deepEqual([texts, code], [["OK, Dana is off today's list. Back tomorrow, unless you move the card in Kilo. Next:\nSam: call, came Saturday"], undefined]);
    assert.deepEqual(g.real, []); // nothing is saved about them
    assert.ok(!g.list().join().includes("Dana"));
    assert.deepEqual(await on(g, "12-14 13:05"), ["Sam"]);
    assert.deepEqual(await on(g, "12-15 08:50"), ["Dana", "Sam"]);
    await g.tell({ take_off: ["Dana"] });
    Object.assign(g.leads[0]!, { card: "In Communication (Auto)", touches: [] });
    assert.ok(!(await on(g, "12-16 08:50")).includes("Dana"));
  });
  void it("a visitor who isn't on the board stays off, until something new happens", async () => {
    const g = play({ ...LIVE, leads: [DANA, { ...SAM }], members: {}, tasks: [] });
    await on(g, "12-14 08:50");
    assert.deepEqual((await g.tell({ take_off: ["Sam"] })).texts, ["OK, Sam is off today's list. Next:\nDana: call, new today"]);
    assert.deepEqual(await on(g, "12-15 08:50"), ["Dana"]);
    Object.assign(g.leads[1]!, lead("12-10 10:00", { kiloId: g.leads[1]!.kiloId, name: "Sam Placeholder", card: "Needs Human Today", touches: [them("12-15 20:00")] }));
    assert.deepEqual(await on(g, "12-16 08:50"), ["Dana", "Sam"]);
  });
  void it("for a member the next one moves up, and they stay away for five working days", async () => {
    const g = play({ ...LIVE, leads: [], tasks: [], members: { ...MEMBERS, "at-risk": { atRiskMembers: Array.from({ length: 9 }, (_, i) => ({ memberId: `q${i}`, name: `Quiet${i} Sample`, daysGone: 9, returnRate: 0.9 - i / 10, monthlyRevenue: 1, lastClass: null, phone: null, membershipType: null })) } } });
    const before = await on(g, "12-14 08:50");
    assert.deepEqual([before.length, before.includes("Quiet6"), before.includes("Quiet0")], [8, false, true]);
    assert.match((await g.tell({ take_off: ["Quiet0"] })).texts[0]!, /^OK, Quiet0 is off today's list\. Next:/);
    const after = g.store.shifts[0]!.items.filter((i) => i.status === "open").map((i) => i.label);
    assert.deepEqual([after.length, after.includes("Quiet6"), after.includes("Quiet0")], [8, true, false]);
    const has = async (when: string) => (await on(g, when), g.store.shifts.at(-1)!.items.some((i) => i.label === "Quiet0")); // on it, or behind it
    assert.deepEqual([await has("12-18 08:50"), await has("12-21 08:50")], [false, true]);
  });
  void it("a new lead without a card yet is back the next day too, and whoever we talked with is done already", async () => {
    const g = play({ ...LIVE, leads: [{ ...DANA, card: null, cardStatus: null }, SAM], members: {}, tasks: [] });
    await on(g, "12-14 08:50");
    assert.match((await g.tell({ take_off: ["Dana"] })).texts[0]!, /^OK, Dana is off today's list\. Back tomorrow/);
    await g.yes((await g.tell({ results: [{ who: "Sam", outcome: "talked", next: "thinking" }] })).code);
    assert.match((await g.tell({ take_off: ["Sam"] })).texts[0]!, /^Sam is done already\./);
    Object.assign(g.leads[0]!, { card: "Day 2 · Call Needed", cardStatus: "open" });
    assert.deepEqual(await on(g, "12-15 08:50"), ["Dana"]);
  });
  void it("called or texted from the caller's own phone, somebody on Needs Human is done for the day, until they write", async () => {
    for (const outcome of ["no_answer", "texted"]) for (const wrote of [false, true]) {
      const kim = (touches: ReturnType<typeof them>[] = []) => lead("12-05 10:00", { kiloId: "kim", name: "Kim Example", card: "Needs Human Today", touches });
      const g = play({ ...LIVE, leads: [kim()], members: {}, tasks: [] });
      await on(g, "12-14 08:50");
      await g.yes((await g.tell({ results: [{ who: "Kim", outcome }] })).code);
      if (wrote) Object.assign(g.leads[0]!, kim([them("12-14 11:00")]));
      assert.deepEqual(await on(g, "12-14 13:05"), wrote ? ["Kim"] : []);
      assert.deepEqual(await on(g, "12-15 08:50"), ["Kim"]);
    }
  });
  void it("and on it again when they change their mind", async () => {
    const g = play({ ...LIVE, leads: [DANA, SAM], members: {}, tasks: [] });
    await on(g, "12-14 08:50");
    await g.tell({ take_off: ["Dana"] });
    assert.deepEqual((await g.tell({ put_back: ["Dana"] })).texts, ["OK, Dana is back on. Next:\nDana: call, new today\nSam: call, came Saturday"]);
    assert.equal(g.item("Dana").status, "open");
  });
  void it("a name nobody has stops all of it: nothing is saved, passed on or taken off", async () => {
    const g = play({ ...LIVE, leads: [DANA, SAM], members: {}, tasks: [] });
    await on(g, "12-14 08:50");
    const { code } = await g.tell({ results: [{ who: "Sam", outcome: "texted" }] });
    const wrong = await g.tell({ code, take_off: ["Dana", "Nobody"] });
    assert.match(wrong.text, /Nobody called "Nobody" is on this shift\. On it: Dana, Sam\./);
    assert.deepEqual([g.real, g.item("Dana").status, g.item("Sam").status], [[], "open", "open"]);
    assert.deepEqual((await g.yes(code)).texts, ["Saved. Next:\nDana: call, new today"]); // the yes still counts
  });
  void it("many at once: the text names five and counts the rest", async () => {
    const all = ["Ana", "Ben", "Cy", "Di", "Ed", "Flo", "Gus", "Hal", "Ida", "Jo"];
    const g = play({ ...LIVE, leads: all.map((n) => lead("12-05 10:00", { name: `${n} Sample`, card: "Needs Human Today" })), members: {}, tasks: [] });
    await on(g, "12-14 08:50");
    g.at("12-14 12:46");
    const [text] = (await g.look({ they_wrote: "ok" })).texts;
    assert.equal(text, "0 of 10 done. The afternoon caller gets Ana, Ben, Cy, Di, Ed and 5 others.");
  });
});

void describe("the next list", () => {
  const item = (c: Candidate, over: Partial<Item>): Item => ({ ...toItem(c, c.name, 0, "done"), ...over });
  const monday = Date.parse(at("12-14 10:00"));
  const people = (candidates: Candidate[], theirLast: [string, number][] = [], gone: string[] = []) => ({ candidates, theirLast: new Map(theirLast), gone: new Set(gone) });
  const on = (day: string, past: Item[], now: ReturnType<typeof people>, half: "morning" | "afternoon" = "morning") => remember([{ day: "2026-12-14", half: "morning", items: past }], { day, half }, now);
  const a = someone("lead", "a", { about: { spot: "starred" } });

  void it("a lead put off to a day is left alone until then, and on the list that day", () => {
    const past = [item(a, { outcome: "talked", said: "loved it", backOn: "2026-12-18", doneAt: monday })];
    assert.deepEqual(on("2026-12-15", past, people([a])).candidates, []);
    const back = on("2026-12-18", past, people([a])).candidates;
    assert.deepEqual([back.length, back[0]!.why, back[0]!.about.spot, back[0]!.about.facts], [1, "call back, talked Monday", "callback", "last time: loved it"]);
    assert.deepEqual([back[0]!.about.fact, back[0]!.about.act, back[0]!.about.section], ["Talked Monday, call back today", "Call back", "waiting"]);
    assert.equal(on("2026-12-21", past, people([])).candidates[0]!.about.fact, "Talked Dec 14, we said Friday"); // nobody did
    assert.deepEqual(on("2026-12-18", past, people([], [], ["a"])).candidates, []); // joined since
  });
  void it("a promised call to somebody on the board: in their column, with what we said, and not before its day", () => {
    const card = someone("lead", "a", { about: { spot: "human", section: "human", fact: "No reply since Monday", act: "Call", how: "call" } });
    const past = [item(card, { outcome: "talked", said: "loved it", backOn: "2026-12-18", doneAt: monday })];
    assert.deepEqual(on("2026-12-15", past, people([card])).candidates, []);
    const [back, ...others] = on("2026-12-18", past, people([card])).candidates;
    assert.deepEqual([others.length, back!.why, back!.about.section, back!.about.fact, back!.about.facts], [0, "call back, talked Monday", "human", "Talked Monday, call back today", "last time: loved it"]);
    // They wrote since: that is what the call is about now
    assert.equal(on("2026-12-18", past, people([card], [["a", monday + 1]])).candidates[0]!.about.fact, "No reply since Monday");
  });
  void it("a card somebody moved to Needs Human after a no is there for a reason; one Kilo moves from day to day isn't", () => {
    const moved = (spot: string, when: string) => someone("lead", "a", { about: { spot, section: "human", movedAt: at(when) } });
    const past = [item(a, { outcome: "closed", doneAt: monday })];
    assert.deepEqual(["12-13 09:00", "12-15 09:00"].map((when) => on("2026-12-16", past, people([moved("human", when)])).candidates.length), [0, 1]);
    assert.equal(on("2026-12-16", past, people([moved("day2", "12-15 09:00")])).candidates.length, 0);
  });
  void it("a closed lead stays off, unless they write again", () => {
    const past = [item(a, { outcome: "closed", doneAt: monday })];
    assert.equal(on("2026-12-28", past, people([a])).candidates.length, 0);
    assert.equal(on("2026-12-28", past, people([a], [["a", monday + 1]])).candidates.length, 1);
  });
  void it("handed over goes first in the afternoon; put off waits for the next day", () => {
    const [lost, away] = [someone("payment", "1"), someone("quiet", "2")];
    const past = [item(lost, { status: "handed_over" }), item(away, { status: "tomorrow" })];
    const afternoon = on("2026-12-14", past, people([lost, away]), "afternoon");
    assert.deepEqual([afternoon.candidates.map((c) => c.ref), [...afternoon.carried]], [["1"], ["payment:1"]]);
    assert.deepEqual([...on("2026-12-15", past, people([lost, away])).carried].sort(), ["payment:1", "quiet:2"]);
  });
  void it("a member who was reached rests, whatever the next reason", () => {
    const past = [item(someone("payment", "1"), { outcome: "talked", doneAt: monday })];
    assert.equal(on("2026-12-15", past, people([someone("quiet", "1")])).candidates.length, 0);
    assert.equal(restsUntil(past[0]!, "2026-12-14"), "2026-12-21");
  });
});

void describe("real saves", () => {
  const caller = { id: "grok", owner: "Tony", traceId: "t" };
  const shift = { ...begin({ day: "2026-12-14", half: "morning" }, false, { list: [], pile: [] }).shift, id: "s" };
  const result = (over: Partial<Result> & Pick<Result, "kind" | "outcome">): Result => ({ ref: "1", said: null, name: null, heardFrom: null, reason: null, backOn: null, visitAt: null, ...over });
  const systems = (over: Partial<Record<keyof Systems, unknown>> = {}) => {
    const did: unknown[][] = [];
    const log = (name: string, answer: unknown = undefined) => (...args: unknown[]) => (did.push([name, ...args]), Promise.resolve(answer));
    const gym = { founders: () => Promise.resolve(FOUNDERS), staff: () => Promise.resolve({ persons: [] }), noteOn: log("note", { added: true }), kiloHas: () => Promise.resolve({ booked: false, cardOpen: true }), checkedOutreach: (o: object, by: string) => Promise.resolve({ ...o, by }), saveOutreach: log("outreach"), saveRetentionEvent: log("event"), getTask: () => Promise.resolve(MATS), complete: log("complete"), changeDeadline: log("move"), recordActivity: () => Promise.resolve(), ...over } as unknown as Systems;
    return { did, save: realSaves(gym, caller) };
  };
  const the = (kind: Candidate["kind"]) => toItem(someone(kind, "1", { name: "Dana Sample" }), "Dana", 0, "open");

  void it("a lead: a note in whole days, from the shift and never from a founder by name", async () => {
    const { did, save } = systems();
    assert.deepEqual(await save(the("lead"), result({ kind: "lead", outcome: "visit", visitAt: Date.parse(at("12-17 18:00")), heardFrom: "Instagram" }), shift), { to: "kilo", todo: "book Dana's visit on Thu, Dec 17" });
    assert.deepEqual(await save({ ...the("lead"), name: "No name, number ends in 4821", label: "Number …4821" }, result({ kind: "lead", outcome: "visit", visitAt: Date.parse(at("12-17 18:00")), name: "Alex Example" }), shift), { to: "kilo", todo: "book Alex Example's visit on Thu, Dec 17, and put the name Alex Example on the contact" });
    assert.match(String(did.at(-1)?.[2]), /Name: Alex Example\./);
    assert.equal(did[0]![2], "Morning caller: Coming Thu, Dec 17, 6 PM. Heard about us: Instagram. (saved through Grok)");
    assert.equal(noteFor(result({ kind: "lead", outcome: "closed", reason: "price", said: "too much for two days" })), "Price. Too much for two days.");
    assert.equal(noteFor(result({ kind: "lead", outcome: "talked", said: "loved it", backOn: "2027-01-04" })), "Loved it. Call back Mon, Jan 4.");
  });
  void it("a member: the outreach record, and onboarded for a welcome call they answered", async () => {
    const { did, save } = systems();
    await save(the("quiet"), result({ kind: "quiet", outcome: "no_answer", backOn: "2026-12-16" }), shift);
    assert.deepEqual(did[0]![1], { memberId: "1", outreachMethod: "phone", outcome: "no_answer", notes: undefined, followUpOn: "2026-12-16", context: undefined, by: "Tony Example" });
    await save(the("welcome"), result({ kind: "welcome", outcome: "no_answer" }), shift);
    await save(the("welcome"), result({ kind: "welcome", outcome: "talked" }), shift);
    assert.deepEqual(did.map(([what]) => what), ["outreach", "outreach", "outreach", "event"]);
  });
  void it("the same outreach twice is one, and any other refusal is passed on", async () => {
    const no = (message: string) => systems({ saveOutreach: () => Promise.reject(new OutreachRefused(message)) }).save(the("quiet"), result({ kind: "quiet", outcome: "texted" }), shift);
    assert.deepEqual(await no("Already on record: once"), { to: "outreach" });
    await assert.rejects(no("not on the current member list"), /not on the current member list/);
  });
  void it("their own task: done or moved, and a day that can't move is said", async () => {
    const { did, save } = systems();
    await save(the("task"), result({ kind: "task", outcome: "moved", backOn: "2026-12-18" }), shift);
    assert.equal((did[0]![4] as Date).toISOString(), at("12-18 09:00"));
    await assert.rejects(systems({ changeDeadline: () => Promise.reject(new TeamRuleError("This deadline can't move")) }).save(the("task"), result({ kind: "task", outcome: "moved", backOn: "2026-12-18" }), shift), /can't move/);
  });
  void it("in a practice none of them is asked", async () => {
    const g = play({ messages: { [conversation(DANA)]: [] } });
    await g.start();
    const { code } = await g.tell({ results: ["Dana", "Casey", "Riley"].map((who) => ({ who, outcome: "texted" })) });
    await g.yes(code);
    await g.tell({ results: [{ who: "mats", outcome: "done" }] });
    assert.deepEqual(g.real, []);
  });
});

void describe("what the first play with a real assistant turned up", () => {
  void it("somebody without a name goes by the end of their number, or by nothing when Kilo doesn't answer", async () => {
    const caller = lead("12-14 07:00", { kiloId: "n1", name: "No name", touches: [them("12-13 18:00", "call")] });
    const other = lead("12-14 07:10", { kiloId: "n2", name: "No name", touches: [them("12-13 19:00", "call")] });
    const g = play({ leads: [caller, other], phones: { n1: "7145554821" }, members: {}, tasks: [] });
    await g.start();
    assert.deepEqual(g.list(), board({ human: ["No name | Called us yesterday | Call back", "Number …4821 | Called us yesterday | Call back"] }));
    for (const who of ["Number …4821", "number ...4821", "4821", "the one ending in 4821"]) assert.deepEqual((await g.tell({ results: [{ who, outcome: "closed", reason: "price" }] })).texts, ["Save for Number …4821: closed, price?"]);
  });
  void it("asks for the name once they talked, and goes by it from then on", async () => {
    const caller = lead("12-14 07:00", { kiloId: "n1", name: "No name", touches: [them("12-13 18:00", "call")] });
    const g = play({ leads: [caller, DANA], phones: { n1: "7145554821" }, members: {}, tasks: [] });
    assert.match((await g.start()).text, /Number …4821 \(No name, number ends in 4821\) \| Call back: Called us yesterday \| their card is in "Needs Human Today", called us yesterday \| .* phone 7145554821/);
    const visit = { who: "4821", outcome: "visit", visit: "2026-12-17T18:00", heard_from: "Google" };
    assert.deepEqual((await g.tell({ results: [visit, { who: "Dana", outcome: "closed", reason: "price" }] })).texts, ["What's Number …4821's name?"]);
    const named = await g.tell({ results: [{ ...visit, name: "Dana Madeup" }] });
    assert.deepEqual(named.texts, ["Save this?\nDana, closed, price\nDana Madeup (…4821), visit Thu 6 PM, Google"]);
    await g.yes(named.code);
    assert.equal(g.store.shifts[0]!.items.find((i) => i.ref === "n1")!.label, "Dana M.");
    // The afternoon knows it too, before Kilo does
    assert.ok(!(await g.start("afternoon")).text.includes("4821"));
  });
  void it("reads back in the order of the list, also who was only complete after a question", async () => {
    const caller = lead("12-14 07:00", { kiloId: "n1", name: "No name", touches: [them("12-13 18:00", "call")] });
    const g = play({ leads: [caller, SAM], phones: { n1: "7145554821" }, members: {}, tasks: [] });
    await g.start();
    const visit = { who: "4821", outcome: "visit", visit: "2026-12-17T18:00" };
    assert.deepEqual((await g.tell({ results: [visit, { who: "Sam", outcome: "texted" }] })).texts, ["What's Number …4821's name?"]);
    assert.deepEqual((await g.tell({ results: [{ ...visit, name: "Alex Example" }] })).texts, ["Save this?\nSam, texted\nAlex Example (…4821), visit Thu 6 PM"]);
  });
  void it("no name to be had: it is asked once, and never made up", async () => {
    const caller = lead("12-14 07:00", { kiloId: "n1", name: "No name", touches: [them("12-13 18:00", "call")] });
    const g = play({ leads: [caller], phones: { n1: "7145554821" }, members: {}, tasks: [] });
    await g.start();
    const talk = { who: "Number …4821", outcome: "talked", said: "asked about hours", next: "thinking" };
    assert.deepEqual((await g.tell({ results: [talk] })).texts, ["What's Number …4821's name?"]);
    const told = await g.tell({ results: [{ ...talk, name: "unknown" }] });
    assert.deepEqual(told.texts, ["Save for Number …4821: asked about hours, thinking about it, call back Fri?"]);
    assert.deepEqual((await g.yes(told.code, [{ who: "4821", name: "Alex Example" }])).texts, ["Saved, Number …4821 is Alex Example."]);
    // Nobody is asked who somebody was that didn't pick up, or doesn't want to come
    for (const more of [{ outcome: "voicemail" }, { outcome: "closed", reason: "price" }]) {
      const other = play({ leads: [caller], phones: { n1: "7145554821" }, members: {}, tasks: [] });
      await other.start();
      assert.match((await other.tell({ results: [{ who: "4821", ...more }] })).texts[0]!, /^Save/);
    }
  });
  void it("what to do and what happened last, in the texts and on the picture, and the rest only for who asks", () => {
    const day = { day: "2026-12-16", half: "afternoon" } as const; // a Wednesday
    const about = (l: ReturnType<typeof lead>, half: HalfDay = day) => leadCandidate(callList([l], new Date(at(`${half.day.slice(5)} ${half.half === "morning" ? "08:45" : "13:00"}`)), half).people[0]!, l, half);
    const on = (l: ReturnType<typeof lead>, half: HalfDay = day) => {
      const { why, about: a } = about(l, half);
      return [a.section, a.fact, a.act, why].join(" | ");
    };
    const old = (over: Parameters<typeof lead>[1]) => lead("12-05 10:00", over);
    const came = (when: string, result: "came" | "missed" | "cancelled" | "unmarked", ...touches: ReturnType<typeof us>[]) => old({ touches: [us("12-10 10:00"), ...touches], visits: [visit(when, result)] });
    const [monday, wednesday] = [{ day: "2026-12-14", half: "morning" }, { day: "2026-12-16", half: "morning" }] as const;

    // Somebody new whose card is somewhere else: the number is the call to make, and goes up only when we call
    assert.equal(on(lead("12-16 12:30", { wants: "classes" })), "new | New today, wants classes | Call, Try 1 | call, Try 1");
    assert.equal(on(lead("12-12 15:00"), monday), "new | New Saturday | Call, Try 1 | call, Try 1");
    assert.equal(on(lead("12-14 08:00")), "new | New Monday, not called yet | Call, Try 1 | call, Try 1");
    assert.equal(on(lead("12-15 09:30", { touches: [call("12-15 11:00")] })), "new | No answer yesterday | Call, Try 2 | call, Try 2");
    assert.equal(on(lead("12-15 09:30", { touches: [call("12-15 11:00"), call("12-15 11:04"), call("12-16 09:30")] })), "new | No answer this morning | Call, Try 3 | call, Try 3"); // rung twice in a row is one try
    assert.equal(on(lead("12-16 12:30", { log: { canCall: false }, wants: "classes" })), "new | New today, no phone number | Message | message, new today");
    // Who waits: they rang, so we ring back; they wrote, so we write
    assert.equal(on(old({ touches: [them("12-15 20:00", "call")] })), "waiting | Called us yesterday | Call back | call back, waiting since yesterday");
    assert.equal(on(old({ touches: [them("12-15 20:00", "call", { ended: "voicemail" })] })), "waiting | Left a voicemail yesterday | Call back | call back, waiting since yesterday");
    assert.equal(on(old({ touches: [them("12-15 09:00")], log: { broughtUp: { price: at("12-15 09:00") } } })), "waiting | Texted us yesterday, asked about the price | Text | text, waiting since yesterday");
    assert.equal(on(old({ touches: [them("12-11 10:00", "email"), them("12-15 20:00", "email")] })), "waiting | Emailed us yesterday | Email | email, waiting since Friday");
    assert.equal(on(old({ touches: [them("12-15 20:00", "text", { asks: "maybe" })] })), "waiting | Texted us yesterday, may be a no | Text | text, may be a no");
    // A visit: since the last working day, or longer ago
    assert.equal(on(came("12-15 18:00", "came"), wednesday), "visits | Came yesterday, Small Group Trial | Call | call, came yesterday");
    assert.equal(on(came("12-15 18:00", "missed"), wednesday), "visits | No-show yesterday, Small Group Trial | Call | call, no-show yesterday");
    assert.equal(on(came("12-15 18:00", "cancelled"), wednesday), "visits | Cancelled yesterday, Small Group Trial | Call | call, cancelled yesterday");
    assert.equal(on(came("12-15 18:00", "unmarked"), wednesday), "visits | Class yesterday, nobody marked if they came | Call | call, class yesterday");
    assert.equal(on(came("12-12 10:00", "came"), monday), "visits | Came Saturday, Small Group Trial | Call | call, came Saturday");
    assert.equal(on(came("12-12 10:00", "came", call("12-14 09:30"))), "earlier | Came Saturday, no answer Monday | Call | call, came Saturday");
    // Whoever came in and didn't pick up this morning is on this afternoon's list
    assert.equal(on(came("12-15 18:00", "came", call("12-16 09:30"))), "visits | Came yesterday, no answer this morning | Call | call, came yesterday");
    // More for whoever asks
    assert.equal(about(old({ touches: [them("12-11 10:00", "call"), them("12-15 20:00", "call")] })).about.detail, "called us yesterday, waiting since Friday");
    assert.equal(about(lead("12-14 08:00", { touches: [call("12-14 11:00"), call("12-15 11:00")] })).about.detail, "came in Monday, called 2 times so far");
  });
  void it("somebody on the board stands in their column, with what happened last", () => {
    const day = { day: "2026-12-16", half: "afternoon" } as const; // a Wednesday
    const on = (cameIn: string, card: string | null, over: Parameters<typeof lead>[1] = {}) => {
      const l = lead(cameIn, { card, cardStatus: card && "open", ...over });
      const person = callList([l], new Date(at("12-16 13:00")), day).people[0];
      if (!person) return null;
      const { why, about: a } = leadCandidate(person, l, day);
      return [a.section, a.fact, a.act, why].join(" | ");
    };
    const [day1, day2, day3, awaiting, human] = ["Day 1 · New Lead · Call Needed", "Day 2 · Call Needed", "Day 3 · Call Needed", "Awaiting Manual Response", "Needs Human Today"] as const;
    const old = "12-05 10:00";
    assert.equal(on("12-16 12:30", day1, { wants: "classes" }), "day1 | New today, wants classes | Call | call, new today");
    assert.equal(on("12-16 12:30", day1, { log: { canCall: false } }), "day1 | New today, no phone number | Message | message, new today");
    assert.equal(on("12-15 09:30", day2, { touches: [call("12-15 11:00")] }), "day2 | No answer yesterday | Call | call, no answer yesterday");
    assert.equal(on("12-15 09:30", day2, { touches: [call("12-16 09:30")] }), "day2 | No answer this morning | Call | call, no answer this morning");
    assert.equal(on("12-14 09:30", day3, { touches: [us("12-14 09:31")] }), "day3 | No reply since Monday, never called | Call | call, no reply since Monday");
    // Without a card, a new lead stands where Kilo would have put it
    assert.equal(on("12-16 12:30", null), "day1 | New today | Call | call, new today");
    assert.equal(on("12-15 09:30", null, { touches: [call("12-15 11:00")] }), "day2 | No answer yesterday | Call | call, no answer yesterday");
    // Whoever wrote is written to, also when there was nothing to answer
    assert.equal(on(old, awaiting, { touches: [them("12-15 09:00")], log: { broughtUp: { price: at("12-15 09:00") } } }), "awaiting | Texted us yesterday, asked about the price | Text | text, waiting since yesterday");
    assert.equal(on(old, human, { touches: [us("12-14 09:00"), them("12-14 10:00", "text", { asks: "no" })] }), "human | Texted us Monday | Text | text, texted us Monday");
    assert.equal(on(old, human, { touches: [them("12-15 20:00", "call", { ended: "voicemail" })] }), "human | Left a voicemail yesterday | Call back | call back, waiting since yesterday");
    // The rest is called
    assert.equal(on(old, human, { touches: [call("12-07 08:00"), us("12-14 09:00")] }), "human | No reply since Monday | Call | call, no reply since Monday");
    assert.equal(on(old, human, { touches: [call("12-14 09:00", true), us("12-14 09:10")] }), "human | Talked Monday | Call | call, talked Monday"); // the text belongs to the talk
    assert.equal(on(old, human), "human | New Dec 5, not called yet | Call | call, new Dec 5");
    // With a visit
    assert.equal(on(old, human, { touches: [us("12-14 09:00")], visits: [visit("12-17 18:00", "ahead")] }), "human | Visit booked for tomorrow | Call | call, visit booked for tomorrow");
    assert.equal(on(old, human, { touches: [us("12-14 09:00")], visits: [visit("12-15 18:00", "missed")] }), "human | No-show yesterday, Small Group Trial | Call | call, no-show yesterday");
    assert.equal(on(old, human, { touches: [them("12-15 20:00")], visits: [visit("12-15 18:00", "came")] }), "human | Texted us yesterday, came yesterday | Text | text, waiting since yesterday, came yesterday");
    // Not on it: an abandoned or lost card, "Day 11", and whoever we wrote to today
    assert.deepEqual([on(old, human, { cardStatus: "abandoned" }), on("12-15 09:30", day2, { cardStatus: "lost", touches: [call("12-15 11:00")] }), on(old, "Day 11 · Text", { touches: [call("12-07 08:00")] }), on(old, human, { touches: [us("12-16 09:00")] })], [null, null, null, null]);
  });
  void it("a quiet member: their last class, or how long there was none", () => {
    const quiet = { memberId: "1", name: "x", daysGone: 30, returnRate: 1, monthlyRevenue: 1, lastClass: null, phone: null, membershipType: null };
    const [had, none] = [quietCandidates([{ ...quiet, lastAttendance: "2026-12-05" }])[0]!, quietCandidates([{ ...quiet, lastAttendance: null }])[0]!];
    assert.deepEqual([had.why, had.about.fact, had.about.act, none.about.fact], ["text, last class Dec 5", "Quiet, last class Dec 5", "Text", "Quiet, no class in 30 days"]);
  });
  void it("nobody to reach: no name, no number, not a word from them", async () => {
    const nobody = lead("12-14 07:00", { name: "No name", log: { canCall: false } });
    const instagram = lead("12-14 07:00", { name: "No name", touches: [them("12-13 18:00", "Instagram")], log: { canCall: false } });
    const g = play({ leads: [nobody, instagram, { ...nobody, kiloId: "later", cameInAt: new Date(at("12-14 10:00")) }], members: {}, tasks: [] });
    await g.start();
    assert.deepEqual(g.list(), board({ human: ["No name | Wrote on Instagram yesterday | Message"] }));
    assert.deepEqual((await g.clock("10:10")).texts, []);
  });
  void it("a likely no is marked, and can wait", async () => {
    const no = lead("12-05 10:00", { name: "Robin Example", card: "Needs Human Today", touches: [them("12-13 20:00", "text", { asks: "maybe" })] });
    const g = play({ leads: [no], members: {}, tasks: [], live: "12-14 08:50" });
    await g.look({ they_wrote: "morning" });
    assert.deepEqual(g.list(), board({ human: ["Robin | Texted us yesterday, may be a no | Text"] }));
    assert.equal(g.item("Robin").cantWait, false);
  });
  void it("a result told together with 'later', 'pass' or 'busy until' is still asked about", async () => {
    const g = play({ leads: [DANA, SAM] });
    await g.start();
    const texted = { who: "Jordan", outcome: "texted" };
    const later = await g.tell({ results: [texted], later: ["Casey", "Riley"] });
    assert.deepEqual(later.texts, ["OK, later. Save: Jordan, texted?"]);
    assert.ok(later.code);
    assert.equal(g.item("Casey").about.later, true);
    assert.deepEqual((await g.yes(later.code)).texts, ["Saved. Next:\nDana: call, new today\nSam: call, came Saturday"]);

    const both = await g.tell({ results: [{ who: "Alex", outcome: "texted" }], hand_over: ["Dana"], busy_until: "11:00" });
    assert.deepEqual(both.texts, ["Done. OK, talk at 11 AM. Save: Alex, texted?"]);
    assert.equal(g.item("Dana").status, "handed_over");
    // The rest, without who was just told about
    const rest = await g.tell({ later: ["all"] });
    assert.deepEqual(rest.texts, ["OK, later. Save: Alex, texted?"]);
    assert.equal(g.item("Alex").about.later, undefined);
    assert.equal(g.item("Sam").about.later, true);
  });
  void it("without a yes it asks again, and never counts it as saved or as left over", async () => {
    const g = play({ leads: [DANA, SAM] });
    await g.start();
    await g.clock("09:30");
    const told = await g.tell({ results: [{ who: "Dana", outcome: "visit", visit: "2026-12-17T18:00" }, { who: "Casey", outcome: "texted" }] });
    const ask = "Save this?\nDana, visit Thu 6 PM\nCasey, texted";
    assert.deepEqual(told.texts, [ask]);
    const waits = new RegExp(`waits for their yes to: Save this\\? / Dana, visit Thu 6 PM / Casey, texted When .* code = ${told.code}`);
    const again = await g.clock("11:00");
    assert.deepEqual(again.texts, [`Not saved yet. ${ask}`]);
    assert.match(again.text, waits);
    assert.match((await g.look({ they_wrote: "what's next?" })).text, waits);
    assert.match((await g.look({ they_wrote: "what's next?" })).text, /ask what is next, send: Save this\?/);
    assert.deepEqual((await g.clock("12:30")).texts, [`30 minutes left. Not saved yet. ${ask}`]);
    assert.deepEqual((await g.clock("12:45")).texts, [`0 of 7 done. The afternoon caller gets Sam and Riley. "Order the new mats", Jordan and Alex go first tomorrow. Not saved yet. ${ask}`]);
    assert.deepEqual((await g.yes(told.code)).texts, ["Saved."]);
    assert.equal(g.item("Dana").status, "done");
  });
});
