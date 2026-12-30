/**
 * How far a line of the sales list is today: the rule by itself (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/sales-process/day-lines.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { CardMove, Touch } from "../lead-record/facts";
import type { Carded } from "./history";
import { listText } from "./board";
import { linesAt, linesNow, standingOf } from "./day-lines";

const [D1, D2, D3, HUMAN, D4, TALKS] = ["Day 1 · New Lead · Call Needed", "Day 2 · Call Needed", "Day 3 · Call Needed", "Needs Human Today", "Day 4", "In Communication (Auto)"] as const;
const at = (when: string) => new Date(`2026-12-${when.replace(" ", "T")}:00-08:00`).toISOString();
const t = (when: string) => Date.parse(at(when));
const touch = (by: "us" | "them", how: string, when: string, more: Partial<Touch> = {}): Touch => ({ at: at(when), by, how, ...(by === "them" && { asks: "yes" as const }), ...more });
const call = (when: string, more: Partial<Touch> = {}) => touch("us", "call", when, more);
const talk = (when: string) => call(when, { spoke: true });
const text = (when: string, more: Partial<Touch> = {}) => touch("us", "text", when, more);
const wrote = (when: string, more: Partial<Touch> = {}) => touch("them", "text", when, more);
const move = (when: string, from: string | null, to: string, status = "open"): CardMove => ({ at: at(when), card: "c", from, to, status });
const lead = (kiloId: string, moves: CardMove[], touches: Touch[] = []): Carded => ({ kiloId, moves, touches, goneAt: null });

const stands = (title: string, now: string, ...touches: Touch[]) => {
  const { isDone, why } = standingOf(title, touches, t(now));
  return `${isDone ? "done" : "open"}: ${why}`;
};

test("Day 1, 2 and 3 need a call, Needs human a call or a text", () => {
  for (const title of ["Day 1", "Day 2", "Day 3"]) {
    assert.equal(stands(title, "29 09:00"), "open: needs a call");
    assert.equal(stands(title, "29 09:00", text("29 08:30")), "open: texted at 8:30 AM, still needs a call");
    assert.equal(stands(title, "29 09:00", call("29 08:45")), "done: called at 8:45 AM, nobody picked up");
    assert.equal(stands(title, "29 09:00", talk("29 08:45"), text("29 08:50")), "done: talked at 8:45 AM");
  }
  assert.equal(stands("Needs human today", "29 09:00"), "open: nobody got in touch today yet");
  assert.equal(stands("Needs human today", "29 09:00", text("29 08:30")), "done: texted at 8:30 AM");
  assert.equal(stands("Needs human today", "29 09:00", call("29 08:45")), "done: called at 8:45 AM, nobody picked up");
});

test("nobody picked up in the morning: Day 1 to 3 are open again from noon on, until the next call or until they are in touch", () => {
  assert.match(stands("Day 2", "29 11:59", call("29 09:00")), /^done/);
  assert.equal(stands("Day 2", "29 12:00", call("29 09:00")), "open: called at 9:00 AM, nobody picked up: one more call this afternoon");
  assert.match(stands("Day 2", "29 13:30", call("29 09:00"), call("29 13:00")), /^done: called at 1:00 PM/);
  assert.match(stands("Day 2", "29 13:30", call("29 12:00")), /^done/); // the first one came at noon: one is enough
  assert.match(stands("Day 2", "29 13:30", talk("29 09:00")), /^done: talked at 9:00 AM/);
  assert.match(stands("Day 2", "29 13:30", call("29 09:00"), wrote("29 09:10"), text("29 09:15")), /^done/); // they wrote and got an answer
  assert.match(stands("Day 2", "29 13:30", wrote("29 08:00"), call("29 09:00")), /^open: .* one more call/); // that was before we called
  assert.match(stands("Needs human today", "29 13:30", call("29 09:00")), /^done/); // once a day
});

test("whoever writes or rings after us is open again until somebody answers", () => {
  for (const title of ["Day 1", "Needs human today"]) {
    assert.equal(stands(title, "29 10:00", call("29 09:00"), wrote("29 09:30")), "open: they wrote and nobody answered yet");
    assert.equal(stands(title, "29 10:00", call("29 09:00"), touch("them", "call", "29 09:30")), "open: they called and nobody answered yet");
    assert.equal(stands(title, "29 10:00", call("29 09:00"), touch("them", "call", "29 09:30", { spoke: true })), "open: they called and nobody answered yet"); // a voicemail
    assert.match(stands(title, "29 10:00", call("29 09:00"), wrote("29 09:30", { asks: "maybe" })), /^open/);
    assert.match(stands(title, "29 10:00", call("29 09:00"), wrote("29 09:30", { asks: "no" })), /^done/); // a thank you
    assert.match(stands(title, "29 10:00", call("29 09:00"), wrote("29 09:30"), text("29 09:40")), /^done/);
    assert.match(stands(title, "29 10:00", call("29 09:00"), wrote("29 09:30"), text("29 09:40", { lost: true })), /^open/); // never arrived
    assert.match(stands(title, "29 10:00", touch("them", "call", "29 09:30", { spoke: true, asks: "no" })), /^done: talked at 9:30 AM/); // they rang and we picked up
    assert.match(stands(title, "29 10:00", wrote("28 18:00"), call("29 09:00")), /^done/);
  }
});

test("a new day begins with everybody open, and a text that never arrived counts for nothing", () => {
  assert.equal(stands("Needs human today", "29 08:00", talk("28 16:00")), "open: nobody got in touch today yet");
  assert.equal(stands("Day 3", "29 08:00", talk("28 23:59")), "open: needs a call");
  assert.match(stands("Needs human today", "29 08:00", talk("29 00:00")), /^done/);
  assert.equal(stands("Needs human today", "29 10:00", text("29 09:00", { lost: true })), "open: nobody got in touch today yet");
  assert.match(stands("Needs human today", "29 10:00", call("29 11:00")), /^open/); // that comes later
});

const list = (all: Carded[], now: string) => listText(linesAt(all, t(now)), new Date(t(now))).split("\n\n")[1];
const onHuman = (id: string, ...touches: Touch[]) => lead(id, [move("22 10:00", null, HUMAN)], touches);

test("the line counts who is done, and is ticked when everybody was called", () => {
  const all = ["a", "b", "c", "d", "e"].map((id, i) => onHuman(id, call(`29 09:0${i}`)));
  assert.equal(list(all, "29 08:59"), "🔲 Needs human today: 5 leads");
  assert.equal(list(all, "29 09:02"), "🔲 Needs human today: 3 of 5 done");
  assert.equal(list(all, "29 09:30"), "✅ Needs human today: 5 leads, all called");
  assert.equal(list([...all, onHuman("f", text("29 09:10"))], "29 09:30"), "✅ Needs human today: 6 leads, all contacted");
  assert.equal(list([onHuman("a", call("29 09:00"))], "29 09:30"), "✅ Needs human today: 1 lead, called");
  assert.equal(list([onHuman("a", text("29 09:00"))], "29 09:30"), "✅ Needs human today: 1 lead, contacted");
  assert.equal(list(all, "30 08:00"), "🔲 Needs human today: 5 leads"); // the next morning
});

test("a line nobody was on isn't told, and neither is one Kilo emptied by itself", () => {
  const leaves = (id: string, touches: Touch[] = [], to: string = D4) => lead(id, [move("28 12:00", D1, D2), move("29 10:00", D2, to)], touches);
  assert.equal(list([], "29 11:00"), "Leads: none today");
  assert.equal(list([leaves("a")], "29 09:00"), "🔲 Day 2: 1 lead");
  assert.equal(list([leaves("a")], "29 11:00"), "Leads: none today");
  assert.equal(list([leaves("a", [call("28 15:00")])], "29 11:00"), "Leads: none today"); // yesterday's call
  assert.equal(list([leaves("a", [call("29 09:30")])], "29 11:00"), "✅ Day 2: 1 lead, called");
  assert.equal(list([leaves("a", [text("29 09:30")], TALKS)], "29 11:00"), "✅ Day 2: 1 lead, contacted");
  assert.equal(list([leaves("a", [call("29 09:30")]), leaves("b")], "29 11:00"), "✅ Day 2: 1 lead, called"); // only who we got in touch with
  assert.equal(list([leaves("a", [call("29 09:30")]), lead("c", [move("28 13:00", null, D2)])], "29 11:00"), "🔲 Day 2: 1 of 2 done");
  assert.equal(list([leaves("a", [call("29 09:30")])], "30 08:00"), "Leads: none today");
});

test("whoever moved on to the next line counts there, once", () => {
  const all = [lead("a", [move("28 13:00", null, D2), move("29 11:00", D2, D3)], [call("29 09:00")])];
  assert.equal(list(all, "29 10:00"), "✅ Day 2: 1 lead, called");
  assert.equal(list(all, "29 11:30"), "✅ Day 3: 1 lead, called");
  assert.equal(list(all, "29 12:30"), "🔲 Day 3: 1 lead");
});

test("the board has the last word on who is on a line now", () => {
  const known = [onHuman("a", call("29 09:00")), lead("b", [move("28 13:00", null, D2), move("29 09:30", D2, TALKS)], [call("29 09:20")])];
  const card = (kiloId: string) => ({ kiloId, name: kiloId, label: kiloId, since: null });
  const lines = linesNow([{ title: "Day 1", leads: [card("new")] }, { title: "Day 2", leads: [] }, { title: "Needs human today", leads: [card("a")] }], known, t("29 10:00"));
  assert.deepEqual(lines.map(({ title, total, left, leads }) => [title, total, left, leads.map((l) => l.why)]), [
    ["Day 1", 1, 1, ["needs a call"]], // not in the log yet
    ["Day 2", 1, 0, []],
    ["Needs human today", 1, 0, ["called at 9:00 AM, nobody picked up"]],
  ]);
  const back = linesNow([{ title: "Day 2", leads: [card("b")] }], known, t("29 10:00"));
  assert.deepEqual([back[0]!.total, back[0]!.left], [1, 0]); // never counted twice
});
