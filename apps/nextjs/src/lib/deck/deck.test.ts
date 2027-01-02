/**
 * Tests for the slides of the Monday deck: their rules, their size, and that a slide is drawn and read back
 * word for word (no network; Google is the one in fake-google.ts). Everybody on them is made up.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/deck/*.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Given } from "./check";
import type { Slide } from "./slides";
import { checked } from "./check";
import { comingMonday, decksWith, isRealDay } from "./decks";
import { fakeGoogle } from "./fake-google";
import { deckSettings, googleDecks } from "./google";
import { blanksIn, clean, daysNamed, LAYOUTS, skeleton } from "./slides";
import { linesOf } from "./text-width";

const check = (given: Given, was?: Slide) => checked([{ given, name: "Slide 2", was }])[0] ?? [];
const only = (given: Given) => {
  const [slide, ...more] = check(given);
  assert.ok(slide && !more.length);
  return slide;
};
const refused = (given: Given, why: RegExp, was?: Slide) => assert.throws(() => check(given, was), why);
const many = (n: number, text = "A word or two") => Array.from({ length: n }, () => text);

const ONE_EACH: Record<(typeof LAYOUTS)[number], Given> = {
  cover: { layout: "cover", title: "Marketing", person: "Dana", link: "https://docs.google.com/presentation/d/abc/edit?usp=sharing" },
  people: { layout: "people", title: "Prayer points", people: [{ name: "Dana", line: "____" }, { name: "Sam", line: "Rest over the holidays" }] },
  scoreboard: { layout: "scoreboard", title: "How did November close?", numbers: [{ name: "Members", now: "41", change: "up 2" }, { name: "Revenue", now: "$4,897" }], takeaway: "Two left and four joined" },
  table: { layout: "table", title: "Which floor?", columns: ["Option", "Price"], rows: [["Rubber rolls", "$4,200"], ["Tiles", "$5,100"]] },
  question: { layout: "question", title: "Are we ready for the challenge?", follow_ups: ["Who announces it?", "And when?"] },
  proposal: { layout: "proposal", title: "Open gym gets its own price", why: "It went cold over price", risk: "Members may switch down", decided: "____" },
  who_does_what: { layout: "who_does_what", title: "Who takes each job?", jobs: [{ job: "Window marketing" }, { job: "Flooring", owner: "Dana", due: "Jan 18" }] },
  steps: { layout: "steps", title: "Where the build-out stands", steps: ["Drawings", "Permit", "Demolition"], now: 2 },
  short_bullets: { layout: "short_bullets", title: "What went well", bullets: [{ text: "The holiday class was full" }, { text: "Two members came back" }] },
  full_bullets: { layout: "full_bullets", title: "The front door", bullets: [{ text: "Entrance" }, { text: "A push door", level: 2 }, { text: "About a third of the price", level: 3 }, { text: "Desk" }] },
};

test("every layout is drawn, and read back word for word", async () => {
  const google = fakeGoogle();
  const decks = decksWith(googleDecks({ clientId: "id", clientSecret: "secret", refreshToken: "refresh" }, google.fetcher), () => Promise.resolve());
  const made = await decks.make("2027-01-04", LAYOUTS.map((l) => ONE_EACH[l]), false);
  assert.ok("deck" in made && made.deck && made.asSent && !made.coverAdded);
  assert.deepEqual(made.deck.slides.slice(1).map((s) => s.slide), LAYOUTS.slice(1).map((l) => only(ONE_EACH[l])));
  assert.deepEqual(made.deck.slides[0]?.slide, { layout: "cover", title: "Marketing", person: "Dana", link: ONE_EACH.cover.link, date: "Monday, January 4, 2027" });
  // The template's empty samples are gone, and every slide kept the page number that was on its sample
  const slides = [...google.decks.values()].flatMap((d) => d.slides);
  assert.equal(slides.length, LAYOUTS.length);
  assert.ok(slides.every((s) => s.elements.some((e) => e.kind === "number")));
  assert.ok(made.deck.slides.every((s) => !s.byHand.words.length && !s.byHand.things));
  // Titles have their own font, and nothing else has it
  const styles = google.sent.flat().flatMap((r) => (r.updateTextStyle ? [r.updateTextStyle as { objectId: string; style: { fontFamily: string; bold: boolean } }] : []));
  for (const { objectId, style } of styles) assert.equal(style.fontFamily, objectId.split(":")[1] === "title" ? "Montserrat" : "Helvetica Neue", objectId);
  assert.ok(styles.filter((t) => t.objectId.split(":")[1] === "title").every((t) => t.style.bold));
});

test("words stay as they are given: only line breaks, stars and a typed dash go, and a gap is a blank", () => {
  assert.equal(clean("  **Black Friday:** 3\njoined __ "), "Black Friday: 3 joined ____");
  assert.deepEqual(only({ layout: "short_bullets", title: "A", bullets: [{ text: "- One" }, { text: "2. Two" }, { text: "24/7 open" }] }), { layout: "short_bullets", title: "A", bullets: [{ text: "One", level: 1 }, { text: "Two", level: 1 }, { text: "24/7 open", level: 1 }] });
  const jobs = only(ONE_EACH.who_does_what);
  assert.deepEqual(skeleton(jobs), ["Title: Who takes each job?", "Window marketing | ____ | ____", "Flooring | Dana | Jan 18"]);
  assert.equal(blanksIn(jobs), 2);
  assert.deepEqual(skeleton(only({ layout: "proposal", title: "Open later" })), ["Title: Open later", "Why: ____", "If it goes wrong: ____", "Decided: ____"]);
});

test("a slide that breaks a rule is turned down with the reason", () => {
  refused({ layout: "people", title: "P", people: [{ name: "Dana", line: many(16, "word").join(" ") }] }, /Slide 2 \(people\): the line for Dana has 16 words, and 15 is the most/);
  refused({ layout: "who_does_what", title: "W", jobs: many(7).map((job) => ({ job })) }, /6 jobs at most, and this has 7/);
  refused({ layout: "table", title: "T", columns: ["A", "B"], rows: [["1", "2"], ["3"]] }, /every row needs 2 cells/);
  refused({ layout: "scoreboard", title: "S", numbers: many(5).map((name) => ({ name, now: "1" })) }, /4 numbers at most/);
  refused({ layout: "steps", title: "S", steps: ["One", "Two"], now: 3 }, /1 to 2/);
  refused({ layout: "short_bullets", title: "S", bullets: [{ text: "A" }, { text: "B", level: 2 }] }, /use full_bullets/);
  refused({ layout: "full_bullets", title: "F", bullets: [{ text: "A" }, { text: "B", level: 3 }] }, /nothing above it/);
  refused({ layout: "question", title: "Q", takeaway: "No" }, /this layout has no takeaway/);
  refused({ layout: "people", title: "P" }, /it needs people/);
  refused({ layout: "steps", title: " ", steps: ["One"] }, /needs a title/);
  refused({ layout: "cover", title: "C", link: "http://example.com" }, /https/);
  refused({ layout: "short_bullets", title: "S", bullets: many(4, many(60, "word").join(" ")).map((text) => ({ text })) }, /don't fit/);
  // Everything that is wrong, at once
  assert.throws(() => checked([{ name: "Slide 1", given: { layout: "people", title: "P" } }, { name: "Slide 2", given: ONE_EACH.steps }, { name: "Slide 3", given: { layout: "steps", title: "", steps: ["One"] } }]), /Slide 1 [^]*\n[^]*Slide 3/);
});

test("no password, login, email address or key gets on a slide, and the reason doesn't repeat it", () => {
  const says = (text: string): Given => ({ layout: "short_bullets", title: "Notes", bullets: [{ text }] });
  for (const text of ["Write to dana@example.com", "Password: gym123", "login = dana", "The password is gym123", "PIN: 4411", `Key ${"a1".repeat(16)}`]) {
    assert.throws(() => check(says(text)), (err: Error) => err.message.includes("can't go on a slide") && !/gym123|4411|example\.com|a1a1/.test(err.message), text);
  }
  for (const text of ["Change the shared password", "Password: ____", "Who has the login?", "Pin: the sign to the wall", "The password is not the problem", "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"]) assert.ok(check(says(text)), text);
});

test("what somebody typed on the slide by hand is never what is wrong with a change to it", () => {
  const long = many(20, "word").join(" ");
  const was: Slide = { layout: "people", title: "P", rows: [["Dana", long], ["Sam", "____"]] };
  const people = [{ name: "Dana", line: long }, { name: "Sam", line: "Rest" }];
  assert.ok(check({ layout: "people", title: "P", people }, was));
  refused({ layout: "people", title: "P", people }, /20 words/);
});

test("full bullets go on by themselves on a second slide, with every word and a main bullet's own kept together", () => {
  const bullets = [1, 2, 3, 4, 5, 6].flatMap((n) => [{ text: `Main ${n}`, level: 1 }, { text: `Under ${n}`, level: 2 }, { text: `Also under ${n}`, level: 2 }]);
  const slides = check({ layout: "full_bullets", title: "The front door", bullets });
  assert.deepEqual(slides.map((s) => s.title), ["The front door", "The front door (continued)"]);
  assert.deepEqual(slides.flatMap((s) => (s.layout === "full_bullets" ? s.bullets : [])), bullets);
  assert.ok(slides.every((s) => s.layout === "full_bullets" && s.bullets[0]?.level === 1));
  // One main bullet with too much under it is split where it has to be
  const one = [{ text: "Main", level: 1 }, ...many(20, "Something that is under it").map((text) => ({ text, level: 2 }))];
  const split = check({ layout: "full_bullets", title: "Long", bullets: one });
  assert.ok(split.length > 1);
  assert.deepEqual(split.flatMap((s) => (s.layout === "full_bullets" ? s.bullets : [])), one);
});

test("how many lines some text takes", () => {
  assert.equal(linesOf("Members", 24, 800), 1);
  assert.equal(linesOf(many(39, "word").join(" "), 24, 800), 3); // 13 to a line
  assert.equal(linesOf(many(40, "word").join(" "), 24, 800), 4);
  assert.equal(linesOf("W".repeat(60), 24, 800), 2); // one long word is broken
  assert.equal(linesOf("Front door and reception (continued)", 40, 828, "bold"), 1);
  assert.equal(linesOf("Who will take each of the build-out jobs?", 40, 828, "bold"), 1);
  assert.equal(linesOf("Who will take each of the build-out jobs?", 40, 828, "title"), 2); // the titles' letters are wider
  assert.equal(linesOf("健身房".repeat(20), 24, 800), 2);
});

test("days: the coming Monday, real days, and a day named on a slide", () => {
  assert.deepEqual(["2027-01-01", "2027-01-03", "2027-01-04", "2027-01-05", "2026-12-29"].map(comingMonday), ["2027-01-04", "2027-01-04", "2027-01-04", "2027-01-11", "2027-01-04"]);
  assert.deepEqual(["2027-02-28", "2027-02-29", "2027-13-01"].map(isRealDay), [true, false, false]);
  assert.deepEqual(daysNamed("Monday, January 4 and Jan. 11th, Sept 7, 12/28"), ["01-04", "01-11", "09-07", "12-28"]);
  assert.deepEqual(daysNamed("Market 3, we may not, 4 March on, decided 5"), []);
});

test("without all three of Google's values there is no deck builder", () => {
  const all = { GOOGLE_DECKS_CLIENT_ID: "a", GOOGLE_DECKS_CLIENT_SECRET: "b", GOOGLE_DECKS_REFRESH_TOKEN: " c " };
  assert.deepEqual(deckSettings(all), { clientId: "a", clientSecret: "b", refreshToken: "c" });
  for (const name of Object.keys(all)) assert.equal(deckSettings({ ...all, [name]: " " }), null);
});
