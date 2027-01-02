/** Tests for who a group is (no network, nobody real: test-gym.ts) */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Group, Person } from "./audience";
import { AskError } from "../mcp/gym-mcp";
import { at, lead, them, us } from "../sales-process/test-leads";
import { GROUPS, isAnswerTo, meantFirst, needsOf, pick, planIn } from "./audience";
import { textsOffIn } from "./people";
import { CONTACTS, FIRST_DAYS, LEADS, madeUpGym, PAGES } from "./test-gym";

const TODAY = "2026-12-28";
async function who(groups: Group[], ...gym: Parameters<typeof madeUpGym>) {
  const made = madeUpGym(...gym);
  const { people, known } = await made.gym.people(needsOf(groups), made.now());
  const { picked, unsure, words } = pick(people, groups, known, TODAY);
  return { names: picked.map((p) => p.kiloId ?? `(${p.name})`).sort().join(" "), unsure: [...unsure].map(([p, why]) => `${p.name}: ${why}`), words, reads: made.reads.sort().join(" ") };
}
const [ANY] = CONTACTS;
/** Another contact in the made-up gym */
const contact = (id: string, first: string, last: string, over = {}) => ({ ...ANY!, id, firstNameRaw: first, lastNameRaw: last, phone: null, ...over });

test("the groups the gym asks for, with nothing built for any of them", async () => {
  const asked: [string, Group[], string][] = [
    ["upcoming appointments", [{ appointment: ["upcoming"] }], "kAndy kKay"],
    ["current clients", [{ status: ["current_member"] }], "(Una Nokilo) kLee kMax kNia kOwen kPia kRae"],
    ["at-risk members", [{ status: ["at_risk"] }], "kNia"],
    ["Day 1 to 3", [{ column: ["Day 1", "Day 2"] }], "kAlex1 kAlex2 kNo kPat kRobin kStop"],
    ["came to a visit and never joined", [{ status: ["lead"], appointment: ["showed"] }], "kQuinn"],
    ["open gym members", [{ plan: ["open_gym"] }], "(Una Nokilo) kMax kRae"],
    ["leads waiting for us 3 days or more", [{ status: ["lead"], waiting_days: 3 }], "kJamie"],
    ["new members this month", [{ status: ["current_member"], joined_from: "2026-12-01" }], "(Una Nokilo) kPia"],
  ];
  for (const [what, groups, names] of asked) assert.equal((await who(groups)).names, names, what);
});

test("filters together, several groups, and who is left out of them", async () => {
  assert.equal((await who([{ status: ["current_member"], not: { payment: ["owing", "failed"] } }])).names, "(Una Nokilo) kLee kNia kPia kRae");
  assert.equal((await who([{ status: ["lead"], not: { column: ["Day 1"], source: ["instagram"] } }])).names, "kAndy kJamie kKay kNo kQuinn", "whoever fits any one of `not` is out");
  assert.equal((await who([{ status: ["at_risk"] }, { appointment: ["upcoming"] }])).names, "kAndy kKay kNia", "anybody in either");
  assert.equal((await who([{ status: ["current_member"], days_since_class_min: 10 }])).names, "kNia");
  assert.equal((await who([{ owner: ["dana"], interested_in: ["open_gym"] }])).names, "kRobin");
  assert.equal((await who([{ appointment_from: "2027-01-01" }])).names, "kAndy kKay");
  assert.equal((await who([{ status: ["lead"], came_in_from: "2026-12-18", came_in_to: "2026-12-20" }])).names, "kKay kRobin");
  assert.equal((await who([{ status: ["lead"], last_word_from: ["us"] }])).names, "kRobin");
  assert.equal((await who([{ status: ["former_member"] }])).names, "kGus");
  const { words } = await who([{ status: ["lead"], waiting_days: 3, not: { column: ["needs human"] } }, { tags: ["Trial"] }]);
  assert.equal(words, `lead, waiting for an answer for 3+ days, not in "Needs Human Today"; and tagged "trial"`);
});

test("someone with two contacts in Kilo is one person, and texts switched off on either count", async () => {
  const contacts = CONTACTS.map((c) => (c.id === "kMaxOld" ? { ...c, dndSettings: { SMS: { status: "active", message: "STOP" } } } : c));
  const { gym, now } = madeUpGym("12-28 10:00", { contacts });
  const { people } = await gym.people(new Set(["members"]), now());
  const of = (id: string) => people.find((p) => p.kiloId === id)!;
  assert.deepEqual([of("kLee").kind, of("kLeeTwo").kind, of("kLeeTwo").aside], ["member", "other", "second contact of the same person"]);
  assert.deepEqual([of("kMax").kind, of("kMax").textsOff, of("kMaxOld").kind], ["member", "they texted STOP", "other"]);
  assert.deepEqual([of("kQuinn").kind, of("kQuinn").visits.map((v) => v.result), of("kQuinnInsta").kind], ["lead", ["came"], "other"], "the one with a phone number, with the visit of the other");
});

test("what is known of somebody with two contacts counts, whichever of them it is on", async () => {
  const contacts = [
    ...CONTACTS.map((c) => (c.id === "kQuinnInsta" ? { ...c, tags: ["came from Instagram"], assignedTo: "kilo-dana" } : c)),
    contact("kUna", "una", "nokilo", { phone: "+17145557001", tags: ["vip"] }), contact("kUnaOld", "Una", "Nokilo", { tags: ["old"], assignedTo: "kilo-tony" }),
  ];
  const leads = [...LEADS, ...["kUna", "kUnaOld"].map((kiloId) => ({ ...LEADS.find((l) => l.kiloId === "kOwen")!, kiloId, memberId: "106" }))];
  const { gym, now } = madeUpGym("12-28 10:00", { contacts, leads });
  gym.boardNow = () => Promise.reject(new Error("not asked here"));
  const { people } = await gym.people(new Set(["members"]), now());
  const of = (id: string) => people.find((p) => p.kiloId === id)!;
  assert.deepEqual([of("kUna").tags, of("kUna").owner, of("kUna").kind, of("kUnaOld").kind], [["vip", "old"], "Tony E.", "member", "other"]);
  assert.deepEqual([of("kQuinn").tags, of("kQuinn").owner, of("kQuinn").column, of("kQuinn").cardOn], [["came from Instagram"], "Dana", "Needs Human Today", "kQuinn"]);
});

test("a mother and her child on one phone or address are two people: the member is the one with that name", async () => {
  const family = [contact("kMum", "Flo", "Family", { phone: "+17145557001" }), contact("kChild", "Gia", "Family", { phone: "+17145557002" }), contact("kUncle", "", "", { phone: "+17145557003" })];
  const record = (kiloId: string, over = {}) => ({ ...lead("11-01 08:00", { kiloId, name: kiloId, memberId: "120", listed: "now", leftOut: "already a member", card: null, cardStatus: null, ...over }), checkedAt: new Date(at("12-28 09:00")) });
  const members = { ...PAGES.members, members: [...PAGES.members.members, { memberId: "120", name: "Gia Family", plan: "Open Gym" }] };
  const clients: Group[] = [{ status: ["current_member"], plan: ["open_gym"] }];
  const given = { contacts: [...CONTACTS, ...family], leads: [...LEADS, record("kMum"), record("kChild"), record("kUncle")], pages: { members } };
  const { gym, now } = madeUpGym("12-28 10:00", given);
  const { people } = await gym.people(needsOf(clients), now());
  const of = (id: string) => people.find((p) => p.kiloId === id)!;
  assert.deepEqual([of("kChild").kind, of("kChild").plan, of("kMum").kind, of("kMum").plan, of("kMum").aside, of("kUncle").kind], ["member", "open_gym", "other", null, "has the phone number or email address of a member with another name", "other"]);
  assert.equal((await who(clients, "12-28 10:00", given)).names, "(Una Nokilo) kChild kMax kRae");

  // The child isn't in Kilo at all: named as missing, and nobody else gets it for them
  const without = { ...given, contacts: [...CONTACTS, ...family.map((c) => (c.id === "kChild" ? { ...c, firstNameRaw: "Ida" } : c))] };
  assert.equal((await who(clients, "12-28 10:00", without)).names, "(Gia Family) (Una Nokilo) kMax kRae");
  // Only one contact, with another name: it stands for the member, and that is said
  const alone = madeUpGym("12-28 10:00", { ...given, contacts: [...CONTACTS, family[0]!], leads: [...LEADS, record("kMum")] });
  const mum = (await alone.gym.people(needsOf(clients), now())).people.find((p) => p.kiloId === "kMum")!;
  assert.deepEqual([mum.kind, mum.listedAs], ["member", "Gia Family"]);
  assert.equal(of("kMax").listedAs, null, "an emoji is no other name");

  // Without the member list nobody can tell whose number it is: both stay who they are
  const { people: unlisted } = await gym.people(new Set(), now());
  assert.deepEqual(["kMum", "kChild"].map((id) => unlisted.find((p) => p.kiloId === id)!.kind), ["member", "member"]);
});

test("texts switched off for a phone are off for every contact with that number", async () => {
  const stop = CONTACTS.find((c) => c.id === "kStop")!;
  const { gym, now } = madeUpGym("12-28 10:00", { contacts: [...CONTACTS, contact("kTwin", "Uma", "Twin", { phone: stop.phone })] });
  const { people } = await gym.people(new Set(), now());
  assert.equal(people.find((p) => p.kiloId === "kTwin")!.textsOff, "they texted STOP");
});

test("a page or a record that is only half there is an error, never a list", async () => {
  const half: [string, Group, Record<string, unknown>][] = [
    ["everybody reads as at risk when GymMaster is down", { status: ["at_risk"] }, { "at-risk": { ...PAGES["at-risk"], status: "partial" } }],
    ["and when it answers without a single class", { status: ["at_risk"] }, { "at-risk": { ...PAGES["at-risk"], _meta: { bookingsQueried: 0 } } }],
    ["last month's members", { status: ["current_member"] }, { members: { ...PAGES.members, live: false } }],
    ["no month at all", { status: ["current_member"] }, { members: { status: "no_data", members: [] } }],
    ["last month's billing", { payment: ["owing"] }, { payments: { ...PAGES.payments, _meta: { live: false } } }],
  ];
  for (const [what, group, pages] of half) await assert.rejects(who([group], "12-28 10:00", { pages }), /was only half read/, what);

  const { gym, sources, now } = madeUpGym();
  for (const day of ["2026-12-24", "2026-10-01"]) {
    sources.recordedDays = (() => Promise.resolve([{ day, members: new Map() }])) as unknown as typeof sources.recordedDays;
    await assert.rejects(gym.people(new Set(["classes"]), now()), /no daily member record from the last days/, day);
  }
});

test("whoever a filter can't be told for is named, and neither in the group nor quietly out of it", async () => {
  const payments = { ...PAGES.payments, members: PAGES.payments.members.filter((m) => m.memberId !== "107").map((m) => (m.memberId === "104" ? { ...m, cardCheckFailed: true } : m)) };
  const members = { ...PAGES.members, members: PAGES.members.members.map((m) => (m.memberId === "105" ? { ...m, plan: null } : m)) };
  const pages = { payments, members };
  const cant = (...names: string[]) => names.map((name) => `${name}: their payments couldn't be checked just now`);
  // What somebody owes is known without their card; whether it was refused isn't, when GymMaster doesn't say so itself
  for (const [payment, names, unsure] of [["failed", "kMax", cant("Owen Owes", "Rae Nophone")], ["owing", "kMax kOwen", cant("Rae Nophone")], ["paid_up", "(Una Nokilo) kLee kNia kPia", cant("Rae Nophone")]] as const) {
    const got = await who([{ payment: [payment] }], "12-28 10:00", { pages });
    assert.deepEqual([got.names, got.unsure], [names, unsure], payment);
  }
  const not = await who([{ status: ["current_member"], not: { payment: ["owing", "failed"] } }], "12-28 10:00", { pages });
  assert.equal(not.names, "(Una Nokilo) kLee kNia kPia");
  assert.ok(not.unsure.includes(cant("Rae Nophone")[0]!));
  assert.deepEqual((await who([{ plan: ["open_gym"] }], "12-28 10:00", { pages })).unsure, ["Pia New: the gym app doesn't know their plan just now"]);
  assert.deepEqual((await who([{ status: ["current_member"], not: { days_since_class_max: 7 } }])).unsure, ["Owen Owes", "Pia New", "Rae Nophone", "Una Nokilo"].map((name) => `${name}: not in the record of classes yet`));
  const either = await who([{ payment: ["failed"] }, { status: ["current_member"] }], "12-28 10:00", { pages });
  assert.deepEqual([either.names, either.unsure], ["(Una Nokilo) kLee kMax kNia kOwen kPia kRae", []], "in one of the groups for sure is enough");
});

test("somebody on hold with a bill that isn't paid is neither owing nor paid up, as on the payments list", async () => {
  const payments = { ...PAGES.payments, members: PAGES.payments.members.map((m) => (m.memberId === "103" ? { ...m, owed: 40 } : m)) };
  const names = async (payment: "owing" | "failed" | "paid_up") => (await who([{ payment: [payment] }], "12-28 10:00", { pages: { payments } })).names;
  assert.deepEqual([await names("owing"), await names("failed"), await names("paid_up")], ["kMax kOwen", "kMax", "(Una Nokilo) kLee kPia kRae"]);
});

test("the day someone joined is the first one GymMaster has, not the first payment since they were put into Kilo", async () => {
  const joined = async (from: string, to?: string, given: Parameters<typeof madeUpGym>[1] = {}) => who([{ status: ["current_member"], joined_from: from, ...(to && { joined_to: to }) }], "12-28 10:00", given);
  assert.equal((await joined("2026-11-01", "2026-11-30")).names, "kOwen");
  assert.equal((await joined("2026-12-09", "2026-12-09")).names, "kPia");
  assert.equal((await joined("2026-01-01", "2026-06-30")).names, "kMax kRae");
  assert.equal((await who([{ joined_to: "2025-12-31" }])).names, "kLee kLeeTwo", "also without saying that they are members (her second contact is left out by name after this)");
  const august = { joined_from: "2026-08-01", joined_to: "2026-08-31" };
  const welcome = await who([august]);
  assert.deepEqual([welcome.names, welcome.words], ["kNia", "joined from 2026-08-01 to 2026-08-31, not former member"], "whoever left since is only meant when it says so");
  assert.equal((await who([{ ...august, status: ["former_member"] }])).names, "kGus");
  assert.equal((await who([{ status: ["former_member"], not: august }])).names, "", "and left out with the others who joined then");
  const { "104": _, ...others } = FIRST_DAYS;
  const got = await joined("2026-12-01", undefined, { firstDays: others });
  assert.deepEqual([got.names, got.unsure], ["(Una Nokilo) kPia", ["Owen Owes: GymMaster doesn't say when they joined"]]);
});

test("quiet for days: since the last word, or since they came in when there never was one", async () => {
  const quiet = async (status: "lead" | "current_member", days: number) => (await who([{ status: [status], quiet_days: days }])).names;
  assert.equal(await quiet("current_member", 5), "(Una Nokilo) kMax kOwen kPia kRae", "Nia wrote 4 days ago, Lee got a text yesterday");
  assert.equal(await quiet("current_member", 0), "(Una Nokilo) kLee kMax kNia kOwen kPia kRae");
  assert.equal(await quiet("lead", 8), "kAlex1 kAlex2 kKay kNo kPat kQuinn kStop", "Andy came in 7 days ago, and nobody has said a word yet");
});

test("the founders are only in a group that asks for them", async () => {
  assert.equal((await who([{ status: ["team"] }])).names, "kDana kTony");
  assert.doesNotMatch((await who([{ owner: ["nobody"] }])).names, /\b(kTony|kDana)\b/);
});

test("something the gym doesn't have is an error that says what there is", async () => {
  await assert.rejects(who([{ column: ["Day 9"] }]), (e) => e instanceof AskError && /there is no column on the sales board called "Day 9"\. There is: Day 1, Day 2\./.test(e.message));
  await assert.rejects(who([{ tags: ["vip"] }]), /there is no tag in Kilo called "vip"\. There is: trial\./);
  await assert.rejects(who([{ owner: ["Zoe"] }]), /There is: Dana, Tony E\., nobody\./);
  await assert.rejects(who([{}]), /a group needs at least one filter/);
  await assert.rejects(who([{ not: { status: ["lead"] } }]), /a group needs at least one filter/);
  assert.equal(GROUPS.safeParse([{ status: ["everyone"] }]).success, false);
  assert.equal(GROUPS.safeParse([{ status: ["lead"], colum: ["Day 1"] }]).success, false, "a filter that is spelled wrong isn't dropped");
  assert.equal(GROUPS.safeParse([{ status: ["lead"], not: { tag: ["trial"] } }]).success, false);
  assert.equal(GROUPS.safeParse([]).success, false);
});

test("only what a group needs is read", async () => {
  assert.equal((await who([{ column: ["Day 1"] }])).reads, "");
  assert.equal((await who([{ status: ["at_risk"] }])).reads, "at-risk members");
  assert.equal((await who([{ status: ["current_member"], not: { payment: ["failed"] } }])).reads, "members payments");
  assert.equal((await who([{ joined_from: "2026-12-01" }])).reads, "members");
  assert.deepEqual([...needsOf([])], [], "a text to one person waits for none of it");
});

test("who waits is brought up to this minute", async () => {
  const waiting: Group[] = [{ waiting_days: 0 }];
  const talk = (direction: string, dateAdded: string, body: string, userId?: string) => ({ direction, dateAdded, body, userId, source: userId ? "app" : "workflow" });
  const jamie = [talk("inbound", them("12-23 10:00").at, "Can I come by today?")];
  assert.equal((await who(waiting)).names, "kJamie kNia");
  assert.equal((await who(waiting, "12-28 10:00", { talks: { kJamie: [talk("outbound", us("12-28 09:30").at, "Sure!", "kilo-dana"), ...jamie], kRobin: [talk("inbound", them("12-28 09:40").at, "What are your hours?")], kPat: [talk("inbound", them("12-28 09:40").at, "Thank you!")] } })).names, "kNia kRobin", "one was answered since, another asked something, and a thank you needs no answer");
  assert.equal((await who(waiting, "12-28 10:00", { talks: { kJamie: [talk("outbound", us("12-28 09:30").at, "Still interested?"), ...jamie] } })).names, "kJamie kNia", "a text Kilo sent by itself answers nobody");
});

test("whose text it was is known before any conversation is read", async () => {
  const { gym, sources, now } = madeUpGym("12-28 10:00", { talks: { kRobin: [{ direction: "inbound", dateAdded: at("12-28 09:40"), body: "Is it on?" }] } });
  const order: string[] = [];
  const { messagesOf } = sources;
  sources.ourTextsEach = async () => {
    await new Promise((r) => setTimeout(r, 20));
    order.push("our texts");
    return new Map();
  };
  sources.messagesOf = (...asked) => (order.push("a conversation"), messagesOf(...asked));
  await gym.people(new Set(), now());
  assert.deepEqual(order, ["our texts", "a conversation"]);
});

test("which texts count as getting back to someone: who waits for an answer isn't forgotten over a text to many", () => {
  const waits = { waitingSince: "2026-12-24" } as Person;
  const other = { waitingSince: null } as Person;
  const says = (groups: Group[], named = 0, isPicked = groups.length > 0) => [isAnswerTo(waits, { groups, named, isPicked }), isAnswerTo(other, { groups, named, isPicked })];
  assert.deepEqual(says([], 1), [true, true], "one person by name");
  assert.deepEqual(says([], 2), [false, true], "several by name");
  assert.deepEqual(says([{ status: ["lead"], waiting_days: 0 }]), [true, true], "picked for waiting");
  assert.deepEqual(says([{ status: ["lead"], waiting_days: 0 }], 1, false), [false, true], "only named beside those");
  for (const group of [{ status: ["at_risk"] }, { days_since_class_min: 14 }] satisfies Group[]) assert.deepEqual(says([group]), [false, true], "gone quiet");
  for (const group of [{ status: ["current_member"] }, { status: ["at_risk", "lead"] }, { appointment: ["upcoming"] }, { days_since_class_min: 0 }] satisfies Group[]) assert.deepEqual(says([group], 1), [false, false], `a greeting to ${JSON.stringify(group)}`);
  assert.deepEqual(says([{ waiting_days: 0 }, { status: ["at_risk"] }]), [false, true]);
});

test("a conversation Kilo won't show: as on record, a no included, and nobody is taken for a sure thing", async () => {
  const talks = { kNo: [{ direction: "inbound", dateAdded: at("12-28 09:40"), body: "Wait, what?" }], kLee: [{ direction: "outbound", dateAdded: at("12-28 09:40"), body: "Hi" }], kKay: [{ direction: "inbound", dateAdded: at("12-28 09:40"), body: "No thanks, please stop" }] };
  const { gym, now } = madeUpGym("12-28 10:00", { talks, hidden: ["kNo", "kLee"] });
  const { people } = await gym.people(new Set(), now());
  const of = (id: string) => people.find((p) => p.kiloId === id)!;
  assert.deepEqual([of("kNo").saidNo, of("kNo").talkUnread, of("kNo").waitingSince], [true, true, TODAY]);
  assert.deepEqual([of("kLee").talkUnread, of("kKay").talkUnread, of("kKay").saidNo], [true, false, true]);
  const quiet = await who([{ status: ["current_member"], quiet_days: 3 }], "12-28 10:00", { talks, hidden: ["kNo", "kLee"] });
  assert.deepEqual(quiet.unsure, ["Lee Strong: their last messages couldn't be read just now"]);
});

test("of several appointments the one the group is about", () => {
  const [monday, wednesday] = [at("2027-01-04 17:30"), at("2027-01-06 17:00")];
  assert.deepEqual(meantFirst([monday, wednesday], [{ appointment_from: "2027-01-06", appointment_to: "2027-01-06" }]), [wednesday, monday]);
  assert.deepEqual(meantFirst([monday, wednesday], [{ appointment: ["upcoming"] }]), [monday, wednesday]);
});

test("what kind of plan it is, by its name", () => {
  assert.deepEqual(["Founders Special - Unlimited Classes", "Open Gym", "2x Week Limited Classes", "One on One PT", "8 Class Pack", "Something else", null].map(planIn), ["unlimited_classes", "open_gym", "limited_classes", "personal_training", "limited_classes", null, null]);
});

test("texts switched off in Kilo, and by what", () => {
  const sms = (status: string, message = "") => ({ dnd: false, dndSettings: { SMS: { status, message } } });
  assert.deepEqual([sms("active", "STOP"), sms("permanent", "error 21610"), sms("active", "Updated by workflow"), sms("inactive", "STOP"), { dnd: true }, {}, { dnd: false, dndSettings: { Email: { status: "active" } } }].map(textsOffIn), [
    "they texted STOP", "they texted STOP", "texts to them are switched off in Kilo", null, "all messages to them are switched off in Kilo", null, null,
  ]);
});
