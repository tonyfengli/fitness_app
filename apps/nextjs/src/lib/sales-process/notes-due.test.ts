/** When a note, a reason or a task is missing, and when nobody can know (no network). Everybody here is invented. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { NoteMark } from "../lead-record/notes";
import { closedWithoutReason, laterWithoutTask, neverNoted, noteMissing, notesDue } from "./notes-due";
import { at, call, lead, them, us, visit } from "./test-leads";

type Over = NonNullable<Parameters<typeof lead>[1]>;
const quiet = them("12-01 08:01", "text", { asks: "no" });
const note = (when: string, more: Partial<NoteMark> = {}): NoteMark => ({ at: at(when), by: "Sam", ...more });
const tab = (readAt: string, ...notes: NoteMark[]) => ({ readAt: at(readAt), notes });
const said = (over: Over, now: string) => notesDue(lead("12-01 08:00", over), new Date(at(now))).map((n) => `${n.kind} ${n.due.day.slice(5)} ${n.due.half === "morning" ? "AM" : "PM"} ${n.status}`);

test("after a talk on the phone: by the end of that day", () => {
  const talk = [quiet, call("12-28 13:00", true)];
  assert.deepEqual(said({ touches: talk }, "12-28 20:00"), ["talk_note 12-28 PM open"]);
  assert.deepEqual(said({ touches: talk, log: { tab: tab("12-29 08:15") } }, "12-29 09:00"), ["talk_note 12-28 PM missed"]);
  assert.deepEqual(said({ touches: talk, log: { tab: tab("12-28 20:15") } }, "12-29 09:00"), ["talk_note 12-28 PM unknown"], "looked at before the day was over");
  assert.deepEqual(said({ touches: talk }, "12-29 09:00"), ["talk_note 12-28 PM unknown"], "never looked at");
  assert.deepEqual(said({ touches: talk, log: { tab: tab("12-29 08:15", note("12-28 23:50")) } }, "12-29 09:00"), ["talk_note 12-28 PM done"]);
  assert.deepEqual(said({ touches: talk, log: { comments: [note("12-28 13:05")] } }, "12-29 09:00"), ["talk_note 12-28 PM done"], "a comment will do, whoever wrote it");
  assert.deepEqual(said({ touches: talk, log: { tab: tab("12-29 10:15", note("12-29 10:00")) } }, "12-29 11:00"), ["talk_note 12-28 PM late"]);
  assert.deepEqual(said({ touches: talk, log: { tab: tab("12-29 08:15", note("12-28 12:00")) } }, "12-29 09:00"), ["talk_note 12-28 PM missed"], "one from before the talk isn't about it");
});

test("a voicemail and a call nobody picked up need none; two talks in one half-day need one", () => {
  assert.deepEqual(said({ touches: [call("12-28 09:00"), them("12-28 10:00", "call", { spoke: true, asks: "yes" }), us("12-28 11:00")] }, "12-29 09:00"), []);
  assert.deepEqual(said({ touches: [call("12-28 09:00", true), them("12-28 10:00", "call", { spoke: true, asks: "no" }), call("12-28 14:00", true)], log: { tab: tab("12-29 08:15", note("12-28 10:05")) } }, "12-29 09:00"), ["talk_note 12-28 AM done", "talk_note 12-28 PM missed"]);
});

test("after a visit: by noon of the next working morning, or the same one after an early class", () => {
  const came = (when: string, now: string, ...notes: NoteMark[]) => said({ touches: [quiet], visits: [visit(when, "came")], log: { tab: tab(now, ...notes) } }, now);
  assert.deepEqual(came("12-28 18:00", "12-29 11:59"), ["visit_note 12-29 AM open"]);
  assert.deepEqual(came("12-28 18:00", "12-29 12:15"), ["visit_note 12-29 AM missed"]);
  assert.deepEqual(came("12-28 18:00", "12-29 12:15", note("12-29 11:30")), ["visit_note 12-29 AM done"]);
  assert.deepEqual(came("12-28 18:00", "12-30 12:15", note("12-29 14:00")), ["visit_note 12-29 AM late"]);
  assert.deepEqual(came("12-28 06:00", "12-28 12:15"), ["visit_note 12-28 AM missed"]);
  assert.deepEqual(came("12-23 18:00", "12-28 11:00"), ["visit_note 12-28 AM open"], "the holidays and the weekend in between");
  assert.deepEqual(said({ touches: [quiet], visits: [visit("12-28 18:00", "missed")] }, "12-30 12:00"), [], "nobody came: nothing to write");
});

test("whoever joined before anybody had to write isn't asked about, nor the old list", () => {
  const talk = [quiet, call("12-28 13:00", true)];
  assert.deepEqual(said({ touches: talk, joinedOn: "2026-12-28", log: { tab: tab("12-29 08:15") } }, "12-29 09:00"), []);
  assert.deepEqual(said({ touches: talk, joinedOn: "2026-12-30", log: { tab: tab("12-29 08:15") } }, "12-31 09:00"), ["talk_note 12-28 PM missed"]);
  assert.deepEqual(said({ touches: talk, loaded: true, log: { tab: tab("12-29 08:15") } }, "12-31 09:00"), []);
});

test("a missing note: the last one since the start, gone as soon as anybody writes anything", () => {
  const missing = (over: Over, now = "12-31 09:00") => { const n = noteMissing(lead("12-01 08:00", over), new Date(at(now))); return n && `${n.kind} ${n.due.day.slice(5)}`; };
  const twice = [quiet, call("12-28 13:00", true), call("12-29 13:00", true)];
  assert.equal(missing({ touches: twice, log: { tab: tab("12-31 08:15") } }), "talk_note 12-29");
  assert.equal(missing({ touches: twice, log: { tab: tab("12-31 08:15", note("12-30 09:00")) } }), null);
  assert.equal(missing({ touches: [quiet, call("12-22 13:00", true)], log: { tab: tab("12-31 08:15") } }), null, "before the start: that is for catching up");
  assert.equal(missing({ touches: [quiet], visits: [visit("12-23 18:00", "came")], log: { tab: tab("12-31 08:15") } }), "visit_note 12-28", "due on the first day");
  for (const over of [{ joinedOn: "2026-12-30" }, { optedOut: true }, { loaded: true }]) assert.equal(missing({ touches: twice, log: { tab: tab("12-31 08:15") }, ...over }), null);
});

test("to catch up on: open, from before the start, and not one note", () => {
  const never = (over: Over) => { const n = neverNoted(lead("12-01 08:00", over), new Date(at("12-31 09:00"))); return n && `${n.kind} ${n.from.slice(5, 10)}`; };
  const touches = [quiet, call("12-10 13:00", true)];
  assert.equal(never({ touches, log: { tab: tab("12-31 08:15") } }), "talk_note 12-10");
  assert.equal(never({ touches }), null, "nobody has looked");
  assert.equal(never({ touches, log: { tab: tab("12-31 08:15", note("12-02 09:00")) } }), null);
  assert.equal(never({ touches, cardStatus: "abandoned", log: { tab: tab("12-31 08:15") } }), null);
  assert.equal(never({ touches: [quiet, us("12-02 09:00")], log: { tab: tab("12-31 08:15") } }), null, "only written to");
  assert.equal(never({ touches: [...touches, call("12-29 13:00", true)], log: { tab: tab("12-31 08:15") } }), null, "that one is on the list of missing notes");
});

test("closed without a word on why: only if they had talked to us, and only since the start", () => {
  const closed = (when: string, over: Over = {}, reason: string | null = null) => !!closedWithoutReason(lead("12-01 08:00", { touches: [quiet], cardStatus: "abandoned", ...over, log: { tab: tab("12-30 08:15"), closed: { at: at(when), reason }, ...over.log } }), new Date(at("12-30 09:00")));
  assert.equal(closed("12-29 19:00"), true);
  assert.equal(closed("12-30 08:00"), false, "there is time until the end of the day");
  assert.equal(closed("12-29 19:00", {}, "Price"), false);
  assert.equal(closed("12-29 19:00", { touches: [us("12-02 09:00")] }), false, "never answered: nothing to say");
  assert.equal(closed("12-22 19:00"), false);
  assert.equal(closed("12-29 19:00", { log: { tab: null } }), false, "it may be in a note, and nobody has looked");
  assert.equal(closed("12-29 19:00", { log: { tab: tab("12-29 22:15") } }), false, "looked at before the day was over");
  assert.equal(closed("12-29 19:00", { joinedOn: "2026-12-29" }), false);
});

test("something to do later and no task with a day for it", () => {
  const later = (over: Over, now = "12-31 09:00") => { const l = laterWithoutTask(lead("12-01 08:00", { touches: [quiet], ...over }), new Date(at(now))); return l && `${l.at.slice(5, 10)} ${l.reason ?? "promise"}`; };
  const promise = note("12-29 13:00", { promises: true });
  const log = { tab: tab("12-31 08:15", promise) };
  assert.equal(later({ log }), "12-29 promise");
  assert.equal(later({ log }, "12-29 20:00"), null, "there is time until the end of the day");
  assert.equal(later({ log: { tab: tab("12-29 20:15", promise) } }), null, "looked at before the day was over");
  assert.equal(later({ log: { ...log, tasks: [{ id: "t", due: at("01-05 09:00") }] } }), null);
  assert.equal(later({ log: { ...log, lastTaskDue: at("12-30 09:00") } }), null, "there was one, and it is done");
  assert.equal(later({ log: { ...log, lastTaskDue: at("12-20 09:00") } }), "12-29 promise", "that one was from before");
  assert.equal(later({ log, touches: [quiet, us("12-30 09:00")] }), null, "somebody has been in touch since");
  assert.equal(later({ log, touches: [quiet, us("12-29 15:00")] }), "12-29 promise", "the same day is what the note is about");
  assert.equal(later({ log, visits: [visit("2027-01-04 18:00", "ahead")] }), null);
  assert.equal(later({ log: { tab: tab("12-31 08:15", promise, note("12-30 13:00")) } }), null, "a newer note says something else");
  const early = { tab: tab("12-31 08:15", note("11-12 13:00", { promises: true })) };
  assert.equal(later({ log: early }), "11-12 promise", "still open, so still to be done, whenever it was said");
  assert.equal(later({ cardStatus: "abandoned", log: { ...early, closed: { at: at("11-20 19:00"), reason: null } } }), null, "nobody goes back over what was closed before the start");
  assert.equal(later({ cardStatus: "abandoned", log: { ...log, closed: { at: at("12-10 19:00"), reason: "Not right now" } } }), null);
  const closed = (reason: string) => later({ cardStatus: "abandoned", log: { ...log, closed: { at: at("12-29 19:00"), reason } } });
  assert.deepEqual(["Waiting for the bigger gym", "Not right now", "Price"].map(closed), ["12-30 Waiting for the bigger gym", "12-30 Not right now", null], "for the other reasons the promise is off");
});
