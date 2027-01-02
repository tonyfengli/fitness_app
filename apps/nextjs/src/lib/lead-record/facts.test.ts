/**
 * What counts as reached, talked, booked, showed and joined (no network). Everybody here is invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/facts.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { KiloContact } from "../kilo";
import type { KiloMessage } from "../kilo-leads-core";
import type { Appointment, Card, FormAnswers, Listed } from "./facts";
import { markMissedCallTexts } from "../kilo-leads-core";
import { cardSays, findInGym, formAnswers, gymIndex, leadFacts, loadedAtOnce, nameOf, NOT_A_REAL_LEAD, oncePerPerson, readLog, SECOND_CONTACT, sourceOf, wantIn } from "./facts";

const NOW = new Date("2026-12-24T20:00:00Z"); // noon in Anaheim
const TODAY = "2026-12-24";
const staff: Record<string, string> = { "u-sam": "Sam", "u-dana": "Dana" };
const who = (id?: string | null) => (id ? (staff[id] ?? null) : null);

let n = 0;
/** A message at a Pacific-winter time: "12-01 09:00" */
const at = (when: string) => new Date(`2026-${when.replace(" ", "T")}:00-08:00`).toISOString();
const msg = (when: string, over: Partial<KiloMessage>): KiloMessage => ({ id: `m${++n}`, dateAdded: at(when), messageType: "TYPE_SMS", direction: "inbound", ...over });
const them = (when: string, body: string, over: Partial<KiloMessage> = {}) => msg(when, { body, ...over });
const us = (when: string, body: string, over: Partial<KiloMessage> = {}) => msg(when, { body, direction: "outbound", source: "app", userId: "u-sam", ...over });
const robot = (when: string, body = "Thanks for reaching out!", over: Partial<KiloMessage> = {}) => msg(when, { body, direction: "outbound", source: "workflow", userId: "u-sam", ...over });
const call = (when: string, direction: "inbound" | "outbound", duration: number, status = "completed") =>
  msg(when, { messageType: "TYPE_CALL", direction, userId: direction === "outbound" ? "u-dana" : null, meta: { call: { duration, status } } });
const moved = (when: string, newStageName: string, status = "open", pipeline = "S2C") =>
  msg(when, { messageType: "TYPE_ACTIVITY_OPPORTUNITY", direction: undefined, activity: { title: "Opportunity updated", data: { status, pipeline, stage: { newStageName } } } });

const contact = (over: Partial<KiloContact> = {}): KiloContact => ({ id: "c1", firstName: "Robin", lastName: "Vale", phone: "+17145550101", email: "robin@example.com", tags: [], customFields: [], dateAdded: at("12-01 09:00"), source: "IG Ad", ...over });
const NO_ANSWERS: FormAnswers = { location: [], wants: [], heard: [] };

const booking = (id: string, name: string, day: string, result: string) => ({ "Member ID": id, Name: name, "Booking Date": day, "Booking Result": result, "Class Name": "Strength Training" });
const paid = (id: string, name: string, day: string, amount: string, over: Record<string, unknown> = {}) => ({
  "Member ID": id, Name: name, "Payment Date": day, "Payment Amount": amount, "Payment Details": "Membership Category: Classes - Unlimited", "Membership-Type Name": "Unlimited Classes", ...over,
});

/** On the member list now or not, and the finalized months they were on it, "2026-03 to 2026-06"; November is the last one finalized */
const listed = (now: boolean, months = "", finalized = "2026-11"): Listed => {
  const [first = "13", last = first] = months.split(" to ").map((m) => m.slice(5)).filter(Boolean);
  return { now, months: Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).filter((m) => m >= first && m <= last).map((m) => `2026-${m}`), finalized };
};
function facts(over: { contact?: Partial<KiloContact>; messages?: KiloMessage[]; card?: Card | null; appointments?: Appointment[]; loaded?: boolean; answers?: FormAnswers; bookings?: Record<string, unknown>[]; payments?: Record<string, unknown>[]; number?: string | null; list?: Listed; closed?: string } = {}) {
  const c = contact(over.contact);
  const gym = gymIndex([{ id: "501", name: "Robin Vale", phone: "(714) 555-0101", email: "robin@example.com" }], over.bookings ?? [], over.payments ?? [], TODAY);
  return leadFacts({ contact: c, answers: over.answers ?? NO_ANSWERS, loaded: over.loaded ?? false, owner: "Sam", card: over.card ?? null, appointments: over.appointments ?? [], log: readLog(over.messages ?? [], who), gym: findInGym(c, over.number ?? null, gym), list: over.list ?? listed(false), ...(over.closed && { closed: { at: at("12-20 15:00"), reason: over.closed } }), now: NOW });
}

test("an automatic text is not us reaching out, a person's is, and it carries their name", () => {
  const log = readLog([robot("12-01 09:00"), us("12-01 10:30", "Hi Robin, this is Sam"), them("12-01 11:00", "Hi! How much is it?")], who);
  assert.equal(log.reachedOutAt, at("12-01 10:30"));
  assert.equal(log.reachedOutBy, "Sam");
  assert.equal(log.talkedAt, at("12-01 11:00"));
  assert.deepEqual([log.theirMessages, log.ourMessages, log.automatic], [1, 1, 1]);
  assert.deepEqual([log.firstBy, log.lastWordBy, log.lastWordAt], ["us", "them", at("12-01 11:00")]);

  const robotOnly = readLog([robot("12-01 09:00")], who);
  assert.deepEqual([robotOnly.reachedOutAt, robotOnly.lastWordBy, robotOnly.firstBy], [null, null, null]);
});

test("a reply typed in Instagram itself counts, though Kilo has no name on it", () => {
  const log = readLog([them("12-01 09:00", "Do you have open gym?", { messageType: "TYPE_INSTAGRAM" }), us("12-01 09:05", "We do!", { messageType: "TYPE_INSTAGRAM", userId: null })], who);
  assert.equal(log.reachedOutAt, at("12-01 09:05"));
  assert.equal(log.reachedOutBy, null);
  assert.deepEqual([log.lastWordBy, log.firstBy, log.firstHow], ["us", "them", "Instagram"]);
});

test("Kilo's own answer to a missed call has no name on it either: nobody has called back yet", () => {
  const rang = call("12-01 09:00", "inbound", 0, "no-answer");
  const sorry = us("12-01 09:02", "Sorry we missed your call! How can we help?", { userId: null });
  const log = readLog([rang, sorry], who);
  assert.deepEqual([log.reachedOutAt, log.ourMessages, log.automatic, log.lastWordBy, log.missedCallAt], [null, 0, 1, "them", at("12-01 09:00")]);
  const unknown = { firstName: null, lastName: null, source: null };
  assert.equal(facts({ contact: unknown, messages: [rang, sorry] }).leftOut, "unknown caller", "an automatic text makes nobody a lead");
  assert.equal(facts({ contact: unknown, messages: [rang, sorry, them("12-01 09:10", "Do you have open gym?")] }).leftOut, null);
});

test("whoever rang and only got Kilo's own text still waits, with a login's name on that text too", () => {
  const rang = call("12-01 09:00", "inbound", 0, "no-answer");
  const text = us("12-01 09:02", "Hi this is Sam, I saw that we just missed your call how can I help?");
  const log = readLog(markMissedCallTexts([rang, text]), who);
  assert.deepEqual([log.reachedOutAt, log.ourMessages, log.automatic, log.missedCallAt, log.owed?.how], [null, 0, 1, at("12-01 09:00"), "call"]);
  const unknown = { firstName: null, lastName: null, source: null };
  assert.equal(facts({ contact: unknown, messages: markMissedCallTexts([rang, text]) }).leftOut, "unknown caller");
  const later = readLog(markMissedCallTexts([rang, text, us("12-01 11:00", "Hi, Sam here. How can I help?")]), who);
  assert.deepEqual([later.reachedOutAt, later.owed], [at("12-01 11:00"), null]);
});

test("calls: 30 seconds is a talk; ringing out, a voicemail box or a short call is not", () => {
  const talked = (m: KiloMessage) => readLog([m], who).talkedAt;
  assert.ok(talked(call("12-01 09:00", "outbound", 95)));
  assert.equal(talked(call("12-01 09:00", "outbound", 12)), null);
  assert.equal(talked(call("12-01 09:00", "outbound", 45, "voicemail")), null, "we talked to a voicemail box");
  assert.equal(talked(call("12-01 09:00", "outbound", 40, "no-answer")), null);
  assert.ok(talked(call("12-01 09:00", "inbound", 45, "voicemail")), "they left us a voicemail: they talked to us");
  const odd = { ...call("12-01 09:00", "inbound", 59, "no-answer"), status: "voicemail" };
  assert.ok(talked(odd), "sometimes only the entry itself says it was a voicemail");
  assert.equal(readLog([odd], who).owed?.how, "call", "and a voicemail is still to be answered");
  assert.ok(readLog([call("12-01 09:00", "outbound", 12)], who).reachedOutAt, "an unanswered call is still us reaching out");
});

test("a voicemail of ours is no talk: right after it we write that we tried", () => {
  const TRIED = "Hi Robin, just tried giving you a ring. Is texting better for you?";
  const rang = call("12-01 09:00", "outbound", 45);
  const log = (...after: KiloMessage[]) => { const l = readLog([rang, ...after], who); return [!!l.talkedAt, l.connectedCalls, l.touches[0]!.spoke ?? false]; };
  assert.deepEqual(log(), [true, 1, true], "nothing says it was a voicemail");
  assert.deepEqual(log(us("12-01 09:02", TRIED)), [false, 0, false]);
  assert.deepEqual(log(us("12-01 09:01", "Hi, this is Sam from the gym."), us("12-01 09:02", "Called you a minute ago and missed you!")), [false, 0, false], "in the second text");
  for (const said of ["Just tried calling you", "I tried to reach you just now", "Hey, I left you a voicemail", "Trying to get a hold of you!", "I just gave you a quick call about the free week", "Just tried reaching out, are you still looking?", "Here is my number for when you can give me a call back", "What time is good to connect with you?", "When would be a better time to talk?", "Do you have a minute to talk?", "Looks like our call got disconnected", "Hola, te llamé"]) assert.deepEqual(log(us("12-01 09:02", said)), [false, 0, false], said);
  for (const said of ["Great talking to you! Here is the waiver", "Nice speaking with you! Call me back at this number any time", "Are you still trying to reach your goals?", "We missed you at class", "We tried a new class", "What day is good for you to come in?", "When is the best time to train?", "I'll give you a call on Monday", "Text me back here", "He gave you a free class"]) assert.deepEqual(log(us("12-01 09:02", said)), [true, 1, true], said);
  assert.deepEqual(log(us("12-01 09:40", TRIED)), [true, 1, true], "that is about another call");
  assert.deepEqual(log(robot("12-01 09:02", TRIED)), [true, 1, true], "an automatic text knows nothing about it");
  assert.deepEqual(log(call("12-01 09:05", "outbound", 3), us("12-01 09:06", TRIED)), [true, 1, true], "it is about the second call");
  assert.equal(readLog([rang, them("12-01 09:01", "Can you text me?"), us("12-01 09:02", TRIED)], who).touches[0]!.spoke, true, "they were in touch in between");
  assert.ok(readLog([rang, us("12-01 09:02", TRIED)], who).reachedOutAt, "it is still us reaching out");
  assert.equal(readLog([call("12-01 09:00", "outbound", 300), us("12-01 09:20", TRIED)], who).connectedCalls, 1, "nobody leaves a voicemail of five minutes: they talked, and we tried again from another phone");
});

test("how a call of theirs ended: our voicemail, picked up and soon over, or it rang out", () => {
  const ended = (duration: number, status: string) => readLog([call("12-01 09:00", "inbound", duration, status)], who).touches[0]!.ended;
  assert.deepEqual([ended(50, "voicemail"), ended(11, "voicemail"), ended(12, "completed"), ended(0, "no-answer"), ended(0, "completed"), ended(90, "completed")], ["voicemail", "voicemail", "short", undefined, undefined, undefined]);
});

test("a missed call from them stays open until someone gets back to them", () => {
  const missed = call("12-01 09:00", "inbound", 0, "no-answer");
  assert.equal(readLog([missed], who).missedCallAt, at("12-01 09:00"));
  assert.equal(readLog([missed, robot("12-01 09:01")], who).missedCallAt, at("12-01 09:00"), "an automatic text is not someone");
  assert.equal(readLog([missed, us("12-02 10:00", "Sorry we missed you")], who).missedCallAt, null);
  assert.equal(readLog([missed, call("12-02 10:00", "inbound", 120)], who).missedCallAt, null, "they called again and we spoke");
  assert.equal(readLog([missed, us("12-02 10:00", "Sorry we missed you"), call("12-05 10:00", "inbound", 0, "no-answer")], who).missedCallAt, at("12-05 10:00"));
});

test("the same message listed twice counts once, and the order they arrive in doesn't matter", () => {
  const a = them("12-01 09:00", "Hi");
  const b = us("12-01 10:00", "Hello");
  assert.deepEqual(readLog([b, a, a, b], who), readLog([a, b], who));
  assert.equal(readLog([a, a], who).theirMessages, 1);
});

test("what the card said, whatever happened to it since; other boards don't count", () => {
  const log = readLog([moved("12-01 09:00", "New Lead"), moved("12-03 09:00", "Booking Confirmed"), moved("12-05 09:00", "Showed"), moved("12-20 09:00", "Abandoned", "abandoned"), moved("12-21 09:00", "Won", "won", "Member Retention")], who);
  assert.deepEqual([log.hadCard, log.cardBookedAt, log.cardShowedAt, log.cardWonAt], [true, at("12-03 09:00"), at("12-05 09:00"), null]);
  assert.deepEqual(cardSays("New Lead", "won"), { booked: true, showed: true, won: true });
  assert.deepEqual(cardSays("No Show", "open"), { booked: true, showed: false, won: false });
  assert.deepEqual(cardSays("Contacted", "open"), { booked: false, showed: false, won: false });
});

test("their last message says no: a clear one needs no answer, anything less is only flagged", () => {
  const said = (...bodies: string[]) => { const log = readLog(bodies.map((b, i) => them(`12-0${i + 1} 09:00`, b)), who); return log.saidNo ? "no" : log.owed?.asks === "maybe" ? "maybe" : log.owed ? "open" : "nothing"; };
  for (const no of ["Not interested, thanks", "No thank you", "STOP", "Please unsubscribe me", "Can you stop texting me?"]) assert.equal(said(no), "no", no);
  // "Have you trained before?" "No"
  for (const maybe of ["No", "nope.", "I'm not looking to lose weight, just to get strong", "I'm not interested in classes, only open gym"]) assert.equal(said(maybe), "maybe", maybe);
  assert.equal(said("No thanks. What about open gym?"), "open", "a no to one thing and a question about another");
  assert.equal(said("Not interested, thanks", "Actually, can I come Friday?"), "open");
  assert.equal(said("Not interested, thanks", "Have a great day!"), "no", "goodbye after a no takes nothing back");
  assert.equal(said("Please stop texting me", "I found another gym"), "no");
  assert.equal(said("How much is it?", "Never mind, not interested"), "no", "their question went with it");
  assert.equal(said("No worries, see you at 6"), "open");
});

test("what still needs an answer: since when, the last of it, and what ends it", () => {
  const standing = (...messages: KiloMessage[]) => { const { owed, saidNo } = readLog(messages, who); return [owed && [owed.at, owed.last, owed.how, owed.asks], saidNo]; };
  const first = them("12-01 09:00", "How much is it?");
  assert.deepEqual(standing(first, them("12-03 10:00", "Hello? Can I come Friday?", { messageType: "TYPE_INSTAGRAM" })), [[at("12-01 09:00"), at("12-03 10:00"), "Instagram", "yes"], false], "asked twice: it has waited since the first, and they last tried two days later");
  assert.deepEqual(standing(first, them("12-03 10:00", "No")), [[at("12-01 09:00"), at("12-03 10:00"), "text", "yes"], false], "one question among them is enough");
  assert.deepEqual(standing(first, us("12-01 10:00", "$148")), [null, false]);
  assert.deepEqual(standing(first, call("12-01 10:00", "inbound", 90)), [null, false], "they rang and we spoke");
  // Whoever rings after a no has something to say
  const no = them("12-02 09:00", "Not interested, thanks");
  assert.deepEqual(standing(first, no), [null, true]);
  assert.deepEqual(standing(no, call("12-05 09:00", "inbound", 0, "no-answer")), [[at("12-05 09:00"), at("12-05 09:00"), "call", "yes"], false]);
  assert.deepEqual(standing(no, call("12-05 09:00", "inbound", 90)), [null, false]);
  assert.deepEqual(standing(no, us("12-03 09:00", "No problem!"), them("12-03 09:05", "Maybe later")), [null, true], "a maybe after a no takes nothing back");
});

test("when they last wrote is theirs alone: our texts and staff notes don't move it", () => {
  const log = readLog([them("12-01 09:00", "How much is it?"), us("12-02 09:00", "$148"), msg("12-03 09:00", { messageType: "TYPE_INTERNAL_COMMENT", direction: undefined, userId: "u-sam", body: "Left her a voicemail" })], who);
  assert.deepEqual([log.theirLastAt, log.lastWordAt], [at("12-01 09:00"), at("12-02 09:00")]);
});

test("booked and showed: from Kilo's calendar or a GymMaster class, whichever came first", () => {
  const nothing = facts();
  assert.deepEqual([nothing.bookedOn, nothing.showedOn, nothing.joinedOn], [null, null, null]);

  const appointment = (day: string, status: string, made = "12-02 09:00"): Appointment => ({ startTime: at(`${day} 17:00`), dateAdded: at(made), status, calendar: "Free Class" });
  const kilo = facts({ appointments: [appointment("12-04", "showed")] });
  assert.deepEqual([kilo.bookedOn, kilo.showedOn, kilo.wants], ["2026-12-02", "2026-12-04", "classes"]);
  assert.equal(facts({ appointments: [appointment("12-04", "invalid")] }).bookedOn, null);

  const missed = facts({ appointments: [appointment("12-04", "noshow")] });
  assert.deepEqual([missed.bookedOn, missed.showedOn, missed.noShowOn], ["2026-12-02", null, "2026-12-04"]);

  const gym = facts({ bookings: [booking("501", "Robin Vale", "Dec 6 2026", "Showed")] });
  assert.deepEqual([gym.bookedOn, gym.showedOn, gym.memberId, gym.matchedBy], ["2026-12-06", "2026-12-06", "501", "phone"]);
  const cancelled = facts({ bookings: [booking("501", "Robin Vale", "Dec 6 2026", "Cancelled")] });
  assert.deepEqual([cancelled.bookedOn, cancelled.showedOn], ["2026-12-06", null]);
});

test("a visit in both systems is one, whichever way it was booked again", () => {
  const appointment = (when: string, status: string): Appointment => ({ startTime: at(when), dateAdded: at("12-02 09:00"), status, calendar: "Free Class" });
  const inGym = (day: string, time: string, result: string) => ({ ...booking("501", "Robin Vale", day, result), "Booking Start Time": time });
  const visits = (appointments: Appointment[], ...bookings: Record<string, unknown>[]) => facts({ appointments, bookings }).log.visits.map((v) => `${v.what} ${v.result}`);
  assert.deepEqual(visits([], inGym("Dec 8 2026", "5:00 PM", "Cancelled"), inGym("Dec 8 2026", "5:00 PM", "Showed")), ["Strength Training came"], "cancelled and booked again: GymMaster has two rows");
  // Gave up the 5 PM for the 5:30, and came: Kilo has both, GymMaster only the class they came to
  assert.deepEqual(visits([appointment("12-08 17:00", "cancelled"), appointment("12-08 17:30", "confirmed")], inGym("Dec 8 2026", "5:30 PM", "Showed late")), ["Free Class cancelled", "Free Class came"]);
  assert.deepEqual(visits([appointment("12-08 17:30", "confirmed"), appointment("12-08 17:00", "cancelled")], inGym("Dec 8 2026", "5:15 PM", "Showed late")), ["Free Class cancelled", "Free Class came"], "whichever Kilo lists first, and as near to one as to the other");
  assert.deepEqual(visits([appointment("12-08 17:00", "cancelled"), appointment("12-08 17:30", "confirmed")], inGym("Dec 8 2026", "5:15 PM", "Showed late")), ["Free Class cancelled", "Free Class came"]);
  assert.deepEqual(visits([appointment("12-08 17:00", "cancelled")], inGym("Dec 8 2026", "5:00 PM", "Showed late")), ["Free Class cancelled"], "GymMaster says that about people who cancelled, too");
  assert.deepEqual(visits([appointment("12-08 17:00", "cancelled")], inGym("Dec 8 2026", "5:00 PM", "Showed")), ["Free Class came"], "but not that they checked in at the door");
  // It is noon: this morning's class is over by the clock, and GymMaster still has it as booked
  assert.deepEqual(visits([appointment("12-24 09:00", "confirmed")], inGym("Dec 24 2026", "9:00 AM", "Booking")), ["Free Class ahead"]);
  assert.deepEqual(visits([appointment("12-24 09:00", "confirmed")]), ["Free Class unmarked"], "a tour GymMaster doesn't know goes by the clock");
});

test("a visit still to come is booked, not showed; a class later today or this week is the next visit", () => {
  const gym = (day: string, result: string) => { const f = facts({ bookings: [booking("501", "Robin Vale", day, result)] }); return [f.bookedOn, f.showedOn, f.nextVisitOn, f.noShowOn]; };
  assert.deepEqual(gym("Dec 27 2026", "Booking"), [TODAY, null, "2026-12-27", null]);
  assert.deepEqual(gym("Dec 27 2026", "Cancelled"), [TODAY, null, null, null]);
  // GymMaster says "Booking" until someone marks it, and for good when nobody does
  assert.deepEqual(gym("Dec 24 2026", "Booking"), [TODAY, null, TODAY, null], "today's class may still be to come");
  assert.deepEqual(gym("Dec 24 2026", "Showed"), [TODAY, TODAY, null, null]);
  assert.deepEqual(gym("Dec 24 2026", "No Show"), [TODAY, null, null, TODAY]);
  assert.deepEqual(gym("Dec 23 2026", "Booking"), ["2026-12-23", "2026-12-23", null, null], "yesterday's counts, as everywhere in the app");
  const visit: Appointment = { startTime: at("12-29 17:00"), dateAdded: at("12-20 09:00"), status: "confirmed", calendar: "Gym Tour" };
  assert.deepEqual([facts({ appointments: [visit] }).nextVisitOn, facts({ appointments: [visit] }).unmarkedOn], ["2026-12-29", null]);
});

test("a past appointment nobody marked: known, never guessed as a visit", () => {
  const f = facts({ appointments: [{ startTime: at("12-10 17:00"), dateAdded: at("12-08 09:00"), status: "confirmed", calendar: "Free Class" }] });
  assert.deepEqual([f.unmarkedOn, f.showedOn, f.bookedOn], ["2026-12-10", null, "2026-12-08"]);
  const today = facts({ appointments: [{ startTime: at("12-24 09:00"), dateAdded: at("12-23 09:00"), status: "confirmed", calendar: "Free Class" }] });
  assert.equal(today.unmarkedOn, null, "this morning's isn't forgotten yet");
});

test("a person's word that it isn't a real lead stands, also for someone who came in for a job, but not for a member", () => {
  const came = { bookings: [booking("501", "Robin Vale", "Dec 18 2026", "Showed")] };
  assert.deepEqual([facts(came).leftOut, facts(came).showedOn], [null, "2026-12-18"]);
  assert.equal(facts({ ...came, closed: "Not a real lead" }).leftOut, NOT_A_REAL_LEAD);
  assert.equal(facts({ ...came, closed: "Price" }).leftOut, null);
  assert.equal(facts({ closed: "Not a real lead", payments: [paid("501", "Robin Vale", "Dec 9 2026", "$148.00")] }).leftOut, null);
});

test("joined is the first membership payment: not a drop-in, a refund, a trial or a shirt", () => {
  const joined = facts({ payments: [paid("501", "Robin Vale", "Dec 9 2026", "$148.00"), paid("501", "Robin Vale", "Jan 9 2027", "$148.00")] });
  assert.deepEqual([joined.joinedOn, joined.joinedPlan, joined.leftOut], ["2026-12-09", "classes", null]);
  const not = [
    paid("501", "Robin Vale", "Dec 9 2026", "$0.00"),
    paid("501", "Robin Vale", "Dec 9 2026", "$25.00", { "Payment Details": "Product: Shirt" }),
    paid("501", "Robin Vale", "Dec 9 2026", "$10.00", { "Membership-Type Name": "Free Trial" }),
    paid("501", "Robin Vale", "Dec 9 2026", "$99.00", { "Payment Details": "Membership Category: Staff Members" }),
  ];
  for (const p of not) assert.equal(facts({ payments: [p] }).joinedOn, null, JSON.stringify(p));
});

test("the desk adds people after they walk in: two weeks before Kilo got them still counts, a member from before doesn't", () => {
  const walkedIn = facts({ bookings: [booking("501", "Robin Vale", "Nov 28 2026", "Showed")], payments: [paid("501", "Robin Vale", "Nov 29 2026", "$148.00")] });
  assert.deepEqual([walkedIn.showedOn, walkedIn.joinedOn, walkedIn.leftOut], ["2026-11-28", "2026-11-29", null]);
  const twice = [paid("501", "Robin Vale", "Oct 20 2026", "$148.00"), paid("501", "Robin Vale", "Dec 20 2026", "$148.00")];
  assert.equal(facts({ payments: twice, list: listed(true, "2026-10 to 2026-11") }).leftOut, "already a member");
  const cameBack = facts({ payments: twice, list: listed(true, "2026-03 to 2026-08") });
  assert.deepEqual([cameBack.leftOut, cameBack.joinedOn], [null, "2026-12-20"], "a member from long ago who came back is a lead who joined");
});

test("a member before: by the finalized list of the month before, and what they paid since", () => {
  const came = (when: string, list: Listed, ...days: string[]) => { const f = facts({ contact: { dateAdded: at(when) }, list, payments: days.map((d) => paid("501", "Robin Vale", `${d} 2026`, "$148.00")) }); return f.leftOut ?? `joined ${f.joinedOn}`; };
  const member = "already a member";
  // A client who buys a package every few months: the list has them all along, the payments don't
  assert.equal(came("11-20 09:00", listed(true, "2026-01 to 2026-11"), "Aug 10", "Dec 15"), member);
  // Off the list in between: new again, as the KPIs count them
  assert.equal(came("11-10 09:00", listed(true, "2026-01 to 2026-09"), "Sep 10", "Nov 25"), "joined 2026-11-25");
  // Joined on the 3rd, put into Kilo on the 20th: more than two weeks
  assert.equal(came("12-20 09:00", listed(true), "Dec 3"), member);
  assert.equal(came("12-15 09:00", listed(true), "Dec 3"), "joined 2026-12-03");
  // Their two weeks began the month before
  assert.equal(came("12-05 09:00", listed(true, "2026-06 to 2026-11")), member);
  assert.equal(came("12-05 09:00", listed(false, "2026-06 to 2026-10")), "joined null", "gone by the time they came in");
  assert.equal(came("12-05 09:00", listed(true, "2026-11"), "Nov 28"), "joined 2026-11-28");
  assert.equal(came("12-05 09:00", listed(true, "2026-11"), "Nov 4"), member);
  // The month before isn't finalized yet: today's list has to tell
  assert.equal(came("12-20 09:00", listed(true, "2026-06 to 2026-10", "2026-10")), member);
  assert.equal(came("12-20 09:00", listed(false, "2026-06 to 2026-10", "2026-10")), "joined null");
  assert.equal(came("12-20 09:00", listed(true, "", "2026-10"), "Nov 10"), member);
});

test("someone who signed up and hasn't paid yet is a member, and still a lead until they pay", () => {
  const signed = facts({ list: { ...listed(false), signedUp: true }, contact: { tags: ["Current Members"] } });
  assert.deepEqual([signed.leftOut, signed.joinedOn], [null, null], "the sign-up puts them on the member list, the first payment is the day they joined");
  assert.equal(facts({ list: { ...listed(false), signedUp: true }, payments: [paid("501", "Robin Vale", "Dec 9 2026", "$148.00")] }).joinedOn, "2026-12-09");
});

test("someone tagged as a member who joined after Kilo got them is a lead who joined", () => {
  const tagged = { tags: ["Current Members"] };
  assert.equal(facts({ contact: tagged }).leftOut, "already a member");
  assert.equal(facts({ list: listed(true, "2026-03 to 2026-11") }).leftOut, "already a member", "on the member list from before Kilo got them");
  assert.equal(facts({ contact: tagged, payments: [paid("501", "Robin Vale", "Dec 9 2026", "$148.00")] }).leftOut, null);
  const left = facts({ contact: tagged, list: listed(false, "2026-03 to 2026-09") });
  assert.deepEqual([left.leftOut, left.listed], [null, "left"], "nobody takes the tag off someone who left");
});

test("the finalized member list: who joined on somebody else's payment, who is still on it, who left", () => {
  const card = [paid("501", "Robin Vale", "Dec 12 2026", "148.00")];
  const mine = (list: Listed, payments = card) => { const f = facts({ list, payments }); return [f.joinedOn, f.listed, f.leftOut]; };
  assert.deepEqual(mine(listed(true)), ["2026-12-12", "now", null], "joined since the last finalized month");
  assert.deepEqual(mine(listed(false, "2026-12", "2026-12")), ["2026-12-12", "left", null]);
  assert.deepEqual(mine(listed(false)), ["2026-12-12", null, null], "paid for a plan that starts later: not on it yet, and not gone");
  // Another member pays for them: no payment of their own, and the list has them from the month they joined
  assert.deepEqual(mine(listed(true, "2026-12", "2026-12"), []), [TODAY, "now", null], "a month finalized early isn't a day still to come");
  const early = facts({ contact: { dateAdded: at("11-03 09:00") }, list: listed(true, "2026-11"), payments: [] });
  assert.deepEqual([early.joinedOn, early.joinedPlan, early.leftOut], ["2026-11-30", null, null]);
  // On the list in spring, gone since, and asking again now: a lead
  assert.deepEqual(mine(listed(false, "2026-03 to 2026-06"), []), [null, "left", null]);
  assert.deepEqual(mine(listed(false, "2026-03 to 2026-06")), ["2026-12-12", null, null], "back, for a plan that starts later: that they left in June says nothing about now");
  // A week pass the founders took off the month's new members: on no list, and GymMaster runs no plan for them
  assert.deepEqual(mine({ ...listed(false), ended: true }), ["2026-12-12", "left", null]);
});

test("who isn't a lead, and why", () => {
  assert.equal(facts({ contact: { firstName: "Test", lastName: "Lead" } }).leftOut, "test contact");
  assert.equal(facts({ contact: { firstName: "Tessa", lastName: "Contest" } }).leftOut, null, "test as part of a name is a name");
  assert.equal(facts({ messages: [them("12-01 09:00", "Test")], bookings: [booking("501", "Robin Vale", "Dec 12 2026", "Showed")] }).leftOut, "test contact", "also when they train here: it is one of us");
  assert.equal(facts({ contact: { source: "Elev8 dashboard sync" } }).leftOut, "member put into Kilo by the gym app");
  assert.equal(facts({ messages: [them("12-01 09:00", "We help gyms get more members for your gym")] }).leftOut?.startsWith("sales pitch"), true);
  assert.equal(facts({ messages: [them("12-01 09:00", "We help gyms get more members for your gym")], card: { stage: "New Lead", status: "open" } }).leftOut, null, "someone gave them a card: they decided");
  const place = (location: string) => facts({ answers: { ...NO_ANSWERS, location: [location] } }).leftOut;
  assert.equal(place("Costa Mesa"), "wants the Costa Mesa gym");
  assert.equal(place("Anaheim"), null);
  assert.equal(place("Either Anaheim or Costa Mesa"), null);
  // What they wrote or ticked first says nothing once they came or paid here
  const visit = [booking("501", "Robin Vale", "Dec 12 2026", "Showed")];
  assert.equal(facts({ messages: [them("12-01 09:00", "Can I book a call about your small group training?")] }).leftOut?.startsWith("sales pitch"), true);
  assert.equal(facts({ messages: [them("12-01 09:00", "Can I book a call about your small group training?")], bookings: visit }).leftOut, null);
  assert.equal(facts({ answers: { ...NO_ANSWERS, location: ["Costa Mesa"] }, bookings: visit }).leftOut, null);
  assert.equal(facts({ contact: { source: "Costa Mesa ig ad lead" } }).leftOut, null, "sent on by Costa Mesa's ads, for this gym");
});

test("a story shared with us isn't a lead until somebody writes a word, calls, books or gives them a card", () => {
  const social = (over: Partial<KiloMessage> = {}): Partial<KiloMessage> => ({ messageType: "TYPE_INSTAGRAM", ...over });
  const story = them("12-01 09:00", "", social());
  const heart = us("12-01 09:05", "❤️", social({ userId: null }));
  const facts1 = (messages: KiloMessage[], over: Parameters<typeof facts>[0] = {}) => facts({ contact: { source: null }, messages, ...over }).leftOut;
  assert.equal(facts1([story, heart]), "only shared a story or a picture");
  assert.equal(facts1([them("12-01 09:00", "https://instagram.com/stories/x/1", social())]), "only shared a story or a picture", "a link is a shared post");
  assert.equal(facts1([story, them("12-02 09:00", "How much is it?", social())]), null);
  assert.equal(facts1([story, us("12-01 09:05", "Want to try a class?", social({ userId: null }))]), null, "we asked them in");
  assert.equal(facts1([story, robot("12-01 09:06")]), "only shared a story or a picture", "an automatic text is nobody's word");
  assert.equal(facts1([story], { card: { stage: "New Lead", status: "open" } }), null);
  assert.equal(facts1([story], { appointments: [{ startTime: at("12-26 09:00"), dateAdded: at("12-02 09:00"), status: "confirmed", calendar: "Open Gym Tour" }] }), null);
  assert.equal(facts1([story, call("12-02 09:00", "outbound", 10)]), null);
  assert.equal(facts1([]), null, "nobody has been in touch yet: that is somebody to call");
  assert.equal(facts1([them("12-01 09:00", "")]), null, "a picture sent as a text comes from somebody with our number");
});

test("an unknown caller is a call to return, not a lead; a name, a card or a text makes them one", () => {
  const unknown = { firstName: null, lastName: null, source: null };
  const rang = [call("12-01 09:00", "inbound", 8)];
  assert.equal(facts({ contact: unknown, messages: rang }).leftOut, "unknown caller");
  assert.equal(facts({ contact: { ...unknown, firstName: "Robin" }, messages: rang }).leftOut, null);
  assert.equal(facts({ contact: unknown, messages: rang, card: { stage: "New Lead", status: "open" } }).leftOut, null);
  assert.equal(facts({ contact: unknown, messages: [...rang, them("12-01 09:05", "Hi, I just called")] }).leftOut, null);
  assert.equal(facts({ contact: unknown, messages: rang }).name, "No name");
  assert.equal(nameOf({ firstName: "+17145550101", lastName: null }), "", "a number is not a name");
  assert.equal(nameOf({ firstName: "Casey", lastName: "714-555-0142" }), "", "nor kept next to one");
  assert.equal(nameOf({ firstName: "casey@example.com", lastName: null }), "");
  assert.equal(nameOf({ firstName: "Casey", lastName: "Reed 2" }), "Casey Reed 2");
});

test("where they came from: Kilo's source, else a tag, else their own answer, else how they first reached us", () => {
  const none = readLog([], who);
  const from = (c: Partial<KiloContact>, answers = NO_ANSWERS, log = none) => sourceOf(contact({ source: null, ...c }), answers, log);
  assert.deepEqual(from({ source: "IG Ad" }), { source: "Instagram ads", sourceFrom: "kilo" });
  assert.deepEqual(from({ source: "IG Ad", tags: ["ig ads", "From Elev8 CM"] }), { source: "Costa Mesa's Instagram ads", sourceFrom: "kilo" });
  assert.deepEqual(from({ source: "Website", tags: ["ig ads", "from elev8 cm"] }), { source: "Costa Mesa's Instagram ads", sourceFrom: "kilo" });
  assert.deepEqual(from({ source: "Elev8 Costa Mesa Kilo" }), { source: "Passed on by Costa Mesa", sourceFrom: "kilo" });
  assert.deepEqual(from({ source: "Instagram" }), { source: "Instagram", sourceFrom: "kilo" });
  assert.deepEqual(from({ tags: ["ig ads"] }), { source: "Instagram ads", sourceFrom: "kilo" });
  assert.deepEqual(from({}, { ...NO_ANSWERS, heard: ["Google search"] }), { source: "Google", sourceFrom: "form" });
  assert.deepEqual(from({ attributions: [{ medium: "instagram" }] }), { source: "Instagram", sourceFrom: "first_contact" }, "Kilo notes how it got them");
  assert.deepEqual(from({ attributions: [{ medium: "manual" }] }), { source: "Not recorded", sourceFrom: "none" }, "typed in by hand");
  assert.deepEqual(from({}, NO_ANSWERS, readLog([call("12-01 09:00", "inbound", 60)], who)), { source: "Called us", sourceFrom: "first_contact" });
  assert.deepEqual(from({}, NO_ANSWERS, readLog([us("12-01 09:00", "Hi"), them("12-01 10:00", "Hello")], who)), { source: "Not recorded", sourceFrom: "none" }, "we wrote first, so how they found us isn't known");
});

test("what they want: the calendar they booked, then the form, then the tag; two answers at once is no answer", () => {
  assert.equal(wantIn("Personal Training Consult"), "personal_training");
  assert.equal(wantIn("Open Gym Day Pass"), "open_gym");
  assert.equal(wantIn("Open Gym and Classes"), null);
  assert.equal(wantIn("Gym Tour"), null);
  const tag = facts({ contact: { tags: ["opengymlead"] } });
  assert.equal(tag.wants, "open_gym");
  assert.equal(facts({ contact: { tags: ["opengymlead"] }, answers: { ...NO_ANSWERS, wants: ["Small Group Classes"] } }).wants, "classes");
  assert.equal(facts({ contact: { tags: ["opengymlead", "ptlead"] } }).wants, null);
  const asked = (body: string) => facts({ contact: { tags: ["opengymlead"] }, messages: [them("12-02 09:00", body)] }).wants;
  assert.equal(asked("Do you have classes, or only open gym?"), "open_gym", "they named two, and the tag says which one the ad was for");
  assert.equal(asked("Do you have classes or personal training?"), null, "the tag is about something they didn't name");
});

test("form answers are found by the question's words", () => {
  const questions: Record<string, string> = { f1: "What location are you interested in?", f2: "Where did you hear about us?", f3: "What membership are you interested in?", f4: "Emergency contact" };
  const c = contact({ customFields: [{ id: "f1", value: ["Anaheim"] }, { id: "f2", value: "A friend" }, { id: "f3", value: "Open Gym" }, { id: "f4", value: "Kim" }, { id: "gone", value: "x" }] });
  assert.deepEqual(formAnswers(c, (id) => questions[id]), { location: ["Anaheim"], wants: ["Open Gym"], heard: ["A friend"] });
});

test("matching to GymMaster: Kilo's number for them, phone, email, then a full name only one person has", () => {
  const people = [
    { id: "1", name: "Alex Reed", phone: "714-555-0111", email: "alex@example.com" },
    { id: "2", name: "Kim Lane", phone: null, email: "KIM@example.com" },
    { id: "3", name: "Pat Moss", phone: null, email: null },
    { id: "4", name: "Jo Hart", phone: null, email: null },
    { id: "5", name: "Jo Hart", phone: null, email: null },
  ];
  const gym = gymIndex(people, [], [], TODAY);
  const find = (c: Partial<KiloContact>, number: string | null = null) => {
    const hit = findInGym(contact({ firstName: "X", lastName: "Y", phone: null, email: null, ...c }), number, gym);
    return hit && [hit.record.memberId, hit.matchedBy];
  };
  assert.deepEqual(find({ phone: "+1 (714) 555-0111" }), ["1", "phone"]);
  assert.deepEqual(find({ email: "kim@example.com" }), ["2", "email"]);
  assert.deepEqual(find({ firstName: "Pat", lastName: "Moss" }), ["3", "name"]);
  assert.equal(find({ firstName: "Jo", lastName: "Hart" }), null, "two people have that name");
  assert.equal(find({ firstName: "Pat", lastName: null }), null, "a first name alone is nobody");
  assert.deepEqual(find({ phone: "+17145550111" }, "3"), ["3", "number"]);
  assert.deepEqual(find({ phone: "+17145550111" }, "999"), ["1", "phone"], "a number GymMaster doesn't know falls back");
});

test("a phone or an email a family shares belongs to the one with their name; one person entered twice, to the profile that was used", () => {
  const people = [
    { id: "601", name: "Jamie Cole", phone: "714-555-0160", email: "cole@example.com" },
    { id: "602", name: "Riley Cole", phone: "714-555-0160", email: "cole@example.com" },
    { id: "603", name: "Drew Finch", phone: "714-555-0163", email: null },
    { id: "604", name: "Drew Finch", phone: "714-555-0163", email: null },
  ];
  for (const order of [people, [...people].reverse()]) {
    const gym = gymIndex(order, [], [paid("603", "Drew Finch", "Dec 14 2026", "$148.00")], TODAY);
    const find = (c: Partial<KiloContact>) => { const hit = findInGym(contact({ phone: null, email: null, ...c }), null, gym); return hit && [hit.record.memberId, hit.matchedBy]; };
    assert.deepEqual(find({ firstName: "Jamie", lastName: "Cole", phone: "+17145550160" }), ["601", "phone"]);
    assert.deepEqual(find({ firstName: "Riley", lastName: "Cole", email: "Cole@example.com" }), ["602", "email"]);
    assert.deepEqual(find({ firstName: "Riley", lastName: null, phone: "+17145550160" }), ["602", "phone"], "many leads only give a first name");
    assert.equal(find({ firstName: "Mo", lastName: "Cole", phone: "+17145550160" }), null, "neither of the two");
    assert.equal(find({ firstName: null, lastName: null, phone: "+17145550160" }), null);
    assert.deepEqual(find({ firstName: "Drew", lastName: "Finch", phone: "+17145550163" }), ["603", "phone"]);
    assert.equal(find({ firstName: "Drew", lastName: "Finch" }), null, "by the name alone it could be two people");
  }
});

test("one person with two contacts counts once: the first that came in by itself, not the one from an old list", () => {
  const row = (id: string, over: Partial<Parameters<typeof oncePerPerson>[0][number]> = {}) => ({ id, name: "Robin Vale", memberId: "501" as string | null, cameInAt: new Date(at("12-01 09:00")), loaded: false, leftOut: null as string | null, ...over });
  const out = (rows: ReturnType<typeof row>[]) => oncePerPerson(rows).map((r) => `${r.id}: ${r.leftOut ?? "counts"}`);
  const later = { cameInAt: new Date(at("12-05 09:00")) };
  assert.deepEqual(out([row("web", later), row("insta")]), [`web: ${SECOND_CONTACT}`, "insta: counts"]);
  assert.deepEqual(out([row("list", { loaded: true }), row("web", later)]), [`list: ${SECOND_CONTACT}`, "web: counts"]);
  assert.deepEqual(out([row("list", { loaded: true }), row("again", { ...later, loaded: true })]), ["list: counts", `again: ${SECOND_CONTACT}`]);
  assert.deepEqual(out([row("test", { leftOut: "test contact" }), row("web", later)]), ["test: test contact", "web: counts"], "one that doesn't count takes nobody's place");
  assert.deepEqual(out([row("insta", { name: "No name" }), row("web", later)]), ["insta: counts", `web: ${SECOND_CONTACT}`]);
  assert.deepEqual(out([row("robin"), row("casey", { ...later, name: "Casey Vale" })]), ["robin: counts", "casey: counts"], "a couple on one email are two people");
  assert.deepEqual(out([row("a", { memberId: null }), row("b", { memberId: null })]), ["a: counts", "b: counts"], "the same name alone doesn't make them one");
});

test("a trial in the old account and a sign-up in the new one, never linked, is one person", () => {
  const gym = gymIndex([{ id: "900", name: "Lee Park", phone: "714-555-0199", email: null }], [booking("31", "Lee Park", "Oct 14 2026", "Showed")], [paid("900", "Lee Park", "Nov 20 2026", "$148.00")], TODAY);
  const record = gym.records.get("900")!;
  assert.deepEqual([record.visits.length, record.payments.length, gym.records.has("31")], [1, 1, false]);
});

test("a payment the KPIs count on Nov 1 keeps the day it was really made", () => {
  const gym = gymIndex([], [], [paid("7", "Max Dune", "Nov 1 2026", "$148.00", { _paidOn: "Oct 21 2026" })], TODAY);
  assert.deepEqual(gym.records.get("7")!.payments, [{ day: "2026-10-21", plan: "classes" }]);
});

test("a list put in at once is told apart from a busy day", () => {
  const list = Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, dateAdded: new Date(Date.parse(at("10-13 09:00")) + i * 5000).toISOString() }));
  const busy = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, dateAdded: new Date(Date.parse(at("11-13 09:00")) + i * 20 * 60000).toISOString() }));
  const loaded = loadedAtOnce([...busy, ...list]);
  assert.equal(loaded.size, 20);
  assert.ok([...loaded].every((id) => id.startsWith("l")));
  assert.equal(loadedAtOnce([...list.map((c) => ({ ...c, source: "Elev8 dashboard sync" })), { id: "lead", dateAdded: list[3]!.dateAdded, source: "Website" }]).size, 0, "someone who came in while the gym app put its members in");
  assert.equal(facts({ loaded: true }).loaded, true);
});

test("opted out is about texts: someone who only unsubscribed from the emails can still be answered", () => {
  const opted = (over: Partial<KiloContact>) => facts({ contact: over }).optedOut;
  assert.equal(opted({}), false);
  assert.equal(opted({ dnd: true }), true);
  assert.equal(opted({ dndSettings: { SMS: { status: "active" }, Email: { status: "inactive" } } }), true);
  assert.equal(opted({ dndSettings: { SMS: { status: "permanent" } } }), true);
  assert.equal(opted({ dndSettings: { SMS: { status: "inactive" }, Call: null } }), false);
  assert.equal(opted({ dndSettings: { Email: { status: "permanent" } } }), false);
});

test("a text that didn't arrive isn't a wish to be left alone, though Kilo turns texts off for it", () => {
  const sent = (when: string, status: string) => robot(when, "Thanks for reaching out!", { status });
  const of = (message: string, ...messages: KiloMessage[]) => { const l = facts({ contact: { dndSettings: { SMS: { status: "active", message } } }, messages }); return [l.optedOut, l.log.undelivered]; };
  const lost = sent("12-01 09:01", "undelivered");
  assert.deepEqual(of("Updated from workflow_1", lost), [false, true], "a landline: they can be called");
  assert.deepEqual(of("TWILIO_ERROR_CODE: 30005", sent("12-01 09:01", "failed")), [false, true]);
  assert.deepEqual(of("Updated from workflow_1", sent("12-01 09:01", "delivered")), [true, false], "texts do arrive: the workflow had another reason");
  for (const wish of ["STOP_KEYWORD", "Updated by 'Sam' at 2026-12-01", "TWILIO_ERROR_CODE: 21610", ""]) assert.deepEqual(of(wish, lost), [true, true], wish || "no reason given");
  assert.equal(facts({ contact: { dnd: true }, messages: [lost] }).optedOut, true);
  const undelivered = (...messages: KiloMessage[]) => readLog(messages, who).undelivered;
  assert.equal(undelivered(lost, sent("12-02 09:00", "delivered")), false, "the last one tells");
  assert.equal(undelivered(sent("12-01 09:00", "delivered"), us("12-02 09:00", "Hi", { status: "failed" })), true);
  assert.equal(undelivered(lost, us("12-02 09:00", "Hi", { messageType: "TYPE_EMAIL", status: "delivered" })), true, "an email that arrives says nothing about texts");
  assert.equal(undelivered(them("12-01 09:00", "Hi")), false);
  assert.deepEqual(readLog([us("12-01 09:00", "Hi", { status: "failed" }), us("12-02 09:00", "Hi", { status: "delivered" })], who).touches.map((t) => t.lost), [true, undefined], "which of ours never arrived");
});
