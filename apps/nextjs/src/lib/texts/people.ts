/**
 * Everybody a text could go to, with what is known about them: the contacts in Kilo as they are this second
 * (phone, texts on or off, tags, owner, column), the lead record (up to an hour old: whoever's conversation moved
 * since is read again), and for current members the same lists the dashboard and the look-ups show. A list that
 * can't be read, or only half, is an error: it would leave people out, or put them in, without anyone noticing.
 *
 * Only what a request needs is read, so a text to one person doesn't wait for GymMaster.
 */

import type { KiloContact } from "../kilo";
import type { Board, boardNow, conversationsSince, eventsBetween, messagesOf, staff } from "../kilo-leads";
import type { LogFacts } from "../lead-record/facts";
import type { savedLeads } from "../lead-record/store";
import type { recordedDays } from "../daily-record/store";
import type { fetchGymMasterReport } from "../gymmaster-report";
import type { PageName, Read } from "../mcp/look-ups/read";
import type { Known, Need, Person } from "./audience";
import type { ourTextsEach, teamAddresses } from "./store";
import { GYMMASTER_REPORTS } from "../gymmaster-report";
import { phoneKey } from "../kilo";
import { CONCURRENCY, mapLimit } from "../kilo-leads";
import { addDays, dayRange, ptDay } from "../kilo-leads-core";
import { GONE, nameOf as nameTyped, readLog, SECOND_CONTACT } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { lastChecked } from "../lead-record/store";
import { WHOLE_LOG } from "../lead-record/sync";
import { joinedDays } from "../retention-history";
import { planIn } from "./audience";
import { firstNameOf, isHandle, isSameName, properName } from "./words";

export interface Sources {
  listKiloContacts: () => Promise<KiloContact[]>;
  savedLeads: typeof savedLeads;
  teamAddresses: typeof teamAddresses;
  /** Asked before any conversation is read, so a text of ours counts as the founder's in all of them */
  ourTextsEach: typeof ourTextsEach;
  staff: typeof staff;
  boardNow: typeof boardNow;
  conversationsSince: typeof conversationsSince;
  messagesOf: typeof messagesOf;
  eventsBetween: typeof eventsBetween;
  recordedDays: typeof recordedDays;
  report: typeof fetchGymMasterReport;
  read: Read;
}

export interface Crowd {
  people: Person[];
  known: Known;
  board: Board;
  /** The founder a contact is, by their Kilo id */
  teamBy: Map<string, string>;
}

const AHEAD_DAYS = 90;
/** The hourly job reads for a while before it notes the time */
const OVERLAP_MS = 5 * 60_000;
/** A member's last day on record may be yesterday's: the job rests at night */
const RECORD_DAYS = 3;
/** How far back GymMaster's own list of members is read: who has a plan now had one in that time */
const MEMBERS_DAYS = 365;
const NOT_YET_LISTED = "has paid, and isn't on the member list yet";
const SHARES = "has the phone number or email address of a member with another name";

/** A number in the US or Canada. Kilo writes them all as +1 and ten digits; the rest can't be texted from ours. */
const textable = (phone?: string | null) => (phone && /^\+1[2-9]\d{9}$/.test(phone) ? phone : null);

/** What switched someone's texts off, in words */
export function textsOffIn(c: Pick<KiloContact, "dnd" | "dndSettings">): string | null {
  if (c.dnd === true) return "all messages to them are switched off in Kilo";
  const { status, message } = c.dndSettings?.SMS ?? {};
  if (!/^(active|permanent)$/i.test(status ?? "")) return null;
  return /stop|21610/i.test(message ?? "") ? "they texted STOP" : "texts to them are switched off in Kilo";
}

/** Their name as typed in Kilo; "" when there is none, or a phone number or an address in its place */
const typedIn = (c: KiloContact) => nameTyped({ firstName: c.firstNameRaw ?? c.firstName, lastName: c.lastNameRaw ?? c.lastName });
const nameIn = (c: KiloContact) => {
  const ending = phoneKey(c.phone)?.slice(-4);
  return properName(typedIn(c)) || (ending ? `no name, number ending ${ending}` : "no name and no number");
};

interface PageSays {
  status?: string;
  live?: boolean;
  _meta?: { live?: boolean; bookingsQueried?: number };
}
/** The pages answer even when GymMaster didn't, and say so in a field of their own: everybody is at risk then, for one */
function isWhole(name: PageName, page: unknown): boolean {
  const { status, live, _meta } = page as PageSays;
  if (name === "at-risk") return status === "live" && !!_meta?.bookingsQueried;
  return status !== "no_data" && live !== false && _meta?.live !== false;
}

const wordsIn = (v: unknown) => (typeof v === "string" && v ? v : null);
/** What a page says about each member, by member number; null when it wasn't asked for */
function byNumber<T>(page: unknown, list: string, value: (row: Record<string, unknown>) => T): Map<string, T> | null {
  if (!page) return null;
  const rows = (page as Record<string, Record<string, unknown>[] | undefined>)[list];
  if (!rows) throw new Error(`a page of the gym app has no ${list} any more`);
  return new Map(rows.map((r) => [String(r.memberId), value(r)]));
}

/**
 * Several contacts of one person as one: the contact a text can go to, with what is known from all of them.
 * Texts switched off on one count for all. Whether they wait for an answer is as the latest conversation says.
 * Their card can be on another contact than the one the text goes to. `isTheirs`: whether a contact's name is
 * this person's at all, and not of somebody else in the family.
 */
function asOne([any, ...others]: [Person, ...Person[]], isTheirs: (p: Person) => boolean): Person {
  const his = [any, ...others];
  const day = (p: Person) => p.lastWord?.day ?? "";
  const can = (p: Person) => Number(!!p.phone) * 4 + Number(!p.textsOff) * 2 + Number(p.kind !== "other");
  const latest = [...his].sort((a, b) => day(b).localeCompare(day(a)));
  const [main = any] = [...latest].sort((a, b) => can(b) - can(a));
  const { kind, aside } = [main, ...his].find((p) => p.kind !== "other") ?? main;
  const { waitingSince, lastWord } = latest[0] ?? main;
  const all = [main, ...his.filter((p) => p !== main)];
  /** As the one that gets the text has it, else as another does */
  const known = <T>(value: (p: Person) => T | null) => all.map(value).find((v) => v !== null) ?? null;
  const named = main.firstName ? main : all.find((p) => p.firstName && isTheirs(p));
  const withCard = all.find((p) => p.column);
  return {
    ...main, kind, aside, waitingSince, lastWord,
    contacts: his.flatMap((p) => p.contacts),
    name: named?.name ?? main.name,
    firstName: named?.firstName ?? null,
    textsOff: known((p) => p.textsOff),
    saidNo: his.some((p) => p.saidNo),
    talkUnread: his.some((p) => p.talkUnread),
    tags: [...new Set(his.flatMap((p) => p.tags))],
    owner: known((p) => p.owner),
    source: known((p) => p.source),
    wants: known((p) => p.wants),
    cameInOn: his.flatMap((p) => p.cameInOn ?? []).sort()[0] ?? null,
    column: withCard?.column ?? null,
    cardOn: withCard?.cardOn ?? null,
    card: withCard?.card ?? known((p) => p.card),
    upcoming: [...new Set(his.flatMap((p) => p.upcoming))].sort(),
    visits: his.flatMap((p) => p.visits),
  };
}

export async function loadPeople(from: Sources, needs: Set<Need>, now = new Date()): Promise<Crowd> {
  const today = ptDay(now);
  const when = <T>(need: Need, load: () => Promise<T>): Promise<T | null> => (needs.has(need) ? load() : Promise.resolve(null));
  const page = (need: Need, name: PageName) =>
    when<unknown>(need, async () => {
      const read: unknown = await from.read(name);
      if (!isWhole(name, read)) throw new Error(`the ${name} page was only half read`);
      return read;
    });
  const [contacts, leads, team, { persons, byUserId }, board, members, atRisk, payments, report, days, events] = await Promise.all([
    from.listKiloContacts(),
    from.savedLeads(),
    from.teamAddresses(),
    from.staff(),
    from.boardNow("open"),
    page("members", "members"),
    page("at_risk", "at-risk"),
    page("payments", "payments"),
    when("joined", () => from.report(GYMMASTER_REPORTS.MEMBERS, addDays(today, -MEMBERS_DAYS), today)),
    when("classes", () => from.recordedDays(addDays(today, -RECORD_DAYS), today)),
    when("appointments", () => from.eventsBetween(dayRange(today).start, dayRange(addDays(today, AHEAD_DAYS)).end)),
    from.ourTextsEach(),
  ]);
  const checked = lastChecked(leads);
  const moved = checked ? await from.conversationsSince(checked.getTime() - OVERLAP_MS) : [];

  const leadOf = new Map(leads.map((l) => [l.kiloId, l]));
  const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
  /** What was said up to now, where something was since the hourly job */
  const talkOf = new Map<string, Pick<LogFacts, "owed" | "saidNo" | "lastWordAt" | "lastWordBy">>();
  const unread = new Set<string>();
  await mapLimit(moved, CONCURRENCY, async (c) => {
    const lead = leadOf.get(c.contactId);
    if (!c.lastMessageDate || c.lastMessageDate <= (lead?.lastWordAt?.getTime() ?? 0)) return;
    try {
      talkOf.set(c.contactId, readLog(await from.messagesOf(c.id, 0, WHOLE_LOG, String(c.lastMessageDate)), nameOf));
    } catch (err) {
      // Kilo wouldn't show it: as on record, and if they had the last word, somebody should look
      console.warn("[texts] a conversation could not be read:", err instanceof Error ? err.message.slice(0, 120) : err);
      unread.add(c.contactId);
      const at = new Date(c.lastMessageDate).toISOString();
      if (c.lastMessageDirection === "inbound") talkOf.set(c.contactId, { owed: { at, last: at, how: "text", asks: "yes" }, saidNo: !!lead && logOf(lead).saidNo, lastWordAt: at, lastWordBy: "them" });
    }
  });
  const columnName = new Map(board.stages.map((s) => [s.id, s.name]));
  const columnOf = new Map(board.cards.map((c) => [c.contactId, columnName.get(c.stageId) ?? null]));
  const upcoming = new Map<string, string[]>();
  for (const e of events ?? []) {
    if (!e.contactId || Date.parse(e.startTime) <= now.getTime() || !/^(new|confirmed)$/i.test(e.appointmentStatus ?? "")) continue;
    upcoming.set(e.contactId, [...(upcoming.get(e.contactId) ?? []), new Date(e.startTime).toISOString()].sort());
  }

  // The founders' own contacts, by their email address or phone number: a name can be anybody's
  const teamBy = new Map<string, string>();
  for (const c of contacts) {
    const phone = phoneKey(c.phone);
    const founder = team.find((t) => (!!c.email && t.email.toLowerCase() === c.email.toLowerCase()) || (!!phone && phoneKey(t.phone) === phone));
    if (founder) teamBy.set(c.id, founder.userId);
  }

  const current = byNumber(members, "members", (m) => ({ name: wordsIn(m.name) ?? "No name", plan: planIn(wordsIn(m.plan)) }));
  const risky = byNumber(atRisk, "atRiskMembers", () => true);
  const paid = byNumber(payments, "members", (m) => {
    const owes = m.flag === "owes";
    // GymMaster lists most refused cards; when Stripe couldn't be read, one it alone knows of may be missing
    return { owes, failed: owes && (m.refused ? true : m.cardCheckFailed ? null : false), paidUp: !m.flag && !(Number(m.owed) > 0) };
  });
  // Not the lead record's day (a member of years who was put into Kilo last month has their first payment since then in
  // it), nor the new-members page's: for somebody who came back that is the first payment after they did
  const firstDay = joinedDays(report ?? []);
  const record = days?.at(-1);
  // Asked for the last days, it also gives the last one before them, however old
  if (days && (!record || record.day < addDays(today, -RECORD_DAYS))) throw new Error("no daily member record from the last days");
  const memberFacts = (id: string | null) => {
    const number = id ?? "";
    const standing = record?.members.get(number);
    return {
      plan: current?.get(number)?.plan ?? null,
      atRisk: risky?.has(number) ?? null,
      joinedOn: firstDay.get(number) ?? null,
      daysSinceClass: standing && record ? standing.daysGone + Math.round((dayRange(today).start - dayRange(record.day).start) / 86_400_000) : null,
      owes: paid?.get(number)?.owes ?? null,
      paymentFailed: paid?.get(number)?.failed ?? null,
      paidUp: paid?.get(number)?.paidUp ?? null,
    };
  };

  const people = contacts.map((c): Person => {
    const lead = leadOf.get(c.id) ?? null;
    const log = lead ? logOf(lead) : null;
    const talk = talkOf.get(c.id);
    const { owed, saidNo } = talk ?? log ?? { owed: null, saidNo: false };
    const { lastWordAt, lastWordBy } = talk ?? lead ?? { lastWordAt: null, lastWordBy: null };
    const column = columnOf.get(c.id) ?? null;
    const founder = team.find((t) => t.userId === teamBy.get(c.id));
    const isMember = current ? !!lead?.memberId && current.has(lead.memberId) : lead?.listed === "now";
    const leftOut = lead?.leftOut === GONE ? null : (lead?.leftOut ?? null);
    const isLead = lead ? !leftOut && !lead.joinedOn : !!column;
    const kind = founder ? "team" : isMember ? "member" : lead?.listed === "left" ? "former_member" : isLead ? "lead" : "other";

    return {
      kiloId: c.id,
      contacts: [c.id],
      name: founder ? founder.name : nameIn(c),
      kind,
      aside: kind === "other" ? (leftOut ?? (lead?.joinedOn ? NOT_YET_LISTED : "new in Kilo, not looked at yet")) : null,
      firstName: founder ? firstNameOf({ first: founder.name, last: null }) : firstNameOf({ first: c.firstNameRaw ?? c.firstName, last: c.lastNameRaw ?? c.lastName }),
      phone: textable(c.phone),
      textsOff: textsOffIn(c),
      saidNo,
      talkUnread: unread.has(c.id),
      tags: c.tags ?? [],
      owner: c.assignedTo ? (byUserId.get(c.assignedTo)?.name ?? null) : null,
      source: lead?.source ?? null,
      wants: lead?.wants ?? null,
      cameInOn: lead ? ptDay(lead.cameInAt) : c.dateAdded ? ptDay(c.dateAdded) : null,
      column,
      cardOn: column ? c.id : null,
      card: column ? "open" : lead?.cardStatus === "open" ? null : (lead?.cardStatus ?? null),
      upcoming: upcoming.get(c.id) ?? [],
      visits: (log?.visits ?? []).map((v) => ({ day: ptDay(v.at), result: v.result })),
      waitingSince: owed?.asks === "yes" ? ptDay(owed.at) : null,
      lastWord: lastWordAt && lastWordBy ? { day: ptDay(lastWordAt), by: lastWordBy } : null,
      ...memberFacts(lead?.memberId ?? null),
      listedAs: null,
    };
  });

  // Several contacts with one member number: one person who would get the text twice, or two of a family with one
  // phone or email address, where the member is the one with that name
  const typed = new Map(contacts.map((c) => [c.id, typedIn(c)]));
  const nameOn = (p: Person) => typed.get(p.kiloId ?? "") ?? "";
  const contactsOf = new Map<string, Person[]>();
  const found = new Set<string>();
  for (const p of people) {
    const id = leadOf.get(p.kiloId ?? "")?.memberId;
    if (id && p.kind === "team") found.add(id);
    else if (id) contactsOf.set(id, [...(contactsOf.get(id) ?? []), p]);
  }
  const instead = new Map<Person, Person>();
  for (const [id, his] of contactsOf) {
    const listedAs = current?.get(id)?.name;
    const isOne = his.every((p) => his.every((other) => isSameName(nameOn(p), nameOn(other))));
    if (!isOne && !listedAs) continue; // nobody can tell whose number it is, and both stay who they are
    const [any, ...others] = isOne || !listedAs ? his : his.filter((p) => !isHandle(nameOn(p)) && isSameName(nameOn(p), listedAs));
    for (const p of his) instead.set(p, { ...p, kind: "other", aside: SHARES, ...memberFacts(null) });
    if (!any) continue;
    found.add(id);
    const one = asOne([any, ...others], (p) => !listedAs || isSameName(nameOn(p), listedAs));
    // Said when Kilo has another name for them, or none
    const isOther = !!listedAs && (isHandle(one.name) || !isSameName(one.name, listedAs));
    for (const p of [any, ...others]) {
      const isMain = p.kiloId === one.kiloId;
      instead.set(p, isMain ? { ...one, listedAs: isOther ? listedAs : null } : { ...p, kind: "other", aside: SECOND_CONTACT, contacts: one.contacts, textsOff: one.textsOff, saidNo: one.saidNo });
    }
  }
  // And the members Kilo doesn't have
  const missing = [...(current ?? [])]
    .filter(([id]) => !found.has(id))
    .map(([id, m]): Person => ({ ...NOT_IN_KILO, name: m.name, firstName: firstNameOf({ first: m.name, last: null }), aside: contactsOf.has(id) ? "in Kilo only under other names" : null, ...memberFacts(id) }));

  // A text goes to a phone: switched off on one contact, they are off for every contact with that number
  const everybody = [...people.map((p) => instead.get(p) ?? p), ...missing];
  const offFor = new Map(everybody.flatMap((p): [string, string][] => (p.phone && p.textsOff ? [[p.phone, p.textsOff]] : [])));

  return {
    people: everybody.map((p) => (p.phone && !p.textsOff && offFor.has(p.phone) ? { ...p, textsOff: offFor.get(p.phone) ?? null } : p)),
    known: {
      columns: board.stages.map((s) => s.name),
      tags: [...new Set(contacts.flatMap((c) => c.tags ?? []))].sort(),
      owners: persons.map((p) => p.name),
      sources: [...new Set(leads.map((l) => l.source))].sort(),
    },
    board,
    teamBy,
  };
}

const NOT_IN_KILO: Omit<Person, "name" | "firstName" | "plan" | "atRisk" | "joinedOn" | "daysSinceClass" | "owes" | "paymentFailed" | "paidUp"> = {
  kiloId: null, contacts: [], kind: "member", aside: null, phone: null, textsOff: null, saidNo: false, talkUnread: false, tags: [], owner: null, source: null, wants: null, cameInOn: null, column: null, cardOn: null, card: null, upcoming: [], visits: [], waitingSince: null, lastWord: null, listedAs: null,
};
