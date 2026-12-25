/**
 * What counts as a note, what it promises and why a card was closed (no network). Everybody here is invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/notes.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { NoteMark, Written } from "./notes";
import { closingOf, isNote, markOf, marksOf, notesFrom, promises, reasonIn, REASONS, savedThrough } from "./notes";

const at = (when: string) => new Date(`2026-${when.replace(" ", "T")}:00-08:00`).toISOString();
const who = (id?: string | null) => (id === "u-sam" ? "Sam" : id === "u-dana" ? "Dana" : null);
const written = (when: string, body: string, userId: string | null = "u-sam"): Written => ({ body, userId, dateAdded: at(when) });
const mark = (when: string, more: Partial<NoteMark> = {}): NoteMark => ({ at: at(when), by: "Sam", ...more });

const isOne = (text: string, when = "11-20 09:00", userId: string | null = "u-sam") => isNote(written(when, text, userId));
test("a note is something a person wrote; what was copied or put in by the hundred isn't", () => {
  for (const text of ["CALLED. LIKES CLASSES, WORKS UNTIL 5", "Nervous about her knee", "Spoke w/ her: price is fine", "ok"]) assert.equal(isOne(text), true, text);
  const copied = ["", "...", "👍", "5", "Status review 11/24: no reply", "Transferred from Costa Mesa", "Sent over from the other gym", "Name X. Costa Mesa contact ID: abc", "CM convo: hi there", "Added manually by request"];
  for (const text of copied) for (const when of ["11-20 09:00", "12-28 09:00"]) assert.equal(isOne(text, when), false, text);
  assert.equal(isOne("Nervous about her knee", "12-28 09:00", null), false, "nobody wrote it: something automatic did");
  assert.equal(isOne("Nervous about her knee", "12-28 09:00", "u-left"), true, "the login is gone since, the note is still somebody's");
  assert.deepEqual(markOf(written("12-28 09:00", "Nervous about her knee", "u-left"), who), { at: at("12-28 09:00"), by: null });
});

test("how the notes of our set-up began is only a sign of that until the process started", () => {
  for (const text of ["Imported from the sheet", "Stage corrected to Day 3", "Moved per Sam's request", "Rescheduled to Friday per her request", "Instagram lead, works nights, wants 6 AM", "Sold her on 3x a week, will sign Friday", "Correction: she works until 6, not 5", "Waiver completed, coming Friday with her sister"]) {
    assert.equal(isOne(text, "11-20 09:00"), false, text);
    assert.equal(isOne(text, "12-28 09:00"), true, text);
  }
});

test("a note saved through an assistant is from the one who said it, whoever's login it went in with", () => {
  const saved = `Dana: She liked the class and wants to start in January. ${savedThrough("grok")}`;
  assert.equal(savedThrough("grok"), "(saved through Grok)");
  assert.deepEqual(markOf(written("12-28 09:00", saved), who), { at: at("12-28 09:00"), by: "Dana" });
  assert.deepEqual(markOf(written("12-28 09:00", saved, null), who), { at: at("12-28 09:00"), by: "Dana" }, "also without a login");
  assert.deepEqual(markOf(written("12-28 09:00", "Dana: she liked it"), who), { at: at("12-28 09:00"), by: "Sam" }, "typed by hand: from whoever typed it");
});

test("what is kept of a note is never its words", () => {
  assert.deepEqual(markOf(written("12-28 09:00", "Price. Call her back in March, 714-555-0101"), who), { at: at("12-28 09:00"), by: "Sam", promises: true, reason: "price" });
  assert.equal(markOf(written("12-28 09:00", "<p> </p>"), who), null);
});

test("something still to do is told from something done", () => {
  for (const text of ["Follow up next week", "will f/up Monday", "FOLLOW UP WITH HER ON FRIDAY", "Call back after 5", "call her tomorrow", "Needs a call back", "Wants to start next month", "Check back in January", "reach out again after the holidays", "Try again later", "After New Years", "Followup November 4th", "F UP TUESDAY", "Follow up with her once the new room is open", "Follow-up: Sam to call after the trial", "I'll follow up with her", "He wants me to call him tomorrow"]) assert.equal(promises(text), true, text);
  for (const text of ["Followed up, no answer", "Called back and spoke", "Left a voicemail", "Likes the 6 AM class", "Follow up text sent", "Robin Vale: Trial Follow-Up. Spoke with her", "Called to follow up after her trial", "After multiple follow-up attempts no response", "Wants to try the 7 AM class", "She needs to check her schedule", "Price is fine", "Came to class with her sister"]) assert.equal(promises(text), false, text);
});

test("tried, could, and please don't: nothing is left to do", () => {
  for (const text of ["Tried to call her, no answer", "Not interested, don't call again", "Said please don't call back", "Asked us to stop texting her", "I was able to call him, likes classes", "Follow-up: spoke with her, price is fine", "Follow up call at 5, no answer", "No need to follow up on this one", "Unable to reach out"]) assert.equal(promises(text), false, text);
  for (const text of ["Tried to call her, will try again tomorrow", "Not able to talk, call back Friday", "Don't text, call her after 5", "Follow-up: call after the trial", "No answer, follow up call on Monday", "Make sure to call him. He usually answers"]) assert.equal(promises(text), true, text);
});

test("the eight reasons, by the name in Kilo or by how a note begins; a remark isn't one", () => {
  for (const [key, label] of Object.entries(REASONS)) for (const said of [label, label.toUpperCase(), `Closed: ${label}`, `Sam: ${label}. And something more`, label.replace("'", "’")]) assert.equal(reasonIn(said), key, said);
  assert.equal(reasonIn("Price: too much for twice a week"), "price");
  assert.equal(reasonIn("Waiting on a bigger gym"), "bigger_gym");
  assert.equal(reasonIn("NOT LEAD, came for the trainer job"), "not_a_lead");
  assert.equal(reasonIn("Not a lead yet, asked for her son"), null);
  for (const said of ["Price is fine", "Prices sent", "Asked about the price", "Hours sent to her", "No reason to worry", "Likes the bigger gym", "", null, undefined]) assert.equal(reasonIn(said), null, String(said));
});

test("why a card was closed: what was picked in Kilo, else what a note from then on begins with", () => {
  const card = { status: "abandoned", closedAt: at("12-28 19:00") };
  assert.deepEqual(closingOf({ ...card, reason: "price" }, []), { at: at("12-28 19:00"), reason: "Price" });
  assert.deepEqual(closingOf({ ...card, reason: "Moved away" }, []), { at: at("12-28 19:00"), reason: "Moved away" }, "one of Kilo's we don't know stays as it is");
  assert.deepEqual(closingOf(card, []), { at: at("12-28 19:00"), reason: null });
  assert.equal(closingOf(card, [mark("12-28 13:00", { reason: "hours" })])?.reason, "Our hours don't fit");
  assert.equal(closingOf(card, [mark("12-29 13:00", { reason: "hours" }), mark("12-30 13:00", { reason: "price" })])?.reason, "Price", "the last word on it");
  assert.equal(closingOf(card, [mark("12-10 13:00", { reason: "not_now" })])?.reason, null, "said long before it was closed");
  for (const status of ["open", "won", null]) assert.equal(closingOf({ ...card, status, reason: "Price" }, []), null, String(status));
  assert.equal(closingOf(null, []), null);
});

test("the same note on the tab and as a comment is one", () => {
  assert.deepEqual(marksOf([mark("12-28 13:04")], [mark("12-28 13:00", { promises: true })]), [mark("12-28 13:00", { promises: true })]);
  assert.equal(marksOf([mark("12-28 13:04"), mark("12-28 13:06")], [mark("12-28 13:00")]).length, 2, "two on the tab are two");
  assert.equal(marksOf([mark("12-28 13:00")], [mark("12-28 15:00")]).length, 2);
  assert.deepEqual(marksOf([mark("12-28 13:00")], [mark("12-02 13:00")]).map((n) => n.at), [at("12-02 13:00"), at("12-28 13:00")], "oldest first");
});

test("with their words: copies are one, the longer is kept, and two short notes stay two", () => {
  const read = (tab: Written[], comments: Written[]) => notesFrom(tab, comments, who).map((n) => `${n.by}: ${n.text}${n.copied ? " (copied)" : ""}`);
  assert.deepEqual(read([written("12-28 13:00", "SPOKE W HER, LIKES CLASSES, CALL FRIDAY")], [written("12-28 16:00", "Spoke w her, likes classes, call Friday. Knee is bad", "u-dana")]), ["Dana: Spoke w her, likes classes, call Friday. Knee is bad"]);
  assert.deepEqual(read([written("12-28 13:00", "No answer")], [written("12-28 13:10", "She called back, no answer from us, wants Friday")]), ["Sam: No answer", "Sam: She called back, no answer from us, wants Friday"]);
  assert.deepEqual(read([written("12-28 13:00", "Transferred from the other gym", null), written("12-28 13:00", " ")], []), ["null: Transferred from the other gym (copied)"]);
});
