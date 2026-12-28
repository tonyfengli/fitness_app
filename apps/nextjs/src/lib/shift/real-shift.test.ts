/** A real shift, on made-up people: whatever is due goes out once, with the next answer or through a routine, and an answer that comes late still counts */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lead } from "../sales-process/test-leads";
import { board, checks, DANA, MORGAN, play, rang, ROBIN, SAM } from "./test-shift";

const [DANA_ROW, SAM_ROW, ROBIN_ROW] = ["Dana | New today, wants classes | Call", ["VISITS SINCE FRIDAY", "Sam | Came Saturday, Small Group Trial | Call"], "Robin | Texted us yesterday, asked about the price | Text"] as const;
const SAM_CAME = "Visits since Friday: 1 lead";
const LIST = checks("Monday: 3 to do", { day1: "1 lead", human: "1 lead" }, [SAM_CAME]);
const NO_MEMBERS = { payments: { members: [] }, "at-risk": { atRiskMembers: [] }, "new-members": { newMembers: [] } };
const MORNING = { live: "12-14 08:50", leads: [DANA, ROBIN, SAM], members: NO_MEMBERS, tasks: [] };
const VISIT = { who: "Dana", outcome: "visit", visit: "2026-12-17T18:00" };
const conversation = (l: typeof DANA) => (l.log as { conversationId: string }).conversationId;

void describe("a real shift without a routine", () => {
  void it("the first word of the caller brings the list, once", async () => {
    const g = play(MORNING);
    const first = await g.look({ they_wrote: "start my shift" });
    assert.deepEqual([first.texts, first.pictures], [[LIST], 0]);
    assert.deepEqual(g.list(), board({ day1: [DANA_ROW], human: [ROBIN_ROW] }, [...SAM_ROW]));
    assert.match(first.text, /A REAL shift\. .* shift_save alone/);
    assert.doesNotMatch(first.text, /PRACTICE|what is next, send/);
    g.at("12-14 09:10");
    const second = await g.look({ they_wrote: "what's next?" });
    assert.deepEqual(second.texts, []);
    assert.match(second.text, /what is next, send: Next: \/ Dana: call, new today \/ Sam/);
  });
  void it("before 8:45 and on a day off it says when the list is there", async () => {
    for (const live of ["12-14 08:40", "12-12 10:00", "12-24 10:00"]) assert.match((await play({ ...MORNING, live }).look({ they_wrote: "morning" })).text, /^No shift is on.*from 8:45 AM/);
  });
  void it("told something before the list: that first, and the list after the yes", async () => {
    const g = play(MORNING);
    const told = await g.tell({ results: [VISIT] });
    assert.deepEqual(told.texts, ["Save: Dana, visit Thu 6 PM?"]);
    const yes = await g.yes(told.code);
    assert.deepEqual([yes.texts, yes.pictures], [[`Saved.\n${checks("Monday: 2 to do", { day1: "✅ 1 of 1 done", human: "1 lead" }, [SAM_CAME])}`], 0]);
    assert.deepEqual(g.list(), board({ day1: "all done", human: [ROBIN_ROW] }, [...SAM_ROW]));
    assert.deepEqual(g.real, ["morning: Dana Sample"]);
    g.at("12-14 12:50");
    assert.deepEqual((await g.look({ they_wrote: "ok" })).texts, ["1 of 3 done. The afternoon caller gets Sam and Robin."]);
  });
  void it("a new lead comes with the next answer, once, whichever tool it is", async () => {
    const g = play({ ...MORNING, leads: [DANA, MORGAN] });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 11:30");
    const told = await g.tell({ results: [VISIT] });
    assert.deepEqual(told.texts, ["Save: Dana, visit Thu 6 PM?", "New lead just now: Morgan, wants open gym. Can you call?"]);
    assert.deepEqual((await g.yes(told.code)).texts, ["Saved. Next:\nMorgan: call, new today"]);
    const h = play({ ...MORNING, leads: [DANA, MORGAN] });
    await h.look({ they_wrote: "start my shift" });
    h.at("12-14 11:30");
    assert.deepEqual((await h.look({ they_wrote: "hi" })).texts, ["New lead just now: Morgan, wants open gym. Can you call?"]);
    assert.deepEqual((await h.look({ they_wrote: "ok" })).texts, []);
  });
  void it("somebody who just came in can be told about before we mentioned them", async () => {
    const g = play({ ...MORNING, leads: [DANA, MORGAN] });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 11:30");
    const told = await g.tell({ results: [{ who: "Morgan", outcome: "visit", visit: "2026-12-15T10:00" }] });
    assert.deepEqual(told.texts, ["Save: Morgan, visit tomorrow 10 AM?"]);
    assert.deepEqual((await g.look({ they_wrote: "one sec" })).texts, []);
  });
  void it("not while they are busy", async () => {
    const g = play({ ...MORNING, leads: [DANA, MORGAN] });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 11:30");
    assert.deepEqual((await g.tell({ busy_until: "12:00" })).texts, ["OK, talk at 12 PM."]);
  });
  void it("a result in the last minutes ends the shift", async () => {
    const g = play(MORNING);
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 12:50");
    const told = await g.tell({ results: [VISIT] });
    assert.deepEqual((await g.yes(told.code)).texts, ["Saved. 1 of 3 done. The afternoon caller gets Sam and Robin."]);
    assert.deepEqual((await g.look({ they_wrote: "thanks" })).texts, []);
  });
});

void describe("a real shift with a routine", () => {
  void it("what a routine sent isn't sent again with an answer, and the other way round", async () => {
    const g = play({ ...MORNING, leads: [DANA, MORGAN] });
    const [start] = await g.routine();
    assert.equal(start!.text, checks("Monday: 1 to do", { day1: "1 lead" }));
    assert.deepEqual((await g.look({ they_wrote: "morning" })).texts, []);
    g.at("12-14 11:30");
    assert.equal((await g.look({ they_wrote: "hi" })).texts.length, 1); // Morgan
    assert.deepEqual(await g.routine(), [start]);
    g.at("12-14 12:46");
    const all = await g.routine();
    assert.deepEqual(all.map((t) => t.text), [start!.text, "0 of 2 done. The afternoon caller gets Dana and Morgan."]);
    assert.equal(new Set(all.map((t) => t.id)).size, 2);
  });
  void it("nobody writes: it asks twice, hands over, and tells the founder", async () => {
    const g = play({ ...MORNING, leads: [DANA, SAM] });
    const seen: string[] = [];
    for (let minute = 8 * 60 + 45; minute < 13 * 60; minute += 5) {
      g.at(`12-14 ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);
      for (const t of await g.routine()) if (!seen.includes(t.id)) seen.push(t.id);
    }
    const texts = await g.routine();
    assert.deepEqual(texts.map((t) => t.id), seen);
    assert.deepEqual(texts.map((t) => t.to), ["caller", "caller", "caller", "caller", "founder"]);
    g.at("12-14 17:30");
    assert.deepEqual(await g.routine(), []);
  });
  void it("somebody asks without a word from the caller: what is due comes too, and says who it is for", async () => {
    const g = play({ ...MORNING, leads: [DANA] });
    await g.routine();
    g.at("12-14 12:46");
    await g.routine();
    g.at("12-14 12:55");
    const { texts, text } = await g.look({});
    assert.match(texts[0]!, /^Quiet morning: 0 of 1 done/);
    assert.match(text, /The last one is for the founder/);
    assert.equal((await g.routine()).length, 2);
  });
});

void describe("answers that come late", () => {
  void it("a yes after 1 PM saves on the morning, and the afternoon doesn't call them again", async () => {
    const g = play(MORNING);
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 12:58");
    const told = await g.tell({ results: [VISIT] });
    g.at("12-14 13:01");
    assert.deepEqual((await g.look({ they_wrote: "hi" })).texts, [LIST]); // the afternoon has a list of its own
    assert.match(g.list().join("\n"), /^DAY 1\nDana/);
    g.at("12-14 13:02");
    assert.deepEqual((await g.yes(told.code)).texts.map((t) => t.split(" ")[0]), ["Saved."]);
    assert.deepEqual(g.real, ["morning: Dana Sample"]);
    assert.deepEqual(g.store.shifts.map((s) => s.items.find((i) => i.label === "Dana")!.status), ["done", "done"]);
    assert.match((await g.look({ they_wrote: "what's next?" })).text, /send: Next: \/ Sam/);
  });
  void it("after the last shift of the day it still takes what they tell", async () => {
    const g = play({ ...MORNING, live: "12-14 13:05" });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 17:20");
    const told = await g.tell({ results: [VISIT] });
    assert.deepEqual(told.texts, ["Save: Dana, visit Thu 6 PM?"]);
    assert.deepEqual((await g.yes(told.code)).texts, ["Saved. 1 of 3 done. The morning caller gets Sam and Robin."]);
    assert.deepEqual(g.real, ["afternoon: Dana Sample"]);
    g.at("12-15 08:30");
    assert.match((await g.look({ they_wrote: "hi" })).text, /^No shift is on/);
  });
  void it("somebody from the morning who isn't on the afternoon's list", async () => {
    const g = play({ ...MORNING, messages: { [conversation(SAM)]: [rang("12-14 09:20", 372)] }, leads: [DANA, SAM] });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 11:00");
    const told = await g.tell({ results: [{ who: "Dana", outcome: "talked", said: "sick", back: "2026-12-18" }] });
    await g.yes(told.code);
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual((await g.tell({ results: [VISIT] })).texts, ["Save: Dana, visit Thu 6 PM?"]);
    assert.match((await g.tell({ results: [{ who: "Nobody", outcome: "texted" }] })).text, /Nobody called "Nobody" is on this shift/);
  });
  void it("what is told together with a yes to the morning, about somebody else", async () => {
    const g = play(MORNING);
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 12:58");
    const { code } = await g.tell({ results: [VISIT] });
    g.at("12-14 13:03");
    const both = await g.yes(code, [{ who: "Robin", outcome: "closed", reason: "price" }]);
    assert.deepEqual(both.texts, ["Saved. Save for Robin: closed, price?"]);
    assert.deepEqual(g.real, ["morning: Dana Sample"]);
    await g.yes(both.code);
    assert.deepEqual(g.real, ["morning: Dana Sample", "morning: Robin Example"]);
  });
  void it("somebody new who is called like somebody from the morning is the one they mean", async () => {
    const other = lead("12-14 14:00", { kiloId: "d2", name: "Dana Newer", wants: "classes" });
    const g = play({ ...MORNING, leads: [DANA, SAM, other] });
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: [VISIT] })).code);
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list(), board({}, [...SAM_ROW]));
    g.at("12-14 14:05");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "talked", next: "thinking" }] })).code);
    assert.deepEqual(g.real, ["morning: Dana Sample", "afternoon: Dana Newer"]);
  });
  void it("a shift nobody looked at again still hands over", async () => {
    const g = play({ ...MORNING, leads: [ROBIN, SAM, DANA] });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.ok(g.store.shifts[1]!.items.every((i) => i.about.carried));
  });
});

void describe("beside a practice", () => {
  void it("a practice somebody forgot is over once a real shift begins", async () => {
    const g = play({ ...MORNING, live: "12-14 08:40" });
    await g.start("morning", "2026-12-10");
    g.at("12-14 08:50");
    await g.routine();
    assert.match((await g.look({ they_wrote: "morning" })).text, /A REAL shift/);
  });
  void it("a practice started during a real shift is a practice", async () => {
    const g = play(MORNING);
    await g.look({ they_wrote: "start my shift" });
    await g.start("morning", "2026-12-10");
    assert.match((await g.look({ they_wrote: "hi" })).text, /PRACTICE/);
    await g.stop();
    assert.match((await g.look({ they_wrote: "hi" })).text, /A REAL shift/);
  });
});
