/** The picture that goes with the first text of a shift: the same people, words and count as in the texts, and once */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";

import type { ListPicture } from "./picture";
import { lead, them, visit } from "../sales-process/test-leads";
import { drawList } from "./draw";
import { pictureOf } from "./picture";
import { DANA, MORGAN, play, ROBIN, SAM } from "./test-shift";

const FIRST = /^SEND THE PICTURE that comes with this first/;
const LIVE = { live: "12-14 08:50" };
const rows = (p: ListPicture | null) => p!.groups.map((g) => [g.title, ...g.rows.map((r) => [r.name, r.word, r.fact, r.cantWait ? "now" : "can wait"].join(" | "))]);
const sizeOf = async (jpeg: Buffer) => sharp(jpeg).metadata();

void describe("what is on the picture", () => {
  void it("everybody the first text counts, by the same names and words, with one fact each", async () => {
    const g = play(LIVE);
    const { texts } = await g.look({ they_wrote: "start my shift" });
    const picture = pictureOf(g.store.shifts[0]!);
    assert.match(texts[0]!, new RegExp(`^Morning! ${picture!.count} things today`));
    for (const line of texts[0]!.split("\n").slice(1)) assert.ok(picture!.groups[0]!.rows.some((r) => `${r.name}: ${r.word}` === line), line);
    assert.equal(picture!.title, "Monday morning");
    assert.equal(picture!.when, "Dec 14, 9 AM to 1 PM");
    assert.equal(picture!.until, "tomorrow");
    assert.deepEqual(rows(picture), [
      ["Leads", "Dana | new, day 1 | Came in today, wants classes | now", "Robin | waiting, day 1 | Texted us yesterday, asked about the price | now", "Sam | visited, day 1 | Saturday, Small Group Trial Class | now"],
      ["Members", "Casey | card declined, day 5 | $148, failed Dec 10 | now", "Jordan | quiet, day 16 | Unlimited | can wait", "Alex | quiet, day 12 | Unlimited | can wait", "Riley | welcome call, day 1 | Joined Dec 21, Unlimited | now"],
    ]);
  });
  void it("on a Friday the others can wait until Monday", async () => {
    const g = play({ ...LIVE, live: "12-18 08:50", tasks: [] });
    await g.look({ they_wrote: "morning" });
    assert.equal(pictureOf(g.store.shifts[0]!)!.until, "Monday");
  });
  void it("says so when somebody can't be called, and never what they wrote", async () => {
    const silent = lead("12-14 07:00", { name: "Pat Sample", wants: "open_gym", log: { canCall: false } });
    const g = play({ ...LIVE, leads: [silent, lead("12-05 10:00", { name: "Kim Example", touches: [them("12-13 20:00")] }), lead("12-10 10:00", { name: "Lee Example", visits: [visit("12-12 10:00", "missed", { bookedAt: "2026-12-10T19:00:00Z" })] })], members: { payments: { members: [] }, "at-risk": { atRiskMembers: [] }, "new-members": { newMembers: [] } }, tasks: [] });
    await g.look({ they_wrote: "morning" });
    const [leads] = rows(pictureOf(g.store.shifts[0]!));
    assert.ok(leads!.includes("Pat | new, day 1 | No phone number, came in today, wants open gym | now"), leads!.join("\n"));
    assert.ok(leads!.includes("Kim | waiting, day 1 | Texted us yesterday | now"));
  });
});

void describe("when it is sent", () => {
  void it("with the first text, once", async () => {
    const g = play(LIVE);
    const first = await g.door.ask("shift", { they_wrote: "start my shift" });
    assert.match(first.text, FIRST);
    assert.equal(first.pictures.length, 1);
    const { format, width } = await sizeOf(Buffer.from(first.pictures[0]!.data!, "base64"));
    assert.deepEqual([format, width], ["jpeg", 1080]);
    for (const args of [{ they_wrote: "what's next?" }, { they_wrote: "what did robin ask?", about: "Robin" }]) {
      const later = await g.door.ask("shift", args);
      assert.equal(later.pictures.length, 0);
      assert.doesNotMatch(later.text, /PICTURE/);
    }
    g.at("12-14 11:30"); // Morgan came in: words only
    assert.equal((await g.door.ask("shift", { they_wrote: "hi" })).pictures.length, 0);
  });
  void it("with the list that comes after their first yes", async () => {
    const g = play(LIVE);
    const told = await g.tell({ results: [{ who: "Dana", outcome: "visit", visit: "2026-12-17T18:00" }] });
    assert.doesNotMatch(told.text, /PICTURE/);
    const yes = await g.door.ask("shift_save", { code: told.code });
    assert.equal(yes.pictures.length, 1);
    assert.equal(pictureOf(g.store.shifts[0]!)!.count, Number(/Saved\. (\d+) things/.exec(yes.text)![1]));
  });
  void it("in a practice too, and it says that it is one", async () => {
    const g = play();
    const started = await g.door.ask("shift_practice", { action: "start", day: "2026-12-14" });
    assert.equal(started.pictures.length, 1);
    assert.equal(pictureOf(g.store.shifts[0]!)!.when, "Practice, Dec 14, 9 AM to 1 PM");
    assert.equal((await g.door.ask("shift_practice", { action: "clock", time: "11:30" })).pictures.length, 0);
  });
  void it("a routine is told to get it, and gets only that", async () => {
    const g = play(LIVE);
    const [start] = (await g.routine()) as { picture?: true }[];
    assert.equal(start!.picture, true);
    g.at("12-14 11:30");
    const got = await g.door.ask("shift", { picture: true });
    assert.equal(got.pictures.length, 1);
    assert.doesNotMatch(got.text, /New lead/);
    const [, second] = (await g.routine()) as { text: string; picture?: true }[];
    assert.match(second!.text, /^New lead just now: Morgan/); // still there for its next look
    assert.equal(second!.picture, undefined);
  });
  void it("when they ask for it, as the list stands then", async () => {
    const g = play({ ...LIVE, leads: [DANA, ROBIN, SAM] });
    await g.look({ they_wrote: "start my shift" });
    const told = await g.tell({ results: [{ who: "Dana", outcome: "no_answer" }] });
    await g.yes(told.code);
    assert.equal((await g.door.ask("shift", { they_wrote: "show me my list", picture: true })).pictures.length, 1);
    assert.ok(!rows(pictureOf(g.store.shifts[0]!))[0]!.some((r) => r.startsWith("Dana")));
  });
  void it("nothing to do: words only", async () => {
    const g = play({ ...LIVE, leads: [MORGAN], members: { payments: { members: [] }, "at-risk": { atRiskMembers: [] }, "new-members": { newMembers: [] } }, tasks: [] });
    const { text, pictures } = await g.door.ask("shift", { they_wrote: "morning" });
    assert.match(text, /Nothing on the list right now/);
    assert.equal(pictures.length, 0);
    assert.match((await g.door.ask("shift", { picture: true })).text, /no picture/);
  });
});

void describe("the drawing", () => {
  const list = (names: string[]): ListPicture => ({ title: "Wednesday afternoon", when: "Dec 16, 1 PM to 5 PM", count: names.length, until: "tomorrow", groups: [{ title: "Your tasks", rows: names.map((name) => ({ name, word: "due 12/14", fact: "", cantWait: false })) }] });
  void it("is the same for the same list", async () => assert.deepEqual(await drawList(list(["Order the mats"])), await drawList(list(["Order the mats"]))));
  void it("grows with the list, and a long title gets a second line", async () => {
    const heights = await Promise.all([["Mats"], ["Mats", "Towels"], ["Call the landlord about the roof lease before the new rent begins"]].map(async (n) => (await sizeOf(await drawList(list(n)))).height));
    assert.ok(heights[1]! > heights[0]! && heights[2]! > heights[0]!);
  });
  void it("does without letters the font doesn't have", async () => {
    assert.deepEqual(await drawList(list(["Order the mats 💪"])), await drawList(list(["Order the mats"])));
    assert.deepEqual(await drawList(list(["买垫子"])), await drawList(list(["See the texts"])));
  });
});
