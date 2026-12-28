/** The picture of the list: who is on it, in which order, and that it only goes out when somebody asks for it */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";

import type { KiloMessage } from "../kilo-leads-core";
import type { ListPicture, PictureLine } from "./picture";
import { at, call, lead, them, visit } from "../sales-process/test-leads";
import { drawList } from "./draw";
import { board, checks, DANA, MORGAN, play, rang, ROBIN, said, SAM } from "./test-shift";

const LIVE = { live: "12-14 08:50" };
const NO_MEMBERS = { payments: { members: [] }, "at-risk": { atRiskMembers: [] }, "new-members": { newMembers: [] } };
const LEADS_ONLY = { ...LIVE, members: NO_MEMBERS, tasks: [] };
const DAY_1 = { card: "Day 1 · New Lead · Call Needed" };
const HUMAN = { card: "Needs Human Today" };
const sizeOf = async (jpeg: Buffer) => sharp(jpeg).metadata();

const NOBODY = ["[-] Day 1, nobody", "[-] Day 2, nobody", "[-] Day 3, nobody"];
const human = (n: number, name = (i: number) => `Lead${i} Sample`) => Array.from({ length: n }, (_, i) => lead("12-05 10:00", { name: name(i), ...HUMAN }));

void describe("the checklist", () => {
  void it("Day 1 to 3, the visits, members and what needs a human, with the names on the picture and without them in the text", async () => {
    const g = play(LIVE);
    const { texts } = await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(texts, ["Monday: 7 to do\n\n🔲 Day 1: 1 lead\n➖ Day 2: nobody\n➖ Day 3: nobody\n🔲 Visits since Friday: 1 lead\n🔲 Casey: call, card declined, $148\n🔲 Riley: welcome call\n🔲 Jordan: text, no class in 16 days\n🔲 Alex: text, no class in 12 days\n🔲 Needs human today: 1 lead"]);
    assert.deepEqual(await g.picture(), [
      "Monday 8:50 AM: 3 leads, 4 members",
      "[ ] Day 1, 1 lead: Dana", "[-] Day 2, nobody", "[-] Day 3, nobody", "[ ] Visits since Friday, 1 lead: Sam",
      "MEMBERS", "[ ] Casey, Card declined, $148: Call", "[ ] Riley, Welcome call: Call", "[ ] Jordan, No class in 16 days: Text", "[ ] Alex, No class in 12 days: Text",
      "[ ] Needs human today, 1 lead: Robin",
    ]);
  });
  void it("what is done stays where it is and gets its tick, in the text and on the picture", async () => {
    const leads = [...["Ana A", "Ben B"].map((name) => lead("12-13 10:00", { name, card: "Day 2 · Call Needed" })), ...["Cy C", "Di D"].map((name) => lead("12-11 10:00", { name, card: "Day 3 · Call Needed" })), ...human(1)];
    const g = play({ ...LEADS_ONLY, leads });
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: ["Ana", "Ben", "Cy"].map((who) => ({ who, outcome: "no_answer" })) })).code);
    assert.deepEqual(await g.picture(), ["Monday 8:50 AM: 2 leads", "[-] Day 1, nobody", "[x] Day 2, all done: (Ana), (Ben)", "[ ] Day 3, 1 left: (Cy), Di", "[ ] Needs human today, 1 lead: Lead0"]);
    // The same in words, for who asks how far they are
    assert.match((await g.look({ they_wrote: "how many left?" })).text, /what is left or how far they are, send these lines as one message:\n {2}Monday: 2 to do\n {2}➖ Day 1: nobody\n {2}✅ Day 2: 2 of 2 done\n {2}🔲 Day 3: 1 of 2 done\n {2}🔲 Needs human today: 1 lead\n/);
    await g.yes((await g.tell({ results: ["Di", "Lead0"].map((who) => ({ who, outcome: "texted" })) })).code);
    assert.deepEqual((await g.picture())[0], "Monday 8:50 AM: All done");
  });
  void it("handed over isn't done: no tick", async () => {
    const g = play({ ...LEADS_ONLY, leads: [DANA, ROBIN] });
    await g.look({ they_wrote: "start my shift" });
    await g.tell({ hand_over: ["Dana"] });
    assert.deepEqual(await g.picture(), ["Monday 8:50 AM: 1 lead", "[-] Day 1, handed over", ...NOBODY.slice(1), "[ ] Needs human today, 1 lead: Robin"]);
    await g.tell({ hand_over: ["all"] });
    assert.match((await g.picture())[0]!, /: All handed over$/);
  });
  void it("whoever waits for an answer by hand is counted with those who need a human", async () => {
    const g = play({ ...LEADS_ONLY, leads: [...human(1), lead("12-05 10:00", { name: "Kim Example", card: "Awaiting Manual Response", touches: [them("12-13 20:00")] })] });
    const { texts } = await g.look({ they_wrote: "morning" });
    assert.match(texts[0]!, /^Monday: 1 to do\n\n(➖ .*\n){3}🔲 Needs human today: 2 leads$/);
    assert.deepEqual(await g.picture(), ["Monday 8:50 AM: 2 leads", ...NOBODY, "[ ] Needs human today, 2 leads: Kim, Lead0"]);
  });
  void it("whoever has no name is counted at the end, and goes by a number in the texts", async () => {
    const nameless = ["n1", "n2", "n3"].map((kiloId) => lead("12-05 10:00", { kiloId, name: "No name", ...HUMAN, touches: [them("12-13 18:00", "call")] }));
    const g = play({ ...LEADS_ONLY, leads: [...nameless, ROBIN], phones: { n1: "7145554821", n2: "7145554822", n3: "7145554823" } });
    await g.look({ they_wrote: "start my shift" });
    assert.equal((await g.picture()).at(-1), "[ ] Needs human today, 4 leads: Robin, 3 with no name");
    await g.yes((await g.tell({ results: [{ who: "4822", outcome: "texted" }] })).code);
    assert.equal((await g.picture()).at(-1), "[ ] Needs human today, 3 left: Robin, (1 with no name), 2 with no name");
  });
  void it("next comes from the top of the checklist to the bottom, and of a long column only the first two", async () => {
    const g = play({ ...LIVE, leads: [DANA, ...human(7)], members: { ...NO_MEMBERS, "at-risk": { atRiskMembers: [{ memberId: "q", name: "Quinn Quiet", daysGone: 9, returnRate: 0.5, monthlyRevenue: 1, lastClass: null, phone: null, membershipType: null }] } }, tasks: [] });
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual((await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code)).texts, ["Saved. Now members:\nQuinn: text, no class in 9 days"]);
    assert.deepEqual((await g.yes((await g.tell({ results: [{ who: "Quinn", outcome: "texted" }] })).code)).texts, ["Saved. Now needs human today, 7 of them. First:\nLead0: call, new Dec 5\nLead1: call, new Dec 5"]);
    assert.deepEqual((await g.yes((await g.tell({ results: [{ who: "Lead0", outcome: "texted" }] })).code)).texts, ["Saved. Next:\nLead1: call, new Dec 5\nLead2: call, new Dec 5"]);
  });
  void it("of the visits first whoever came, then who didn't show up, then who called off; and older ones only behind the list", async () => {
    const was = (name: string, when: string, result: "came" | "missed" | "cancelled", ...touches: ReturnType<typeof call>[]) => lead("12-01 10:00", { name, touches: [call("12-01 10:30", true), ...touches], visits: [visit(when, result, { what: "Elev8 Performance Anaheim Open Gym" })] });
    const g = play({ ...LEADS_ONLY, live: "12-15 08:50", leads: [was("Cal Off", "12-14 17:00", "cancelled"), was("Ned Show", "12-14 18:00", "missed"), was("Kim Came", "12-14 16:00", "came"), was("Old One", "12-10 18:00", "came", call("12-11 09:30"))] });
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list(), board({}, ["YESTERDAY'S VISITS", "Kim | Came yesterday, Open Gym | Call", "Ned | No-show yesterday, Open Gym | Call", "Cal | Cancelled yesterday, Open Gym | Call"]));
    assert.equal((await g.picture())[4], "[ ] Yesterday's visits, 3 leads: Kim, Ned, Cal");
  });
  void it("at the bottom of the picture who comes in later that day, and not who was there already", async () => {
    const here = lead("12-01 10:00", { name: "Bo Back", touches: [call("12-01 10:30", true)], visits: [visit("12-03 18:00", "came"), visit("12-14 17:00", "ahead"), visit("12-14 18:00", "ahead", { what: "METCON" })] });
    const early = lead("12-01 10:00", { name: "Eve Early", touches: [call("12-01 10:30", true)], visits: [visit("12-14 09:30", "ahead")] });
    const g = play({ ...LEADS_ONLY, leads: [DANA, here, early] });
    await g.look({ they_wrote: "start my shift" });
    const lines = await g.picture();
    assert.deepEqual([lines[0], lines.at(-1)], ["Monday 8:50 AM: 1 lead", "Coming today: Eve 9:30 AM, Bo 5 PM, Bo 6 PM"]);
    g.at("12-14 10:00");
    assert.equal((await g.picture()).at(-1), "Coming today: Bo 5 PM, Bo 6 PM");
  });
  void it("says so when somebody can't be called, and never what they wrote", async () => {
    const silent = lead("12-14 07:00", { name: "Pat Sample", ...DAY_1, wants: "open_gym", log: { canCall: false } });
    const g = play({ ...LEADS_ONLY, leads: [silent, lead("12-05 10:00", { name: "Kim Example", ...HUMAN, touches: [them("12-13 20:00")] })] });
    await g.look({ they_wrote: "morning" });
    assert.deepEqual(g.list(), board({ day1: ["Pat | New today, no phone number | Message"], human: ["Kim | Texted us yesterday | Text"] }));
  });
});

void describe("a tick follows the board in Kilo", () => {
  const DAY_3 = "Day 3 · Call Needed";
  const REPLIED = "In Communication (Auto)";
  const moved = (when: string, newStageName: string, status = "open", title = "Opportunity updated"): KiloMessage => ({ id: `o${when}`, dateAdded: at(when), messageType: "TYPE_ACTIVITY_OPPORTUNITY", activity: { title, data: { status, pipeline: "S2C", stage: { newStageName } } } });
  const wrote = (when: string): KiloMessage => ({ id: `u${when}`, dateAdded: at(when), direction: "outbound", messageType: "TYPE_SMS", userId: "u1", source: "app", body: "hi" });
  /** One lead in a column, and what Kilo writes down during the shift; then how their line reads at 10 */
  const after = async (card: string, ...messages: KiloMessage[]) => {
    const kim = lead("12-05 10:00", { name: "Kim Example", card, touches: [call("12-10 10:00")] });
    const g = play({ ...LEADS_ONLY, leads: [kim], messages: { [(kim.log as { conversationId: string }).conversationId]: messages } });
    await g.look({ they_wrote: "start my shift" });
    g.at("12-14 10:00");
    await g.look({ they_wrote: "hi" });
    return { line: (await g.picture()).find((l) => l.includes("Kim")), kim: g.item("Kim"), g };
  };
  void it("they wrote and got an answer by hand: done, also in Day 3", async () => {
    const { line, kim } = await after(DAY_3, said("12-14 09:04", "is it still free?"), moved("12-14 09:04", "Awaiting Manual Response"), wrote("12-14 09:08"), moved("12-14 09:09", REPLIED));
    assert.equal(line, "[x] Day 3, all done: (Kim)");
    assert.deepEqual([kim.status, kim.outcome], ["done", "texted"]);
  });
  void it("they wrote and nobody answered: still to do", async () => {
    assert.equal((await after(DAY_3, said("12-14 09:04", "is it still free?"), moved("12-14 09:04", "Awaiting Manual Response"))).line, "[ ] Day 3, 1 lead: Kim");
  });
  void it("a card marked Abandoned, Lost or Won is dealt with, whichever column it stands in", async () => {
    for (const status of ["abandoned", "lost", "won"]) assert.equal((await after("Needs Human Today", moved("12-14 09:30", "Needs Human Today", status, "Opportunity status changed"))).line, "[x] Needs human today, all done: (Kim)", status);
  });
  void it("a card that moves on to its next day by itself isn't", async () => {
    assert.equal((await after(DAY_3, moved("12-14 09:30", "Day 4"))).line, "[ ] Day 3, 1 lead: Kim");
  });
  void it("put back on the board, they are to do again, and nothing about it is saved", async () => {
    const { g, kim } = await after("Needs Human Today", moved("12-14 09:30", "Needs Human Today", "abandoned"), moved("12-14 09:40", "Needs Human Today"), moved("12-14 10:30", REPLIED), moved("12-14 10:40", "Needs Human Today"));
    assert.equal(kim.status, "open");
    g.at("12-14 10:35");
    await g.look({ they_wrote: "ok" });
    assert.deepEqual([g.item("Kim").status, g.item("Kim").outcome], ["done", null]);
    g.at("12-14 10:45");
    await g.look({ they_wrote: "ok" });
    assert.equal(g.item("Kim").status, "open");
    assert.deepEqual(g.real, []);
  });
  void it("a talk is still asked about when the card has moved", async () => {
    const { g, kim } = await after("Needs Human Today", rang("12-14 09:20", 372), moved("12-14 09:21", REPLIED));
    assert.equal(kim.status, "open");
    assert.match((await g.look({ they_wrote: "what's next?" })).text, /what is next, send: How did it go with Kim\?/);
  });
  void it("told about afterwards, it is saved like anybody else's, and the next caller has them again only if the card is back", async () => {
    const { g } = await after("Needs Human Today", moved("12-14 09:30", REPLIED));
    const told = await g.tell({ results: [{ who: "Kim", outcome: "visit", visit: "2026-12-17T18:00" }] });
    assert.deepEqual(told.texts, ["Save: Kim, visit Thu 6 PM?"]);
    await g.yes(told.code);
    assert.deepEqual([g.item("Kim").outcome, g.real], ["visit", ["morning: Kim Example"]]);
    const back = await after("Needs Human Today", moved("12-14 09:30", REPLIED));
    back.g.at("12-15 08:50"); // the made-up record still has the card in its column
    assert.match((await back.g.look({ they_wrote: "morning" })).texts[0]!, /🔲 Needs human today: 1 lead/);
  });
  void it("another board in Kilo doesn't count", async () => {
    const other = moved("12-14 09:30", REPLIED);
    other.activity!.data!.pipeline = "Members";
    assert.equal((await after(DAY_3, other)).line, "[ ] Day 3, 1 lead: Kim");
  });
});

void describe("a call nobody picked up", () => {
  const one = () => play({ ...LEADS_ONLY, leads: [lead("12-14 07:30", { name: "Dana Sample", ...DAY_1 })] });
  const row = (g: ReturnType<typeof play>, name = "Dana") => g.list().find((l) => l.startsWith(name));
  void it("a call from their own phone counts once they told it", async () => {
    const g = one();
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | New today | Call");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer this morning | Call");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "voicemail" }] })).code);
    g.at("12-15 08:50");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer yesterday | Call");
  });
  void it("a call Kilo has too counts once", async () => {
    const g = one();
    const [dana] = g.leads;
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] })).code);
    Object.assign(dana!, lead("12-14 07:30", { kiloId: dana!.kiloId, name: "Dana Sample", ...DAY_1, touches: [call("12-14 09:10")] }));
    g.at("12-14 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.equal(row(g), "Dana | No answer this morning | Call");
  });
  void it("whoever came in and didn't pick up is called again that afternoon; a no-show only the next day", async () => {
    const was = (name: string, result: "came" | "missed") => lead("12-01 10:00", { name, touches: [call("12-01 10:30", true)], visits: [visit("12-14 18:00", result)] });
    const g = play({ ...LEADS_ONLY, live: "12-15 08:50", leads: [was("Kim Came", "came"), was("Ned Show", "missed"), lead("12-15 07:30", { name: "Zoe New", ...DAY_1 })] });
    await g.look({ they_wrote: "start my shift" });
    await g.yes((await g.tell({ results: ["Kim", "Ned"].map((who) => ({ who, outcome: "no_answer" })) })).code);
    g.at("12-15 12:50");
    assert.deepEqual((await g.look({ they_wrote: "ok" })).texts, ["2 of 3 done. The afternoon caller gets Zoe and tries Kim again."]);
    g.at("12-15 13:05");
    await g.look({ they_wrote: "start my shift" });
    assert.deepEqual(g.list(), board({ day1: ["Zoe | New today | Call"] }, ["YESTERDAY'S VISITS", "Kim | Came yesterday, no answer this morning | Call"]));
    g.at("12-16 08:50");
    await g.look({ they_wrote: "start my shift" });
    // Kim was handed over, so there is one more morning for them. Ned is behind the list.
    assert.deepEqual(g.list(), board({ day1: ["Zoe | New yesterday, not called yet | Call"] }, ["EARLIER VISITS, NOT REACHED", "Kim | Came Monday, no answer yesterday | Call"]));
    assert.deepEqual((await g.look({ they_wrote: "more", more: true })).texts, ["1 more:\nNed: call, no-show Monday"]);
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
    Object.assign(g.leads[0]!, lead("12-11 07:30", { kiloId: g.leads[0]!.kiloId, name: "Dana Sample", card: "Day 2 · Call Needed", touches: [call("12-11 09:10"), call("12-11 14:10")] }));
    assert.equal(await begin("12-14 08:50"), "Dana | No answer Friday | Call");
    await g.yes((await g.tell({ results: [{ who: "Dana", outcome: "talked", said: "at work", back: "2026-12-15" }] })).code);
    // They answered: Kilo has it and moves their card off the board
    Object.assign(g.leads[0]!, lead("12-14 07:30", { kiloId: g.leads[0]!.kiloId, name: "Dana Sample", card: "In Communication (Auto)", touches: [call("12-11 09:10"), call("12-11 14:10"), call("12-14 09:10", true)] }));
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
  const LEADS = checks("Monday: 3 to do", { day1: "1 lead", human: "1 lead" }, ["Visits since Friday: 1 lead"]);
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
    const lines = await g.picture();
    assert.equal(lines[0], "Monday Practice, 8:45 AM: 3 leads, 1 task, 4 members");
    assert.deepEqual(lines.slice(5, 8), ["YOUR TASK", "[ ] Order the new mats, Due yesterday", "MEMBERS"]);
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
  const drawing = (...lines: PictureLine[]): ListPicture => ({ day: "Wednesday", when: "1 PM", left: "1 task", parts: [{ title: "Your tasks", lines }], coming: "" });
  const list = (names: string[]) => drawing(...names.map((name): PictureLine => ({ box: "open", name, fact: "Due Monday" })));
  const column = (n: number, name = (i: number) => `Lead${i}`) => drawing({ box: "open", title: "Needs human today", says: `${n} leads`, names: Array.from({ length: n }, (_, i) => ({ name: name(i), done: false })) });
  const heightOf = async (p: ListPicture) => (await sizeOf(await drawList(p))).height;
  void it("is the same for the same list", async () => assert.deepEqual(await drawList(list(["Order the mats"])), await drawList(list(["Order the mats"]))));
  void it("grows with the list, and a long title gets a second line", async () => {
    const [one, two, long] = await Promise.all([["Mats"], ["Mats", "Towels"], ["Call the landlord about the roof lease before the new rent begins"]].map((n) => heightOf(list(n))));
    assert.ok(two! > one! && long! > one!);
  });
  void it("a long head gets a second line, so the time and what is left never run into each other", async () => {
    const p = list(["Mats"]);
    const [short, long] = await Promise.all([p, { ...p, when: "Practice, 12:45 PM", left: "43 leads, 2 tasks, 2 members" }].map(heightOf));
    assert.equal(long! - short!, 48);
  });
  void it("a column takes three lines of names at most, however many there are", async () => {
    const [few, many, crowd] = await Promise.all([3, 40, 400].map((n) => heightOf(column(n))));
    assert.ok(many! > few! && many === crowd);
    assert.notDeepEqual(await drawList(column(40)), await drawList(column(41))); // it says how many more
    await drawList(column(2, () => "A name that goes on and on and never seems to come to an end at all".repeat(3)));
  });
  void it("does without letters the font doesn't have", async () => {
    assert.deepEqual(await drawList(list(["Order the mats 💪"])), await drawList(list(["Order the mats"])));
    assert.deepEqual(await drawList(list(["买垫子"])), await drawList(list(["See Kilo"])));
  });
});
