/** The picture of the list: who is on it, in which order, and that it only goes out when somebody asks for it */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";

import type { ListPicture } from "./picture";
import { at, call, lead, them, visit } from "../sales-process/test-leads";
import { drawList } from "./draw";
import { pictureOf } from "./picture";
import { DANA, linesOf, MORGAN, play, ROBIN, SAM } from "./test-shift";

const LIVE = { live: "12-14 08:50" };
const NO_MEMBERS = { payments: { members: [] }, "at-risk": { atRiskMembers: [] }, "new-members": { newMembers: [] } };
const LEADS_ONLY = { ...LIVE, members: NO_MEMBERS, tasks: [] };
const sizeOf = async (jpeg: Buffer) => sharp(jpeg).metadata();

void describe("what is on the picture", () => {
  void it("everybody on the list, new leads first and yesterday's visits second, with what to do and what happened last", async () => {
    const g = play(LIVE);
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list(), [
      "Monday morning, Dec 14: 4 calls, 3 texts",
      "NEW LEADS",
      "Dana | New today, wants classes | Call, Try 1",
      "VISITS SINCE FRIDAY",
      "Sam | Came Saturday, Small Group Trial | Call",
      "WAITING ON US",
      "Robin | Texted yesterday, asked about the price | Text",
      "MEMBERS",
      "Casey | Card declined Dec 10, $148 | Call",
      "Jordan | Quiet, no class in 16 days | Text",
      "Alex | Quiet, no class in 12 days | Text",
      "Riley | Joined Dec 21, welcome call | Call",
    ]);
  });
  void it("of the visits first whoever came, then who didn't show up, then who called off; and older ones apart", async () => {
    const was = (name: string, when: string, result: "came" | "missed" | "cancelled", ...touches: ReturnType<typeof call>[]) => lead("12-01 10:00", { name, touches: [call("12-01 10:30", true), ...touches], visits: [visit(when, result, { what: "Elev8 Performance Anaheim Open Gym" })] });
    const g = play({ ...LEADS_ONLY, live: "12-15 08:50", leads: [was("Cal Off", "12-14 17:00", "cancelled"), was("Ned Show", "12-14 18:00", "missed"), was("Kim Came", "12-14 16:00", "came"), was("Old One", "12-10 18:00", "came", call("12-11 09:30"))] });
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list().slice(1), ["YESTERDAY'S VISITS", "Kim | Came yesterday, Open Gym | Call", "Ned | No-show yesterday, Open Gym | Call", "Cal | Cancelled yesterday, Open Gym | Call", "EARLIER VISITS, NOT REACHED", "Old | Came Thursday, no answer Friday | Call"]);
  });
  void it("how many more wait behind the eight", async () => {
    const fresh = (n: number) => Array.from({ length: n }, (_, i) => lead(`12-14 07:${10 + i}`, { name: `Lead${i} Sample` }));
    const more = async (n: number, given: object = {}) => {
      const g = play({ ...LEADS_ONLY, ...given, leads: fresh(n) });
      await g.look({ they_wrote: "start my shift" });
      return pictureOf(g.store.shifts[0]!)!.more;
    };
    assert.deepEqual([await more(3), await more(9), await more(22)], ["", "1 more new lead", "14 more new leads"]);
    const quiet = { "at-risk": { atRiskMembers: Array.from({ length: 6 }, (_, i) => ({ memberId: `q${i}`, name: `Quiet${i}`, daysGone: 9, returnRate: 0.5, monthlyRevenue: 1, lastClass: null, phone: null, membershipType: null })) } };
    assert.equal(await more(3, { members: { ...NO_MEMBERS, ...quiet } }), "1 more waiting");
    assert.match(await more(9, { members: { ...NO_MEMBERS, ...quiet } }), /^\d more new leads, \d others waiting$/);
  });
  void it("who comes in later that day, whether they were here before, and not who was there already", async () => {
    const here = lead("12-01 10:00", { name: "Bo Back", touches: [call("12-01 10:30", true)], visits: [visit("12-03 18:00", "came"), visit("12-14 17:30", "ahead")] });
    const early = lead("12-01 10:00", { name: "Eve Early", touches: [call("12-01 10:30", true)], visits: [visit("12-14 09:30", "ahead")] });
    const g = play({ ...LEADS_ONLY, leads: [DANA, here, early] });
    const lines = async () => linesOf(await g.picture());
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual((await lines()).slice(-3), ["COMING TODAY", "Eve | First visit, Small Group Trial | 9:30 AM", "Bo | Has been here before, Small Group Trial | 5:30 PM"]);
    assert.equal((await lines())[0], "Monday morning, Dec 14: 1 call"); // nothing to do about them
    g.at("12-14 10:00");
    assert.deepEqual((await lines()).slice(-2), ["COMING TODAY", "Bo | Has been here before, Small Group Trial | 5:30 PM"]);
  });
  void it("somebody with two classes that day is one person, by one name", async () => {
    const twice = lead("12-01 10:00", { name: "Bo Back", touches: [call("12-01 10:30", true)], visits: [visit("12-14 17:00", "ahead"), visit("12-14 18:00", "ahead", { what: "METCON" })] });
    const g = play({ ...LEADS_ONLY, leads: [DANA, twice] });
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(linesOf(await g.picture()).slice(-2), ["Bo | First visit, Small Group Trial | 5 PM", "Bo | First visit, METCON | 6 PM"]);
  });
  void it("says so when somebody can't be called, and never what they wrote", async () => {
    const silent = lead("12-14 07:00", { name: "Pat Sample", wants: "open_gym", log: { canCall: false } });
    const g = play({ ...LEADS_ONLY, leads: [silent, lead("12-05 10:00", { name: "Kim Example", touches: [them("12-13 20:00")] })] });
    await g.look({ they_wrote: "morning" });
    assert.deepEqual(g.list(), ["Monday morning, Dec 14: 2 texts", "NEW LEADS", "Pat | New today, no phone number | Message", "WAITING ON US", "Kim | Texted yesterday | Text"]);
  });
});

void describe("the tries", () => {
  const one = () => play({ ...LEADS_ONLY, leads: [lead("12-14 07:30", { name: "Dana Sample" })] });
  const row = (g: ReturnType<typeof play>, name = "Dana") => g.list().find((l) => l.startsWith(name));
  void it("a call from their own phone counts once they told it", async () => {
    const g = one();
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | New today | Call, Try 1");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer this morning | Call, Try 2");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "voicemail" }] })).code);
    g.at("12-15 08:50");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer yesterday | Call, Try 3");
  });
  void it("a call Kilo has too counts once", async () => {
    const g = one();
    const [dana] = g.leads;
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    Object.assign(dana!, lead("12-14 07:30", { kiloId: dana!.kiloId, name: "Dana Sample", touches: [call("12-14 09:10")] }));
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer this morning | Call, Try 2");
  });
  void it("whoever came in and didn't pick up is called again that afternoon; a no-show only the next day", async () => {
    const was = (name: string, result: "came" | "missed") => lead("12-01 10:00", { name, touches: [call("12-01 10:30", true)], visits: [visit("12-14 18:00", result)] });
    const g = play({ ...LEADS_ONLY, live: "12-15 08:50", leads: [was("Kim Came", "came"), was("Ned Show", "missed"), lead("12-15 07:30", { name: "Zoe New" })] });
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: ["Kim", "Ned"].map((who) => ({ who, outcome: "no_answer" })) })).code);
    g.at("12-15 12:50");
    assert.deepEqual((await g.look({ they_wrote: "ok" })).texts, ["2 of 3 done. The afternoon caller gets Zoe and tries Kim again."]);
    g.at("12-15 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list().slice(3), ["YESTERDAY'S VISITS", "Kim | Came yesterday, no answer this morning | Call"]);
    g.at("12-16 08:50");
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list().slice(3), ["EARLIER VISITS, NOT REACHED", "Kim | Came Monday, no answer yesterday | Call", "Ned | No-show Monday, no answer yesterday | Call"]);
  });
  void it("a visit called off before its day: a call they told about counts from when it was called off", async () => {
    const off = lead("12-01 10:00", { name: "Cal Off", touches: [call("12-01 10:30", true)], visits: [visit("12-18 18:00", "cancelled", { settledAt: at("12-13 12:00") })] });
    const g = play({ ...LEADS_ONLY, leads: [off] });
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g, "Cal"), "Cal | Cancelled for Friday, Small Group Trial | Call");
    await g.yes((await g.tell({ results: [{ who: "Cal", outcome: "no_answer" }] })).code);
    g.at("12-15 08:50");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g, "Cal"), "Cal | Cancelled for Friday, no answer yesterday | Call");
  });
  void it("somebody we promised a call stays on the list until a shift gets to them, and for three days when they don't pick up", async () => {
    const g = one();
    const begin = async (when: string) => {
      g.at(when);
      await g.look({ they_wrote: "start my shift" });
      return row(g);
    };
    Object.assign(g.leads[0]!, lead("12-11 07:30", { kiloId: g.leads[0]!.kiloId, name: "Dana Sample", touches: [call("12-11 09:10"), call("12-11 14:10")] }));
    assert.equal(await begin("12-14 08:50"), "Dana | No answer Friday | Call, Try 3");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "talked", said: "at work", back: "2026-12-15" }] })).code);
    // They answered: Kilo has it, and no other list has them now
    Object.assign(g.leads[0]!, lead("12-14 07:30", { kiloId: g.leads[0]!.kiloId, name: "Dana Sample", touches: [call("12-11 09:10"), call("12-11 14:10"), call("12-14 09:10", true)] }));
    assert.equal(await begin("12-15 08:50"), "Dana | Talked yesterday, call back today | Call back");
    assert.equal(await begin("12-15 13:05"), "Dana | Talked yesterday, call back today | Call back"); // the morning didn't get to it
    assert.equal(await begin("12-16 08:50"), "Dana | Talked Monday, we said yesterday | Call back"); // nor did the afternoon
    const missed = async () => g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    assert.equal(g.item("Dana").about.tries, 0); // the call they answered isn't one
    await missed();
    assert.equal(await begin("12-16 13:05"), undefined);
    assert.equal(await begin("12-17 08:50"), "Dana | No answer yesterday, call back today | Call back");
    await missed();
    assert.equal(await begin("12-18 08:50"), "Dana | No answer yesterday, call back today | Call back");
    await missed();
    assert.equal(await begin("12-21 08:50"), undefined);
  });
});

void describe("when it is sent", () => {
  const LEADS = "Morning! 3 leads today:\nDana: call, Try 1\nSam: call, came Saturday\nRobin: text, waiting since yesterday";
  void it("only when they ask for it: everything else is words", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM, MORGAN] });
    const first = await g.look({ they_wrote: "start my shift" });
    assert.deepEqual([first.texts, first.pictures], [[LEADS], 0]);
    for (const args of [{ they_wrote: "what's next?" }, { they_wrote: "what did robin ask?", about: "Robin" }]) {
      const { text, pictures } = await g.look(args);
      assert.equal(pictures, 0);
      assert.doesNotMatch(text, /PICTURE/);
    }
    const asked = await g.door.ask("shift", { they_wrote: "show me my list", picture: true });
    assert.match(asked.text, /^SEND THE PICTURE that comes with this/);
    assert.doesNotMatch(asked.text, /SEND THIS/);
    assert.equal(asked.pictures.length, 1);
    const { format, width } = await sizeOf(Buffer.from(asked.pictures[0]!.data!, "base64"));
    assert.deepEqual([format, width], ["jpeg", 1080]);
    g.at("12-14 11:30"); // Morgan came in
    assert.equal((await g.look({ they_wrote: "hi" })).pictures, 0);
  });
  void it("also when Grok passes on what they wrote but doesn't say it is about the picture", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM] });
    await g.look({ they_wrote: "start my shift" });
    for (const said of ["show me my list", "Show me my list!", "list", "My list please", "can you send me the picture?", "send the pic again", "what’s on my list?", "can I see today's call list", "picture?"]) assert.equal((await g.look({ they_wrote: said })).pictures, 1, said);
    for (const said of ["what's next?", "called both", "give me more", "should I send Robin the price list?", "Dana sent me a photo", "who else is on there"]) assert.equal((await g.look({ they_wrote: said })).pictures, 0, said);
    assert.equal((await g.look({ they_wrote: "is Robin on my list? show me", about: "Robin" })).pictures, 0);
  });
  void it("as often as they ask, as the list stands then", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM] });
    await g.look({ they_wrote: "start my shift" });
    assert.equal((await g.look({ they_wrote: "show me my list", picture: true })).pictures, 1);
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    assert.equal((await g.look({ they_wrote: "show me my list", picture: true })).pictures, 1);
    assert.ok(!g.list().some((l) => l.startsWith("Dana")));
  });
  void it("asked for before they had the list, it takes the place of the words", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM] });
    const asked = await g.look({ they_wrote: "show me my list", picture: true });
    assert.deepEqual([asked.texts, asked.pictures], [[], 1]);
    assert.deepEqual(await g.routine(), []); // they have it: the routine doesn't send it again
  });
  void it("Grok's routine gets the list in words at a quarter to nine: what it sends by itself can't carry a picture", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM, MORGAN], live: "12-14 08:44" });
    assert.deepEqual(await g.routine(), []);
    g.at("12-14 08:46");
    const [start] = await g.routine();
    assert.deepEqual(Object.keys(start!).sort(), ["at", "id", "text", "to"]); // nothing that sends it looking for a picture
    assert.equal(start!.text, LEADS);
    assert.deepEqual((await g.look({ they_wrote: "morning" })).texts, []); // not a second time
    g.at("12-14 11:30");
    assert.match((await g.routine()).at(-1)!.text, /^New lead just now: Morgan/);
  });
  void it("in a practice too, and it says that it is one", async () => {
    const g = play();
    const started = await g.start();
    assert.deepEqual([started.pictures, started.texts.length], [0, 1]);
    assert.equal((await g.look({ they_wrote: "show me my list", picture: true })).pictures, 1);
    assert.equal(pictureOf(g.store.shifts[0]!)!.when, "Practice, Dec 14");
  });
  void it("nothing to do, or it can't be drawn: words", async (t) => {
    const none = play({ ...LEADS_ONLY, leads: [MORGAN] });
    assert.match((await none.look({ they_wrote: "morning" })).text, /Nothing on the list right now/);
    assert.match((await none.look({ picture: true })).text, /no picture/);
    t.mock.method(sharp.prototype as { toBuffer: () => Promise<Buffer> }, "toBuffer", () => Promise.reject(new Error("no picture today")));
    t.mock.method(console, "warn", () => undefined);
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN, SAM] });
    const { texts, pictures } = await g.look({ they_wrote: "show me my list", picture: true });
    assert.deepEqual([texts, pictures], [[LEADS], 0]);
  });
});

void describe("the drawing", () => {
  const list = (names: string[]): ListPicture => ({ title: "Wednesday afternoon", toDo: "1 task", when: "Dec 16", more: "", groups: [{ title: "Your tasks", rows: names.map((name) => ({ name, fact: "Due Monday" })) }] });
  void it("is the same for the same list", async () => assert.deepEqual(await drawList(list(["Order the mats"])), await drawList(list(["Order the mats"]))));
  void it("grows with the list, and a long title gets a second line", async () => {
    const heights = await Promise.all([["Mats"], ["Mats", "Towels"], ["Call the landlord about the roof lease before the new rent begins"]].map(async (n) => (await sizeOf(await drawList(list(n)))).height));
    assert.ok(heights[1]! > heights[0]! && heights[2]! > heights[0]!);
  });
  void it("does without letters the font doesn't have", async () => {
    assert.deepEqual(await drawList(list(["Order the mats 💪"])), await drawList(list(["Order the mats"])));
    assert.deepEqual(await drawList(list(["买垫子"])), await drawList(list(["See Kilo"])));
  });
});
