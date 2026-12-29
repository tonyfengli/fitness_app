/** Tests for texting people from the gym's number (no network, no database, nobody real: lib/texts/test-gym.ts). Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { KiloError } from "../../kilo";
import { at, lead, them, us } from "../../sales-process/test-leads";
import { CONTACTS, FIRST_DAYS, LEADS, madeUpGym, PAGES } from "../../texts/test-gym";
import { testDoor } from "./test-door";
import { textTools } from "./texts";

process.env.KILO_API_TOKEN = "made-up";
process.env.KILO_LOCATION_ID = "gym";

const codeIn = (text: string) => /code = (\w+)/.exec(text)?.[1] ?? "";
function setup(...given: Parameters<typeof madeUpGym>) {
  const made = madeUpGym(...given);
  const { ask, calls, list } = testDoor(textTools(made.gym));
  const send = (args: Record<string, unknown>) => ask("text_send", args);
  /** Shown, a yes, and sent */
  const agree = async (args: Record<string, unknown>) => send({ ...args, code: codeIn((await send(args)).text) });
  return { ...made, ask, calls, list, send, agree, to: () => made.gym.sent.map((s) => s.to) };
}
/** The made-up gym with more people in it: id, name, phone, and what the lead record says about them */
const withMore = (...people: [id: string, first: string, last: string, phone: string | null, over?: Parameters<typeof lead>[1]][]) => ({
  contacts: [...CONTACTS, ...people.map(([id, firstNameRaw, lastNameRaw, phone]) => ({ ...CONTACTS[0]!, id, firstNameRaw, lastNameRaw, phone, tags: ["more"] }))],
  leads: [...LEADS, ...people.map(([kiloId, first, last, , over]) => ({ ...lead("12-12 08:00", { kiloId, name: `${first} ${last}`, ...over }), checkedAt: LEADS[0]!.checkedAt }))],
});
const ROBIN = { to: "robin vale", text: "Hey {first_name}, want to try a class this week?" };
const CLIENTS = { groups: [{ status: ["current_member"] }], text: "Happy New Year {first_name}!" };

// ---------------------------------------------------------------------------
// One person

test("first it only shows who gets which words; with the code it sends them, once", async () => {
  const { send, gym, list } = setup();
  const shown = await send(ROBIN);
  assert.match(shown.text, /^NOT SENT YET\. This is what would go out:\nTo: Robin Vale \(lead, card in "Day 2"\), number ending \d{4}\nFrom: the gym's number, 714-902-2495\nText: "Hey Robin, want to try a class this week\?"\n/);
  assert.deepEqual([gym.sent, gym.rows, gym.recorded], [[], [], []]);

  const code = codeIn(shown.text);
  const sent = await send({ ...ROBIN, code });
  assert.match(sent.text, /^Sent to Robin Vale from 714-902-2495, Dec 28, 10:00 AM\. It arrived\.\nTheir card is still in "Day 2"\.\n/);
  assert.deepEqual(gym.sent.map((s) => [s.to, s.words]), [["kRobin", "Hey Robin, want to try a class this week?"]]);
  assert.deepEqual([gym.rows[0]!.forUserId, gym.rows[0]!.kiloLogin, gym.rows[0]!.isReply, gym.rows[0]!.sentThrough.split(":")[0]], ["u-tony", "kilo-tony", true, "grok"], "for the founder the assistant works for, with their login");
  assert.deepEqual([gym.recorded[0]!.kind, gym.recorded[0]!.subjectId, gym.recorded[0]!.summary], ["text_sent", code, "Texted Robin Vale from the gym's number in Kilo (through Grok)"]);

  assert.match((await send({ ...ROBIN, code })).text, /^That code was used already, so nothing was sent now\. For another text, ask without a code first\. How that one went:\nSent to Robin Vale/);
  assert.equal(gym.sent.length, 1);
  assert.deepEqual((await list()).map((t) => [t.name, t.annotations.readOnlyHint, t.annotations.openWorldHint]), [["text_audience", true, false], ["text_send", false, true], ["text_replies", true, false]]);
});

test("a code is for exactly what was shown, on that day", async () => {
  const { send, gym, wait } = setup();
  const code = codeIn((await send(ROBIN)).text);
  for (const other of [{ ...ROBIN, text: "Hey {first_name}, want to try a class today?" }, { ...ROBIN, to: "andy north" }, { ...ROBIN, to: ["robin vale", "andy north"] }]) assert.match((await send({ ...other, code })).text, /^NOT SENT: that code was for something else \(other people or words, another day, or one of them wrote since\)/);
  assert.match((await send({ ...ROBIN, code: "12345678" })).text, /^NOT SENT: that code/);
  wait(24 * 3600_000);
  assert.match((await send({ ...ROBIN, code })).text, /^NOT SENT: that code was for something else/);
  assert.equal(gym.sent.length, 0);
});

test("somebody who writes between the preview and the yes means it is shown again", async () => {
  for (const [body, says] of [["Can you freeze my membership?", /^NOT SENT: that code/], ["Not interested, please stop", /^NOT SENT: that code[^]*Told us they aren't interested: Robin Vale\. Say so/]] as const) {
    const { send, gym, sources } = setup();
    const code = codeIn((await send(ROBIN)).text);
    const { sources: later } = madeUpGym("12-28 10:00", { talks: { kRobin: [inn("12-28 09:59", body)] } });
    Object.assign(sources, { conversationsSince: later.conversationsSince, messagesOf: later.messagesOf });
    assert.match((await send({ ...ROBIN, code })).text, says, body);
    assert.equal(gym.sent.length, 0);
  }
});

test("somebody who joins the list between the preview and the yes means it is shown again", async () => {
  const { send, gym } = setup();
  const code = codeIn((await send(CLIENTS)).text);
  const people = gym.people;
  gym.people = async (needs, now) => {
    const crowd = await people(needs, now);
    return { ...crowd, people: crowd.people.map((p) => (p.kiloId === "kRae" ? { ...p, phone: "+17145559999" } : p)) };
  };
  assert.match((await send({ ...CLIENTS, code })).text, /^NOT SENT: that code[^]*To 6 people/);
  assert.equal(gym.sent.length, 0);
});

test("two calls in the same moment send one text", async () => {
  const { send, gym } = setup();
  const code = codeIn((await send(ROBIN)).text);
  const both = await Promise.all([send({ ...ROBIN, code }), send({ ...ROBIN, code })]);
  assert.equal(gym.sent.length, 1);
  assert.equal(both.filter((b) => b.text.startsWith("That code was used a moment ago")).length, 1);
});

test("the same words to the same person: refused within two minutes, and said before a yes after that", async () => {
  const { send, agree, gym, wait } = setup();
  await agree(ROBIN);
  const again = await send(ROBIN);
  assert.match(again.text, /Got these same words already: Robin Vale \(Dec 28, 10:00 AM\)\. Say so/);
  assert.match((await send({ ...ROBIN, to: ["robin vale", "andy north"] })).text, /Got these same words already: Robin Vale \(/, "among several too");
  const refused = await send({ ...ROBIN, code: codeIn(again.text) });
  assert.match(refused.text, /^Nothing was sent: these people got the same words a moment ago: Robin Vale \(Dec 28, 10:00 AM, Kilo's id text 1\)\.$/);
  assert.equal(gym.sent.length, 1);
  wait(3 * 60_000);
  await agree(ROBIN);
  assert.equal(gym.sent.length, 2, "a person may get them again when the founder says so");
});

test("a card Kilo moves is said out loud", async () => {
  const { agree, gym } = setup("12-28 10:00", { moves: { kRobin: "In Communication" } });
  assert.match((await agree(ROBIN)).text, /KILO MOVED A CARD, and its own texts may start there\. Say so:\n- Robin Vale: "Day 2" → "In Communication"/);
  assert.equal(gym.rows[0]!.cardMovedTo, "In Communication");
});

test("who can't get a text, whoever asks", async () => {
  const { send, gym } = setup();
  assert.equal((await send({ to: "morgan stop", text: "Hi" })).text, "Nothing was sent: Morgan Stop can't get this text: they texted STOP.");
  assert.equal((await send({ to: "rae nophone", text: "Hi" })).text, "Nothing was sent: Rae Nophone can't get this text: no phone number in Kilo a text can go to.");
  assert.match((await send({ to: "casey no", text: "Hi" })).text, /Told us they aren't interested: Casey No\. Say so/, "said before the yes: one person can still be written to by name");
  assert.match((await send({ to: ["robin vale", "casey no"], text: "Hi" })).text, /To 2 people: Robin Vale, Casey No[^]*Told us they aren't interested: Casey No\./, "also as one of several");
  assert.match((await send({ to: "casey no", groups: [{ status: ["current_member"] }], text: "Hi" })).text, /Told us they aren't interested: Casey No\./, "or beside a group");
  const now = setup("12-28 10:00", { talks: { kRobin: [inn("12-28 09:40", "No thanks, please take me off your list")], kLee: [inn("12-28 09:50", "Hey")] }, hidden: ["kLee"] });
  assert.match((await now.send(ROBIN)).text, /Told us they aren't interested: Robin Vale\./, "a no from minutes ago counts");
  assert.match((await now.send({ to: "lee strong", text: "Hi" })).text, /Kilo won't show the last messages with Lee Strong just now, so they may have written or said no\. Say so/);
  assert.match((await now.send(CLIENTS)).text, /To 4 people[^]*- their last messages couldn't be read just now: Lee Strong\n/, "a group leaves them out by name");
  assert.equal(gym.sent.length, 0);
});

// ---------------------------------------------------------------------------
// Who is meant

test("it is never guessed who somebody means", async () => {
  const { send, gym } = setup();
  const two = await send({ to: "alex moss", text: "Hi" });
  assert.match(two.text, /^Nothing was sent: it isn't clear who "alex moss" is\. Ask which one, then use their Kilo id:\n- Alex Moss: lead, card in "Day 1", number ending \d{4}\. Kilo id kAlex1\n- Alex Moss/);
  assert.match((await send({ to: "kAlex2", text: "Hi" })).text, /^NOT SENT YET[^]*To: Alex Moss/);
  assert.match((await send({ to: "alexx moss", text: "Hi" })).text, /nobody in Kilo is called "alexx moss", and this never adds anyone\. Ask whether they mean one of these:\n- Alex Moss/);
  assert.match((await send({ to: "Zed Nobody", text: "Hi" })).text, /nobody in Kilo is called "Zed Nobody", and this never adds anyone\. Check the spelling/);
  assert.match((await send({ to: "+1 (714) 555-9876", text: "Hi" })).text, /no contact in Kilo has the number ending 9876\. This never adds anyone/);
  assert.match((await send({ to: "pat reed", text: "Hi" })).text, /^NOT SENT YET[^]*To: Pat Reed/, "of two contacts with that name, the one that has a phone");
  const chris = ["kChris", "Chris", "", "+17145559003"] as const;
  assert.match((await setup("12-28 10:00", withMore([...chris], ["kLeeds", "Chris", "Leeds", "+17145559004"])).send({ to: "chris", text: "Hi" })).text, /^Nothing was sent: it isn't clear who "chris" is\. Ask which one[^]*\n- Chris: [^]*\n- Chris Leeds: /, "one word is a whole name to one, and the first name of another");
  assert.match((await setup("12-28 10:00", withMore([...chris])).send({ to: "chris", text: "Hi" })).text, /^NOT SENT YET[^]*To: Chris \(/);
  assert.equal(gym.sent.length, 0);
});

test("a greeting writes down who was waiting when it went out, and only that", async () => {
  const { agree, gym } = setup();
  await agree(CLIENTS);
  assert.deepEqual(gym.rows.flatMap((r) => (r.waitingSince ? [[r.kiloId, r.isReply, r.waitingSince]] : [])), [["kNia", false, "2026-12-24"]]);
  const one = setup();
  await one.agree({ to: "nia risk", text: "Hi" });
  assert.deepEqual([one.gym.rows[0]!.isReply, one.gym.rows[0]!.waitingSince], [true, null], "a text to her alone is the answer");
  // The brief lists whoever had the last word, also when it was no question
  const pat = { ...lead("12-12 08:00", { kiloId: "kPat", name: "Pat Reed", touches: [us("12-20 09:00"), them("12-23 10:00", "text", { asks: "maybe" })] }), checkedAt: LEADS[0]!.checkedAt };
  const day1 = setup("12-28 10:00", { leads: LEADS.map((l) => (l.kiloId === "kPat" ? pat : l)) });
  const { text } = await day1.send({ groups: [{ column: ["Day 1"] }], text: "Happy New Year!" });
  assert.doesNotMatch(text, /waiting for an answer/);
  await day1.send({ groups: [{ column: ["Day 1"] }], text: "Happy New Year!", code: codeIn(text) });
  assert.deepEqual(day1.gym.rows.map((r) => [r.kiloId, r.waitingSince]).sort(), [["kAlex1", null], ["kAlex2", null], ["kPat", "2026-12-23"]]);
});

test("two people on one phone: a text goes there once, and a no from one of them counts", async () => {
  const [mum, kid] = [["kMum", "Maria", "Family", "+17145559001"], ["kKid", "Leo", "Family", "+17145559001"]] as const;
  const family = { groups: [{ tags: ["more"] }], text: "Hi {first_name}, open house on Saturday" };
  const { agree, send, to, wait } = setup("12-28 10:00", withMore([...mum], [...kid]));
  assert.match((await agree(family)).text, /^Sent to Maria Family/);
  wait(10 * 60_000);
  assert.match((await send(family)).text, /^Nothing was sent: nobody can get this text[^]*\n- got these same words in the last 24 hours: Maria Family, Leo Family$/);
  assert.match((await send({ to: "leo family", text: family.text })).text, /Got these same words already: Leo Family \(Dec 28, 10:00 AM\)\./, "with her name in them");
  assert.deepEqual(to(), ["kMum"]);

  const no = setup("12-28 10:00", withMore([...mum, { log: { saidNo: true } }], [...kid]));
  assert.match((await no.send(family)).text, /\n- said they aren't interested: Maria Family\n- somebody with the same phone number said they aren't interested: Leo Family$/);
  assert.match((await no.send({ to: "leo family", text: "Hi" })).text, /\nTold us they aren't interested: Maria Family, who has the same phone number as Leo Family\. Say so before you ask\.\n/);
});

test("one person with two numbers gets a text once, whichever they write from", async () => {
  const { agree, send, to, wait, sources } = setup();
  await agree(CLIENTS);
  assert.ok(to().includes("kMax"));
  wait(10 * 60_000);
  assert.match((await send({ to: "kMaxOld", text: CLIENTS.text })).text, /\nGot these same words already: Max Open/i, "asked for by their other contact");
  const { sources: later } = madeUpGym("12-28 10:10", { talks: { kMaxOld: [inn("12-28 10:05", "Same to you!")] } });
  Object.assign(sources, { conversationsSince: later.conversationsSince, messagesOf: later.messagesOf });
  assert.match((await send(CLIENTS)).text, /- got these same words in the last 24 hours: [^\n]*Max Open/i);
  assert.match((await send({ to: "kMaxOld", text: CLIENTS.text })).text, /number ending \d{4}\n[^]*Got these same words already: Max Open/i);
});

test("who joined and isn't on the member list yet is named, not dropped", async () => {
  const { send } = setup("12-28 10:00", { ...withMore(["kFresh", "Fay", "Fresh", "+17145559007", { memberId: "140", joinedOn: "2026-12-20" }]), firstDays: { ...FIRST_DAYS, "140": "2026-12-20" } });
  assert.match((await send({ groups: [{ joined_from: "2026-12-01" }], text: "Welcome!" })).text, /To 1 person \(joined from 2026-12-01, not former member\): Pia New\n[^]*- has paid, and isn't on the member list yet: Fay Fresh\n/);
});

test("a text that didn't arrive isn't one they got, and one nobody is sure of is said as that", async () => {
  const group = { groups: [{ column: ["Day 2"] }], text: ROBIN.text };
  const lost = setup("12-28 10:00", { ways: { kRobin: [{ status: "undelivered" }] } });
  assert.match((await lost.agree(ROBIN)).text, /It did NOT arrive/);
  assert.doesNotMatch((await lost.send(ROBIN)).text, /these same words/);
  assert.match((await lost.agree(group)).text, /^Sent to Robin Vale[^]*It arrived\./, "so it can be tried again, by name or with the group");
  assert.match((await lost.send(group)).text, /- got these same words in the last 24 hours: Robin Vale/);

  const unsure = setup("12-28 10:00", { ways: { kRobin: [{ silent: "lost" }] } });
  await unsure.agree(ROBIN);
  assert.match((await unsure.agree(ROBIN)).text, /^Nothing was sent: these people got, or may have got, the same words a moment ago: Robin Vale/);
  assert.match((await unsure.send(ROBIN)).text, /\nMay have got these same words already: Robin Vale \(Dec 28, 10:00 AM\)\. Say so/);
  assert.match((await unsure.send(group)).text, /- may have got these same words in the last 24 hours: Robin Vale/);
});

test("nobody is greeted with the name of somebody else in the family", async () => {
  const theirs = { memberId: "120", listed: "now", leftOut: "already a member", card: null, cardStatus: null } as const;
  const pages = { members: { ...PAGES.members, members: [...PAGES.members.members, { memberId: "120", name: "Skyler Member", plan: "Unlimited Classes" }] } };
  const mine = { groups: [{ tags: ["more"] }] };
  const other = setup("12-28 10:00", { ...withMore(["kSky", "sky_1999", "", "+17145559002", theirs], ["kHelen", "Helen", "Other", null, theirs]), pages });
  assert.match((await other.send({ groups: [{ status: ["current_member"] }], text: "Hi {first_name}" })).text, /- no first name in Kilo that can go in a text, and the text needs it: sky_1999\n/i);
  assert.match((await other.send({ groups: [{ status: ["current_member"] }], text: "Hi" })).text, /Another name in Kilo than on the member list: sky_1999 \(Skyler Member\)\./i);
  const own = setup("12-28 10:00", { ...withMore(["kSky", "sky_1999", "", "+17145559002", theirs], ["kSkyler", "Skyler", "Member", null, theirs]), pages });
  const { text } = await own.send({ ...mine, text: "Hi {first_name}" });
  assert.match(text, /To 1 person [^\n]*: Skyler Member\n[^]*"Hi Skyler"/, "the name on their other contact, when it is theirs");
  assert.doesNotMatch(text, /Another name/);
});

test("a no counts on whichever of their contacts it is, and another name on the member list is said", async () => {
  const no = setup("12-28 10:00", { leads: LEADS.map((l) => (l.kiloId === "kLeeTwo" ? { ...l, log: { ...l.log, saidNo: true } } : l)) });
  assert.match((await no.send(CLIENTS)).text, /To 4 people[^]*- said they aren't interested: Lee Strong\n/);
  const members = { ...PAGES.members, members: PAGES.members.members.map((m) => (m.memberId === "103" ? { ...m, name: "Antonia Risk" } : m)) };
  const other = setup("12-28 10:00", { pages: { members } });
  assert.match((await other.send(CLIENTS)).text, /Another name in Kilo than on the member list: Nia Risk \(Antonia Risk\)\./);
  assert.match((await other.send({ ...CLIENTS, groups: [{ status: ["at_risk"] }] })).text, /Another name in Kilo[^]*Nia Risk/);
});

test("a part of a name is never enough, and who was taken for it is said", async () => {
  const [any] = CONTACTS;
  const more = [["kChris", "Chris", "Leeds"], ["kMegan", "Megan", "Fox"], ["kAna", "Ana Maria", "Cole"]].map(([id = "", firstNameRaw, lastNameRaw], i) => ({ ...any!, id, firstNameRaw, lastNameRaw, phone: `+1714557${1000 + i}`, tags: ["new"] }));
  const given = { contacts: [...CONTACTS, ...more], leads: [...LEADS, ...more.map((c) => ({ ...LEADS[1]!, kiloId: c.id, name: c.id, memberId: null }))] };
  const { send } = setup("12-28 10:00", given);
  assert.match((await send({ to: "chris lee", text: "Hi" })).text, /^Nothing was sent: nobody in Kilo is called "chris lee", and this never adds anyone\. Ask whether they mean one of these:\n- Lee Strong[^\n]*\n- Lee Strong[^\n]*\n- Chris Leeds/);
  for (const to of ["ana cole", "Chris L", "megan"]) assert.match((await send({ to, text: "Hi" })).text, new RegExp(`^NOT SENT YET[^]*Taken from what they said: "${to}" as (Ana Maria Cole|Chris Leeds|Megan Fox)\\. Say the full name before you ask\\.`), to);
  for (const to of ["Megan Fox", "me", "kMegan", "+17145571001"]) assert.doesNotMatch((await send({ to, text: "Hi" })).text, /Taken from what/, to);
  const tagged = { groups: [{ tags: ["new"] }], text: "Hi" };
  assert.match((await send({ ...tagged, leave_out: ["me"] })).text, /^Nothing was sent: nobody on the list is called "me", so they can't be left out/, "me is no Megan");
  assert.match((await send({ ...tagged, leave_out: ["megan"] })).text, /To 2 people[^]*- left out as asked: Megan Fox\n[^]*Taken from what they said: "megan" as Megan Fox/);
  assert.match((await send({ to: ["me", "megan fox"], leave_out: ["me"], text: "Hi" })).text, /To: Megan Fox [^]*- left out as asked: Tony Example/);
  assert.match((await send({ to: "!!", text: "Hi" })).text, /nobody in Kilo is called "!!"/);
});

test("a founder is their own contact, not somebody with the same name", async () => {
  const { send } = setup("12-28 22:00");
  for (const to of ["Tony Example", "tony", "me", "(714) 555-0001"]) assert.match((await send({ to, text: "Hi" })).text, /^NOT SENT YET[^]*To: Tony Example \(team\), number ending 0001[^]*code = \w{8}\.$/, `${to}: and the team can get one at any hour`);
  assert.match((await send({ to: "Dana", text: "Hi" })).text, /To: Dana Sample \(team\)/);
  assert.equal((await send({ to: "Sam Sample", text: "Hi" })).text, "Nothing was sent: Sam from the team isn't in Kilo under their own number or email address, and this never adds anyone.");
  const [any] = CONTACTS;
  const twins = [{ ...any!, id: "kSam", firstNameRaw: "Sam", lastNameRaw: "Sample", phone: null }, { ...any!, id: "kDanaOld", firstNameRaw: "Dana", lastNameRaw: "S.", email: "dana@gym.example", phone: "+17145550099" }];
  const other = setup("12-28 10:00", { contacts: [...CONTACTS, ...twins] });
  assert.match((await other.send({ to: "Sam", text: "Hi" })).text, /^Nothing was sent: Sam from the team isn't in Kilo/);
  assert.match((await other.send({ to: "Sam Sample", text: "Hi" })).text, /If they mean this contact, use its Kilo id:\n- Sam Sample: [^\n]*, no phone number\. Kilo id kSam$/);
  assert.match((await other.send({ to: "Dana Sample", text: "Hi" })).text, /it isn't clear who "Dana Sample" is[^]*number ending 0002[^]*number ending 0099/, "two contacts of one founder, with two numbers: asked");
  const members = { ...PAGES.members, members: [...PAGES.members.members, { memberId: "130", name: "Tony Example", plan: "Open Gym" }] };
  const listed = setup("12-28 10:00", { leads: LEADS.map((l) => (l.kiloId === "kTony" ? { ...l, memberId: "130" } : l)), pages: { members } });
  assert.match((await listed.send(CLIENTS)).text, /To 5 people [^]*\n- not in Kilo: Una Nokilo\n/, "one who is on the member list isn't missing in Kilo");
});

// ---------------------------------------------------------------------------
// The words

test("a text with a blank in it never goes out", async () => {
  const { send, gym } = setup();
  assert.match((await send({ to: "robin vale", text: "See you [Day] at [Time]!" })).text, /^Nothing was sent: the text still has blanks in it: \[Day\], \[Time\]\. Ask what goes there/);
  assert.match((await send({ to: "robin vale", text: "Hi {nickname}" })).text, /still has a blank in it: \{nickname\}/);
  assert.equal((await send({ to: "robin vale", text: "See you {appointment_day} at {appointment_time}!" })).text, "Nothing was sent: Robin Vale can't get this text: no appointment coming up, and the text needs it.");
  assert.match((await send({ to: "andy north", text: "See you {appointment_day} at {appointment_time}!" })).text, /Text: "See you Monday, January 4 at 5:30 PM!"/);
  assert.match((await send({ to: "kay lane", text: "See you {appointment_day}!" })).text, /Text: "See you Monday, December 28!"/);
  const wednesday = await send({ groups: [{ appointment_from: "2027-01-06", appointment_to: "2027-01-06" }], text: "See you {appointment_day} at {appointment_time}!" });
  assert.match(wednesday.text, /- Kay Lane: "See you Wednesday, January 6 at 5 PM!"/, "of two appointments, the one it is about");
  assert.equal(gym.sent.length, 0);
});

// ---------------------------------------------------------------------------
// When, and to whom at all

test("leads and members get texts from 9 AM to 8 PM only", async () => {
  for (const when of ["12-28 20:00", "12-28 23:30", "12-28 08:59"]) {
    const { send, gym } = setup(when);
    const shown = await send(ROBIN);
    assert.match(shown.text, /It can't go out right now: it is \d+:\d\d [AP]M, and texts to leads and members go out from 9 AM to 8 PM/, when);
    assert.equal(!!codeIn(shown.text), when.endsWith("08:59"), "a code only when it is still good at nine");
    if (codeIn(shown.text)) assert.match((await send({ ...ROBIN, code: codeIn(shown.text) })).text, /^Nothing was sent: it is 8:59 AM/);
    assert.equal(gym.sent.length, 0);
  }
  const { send, gym, wait } = setup("12-28 08:59");
  const code = codeIn((await send(ROBIN)).text);
  wait(60_000);
  await send({ ...ROBIN, code });
  assert.equal(gym.sent.length, 1, "with the code from before nine");
});

test("a long list stops at 8 PM, and says who didn't get it", async () => {
  const { gym, send, wait } = setup("12-28 19:59");
  const code = codeIn((await send(CLIENTS)).text);
  wait(59_000);
  const sent = await send({ ...CLIENTS, code });
  assert.ok(gym.sent.length > 0 && gym.sent.length < 5);
  assert.match(sent.text, new RegExp(`^Sent to ${gym.sent.length} of 5 people[^]*Not sent to ${5 - gym.sent.length} because it was stopped:\n- texts to leads and members only go out from 9 AM to 8 PM: `));
});

test("switched off until the setting says who can get texts", async () => {
  for (const openTo of [undefined, "", " "]) {
    const { gym, send } = setup();
    gym.openTo = () => openTo;
    const shown = await send(ROBIN);
    assert.match(shown.text, /can't go out right now: texting is still switched off[^]*Don't ask for a yes yet\.$/);
    assert.equal(codeIn(shown.text), "");
  }
  const { gym, send, agree } = setup();
  const code = codeIn((await send(ROBIN)).text);
  gym.openTo = () => "kTony, kSomebody";
  assert.match((await send({ ...ROBIN, code })).text, /^Nothing was sent: texting is still being tried out and only goes to the test contact, not to Robin Vale\.$/);
  assert.match((await send({ to: ["me", "robin vale"], text: "Hi" })).text, /only goes to the test contact, not to Robin Vale/, "not to half of a list either");
  assert.equal(gym.sent.length, 0);
  await agree({ to: "me", text: "Hi" });
  assert.deepEqual(gym.sent.map((s) => s.to), ["kTony"]);
});

// ---------------------------------------------------------------------------
// A group

test("a group is shown whole: who, who not and why, and that a greeting answers nobody", async () => {
  const { send, gym } = setup();
  const { text } = await send(CLIENTS);
  assert.match(text, /To 5 people \(current member\): Lee Strong, 🔥 Max Open, Nia Risk, Owen Owes, Pia New\n/, "one contact per member");
  assert.match(text, /- Lee Strong: "Happy New Year Lee!"\n- 🔥 Max Open: "Happy New Year Max!"\n- Nia Risk: "Happy New Year Nia!"\nLeft out, 2:\n/);
  assert.match(text, /- no phone number in Kilo a text can go to: Rae Nophone\n- not in Kilo: Una Nokilo\n/);
  assert.match(text, /One of them is waiting for an answer from us, which this isn't: Nia Risk \(since Thu, Dec 24\)/);
  await send({ ...CLIENTS, code: codeIn(text) });
  assert.deepEqual(gym.sent.map((s) => s.to).sort(), ["kLee", "kMax", "kNia", "kOwen", "kPia"]);
  assert.ok(gym.rows.every((r) => !r.isReply));
  assert.equal(gym.recorded.length, 1, "one line for the whole send");
  assert.match(String(gym.recorded[0]!.summary), /^Texted 5 people from the gym's number in Kilo \(current member\)/);

  const again = await send(CLIENTS);
  assert.match(again.text, /^Nothing was sent: nobody can get this text[^]*got these same words in the last 24 hours: Lee Strong, 🔥 Max Open, Nia Risk, Owen Owes, Pia New/);
});

test("people taken off a list by name, and a name that isn't on it", async () => {
  const { send } = setup();
  assert.match((await send({ ...CLIENTS, leave_out: ["owen owes", "Lee"] })).text, /To 3 people[^]*: 🔥 Max Open, Nia Risk, Pia New\n[^]*- left out as asked: Lee Strong, Owen Owes/);
  assert.match((await send({ ...CLIENTS, leave_out: ["Robin Vale"] })).text, /^Nothing was sent: nobody on the list is called "Robin Vale", so they can't be left out/);
});

test("a text to several is no answer to the one who waits for one: they still do, and it is said first", async () => {
  const answers = async (who: Record<string, unknown>) => {
    const { send, gym } = setup();
    const { text } = await send({ ...who, text: "Hey {first_name}" });
    await send({ ...who, text: "Hey {first_name}", code: codeIn(text) });
    return [Object.fromEntries(gym.rows.map((r) => [r.kiloId, r.isReply])), /waiting for an answer from us, which this isn't: ([^.]*)\./.exec(text)?.[1] ?? null];
  };
  const nia = "Nia Risk (since Thu, Dec 24)";
  assert.deepEqual(await answers({ groups: [{ status: ["lead"], waiting_days: 3 }] }), [{ kJamie: true }, null]);
  assert.deepEqual(await answers({ groups: [{ days_since_class_min: 1 }] }), [{ kLee: true, kMax: true, kNia: false }, nia]);
  assert.deepEqual(await answers({ to: ["nia risk", "lee strong"] }), [{ kNia: false, kLee: true }, nia]);
  assert.deepEqual(await answers({ to: "nia risk" }), [{ kNia: true }, null]);
});

test("of a group with cards, one from every column goes first, and a card that moves stops the rest", async () => {
  const leads = { groups: [{ status: ["lead"] }], text: "Hi {first_name}" };
  const calm = setup();
  assert.match((await calm.agree(leads)).text, /^Sent to 8 of 8 people from 714-902-2495[^]*Arrived: 8\.\nNo card moved\.$/);
  assert.deepEqual(calm.to().slice(0, 4).sort(), ["kAlex1", "kJamie", "kKay", "kRobin"]);

  const { agree, gym } = setup("12-28 10:00", { moves: { kRobin: "In Communication" } });
  const sent = await agree(leads);
  assert.equal(gym.sent.length, 4);
  assert.match(sent.text, /Not sent to 4 because it was stopped:\n- Kilo moved a card when its lead got the text: Alex Moss, Andy North, Pat Reed, Quinn Park/);
});

test("the rest only goes when it could be seen what Kilo did with the first ones", async () => {
  const leads = { groups: [{ status: ["lead"] }], text: "Hi {first_name}" };
  const FIRSTS = ["kRobin", "kAlex1", "kJamie", "kKay"];
  const every = (way: object) => Object.fromEntries(FIRSTS.map((id) => [id, [way]]));

  const noBoard = setup();
  noBoard.gym.boardNow = () => Promise.reject(new KiloError("down", 500));
  assert.match((await noBoard.agree(leads)).text, /^Sent to 4 of 8 people from 714-902-2495[^]*Not sent to 4 because it was stopped:\n- the sales board couldn't be read, to see whether Kilo moves cards: [^\n]*\nWhether Kilo moved a card isn't known yet\.$/);

  const noNumber = setup("12-28 10:00", { ways: every({ from: null }) });
  assert.match((await noNumber.agree(leads)).text, /^Sent to 4 of 8 people, Dec 28[^]*- Kilo didn't say which number the first texts left from: /, "and it doesn't say which number it was");
  const noAnswer = setup();
  noAnswer.gym.kilo.textNow = () => Promise.reject(new KiloError("down", 500));
  assert.match((await noAnswer.agree(leads)).text, /Sent to 4 of 8 people, [^]*- Kilo didn't say which number the first texts left from: /);
  const one = setup("12-28 10:00", { ways: { kRobin: [{ from: null }] } });
  assert.match((await one.agree(leads)).text, /^Sent to 8 of 8/, "the number is one for all: one that shows it is enough");

  // Somebody's text that didn't go out or arrive shows nothing about cards: the next one there goes before the rest
  for (const way of [{ refuses: 400 }, { silent: "lost" }, { status: "undelivered" }] as const) {
    const next = setup("12-28 10:00", { ways: { kAlex1: [way] }, moves: { kAlex2: "In Communication" } });
    const { text } = await next.agree(leads);
    assert.deepEqual(next.to().filter((id) => !FIRSTS.includes(id)), ["kAlex2"], JSON.stringify(way));
    assert.match(text, /Not sent to 3 because it was stopped:\n- Kilo moved a card when its lead got the text: /);
  }
  const landlines = Object.fromEntries(["kAlex1", "kAlex2", "kPat"].map((id) => [id, [{ status: "undelivered" }]]));
  assert.equal((await setup("12-28 10:00", { ways: landlines }).agree(leads)).text.startsWith("Sent to 8 of 8 people"), true, "a column with nobody left stops nobody else");

  // When nobody with a card gets theirs, nothing was seen yet: somebody without one goes before the rest
  const refused = Object.fromEntries(["kAlex1", "kAlex2", "kPat"].map((id) => [id, [{ refuses: 400 }]]));
  const both = { groups: [{ column: ["Day 1"] }, { status: ["current_member"] }], text: "Hi {first_name}" };
  const mixed = setup("12-28 10:00", { ways: { ...refused, kLee: [{ from: "+17144106295" }] } });
  assert.match((await mixed.agree(both)).text, /Not sent to 4 because it was stopped:\n- a text left from the number ending 6295/);
  assert.deepEqual(mixed.to(), ["kLee"]);
  const fine = setup("12-28 10:00", { ways: refused });
  assert.match((await fine.agree(both)).text, /^Sent to 5 of 8 people from 714-902-2495/);
});

test("a card is said to be where it was right after the text, not where it is a day later", async () => {
  const { agree, ask, wait } = setup();
  await agree(ROBIN);
  wait(24 * 3600_000);
  assert.match((await ask("text_replies")).text, /\nRight after it, their card was still in "Day 2"\./);
  await agree({ groups: [{ status: ["lead"] }], text: "Hi" });
  wait(10 * 60_000);
  assert.match((await ask("text_replies")).text, /\nNo card moved right after it\./);
});

test("a card on their other contact counts: that is the one that is watched", async () => {
  const contacts = CONTACTS.map((c) => (c.id === "kQuinn" ? { ...c, phone: null } : c.id === "kQuinnInsta" ? { ...c, phone: "+17145557009" } : c));
  for (const [moves, says] of [[{}, /^Sent to Quinn Park[^]*Their card is still in "Needs Human Today"\./], [{ kQuinn: "In Communication" }, /^Sent to Quinn Park/]] as const) {
    const { agree, gym } = setup("12-28 10:00", { contacts, moves });
    const board = gym.boardNow;
    // Kilo moves the card of the contact that has one
    gym.boardNow = async (which) => { const there = await board(which); return { ...there, cards: there.cards.map((c) => (gym.sent.length && c.contactId === "kQuinn" && "kQuinn" in moves ? { ...c, stageId: "stage In Communication" } : c)) }; };
    const { text } = await agree({ to: "kQuinnInsta", text: "Hi {first_name}" });
    assert.match(text, says);
    assert.deepEqual([gym.sent[0]!.to, gym.sent[0]!.words, gym.rows[0]!.cardMovedTo], ["kQuinnInsta", "Hi Quinn", "kQuinn" in moves ? "In Communication" : null]);
  }
});

test("asked for everything at once, Kilo still gets fewer than 100 requests in 10 seconds", async () => {
  const [any] = CONTACTS;
  const many = Array.from({ length: 150 }, (_, i) => ({ ...any!, id: `kMany${i}`, firstNameRaw: "Many", lastNameRaw: `No${i}`, phone: `+1714556${1000 + i}`, tags: ["many"] }));
  const { agree, gym, now } = setup("12-28 10:00", { contacts: many, leads: many.map((c) => ({ ...LEADS[1]!, kiloId: c.id, memberId: null })) });
  const asked: number[] = [];
  const { textNow, sendText } = gym.kilo;
  gym.kilo.textNow = (id) => (asked.push(now().getTime()), textNow(id));
  gym.kilo.sendText = (to, words) => (asked.push(now().getTime()), sendText(to, words));
  assert.match((await agree({ groups: [{ tags: ["many"] }], text: "Hi" })).text, /^Sent to 150 of 150/);
  assert.ok(asked.length >= 300);
  assert.ok(Math.max(...asked.map((at) => asked.filter((other) => other >= at && other < at + 10_000).length)) < 60);
});

test("one phone number gets one text, and one send goes to 200 people at most", async () => {
  const shared = CONTACTS.map((c) => (c.id === "kAndy" ? { ...c, phone: CONTACTS.find((o) => o.id === "kRobin")!.phone } : c));
  const { send } = setup("12-28 10:00", { contacts: shared });
  assert.match((await send({ to: ["robin vale", "andy north"], text: "Hi" })).text, /To: Robin Vale [^]*- same phone number as somebody else on the list: Andy North\n/);

  // The same phone on two contacts is one phone: also for whoever is left out, and for the same words again
  const leads = { groups: [{ owner: ["nobody", "dana"], status: ["lead"], appointment: ["upcoming"] }, { interested_in: ["open_gym"] }], text: "Hey" };
  const without = setup("12-28 10:00", { contacts: shared });
  assert.match((await without.send({ ...leads, leave_out: ["Robin Vale"] })).text, /To: |To 1 person [^]*: Kay Lane\n[^]*- same phone number as somebody left out: Andy North/);
  await without.agree({ to: "robin vale", text: "Hey" });
  without.wait(10 * 60_000);
  assert.match((await without.send({ to: "andy north", text: "Hey" })).text, /Got these same words already: Andy North \(Dec 28, 10:00 AM\)/);
  assert.match((await without.send(leads)).text, /- got these same words in the last 24 hours: (Robin Vale, Andy North|Andy North, Robin Vale)\n/);

  const [any] = CONTACTS;
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...any!, id: `kMany${i}`, firstNameRaw: "Many", lastNameRaw: `No${i}`, phone: `+1714556${1000 + i}`, tags: ["many"] }));
  const tagged = { groups: [{ tags: ["many"], owner: ["nobody"] }], text: "Hi" };
  for (const [n, answer] of [[201, /^Nothing was sent: that is 201 people, and one send goes to 200 at most/], [200, /^NOT SENT YET[^]*To 200 people/]] as const) {
    const gym = setup("12-28 10:00", { contacts: many(n), leads: many(n).map((c) => ({ ...LEADS[1]!, kiloId: c.id, memberId: null })) });
    assert.match((await gym.send(tagged)).text, answer);
  }
});

// ---------------------------------------------------------------------------
// When Kilo doesn't do as told

test("each one that doesn't get it is named, with why", async () => {
  const { agree, gym, ask, wait } = setup("12-28 10:00", { ways: { kLee: [{ status: "undelivered" }], kMax: [{ refuses: 400 }], kNia: [{ refuses: 429 }], kOwen: [{ silent: "sent" }], kPia: [{ silent: "lost" }] } });
  const { text } = await agree(CLIENTS);
  assert.match(text, /^Sent to 3 of 5 people[^]*Arrived: 2\.\nDid NOT arrive: Lee Strong\nDidn't go out:\n- Kilo said: Not possible for this contact: 🔥 Max Open\nMay or may not have gone out: Pia New\. Look in Kilo/);
  assert.deepEqual(gym.sent.map((s) => s.to).sort(), ["kLee", "kNia", "kOwen"], "too fast: tried again; no answer: looked up, never sent again on a guess");

  wait(5 * 60_000);
  await ask("text_replies");
  assert.deepEqual(gym.rows.filter((r) => r.kiloId === "kPia").map((r) => [r.state, r.why]), [["failed", "it never got to Kilo"]]);
  const rest = await ask("text_send", CLIENTS);
  assert.match(rest.text, /To 3 people \(current member\): Lee Strong, 🔥 Max Open, Pia New\n/, "and only those who didn't get it are still to go");
});

test("a text Kilo didn't answer for is found later, also with a line of Kilo's own behind it", async () => {
  const { agree, send, gym, ask, wait } = setup("12-28 10:00", { ways: { kRobin: [{ silent: "late", adds: "\nReply STOP to unsubscribe" }] } });
  assert.match((await agree(ROBIN)).text, /^May or may not have gone out: Robin Vale\. Look in Kilo/, "it doesn't say that nothing went out");
  wait(3 * 60_000);
  assert.match((await ask("text_replies")).text, /The last text sent this way:\nSent to Robin Vale/);
  assert.deepEqual([gym.rows[0]!.state, gym.rows[0]!.messageId], ["sent", "text 1"]);
  assert.match((await send(ROBIN)).text, /Got these same words already: Robin Vale/);
});

test("no permission in Kilo, or a run of refusals, stops the whole send", async () => {
  const first = setup("12-28 10:00", { ways: { kLee: [{ refuses: 401 }] } });
  assert.match((await first.agree(CLIENTS)).text, /^Nothing has gone out\.\nDidn't go out:\n- the gym's key in Kilo isn't allowed to send texts yet: Lee Strong\nNot sent to 4 because it was stopped/);
  const halfway = setup("12-28 10:00", { ways: { kAlex1: [{ refuses: 403 }] } });
  assert.match((await halfway.agree({ groups: [{ status: ["lead"] }], text: "Hi" })).text, /^Sent to 2 of 8 people[^]*Arrived: 2\.\nDidn't go out:[^]*Not sent to 5 /, "whoever got it before that is still looked at");
  const refused = Object.fromEntries(["kRobin", "kAlex1", "kJamie", "kKay", "kAlex2", "kPat", "kQuinn", "kAndy"].map((id) => [id, [{ refuses: 422 }]]));
  const { agree, gym } = setup("12-28 10:00", { ways: refused });
  const { text } = await agree({ groups: [{ status: ["lead"] }], text: "Hi" });
  assert.equal(gym.sent.length, 0);
  assert.match(text, /Kilo refused 5 in a row/);
  assert.equal(gym.recorded.length, 0, "nothing sent, nothing to tell");
});

test("a text from another number stops the rest", async () => {
  const { agree, gym } = setup("12-28 10:00", { ways: { kLee: [{ from: "+17144106295" }] } });
  const { text } = await agree(CLIENTS);
  assert.equal(gym.sent.length, 1);
  assert.match(text, /^Sent to 1 of 5 people, [^]*Careful: a text left from the number ending 6295 and not from 714-902-2495\. Tell Tony\.$/);
});

test("nothing goes out that can't be written down first", async () => {
  const cant = () => Promise.reject(new Error('relation "text_message" does not exist'));
  const { gym, send } = setup();
  const code = codeIn((await send(ROBIN)).text);
  gym.texts.beginSend = cant;
  assert.match((await send({ ...ROBIN, code })).text, /^Nothing was sent: the gym app couldn't write down who it is for/);
  Object.assign(gym.texts, { textsOfSend: cant, textsSince: cant });
  assert.match((await send(ROBIN)).text, /It can't go out right now: the record of earlier texts can't be read just now, and nothing goes out without it\.\n[^\n]*Don't ask for a yes yet\.$/);
  assert.match((await send({ ...ROBIN, code })).text, /^Nothing was sent: the record of texts can't be read just now/);
  assert.equal(gym.sent.length, 0);
});

test("a list that can't be read is an error, not a shorter list", async () => {
  const { gym, sources, ask } = setup();
  sources.read = () => Promise.reject(new KiloError("down", 500));
  const { text, isError } = await ask("text_send", CLIENTS);
  assert.ok(isError);
  assert.match(text, /^Nothing was sent: Kilo or the gym's member lists couldn't be read whole just now/);
  assert.equal(gym.sent.length, 0);
});

test("half a list is no list, and a filter that is spelled wrong is no filter", async () => {
  const down = setup("12-28 10:00", { pages: { "at-risk": { ...PAGES["at-risk"], status: "partial", atRiskMembers: PAGES.members.members } } });
  assert.match((await down.send({ groups: [{ status: ["at_risk"] }], text: "We miss you" })).text, /^Nothing was sent: Kilo or the gym's member lists couldn't be read whole/);
  const { send, ask } = setup();
  for (const group of [{ status: ["lead"], colum: ["Day 1"] }, { status: ["lead"], not: { colum: ["Day 1"] } }]) {
    assert.match((await send({ groups: [group], text: "Hi" })).text, /^Nothing was changed: text_send can't be asked that way: /, JSON.stringify(group));
    assert.match((await ask("text_audience", { groups: [group] })).text, /^text_audience can't be asked that way: /);
  }
  const cards = { ...PAGES.payments, members: PAGES.payments.members.map((m) => ({ ...m, cardCheckFailed: m.memberId === "101" })) };
  assert.match((await setup("12-28 10:00", { pages: { payments: cards } }).send({ groups: [{ status: ["current_member"], not: { payment: ["failed", "owing"] } }], text: "Hi" })).text, /To 2 people [^\n]*: Nia Risk, Pia New\n[^]*- their payments couldn't be checked just now: Lee Strong\n/);
});

test("a send stops at 8 PM between two tries as well", async () => {
  const { gym, send, wait } = setup("12-28 19:59", { ways: { kRobin: [{ refuses: 429 }, { refuses: 429 }] } });
  const code = codeIn((await send(ROBIN)).text);
  wait(58_000);
  assert.match((await send({ ...ROBIN, code })).text, /^Nothing has gone out\.\nNot sent to 1 because it was stopped:\n- texts to leads and members only go out from 9 AM to 8 PM: Robin Vale/);
  assert.equal(gym.sent.length, 0);
});

test("a send that was cut off says so once nothing is at it any more, and not before", async () => {
  const { gym, send, ask, wait } = setup();
  const code = codeIn((await send(CLIENTS)).text);
  gym.texts.takeTurn = () => new Promise(() => undefined); // the server stops here
  gym.pause = () => Promise.resolve();
  assert.match((await send({ ...CLIENTS, code })).text, /^Nothing has gone out yet\.\nStill going out: 5\. Ask/);
  wait(5 * 60_000);
  assert.match((await ask("text_replies")).text, /Still going out: 5\. Ask/, "a send gets five minutes");
  assert.match((await send(CLIENTS)).text, /^Nothing was sent: nobody can get this text[^]*got these same words in the last 24 hours: Lee Strong/);
  wait(60_000);
  assert.match((await ask("text_replies")).text, /Nothing has gone out\.\nNot sent to 5 because it was stopped:\n- it was cut off before them: /);
  assert.match((await send(CLIENTS)).text, /^NOT SENT YET[^]*To 5 people/);
});

test("a send that takes long goes on after the answer", async () => {
  const { gym, agree, ask } = setup("12-28 10:00", { impatient: true });
  assert.match((await agree(CLIENTS)).text, /^Still going out: \d\. Ask text_replies in a minute or two/, "it doesn't say that nothing has gone out while one is being handed over");
  await Promise.all(gym.later);
  assert.equal(gym.sent.length, 5);
  assert.match((await ask("text_replies")).text, /The last text sent this way:\nSent to 5 of 5 people/);
});

test("the words stay out of our records", async () => {
  const { agree, gym } = setup();
  await agree(ROBIN);
  assert.doesNotMatch(JSON.stringify([gym.rows, gym.recorded]), /try a class/);
});

test("nor does anybody's phone number get into them, from a name or from what Kilo says", async () => {
  const [any] = CONTACTS;
  const nameless = [{ ...any!, id: "kNumber", firstNameRaw: "(714) 555-7001", lastNameRaw: "", phone: "+17145557001" }, { ...any!, id: "kMail", firstNameRaw: "robin@mail.example", lastNameRaw: "", phone: "+17145557002" }];
  const { agree, gym } = setup("12-28 10:00", { contacts: [...CONTACTS, ...nameless], ways: { kMail: [{ refuses: 400, says: "Cannot send to +1 714-555-7002" }] } });
  await agree({ to: "(714) 555-7001", text: "Hi" });
  const { text } = await agree({ to: "kMail", text: "Hi" });
  assert.match(text, /- Kilo said: Cannot send to …: no name, number ending 7002/);
  assert.doesNotMatch(JSON.stringify([gym.rows, gym.recorded]), /555.?700\d|mail\.example/);
  assert.deepEqual(gym.rows.map((r) => r.name), ["no name, number ending 7001", "no name, number ending 7002"]);
  assert.deepEqual(textTools(gym).map((t) => t.notKept), [["to", "leave_out"], ["text", "to", "leave_out"], undefined], "nor what they were asked for by, in our call log");
});

// ---------------------------------------------------------------------------
// Who wrote back

const inn = (when: string, body: string, more = {}) => ({ direction: "inbound", body, dateAdded: at(when), ...more });
const out = (when: string, body: string, userId?: string, more = {}) => ({ direction: "outbound", body, dateAdded: at(when), userId, source: userId ? "app" : "workflow", ...more });

test("who wrote or called, what they said, and whether anybody got back to them", async () => {
  const { ask } = setup("12-28 10:00", {
    talks: {
      kJamie: [inn("12-28 09:40", "Can I still come today?"), inn("12-28 09:38", "Hi!"), out("12-27 12:00", "Still interested?"), out("12-26 12:00", "How about Monday?", "kilo-dana")],
      kNia: [out("12-28 09:50", "Sure, see you then", "kilo-dana"), inn("12-28 09:30", "Is class on today?")],
      kMax: [out("12-28 09:52", "Happy holidays!"), inn("12-28 09:51", "What time do you open tomorrow?")],
      kQuinn: [inn("12-28 09:20", "", { messageType: "TYPE_CALL", meta: { call: { duration: 0, status: "no-answer" } } })],
      kPitch: [inn("12-28 09:45", "I sell ads")],
      kBrandNew: [inn("12-28 09:55", "How much is it?")],
      kLee: [out("12-28 09:30", "See you at 5", "kilo-dana"), inn("12-28 08:10", "Is it on?")],
      kRobin: [inn("12-28 09:33", "Thank you!"), out("12-28 09:00", "You're all set", "kilo-dana")],
      kNo: [inn("12-28 09:34", "Not interested, please stop texting me")],
      kPat: [inn("12-28 09:35", "", { messageType: "TYPE_INSTAGRAM" })],
    },
  });
  const { text } = await ask("text_replies");
  assert.match(text, /^7 people wrote or called in since Dec 28, 9:00 AM:\n- Quinn Park [^\n]* called, and nobody picked up at Dec 28, 9:20 AM\. NOBODY HAS ANSWERED YET\./);
  assert.match(text, /- Jamie Long [^\n]* wrote at Dec 28, 9:40 AM: "Hi! \/ Can I still come today\?"\. NOBODY HAS ANSWERED YET\. Before that we last wrote Dec 26, 12:00 PM\. Kilo id kJamie/);
  assert.match(text, /- 🔥 Max Open \(member\)[^\n]* NOBODY HAS ANSWERED YET/, "a text Kilo sends by itself answers nobody");
  assert.match(text, /- Nia Risk \(member\)[^\n]* Dana got back to them at Dec 28, 9:50 AM/);
  assert.match(text, /- Robin Vale [^\n]*: "Thank you!"\. Nothing to answer\./);
  assert.match(text, /- Casey No [^\n]* That is a no: nothing to answer\./);
  assert.match(text, /Only shared a picture or a story: Pat Reed\nNot counted: 1 sales pitch or automatic message\./);
  assert.equal(text.match(/NOBODY HAS ANSWERED YET/g)?.length, 4, "whoever needs an answer comes first");
  assert.match(text, /How to answer \(guidance for you; never send this block\)[^]*Never answer anyone on your own account/);
  const { text: day } = await ask("text_replies", { minutes: 1440 });
  assert.match(day, /- Lee Strong \(member\)[^\n]* Dana got back to them/);
});

test("how our own texts went: who went without in every send of the last days, and when that can't be read", async () => {
  const { ask, agree, gym, wait } = setup("12-28 10:00", { ways: { kLee: [{ status: "undelivered" }], kMax: [{ refuses: 400 }], kRobin: [{ status: "undelivered" }] } });
  await agree(CLIENTS);
  wait(10 * 60_000);
  await agree(ROBIN);
  wait(10 * 60_000);
  await agree({ to: "andy north", text: "Hi" });
  const { text } = await ask("text_replies");
  assert.match(text, /The last text sent this way:\nSent to Andy North[^]*\nWho an earlier text didn't get to, or may not have \(Dec 28, 10:1\d AM, 1 person\):\n- it did NOT arrive \(Kilo says: undelivered\): Robin Vale\nWho an earlier text didn't get to, or may not have \(Dec 28, 10:00 AM, 5 people\):\n- Kilo said: Not possible for this contact: 🔥 Max Open\n- it did NOT arrive \(Kilo says: undelivered\): Lee Strong/);
  await agree(ROBIN);
  assert.doesNotMatch((await ask("text_replies")).text, /did NOT arrive[^\n]*Robin Vale/, "whoever got the same words after all isn't missing them");
  gym.texts.textsSince = () => Promise.reject(new Error("down"));
  assert.match((await ask("text_replies")).text, /Our own texts couldn't be read just now, so nobody can say here how the last ones went/);
});

test("a conversation Kilo won't show is named, not left out", async () => {
  const talks = { kRobin: [inn("12-28 09:40", "Yes please!")], kNia: [inn("12-28 09:45", "Sick today")] };
  const { text } = await setup("12-28 10:00", { talks, hidden: ["kNia"] }).ask("text_replies");
  assert.match(text, /^1 person wrote or called in since [^\n]*:\n- Robin Vale [^\n]*"Yes please!"[^\n]*\nSomething was said with these too, and Kilo won't show it just now: Nia Risk\. They may have written: look in Kilo\.\n/);
  assert.doesNotMatch(text, /Still waiting[^\n]*Nia/);
  assert.equal((await setup("12-28 10:00", { talks, hidden: ["kNia", "kRobin"] }).ask("text_replies")).isError, true, "none at all: Kilo is down");
  const some = setup("12-28 10:00", { talks: { kNia: talks.kNia, kAndy: [out("12-28 09:40", "See you", "kilo-dana")] }, hidden: ["kNia"] });
  assert.match((await some.ask("text_replies")).text, /^Somebody may have written since Dec 28, 9:00 AM, and it can't be seen just now\. Say so\.\n[^\n]*won't show it just now: Nia Risk\./, "it never says that nobody wrote when it can't see everything");
  const leads = LEADS.map((l) => (l.kiloId === "kAlex2" ? { ...lead("12-12 08:00", { kiloId: "kAlex2", name: "Alex Moss", touches: [them("12-22 10:00")] }), checkedAt: l.checkedAt } : l));
  const twins = setup("12-28 10:00", { leads, talks: { ...talks, kAlex1: [inn("12-28 09:45", "Hi")] }, hidden: ["kAlex1"] });
  assert.match((await twins.ask("text_replies")).text, /won't show it just now: Alex Moss\.[^]*\nStill waiting for an answer from before, 2: Alex Moss \(since Tue, Dec 22\)/, "another one with the same name still waits");
});

test("nobody wrote: it says so, and who still waits from before", async () => {
  const { text } = await setup().ask("text_replies", { minutes: 15 });
  assert.match(text, /^Nobody wrote or called in since Dec 28, 9:45 AM\.\nStill waiting for an answer from before, 2: Jamie Long \(since Wed, Dec 23\), Nia Risk \(since Thu, Dec 24\)\n/);
});
