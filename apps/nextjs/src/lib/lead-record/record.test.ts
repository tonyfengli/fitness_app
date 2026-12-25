/**
 * Counting the leads, one lead's page, and what to fix in Kilo (no network). Everybody here is invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/record.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { KiloMessage } from "../kilo-leads-core";
import type { LogFacts, Visit } from "./facts";
import type { LeadRow, Reading } from "./store";
import { answerCounts, ANSWERS } from "./answers";
import { EMPTY_LOG, GONE, NOT_A_REAL_LEAD, UNKNOWN_CALLER } from "./facts";
import { fixesFor, fixList } from "./fixes";
import { countFunnel, needsReading, notNowAt, onRecord, owedTo, peopleAt, readAsNotALead, readingList, saidNoAt, stopOf, waitingOnUs } from "./funnel";
import { checkLists, monthsListed, type ListMonth } from "./lists";
import { ownWords } from "./own-words";
import { conversation, leadPage, pageCode, readCode } from "./page";

const NOW = new Date("2026-12-24T20:00:00Z");
const TODAY = "2026-12-24";
const at = (when: string) => new Date(`2026-${when.replace(" ", "T")}:00-08:00`);

let n = 0;
function lead(over: Omit<Partial<LeadRow>, "log"> & { log?: Partial<LogFacts> } = {}): LeadRow {
  n++;
  const { log, ...rest } = over;
  return {
    id: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`, businessId: "b", kiloId: `k${n}`, name: `Lead ${n}`, cameInAt: at("12-01 09:00"), loaded: false, leftOut: null,
    source: "Instagram ads", sourceFrom: "kilo", wants: null, owner: "Sam", card: "New Lead", cardStatus: "open", reachedOutAt: null, reachedOutBy: null, talkedAt: null, bookedOn: null, showedOn: null, joinedOn: null,
    joinedPlan: null, listed: null, noShowOn: null, nextVisitOn: null, unmarkedOn: null, lastWordAt: null, lastWordBy: null, optedOut: false, memberId: null, matchedBy: null, seen: "1", checkedAt: NOW, ...rest,
    log: { ...EMPTY_LOG, hadCard: true, ...log },
  };
}
const talked = (over: Parameters<typeof lead>[0] = {}) => lead({ reachedOutAt: at("12-01 10:00"), talkedAt: at("12-01 11:00"), lastWordAt: at("12-01 11:00"), lastWordBy: "them", ...over, log: { conversationId: "conv", theirMessages: 1, theirLastAt: at("12-01 11:00").toISOString(), ...over?.log } });
const reading = (l: LeadRow, over: Partial<Reading> = {}): Reading => ({ id: "r", businessId: "b", leadId: l.id, isLead: true, wants: "classes", blocker: "price", interest: "interested", promised: "nothing", summary: "Asked about the price.", readUpTo: at("12-02 09:00"), readBy: "grok", readAt: at("12-02 09:00"), ...over });
const readings = (...r: Reading[]) => new Map(r.map((x) => [x.leadId, x]));
const NONE = new Map<string, Reading>();

test("everyone is in one place, and the furthest thing that happened decides", () => {
  const stop = (over: Partial<LeadRow>) => stopOf(lead(over), TODAY);
  assert.equal(stop({}), "untouched");
  assert.equal(stop({ reachedOutAt: at("12-01 10:00") }), "no_answer");
  assert.equal(stop({ talkedAt: at("12-01 10:00") }), "talked");
  assert.equal(stop({ talkedAt: at("12-01 10:00"), bookedOn: "2026-12-05" }), "missed");
  assert.equal(stop({ bookedOn: "2026-12-05", nextVisitOn: "2026-12-26" }), "coming");
  assert.equal(stop({ bookedOn: "2026-12-05", nextVisitOn: "2026-12-06" }), "missed", "a visit that has passed isn't still to come");
  assert.equal(stop({ showedOn: "2026-12-06", nextVisitOn: "2026-12-26" }), "showed");
  assert.equal(stop({ joinedOn: "2026-12-06" }), "joined");
  assert.equal(stop({ joinedOn: "2026-12-06", listed: "left" }), "left");
});

test("the funnel: a lead stays in the month they came in, and joining counts as having come", () => {
  const all = [
    lead({ cameInAt: at("11-30 23:30") }),
    talked({ cameInAt: at("12-01 00:30") }),
    lead({ joinedOn: "2026-12-20", cameInAt: at("11-02 09:00") }), // paid, not on the list yet
    lead({ joinedOn: "2026-11-20", cameInAt: at("11-02 09:00"), listed: "left" }),
    lead({ showedOn: "2026-12-20", bookedOn: "2026-12-18", cameInAt: at("12-10 09:00"), source: "Google" }),
  ];
  const f = countFunnel(all, NONE, "month", {}, TODAY);
  assert.deepEqual(f.total, { cameIn: 5, reachedOut: 1, talked: 1, booked: 3, showed: 3, joined: 2, stayed: 1 });
  assert.deepEqual(f.groups.map((g) => [g.name, g.cameIn, g.joined, g.stayed]), [["2026-11", 3, 2, 1], ["2026-12", 2, 0, 0]]);
  assert.equal(f.stops.reduce((s, x) => s + x.count, 0), 5, "nobody is missing or counted twice");
  assert.deepEqual(countFunnel(all, NONE, "source", {}, TODAY).groups.map((g) => [g.name, g.cameIn]), [["Instagram ads", 4], ["Google", 1]]);
  assert.equal(countFunnel(all, NONE, "month", { from: "2026-12" }, TODAY).total.cameIn, 2);
  assert.equal(countFunnel(all, NONE, "month", { to: "2026-11" }, TODAY).total.cameIn, 3);
  assert.equal(countFunnel(all, NONE, "month", { source: "Google" }, TODAY).total.cameIn, 1);
  assert.equal(countFunnel(all, NONE, "month", { source: "Google", to: "2026-11" }, TODAY).total.cameIn, 0);
});

test("a source or a person nobody has on record is an error that names the ones there are, never a count of zero", () => {
  const all = [lead({ owner: "Dana S.", source: "Google" }), lead({ owner: "Dale", source: "Instagram ads" }), lead({ owner: null, source: "Instagram" })];
  assert.equal(onRecord("owner", " dana", all), "Dana S.");
  assert.equal(onRecord("source", "instagram", all), "Instagram", "exactly one name, though another begins with it");
  for (const none of ["nobody", "No owner", "no one"]) assert.equal(onRecord("owner", none, all), "nobody");
  assert.equal(onRecord("owner", undefined, all), undefined);
  assert.throws(() => onRecord("owner", "Da", all), /"Da" isn't one owner on record\. There are: Dale, Dana S\., nobody\.$/);
  assert.throws(() => onRecord("source", "Google Ads", all), /There are: Google, Instagram, Instagram ads\.$/);
  assert.equal(countFunnel(all, NONE, "owner", { owner: "nobody" }, TODAY).total.cameIn, 1);
  assert.deepEqual(countFunnel(all, NONE, "owner", {}, TODAY).groups.map((g) => g.name), ["Dale", "Dana S.", "nobody"]);
});

test("an old list and the ones left out are told apart, and one who only reads like no lead still counts", () => {
  const pitch = talked();
  const closed = lead({ leftOut: NOT_A_REAL_LEAD });
  const all = [lead(), lead({ loaded: true }), lead({ leftOut: "already a member" }), lead({ leftOut: GONE }), lead({ leftOut: UNKNOWN_CALLER, log: { missedCallAt: at("12-01 09:00").toISOString() } }), lead({ leftOut: UNKNOWN_CALLER }), pitch, closed];
  const f = countFunnel(all, readings(reading(pitch, { isLead: false })), "month", {}, TODAY);
  assert.deepEqual([f.total.cameIn, f.oldList.cameIn, f.callsToReturn], [2, 1, 1]);
  assert.deepEqual(f.leftOut, [{ reason: UNKNOWN_CALLER, count: 2 }, { reason: "already a member", count: 1 }, { reason: GONE, count: 1 }, { reason: NOT_A_REAL_LEAD, count: 1 }], "a contact somebody deleted is told too");
});

test("asking about some of the leads: the ones not counted and the calls to return are about those too", () => {
  const rang = { leftOut: UNKNOWN_CALLER, source: "Called us", log: { missedCallAt: at("12-01 09:00").toISOString() } };
  const all = [lead({ source: "Google" }), lead({ source: "Google", leftOut: "already a member" }), lead(rang), lead({ ...rang, cameInAt: at("11-01 09:00") }), lead({ leftOut: "already a member", cameInAt: at("11-01 09:00") })];
  const some = (filter: Parameters<typeof countFunnel>[3]) => { const f = countFunnel(all, NONE, "month", filter, TODAY); return [f.total.cameIn, f.leftOut.map((r) => `${r.reason} ${r.count}`), f.callsToReturn]; };
  assert.deepEqual(some({}), [1, ["already a member 2", `${UNKNOWN_CALLER} 2`], 2]);
  assert.deepEqual(some({ from: "2026-12" }), [1, ["already a member 1", `${UNKNOWN_CALLER} 1`], 1]);
  assert.deepEqual(some({ from: "2026-12", source: "Google" }), [1, ["already a member 1"], 0]);
});

test("next to the finalized lists: every new member came in as a lead, from the old list, or never was one", () => {
  const list = (month: string, members: string[], joined: string[]): ListMonth => ({ month, members: new Set(members), joined: joined.map((memberId) => ({ memberId, name: `Member ${memberId}` })) });
  const lists = [list("2026-09", ["1", "2"], ["2"]), list("2026-10", ["1", "2", "3", "4"], ["3", "4"]), list("2026-11", ["2", "4", "5", "6", "1"], ["5", "6", "1"])];
  const pitch = lead({ memberId: "6", leftOut: NOT_A_REAL_LEAD });
  const all = [
    lead({ memberId: "3", loaded: true, joinedOn: "2026-10-20", cameInAt: at("10-13 09:00") }),
    lead({ memberId: "5", leftOut: "test contact" }), lead({ memberId: "5", joinedOn: "2026-11-05" }), // two contacts: the lead speaks for them
    pitch,
    lead({ memberId: "8", name: "Paid Only", joinedOn: "2026-11-09" }), lead({ memberId: "9", joinedOn: "2026-12-09" }), // December isn't finalized yet
    lead({ memberId: "10", joinedOn: "2026-11-09", listed: "now" }), lead({ joinedOn: "2026-11-09" }),
  ];
  const check = checkLists(all, lists);
  assert.deepEqual(check.months.map((m) => [m.month, m.newMembers, m.leads, m.oldList, m.others.map((o) => `${o.memberId}: ${o.why}`)]), [
    ["2026-10", 2, 0, 1, ["4: no matching contact in Kilo"]],
    ["2026-11", 3, 1, 0, [`6: ${NOT_A_REAL_LEAD}`, "1: a member before"]],
  ], "September is from before there were leads");
  assert.deepEqual(checkLists(all, lists, { from: "2026-10", to: "2026-10" }).notListed, [], "asked about one month: only who joined in it");
  assert.deepEqual(check.notListed, [{ memberId: "8", name: "Paid Only", joinedOn: "2026-11-09" }]);
  assert.deepEqual(checkLists(all, lists, { from: "2026-11" }).months.map((m) => m.month), ["2026-11"]);
  assert.deepEqual(checkLists([], lists), { months: [], notListed: [] });
  assert.deepEqual(Object.fromEntries(monthsListed([...lists, list("2026-12", ["3"], [])])), { 1: ["2026-09", "2026-10", "2026-11"], 2: ["2026-09", "2026-10", "2026-11"], 3: ["2026-10", "2026-12"], 4: ["2026-10", "2026-11"], 5: ["2026-11"], 6: ["2026-11"] }, "someone who left and came back has a gap");
});

test("waiting on us: something of theirs still needs an answer", () => {
  const owed = { at: at("12-02 09:00").toISOString(), last: at("12-02 09:00").toISOString(), how: "text", asks: "yes" as const };
  assert.equal(waitingOnUs(talked({ log: { owed } })), true);
  assert.equal(waitingOnUs(talked()), false, "the last word was theirs, and it was thanks");
  assert.equal(waitingOnUs(talked({ optedOut: true, log: { owed } })), false);
  assert.equal(waitingOnUs(talked({ joinedOn: "2026-12-20", log: { owed } })), false);
  const maybe = { ...owed, asks: "maybe" as const };
  const people = peopleAt([talked({ name: "Later", lastWordBy: "us", lastWordAt: at("12-20 09:00") }), talked({ name: "A no?", log: { owed: maybe } }), talked({ name: "Waiting", log: { owed } }), talked({ name: "Out", optedOut: true, log: { owed: maybe } }), lead({ name: "Elsewhere" })], NONE, "talked", {}, TODAY);
  assert.deepEqual(people.map((p) => [p.name, p.waitingOnUs, p.maybeNo]).slice(0, 3), [["Waiting", true, false], ["A no?", false, true], ["Later", false, false]], "what may be a no isn't waiting for an answer: it is to be read first");
  assert.deepEqual([people.at(-1)!.name, people.at(-1)!.maybeNo], ["Out", false], "someone who opted out isn't written to either way");
  assert.equal(countFunnel([talked({ log: { owed: maybe } }), talked({ log: { owed } })], NONE, "month", {}, TODAY).stops.find((s) => s.stop === "talked")!.waitingOnUs, 1);
});

test("not now: the last thing they said, whatever we wrote after it, until they are in touch, book or come", () => {
  const t = (when: string, more: object) => ({ at: at(when).toISOString(), by: "them" as const, how: "text", ...more });
  const maybe = t("12-05 09:00", { asks: "maybe" });
  const ours = t("12-05 10:00", { by: "us" });
  const said = (touches: object[], visits: object[] = []) => notNowAt(talked({ log: { touches, visits } as Partial<LeadRow["log"]> }));
  assert.equal(said([maybe]), maybe.at);
  assert.equal(said([maybe, ours, t("12-05 11:00", { asks: "no" })]), maybe.at, "'thanks' takes nothing back");
  assert.equal(said([maybe, ours, t("12-08 11:00", { asks: "yes" })]), null);
  assert.equal(said([maybe, t("12-08 11:00", { how: "call", asks: "yes" })]), null, "they rang");
  assert.equal(said([maybe, t("12-08 11:00", { by: "us", how: "call", spoke: true })]), null, "we spoke since");
  assert.equal(said([maybe, t("12-08 11:00", { by: "us", how: "call" })]), maybe.at, "nobody picked up");
  assert.equal(said([maybe, t("12-08 11:00", { asks: "no", refused: true })]), null, "that is a no");
  const visit = (when: string, result: string, bookedAt: string | null = null) => ({ at: at(when).toISOString(), what: "Free Class", result, bookedAt: bookedAt && at(bookedAt).toISOString(), settledAt: null });
  assert.equal(said([maybe], [visit("12-09 09:00", "came")]), null);
  assert.equal(said([maybe], [visit("12-09 09:00", "missed", "12-07 09:00")]), null, "booked after it");
  assert.equal(said([maybe], [visit("12-06 09:00", "missed", "12-02 09:00")]), maybe.at, "booked before it, and didn't come");
  assert.equal(notNowAt(lead()), null);
});

test("waiting on us: not once they came in, and someone who opted out only when they rang", () => {
  const owed = { at: at("12-02 09:00").toISOString(), last: at("12-04 09:00").toISOString(), how: "text", asks: "yes" as const };
  const came = (when: string, result: Visit["result"]): Visit => ({ at: at(when).toISOString(), what: "Free Class", result, bookedAt: null, settledAt: null });
  const row = (over: Parameters<typeof talked>[0], ...visits: Visit[]) => talked({ ...over, log: { owed, ...over?.log, ...{ visits } } });
  assert.equal(waitingOnUs(row({}, came("12-04 18:00", "came"))), false, "we talked when they came");
  for (const other of [came("12-03 18:00", "came"), came("12-04 18:00", "missed")]) assert.equal(waitingOnUs(row({}, other)), true, "before their last word, or never");
  assert.equal(waitingOnUs(row({ optedOut: true })), false);
  assert.deepEqual(owedTo(row({ optedOut: true, log: { owed: { ...owed, how: "call" } } }))?.how, "call", "they can be called back");
  // A row from before these rules has no word on it: then the last one decides, as it did
  const old = (over: Parameters<typeof talked>[0] = {}) => { const l = talked(over); const { owed: _, ...log } = l.log; return { ...l, log }; };
  assert.deepEqual([waitingOnUs(old()), waitingOnUs(old({ lastWordBy: "us" })), waitingOnUs(old({ joinedOn: "2026-12-20" })), waitingOnUs(old({ log: { saidNo: true } }))], [true, false, false, false]);
});

test("a no counts until they ask, ring or come in", () => {
  const no = { at: at("12-05 09:00").toISOString(), by: "them" as const, how: "text", asks: "no" as const, refused: true as const };
  const visit = (when: string, result: Visit["result"]): Visit => ({ at: at(when).toISOString(), what: "Free Class", result, bookedAt: null, settledAt: null });
  const row = (...visits: Visit[]) => talked({ log: { saidNo: true, touches: [no], ...{ visits } } });
  assert.equal(saidNoAt(row()), no.at);
  assert.equal(saidNoAt(row(visit("12-04 09:00", "came"), visit("12-08 09:00", "missed"))), no.at, "what they booked and didn't come to takes nothing back");
  assert.equal(saidNoAt(row(visit("12-08 09:00", "came"))), null);
  assert.equal(saidNoAt(talked({ log: { touches: [no] } })), null, "they have asked for something since");
});

test("read once: only someone who wrote again is up for reading again", () => {
  const l = talked();
  assert.equal(needsReading(l), true);
  assert.equal(needsReading(l, reading(l)), false);
  const again = { theirLastAt: at("12-03 09:00").toISOString() };
  assert.equal(needsReading(talked({ log: again }), reading(l)), true);
  assert.equal(needsReading(talked({ lastWordBy: "us", lastWordAt: at("12-05 09:00"), log: { ourMessages: 3 } }), reading(l)), false, "what we wrote since is nothing new to read");
  assert.equal(needsReading(lead()), false, "nothing to read");
  assert.equal(needsReading(talked({ leftOut: "already a member" })), false);
  const gone = talked({ log: { conversationId: null } });
  assert.equal(needsReading(gone), false, "Kilo doesn't have it any more");
  assert.deepEqual(countFunnel([gone], NONE, "month", {}, TODAY).read, []);
  assert.equal(countFunnel([gone], readings(reading(gone)), "month", {}, TODAY).read[0]?.read, 1, "what was found when it was still there counts");
});

test("someone who reads like no lead: a flag until a person decides, up for reading when they write again, and no flag once they come or join", () => {
  const seller = talked();
  const not = reading(seller, { isLead: false });
  assert.deepEqual([readAsNotALead(seller, not), needsReading(seller, not)], [true, false]);
  assert.deepEqual(fixesFor(seller, not, NOW).filter((f) => f.kind === "not_a_lead").map((f) => f.detail), ['"Asked about the price." If that is right, close the card with the reason "Not a real lead". Until then they count']);
  const again = talked({ log: { theirLastAt: at("12-09 09:00").toISOString() } });
  assert.deepEqual([readAsNotALead(again, not), needsReading(again, not)], [true, true]);
  assert.deepEqual(readingList([again], readings({ ...not, leadId: again.id }), TODAY).map((l) => l.id), [again.id]);
  for (const over of [{ showedOn: "2026-12-10" }, { joinedOn: "2026-12-10" }, { leftOut: NOT_A_REAL_LEAD }]) assert.equal(readAsNotALead(talked(over), not), false);
  assert.equal(readAsNotALead(seller, reading(seller)), false);
});

test("who to read first: those who talked and never booked, then those who came and didn't join; an old list last", () => {
  const all = [talked({ name: "joined", joinedOn: "2026-12-20" }), talked({ name: "old", loaded: true }), talked({ name: "came", showedOn: "2026-12-20" }), talked({ name: "early" }), talked({ name: "late", lastWordAt: at("12-20 09:00") })];
  assert.deepEqual(readingList(all, NONE, TODAY).map((l) => l.name), ["late", "early", "came", "joined", "old"]);
});

test("the answers are counted, most first, next to how many are still unread", () => {
  const [a, b, c, d] = [talked(), talked(), talked(), talked()] as [LeadRow, LeadRow, LeadRow, LeadRow];
  const f = countFunnel([a, b, c, d], readings(reading(a), reading(b), reading(c, { blocker: "schedule" })), "month", {}, TODAY);
  const read = f.read.find((r) => r.stop === "talked")!;
  assert.deepEqual([read.read, read.toRead], [3, 1]);
  assert.deepEqual(read.answers.blocker, [{ answer: "price", means: ANSWERS.blocker.price, count: 2 }, { answer: "schedule", means: ANSWERS.blocker.schedule, count: 1 }]);
  assert.deepEqual(answerCounts([reading(a, { blocker: "a choice that is gone" })]).blocker, [{ answer: "a choice that is gone", means: "a choice that is gone", count: 1 }]);
});

let m = 0;
const msg = (when: string, body: string, over: Partial<KiloMessage> = {}): KiloMessage => ({ id: `m${++m}`, dateAdded: at(when).toISOString(), messageType: "TYPE_SMS", direction: "inbound", body, ...over });
const us = { direction: "outbound", source: "app", userId: "u-sam" };
const robot = { direction: "outbound", source: "workflow", userId: "u-sam" };
const who = (id?: string | null) => (id === "u-sam" ? "Sam" : null);

test("a page holds what people wrote, the question an answer belongs to, and the calls; not the automatic texts", () => {
  const log = [
    msg("12-01 09:00", "Welcome to the gym!", robot),
    msg("12-01 09:05", `${"We have so much to offer. ".repeat(20)}Are you looking for classes or open gym?`, robot),
    msg("12-01 09:20", "Classes. Call me at (714) 555-0101 or write to robin@example.com"),
    msg("12-01 10:00", "It's $148 a month", us),
    msg("12-02 09:00", "", { messageType: "TYPE_CALL", direction: "outbound", userId: "u-sam", meta: { call: { duration: 250, status: "completed" } } }),
    msg("12-02 10:00", "Nervous about her knee", { messageType: "TYPE_INTERNAL_COMMENT", direction: undefined, userId: "u-sam" }),
    msg("12-03 10:00", "Just checking in!", robot),
  ];
  const { lines, lastAt } = conversation(log, who);
  assert.deepEqual(lines.map((l) => l.text.slice(0, 24)), ["(automatic) …so much to ", "them: Classes. Call me a", "Sam: It's $148 a month", "Sam called, talked 4 min", "note by Sam: Nervous abo"]);
  assert.match(lines[0]!.text, /Are you looking for classes or open gym\?$/);
  assert.ok(lines[0]!.text.length < 160);
  assert.match(lines[1]!.text, /\[number\] or write to \[email\]$/);
  assert.equal(lastAt?.getTime(), at("12-02 10:00").getTime(), "an automatic text is nothing new to read");
  assert.deepEqual(conversation([...log, ...log], who), { lines, lastAt }, "the same entry listed twice is one line");
});

test("our notes stand in the conversation where they belong: from their tab and the comments, the same one once", () => {
  const log = [msg("12-01 09:20", "Classes?"), msg("12-02 10:00", "Nervous about her knee. Call back Friday", { messageType: "TYPE_INTERNAL_COMMENT", direction: undefined, userId: "u-sam" }), msg("12-04 10:00", "Thanks!")];
  const tab = [
    { body: "NERVOUS ABOUT HER KNEE. CALL BACK", userId: "u-sam", dateAdded: at("12-02 10:04").toISOString() },
    { body: "Dana: She liked the class. (saved through Grok)", userId: "u-sam", dateAdded: at("12-06 10:00").toISOString() },
    { body: "Transferred from the other gym. Phone 714-555-0101", userId: null, dateAdded: at("12-01 08:00").toISOString() },
  ];
  const { lines, lastAt } = conversation(log, who, tab);
  assert.deepEqual(lines.map((l) => l.text), ["copied note: Transferred from the other gym. Phone [number]", "them: Classes?", "note by Sam: Nervous about her knee. Call back Friday", "them: Thanks!", "note by Dana: She liked the class."]);
  assert.equal(lastAt?.getTime(), at("12-04 10:00").getTime(), "a note on the tab doesn't put a lead up for reading again");
});

test("a closed card says what it was closed for", () => {
  const about = (closed: { at: string; reason: string | null }) => leadPage(talked({ card: "Day 11", cardStatus: "abandoned", log: { closed } as Partial<LogFacts> }), [], who, NOW).text.split("\n")[1]!;
  assert.match(about({ at: at("12-05 09:00").toISOString(), reason: "Price" }), / · card Day 11 \(abandoned: Price\)$/);
  assert.match(about({ at: at("12-05 09:00").toISOString(), reason: null }), / · card Day 11 \(abandoned: no reason given\)$/);
});

test("the text Kilo sends after a missed call is shown when they answer it, as an automatic one", () => {
  const { lines } = conversation([msg("12-01 09:02", "Sorry we missed your call! How can we help?", { ...us, userId: null }), msg("12-01 09:10", "Do you have open gym?")], who);
  assert.deepEqual(lines.map((l) => l.text), ["(automatic) Sorry we missed your call! How can we help?", "them: Do you have open gym?"]);
});

test("a staff note with nothing left of it counts as read, or its page would come back forever", () => {
  const { lines, lastAt } = conversation([msg("12-01 09:00", "Hi"), msg("12-02 09:00", "<p> </p>", { messageType: "TYPE_INTERNAL_COMMENT", direction: undefined, userId: "u-sam" })], who);
  assert.deepEqual([lines.length, lastAt?.getTime()], [1, at("12-02 09:00").getTime()]);
});

test("a page starts with the facts, and names an opted-out person as one not to text", () => {
  const l = talked({ name: "Robin Vale", wants: "open_gym", bookedOn: "2026-12-05", showedOn: "2026-12-06", optedOut: true, reachedOutBy: "Sam", log: { ourMessages: 2, automatic: 5, connectedCalls: 1 } });
  const page = leadPage(l, [msg("12-01 11:00", "Hi there")], who, NOW);
  const [head, about, now, counts, day, line] = page.text.split("\n");
  assert.equal(head, `== Robin Vale · code ${page.code}`);
  assert.match(about!, /^Came in Tue, Dec 1 · Instagram ads · open gym · owner Sam · card New Lead \(open\) · OPTED OUT/);
  assert.match(now!, /^Now: visited, hasn't joined\. we first reached out Tue, Dec 1 \(Sam\), they first talked to us Tue, Dec 1, booked Sat, Dec 5, came Sun, Dec 6\.$/);
  assert.match(counts!, /^1 message from them, 2 from us, 5 automatic, 1 call answered\. Last word: theirs, 23 days ago\.$/);
  assert.deepEqual([day, line], ["Tue, Dec 1", "  them: Hi there"]);
});

test("a page of someone who isn't counted says why, and one whose messages are gone says that", () => {
  const page = (l: LeadRow, r?: Reading) => leadPage(l, [], who, NOW, r).text.split("\n");
  assert.match(page(talked({ leftOut: "already a member" }))[2]!, /^Now: not counted as a lead \(already a member\)\. we first reached out/);
  const l = talked();
  assert.match(page(l, reading(l, { isLead: false }))[2]!, /^Now: talked to us, never booked \(read as not a lead: a person decides\)\. /);
  assert.equal(page(l).at(-1), "(Kilo doesn't have their messages any more.)");
  assert.doesNotMatch(page(lead()).join("\n"), /any more/);
});

test("a call on a page: talked, a voicemail, soon over, or nobody there", () => {
  const rang = (duration: number, status: string) => conversation([msg("12-01 09:00", "", { messageType: "TYPE_CALL", meta: { call: { duration, status } } })], who).lines[0]!.text;
  assert.equal(rang(40, "no-answer"), "they called, no answer");
  assert.equal(rang(40, "voicemail"), "they called and left a voicemail");
  assert.equal(rang(8, "voicemail"), "they called and got our voicemail");
  assert.equal(rang(12, "completed"), "they called, picked up and over after 12 s");
  assert.equal(rang(0, "completed"), "they called, no answer");
  assert.equal(rang(95, "completed"), "they called, talked 2 min");
  const we = (duration: number, ...after: KiloMessage[]) => conversation([msg("12-01 09:00", "", { ...us, messageType: "TYPE_CALL", meta: { call: { duration, status: "completed" } } }), ...after], who).lines[0]!.text;
  const tried = msg("12-01 09:02", "Just tried calling you!", us);
  assert.deepEqual([we(45), we(45, tried), we(8, tried), we(300, tried)], ["Sam called, talked 45 s", "Sam called, got their voicemail", "Sam called, no answer", "Sam called, talked 5 min"], "as the counts have it");
});

test("a long conversation keeps how it began and how it stands", () => {
  const long = Array.from({ length: 80 }, (_, i) => msg(`12-${String(1 + Math.floor(i / 4)).padStart(2, "0")} 0${1 + (i % 4)}:00`, `message ${i} ${"and more words ".repeat(12)}`));
  const page = leadPage(talked(), long, who, NOW).text;
  assert.ok(page.length < 6500, String(page.length));
  assert.match(page, /message 0 /);
  assert.match(page, /message 79 /);
  assert.match(page, /\(\d+ lines in between left out\)/);
  const kept = [...page.matchAll(/message (\d+) /g)].length;
  assert.equal(Number(/\((\d+) lines in between/.exec(page)![1]) + kept, 80);
  const noted = leadPage(talked(), long, who, NOW, undefined, [{ body: "Knee is bad", userId: "u-sam", dateAdded: at("12-10 05:00").toISOString() }]).text;
  assert.match(noted, /lines in between left out\)\nThu, Dec 10\n {2}note by Sam: Knee is bad\n/, "a note of ours from the middle stays");
});

test("the mail someone answered isn't theirs", () => {
  assert.equal(ownWords("Sounds good!\n\nOn Tue, Dec 1, 2026 at 9:00 AM Elev8 <x@y.com> wrote:\n> Hi Robin"), "Sounds good!");
  assert.equal(ownWords("<p>Yes &amp; thanks</p><blockquote>Hi Robin</blockquote>"), "Yes & thanks");
  assert.equal(ownWords("On the fence about price; the coach wrote: come by"), "On the fence about price; the coach wrote: come by", "only a mail's own heading is cut, and that has a date");
  assert.equal(ownWords(null), "");
});

test("a page's code says which lead, and how far they were read", () => {
  const l = talked();
  const wrote = at("12-01 11:00");
  const code = pageCode(l.id, wrote);
  assert.deepEqual(readCode(` ${code.toUpperCase()} `), { lead: l.id.slice(0, 8), readUpTo: wrote });
  assert.equal(needsReading(l, reading(l, { readUpTo: readCode(code)!.readUpTo })), false);
  const halfway = new Date(wrote.getTime() + 400);
  assert.ok(readCode(pageCode(l.id, halfway))!.readUpTo >= halfway, "never says less was read than was");
  for (const wrong of ["", "Robin Vale", "00000001", "zzzzzzzz-t3k9x1", `${code}; drop`]) assert.equal(readCode(wrong), null, wrong);
});

const kinds = (l: LeadRow, r?: Reading) => fixesFor(l, r).map((f) => f.kind);

test("what to fix: the card against what happened, one thing per step", () => {
  assert.deepEqual(kinds(lead()), []);
  assert.deepEqual(kinds(lead({ joinedOn: "2026-12-09", showedOn: "2026-12-08", bookedOn: "2026-12-07" })), ["joined_not_won"]);
  assert.deepEqual(kinds(lead({ joinedOn: "2026-12-09", card: "Won", cardStatus: "won" })), []);
  assert.deepEqual(kinds(lead({ card: "Won", cardStatus: "won" })), ["won_not_paid"]);
  assert.deepEqual(kinds(lead({ showedOn: "2026-12-08", bookedOn: "2026-12-07" })), ["showed_not_marked"]);
  assert.deepEqual(kinds(lead({ showedOn: "2026-12-08", log: { cardShowedAt: "2026-12-08T20:00:00Z" } })), [], "it said so once, whatever column it is in now");
  assert.deepEqual(kinds(lead({ bookedOn: "2026-12-07" })), ["booked_not_marked"]);
  assert.deepEqual(kinds(lead({ bookedOn: "2026-12-07", card: "No Show" })), []);
  assert.deepEqual(kinds(lead({ bookedOn: "2026-12-07", card: "Booking Confirmed", unmarkedOn: "2026-12-07" })), ["visit_not_marked"]);
});

test("what to fix: no card, no owner, no source, with what code can say about each", () => {
  const f = fixesFor(lead({ card: null, cardStatus: null, owner: null, source: "Instagram", sourceFrom: "first_contact" }));
  assert.deepEqual(f.map((x) => [x.kind, x.detail]), [
    ["no_card", "they had one and it was deleted, and nobody has the lead"],
    ["no_source", 'probably "Instagram", from how they first got in touch'],
  ]);
  assert.deepEqual(fixesFor(lead({ card: null, cardStatus: null, log: { hadCard: false } })).map((x) => x.detail), ["they never had one"]);
  assert.deepEqual(kinds(lead({ owner: null })), ["no_owner"], "a card nobody has");
  assert.deepEqual(kinds(lead({ card: null, cardStatus: null, loaded: true })), [], "an old list isn't worked card by card");
  assert.deepEqual(kinds(lead({ card: null, cardStatus: null, leftOut: "already a member" })), []);
});

test("a Won card without a payment: whether they were found in GymMaster at all is said", () => {
  const won = { card: "Won", cardStatus: "won" };
  assert.equal(fixesFor(lead(won))[0]!.detail, "the card is on Won (won); nobody in GymMaster has their number, email or full name");
  assert.equal(fixesFor(lead({ ...won, memberId: "501" }))[0]!.detail, "the card is on Won (won); in GymMaster they are #501");
});

test("a call to return is on the list whoever rang, unless they asked to be left alone", () => {
  const rang = { log: { missedCallAt: at("12-20 09:00").toISOString() } };
  assert.deepEqual(kinds(lead(rang)), ["call_to_return"]);
  assert.deepEqual(kinds(lead({ ...rang, leftOut: UNKNOWN_CALLER })), ["call_to_return"]);
  assert.deepEqual(kinds(lead({ ...rang, optedOut: true })), []);
  // Whoever got the voicemail comes first: it may say what the call was about
  const call = (when: string, ended?: "voicemail" | "short") => ({ at: at(when).toISOString(), by: "them" as const, how: "call", asks: "yes" as const, ...(ended && { ended }) });
  const caller = (name: string, ...touches: ReturnType<typeof call>[]) => lead({ name, leftOut: UNKNOWN_CALLER, log: { missedCallAt: touches[0]!.at, touches } });
  const list = fixList([caller("Rang out", call("12-22 09:00")), caller("Short", call("12-21 09:00", "short")), caller("Voicemail", call("12-10 09:00"), call("12-11 09:00", "voicemail"))], NONE);
  assert.deepEqual(list.map((f) => [f.name, f.detail]), [
    ["Voicemail", "called 2 times since Thu, Dec 10, got our voicemail: listen to it first, no name in Kilo"],
    ["Rang out", "called Tue, Dec 22, no name in Kilo"],
    ["Short", "called Mon, Dec 21, somebody picked up and it was over within half a minute, no name in Kilo"],
  ]);
});

test("the list is in the order that matters, and can be one person's", () => {
  const all = [lead({ owner: null }), lead({ card: "Won", cardStatus: "won", owner: "Dana" }), lead({ joinedOn: "2026-12-09" })];
  assert.deepEqual(fixList(all, NONE).map((f) => f.kind), ["joined_not_won", "won_not_paid", "no_owner"]);
  assert.deepEqual(fixList(all, NONE, "Dana").map((f) => f.kind), ["won_not_paid"]);
  assert.deepEqual(fixList(all, NONE, "nobody").map((f) => f.kind), ["no_owner"]);
});
