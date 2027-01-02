/**
 * The fixed rules for members on the sales list (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/member-list/facts.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { LoggedContact, Since } from "./facts";
import { cardFailedOf, contactsFrom, doneBy, lastContact, NO_TALK, outcomeOf, reachedOut, repliesFrom, restsBecause, sortOut, talkOf, triedSince, wroteSince } from "./facts";
import { ptDay } from "../kilo-leads-core";
import { at, kiloText, member, nameOf, owing, pick, says, talk } from "./test-members";

const ms = (when: string) => Date.parse(at(when));
const names = (list: { name: string }[]) => list.map((m) => m.name);

test("a refused card counts until something is paid, and one GymMaster never sent was not refused", () => {
  const failed = { date: "2026-12-05", status: "FAILED", amount: 48, reason: "insufficient funds", note: null };
  const paid = (date: string, amount: number) => ({ date, what: null, amount, method: null, note: null });
  assert.deepEqual(cardFailedOf({ failedAttempts: [failed], payments: [paid("2026-11-20", 48), paid("2026-12-06", -48)] }), { day: "2026-12-05", reason: "insufficient funds" });
  assert.equal(cardFailedOf({ failedAttempts: [failed], payments: [paid("2026-12-05", 48)] }), null);
  assert.equal(cardFailedOf({ failedAttempts: [failed, { ...failed, date: "2026-12-07", status: "NOTSENT" }], payments: [] })!.day, "2026-12-05");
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

test("whoever wrote back or talked to us rests for a week; whoever is on the payments lines stays there whatever they say", () => {
  const now = ms("12-29 14:00");
  const wrote = (when: string, more = {}) => restsBecause(member("1", "Ada", { talk: talk(says("them", when, "Back in January")), ...more }), now);
  assert.equal(wrote("12-23 10:00"), "wrote back on 2026-12-23");
  assert.equal(wrote("12-21 23:00"), null);
  assert.equal(wrote("12-23 10:00", { owes: owing(50) }), null);
  assert.equal(wrote("12-29 10:00", { owes: owing(50) }), null); // on the day itself too
  assert.equal(wrote("12-29 10:00", { flag: "not_charged" }), null);
  assert.equal(wrote("12-29 10:00", { owes: owing(50), flag: null }), "wrote back on 2026-12-29"); // on hold: nobody asks for it, so it's a talk like any other
  assert.equal(restsBecause(member("1", "Ada", { talk: talk(says("us", "12-28 10:00", "talked on the phone, 3 min", { call: "talked" })) }), now), "talked to us on the phone on 2026-12-28");
  assert.equal(restsBecause(member("1", "Ada", { talk: talk(says("them", "12-28 10:00", "Liked an image", { wordless: true })) }), now), null);
});

test("the last contact about money: ours in Kilo or a founder's word, or what they said after it, for a week and only since they owe it", () => {
  const now = ms("12-30 13:00");
  const told = (when: string, more: Partial<LoggedContact> = {}): LoggedContact => ({ day: `2026-${when.slice(0, 5)}`, savedAt: at(when), how: "texted", by: "Dana", ...more });
  const last = (said: ReturnType<typeof says>[], logged: LoggedContact[] = [], owedSince = "2026-12-03") => lastContact({ talk: talk(...said), owes: owing(96, owedSince), logged }, now);
  const ours = says("us", "12-28 09:47", "Your card was refused");
  assert.equal(last([]), null);
  assert.deepEqual(last([ours]), { how: "texted", at: at("12-28 09:47"), isDayOnly: false, by: "Sam", from: "kilo" });
  assert.deepEqual(last([ours], [told("12-30 12:50")]), { how: "texted", at: at("12-30 12:50"), isDayOnly: false, by: "Dana", from: "founder" }); // from their own phone
  assert.equal(last([says("us", "12-30 12:55", "Hi")], [told("12-30 12:50")])!.from, "kilo");
  assert.equal(last([], [told("12-29 16:15"), told("12-30 12:50"), told("12-28 09:00")])!.at, at("12-30 12:50")); // the newest, in whatever order they come
  assert.equal(last([says("us", "12-29 10:00", "", { wordless: true })]), null); // a birthday card
  // Nobody leaves the line for writing back: it stands behind their name
  const theirs = says("them", "12-29 09:00", "Will pay Friday");
  assert.deepEqual(last([ours, theirs]), { how: "wrote back", at: at("12-29 09:00"), isDayOnly: false, by: null, from: "kilo" });
  assert.equal(last([theirs])!.how, "wrote"); // nobody had asked them
  assert.equal(last([ours, theirs, says("us", "12-29 10:00", "Great, thanks")])!.how, "texted"); // the last word is ours again
  assert.equal(last([ours, says("them", "12-29 09:00", "Loved “Great”", { wordless: true })])!.how, "texted");
  assert.deepEqual([last([ours, says("them", "12-29 09:00", "rang", { call: "missed" })])!.how, last([ours, says("them", "12-29 09:00", "4 min", { call: "talked" })])!.how], ["called us", "talked"]);
  assert.deepEqual([last([says("us", "12-29 10:00", "rang", { call: "missed" })])!.how, last([says("us", "12-29 10:00", "rang", { call: "voicemail" })])!.how, last([says("us", "12-29 10:00", "4 min", { call: "talked" })])!.how], ["called", "called", "talked"]);
  // A week, today included, so that a weekday means one day only
  assert.deepEqual([last([says("us", "12-24 00:00", "Hi")])?.at, last([says("us", "12-23 23:59", "Hi")])], [at("12-24 00:00"), null]);
  assert.deepEqual([last([], [told("12-24 09:00")])?.how, last([], [told("12-23 09:00")])], ["texted", null]);
  // What we wrote before they owed anything was about something else
  assert.equal(last([ours], [told("12-28 10:00")], "2026-12-29"), null);
  assert.equal(last([ours], [], "2026-12-28")!.at, at("12-28 09:47"));
  // From when on that is, for an answer that says nobody got in touch
  assert.deepEqual([contactsFrom(owing(96, "2026-12-29"), now), contactsFrom(owing(96, "2026-12-03"), now), contactsFrom(null, now)], ["2026-12-29", "2026-12-24", "2026-12-24"]);
});

test("told on a later day: the day it happened counts, without an hour", () => {
  const now = ms("12-30 13:00");
  const yesterday: LoggedContact = { day: "2026-12-29", savedAt: at("12-30 09:00"), how: "called", by: "Dana" };
  const last = (...said: ReturnType<typeof says>[]) => lastContact({ talk: talk(...said), owes: owing(96), logged: [yesterday] }, now)!;
  assert.deepEqual([last().how, ptDay(last().at), last().isDayOnly], ["called", "2026-12-29", true]);
  assert.equal(last(says("us", "12-30 08:00", "Hi")).how, "texted"); // later than all of yesterday
  assert.equal(last(says("us", "12-29 18:00", "Hi")).how, "called");
  assert.equal(last(says("them", "12-29 18:00", "Paid!")).how, "wrote back"); // the same day: their words say more
  // Late in the evening Pacific is already tomorrow for the server
  const late = lastContact({ talk: NO_TALK, owes: owing(96), logged: [{ ...yesterday, savedAt: at("12-29 23:30") }] }, now)!;
  assert.deepEqual([late.at, late.isDayOnly], [at("12-29 23:30"), false]);
});

test("reaching out is our first word to somebody who hadn't written in the week before; it holds for five days", () => {
  const now = ms("12-30 12:00");
  const checkIn = says("us", "12-28 09:47", "We haven't seen you, all well?");
  const reached = (...said: ReturnType<typeof says>[]) => reachedOut(talk(...said), now);
  assert.deepEqual(reached(checkIn), { first: at("12-28 09:47"), last: at("12-28 09:47"), by: "texted", answered: false });
  assert.equal(reached(checkIn, says("them", "12-28 11:00", "Back in January"), says("us", "12-28 11:05", "Great!"))!.answered, true); // our thanks after it changes nothing
  assert.equal(reached(checkIn, says("them", "12-28 11:00", "Loved “all well?”", { wordless: true }))!.answered, false); // a heart is no answer
  assert.equal(reached(says("them", "12-28 08:00", "Can I come at 11?"), says("us", "12-28 09:00", "Sure")), null); // that is our answer
  assert.equal(reached(says("them", "12-20 08:00", "Traveling"), checkIn)!.answered, false); // longer ago than a week
  assert.equal(reached(says("us", "12-28 09:47", "", { wordless: true })), null); // a birthday card
  assert.deepEqual(reached(says("us", "12-28 10:00", "rang, nobody picked up", { call: "missed" })), { first: at("12-28 10:00"), last: at("12-28 10:00"), by: "called", answered: false });
  assert.equal(reached(says("us", "12-28 10:00", "talked on the phone, 3 min", { call: "talked" }))!.answered, true);
  const friday = Date.parse("2027-01-01T20:00:00Z");
  assert.equal(!!reachedOut(talk(checkIn), friday), true); // Monday's text, on Friday
  assert.equal(reachedOut(talk(checkIn), friday + 86_400_000), null); // five days have passed
  assert.equal(reachedOut(talk(checkIn, says("us", "12-31 10:00", "Still there?")), friday + 86_400_000)!.last, at("12-31 10:00")); // tried again: five days from then
});

test("who was reached and who hasn't answered: what was sent today counts from tomorrow on", () => {
  const now = ms("12-30 12:00");
  const sent = (when: string, more = {}) => says("us", when, "All well?", more);
  const people = [
    { name: "Ada", talk: talk(sent("12-28 09:00")) },
    { name: "Ben", talk: talk(sent("12-28 09:05"), says("them", "12-28 10:00", "Traveling")) },
    { name: "Cal", talk: talk(sent("12-30 09:00")) },
    { name: "Dee", talk: NO_TALK },
  ];
  const { reached, silent } = outcomeOf(people, now);
  assert.deepEqual(reached, { of: 2, answered: 1, by: "texted", since: "2026-12-28", sameDay: true });
  assert.deepEqual(names(silent), ["Ada"]);
  const more = outcomeOf([...people, { name: "Eve", talk: talk(sent("12-29 09:00", { call: "missed" })) }], now);
  assert.deepEqual([more.reached, names(more.silent)], [{ of: 3, answered: 1, by: "reached", since: "2026-12-28", sameDay: false }, ["Ada", "Eve"]]);
  assert.deepEqual(outcomeOf([people[2]!], now), { reached: null, silent: [] });
  const cameBack = (day: string) => outcomeOf([{ name: "Fay", cameBack: day, talk: talk(sent("12-28 09:00")) }], now).reached?.of;
  assert.deepEqual([cameBack("2026-12-29"), cameBack("2026-12-28"), cameBack("2026-12-27")], [1, 1, undefined]); // texted after they were back: not reached out to
});

test("somebody quiet we got in touch with rests until they answer or five days are over; somebody new doesn't", () => {
  const now = ms("12-30 12:00");
  const ours = talk(says("us", "12-28 09:47", "All well?"));
  const away = { quiet: { days: 18, last: "2026-12-12" } };
  assert.equal(restsBecause(member("1", "Ada", { ...away, talk: ours }), now), "was texted on 2026-12-28 and hasn't answered yet");
  assert.equal(restsBecause(member("1", "Ada", { ...away, talk: ours }), ms("12-28 12:00")), "was texted on 2026-12-28 and hasn't answered yet"); // on the day itself too
  assert.equal(restsBecause(member("1", "Ada", { ...away, talk: ours }), Date.parse("2027-01-02T20:00:00Z")), null);
  assert.equal(restsBecause(member("1", "Ada", { newSince: "2026-12-24", talk: ours }), now), null);
  assert.equal(restsBecause(member("1", "Ada", { ...away, owes: owing(96), talk: ours }), now), null); // on the payments line all the same
});

test("everybody who owes money is on the payments line, the most owed first, then whoever isn't charged; beside them four are to be chosen", () => {
  const now = ms("12-29 09:00");
  const quiet = (id: string, days: number) => member(id, `Quiet ${id}`, { quiet: { days, last: null } });
  const few = sortOut([quiet("7", 40), member("1", "Owes Little", { owes: owing(30) }), quiet("6", 15), member("9", "New Now", { newSince: "2026-12-24" }), member("2", "Owes Much", { owes: owing(426) }), member("3", "Wrote Back", { quiet: { days: 20, last: null }, talk: talk(says("them", "12-28 18:00", "Traveling")) })], now);
  assert.deepEqual([names(few.money), names(few.others), few.toPick, few.resting.map((r) => r.member.name)], [["Owes Much", "Owes Little"], ["New Now", "Quiet 6", "Quiet 7"], 3, ["Wrote Back"]]);
  const many = sortOut([...[1, 2, 3, 4, 5, 6, 7].map((n) => member(String(n), `Owes ${n}`, { owes: owing(n) })), ...[11, 12, 13, 14, 15, 16].map((n) => quiet(String(n), n + 5))], now);
  assert.deepEqual([many.money.length, many.toPick], [7, 4]); // however many owe, it's one line
  const notCharged = sortOut([member("1", "Not Charged", { flag: "not_charged" }), member("2", "Owes", { owes: owing(5) }), member("3", "On Hold", { owes: owing(90), flag: null, quiet: { days: 20, last: null } })], now);
  assert.deepEqual([names(notCharged.money), names(notCharged.others)], [["Owes", "Not Charged"], ["On Hold"]]); // what somebody on hold owes isn't asked for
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
