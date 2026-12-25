/**
 * Tests for the lead follow-up rules (no network). Names are invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/kilo-leads-core.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  buildStory,
  capped,
  countsText,
  dayRange,
  findPerson,
  isAutomated,
  isHandSent,
  leadFlags,
  notLeadReason,
  leadTouches,
  markMissedCallTexts,
  mergeStaff,
  ptDay,
  ptInstant,
  snippet,
  tallyActivity,
  windowRange,
  type KiloMessage,
} from "./kilo-leads-core";

const users = [
  { id: "u-dana-work", firstName: "Dana", lastName: "Moss" },
  { id: "u-dana-home", firstName: "Dana", lastName: "Moss" },
  { id: "u-sam", firstName: "Sam", lastName: "Reyes" },
  { id: "u-dana-k", firstName: "Dana", lastName: "Kim" },
  { id: "u-gone", firstName: "Old", lastName: "Account", deleted: true },
];

test("Pacific day bounds and the 9 to 12 window, winter and summer", () => {
  assert.equal(new Date(ptInstant("2026-12-09", 0)).toISOString(), "2026-12-09T08:00:00.000Z");
  assert.equal(new Date(windowRange("2026-12-09").start).toISOString(), "2026-12-09T17:00:00.000Z");
  assert.equal(new Date(windowRange("2026-12-09").end).toISOString(), "2026-12-09T20:00:00.000Z");
  assert.equal(new Date(ptInstant("2026-07-01", 9)).toISOString(), "2026-07-01T16:00:00.000Z");
  const r = dayRange("2026-12-09");
  assert.equal(r.end - r.start, 86400000);
  // 11:30 PM Pacific is still the same day, though it is the next day in UTC
  assert.equal(ptDay("2026-12-10T07:30:00Z"), "2026-12-09");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("one person per name across two logins; same first names get an initial", () => {
  const s = mergeStaff(users);
  assert.equal(s.persons.length, 3);
  const moss = s.byUserId.get("u-dana-work")!;
  assert.equal(moss, s.byUserId.get("u-dana-home"));
  assert.deepEqual(moss.userIds.sort(), ["u-dana-home", "u-dana-work"]);
  assert.equal(moss.name, "Dana M.");
  assert.equal(s.byUserId.get("u-sam")!.name, "Sam");
  assert.equal(s.byUserId.has("u-gone"), false);
  assert.equal(findPerson(s.persons, "sam")?.name, "Sam");
  assert.equal(findPerson(s.persons, "Dana K.")?.name, "Dana K.");
  assert.equal(findPerson(s.persons, "nobody"), null);
});

const msg = (over: Partial<KiloMessage>): KiloMessage => ({
  id: Math.random().toString(36).slice(2),
  contactId: "lead-1",
  direction: "outbound",
  messageType: "TYPE_SMS",
  source: "app",
  userId: "u-sam",
  dateAdded: "2026-12-09T18:00:00Z",
  ...over,
});

test("hand-sent: a person's texts, calls and notes; never workflows, inbound texts or activity entries", () => {
  assert.equal(isHandSent(msg({})), true);
  assert.equal(isHandSent(msg({ source: "workflow" })), false);
  assert.equal(isHandSent(msg({ userId: null })), false);
  assert.equal(isHandSent(msg({ direction: "inbound" })), false);
  assert.equal(isHandSent(msg({ messageType: "TYPE_CALL", direction: "inbound", source: null })), true);
  assert.equal(isHandSent(msg({ messageType: "TYPE_INTERNAL_COMMENT" })), true);
  assert.equal(isHandSent(msg({ messageType: "TYPE_ACTIVITY_OPPORTUNITY" })), false);
});

test("activity per person: totals, the window, both logins, zeros for the idle", () => {
  const s = mergeStaff(users);
  const day = "2026-12-09";
  const msgs = [
    msg({ dateAdded: "2026-12-09T17:05:00Z" }), // 9:05 AM, in window
    msg({ dateAdded: "2026-12-09T19:59:00Z", contactId: "lead-2" }), // 11:59 AM, in window
    msg({ dateAdded: "2026-12-09T20:00:00Z", messageType: "TYPE_EMAIL" }), // 12:00 PM, outside
    msg({ dateAdded: "2026-12-09T21:00:00Z", messageType: "TYPE_CALL", meta: { call: { duration: 95 } } }),
    msg({ dateAdded: "2026-12-09T21:10:00Z", messageType: "TYPE_CALL", meta: { call: { duration: 3 } } }),
    msg({ dateAdded: "2026-12-09T18:00:00Z", source: "workflow" }), // automated: not counted
    msg({ dateAdded: "2026-12-10T08:30:00Z" }), // next day in Pacific: not counted
    msg({ dateAdded: "2026-12-09T22:00:00Z", userId: "u-dana-home", contactId: "lead-3" }),
    msg({ dateAdded: "2026-12-09T23:00:00Z", userId: "u-dana-work", contactId: "lead-3", messageType: "TYPE_INSTAGRAM" }),
    msg({ dateAdded: "2026-12-09T23:30:00Z", userId: null, messageType: "TYPE_INSTAGRAM" }), // no person on it
  ];
  const { rows, unattributed } = tallyActivity(msgs, day, s);
  const sam = rows.find((r) => r.person === "Sam")!;
  assert.deepEqual(sam.total, { texts: 2, emails: 1, calls: 2, connectedCalls: 1, social: 0, notes: 0, leads: 2 });
  assert.deepEqual(sam.window, { texts: 2, emails: 0, calls: 0, connectedCalls: 0, social: 0, notes: 0, leads: 2 });
  const moss = rows.find((r) => r.person === "Dana M.")!;
  assert.equal(moss.total.texts, 1);
  assert.equal(moss.total.social, 1);
  assert.equal(moss.total.leads, 1);
  assert.equal(countsText(moss.window), "none");
  const kim = rows.find((r) => r.person === "Dana K.")!;
  assert.equal(countsText(kim.total), "none");
  assert.equal(kim.first, null);
  assert.equal(unattributed, 1);
  assert.equal(rows[0]!.person, "Sam"); // busiest first
  assert.equal(countsText(sam.total), "2 texts, 1 email, 2 calls (1 connected); 2 leads touched");
});

test("snippets: one line, capped, phone numbers hidden", () => {
  assert.equal(snippet("Hi!\n\nCall me at (714) 555-0199 please"), "Hi! Call me at [number] please");
  assert.equal(snippet("x".repeat(100)).length, 80);
  assert.equal(snippet(null), "");
});

test("rows are capped at 10 with a +N more line", () => {
  const out = capped(Array.from({ length: 13 }, (_, i) => i), (n) => `row ${n}`);
  assert.equal(out.length, 11);
  assert.equal(out[10], "- +3 more");
});

test("a lead's story: first touch, longest wait, automated runs folded", () => {
  const s = mergeStaff(users);
  const name = (id?: string | null) => (id ? (s.byUserId.get(id)?.name ?? null) : null);
  const story = buildStory(
    {
      createdAt: "2026-12-07T23:00:00Z",
      source: "Facebook form",
      personName: name,
      appointments: [{ startTime: "2026-12-10T02:00:00Z", calendar: "Tour", status: "no-show", assignedTo: "Sam" }],
      messages: [
        msg({ id: "a1", dateAdded: "2026-12-07T23:01:00Z", source: "workflow", body: "Welcome!" }),
        msg({ id: "a2", dateAdded: "2026-12-07T23:02:00Z", source: "workflow", messageType: "TYPE_EMAIL" }),
        msg({ id: "a3", dateAdded: "2026-12-07T23:20:00Z", direction: "inbound", userId: null, body: "Is the 6pm class open?" }),
        msg({ id: "a4", dateAdded: "2026-12-08T17:20:00Z", body: "Yes! Want to come Wednesday?" }),
        msg({ id: "a5", dateAdded: "2026-12-08T18:00:00Z", direction: "inbound", userId: null, body: "Sure" }),
        msg({ id: "a6", dateAdded: "2026-12-08T18:30:00Z", messageType: "TYPE_CALL", meta: { call: { duration: 120 } } }),
      ],
    },
    Date.parse("2026-12-10T12:00:00Z"),
  );
  assert.equal(story.firstHandTouch?.by, "Sam");
  assert.equal(story.firstHandTouch?.after, "18h");
  assert.equal(story.longestWait?.length, "18h");
  assert.equal(story.handSent, 2);
  assert.equal(story.automated, 2);
  assert.equal(story.inbound, 2);
  assert.ok(story.lines.some((l) => l.includes("1 automated text, 1 automated email")));
  assert.ok(story.lines.some((l) => l.includes("Appointment: Tour with Sam, no-show")));
  assert.ok(story.lines[0]!.includes("Lead created (source: Facebook form)"));
});

test("flags: the lead's own no, and pitches with no lead card", () => {
  assert.deepEqual(leadFlags("Not interested thank you"), ["said not interested"]);
  assert.deepEqual(leadFlags("No"), ["said not interested"]);
  assert.deepEqual(leadFlags("No worries, see you at 6"), []);
  assert.deepEqual(leadFlags("I'm early for the tour"), []);
});

test("not a lead: own account, notification, pitch without a card, or the Kilo tag", () => {
  const lead = { name: "Sam Lee", said: "I'm early for the tour", hasLeadCard: false };
  assert.equal(notLeadReason(lead), null);
  assert.equal(notLeadReason({ ...lead, name: "Elev8 Performance | Orange County Gym" }), "our own account");
  assert.match(notLeadReason({ ...lead, said: "Valyou Fit: someone is looking for a trainer" }) ?? "", /notification/);
  const pitch = "Hey, New Year is when people sign up for coaching. Is your calendar ready?";
  assert.match(notLeadReason({ ...lead, said: pitch }) ?? "", /sales pitch/);
  assert.equal(notLeadReason({ ...lead, said: pitch, hasLeadCard: true }), null);
  assert.match(notLeadReason({ ...lead, tags: ["Not a Lead"] }) ?? "", /tagged/);
  for (const said of ["Test", " testing. "]) assert.equal(notLeadReason({ ...lead, said }), "test contact", said);
  assert.equal(notLeadReason({ ...lead, said: "Can I test a class?" }), null);
  assert.equal(notLeadReason({ ...lead, tags: ["lead", "instagram"] }), null);
  assert.match(notLeadReason({ ...lead, said: "Hi, We make custom activewear for gyms, quick deal" }) ?? "", /sales pitch/);
  assert.match(notLeadReason({ ...lead, said: "we build one kit for gyms. An AI promo video" }) ?? "", /sales pitch/);
  for (const said of ["I run social media for local businesses, first two weeks free", "I help coaches to get 10 appointments a month", "calling on behalf of an office company", "I was going to send a care package with samples", "Hey, I have an app called Habits, your challenge would suit it", "show this next time you stop by our store"]) assert.match(notLeadReason({ ...lead, said }) ?? "", /sales pitch/, said);
  for (const said of ["I'm reaching out on behalf of my daughter, she wants to join", "We are a construction company nearby and want memberships for our crew", "I manage marketing for a startup so my hours are odd, are you open at 5am?", "I have an app that tracks my workouts, can I use it?", "I got a care package from you guys with a free class", "I help a coach at the high school, can the team train there?"]) assert.equal(notLeadReason({ ...lead, said }), null, said);
  // Soft signs only flag, and only with no lead card
  const c = { name: "Sam", hasLeadCard: false, staffNames: ["Alex Stone"] };
  assert.deepEqual(leadFlags("I'd like to come and take some photos for you guys", c), ["possibly a pitch"]);
  assert.deepEqual(leadFlags("hi", { ...c, name: "Jo | Business Content Creator" }), ["possibly a pitch"]);
  assert.deepEqual(leadFlags("", { ...c, name: "Alex" }), ["name matches a staff member"]);
  assert.deepEqual(leadFlags("", { ...c, name: "Alex Stone ✨" }), ["name matches a staff member"]);
  assert.deepEqual(leadFlags("", { ...c, name: "Alex", hasLeadCard: true }), []);
  assert.deepEqual(leadFlags("", { ...c, name: "Alexis Stone" }), []);
});

test("Kilo's own text after a missed call is automatic, though a login signs it", () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 11, 1, 18, 0, seconds)).toISOString();
  const m = (id: string, seconds: number, extra: Record<string, unknown>) => ({ id, dateAdded: at(seconds), source: "app", ...extra });
  const rang = (seconds: number, duration = 0, direction = "inbound") => m("call", seconds, { direction, messageType: "TYPE_CALL", userId: "u1", meta: { call: { duration } } });
  const text = (seconds: number, body: string) => m("text", seconds, { direction: "outbound", messageType: "TYPE_SMS", userId: "u1", body });
  const robot = "Hi this is Sam at the gym, I saw that we just missed your call how can I help?";
  const automatic = (...msgs: unknown[]) => { const [one] = markMissedCallTexts(msgs as never).filter((x) => x.id === "text"); return isAutomated(one!) && !isHandSent(one!); };
  assert.equal(automatic(rang(0), text(142, robot)), true);
  assert.equal(automatic(text(142, robot), rang(0)), true, "Kilo lists the newest first");
  assert.equal(automatic(rang(0), text(142, "Hey! Thanks for calling! We're sorry we missed your call. Feel free to text us")), true);
  assert.equal(automatic(rang(0, 240), text(382, robot)), true, "counted from the end of their voicemail");
  assert.equal(automatic(rang(0), text(22 * 60, "I apologize missed your call!! How can I help?")), false, "someone typed that one later");
  assert.equal(automatic(rang(0), text(142, "Hi, this is Sam! Just rang you back")), false);
  assert.equal(automatic(text(142, robot)), false, "nobody had called");
  assert.equal(automatic(rang(0, 20, "outbound"), text(142, "Hi, I think you missed your call with us")), false, "we called them");
  assert.equal(automatic(rang(200), text(142, robot)), false, "they called after it");
});

test("touches: what we sent, calls we made, connected calls in; not notes or missed calls in", () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h)).toISOString();
  const m = (id: string, h: number, extra: Record<string, unknown>) => ({ id, dateAdded: at(h), userId: "u1", source: "app", ...extra });
  const msgs = [
    m("a", 9, { direction: "inbound", messageType: "TYPE_CALL", meta: { call: { duration: 0 } } }),
    m("b", 10, { direction: "outbound", messageType: "TYPE_INTERNAL_COMMENT" }),
    m("c", 11, { direction: "outbound", messageType: "TYPE_SMS", body: "hi" }),
    m("d", 12, { direction: "inbound", messageType: "TYPE_CALL", meta: { call: { duration: 300 } } }),
    m("e", 13, { direction: "outbound", messageType: "TYPE_SMS", body: "auto", source: "workflow" }),
  ];
  const t = leadTouches(msgs as never, Date.parse(at(8)), () => "Pat");
  assert.equal(t.count, 2);
  assert.equal(t.first?.by, "Pat");
  assert.equal(t.first?.after, "3h");
});
