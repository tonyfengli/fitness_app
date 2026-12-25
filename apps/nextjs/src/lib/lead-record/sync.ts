/**
 * Works out every lead from Kilo, GymMaster and the finalized member lists, and saves the result
 * (table `lead`). The history job (/api/cron/history) runs it every hour. The rules are in facts.ts.
 *
 * A lead whose conversation and card haven't changed isn't read again: what their log showed is kept
 * on their row. Everything else is worked out again for everyone, every time, so a visit or a payment
 * that shows up in GymMaster later lands on the right lead by itself. Read-only on both systems.
 *
 * An answer that can't be right (nothing from GymMaster, an empty list from Kilo, a tenth of the contacts
 * gone at once) stops the run: nothing is saved and the record stays as it was. One conversation that
 * can't be read stops nobody.
 */

import type { KiloContact } from "../kilo";
import type { KiloMessage } from "../kilo-leads-core";
import type { Appointment, Card, GymIndex, Listed, LogFacts } from "./facts";
import type { LeadRow, NewLead } from "./store";
import { readMemberships } from "../gymmaster-member";
import { fetchGymMasterReport, GYMMASTER_REPORTS } from "../gymmaster-report";
import { getAnaheimPeople } from "../gymmaster-sources";
import { listKiloContacts, listKiloCustomFields } from "../kilo";
import { CONCURRENCY, conversationsSince, eventsBetween, leadOpportunities, mapLimit, messagesOf, pipelines, staff } from "../kilo-leads";
import { addDays, dayRange, ptDay } from "../kilo-leads-core";
import { ID_FIELD } from "../kilo-members";
import { getLiveRoster } from "../live-roster";
import { EMPTY_LOG, findInGym, formAnswers, GONE, GRACE_DAYS, gymIndex, leadFacts, loadedAtOnce, oncePerPerson, readLog, RULES, UNREAD } from "./facts";
import { monthsListed } from "./lists";
import { finalizedLists, lastChecked, leaveOut, savedLeads, saveLeads } from "./store";

const DAYS_AHEAD = 60; // how far ahead visits are booked
export const WHOLE_LOG = 3000; // messages in one conversation
/** When Kilo still lists far fewer contacts after this long, somebody cleaned them up: then it is believed */
const DOUBT_MS = 24 * 3600 * 1000;

export interface KiloRecords {
  contacts: KiloContact[];
  /** By contact */
  cards: Map<string, Card & { owner: string | null; moved: string }>;
  conversations: Map<string, { id: string; moved: string }>;
  appointments: Map<string, Appointment[]>;
  question: (fieldId: string) => string | undefined;
  memberNumber: (c: KiloContact) => string | null;
  nameOf: (userId?: string | null) => string | null;
}

export async function readKilo(now: Date): Promise<KiloRecords> {
  const [contacts, fields, { byUserId }, { stageName }, opportunities, conversations] = await Promise.all([
    listKiloContacts(),
    listKiloCustomFields(),
    staff(),
    pipelines(),
    leadOpportunities(),
    conversationsSince(0),
  ]);
  for (const [what, n] of [["contacts", contacts.length], ["sales cards", opportunities.size], ["conversations", conversations.length]] as const)
    if (!n) throw new Error(`Kilo listed no ${what} at all`); // each has hundreds of them: an empty list is a failed read
  const from = firstDay(contacts, now);
  const events = await eventsBetween(dayRange(addDays(from, -GRACE_DAYS)).start, dayRange(addDays(ptDay(now), DAYS_AHEAD)).end);
  const appointments = new Map<string, Appointment[]>();
  for (const e of events) {
    if (!e.contactId) continue;
    const own = appointments.get(e.contactId) ?? [];
    own.push({ startTime: e.startTime, dateAdded: e.dateAdded, status: e.appointmentStatus ?? "", calendar: e.calendar });
    appointments.set(e.contactId, own);
  }
  const questions = new Map(fields.map((f) => [f.id, f.name]));
  const numberField = fields.find((f) => f.name === ID_FIELD)?.id;
  const nameOf = (userId?: string | null) => (userId ? (byUserId.get(userId)?.name ?? null) : null);
  return {
    contacts,
    cards: new Map(
      [...opportunities].map(([contactId, o]) => [
        contactId,
        { stage: stageName.get(o.pipelineStageId) ?? "unknown stage", status: o.status ?? null, owner: nameOf(o.assignedTo), moved: [o.id, o.pipelineStageId, o.status, o.lastStageChangeAt, o.lastStatusChangeAt].join("/") },
      ]),
    ),
    conversations: new Map(conversations.map((c) => [c.contactId, { id: c.id, moved: `${c.lastMessageDate ?? ""}/${c.dateUpdated ?? ""}` }])),
    appointments,
    question: (id) => questions.get(id),
    memberNumber: (c) => {
      const v = numberField ? c.customFields?.find((f) => f.id === numberField)?.value : undefined;
      return typeof v === "string" || typeof v === "number" ? String(v).trim() || null : null;
    },
    nameOf,
  };
}

/** The Pacific day Kilo got its first contact */
function firstDay(contacts: KiloContact[], now: Date): string {
  const first = Math.min(...contacts.map((c) => Date.parse(c.dateAdded ?? "")).filter(Number.isFinite), now.getTime());
  return ptDay(first);
}

export async function readGym({ contacts, memberNumber }: Pick<KiloRecords, "contacts" | "memberNumber">, now: Date): Promise<{ gym: GymIndex; listed: (memberId: string) => Listed }> {
  const from = addDays(firstDay(contacts, now), -GRACE_DAYS);
  const today = ptDay(now);
  const [people, bookings, payments, roster, lists] = await Promise.all([
    getAnaheimPeople(),
    fetchGymMasterReport(GYMMASTER_REPORTS.BOOKINGS, from, addDays(today, DAYS_AHEAD)),
    fetchGymMasterReport(GYMMASTER_REPORTS.PAYMENTS, `${from.slice(0, 7)}-01`, today), // facts.ts asks who paid that month, before their two weeks
    getLiveRoster(now),
    finalizedLists(),
  ]);
  // An empty answer is a failed read, not an empty gym: nobody's visits or payments may vanish over it.
  // The old account's rows come from its archive, so they are there even then: only the new one's count.
  const nothingNew = (rows: Record<string, unknown>[]) => !rows.some((r) => r._account === "new");
  if (!people.length || nothingNew(bookings) || nothingNew(payments)) throw new Error("GymMaster answered with nothing");
  if (!roster?.live) throw new Error("the member list couldn't be brought up to today");

  const gym = gymIndex(people, bookings, payments, today);
  const onList = new Set(roster.members.map((m) => m.memberId));
  const months = monthsListed(lists);
  const finalized = lists.at(-1)?.month ?? null;
  // Paid, and on no list since: a pass that ended, or a plan that starts later. Their plans tell which.
  const unlisted = new Set(
    contacts.flatMap((c) => {
      const record = findInGym(c, memberNumber(c), gym)?.record;
      const paid = record?.payments.at(-1)?.day.slice(0, 7);
      return record && paid && !onList.has(record.memberId) && (months.get(record.memberId)?.at(-1) ?? "") < paid ? [record.memberId] : [];
    }),
  );
  const ended = new Set<string>();
  await mapLimit([...unlisted], CONCURRENCY, async (id) => {
    const plans = await readMemberships(id);
    if (plans?.length && plans.every((p) => p.history || p.cancelled)) ended.add(id); // no answer, or no plans at all, is no sign that they left
  });
  return { gym, listed: (id) => ({ now: onList.has(id), months: months.get(id) ?? [], finalized, ended: ended.has(id) }) };
}

/** `seen` of someone new whose conversation couldn't be read: never how a conversation stands, so it is read again */
const NEVER_READ = `${RULES}|unread`;

/** What was kept of a lead from the last time */
export interface Before {
  seen: string;
  log: LogFacts;
  bookedOn: string | null;
}

/**
 * Every contact worked out. `before`: what was kept from the last time; `deleted`: what Kilo doesn't have any
 * more of a list put in at once, so the rest of it still reads as one; `read` gets a conversation's whole log.
 */
export async function workOut(given: {
  kilo: KiloRecords;
  gym: GymIndex;
  listed: (memberId: string) => Listed;
  before: Map<string, Before>;
  deleted?: { id: string; dateAdded: string }[];
  read: (conversationId: string) => Promise<KiloMessage[]>;
  now: Date;
}): Promise<{ rows: NewLead[]; read: number; unreadable: number }> {
  const { kilo, gym, listed, before, now } = given;
  const loaded = loadedAtOnce([...kilo.contacts, ...(given.deleted ?? [])]);
  let read = 0;
  let unreadable = 0;

  const rows = await mapLimit(kilo.contacts, CONCURRENCY, async (contact): Promise<NewLead> => {
    const card = kilo.cards.get(contact.id) ?? null;
    const conversation = kilo.conversations.get(contact.id);
    let seen = [RULES, conversation?.id, conversation?.moved, card?.moved].join("|");
    const kept = before.get(contact.id);
    let log = kept?.log;
    if (!log || kept?.seen !== seen) {
      try {
        // No conversation, or not listed any more: then what it showed stands, and there is nothing to read
        log = conversation ? { ...readLog(await given.read(conversation.id), kilo.nameOf), conversationId: conversation.id } : { ...(log ?? EMPTY_LOG), conversationId: null };
        if (conversation) read++;
      } catch (err) {
        // Their log as it was, or none yet for someone new, and read again next time
        console.warn("[lead-record] a conversation could not be read:", err instanceof Error ? err.message.slice(0, 120) : err);
        unreadable++;
        seen = kept?.seen ?? NEVER_READ;
      }
    }
    const unread = seen === NEVER_READ;
    const found = findInGym(contact, kilo.memberNumber(contact), gym);
    const facts = leadFacts({
      contact,
      answers: formAnswers(contact, kilo.question),
      loaded: loaded.has(contact.id),
      owner: card?.owner ?? kilo.nameOf(contact.assignedTo),
      card,
      appointments: kilo.appointments.get(contact.id) ?? [],
      log: log ?? EMPTY_LOG,
      gym: found,
      list: found ? listed(found.record.memberId) : { now: false, months: [], finalized: null },
      now,
    });
    // GymMaster doesn't say when a class was booked: the first day it was seen here stands
    const seenBooked = kept?.seen.startsWith(`${RULES}|`) && kept.bookedOn;
    const bookedOn = seenBooked && facts.bookedOn && seenBooked < facts.bookedOn ? seenBooked : facts.bookedOn;
    return { ...facts, bookedOn, leftOut: facts.leftOut ?? (unread ? UNREAD : null), log: { ...facts.log }, seen, checkedAt: now };
  });
  return { rows: oncePerPerson(rows), read, unreadable };
}

/** The saved leads Kilo doesn't list, and which of them it listed the last time. A list that came back short would mark everyone missing from it as gone. */
function missing(saved: LeadRow[], contacts: KiloContact[], now: Date): { deleted: LeadRow[]; gone: LeadRow[] } {
  const here = new Set(contacts.map((c) => c.id));
  const deleted = saved.filter((l) => !here.has(l.kiloId));
  const gone = deleted.filter((l) => l.leftOut !== GONE);
  const doubted = now.getTime() - (lastChecked(saved)?.getTime() ?? 0) < DOUBT_MS;
  if (doubted && gone.length > Math.max(10, saved.length / 10)) throw new Error(`Kilo listed ${here.size} contacts, without ${gone.length} of those on record: not trusted until it has said so for a day`);
  return { deleted, gone };
}

export async function syncLeads(now = new Date()) {
  const saved = await savedLeads();
  const kilo = await readKilo(now);
  const { deleted, gone } = missing(saved, kilo.contacts, now);
  const { gym, listed } = await readGym(kilo, now);
  const before = new Map(saved.map((l) => [l.kiloId, { seen: l.seen, log: l.log as unknown as LogFacts, bookedOn: l.bookedOn }]));
  const { rows, read, unreadable } = await workOut({ kilo, gym, listed, before, deleted: deleted.filter((l) => l.loaded).map((l) => ({ id: l.kiloId, dateAdded: l.cameInAt.toISOString() })), read: (id) => messagesOf(id, 0, WHOLE_LOG), now });
  await saveLeads(rows);
  await leaveOut(gone.map((l) => l.kiloId), GONE, now);
  return { leads: rows.length, read, unreadable, gone: gone.length };
}
