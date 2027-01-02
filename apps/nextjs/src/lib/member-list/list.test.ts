/**
 * How members read on the sales list, on a card and as a story (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/member-list/list.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Contact } from "./facts";
import type { MembersNow } from "./list";
import { cardText, moneyLine, storyText } from "./cards";
import { membersText, repliesText } from "./list";
import { at, member, owing, says, talk } from "./test-members";

const now: MembersNow = { day: "2026-12-29", pick: "done", nobody: false, payments: [], notCharged: [], cleared: [], clearedSince: "2026-12-28", picks: [], reached: null, replies: [], silent: [] };
const onList = (label: string, line: string, more = {}) => ({ label, line, done: null, tried: null, booked: null, ...more });
const owes = (label: string, owes: number, contact: MembersNow["payments"][number]["contact"] = null) => ({ label, owes, contact });
const contact = (how: Contact["how"], when: string, isDayOnly = false) => ({ how, at: at(when), isDayOnly });
/** Both parts of the message that are about members */
const both = (d: MembersNow) => `${membersText(d)}\n\n${repliesText(d)}`;
const reply = (label: string, waiting = false) => ({ label, waiting });
const quiet = (label: string, days: number, last: string | null = "2026-11-01") => ({ label, days, last });
const texted = (answered: number, of: number, more = {}) => ({ answered, of, by: "texted" as const, since: "2026-12-28", sameDay: true, ...more });

test("the members' part, the way it was agreed", () => {
  const payments = [owes("Ada", 426), owes("Ira", 112.5, contact("texted", "12-29 12:50")), owes("Jo", 96, contact("called", "12-28 16:15"))];
  const picks = [onList("Ben", "welcome, joined Dec 24", { done: "welcomed" }), onList("Cal", "2 weeks in, no class yet", { tried: "texted" }), onList("Dee", "3 weeks quiet", { booked: { day: "2026-12-30", time: "17:00", what: "METCON" } }), onList("Eve", "a week quiet", { done: "came to class" })];
  assert.equal(
    both({ ...now, payments, picks, reached: texted(2, 4), replies: [reply("Fay", true), reply("Gus S."), reply("Hal")], silent: [quiet("Ivy", 18), quiet("Kim", 44)] }),
    ["Members: 2 of 5 done", "🔲 Payments: Ada $426, Ira $112.50 (texted Tue 12:50 PM), Jo $96 (called Mon 4:15 PM)", "✅ Ben: welcomed", "🔲 Cal: 2 weeks in, no class yet, texted", "🔲 Dee: 3 weeks quiet, booked Wed", "✅ Eve: came to class", "", "Wrote back: 2 of 4 texted Mon", "[ ]", "⏳ Ivy: no answer, away 18 days", "⏳ Kim: no answer, away 6 weeks"].join("\n"),
  );
});

test("every other state is said in one line", () => {
  const clear = "\n✅ Payments: clear";
  const nobody = "\n\nWrote back\n💬 Nobody yet";
  assert.equal(both({ ...now, picks: [onList("Ada", "x", { done: "came to class" }), onList("Ben", "x", { done: "wrote back" })] }), `Members: all done${clear}\n✅ Ada: came to class\n✅ Ben: wrote back${nobody}`);
  assert.equal(both({ ...now, payments: [owes("Ada", 20)], picks: [onList("Ben", "x", { done: "wrote back" })] }), `Members: 1 of 2 done\n🔲 Payments: Ada $20\n✅ Ben: wrote back${nobody}`);
  assert.equal(both({ ...now, pick: "yet" }), `Members: not picked yet today${clear}${nobody}`);
  assert.equal(both({ ...now, pick: "yet", nobody: true }), `Members: all done${clear}${nobody}`);
  assert.equal(both({ ...now, pick: "yet", nobody: true, payments: [owes("Ada", 20)] }), `Members: 1 to do\n🔲 Payments: Ada $20${nobody}`);
  assert.equal(both({ ...now, pick: "early" }), `Members: picked in the morning${clear}${nobody}`);
  assert.equal(both({ ...now, pick: "unreadable", payments: [owes("Ada", 20)] }), `Members: today's picks couldn't be read\n🔲 Payments: Ada $20${nobody}`); // who owes is known all the same
  assert.match(membersText({ ...now, payments: ["A", "B", "C", "D", "E", "F", "G"].map((l, i) => owes(l, 70 - i)) }), /Payments: A \$70, B \$69, C \$68, D \$67, E \$66, F \$65, G \$64$/); // everybody, on the one line
  assert.equal(membersText(null), "Members: couldn't be read");
});

test("whoever isn't being charged has a line of their own, one more thing to do; who came off is told for a day, and how", () => {
  const text = membersText({
    ...now,
    payments: [owes("Ada", 132)],
    notCharged: [{ label: "Bo", contact: null }, { label: "Cy", contact: contact("texted", "12-28 16:15") }],
    cleared: [{ label: "Di", how: "on hold", until: "2027-02-01" }, { label: "Ed", how: "paid", until: null }, { label: "Flo", how: "bill cancelled", until: null }, { label: "Gus", how: "on hold", until: null }],
    picks: [onList("Hal", "x", { done: "wrote back" })],
  });
  assert.equal(text, "Members: 1 of 3 done\n🔲 Payments: Ada $132\n🔲 Not being charged: Bo, Cy (texted Mon 4:15 PM)\n➖ Off since yesterday: Di (on hold to Feb 1), Ed (paid), Flo (bill cancelled), Gus (on hold)\n✅ Hal: wrote back");
  assert.equal(membersText({ ...now, notCharged: [{ label: "Bo", contact: null }], picks: [onList("Hal", "x")] }).split("\n")[0], "Members: 1 of 3 done"); // the payments are clear
  assert.equal(membersText({ ...now, notCharged: [{ label: "Bo", contact: null }], payments: [owes("Ada", 1)], picks: [] }).split("\n")[0], "Members: 2 to do");
  // After a weekend or a holiday the day it goes back to
  assert.match(membersText({ ...now, day: "2027-01-04", clearedSince: "2026-12-31", cleared: [{ label: "Ed", how: "settled", until: null }] }), /\n✅ Payments: clear\n➖ Off since Thu: Ed \(settled\)$/);
});

test("behind a name on the payments line stands the last there was between us, without the hour when nobody knows it", () => {
  const line = (...c: Parameters<typeof contact>) => membersText({ ...now, payments: [owes("Ada", 20, contact(...c))] }).split("\n").at(-1);
  assert.equal(line("talked", "12-29 09:05"), "🔲 Payments: Ada $20 (talked Tue 9:05 AM)"); // today too: the weekday, not "today"
  assert.equal(line("emailed", "12-26 00:10"), "🔲 Payments: Ada $20 (emailed Sat 12:10 AM)");
  assert.equal(line("texted", "12-28 23:59", true), "🔲 Payments: Ada $20 (texted Mon)");
  assert.equal(line("wrote back", "12-29 09:12"), "🔲 Payments: Ada $20 (wrote back Tue 9:12 AM)");
});

test("the count is of the ticks under it, and nothing done yet is what there is to do", () => {
  const says = (payments: MembersNow["payments"], ...done: (string | null)[]) => membersText({ ...now, payments, picks: done.map((d, i) => onList(`P${i}`, "x", { done: d })) }).split("\n")[0];
  const owing = [owes("Ada", 20)];
  assert.equal(says(owing, null, null, null, null), "Members: 5 to do");
  assert.equal(says(owing, "wrote back", null, null, null), "Members: 1 of 5 done");
  assert.equal(says(owing, "a", "b", "c", "d"), "Members: 4 of 5 done");
  assert.equal(says([], null, null, null, null), "Members: 1 of 5 done"); // the payments have their tick
  assert.equal(says([], "a", "b", "c", "d"), "Members: all done");
});

test("the heading over what they wrote says how many of those we got in touch with answered", () => {
  const title = (reached: MembersNow["reached"]) => repliesText({ ...now, reached, replies: [reply("Ada")] }).split("\n")[0];
  assert.equal(title(texted(6, 12)), "Wrote back: 6 of 12 texted Mon");
  assert.equal(title(texted(0, 3, { by: "called" })), "Wrote back: 0 of 3 called Mon");
  assert.equal(title(texted(1, 5, { by: "reached", since: "2026-12-25", sameDay: false })), "Wrote back: 1 of 5 reached since Fri");
  assert.equal(title(null), "Wrote back");
});

test("six lines at most: the replies first, who hasn't answered gets what is left, and the rest are counted", () => {
  const rows = (replies: number, ...silent: MembersNow["silent"]) => repliesText({ ...now, reached: texted(replies, replies + silent.length), replies: Array.from({ length: replies }, (_, i) => reply(`R${i}`, i === 0)), silent }).split("\n").slice(1);
  const six = [quiet("Ada", 18), quiet("Ben", 20), quiet("Cal", 44), quiet("Dee", 50), quiet("Eve", 60, null), quiet("Fay", 60, null)];
  assert.deepEqual(rows(1, ...six), ["[ ]", "⏳ Ada: no answer, away 18 days", "⏳ Ben: no answer, away 20 days", "⏳ Cal: no answer, away 6 weeks", "⏳ Dee: no answer, away 7 weeks", "⏳ 2 more, away 2 months or more"]);
  assert.deepEqual(rows(5, ...six), ["[ ]", "⏳ 6 with no answer yet"]);
  assert.deepEqual(rows(9, ...six), ["[ ]", "⏳ 6 with no answer yet"]); // more wrote than there are lines for
  assert.deepEqual(rows(5, quiet("Ada", 18)), ["[ ]", "⏳ Ada: no answer, away 18 days"]);
  assert.equal(rows(0, ...six).length, 6);
  assert.deepEqual(rows(3, ...six), ["[ ]", "⏳ Ada: no answer, away 18 days", "⏳ Ben: no answer, away 20 days", "⏳ 4 more, away 6 weeks or more"]);
  assert.deepEqual(rows(0, quiet("Gus", 16, null), quiet("Hal", 27), quiet("Ivy", 28)), ["⏳ Gus: no answer, no class yet", "⏳ Hal: no answer, away 27 days", "⏳ Ivy: no answer, away 4 weeks"]);
});

test("with nothing to tell it says so, by whether anybody has answered", () => {
  assert.equal(repliesText(now), "Wrote back\n💬 Nobody yet");
  assert.equal(repliesText({ ...now, reached: texted(6, 6) }), "Wrote back: 6 of 6 texted Mon\n💬 Nothing new"); // told on the days they wrote
});

const NOW = new Date(at("12-28 09:00"));
const full = member("77", "Ada Sample", {
  since: "2025-12-31",
  quiet: { days: 18, last: "2026-12-10" },
  habit: { total: 21, best: 2.8, lately: 0.3, classes: ["Strength Training"], weekdays: ["Tue", "Thu", "Mon"], time: "6 am", last: "2026-12-10", breaks: [{ from: "2026-09-22", to: "2026-11-03", days: 42 }], noShows: 1 },
  booked: [{ day: "2026-12-30", time: "17:00", what: "METCON" }],
  tasks: [{ title: "Ask about the knee", due: at("12-29 12:00"), done: false }],
  notes: [{ at: at("12-20 10:00"), by: "Sam", text: "Bad knee, back in January" }],
  asLead: { cameIn: "2026-10-14", source: "Referral", wants: "open_gym", broughtUp: ["price"], read: null },
  talk: talk(...Array.from({ length: 10 }, (_, i) => says(i % 2 ? "them" : "us", `12-${10 + i} 10:00`, `Message ${i}`))),
  pickedOn: ["2026-12-21"],
  paidBy: { memberId: "78", name: "Bo Sample", owes: 96 },
});

test("a card holds what decides, with its days", () => {
  const card = cardText(full, NOW);
  for (const part of [
    "## Ada Sample (member 77)",
    "Plan: Unlimited Classes, $120.00 billed 28 days, with us since Dec 31, 2025, paid for by Bo Sample, who owes $96",
    "Classes: 21 since August, at best 2.8 a week, last four weeks 0.3 a week, mostly Strength Training Tue/Thu at 6 am, last one Thu, Dec 10 (18 days ago), earlier breaks: 42 days, back Tue, Nov 3, 1 no-show",
    "Booked ahead: Wed, Dec 30 5 PM METCON",
    "Came in as a lead: Oct 14, 2026, Referral, wanted open gym, brought up price",
    "On the list before: Mon, Dec 21",
    "  OPEN, due Tue, Dec 29: Ask about the knee",
    "  Dec 20, 10:00 AM, Sam: Bad knee, back in January",
    "Messages (10 by people since October, 0 automatic), the last 8:\n  Dec 12, 10:00 AM Sam (text): Message 2\n  Dec 13, 10:00 AM THEM (text): Message 3",
  ]) assert.ok(card.includes(part), `${part}\n---\n${card}`);
  assert.doesNotMatch(card, /undefined|null|NaN|Message 1\b/);
});

test("a card says what isn't known, and what no classes means", () => {
  const card = cardText(member("1", "Bo New", { plan: "Founders Open Gym", since: "2027-02-01", newSince: "2026-12-24", startsOn: "2027-02-01", booked: null, signupUnfinished: true, hold: { from: "2026-12-01", until: null }, url: null }), NOW);
  for (const part of ["THE PLAN ONLY STARTS Feb 1, 2027", "sign-up never finished", "ON HOLD", "NEW: signed up 4 days ago", "Classes: none on record (open gym members mostly don't book", "Booked ahead: not known", "they have no contact in Kilo"]) assert.ok(card.includes(part), `${part}\n${card}`);
  assert.doesNotMatch(card, /with us since/); // it hasn't begun
  assert.match(cardText(member("2", "Cy", { hold: { from: "2027-01-05", until: "2027-02-01" } }), NOW), /HOLD FROM Jan 5, 2027 until Feb 1, 2027/);
  assert.equal(moneyLine(member("3", "Di Owes", { owes: owing(112), cardFailed: { day: "2026-12-28", reason: "declined" } })), "- Di Owes (member 3) owes $112: Thu, Dec 3 Unlimited Classes $112. Card refused Mon, Dec 28 (declined)");
  assert.equal(moneyLine(member("4", "Ed Unsigned", { flag: "not_charged" })), "- Ed Unsigned (member 4) isn't being charged: the sign-up was never finished in GymMaster, so none of their bills runs");
});

test("a card of somebody whose bill nobody asks for now says so", () => {
  const held = member("1", "Bo", { owes: owing(64), flag: null, hold: { from: "2026-12-20", until: "2027-01-15" }, quiet: { days: 20, last: null } });
  assert.match(cardText(held, NOW), /\nMoney: owes \$64, not asked for during the hold\n/);
  assert.match(cardText({ ...held, hold: null }, NOW), /\nMoney: owes \$64, not asked for now\n/);
});

test("a card says when nobody has written to them since they joined", () => {
  const card = (since: string, ...said: ReturnType<typeof says>[]) => cardText(member("1", "Bo", { since, talk: talk(...said) }), NOW).includes("nobody of ours has written or talked to them since they joined");
  const before = says("us", "11-17 11:00", "See you tomorrow!");
  assert.equal(card("2026-11-18", before), true); // written to as a lead, not as a member
  assert.equal(card("2026-11-18", before, says("us", "11-20 10:00", "rang, nobody picked up", { call: "missed" })), true);
  assert.equal(card("2026-11-18", before, says("us", "11-20 10:00", "Welcome!")), false);
  assert.equal(card("2026-11-18", says("them", "11-20 10:00", "talked on the phone, 3 min", { call: "talked" })), false);
  assert.equal(card("2026-08-03"), false); // before Kilo's log begins there is no telling
});

test("the story: money of both accounts, the household, classes, words", () => {
  const story = storyText(
    {
      member: { ...full, owes: owing(148), paidBy: null, paysFor: [{ memberId: "78", name: "Bo Sample" }] },
      bill: { owes: 0, failedAttempts: [{ date: "2026-12-08", status: "FAILED", amount: 148, reason: "Your card was declined.", note: null }], nextBills: [] } as never,
      payments: [{ day: "2026-10-05", amount: 133.9, what: "Gym Memberships", how: "Billing", account: "old" }, { day: "2026-12-05", amount: -20, what: "Refund", how: null, account: "new" }],
      oldBalance: 253.9,
      visits: [{ day: "2026-12-08", time: "6 AM", what: "class", result: "Booking" }, { day: "2026-12-10", time: "6 AM", what: "Strength Training", result: "Showed late" }],
      household: [{ facts: member("78", "Bo Sample"), how: "they pay for" }],
      off: null,
      onTab: [{ when: "Dec 8", what: "$148 failed: card declined" }],
      meetings: [{ day: "2026-11-02", title: "Founders", text: "Ada missed September", url: "https://notes.example/1" }],
    },
    NOW,
  );
  for (const part of [
    "In short, as the Payments tab on /kpi tells it:\n  Dec 8: $148 failed: card declined\nCard tries that failed:\n",
    "UNPAID NOW: $148\n  Dec 3, 2026 Unlimited Classes: $148",
    "GymMaster's own balance says $0, which is wrong here",
    "  Dec 8, 2026 $148: Your card was declined.",
    "  Dec 5, 2026 -$20, Refund (new account)\n  Oct 5, 2026 $133.90, Gym Memberships, Billing (old account)",
    "The old account still shows $253.90 owed. It raises bills it never sends, so that isn't counted as owed.",
    "THEY PAY FOR Bo Sample (member 78)",
    "Unpaid on Bo Sample: nothing",
    "  Thu, Dec 10 6 AM Strength Training: Showed late\n  Tue, Dec 8 6 AM class: booked, nobody marked whether they came",
    "Message 0",
    "  Mon, Nov 2 Founders: Ada missed September https://notes.example/1",
  ]) assert.ok(story.includes(part), `${part}\n---\n${story}`);
  assert.doesNotMatch(story, /undefined|null|NaN|Taken off|Nobody asks/);
});

test("the story says why nobody is asked for what is unpaid: on hold, taken off, not a member; and who isn't charged", () => {
  const empty = { payments: [], oldBalance: null, visits: [], household: [], off: null, onTab: null, meetings: [] };
  const bill = { owes: 0, failedAttempts: [{ date: "2026-12-24", status: "NOTSENT", amount: 64, reason: null, note: null }], nextBills: [] } as never;
  const held = member("1", "Bo", { owes: owing(64), flag: null, hold: { from: "2026-12-20", until: "2027-01-15" } });
  const told = (more: Partial<Parameters<typeof storyText>[0]>) => storyText({ member: held, bill, ...empty, ...more }, NOW);
  assert.match(told({}), /\nNobody asks them for it now: they are on hold until Jan 15, 2027, and it counts again after that if it is still unpaid\.\nBills GymMaster never sent to the card: Dec 24, 2026 \$64\n/);
  assert.match(told({ member: { ...held, hold: null } }), /\nIt doesn't count as owed now: they aren't on the list of members\.\n/);
  const off = { memberId: "1", name: "Bo", since: NOW, reason: "leaving in January" };
  assert.match(told({ off }), /\nTaken off the sales list by a founder on Dec 28, 2026, in their words: leaving in January\. Since then they don't count as owing, there or on the Payments tab\.\n/);
  assert.doesNotMatch(told({ off }), /Nobody asks/); // one reason is enough
  assert.match(told({ member: member("1", "Bo", { flag: "not_charged" }) }), /\nUNPAID NOW: nothing\nNOT BEING CHARGED: the sign-up was never finished in GymMaster, so none of their bills runs\.\n/);
});
