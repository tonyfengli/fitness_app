/**
 * Everything the members on the sales list are decided and answered from, read the moment somebody asks: billing, classes
 * and bookings from GymMaster, messages, notes and tasks from Kilo, and what our own record has. Read-only. When one of the
 * two doesn't answer this throws: a member who wrote back an hour ago would otherwise be listed as if they hadn't.
 */

import { and, desc, eq, gte, inArray } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiBillingLink, RetentionEvent } from "@acme/db/schema";
import { NextRequest } from "next/server";

import type { LeadRow, Reading } from "../lead-record/store";
import type { KiloContact } from "../kilo";
import type { MemberBilling } from "../member-billing";
import type { AtRiskMember } from "../at-risk";
import type { AnaheimPerson } from "../gymmaster-sources";
import type { Cleared, Flag, StoryLine } from "../payments/rules";
import type { Booked, LoggedContact, MemberFacts, MemberPick, Named, Since, TakenOff, Talk, TeamNote } from "./facts";
import type { Payment, Story } from "./cards";
import type { PaymentRow } from "~/app/save-calls/types";
import { GET as newMembersPage } from "~/app/api/agent/new-members/route";
import { AT_RISK_DAYS, computeAtRisk, LOOKBACK_DAYS, VALID_ATTENDANCE } from "../at-risk";
import { shortError } from "../error-text";
import { fetchGymMasterReport } from "../gymmaster-report";
import { fetchOldAccountReport, getAnaheimPeople, getMatches, newAccountApi } from "../gymmaster-sources";
import { contactUrl, listKiloContacts, listKiloCustomFields } from "../kilo";
import { conversationsSince, mapLimit, messagesOf, notesOn, staff, tasksOn } from "../kilo-leads";
import { addDays, ptDay, ptInstant } from "../kilo-leads-core";
import { ID_FIELD } from "../kilo-members";
import { findInGym, gymDay, gymIndex } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { notesFrom } from "../lead-record/notes";
import { latestReadings, savedLeads } from "../lead-record/store";
import { getBilling } from "../member-billing";
import { isOutdated } from "../payments/by-hand";
import { clearedOf, countsIn, flagOf, NO_MEMBER_PLAN, owesOf, paidByDay, refusedIn } from "../payments/rules";
import { memberLifecycle } from "../retention-history";
import { readSaved } from "../saved-list";
import { searchMeetings } from "../team/meetings";
import { cardFailedOf, LOG_BEGINS, NEW_DAYS, NO_TALK, plainName, talkOf } from "./facts";
import { pickedDays } from "./store";

const DATA_BEGINS = "2026-08-01"; // classes and payments
const AT_ONCE = 6;
const PICKED_BEFORE_DAYS = 21;
const STAFF = /staff/i;
/** Whoever has another plan is told when they write: also the add-on Costa Mesa's members have here (Tony, December 29, 2026), though it makes nobody a member to reach out to */
const NOT_TOLD = /trial|staff/i;

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const amount = (v: unknown) => parseFloat(text(v).replace(/[^0-9.-]/g, "")) || 0;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

// ---------------------------------------------------------------------------
// GymMaster

interface NewMember extends Named {
  membershipType: string | null;
  planPrice: string | null;
  memberSince: string;
  signedUp: string;
  daysSinceSignup: number;
  onboardedOn: string | null;
}
/** The new members as the Retention tab has them: the rules for who is new are in its page */
async function newMembers(): Promise<NewMember[]> {
  const response = await newMembersPage(new NextRequest("http://gym.app/api/agent/new-members", { headers: { "X-OPENCLAW-API-KEY": process.env.OPENCLAW_API_KEY ?? "" } }));
  const data = (await response.json()) as { newMembers?: NewMember[]; error?: string };
  if (!response.ok || !data.newMembers) throw new Error(`the new members couldn't be read: ${data.error ?? response.status}`);
  return data.newMembers;
}

export interface Gym {
  today: string;
  people: AnaheimPerson[];
  bills: Map<string, MemberBilling>;
  /** Who counts as a member (payments/rules.ts), with whoever a founder took off this list: who that is is read apart from it */
  counted: Set<string>;
  quiet: Map<string, AtRiskMember>;
  /** Signed up within the last NEW_DAYS and not welcomed yet */
  fresh: Map<string, NewMember>;
  /** Everybody whose reply is told: members, whoever is new, and whoever owes money. No staff, no trials. */
  current: Map<string, Named>;
  links: { memberId: string; memberName: string; paidByMemberId: string; paidByName: string }[];
  /** Who came back to class on this day or later after two weeks without one, and when: whoever we got in touch with before that still counts as reached */
  backSince: (day: string) => Map<string, string>;
}

export async function readGym(now: Date): Promise<Gym> {
  const today = ptDay(now);
  const [{ members, others }, risk, all, people, links] = await Promise.all([getBilling(), computeAtRisk(now), newMembers(), getAnaheimPeople(), db.select().from(KpiBillingLink)]);
  if (!risk) throw new Error("there is no member list yet: no month is finalized");
  if (risk.gymMasterError) throw new Error(`GymMaster didn't send the classes: ${shortError(risk.gymMasterError)}`);
  const bills = new Map([...members, ...others].map((m) => [m.memberId, m]));
  const counted = countsIn(risk.roster, []);
  const isStaff = (id: string) => !!bills.get(id)?.plans.length && bills.get(id)!.plans.every((p) => STAFF.test(p.name));
  const listed = [
    ...risk.roster.members.map(({ memberId, name }) => ({ memberId, name })),
    ...all.map(({ memberId, name }) => ({ memberId, name })),
    ...members.filter((m) => owesOf(m, today) ?? m.plans.some((p) => !NOT_TOLD.test(p.name))).map(({ memberId, name }) => ({ memberId, name })),
    // On the finalized list and gone since, with a bill still open
    ...others.filter((m) => counted.has(m.memberId) && owesOf(m, today)).map(({ memberId, name }) => ({ memberId, name })),
  ];
  const fresh = new Map(all.filter((m) => !m.onboardedOn && m.daysSinceSignup <= NEW_DAYS && counted.has(m.memberId)).map((m) => [m.memberId, m]));
  return {
    today,
    people,
    bills,
    counted,
    quiet: new Map(risk.members.map((m) => [m.memberId, m])),
    fresh,
    current: new Map(listed.filter((m) => !isStaff(m.memberId)).map((m) => [m.memberId, m])),
    links,
    backSince: (day) =>
      new Map(
        [...risk.standing.values()].flatMap((m) => {
          if (m.atRisk || m.excluded || m.pt || fresh.has(m.memberId)) return [];
          const days = [...(risk.visitDays.get(m.memberId) ?? [])].sort();
          const back = days.find((d) => d >= day);
          const before = days.filter((d) => d < day).at(-1);
          return back && (!before || daysBetween(before, back) >= AT_RISK_DAYS) ? [[m.memberId, back] as const] : [];
        }),
      ),
  };
}

/** How long they haven't come: since their last class, or since they joined when they had none in LOOKBACK_DAYS */
export function awayOf(gym: Pick<Gym, "quiet" | "today">, memberId: string, joined?: string | null): MemberFacts["quiet"] {
  const quiet = gym.quiet.get(memberId);
  if (!quiet) return null;
  const last = quiet.lastAttendance;
  const since = last ?? quiet.memberSince ?? joined;
  return { days: since ? Math.min(LOOKBACK_DAYS, daysBetween(since, gym.today)) : LOOKBACK_DAYS, last };
}

type Billed = Pick<Gym, "bills" | "counted" | "today">;
/** Everything unpaid, whether it is asked for now or not */
export const owesNow = (gym: Billed, memberId: string) => (gym.bills.has(memberId) ? owesOf(gym.bills.get(memberId)!, gym.today) : null);
/** What the payments rule goes by */
const moneyOf = (gym: Billed, memberId: string) => {
  const bill = gym.bills.get(memberId);
  return bill && { bill, counts: gym.counted.has(memberId), owes: owesOf(bill, gym.today), hold: bill.hold, plans: bill.plans };
};
/** Why they are on the payments lines, or null. Whoever was taken off the list by a founder is left out by who asks. */
export function flagNow(gym: Billed, memberId: string): Flag | null {
  const money = moneyOf(gym, memberId);
  return money ? flagOf(money, gym.today) : null;
}
/** Who came off the payments line since that day without a founder's doing, and how: for one day the list tells it */
export function clearedSince(gym: Billed, day: string): (Named & Cleared & { until: string | null })[] {
  return [...gym.counted].flatMap((memberId) => {
    const money = moneyOf(gym, memberId);
    if (!money) return [];
    const { bill } = money;
    const refusals = refusedIn(bill.failedAttempts).map(({ date, amount, reason }) => ({ date, amount, reason }));
    const payments = paidByDay(bill.payments.map((p) => ({ date: p.date, amount: p.amount, details: p.what ?? "" })));
    const cleared = clearedOf({ ...money, today: gym.today, charges: bill.charges, refusals, payments });
    return cleared && cleared.on >= day ? [{ memberId, name: bill.name, ...cleared, until: cleared.how === "on hold" ? bill.hold!.to : null }] : [];
  });
}
/** Everybody who could be on the list: on the payments lines, new, or away for two weeks */
export const candidateIds = (gym: Gym) => [...gym.current.keys()].filter((id) => gym.quiet.has(id) || gym.fresh.has(id) || flagNow(gym, id));

interface GymBooking {
  arrival?: string;
  starttime?: string;
  classname?: string | null;
  servicename?: string | null;
  resultname?: string;
}
/** The class; the new account often only says who gives it */
const classOf = (name: unknown, service: unknown) => text(name) || text(service).replace(/^Class Attendant$/, "") || "class";
/** Their bookings around today, as GymMaster has them this second (its reports can be hours old). Null when it doesn't answer. */
async function bookingsOf(memberId: string): Promise<(Booked & { attended: boolean })[] | null> {
  try {
    const rows = await newAccountApi<GymBooking[] | { result?: GymBooking[] }>(`/api/v3/member/${memberId}/booking`);
    return (Array.isArray(rows) ? rows : (rows.result ?? []))
      .filter((b) => b.arrival && VALID_ATTENDANCE.includes(b.resultname ?? ""))
      .map((b) => ({ day: b.arrival!.slice(0, 10), time: b.starttime?.slice(0, 5) ?? null, what: classOf(b.classname, b.servicename), attended: b.resultname !== "Booking" }))
      .sort((a, b) => `${a.day}${a.time}`.localeCompare(`${b.day}${b.time}`));
  } catch (err) {
    console.warn("[member-list] no bookings for one member:", shortError(err));
    return null;
  }
}
const startsAt = (b: Booked) => ptInstant(b.day) + (Number(b.time?.slice(0, 2) ?? 0) * 60 + Number(b.time?.slice(3, 5) ?? 0)) * 60_000;
const isAhead = (now: Date) => (b: Booked & { attended: boolean }) => !b.attended && startsAt(b) > now.getTime();

// ---------------------------------------------------------------------------
// Kilo

export interface InKilo {
  /** By member number: some have two contacts */
  contacts: Map<string, KiloContact[]>;
  nameOf: (userId?: string | null) => string | null;
  /** Their messages from `since` on, of everybody asked for who had any */
  talks: (memberIds: string[], since: number) => Promise<Map<string, Talk>>;
  /** The members whose conversation moved since then */
  movedSince: (since: number) => Promise<string[]>;
}

export async function readKilo(today: string): Promise<InKilo> {
  const [people, contacts, fields, { byUserId }] = await Promise.all([getAnaheimPeople(), listKiloContacts(), listKiloCustomFields(), staff()]);
  const idField = fields.find((f) => f.name === ID_FIELD)?.id;
  const gym = gymIndex(people, [], [], today);
  const byMember = new Map<string, KiloContact[]>();
  const memberOf = new Map<string, string>();
  for (const c of contacts) {
    const hit = findInGym(c, text(c.customFields?.find((f) => f.id === idField)?.value) || null, gym);
    if (!hit) continue;
    byMember.set(hit.record.memberId, [...(byMember.get(hit.record.memberId) ?? []), c]);
    memberOf.set(c.id, hit.record.memberId);
  }
  const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
  return {
    contacts: byMember,
    nameOf,
    talks: async (memberIds, since) => {
      const wanted = new Set(memberIds.flatMap((id) => byMember.get(id) ?? []).map((c) => c.id));
      const theirs = (await conversationsSince(since)).filter((c) => wanted.has(c.contactId));
      const read = await mapLimit(theirs, AT_ONCE, async (c) => ({ memberId: memberOf.get(c.contactId)!, messages: await messagesOf(c.id, since, undefined, String(c.lastMessageDate ?? "")) }));
      return new Map([...new Set(read.map((r) => r.memberId))].map((id) => [id, talkOf(read.filter((r) => r.memberId === id).flatMap((r) => r.messages), nameOf)]));
    },
    movedSince: async (since) => [...new Set((await conversationsSince(since)).flatMap((c) => memberOf.get(c.contactId) ?? []))],
  };
}

// ---------------------------------------------------------------------------
// What a founder said they did

const howLogged = ({ outreachMethod: method, outcome }: typeof RetentionEvent.$inferSelect): LoggedContact["how"] =>
  method === "in_person" || (method === "phone" && outcome === "reached") ? "talked" : method === "phone" ? "called" : method === "email" ? "emailed" : "texted";
/** Saved with outreach_log from this day on, by member number. What Kilo's nightly sync copied isn't in it: its hour is the sync's, and the message itself is read in Kilo. */
export async function loggedContacts(memberIds: string[], since: string): Promise<Map<string, LoggedContact[]>> {
  const told = new Map<string, LoggedContact[]>();
  if (!memberIds.length) return told;
  const rows = await db
    .select()
    .from(RetentionEvent)
    .where(and(inArray(RetentionEvent.memberId, memberIds), eq(RetentionEvent.eventType, "outreach_sent"), gte(RetentionEvent.eventDate, since)));
  for (const e of rows) {
    if (/^(kilo|drag):/.test(e.notes ?? "")) continue;
    told.set(e.memberId, [...(told.get(e.memberId) ?? []), { day: e.eventDate, savedAt: e.createdAt.toISOString(), how: howLogged(e), by: e.createdBy }]);
  }
  return told;
}

// ---------------------------------------------------------------------------
// One member, everything together

interface Kept {
  leads: LeadRow[];
  readings: Map<string, Reading>;
  /** What a founder logged about them, by member number */
  logged: Map<string, TeamNote[]>;
  picked: Map<string, string[]>;
}
async function readKept(memberIds: string[], today: string): Promise<Kept> {
  const [leads, readings, events, picked] = await Promise.all([
    savedLeads(),
    latestReadings(),
    db
      .select()
      .from(RetentionEvent)
      .where(and(inArray(RetentionEvent.memberId, memberIds), eq(RetentionEvent.eventType, "outreach_sent"), gte(RetentionEvent.eventDate, LOG_BEGINS)))
      .orderBy(desc(RetentionEvent.createdAt)),
    // Until the table is there nobody was picked
    pickedDays(addDays(today, -PICKED_BEFORE_DAYS), today).catch(() => new Map<string, string[]>()),
  ]);
  const logged = new Map<string, TeamNote[]>();
  for (const e of events) {
    if (e.notes?.startsWith("kilo:")) continue; // counted from Kilo's log: the message itself is there
    const said = [e.outcome ?? e.outreachMethod, e.outreachMessage, e.notes].filter(Boolean).join(": ");
    logged.set(e.memberId, [...(logged.get(e.memberId) ?? []), { at: new Date(ptInstant(e.eventDate, 12)).toISOString(), by: e.createdBy, text: `logged by hand: ${said}` }]);
  }
  return { leads, readings, logged, picked };
}

function planOf(bill: MemberBilling | undefined, fallback: { type: string | null; price: string | null }, today: string) {
  // Somebody can have an add-on or an old trial beside the membership
  const plans = [...(bill?.plans ?? [])].sort((a, b) => Number(NO_MEMBER_PLAN.test(a.name)) - Number(NO_MEMBER_PLAN.test(b.name)));
  const [main] = plans;
  return {
    plan: plans.length ? plans.map((p) => p.name).join(" + ") : fallback.type,
    price: main?.priceText ?? fallback.price,
    startsOn: plans.length && plans.every((p) => p.startDate && p.startDate > today) ? main!.startDate : null,
  };
}

async function factsOf(memberId: string, gym: Gym, kilo: InKilo, kept: Kept | null, talk: Talk, now: Date): Promise<MemberFacts> {
  const { today } = gym;
  const bill = gym.bills.get(memberId);
  const quiet = gym.quiet.get(memberId);
  const fresh = gym.fresh.get(memberId);
  const contacts = kilo.contacts.get(memberId) ?? [];
  const leads = kept?.leads.filter((l) => !l.leftOut) ?? [];
  const lead = leads.find((l) => l.memberId === memberId) ?? leads.find((l) => contacts.some((c) => c.id === l.kiloId));
  const [life, booked, tabs, tasks] = kept
    ? await Promise.all([memberLifecycle(memberId, !!bill?.plans.length), bookingsOf(memberId), mapLimit(contacts, AT_ONCE, (c) => notesOn(c.id)), mapLimit(contacts, AT_ONCE, (c) => tasksOn(c.id))])
    : [null, null, [], []];
  const since = quiet?.memberSince ?? fresh?.memberSince ?? bill?.plans.map((p) => p.startDate).filter((d) => d && d <= today).sort()[0] ?? null;
  const reading = lead && kept?.readings.get(lead.id);
  // The same note is often on the tab and in the conversation
  const written = notesFrom(tabs.flat(), talk.comments.map((c) => ({ body: c.text, dateAdded: c.at })), kilo.nameOf).map((n) => ({ at: n.at, by: n.by ?? talk.comments.find((c) => c.text === n.text)?.by ?? null, text: n.text }));
  const paidBy = gym.links.find((l) => l.memberId === memberId);
  const payer = paidBy && gym.bills.get(paidBy.paidByMemberId);
  const usual = life?.status === "ok" ? life.usual : null;
  return {
    memberId,
    name: gym.current.get(memberId)?.name ?? bill?.name ?? gym.people.find((p) => p.id === memberId)?.name ?? `Member ${memberId}`,
    ...planOf(bill, { type: quiet?.membershipType ?? fresh?.membershipType ?? null, price: quiet?.planPrice ?? fresh?.planPrice ?? null }, today),
    since,
    signupUnfinished: bill?.signupIncomplete ?? false,
    hold: bill?.hold && (!bill.hold.to || bill.hold.to >= today) ? { from: bill.hold.from, until: bill.hold.to } : null,
    newSince: fresh?.signedUp ?? null,
    quiet: awayOf(gym, memberId, since),
    owes: bill ? owesOf(bill, today) : null,
    flag: flagNow(gym, memberId),
    cardFailed: bill ? cardFailedOf(bill) : null,
    paysFor: gym.links.filter((l) => l.paidByMemberId === memberId).map((l) => ({ memberId: l.memberId, name: l.memberName })),
    paidBy: paidBy ? { memberId: paidBy.paidByMemberId, name: paidBy.paidByName, owes: payer ? (owesOf(payer, today)?.total ?? null) : null } : null,
    habit: life?.status === "ok" && life.totalVisits > 0
      ? {
          total: life.totalVisits,
          best: life.peakPerWeek,
          lately: life.lastFourPerWeek,
          classes: usual!.classes.map((c) => c.name),
          weekdays: usual!.weekdays.map((w) => w.name),
          time: usual!.times[0]?.name ?? null,
          last: life.lastVisit,
          breaks: life.gaps,
          noShows: life.missedBookings.noShow,
        }
      : null,
    booked: booked?.filter(isAhead(now)).map(({ day, time, what }) => ({ day, time, what })) ?? null,
    talk,
    tasks: tasks.flat().map((t) => ({ title: [t.title, t.body].map((x) => (x ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean).join(": "), due: t.dueDate ?? null, done: !!t.completed })),
    notes: [...written, ...(kept?.logged.get(memberId) ?? [])],
    asLead: lead
      ? { cameIn: ptDay(lead.cameInAt), source: lead.source, wants: lead.wants, broughtUp: Object.keys(logOf(lead).broughtUp), read: reading?.summary ?? null }
      : null,
    pickedOn: kept?.picked.get(memberId) ?? [],
    url: contacts[0] ? contactUrl(contacts[0].id) : null,
  };
}

/** `whole`: with what only a card or a story tells (classes, bookings, notes, tasks, the time as a lead) */
async function allFacts(memberIds: string[], gym: Gym, reading: Promise<InKilo>, now: Date, whole = true): Promise<MemberFacts[]> {
  const [kilo, kept] = await Promise.all([reading, whole && memberIds.length ? readKept(memberIds, gym.today) : null]);
  const talks = await kilo.talks(memberIds, ptInstant(LOG_BEGINS));
  return mapLimit(memberIds, AT_ONCE, (id) => factsOf(id, gym, kilo, kept, talks.get(id) ?? NO_TALK, now));
}

/** Everybody who could be on today's list. Without `whole`, only what decides whether they can be. */
export async function readCandidates(now: Date, whole = true): Promise<MemberFacts[]> {
  const [gym, kilo] = await Promise.all([readGym(now), readKilo(ptDay(now))]);
  return allFacts(candidateIds(gym), gym, Promise.resolve(kilo), now, whole);
}

/** What happened to each of the four since they were picked */
export async function sincePicked(picks: MemberPick[], gym: Gym, kilo: InKilo, now: Date): Promise<Map<string, Since>> {
  const talks = picks.length ? await kilo.talks(picks.map((p) => p.memberId), Math.min(...picks.map((p) => p.pickedAt.getTime()))) : new Map<string, Talk>();
  return new Map(
    await mapLimit(picks, AT_ONCE, async (p): Promise<[string, Since]> => {
      const bookings = (await bookingsOf(p.memberId)) ?? [];
      const ahead = isAhead(now);
      return [
        p.memberId,
        {
          talk: talks.get(p.memberId) ?? NO_TALK,
          came: bookings.some((b) => b.day === gym.today && !ahead(b)),
          next: bookings.find(ahead) ?? null,
        },
      ];
    }),
  );
}

// ---------------------------------------------------------------------------
// One member's whole story

/** Whoever fits what was asked, by member number or name: current members first, else everybody GymMaster knows */
export function findMembers(said: string, gym: Pick<Gym, "current" | "people">): Named[] {
  const asked = said.trim().replace(/^#/, "");
  const everybody = [...gym.current.values(), ...gym.people.filter((p) => !gym.current.has(p.id)).map((p) => ({ memberId: p.id, name: p.name }))];
  if (/^\d+$/.test(asked)) return everybody.filter((m) => m.memberId === asked);
  const words = plainName(asked).split(" ").filter(Boolean);
  if (!words.length) return [];
  const fits = (m: Named, whole: boolean) => {
    const name = plainName(m.name).split(" ");
    return whole ? name.join(" ") === words.join(" ") : words.every((w) => name.some((n) => n.startsWith(w)));
  };
  for (const [among, whole] of [[gym.current, true], [null, true], [gym.current, false], [null, false]] as const) {
    const found = everybody.filter((m) => (!among || among.has(m.memberId)) && fits(m, whole));
    if (found.length) return found;
  }
  return [];
}

async function oldBalanceOf(memberId: string, today: string): Promise<number | null> {
  const old = (await getMatches()).newToOld.get(memberId);
  if (!old || process.env.GYMMASTER_OLD_ACCOUNT_CLOSED === "true") return null;
  const rows = await fetchOldAccountReport(13, `${today.slice(0, 8)}01`, today);
  return amount(rows.find((r) => text(r["Member ID"]) === old)?.["Owe End"]) || null;
}

async function paymentsOf(memberId: string, today: string): Promise<Payment[]> {
  const rows = (await fetchGymMasterReport(103, DATA_BEGINS, today)) as Record<string, unknown>[];
  return rows
    .filter((r) => text(r["Member ID"]) === memberId)
    .map((r) => ({
      day: gymDay(r._paidOn) ?? gymDay(r["Payment Date"]) ?? "",
      amount: amount(r["Payment Amount"]),
      what: text(r["Payment Details"]).replace(/^Membership Category: /, "") || "payment",
      how: [text(r["Payment Method"]), text(r["Payment Note"]).slice(0, 90)].filter(Boolean).join(", ") || null,
      account: r._account === "new" ? ("new" as const) : ("old" as const),
    }))
    .filter((p) => p.day && p.amount);
}

const MEETINGS = 4;
const AROUND = 300; // letters before and after their name
function around(said: string, name: string): string {
  const at = Math.max(0, said.toLowerCase().indexOf(name.toLowerCase()));
  return `${at > AROUND ? "…" : ""}${said.slice(Math.max(0, at - AROUND), at + AROUND)}${said.length > at + AROUND ? "…" : ""}`;
}
async function meetingsAbout(member: Named, gym: Gym): Promise<Story["meetings"]> {
  const [first = "", ...others] = plainName(member.name).split(" ");
  const last = others.at(-1);
  const isOnlyOne = [...gym.current.values()].filter((m) => plainName(m.name).split(" ")[0] === first).length < 2;
  const { hits } = await searchMeetings(member.name);
  const says = (text: string, word?: string) => !!word && ` ${plainName(text)} `.includes(` ${word} `);
  return hits
    .filter((h) => says(`${h.heading} ${h.text}`, first) && (isOnlyOne || says(`${h.heading} ${h.text}`, last)))
    .slice(0, MEETINGS)
    .map((h) => ({ day: h.day, title: h.title, text: around(h.text.replace(/\s+/g, " "), member.name.split(" ")[0]!), url: h.url }));
}

/** What the Payments tab tells of them, from its last saved copy. Null when that goes by another unpaid amount: they have paid since. */
async function toldOnTab(memberId: string, unpaid: number): Promise<StoryLine[] | null> {
  const saved = await readSaved("payments");
  if (!saved || (await isOutdated(saved))) return null;
  const row = (saved.data.members as PaymentRow[]).find((m) => m.memberId === memberId);
  return row?.owed === unpaid ? row.story : null;
}

const VISITS_FROM_DAYS = 60;
/** `off`: who a founder took off the list */
export async function readStory(memberId: string, gym: Gym, off: TakenOff[], now: Date): Promise<Story> {
  const household = [
    ...gym.links.filter((l) => l.paidByMemberId === memberId).map((l) => ({ id: l.memberId, how: "they pay for" as const })),
    ...gym.links.filter((l) => l.memberId === memberId).map((l) => ({ id: l.paidByMemberId, how: "is paid for by" as const })),
  ];
  const [facts, payments, oldBalance, classes, meetings, onTab] = await Promise.all([
    allFacts([memberId, ...household.map((h) => h.id)], gym, readKilo(gym.today), now),
    paymentsOf(memberId, gym.today),
    oldBalanceOf(memberId, gym.today).catch(() => null),
    fetchGymMasterReport(9, addDays(gym.today, -VISITS_FROM_DAYS), gym.today) as Promise<Record<string, unknown>[]>,
    meetingsAbout({ memberId, name: gym.current.get(memberId)?.name ?? gym.people.find((p) => p.id === memberId)?.name ?? "" }, gym).catch(() => []),
    toldOnTab(memberId, owesNow(gym, memberId)?.total ?? 0).catch(() => null),
  ]);
  const of = (id: string) => facts.find((f) => f.memberId === id)!;
  return {
    member: of(memberId),
    bill: gym.bills.get(memberId) ?? null,
    payments,
    oldBalance,
    visits: classes
      .filter((r) => text(r["Member ID"]) === memberId)
      .map((r) => ({ day: gymDay(r["Booking Date"]) ?? "", time: text(r["Booking Start Time"]).replace(/^(\d+):(\d\d):\d\d /, (_, h: string, m: string) => `${h}${m === "00" ? "" : `:${m}`} `).toUpperCase(), what: classOf(r["Class Name"], r.Service), result: text(r["Booking Result"]) }))
      .filter((v) => v.day)
      .sort((a, b) => a.day.localeCompare(b.day)),
    household: household.map(({ id, how }) => ({ facts: of(id), how })),
    off: off.find((m) => m.memberId === memberId) ?? null,
    onTab,
    meetings,
  };
}
