/** Tests for the deck tools, asked through the real door (no network, no database; Google is the one in fake-google.ts). Everybody is made up. Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Given } from "../../deck/check";
import { decksWith } from "../../deck/decks";
import { fakeGoogle } from "../../deck/fake-google";
import { googleDecks } from "../../deck/google";
import { deckTools } from "./deck";
import { FOUNDERS, testDoor } from "./test-door";

const COVER: Given = { layout: "cover", title: "Monday Meeting" };
const JOBS: Given = { layout: "who_does_what", title: "Who takes each job?", jobs: [{ job: "Window marketing" }, { job: "Flooring", owner: "Dana", due: "Jan 18" }] };
const GOAL: Given = { layout: "question", title: "What is the next goal?" };
const BULLETS: Given = { layout: "full_bullets", title: "The front door", bullets: [{ text: "Entrance" }, { text: "A push door", level: 2 }] };
const PRAYER: Given = { layout: "people", title: "Prayer points", people: [{ name: "Dana", line: "A private word" }, { name: "Sam", line: "____" }] };

function setup(refreshToken = "refresh") {
  const google = fakeGoogle();
  const recorded: { kind: string; subjectType: string; subjectId: string; summary: string; userId?: string | null }[] = [];
  const waited: number[] = [];
  const decks = decksWith(googleDecks({ clientId: "id", clientSecret: "secret", refreshToken }, google.fetcher), (ms) => Promise.resolve(waited.push(ms)));
  const door = testDoor(deckTools({ decks, founders: () => Promise.resolve(FOUNDERS), recordActivity: (a) => Promise.resolve(void recorded.push(...[a].flat())), today: () => "2027-01-01" }));
  const fileId = () => [...google.decks.keys()].at(-1) ?? "";
  return {
    google, door, recorded, waited, fileId,
    build: (slides: Given[] = [COVER, JOBS, GOAL, BULLETS]) => door.ask("deck_create", { slides }),
    /** The code each slide has now, by its number */
    codes: async () => [...(await door.ask("deck")).text.matchAll(/^(\d+)\. .*\[code (\w+)\]$/gm)].map(([, , code]) => code ?? ""),
    update: (args: Record<string, unknown>) => door.ask("deck_update", args),
    /** What is on a slide, piece by piece, as Google has it */
    onSlide: (n: number) => google.decks.get(fileId())?.slides[n - 1],
  };
}
type Setup = ReturnType<typeof setup>;
const cell = (s: Setup, n: number, row: number, column: number) => s.onSlide(n)?.elements.find((e) => e.kind === "table")?.cells[row]?.[column]?.paragraphs[0]?.letters;
const said = (letters?: { letter: string }[]) => letters?.map((l) => l.letter).join("");

test("the three tools say what they do: one looks, one adds, one replaces", async () => {
  const tools = await setup().door.list();
  assert.deepEqual(tools.map((t) => [t.name, t.annotations.readOnlyHint, t.annotations.destructiveHint]), [["deck", true, false], ["deck_create", false, false], ["deck_update", false, true]]);
});

test("'build it' makes the deck for the coming Monday: in the decks' folder, with its link, its blanks and a code for every slide", async () => {
  const s = setup();
  const { text, isError } = await s.build();
  assert.equal(isError, false);
  assert.match(text, /^Built "January 4_Monday Meeting" for Monday, January 4, 2027\.\nhttps:\/\/docs\.google\.com\/presentation\/d\/file\d+\/edit\nStill blank: slide 2 \(2\)\.\n\n1\. COVER: Monday Meeting \[code \w{8}\]\n2\. WHO DOES WHAT: Who takes each job\? \[code/);
  const file = s.google.files.get(s.fileId());
  assert.deepEqual([file?.name, file?.trashed, file?.appProperties.deckMeeting], ["January 4_Monday Meeting", false, "2027-01-04"]);
  assert.equal(s.google.files.get(file?.parents[0] ?? "")?.appProperties.deckTopic, "monday meeting");
  assert.deepEqual(s.recorded.map(({ userId, kind, subjectType, subjectId, summary }) => [userId, kind, subjectType, subjectId, summary]), [["u-tony", "deck_changed", "deck", s.fileId(), 'Meeting slides (through Grok): made "January 4_Monday Meeting"']]);
  // Two decks use the same folder
  await s.door.ask("deck_create", { slides: [COVER], meeting: "2027-01-11" });
  assert.equal([...s.google.files.values()].filter((f) => f.mimeType.endsWith("folder")).length, 1);
});

test("a deck without a cover gets one, and a day left in from last week is caught", async () => {
  const s = setup();
  const { text } = await s.build([JOBS]);
  assert.match(text, /A cover with the day was put in front/);
  assert.match((await s.door.ask("deck")).text, /1\. COVER .*\nTitle: Monday Meeting\nDate: Monday, January 4, 2027\n/);
  const old = await setup().build([{ layout: "cover", title: "Monday Meeting, December 28" }]);
  assert.match(old.text, /Nothing was changed\. The first slide names another day than the deck's own, which is Monday, January 4, 2027\./);
  // A day that is right isn't printed twice
  const right = setup();
  await right.build([{ layout: "cover", title: "Monday Meeting, January 4" }]);
  assert.doesNotMatch((await right.door.ask("deck")).text, /Date:/);
});

test("one deck for a meeting: asked again nothing is made, unless they want another", async () => {
  const s = setup();
  await s.build();
  const first = s.fileId();
  assert.match((await s.build()).text, new RegExp(`Not made again: there is already a deck for Monday, January 4, 2027[^]*${first}`));
  assert.equal(s.google.decks.size, 1);
  assert.match((await s.door.ask("deck_create", { slides: [COVER, GOAL], another: true })).text, /Built "January 4_Monday Meeting v2"/);
  assert.match((await s.door.ask("deck")).text, /v2": 2 slides/); // the newer one is the meeting's deck now
  assert.equal(s.google.decks.get(first)?.slides.length, 4);
});

test("a slide that breaks a rule, a day that has passed, a field nobody knows: nothing is made", async () => {
  const s = setup();
  const wrong = await s.build([COVER, { ...JOBS, jobs: Array.from({ length: 7 }, () => ({ job: "One" })) }]);
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /^Nothing was changed\. Slide 2 \(who_does_what\): it holds 6 jobs at most/);
  assert.match((await s.door.ask("deck_create", { slides: [COVER], meeting: "2026-12-28" })).text, /Nothing was made: Monday, December 28, 2026 has passed/);
  assert.match((await s.door.ask("deck_create", { slides: [COVER], meeting: "2027-02-30" })).text, /isn't a real day/);
  assert.match((await s.door.ask("deck_create", { slides: [{ ...COVER, colour: "red" }] })).text, /Nothing was changed: deck_create can't be asked that way/);
  assert.equal(s.google.files.size, 0);
});

test("a deck that comes out half built is thrown away, and doesn't count", async () => {
  const s = setup();
  s.google.answerWith((url) => (url.includes(":batchUpdate") ? Response.json({ error: { message: "Invalid requests[3]" } }, { status: 400 }) : undefined));
  const { text, isError } = await s.build();
  assert.equal(isError, true);
  assert.match(text, /Google answered 400: Invalid requests\[3\] Nothing was changed\./);
  assert.equal(s.google.files.get(s.fileId())?.trashed, true);
  assert.deepEqual(s.recorded, []);
  s.google.answerWith(null);
  assert.match((await s.door.ask("deck")).text, /^There is no deck yet\./);
  assert.match((await s.build()).text, /^Built "January 4_Monday Meeting" /);
});

test("what Google says no to is said in plain words, without its addresses", async () => {
  const off = setup();
  off.google.answerWith((url) => (url.includes("slides.googleapis.com") ? Response.json({ error: { message: "Google Slides API has not been used in project 123 before or it is disabled. Enable it by visiting https://console.example/123" } }, { status: 403 }) : undefined));
  const { text } = await off.build();
  assert.match(text, /Google Slides is switched off in the Google project the decks use\. Tony has to switch it on there\. Nothing was changed\./);
  assert.doesNotMatch(text, /console/);
  assert.match((await setup("old").build()).text, /Google no longer takes the approval for the decks\. Tony has to give it again\./);
});

test("one word changed: only that cell is touched, and what somebody did by hand stays", async () => {
  const s = setup();
  await s.build();
  s.google.type(s.fileId(), 2, "table", "Flooring, both rooms", [2, 0]);
  s.google.put(s.fileId(), 2, "Ask the landlord first");
  s.google.put(s.fileId(), 2, null);
  const seen = (await s.door.ask("deck")).text;
  assert.match(seen, /Flooring, both rooms \| Dana \| Jan 18\nAdded by hand:\n {2}Ask the landlord first\n {2}\(1 without words: a picture, a shape or the like\)/);
  const [, code] = await s.codes();
  const before = structuredClone(s.onSlide(3));
  const { text } = await s.update({ action: "change", slide: 2, code, content: { ...JOBS, jobs: [{ job: "Window marketing", owner: "Sam" }, { job: "Flooring, both rooms", owner: "Dana", due: "Jan 18" }] } });
  assert.match(text, /^Changed slide 2\.\nhttps:[^\n]+\nStill blank: slide 2 \(1\)\.\n\n2\. WHO DOES WHAT \[code \w{8}\]\nTitle: Who takes each job\?\nWindow marketing \| Sam \| ____\nFlooring, both rooms/);
  assert.deepEqual(s.google.sent.at(-1)?.map((r) => Object.keys(r)[0]), ["deleteText", "insertText", "updateTextStyle", "updateParagraphStyle"]);
  assert.equal(said(cell(s, 2, 1, 1)), "Sam");
  assert.ok(cell(s, 2, 2, 0)?.every((l) => l.style.bold && !l.style.fontSize)); // the words typed by hand, as they were typed
  assert.equal(s.onSlide(2)?.elements.filter((e) => e.id.startsWith("hand_")).length, 2);
  assert.deepEqual(s.onSlide(3), before);
  assert.equal(s.recorded.at(-1)?.summary, 'Meeting slides (through Grok): changed slide 2, "Who takes each job?" in "January 4_Monday Meeting"');
});

test("a cell somebody emptied by hand can be filled again", async () => {
  const s = setup();
  await s.build();
  s.google.type(s.fileId(), 2, "table", "", [2, 1]);
  const [, code] = await s.codes();
  const { text, isError } = await s.update({ action: "change", slide: 2, code, content: { ...JOBS, jobs: [{ job: "Window marketing" }, { job: "Flooring", owner: "Sam", due: "Jan 18" }] } });
  assert.equal(isError, false, text);
  assert.equal(said(cell(s, 2, 2, 1)), "Sam");
});

test("a slide that changed since it was read isn't written over: its words now come back, with the code to go on", async () => {
  const s = setup();
  await s.build();
  const [, code] = await s.codes();
  s.google.type(s.fileId(), 2, "table", "Sam", [1, 1]);
  const late = { action: "change", slide: 2, code, content: { ...JOBS, title: "Who does what?" } };
  const { text, isError } = await s.update(late);
  assert.equal(isError, true);
  assert.match(text, /^Nothing was changed\. Slide 2 isn't as you last read it[^]*Window marketing \| Sam \| ____/);
  assert.equal(s.google.sent.length, 1);
  const now = /\[code (\w+)\]/.exec(text)?.[1];
  assert.match((await s.update({ ...late, code: now, content: { ...JOBS, title: "Who does what?", jobs: [{ job: "Window marketing", owner: "Sam" }, JOBS.jobs?.[1]] } })).text, /^Changed slide 2\./);
  // The same call once more finds another slide than it was for
  assert.equal((await s.update(late)).isError, true);
});

test("somebody typing at the very same moment stops the change as well", async () => {
  const s = setup();
  await s.build();
  const [, code] = await s.codes();
  let typed = false;
  s.google.answerWith((url) => {
    if (url.includes(":batchUpdate") && !typed) {
      typed = true;
      s.google.type(s.fileId(), 3, "title", "Another goal");
    }
    return undefined;
  });
  const { text } = await s.update({ action: "change", slide: 2, code, content: { ...JOBS, title: "Jobs" } });
  assert.match(text, /^Nothing was changed\. Somebody changed the deck at the same moment\./);
});

test("another layout redraws the slide on its place; words that no longer fit go on on a new one", async () => {
  const s = setup();
  await s.build();
  let [, , goal] = await s.codes();
  assert.match((await s.update({ action: "change", slide: 3, code: goal, content: { layout: "scoreboard", title: "The next goal", numbers: [{ name: "Members", now: "44", change: "goal: 50" }] } })).text, /^Changed slide 3\.[^]*3\. SCOREBOARD .*\nTitle: The next goal\nMembers \| 44 \| goal: 50/);
  assert.equal(s.google.decks.get(s.fileId())?.slides.length, 4);

  const [, , , door] = await s.codes();
  const bullets = Array.from({ length: 7 }, (_, i) => [{ text: `Main ${i}` }, { text: "Under it", level: 2 }]).flat();
  const { text } = await s.update({ action: "change", slide: 4, code: door, content: { ...BULLETS, bullets } });
  assert.match(text, /^Changed slide 4\. It goes on on slide 5: the words didn't fit on one\.[^]*5\. FULL BULLETS .*\nTitle: The front door \(continued\)/);

  // Not over something somebody put there
  s.google.put(s.fileId(), 3, null);
  [, , goal] = await s.codes();
  assert.match((await s.update({ action: "change", slide: 3, code: goal, content: GOAL })).text, /somebody put something on it by hand that would be lost/);
});

test("a slide made or taken apart by hand is told as it stands, can be moved or taken out, and isn't redrawn", async () => {
  const s = setup();
  await s.build();
  const page = s.onSlide(2);
  assert.ok(page);
  page.elements = page.elements.filter((e) => e.kind !== "table");
  const seen = (await s.door.ask("deck")).text;
  assert.match(seen, /2\. BY HAND \[code \w{8}\]\nMade or taken apart by hand in Google Slides\. Its words can only be changed there:\n {2}Who takes each job\?/);
  const [, code] = await s.codes();
  assert.match((await s.update({ action: "change", slide: 2, code, content: JOBS })).text, /Nothing was changed\. Slide 2 was made or taken apart by hand/);
  assert.match((await s.update({ action: "move", slide: 2, code, to: 4 })).text, /^Moved "Who takes each job\?" from slide 2 to 4\./);
  assert.equal(s.onSlide(4), s.google.decks.get(s.fileId())?.slides.find((p) => p.id === page.id));
});

test("add, move, remove: the answer says the order now, and what was taken out can be put back", async () => {
  const s = setup();
  await s.build();
  const titles = (text: string) => [...text.matchAll(/^\d+\. [A-Z ]+: (.+) \[code/gm)].map(([, title]) => title);
  const added = await s.update({ action: "add", slide: 2, content: PRAYER });
  assert.match(added.text, /^Added slide 2\./);
  assert.deepEqual(titles(added.text), ["Monday Meeting", "Prayer points", "Who takes each job?", "What is the next goal?", "The front door"]);
  assert.match((await s.update({ action: "add", slide: 2, content: PRAYER })).text, /^Not added again: slide 2 says exactly that\./);
  assert.match((await s.update({ action: "add", slide: 9, content: GOAL })).text, /can be slide 6 at most/);

  for (const [from, to, order] of [[2, 4, [1, 3, 4, 2, 5]], [4, 2, [1, 4, 2, 3, 5]], [5, 5, null]] as const) {
    const before = titles((await s.door.ask("deck", {})).text.replace(/^(\d+\. [A-Z ]+) (\[code \w+\])\nTitle: (.+)$/gm, "$1: $3 $2"));
    const { text } = await s.update({ action: "move", slide: from, code: (await s.codes())[from - 1], to });
    if (order) assert.deepEqual(titles(text), order.map((n) => before[n - 1]));
    else assert.match(text, /^Nothing to change: it is slide 5 already\./);
  }

  const removed = await s.update({ action: "remove", slide: 2, code: (await s.codes())[1] });
  assert.match(removed.text, /^Took out slide 2\. It said:\nTitle: Prayer points\nDana: A private word\nSam: ____\nTo put it back/);
  assert.deepEqual(titles(removed.text), ["Monday Meeting", "Who takes each job?", "What is the next goal?", "The front door"]);
});

test("nothing is done by halves: what is missing or left over is said", async () => {
  const s = setup();
  await s.build();
  assert.match((await s.update({ action: "change", slide: 2, content: JOBS })).text, /change needs code\. Read the deck first with deck/);
  assert.match((await s.update({ action: "remove", slide: 2, code: "x", to: 3 })).text, /remove doesn't use to/);
  assert.match((await s.update({ action: "remove", slide: 9, code: "x" })).text, /there is no slide 9/);
  const [, code] = await s.codes();
  assert.match((await s.update({ action: "change", slide: 2, code, content: JOBS })).text, /^Nothing to change: slide 2 says that already\./);
  assert.equal(s.google.sent.length, 1);
});

test("a deck made a moment ago is looked for again; one that isn't there is said", async () => {
  const s = setup();
  const { text } = await s.update({ action: "add", content: GOAL });
  assert.match(text, /^Nothing was changed\. There is no deck yet\./);
  assert.deepEqual(s.waited, [1500, 3000]);
  assert.match((await s.door.ask("deck", { meeting: "2027-01-11" })).text, /^There is no deck for Monday, January 11, 2027\./);
});

test("a change that went through is never told as one that didn't", async () => {
  const s = setup();
  await s.build();
  const [, code] = await s.codes();
  let changed = false;
  s.google.answerWith((url, method) => {
    if (changed && method === "GET") return Response.json({ error: { message: "busy" } }, { status: 503 });
    if (url.includes(":batchUpdate")) changed = true;
    return undefined;
  });
  const { text, isError } = await s.update({ action: "change", slide: 2, code, content: { ...JOBS, title: "Jobs" } });
  assert.deepEqual([isError, text], [false, "Changed slide 2.\nThe deck couldn't be read back just now. Look at it with deck."]);

  const lost = setup();
  await lost.build();
  const [, lostCode] = await lost.codes();
  lost.google.answerWith((url) => (url.includes(":batchUpdate") ? Response.json({}, { status: 502 }) : undefined));
  assert.match((await lost.update({ action: "change", slide: 2, code: lostCode, content: GOAL })).text, /It may or may not have gone through/);
});

test("a template whose samples came out of Google without their places still makes the deck, from its layouts", async () => {
  const s = setup();
  s.google.answerWith((url) => {
    if (url.includes(":batchUpdate")) return undefined;
    for (const page of s.google.decks.get(s.fileId())?.slides ?? []) if (/^p\d$/.test(page.id)) page.elements = [];
    return undefined;
  });
  const { text, isError } = await s.build();
  assert.equal(isError, false, text);
  assert.deepEqual(s.google.decks.get(s.fileId())?.slides.map((p) => p.id.split(":")[1]), ["cover", "who_does_what", "question", "full_bullets"]);
});
