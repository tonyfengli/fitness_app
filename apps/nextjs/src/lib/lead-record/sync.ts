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
import type { Appointment, Card, GymIndex, Listed, LogFacts, SavedLog } from "./facts";
import type { LeadRow, NewLead } from "./store";
import { readMemberships } from "../gymmaster-member";
import { fetchGymMasterReport, GYMMASTER_REPORTS } from "../gymmaster-report";
import { getAnaheimPeople } from "../gymmaster-sources";
import { listKiloContacts, listKiloCustomFields } from "../kilo";
import { closingReasons, CONCURRENCY, conversationsSince, eventsBetween, leadOpportunities, mapLimit, messagesOf, notesOn, pipelines, staff, starredContacts, tasksOn } from "../kilo-leads";
import { addDays, dayRange, ptDay } from "../kilo-leads-core";
import { ID_FIELD } from "../kilo-members";
import { getLiveRoster } from "../live-roster";
import { ourTextsEach } from "../texts/store";
import { EMPTY_LOG, findInGym, formAnswers, GONE, GRACE_DAYS, gymIndex, leadFacts, loadedAtOnce, NOT_A_REAL_LEAD, oncePerPerson, readLog, RULES, UNREAD } from "./facts";
import { logOf } from "./funnel";
import { monthsListed } from "./lists";
import { closingOf, marksOf, markOf } from "./notes";
import { finalizedLists, lastChecked, leaveOut, savedLeads, saveLeads } from "./store";

const DAYS_AHEAD = 60; // how far ahead visits are booked
export const WHOLE_LOG = 3000; // messages in one conversation
const WORK_MS = 120_000; // for looking up tasks and notes: Kilo only tells one contact at a time. Who isn't reached in time keeps the ones known.
/** When Kilo still lists far fewer contacts after this long, somebody cleaned them up: then it is believed */
const DOUBT_MS = 24 * 3600 * 1000;

export interface KiloRecords {
  contacts: KiloContact[];
  /** By contact */
  cards: Map<string, Card & { owner: string | null; moved: string }>;
  conversations: Map<string, { id: string; moved: string }>;
  appointments: Map<string, Appointment[]>;
  starred: Set<string>;
  question: (fieldId: string) => string | undefined;
  memberNumber: (c: KiloContact) => string | null;
  nameOf: (userId?: string | null) => string | null;
}

export async function readKilo(now: Date): Promise<KiloRecords> {
  const [contacts, fields, { byUserId }, { stageName }, opportunities, conversations, starred, reasons] = await Promise.all([
    listKiloContacts(),
    listKiloCustomFields(),
    staff(),
    pipelines(),
    leadOpportunities(),
    conversationsSince(0),
    starredContacts(),
    closingReasons().catch(() => null),
  ]);
  // Without their names nobody could be told apart from someone closed as not a real lead. When no card has one, they aren't needed.
  if (!reasons && [...opportunities.values()].some((o) => o.lostReasonId)) throw new Error("Kilo didn't list the closing reasons");
  for (const [what, n] of [["contacts", contacts.length], ["sales cards", opportunities.size], ["conversations", conversations.length]] as const)
    if (!n) throw new Error(`Kilo listed no ${what} at all`); // each has hundreds of them: an empty list is a failed read
  const from = firstDay(contacts, now);
  const events = await eventsBetween(dayRange(addDays(from, -GRACE_DAYS)).start, dayRange(addDays(ptDay(now), DAYS_AHEAD)).end);
  const appointments = new Map<string, Appointment[]>();
  for (const e of events) {
    if (!e.contactId) continue;
    const own = appointments.get(e.contactId) ?? [];
    own.push({ startTime: e.startTime, dateAdded: e.dateAdded, changedAt: e.dateUpdated, status: e.appointmentStatus ?? "", calendar: e.calendar });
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
        { stage: stageName.get(o.pipelineStageId) ?? "unknown stage", status: o.status ?? null, movedAt: o.lastStageChangeAt, closedAt: o.lastStatusChangeAt, reason: o.lostReasonId ? (reasons?.get(o.lostReasonId) ?? "a reason Kilo doesn't list any more") : null, owner: nameOf(o.assignedTo), moved: [o.id, o.pipelineStageId, o.status, o.lastStageChangeAt, o.lastStatusChangeAt].join("/") },
      ]),
    ),
    conversations: new Map(conversations.map((c) => [c.contactId, { id: c.id, moved: `${c.lastMessageDate ?? ""}/${c.dateUpdated ?? ""}` }])),
    appointments,
    starred,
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
  // Somebody who signed up and hasn't paid yet is a member everywhere else. A lead joins on the day of the first payment.
  const signedUp = new Set(roster.joined.filter((m) => !m.revenue).map((m) => m.memberId));
  const onList = new Set(roster.members.map((m) => m.memberId).filter((id) => !signedUp.has(id)));
  const months = monthsListed(lists);
  const finalized = lists.at(-1)?.month ?? null;
  // Paid, and on no list since: a pass that ended, or a plan that starts later. Their plans tell which.
  const unlisted = new Set(
    contacts.flatMap((c) => {
      const record = findInGym(c, memberNumber(c), gym)?.record;
      const paid = record?.payments.at(-1)?.day.slice(0, 7);
      return record && paid && !onList.has(record.memberId) && !signedUp.has(record.memberId) && (months.get(record.memberId)?.at(-1) ?? "") < paid ? [record.memberId] : [];
    }),
  );
  const ended = new Set<string>();
  await mapLimit([...unlisted], CONCURRENCY, async (id) => {
    const plans = await readMemberships(id);
    if (plans?.length && plans.every((p) => p.history || p.cancelled)) ended.add(id); // no answer, or no plans at all, is no sign that they left
  });
  return { gym, listed: (id) => ({ now: onList.has(id), months: months.get(id) ?? [], finalized, ended: ended.has(id), signedUp: signedUp.has(id) }) };
}

/** `seen` of someone new whose conversation couldn't be read: never how a conversation stands, so it is read again */
const NEVER_READ = "unread";

/** What was kept of a lead from the last time */
export interface Before {
  seen: string;
  log: SavedLog;
  bookedOn: string | null;
}

/**
 * Every contact worked out. `before`: what was kept from the last time; `deleted`: what Kilo doesn't have any
 * more of a list put in at once, so the rest of it still reads as one; `read` gets a conversation's whole log;
 * `texts`: how many of the gym app's own texts each contact got, as whose text it was is known a little later.
 */
export async function workOut(given: {
  kilo: KiloRecords;
  gym: GymIndex;
  listed: (memberId: string) => Listed;
  before: Map<string, Before>;
  deleted?: { id: string; dateAdded: string }[];
  read: (conversationId: string, moved: string) => Promise<KiloMessage[]>;
  texts?: Map<string, number>;
  now: Date;
}): Promise<{ rows: NewLead[]; read: number; unreadable: number }> {
  const { kilo, gym, listed, before, texts, now } = given;
  const loaded = loadedAtOnce([...kilo.contacts, ...(given.deleted ?? [])]);
  let read = 0;
  let unreadable = 0;

  const rows = await mapLimit(kilo.contacts, CONCURRENCY, async (contact): Promise<NewLead> => {
    const card = kilo.cards.get(contact.id) ?? null;
    const conversation = kilo.conversations.get(contact.id);
    const ours = texts?.get(contact.id);
    let seen = [RULES, conversation?.id, conversation?.moved, card?.moved, ...(ours ? [`${ours} of ours`] : [])].join("|");
    const kept = before.get(contact.id);
    let log: LogFacts | undefined = kept?.log;
    if (!log || kept?.seen !== seen) {
      try {
        // No conversation, or not listed any more: then what it showed stands, and there is nothing to read
        log = { ...(conversation ? readLog(await given.read(conversation.id, conversation.moved), kilo.nameOf) : (kept?.log ?? EMPTY_LOG)), conversationId: conversation?.id ?? null };
        if (conversation) read++;
      } catch (err) {
        // Their log as it was, or none yet for someone new, and read again next time
        console.warn("[lead-record] a conversation could not be read:", err instanceof Error ? err.message.slice(0, 120) : err);
        unreadable++;
        seen = kept?.seen ?? NEVER_READ;
      }
    }
    const unread = seen.endsWith(NEVER_READ);
    const found = findInGym(contact, kilo.memberNumber(contact), gym);
    const tab = kept?.log.tab ?? null;
    const facts = leadFacts({
      contact,
      answers: formAnswers(contact, kilo.question),
      loaded: loaded.has(contact.id),
      starred: kilo.starred.has(contact.id),
      owner: card?.owner ?? kilo.nameOf(contact.assignedTo),
      card,
      closed: closingOf(card, marksOf(tab?.notes ?? [], log?.comments ?? [])),
      appointments: kilo.appointments.get(contact.id) ?? [],
      log: log ?? EMPTY_LOG,
      gym: found,
      list: found ? listed(found.record.memberId) : { now: false, months: [], finalized: null },
      now,
    });
    // GymMaster doesn't say when a class was booked, so until its day it reads as booked today: the first day it was seen here stands
    const today = ptDay(now);
    const bookedOn = kept?.bookedOn && facts.bookedOn === today && kept.bookedOn < today ? kept.bookedOn : facts.bookedOn;
    // Deleted since the last look, or longer ago: then nobody knows when, and it counts as gone since its last move
    const wasThere = !!kept?.seen.split("|")[3];
    const cardGoneAt = card || !facts.log.moves.length ? null : (kept?.log.cardGoneAt ?? (wasThere ? now.toISOString() : facts.log.moves.at(-1)!.at));
    return { ...facts, bookedOn, leftOut: facts.leftOut ?? (unread ? UNREAD : null), log: { ...facts.log, tasks: kept?.log.tasks ?? [], lastTaskDue: kept?.log.lastTaskDue ?? null, tab, cardGoneAt }, seen, checkedAt: now };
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

/** Every lead as they stand this minute, worked out and not saved. Their open tasks and the notes on their tab are the ones known from the last run of the job. */
async function leadsNow(now = new Date()) {
  const saved = await savedLeads();
  const [kilo, texts] = await Promise.all([readKilo(now), ourTextsEach()]);
  const { deleted, gone } = missing(saved, kilo.contacts, now);
  const { gym, listed } = await readGym(kilo, now);
  const before = new Map(saved.map((l) => [l.kiloId, { seen: l.seen, log: logOf(l), bookedOn: l.bookedOn }]));
  const worked = await workOut({ kilo, gym, listed, before, deleted: deleted.filter((l) => l.loaded).map((l) => ({ id: l.kiloId, dateAdded: l.cameInAt.toISOString() })), read: (id, moved) => messagesOf(id, 0, WHOLE_LOG, moved), texts, now });
  return { ...worked, saved, gone };
}

type Worked = Pick<NewLead, "talkedAt" | "bookedOn" | "showedOn" | "leftOut" | "loaded" | "joinedOn" | "optedOut" | "lastWordAt" | "cameInAt">;
/** Someone on our side may have something to say about them: they talked to us, booked or came */
const known = (l: Worked) => !!(l.talkedAt ?? l.bookedOn ?? l.showedOn);
/**
 * Whose tasks and notes are looked up, first those somebody works on. Not who joined or opted out, nor the old
 * list. Whoever was closed as not a real lead stays in it: a later note may say something else.
 */
export const withTasks = <T extends Worked>(rows: T[]): T[] => {
  const latest = (l: T) => (l.lastWordAt ?? l.cameInAt).getTime();
  return rows
    .filter((l) => (!l.leftOut || l.leftOut === NOT_A_REAL_LEAD) && !l.loaded && !l.joinedOn && !l.optedOut)
    .sort((a, b) => Number(known(b)) - Number(known(a)) || latest(b) - latest(a));
};

/**
 * The tasks on the leads somebody works on, and the notes on the tab of those who talked to us or booked. A
 * lead Kilo won't answer for in time keeps what was known, with the time it was known at.
 */
export async function readWork(rows: NewLead[], nameOf: KiloRecords["nameOf"], kilo: { tasksOn: typeof tasksOn; notesOn: typeof notesOn } = { tasksOn, notesOn }): Promise<{ looked: NewLead[]; unread: number }> {
  const until = Date.now() + WORK_MS;
  const asked = withTasks(rows);
  const looked: NewLead[] = [];
  let unread = 0;
  await mapLimit(asked, CONCURRENCY, async (l) => {
    try {
      if (Date.now() > until) throw new Error("out of time");
      const dated = (await kilo.tasksOn(l.kiloId)).flatMap((t) => (t.dueDate ? [{ id: t.id, due: new Date(t.dueDate).toISOString(), done: !!t.completed }] : []));
      const readAt = new Date().toISOString();
      const notes = known(l) ? (await kilo.notesOn(l.kiloId)).flatMap((n) => markOf(n, nameOf) ?? []).sort((a, b) => a.at.localeCompare(b.at)) : null;
      const tasks = dated.filter((t) => !t.done).map(({ id, due }) => ({ id, due }));
      // The reason for closing may be in what was just read. One that was known already is settled by the next run.
      const { closed } = logOf(l);
      const why = closed && !closed.reason ? closingOf({ status: l.cardStatus, closedAt: closed.at }, marksOf(notes ?? [], logOf(l).comments)) : closed;
      looked.push({ ...l, log: { ...l.log, tasks, lastTaskDue: dated.map((t) => t.due).sort().at(-1) ?? null, tab: notes && { readAt, notes }, closed: why } });
    } catch {
      unread++;
    }
  });
  if (unread) console.warn(`[lead-record] the tasks and notes of ${unread} of ${asked.length} leads could not be read`);
  return { looked, unread };
}

/** The leads are saved before their tasks and notes are looked up: that is the slow part, and it may not cost the rest */
export async function syncLeads(now = new Date()) {
  const { rows, read, unreadable, gone } = await leadsNow(now);
  await saveLeads(rows);
  await leaveOut(gone.map((l) => l.kiloId), GONE, now);
  const { byUserId } = await staff();
  const { looked, unread } = await readWork(rows, (id) => (id ? (byUserId.get(id)?.name ?? null) : null));
  if (looked.length) await saveLeads(looked);
  return { leads: rows.length, read, unreadable, workUnread: unread, gone: gone.length };
}
