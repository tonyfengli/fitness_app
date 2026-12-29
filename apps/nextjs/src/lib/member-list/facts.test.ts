/**
 * The fixed rules for members on the sales list (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/member-list/facts.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Since } from "./facts";
import { cardFailedOf, doneBy, NO_TALK, owesOf, repliesFrom, restsBecause, sortOut, talkOf, triedSince, wroteSince } from "./facts";
import { at, kiloText, member, nameOf, owing, pick, says, talk } from "./test-members";

const ms = (when: string) => Date.parse(at(when));
const names = (list: { name: string }[]) => list.map((m) => m.name);

test("what is owed is what isn't paid, whatever GymMaster's balance says", () => {
  const charge = (date: string, amount: number) => ({ date, what: "Plan", amount });
  assert.equal(owesOf({ unpaidCharges: [charge("2026-11-05", 248), charge("2026-12-03", 148.1)], failedAttempts: [] }, "2026-12-28")!.total, 396.1);
  assert.equal(owesOf({ unpaidCharges: [], failedAttempts: [] }, "2026-12-28"), null);
});

test("a charge of today is only owed once the card was refused", () => {
  const today = { unpaidCharges: [{ date: "2026-12-28", what: "Plan", amount: 112 }] };
  assert.equal(owesOf({ ...today, failedAttempts: [] }, "2026-12-28"), null);
  assert.equal(owesOf({ ...today, failedAttempts: [{ date: "2026-12-28", status: "FAILED", amount: 112, reason: "declined", note: null }] }, "2026-12-28")!.total, 112);
  assert.equal(owesOf({ ...today, failedAttempts: [] }, "2026-12-29")!.total, 112);
});

test("a refused card counts until something is paid", () => {
  const failed = { date: "2026-12-05", status: "FAILED", amount: 48, reason: "insufficient funds", note: null };
  const paid = (date: string, amount: number) => ({ date, amount, method: null, note: null });
  assert.deepEqual(cardFailedOf({ failedAttempts: [failed], payments: [paid("2026-11-20", 48), paid("2026-12-06", -48)] }), { day: "2026-12-05", reason: "insufficient funds" });
  assert.equal(cardFailedOf({ failedAttempts: [failed], payments: [paid("2026-12-05", 48)] }), null);
});

test("what people said, apart from what Kilo sent by itself, what we noted, and hearts", () => {
  const t = talkOf(
    [
      kiloText("outbound", "12-01 10:00", "Your class is tomorrow", { userId: undefined, source: "workflow" }),
      kiloText("outbound", "12-01 11:00", "Welcome to the gym!", { messageType: "TYPE_EMAIL" }),
      kiloText("outbound", "12-02 10:00", "How are you doing?"),
      kiloText("inbound", "12-02 10:05", "Loved “How are you doing?”"),
      kiloText("inbound", "12-02 10:06", ""),
      kiloText("outbound", "12-02 11:00", "back in January, bad knee", { messageType: "TYPE_INTERNAL_COMMENT" }),
      kiloText("inbound", "12-03 09:00", "Sign me up https://pay.example/x?login_token=abc-123 please"),
      kiloText("inbound", "12-04 09:00", "", { messageType: "TYPE_CALL", status: "completed", meta: { call: { duration: 95, status: "completed" } } }),
      kiloText("inbound", "12-05 09:00", "", { messageType: "TYPE_CALL", status: "no-answer", meta: { call: { duration: 0, status: "no-answer" } } }),
    ],
    nameOf,
  );
  assert.equal(t.automatic, 2);
  assert.deepEqual(t.comments.map((c) => [c.by, c.text]), [["Sam", "back in January, bad knee"]]);
  assert.deepEqual(t.said.map((s) => [s.by, s.text, !!s.wordless]), [
    ["us", "How are you doing?", false],
    ["them", "Loved “How are you doing?”", true],
    ["them", "(a picture or a link, without words)", true],
    ["them", "Sign me up [link to pay.example] please", false],
    ["them", "talked on the phone, 2 min", false],
    ["them", "rang, nobody picked up", false],
  ]);
  assert.deepEqual(wroteSince(t, ms("12-02 00:00")).map((s) => s.text), ["Sign me up [link to pay.example] please", "rang, nobody picked up"]);
});

test("replies are told of yesterday and today, after a weekend or a holiday since the last working day", () => {
  assert.equal(repliesFrom(ms("12-29 09:00")), ms("12-28 00:00"));
  assert.equal(repliesFrom(ms("12-29 23:59")), ms("12-28 00:00"));
  assert.equal(repliesFrom(ms("12-21 14:00")), ms("12-18 00:00")); // a Monday
  assert.equal(repliesFrom(ms("12-28 09:00")), ms("12-23 00:00")); // a Monday after Christmas and its Eve
});

test("whoever wrote back or talked to us rests for a week, whoever owes money for the day their reply is news", () => {
  const now = ms("12-29 14:00");
  const wrote = (when: string, more = {}) => restsBecause(member("1", "Ada", { talk: talk(says("them", when, "Back in January")), ...more }), now);
  assert.equal(wrote("12-23 10:00"), "wrote back on 2026-12-23");
  assert.equal(wrote("12-21 23:00"), null);
  assert.equal(wrote("12-23 10:00", { owes: owing(50) }), null);
  assert.equal(wrote("12-29 10:00", { owes: owing(50) }), "wrote back on 2026-12-29");
  assert.equal(wrote("12-28 18:00", { owes: owing(50) }), "wrote back on 2026-12-28"); // after the last list: off it all of the next day, not only until noon
  assert.equal(restsBecause(member("1", "Ada", { talk: talk(says("us", "12-28 10:00", "talked on the phone, 3 min", { call: "talked" })) }), now), "talked to us on the phone on 2026-12-28");
  assert.equal(restsBecause(member("1", "Ada", { talk: talk(says("them", "12-28 10:00", "Liked an image", { wordless: true })) }), now), null);
});

test("everybody who owes money is on the payments line, the most owed first; beside it four are to be chosen", () => {
  const now = ms("12-29 09:00");
  const quiet = (id: string, days: number) => member(id, `Quiet ${id}`, { quiet: { days, last: null } });
  const few = sortOut([quiet("7", 40), member("1", "Owes Little", { owes: owing(30) }), quiet("6", 15), member("9", "New Now", { newSince: "2026-12-24" }), member("2", "Owes Much", { owes: owing(426) }), member("3", "Wrote Back", { quiet: { days: 20, last: null }, talk: talk(says("them", "12-28 18:00", "Traveling")) })], now);
  assert.deepEqual([names(few.money), names(few.others), few.toPick, few.resting.map((r) => r.member.name)], [["Owes Much", "Owes Little"], ["New Now", "Quiet 6", "Quiet 7"], 3, ["Wrote Back"]]);
  const many = sortOut([...[1, 2, 3, 4, 5, 6, 7].map((n) => member(String(n), `Owes ${n}`, { owes: owing(n) })), ...[11, 12, 13, 14, 15, 16].map((n) => quiet(String(n), n + 5))], now);
  assert.deepEqual([many.money.length, many.toPick], [7, 4]); // however many owe, it's one line
  assert.equal(sortOut([quiet("1", 20), quiet("2", 20)], now).toPick, 2); // fewer than four there are
  assert.equal(sortOut([], now).toPick, 0);
});

test("what ticks one of the four off, by why they are on it", () => {
  const since = (more: Partial<Since> = {}): Since => ({ talk: NO_TALK, came: false, next: null, ...more });
  const texted = talk(says("us", "12-28 10:00", "Hey, all good?"));
  const wrote = talk(says("us", "12-28 10:00", "Hey, all good?"), says("them", "12-28 11:00", "Yes, see you Friday"));
  const away = pick();
  assert.equal(doneBy(away, since()), null);
  assert.equal(doneBy(away, since({ talk: texted })), null); // no answer yet
  assert.equal(triedSince(texted, away.pickedAt.getTime()), "texted");
  assert.equal(triedSince(texted, ms("12-28 10:30")), null);
  assert.equal(doneBy(away, since({ talk: wrote })), "wrote back");
  assert.equal(doneBy(away, since({ came: true })), "came to class");
  assert.equal(doneBy(away, since({ next: { day: "2026-12-30", time: "17:00", what: "METCON" } })), null); // booked is not come
  assert.equal(doneBy(away, since({ talk: talk(says("them", "12-28 08:00", "Traveling")) })), null); // before they were picked
  assert.equal(doneBy(away, since({ talk: talk(says("us", "12-28 10:00", "talked on the phone, 4 min", { call: "talked" })) })), "talked on the phone");
  assert.equal(doneBy(away, since({ talk: talk(says("them", "12-28 10:00", "rang, nobody picked up", { call: "missed" })) })), "called us");
  assert.equal(doneBy(pick({ reason: "welcome" }), since({ talk: texted })), "welcomed");
  const rang = talk(says("us", "12-28 10:00", "rang, nobody picked up", { call: "missed" }));
  assert.deepEqual([doneBy(pick({ reason: "welcome" }), since({ talk: rang })), triedSince(rang, ms("12-28 09:00"))], [null, "called"]);
});
