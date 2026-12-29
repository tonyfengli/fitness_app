/**
 * Lead follow-up from Kilo, read-only: who is waiting on us, new leads, appointments and
 * no-shows, each person's hand-sent activity (with the 9 to 12 window), and one lead's story.
 * Every view returns the data and a finished text answer, so G1 Bot relays numbers instead of
 * working them out. Pure rules in ~/lib/kilo-leads-core; plan in docs/LEAD-FOLLOWUP-PLAN.md.
 * Nothing here writes to Kilo.
 */

import { kiloConfig, kiloRequest } from "./kilo";
import type { KiloNote } from "./kilo-notes";
import { addNote, readNotes } from "./kilo-notes";
import { creditTexts, passedOver } from "./texts/store";
import {
  addDays,
  buildStory,
  capped,
  channelName,
  countsText,
  dayLabel,
  dayRange,
  duration,
  findPerson,
  FULL_QUOTE_CHARS,
  isHandSent,
  leadFlags,
  notLeadReason,
  leadTouches,
  markMissedCallTexts,
  mergeStaff,
  MEMBER_TAG,
  ptDay,
  ptStamp,
  ptTime,
  snippet,
  SNIPPET_CHARS,
  tallyActivity,
  windowRange,
  type ActivityRow,
  type KiloMessage,
  type KiloUser,
  type Person,
} from "./kilo-leads-core";

export const VIEWS = ["summary", "waiting", "new", "appointments", "activity", "story", "brief"] as const;
export type View = (typeof VIEWS)[number];

const LEAD_PIPELINE = "S2C";
const WAITING_DAYS = 14; // older unanswered conversations are counted, not listed
const ACTIVITY_MAX_DAYS_BACK = 14; // reading a day's messages means reading every conversation since then
export const CONCURRENCY = 5;
const CACHE_MS = 60_000;
const MAX_PAGES = 200; // of 100 each: only stops a list that never ends

// ---------------------------------------------------------------------------
// Kilo reads (cached for a minute so a run of questions doesn't re-read everything)

const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

interface Conversation {
  id: string;
  contactId: string;
  fullName?: string | null;
  contactName?: string | null;
  lastMessageDate?: number;
  lastMessageDirection?: string;
  lastMessageType?: string;
  lastMessageBody?: string | null;
  dateUpdated?: number;
  assignedTo?: string | null;
  tags?: string[];
  unreadCount?: number;
  opportunities?: { pipelineId: string; pipelineStageId: string; status?: string }[];
}

interface Contact {
  id: string;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  contactName?: string | null;
  dateAdded?: string;
  source?: string | null;
  tags?: string[];
  assignedTo?: string | null;
}

interface Opportunity {
  id: string;
  contactId: string;
  pipelineId: string;
  pipelineStageId: string;
  status?: string;
  createdAt?: string;
  lastStageChangeAt?: string;
  lastStatusChangeAt?: string;
  assignedTo?: string | null;
  source?: string | null;
  /** Picked from Kilo's own list when the card was closed */
  lostReasonId?: string | null;
}

interface CalendarEvent {
  id: string;
  calendarId: string;
  contactId?: string;
  startTime: string;
  dateAdded?: string;
  dateUpdated?: string;
  appointmentStatus?: string;
  assignedUserId?: string | null;
  title?: string;
  deleted?: boolean;
}

/** A lead's name; never a phone number (Kilo shows the number when there is no name) */
const contactName = (
  c: { id?: string; contactId?: string; firstName?: string | null; lastName?: string | null; contactName?: string | null; fullName?: string | null } | undefined,
) => {
  const name = (c && ([c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.fullName || c.contactName)) || "";
  const id = c?.contactId ?? c?.id;
  if (!name.trim() || /^[\s\d()+.-]+$/.test(name) || /\d{3}\D{0,2}\d{3}\D?\d{4}/.test(name)) return id ? `no name (id ${id})` : "no name";
  return name.trim();
};

const isMember = (tags?: string[]) => (tags ?? []).some((t) => t.toLowerCase() === MEMBER_TAG);

export function staff() {
  return cached("staff", async () => {
    const { locationId } = kiloConfig();
    const r = await kiloRequest<{ users: KiloUser[] }>("GET", "users/", { query: { locationId } });
    return mergeStaff(r.users);
  });
}

export function pipelines() {
  return cached("pipelines", async () => {
    const { locationId } = kiloConfig();
    const r = await kiloRequest<{ pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[] }>("GET", "opportunities/pipelines", { query: { locationId } });
    const stageName = new Map<string, string>();
    for (const p of r.pipelines) for (const s of p.stages) stageName.set(s.id, s.name);
    const lead = r.pipelines.find((p) => p.name === LEAD_PIPELINE) ?? null;
    return { stageName, leadPipelineId: lead?.id ?? null, leadStages: lead?.stages ?? [] };
  });
}

type NamedCard = Opportunity & { name?: string | null; contact?: { name?: string | null } };
export interface BoardCard {
  id: string;
  contactId: string;
  contactName: string | null;
  cardName: string | null;
  stageId: string;
  status: string;
  /** When it came into its column */
  since: string | null;
  /** The last time its column or its status changed */
  changedAt: string | null;
}
export interface Board {
  stages: { id: string; name: string }[];
  cards: BoardCard[];
}
/**
 * The cards on the lead board as Kilo has them this second: the open ones, or all of them. Not from the minute's cache:
 * it is asked for right after somebody moved a card. Kilo says how many there are, so half an answer is never taken for
 * the whole board.
 */
export async function boardNow(which: "open" | "all" = "open"): Promise<Board> {
  const { locationId } = kiloConfig();
  const { leadPipelineId, leadStages } = await pipelines();
  if (!leadPipelineId) throw new Error(`Kilo has no pipeline called ${LEAD_PIPELINE}`);
  const sent = new Map<string, NamedCard>();
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await kiloRequest<{ opportunities: NamedCard[]; meta?: { total?: number; nextPage?: number | string | null } }>("GET", "opportunities/search", {
      query: { location_id: locationId, pipeline_id: leadPipelineId, ...(which === "open" ? { status: "open" } : {}), limit: 100, page },
    });
    for (const o of r.opportunities) sent.set(o.id, o);
    total = r.meta?.total ?? 0;
    if (r.opportunities.length < 100 || !r.meta?.nextPage) break;
  }
  if (sent.size < total) throw new Error(`Kilo sent only ${sent.size} of ${total} ${which === "open" ? "open " : ""}cards`);
  const cards = [...sent.values()].filter((o) => which === "all" || o.status === "open");
  return {
    stages: leadStages,
    cards: cards.map((o) => {
      const since = o.lastStageChangeAt ?? o.createdAt ?? null;
      const changedAt = [since, o.lastStatusChangeAt ?? null].reduce((a, b) => (Date.parse(b ?? "") > (Date.parse(a ?? "") || 0) ? b : a));
      return { id: o.id, contactId: o.contactId, contactName: o.contact?.name ?? null, cardName: o.name ?? null, stageId: o.pipelineStageId, status: o.status ?? "open", since, changedAt };
    }),
  };
}

export function leadOpportunities() {
  return cached("opps", async () => {
    const { locationId } = kiloConfig();
    const { leadPipelineId } = await pipelines();
    if (!leadPipelineId) return new Map<string, Opportunity>();
    const all: Opportunity[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await kiloRequest<{ opportunities: Opportunity[]; meta?: { nextPage?: number | null } }>("GET", "opportunities/search", {
        query: { location_id: locationId, pipeline_id: leadPipelineId, limit: 100, page },
      });
      all.push(...r.opportunities);
      if (r.opportunities.length < 100 || !r.meta?.nextPage) break;
    }
    // One card per contact: the open one, else the newest
    const byContact = new Map<string, Opportunity>();
    for (const o of all) {
      const cur = byContact.get(o.contactId);
      const better = !cur || (o.status === "open" && cur.status !== "open") || (o.status === cur.status && (o.createdAt ?? "") > (cur.createdAt ?? ""));
      if (better) byContact.set(o.contactId, o);
    }
    return byContact;
  });
}

/** What the reasons for closing a card are called in Kilo, by their id */
export function closingReasons() {
  return cached("reasons", async () => {
    const { locationId } = kiloConfig();
    const r = await kiloRequest<{ lostReasons?: { id?: string; _id?: string; name?: string | null }[] }>("GET", "opportunities/lost-reason", { query: { locationId } });
    return new Map((r.lostReasons ?? []).flatMap((x): [string, string][] => { const id = x.id ?? x._id; return id && x.name?.trim() ? [[id, x.name.trim()]] : []; }));
  });
}

async function cardClosed(contactId: string): Promise<boolean> {
  const o = (await leadOpportunities()).get(contactId);
  return !!o?.status && o.status !== "open";
}

async function stageOf(contactId: string): Promise<string | null> {
  const [opps, { stageName }] = await Promise.all([leadOpportunities(), pipelines()]);
  const o = opps.get(contactId);
  if (!o) return null;
  const name = stageName.get(o.pipelineStageId) ?? "unknown stage";
  return o.status && o.status !== "open" && o.status !== name.toLowerCase() ? `${name} (${o.status})` : name;
}

/** The conversations with one contact: nearly always one */
export async function conversationsWith(contactId: string): Promise<string[]> {
  const { locationId } = kiloConfig();
  const r = await kiloRequest<{ conversations?: Conversation[] }>("GET", "conversations/search", { query: { locationId, contactId } });
  return (r.conversations ?? []).map((c) => c.id);
}

/** Conversations with a message since `sinceMs`, newest first */
export function conversationsSince(sinceMs: number) {
  return cached(`convs:${sinceMs}`, async () => {
    const { locationId } = kiloConfig();
    const out: Conversation[] = [];
    let after: number | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const r = await kiloRequest<{ conversations: Conversation[] }>("GET", "conversations/search", {
        query: { locationId, limit: 100, sortBy: "last_message_date", sort: "desc", ...(after ? { startAfterDate: after } : {}) },
      });
      const page = r.conversations;
      for (const c of page) if ((c.lastMessageDate ?? 0) >= sinceMs) out.push(c);
      const last = page[page.length - 1];
      if (page.length < 100 || !last || (last.lastMessageDate ?? 0) < sinceMs) break;
      after = last.lastMessageDate;
    }
    return out;
  });
}

/** The contacts whose conversation someone starred in Kilo */
export function starredContacts() {
  return cached("starred", async () => {
    const { locationId } = kiloConfig();
    const r = await kiloRequest<{ conversations: Conversation[] }>("GET", "conversations/search", { query: { locationId, status: "starred", limit: 100 } });
    return new Set(r.conversations.map((c) => c.contactId));
  });
}

interface KiloTask {
  id: string;
  title?: string | null;
  body?: string | null;
  dueDate?: string | null;
  completed?: boolean;
}

/** The tasks on one contact, done or not. Kilo's key can't ask for everybody's at once. */
export function tasksOn(contactId: string) {
  return cached(`tasks:${contactId}`, async () => (await kiloRequest<{ tasks: KiloTask[] }>("GET", `contacts/${contactId}/tasks`)).tasks ?? []);
}

/** The notes on one contact's Notes tab. The ones written as a comment are in the conversation. */
export function notesOn(contactId: string) {
  return cached(`notes:${contactId}`, () => readNotes(contactId));
}

/** Add a note to their Notes tab, unless `isSame` finds it there already: whoever isn't sure it went through can ask again. The next look at the tab is a fresh one. */
export async function noteOn(contactId: string, body: string, userId: string | undefined, isSame: (there: KiloNote) => boolean): Promise<{ added: boolean }> {
  if ((await readNotes(contactId)).some(isSame)) return { added: false };
  try {
    await addNote(contactId, body, userId);
  } finally {
    cache.delete(`notes:${contactId}`);
  }
  return { added: true };
}

/**
 * A conversation's messages, newest first, back to `sinceMs` (or all of them). They are kept for a minute:
 * whoever knows when it last moved says so in `moved`, and never gets the ones from before that.
 */
export function messagesOf(conversationId: string, sinceMs = 0, max = 500, moved = "") {
  return cached(`msgs:${conversationId}:${sinceMs}:${max}:${moved}`, async () => {
    const out: KiloMessage[] = [];
    let lastMessageId: string | undefined;
    while (out.length < max) {
      const r = await kiloRequest<{ messages: { messages: KiloMessage[]; lastMessageId?: string; nextPage?: boolean } }>("GET", `conversations/${conversationId}/messages`, {
        query: { limit: 100, ...(lastMessageId ? { lastMessageId } : {}) },
      });
      const page = r.messages.messages ?? [];
      out.push(...page);
      const oldest = page[page.length - 1];
      if (!r.messages.nextPage || !oldest || Date.parse(oldest.dateAdded) < sinceMs) break;
      lastMessageId = r.messages.lastMessageId ?? oldest.id;
    }
    return markMissedCallTexts(await creditTexts(out)).filter((m) => Date.parse(m.dateAdded) >= sinceMs);
  });
}

function contact(id: string) {
  return cached(`contact:${id}`, async () => (await kiloRequest<{ contact: Contact }>("GET", `contacts/${id}`)).contact);
}

function calendars() {
  return cached("calendars", async () => {
    const { locationId } = kiloConfig();
    const r = await kiloRequest<{ calendars: { id: string; name: string }[] }>("GET", "calendars/", { query: { locationId } });
    return r.calendars;
  });
}

export function eventsBetween(startMs: number, endMs: number) {
  return cached(`events:${startMs}:${endMs}`, async () => {
    const { locationId } = kiloConfig();
    const cals = await calendars();
    const lists = await mapLimit(cals, CONCURRENCY, async (c) => {
      const r = await kiloRequest<{ events: CalendarEvent[] }>("GET", "calendars/events", {
        query: { locationId, calendarId: c.id, startTime: startMs, endTime: endMs },
      });
      return r.events.filter((e) => !e.deleted).map((e) => ({ ...e, calendar: c.name }));
    });
    return lists.flat().sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  });
}

// ---------------------------------------------------------------------------
// Views

const today = () => ptDay(Date.now());
const personName = (byUserId: Map<string, Person>, id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);

export interface WaitingRow {
  contactId: string; // Kilo contact id: for matching a row across days, never shown
  name: string;
  channel: string;
  lastWroteAt: string;
  waiting: string;
  assignedTo: string | null;
  stage: string | null;
  unread: number;
  closed: boolean; // the lead's card is won, lost or abandoned
  said: string; // the lead's last message, one line, numbers hidden ("" when there is no text, as for a call)
  unansweredCount: number; // messages from the lead since our last hand-sent one
  lastFromUs: { at: string; by: string | null; said: string } | null; // our last hand-sent message (null: none in the last 100 messages)
  flags: string[]; // "said not interested": a hint for whoever picks, never a decision
  notLead: string | null; // why this one is not counted as a lead (our own account, a pitch, a notification, tagged), else null
  touches: { count: number; atLeast: boolean; first: { by: string | null; at: string; after: string } | null }; // after = from the conversation's first message
}

/** What the lead last said, and what we last sent them by hand (from the latest 100 messages) */
async function waitingStory(c: Conversation, byUserId: Map<string, Person>, asOf = Infinity, quoteChars = SNIPPET_CHARS) {
  const msgs = (await messagesOf(c.id, 0, 100)).filter((m) => Date.parse(m.dateAdded) <= asOf); // newest first
  const ours = msgs.find((m) => isHandSent(m) && m.direction === "outbound" && m.messageType !== "TYPE_INTERNAL_COMMENT");
  const since = ours ? Date.parse(ours.dateAdded) : 0;
  const theirs = msgs.filter((m) => m.direction === "inbound" && !(m.messageType ?? "").startsWith("TYPE_ACTIVITY") && Date.parse(m.dateAdded) > since);
  const lastTheirs = theirs[0];
  // Our touches over the conversation (its last 100 messages), timed from its first message
  const oldest = msgs[msgs.length - 1];
  const touches = leadTouches(msgs, oldest ? Date.parse(oldest.dateAdded) : 0, (id) => personName(byUserId, id));
  return {
    said: snippet(lastTheirs?.body ?? (asOf === Infinity ? c.lastMessageBody : ""), quoteChars),
    saidFull: snippet(lastTheirs?.body ?? (asOf === Infinity ? c.lastMessageBody : ""), FULL_QUOTE_CHARS), // for the not-a-lead rules only
    unansweredCount: theirs.length,
    touches: { ...touches, atLeast: msgs.length >= 100 },
    lastFromUs: ours ? { at: ours.dateAdded, by: personName(byUserId, ours.userId), said: snippet(ours.body, quoteChars) } : null,
  };
}

const isConversationMessage = (type?: string) => !!type && !type.startsWith("TYPE_ACTIVITY") && type !== "TYPE_INTERNAL_COMMENT";

/** The last real message (not an activity entry or a note) at or before `asOf`, from a conversation's history. `except`: texts that don't count. */
async function lastMessageAt(c: Conversation, asOf: number, except?: Set<string>) {
  const msgs = await messagesOf(c.id, 0, 100); // newest first
  const m = msgs.find((x) => Date.parse(x.dateAdded) <= asOf && isConversationMessage(x.messageType) && !except?.has(x.id));
  return m ? { at: Date.parse(m.dateAdded), direction: m.direction, type: m.messageType, body: m.body } : null;
}

/**
 * Leads whose last message is ours and who wait all the same: they wrote, and then got a text from us that was no
 * answer (a greeting to a group). As they were before that text.
 */
async function waitingBehindOurText(since: number, ours: Map<string, Set<string>>): Promise<Conversation[]> {
  if (!ours.size) return [];
  const convs = (await conversationsSince(since)).filter((c) => c.lastMessageDirection !== "inbound" && ours.has(c.contactId) && !isMember(c.tags));
  const found = await mapLimit(convs, CONCURRENCY, async (c) => {
    const last = await lastMessageAt(c, Infinity, ours.get(c.contactId));
    return last?.direction === "inbound" ? [{ ...c, lastMessageDate: last.at, lastMessageDirection: last.direction, lastMessageType: last.type, lastMessageBody: last.body }] : [];
  });
  return found.flat();
}

/**
 * Leads whose last message is theirs. With `asOf` (a past moment), worked out from each conversation's
 * history: who was waiting at that moment, and for how long. `greeted`: who got a text of ours since they
 * wrote that was no answer.
 */
export async function waitingLeads(asOf?: number, quoteChars = SNIPPET_CHARS, greeted = passedOver) {
  if (asOf !== undefined && asOf < Date.now() - 60_000) return waitingAsOf(asOf, quoteChars, greeted);
  const { locationId } = kiloConfig();
  const now = Date.now();
  const { byUserId, persons } = await staff();
  const staffNames = persons.map((p) => p.name);
  const all: Conversation[] = [];
  let after: number | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await kiloRequest<{ conversations: Conversation[]; total?: number }>("GET", "conversations/search", {
      query: { locationId, limit: 100, lastMessageDirection: "inbound", sortBy: "last_message_date", sort: "desc", ...(after ? { startAfterDate: after } : {}) },
    });
    all.push(...r.conversations);
    const last = r.conversations[r.conversations.length - 1];
    if (r.conversations.length < 100 || !last) break;
    after = last.lastMessageDate;
  }
  const from = now - WAITING_DAYS * 86400000;
  all.push(...(await waitingBehindOurText(from, await greeted(new Date(from)))));
  const leads = all.filter((c) => c.lastMessageDirection === "inbound" && !isMember(c.tags) && !(c.lastMessageType ?? "").startsWith("TYPE_ACTIVITY"));
  const recent = leads.filter((c) => (c.lastMessageDate ?? 0) >= from);
  const rows = await mapLimit(
    recent.sort((a, b) => (a.lastMessageDate ?? 0) - (b.lastMessageDate ?? 0)),
    CONCURRENCY,
    async (c) => ({
        contactId: c.contactId,
        name: contactName(c),
        channel: channelName(c.lastMessageType),
        lastWroteAt: new Date(c.lastMessageDate ?? 0).toISOString(),
        waiting: duration(now - (c.lastMessageDate ?? now)),
        assignedTo: personName(byUserId, c.assignedTo),
        stage: await stageOf(c.contactId),
        unread: c.unreadCount ?? 0,
        closed: await cardClosed(c.contactId),
        flags: [] as string[],
        notLead: null as string | null,
        ...(await waitingStory(c, byUserId, Infinity, quoteChars)),
        tags: c.tags,
      }),
  );
  return { asOf: now, ...splitWaiting(rows, staffNames), olderThanWindow: leads.length - recent.length, windowDays: WAITING_DAYS };
}

/** Sets each row's flags, takes the non-leads out of the count, and puts open leads before closed cards */
function splitWaiting(all: (WaitingRow & { tags?: string[]; saidFull?: string })[], staffNames: string[]) {
  for (const r of all) {
    // The rules read the whole message, whatever length the caller asked to be quoted
    const said = r.saidFull ?? r.said;
    r.flags = leadFlags(said, { name: r.name, hasLeadCard: r.stage !== null, staffNames });
    r.notLead = notLeadReason({ name: r.name, said, hasLeadCard: r.stage !== null, tags: r.tags });
    delete r.tags;
    delete r.saidFull;
  }
  // Open leads first (oldest wait first), then leads whose card is already closed
  const rows: WaitingRow[] = all.filter((r) => !r.notLead).sort((a, b) => Number(a.closed) - Number(b.closed));
  const notLeads: WaitingRow[] = all.filter((r) => r.notLead);
  return { count: rows.length, closedCards: rows.filter((r) => r.closed).length, rows, notLeads };
}

async function waitingAsOf(asOf: number, quoteChars: number, greeted: typeof passedOver) {
  const { byUserId, persons } = await staff();
  const staffNames = persons.map((p) => p.name);
  const from = asOf - WAITING_DAYS * 86400000;
  const convs = (await conversationsSince(from)).filter((c) => !isMember(c.tags));
  const ours = await greeted(new Date(from));
  // A conversation quiet since `asOf` still shows that moment's last message; a busier one is read back
  const found = await mapLimit(convs, CONCURRENCY, async (c) => {
    const last =
      (c.lastMessageDate ?? 0) <= asOf && !ours.has(c.contactId)
        ? { at: c.lastMessageDate ?? 0, direction: c.lastMessageDirection, type: c.lastMessageType }
        : await lastMessageAt(c, asOf, ours.get(c.contactId));
    return last && last.direction === "inbound" && isConversationMessage(last.type) && last.at >= from ? { c, last } : null;
  });
  const waiting = found.filter((x): x is NonNullable<typeof x> => x !== null).sort((a, b) => a.last.at - b.last.at);
  const rows = await mapLimit(waiting, CONCURRENCY, async ({ c, last }) => ({
    contactId: c.contactId,
    name: contactName(c),
    channel: channelName(last.type),
    lastWroteAt: new Date(last.at).toISOString(),
    waiting: duration(asOf - last.at),
    assignedTo: personName(byUserId, c.assignedTo),
    stage: await stageOf(c.contactId),
    unread: 0,
    closed: await cardClosed(c.contactId),
    flags: [] as string[],
    notLead: null as string | null,
    ...(await waitingStory(c, byUserId, asOf, quoteChars)),
    tags: c.tags,
  }));
  // Stage, card status and tags are today's. (Kilo's log does keep a card's moves: lib/lead-record/facts.ts reads them.)
  return { asOf, ...splitWaiting(rows, staffNames), olderThanWindow: 0, windowDays: WAITING_DAYS };
}

export interface NewLeadRow {
  contactId: string;
  name: string;
  addedAt: string;
  source: string | null;
  stage: string | null;
  firstTouch: { by: string | null; at: string; after: string } | null;
  touches: ReturnType<typeof leadTouches>;
  assignedTo: string | null;
}

export async function newLeads(day: string) {
  const { locationId } = kiloConfig();
  const since = dayRange(addDays(day, -1)).start; // yesterday and the day itself
  const until = Math.min(dayRange(day).end, Date.now()); // a past day: as of its end, so later touches don't count
  const { byUserId } = await staff();
  const r = await kiloRequest<{ contacts: Contact[] }>("POST", "contacts/search", {
    body: {
      locationId,
      pageLimit: 100,
      filters: [{ field: "dateAdded", operator: "range", value: { gte: new Date(since).toISOString().replace(/\.\d+Z$/, "Z"), lte: new Date(until).toISOString().replace(/\.\d+Z$/, "Z") } }],
      sort: [{ field: "dateAdded", direction: "asc" }],
    },
  });
  const leads = r.contacts.filter((c) => !isMember(c.tags));
  const rows: NewLeadRow[] = await mapLimit(leads, CONCURRENCY, async (c) => {
    const added = Date.parse(c.dateAdded ?? "");
    const convs = await kiloRequest<{ conversations: { id: string }[] }>("GET", "conversations/search", { query: { locationId, contactId: c.id } });
    const msgs = (await Promise.all(convs.conversations.map((cv) => messagesOf(cv.id, added)))).flat().filter((m) => Date.parse(m.dateAdded) <= until);
    const story = buildStory({ createdAt: c.dateAdded ?? new Date(added).toISOString(), source: c.source ?? null, messages: msgs, appointments: [], personName: (id) => personName(byUserId, id) });
    return {
      contactId: c.id,
      name: contactName(c),
      addedAt: c.dateAdded ?? "",
      source: c.source ?? null,
      stage: await stageOf(c.id),
      firstTouch: story.firstHandTouch,
      touches: leadTouches(msgs, added, (id) => personName(byUserId, id)),
      assignedTo: personName(byUserId, c.assignedTo),
    };
  });
  return { from: addDays(day, -1), to: day, count: rows.length, untouched: rows.filter((x) => !x.firstTouch).length, rows };
}

export interface AppointmentRow {
  at: string;
  calendar: string;
  name: string;
  status: string;
  assignedTo: string | null;
}

export async function appointments(day: string) {
  const { byUserId } = await staff();
  const yesterday = addDays(day, -1);
  const events = await eventsBetween(dayRange(yesterday).start, dayRange(day).end);
  const toRow = async (e: CalendarEvent & { calendar: string }): Promise<AppointmentRow> => ({
    at: e.startTime,
    calendar: e.calendar,
    name: e.contactId ? contactName(await contact(e.contactId).catch(() => undefined)) : (e.title ?? "(no name)"),
    status: (e.appointmentStatus ?? "unknown").replace("noshow", "no-show"),
    assignedTo: personName(byUserId, e.assignedUserId),
  });
  const onDay = events.filter((e) => ptDay(e.startTime) === day);
  const noShowsBefore = events.filter((e) => ptDay(e.startTime) === yesterday && e.appointmentStatus === "noshow");
  const rows = await mapLimit(onDay, CONCURRENCY, toRow);
  const yesterdayNoShows = await mapLimit(noShowsBefore, CONCURRENCY, toRow);
  const by = (s: string) => rows.filter((r) => r.status === s).length;
  return {
    date: day,
    count: rows.length,
    showed: by("showed"),
    noShows: by("no-show"),
    cancelled: by("cancelled"),
    open: rows.filter((r) => !["showed", "no-show", "cancelled", "invalid"].includes(r.status)).length,
    rows,
    yesterdayNoShows,
  };
}

export async function staffActivity(day: string, person?: string) {
  const s = await staff();
  let persons = s.persons;
  if (person) {
    const p = findPerson(s.persons, person);
    if (!p) return { date: day, error: `No one called "${person}" in Kilo. People: ${s.persons.map((x) => x.name).join(", ")}.`, rows: [] as ActivityRow[], unattributed: 0 };
    persons = [p];
  }
  const { start } = dayRange(day);
  const convs = await conversationsSince(start);
  const msgs = (await mapLimit(convs, CONCURRENCY, (c) => messagesOf(c.id, start).then((ms) => ms.map((m) => ({ ...m, contactId: m.contactId ?? c.contactId }))))).flat();
  const { rows, unattributed } = tallyActivity(msgs, day, { persons, byUserId: new Map([...s.byUserId].filter(([, p]) => persons.includes(p))) });
  return { date: day, rows, unattributed };
}

export async function leadStory(query: string) {
  const { locationId } = kiloConfig();
  const q = query.trim();
  const { byUserId } = await staff();
  let matches: Contact[] = [];
  if (/^[A-Za-z0-9]{18,24}$/.test(q)) {
    const c = await contact(q).catch(() => null);
    if (c) matches = [c];
  }
  if (!matches.length) {
    const digits = q.replace(/\D/g, "");
    const r = await kiloRequest<{ contacts: Contact[] }>("POST", "contacts/search", { body: { locationId, pageLimit: 10, query: digits.length >= 7 ? digits : q } });
    matches = r.contacts;
    const exact = matches.filter((c) => contactName(c).toLowerCase() === q.toLowerCase());
    if (exact.length === 1) matches = exact;
  }
  if (!matches.length) return { status: "not_found" as const, query: q };
  if (matches.length > 1) {
    const list = await Promise.all(matches.map(async (c) => ({ id: c.id, name: contactName(c), addedAt: c.dateAdded ?? "", stage: await stageOf(c.id) })));
    return { status: "matches" as const, query: q, matches: list };
  }
  const c = matches[0]!;
  const full = await contact(c.id).catch(() => c);
  const [convs, appts, stage] = await Promise.all([
    kiloRequest<{ conversations: { id: string }[] }>("GET", "conversations/search", { query: { locationId, contactId: c.id } }),
    kiloRequest<{ events: CalendarEvent[] }>("GET", `contacts/${c.id}/appointments`).catch(() => ({ events: [] as CalendarEvent[] })),
    stageOf(c.id),
  ]);
  const cals = new Map((await calendars()).map((x) => [x.id, x.name]));
  const msgs = (await Promise.all(convs.conversations.map((cv) => messagesOf(cv.id)))).flat();
  const opp = (await leadOpportunities()).get(c.id);
  const story = buildStory({
    createdAt: full.dateAdded ?? opp?.createdAt ?? new Date().toISOString(),
    source: full.source ?? opp?.source ?? null,
    messages: msgs,
    appointments: appts.events
      .filter((e) => !e.deleted)
      .map((e) => ({ startTime: e.startTime, calendar: cals.get(e.calendarId) ?? "appointment", status: (e.appointmentStatus ?? "unknown").replace("noshow", "no-show"), assignedTo: personName(byUserId, e.assignedUserId) })),
    personName: (id) => personName(byUserId, id),
  });
  return {
    status: "ok" as const,
    lead: { id: c.id, name: contactName(full), addedAt: full.dateAdded ?? null, source: full.source ?? null, tags: full.tags ?? [] },
    stage,
    stageSince: opp?.lastStageChangeAt ?? null,
    assignedTo: personName(byUserId, full.assignedTo ?? opp?.assignedTo),
    ...story,
  };
}

// ---------------------------------------------------------------------------
// Text answers. The same labels every time: another assistant reads these.

const fmtWaiting = (w: Awaited<ReturnType<typeof waitingLeads>>) => [
  `Waiting on us: ${w.count}${w.count ? ` (${w.count - w.closedCards} open, ${w.closedCards} on closed cards; open first, longest wait first)` : ""}${w.olderThanWindow ? `; plus ${w.olderThanWindow} older than ${w.windowDays} days` : ""}`,
  ...capped(w.rows, (r) => {
    const said = r.said ? ` "${r.said}"` : "";
    const more = r.unansweredCount > 1 ? ` (${r.unansweredCount} messages since our last reply)` : "";
    const us = r.lastFromUs
      ? `our last hand-sent: ${ptStamp(r.lastFromUs.at)}${r.lastFromUs.by ? ` by ${r.lastFromUs.by}` : ""}${r.lastFromUs.said ? ` "${r.lastFromUs.said}"` : ""}`
      : "no hand-sent message from us on record";
    return `${r.name}: ${r.channel} ${ptStamp(r.lastWroteAt)}${said}${more}; waiting ${r.waiting}; ${us}; ${r.stage ?? "no lead card"}; assigned ${r.assignedTo ?? "nobody"}${r.flags.length ? `; flags: ${r.flags.join(", ")}` : ""}`;
  }),
  ...(w.notLeads.length ? [`Not counted as leads: ${w.notLeads.length} (${w.notLeads.map((r) => `${r.name}: ${r.notLead}`).join("; ")})`] : []),
];

const BRIEF_MAX_ROWS = 40; // the brief lists every waiting lead; this only guards against a runaway day

/** The brief's lead part: every waiting lead with labelled fields, quotes in full (another assistant writes from these) */
const fmtBriefWaiting = (w: Awaited<ReturnType<typeof waitingLeads>>) => [
  `WAITING ON A REPLY: ${w.count}${w.count ? ` (${w.count - w.closedCards} open, ${w.closedCards} on closed cards; open first, then oldest wait first)` : ""}${w.olderThanWindow ? `; plus ${w.olderThanWindow} older than ${w.windowDays} days, not listed` : ""}`,
  ...capped(
    w.rows,
    (r) =>
      [
        r.name,
        r.channel,
        `wrote ${ptStamp(r.lastWroteAt)}`,
        `waiting ${r.waiting}`,
        `messages since our last reply: ${r.unansweredCount}`,
        `said: ${r.said ? `"${r.said}"` : "(no text)"}`,
        r.lastFromUs
          ? `our last hand-sent: ${ptStamp(r.lastFromUs.at)} by ${r.lastFromUs.by ?? "unknown"}: ${r.lastFromUs.said ? `"${r.lastFromUs.said}"` : "(no text)"}`
          : "our last hand-sent: none on record",
        `stage: ${r.stage ?? "no lead card"}`,
        `assigned: ${r.assignedTo ?? "nobody"}`,
        `hand-sent touches: ${touchText(r.touches.count, r.touches.atLeast, r.touches.first, "their conversation started")}`,
        `flags: ${r.flags.length ? r.flags.join(", ") : "none"}`,
      ].join(" | "),
    BRIEF_MAX_ROWS,
  ),
  ...(w.notLeads.length
    ? [
        `NOT COUNTED AS LEADS: ${w.notLeads.length} (also waiting on a reply, left out of the count above)`,
        ...w.notLeads.map((r) => `- ${[r.name, r.channel, `wrote ${ptStamp(r.lastWroteAt)}`, `reason: ${r.notLead}`, `said: ${r.said ? `"${snippet(r.said, SNIPPET_CHARS)}"` : "(no text)"}`].join(" | ")}`),
      ]
    : []),
];

const touchText = (count: number, atLeast: boolean, first: { by: string | null; after: string } | null, from: string) =>
  count ? `${atLeast ? "at least " : ""}${count}, first by ${first?.by ?? "unknown"} ${first?.after ?? "?"} after ${from}` : "none";

const fmtBriefNew = (n: Awaited<ReturnType<typeof newLeads>>) => {
  const untouched = n.rows.filter((r) => !r.touches.count);
  return [
    `NEW LEADS (added ${dayLabel(n.from)} or ${dayLabel(n.to)}, any CRM stage): ${n.count}, ${untouched.length} with no hand-sent touch yet (those first)`,
    ...capped(
      [...untouched, ...n.rows.filter((r) => r.touches.count)],
      (r) => `${r.name} | added ${ptStamp(r.addedAt)}${r.source ? ` | from ${r.source}` : ""} | stage: ${r.stage ?? "no lead card"} | assigned: ${r.assignedTo ?? "nobody"} | hand-sent touches: ${touchText(r.touches.count, false, r.touches.first, "they came in")}`,
      30,
    ),
  ];
};

const fmtNew = (n: Awaited<ReturnType<typeof newLeads>>) => [
  `New leads ${dayLabel(n.from)} to ${dayLabel(n.to)}: ${n.count}${n.count ? ` (${n.untouched} with no hand-sent touch yet)` : ""}`,
  ...capped(n.rows, (r) => `${r.name}: added ${ptStamp(r.addedAt)}${r.source ? ` from ${r.source}` : ""}; ${r.stage ?? "no lead card"}; ${r.firstTouch ? `first touch by ${r.firstTouch.by ?? "unknown"} after ${r.firstTouch.after}` : "no hand-sent touch yet"}`),
];

const fmtAppointments = (a: Awaited<ReturnType<typeof appointments>>) => [
  `Appointments ${dayLabel(a.date)}: ${a.count} (${a.showed} showed, ${a.noShows} no-show, ${a.cancelled} cancelled, ${a.open} still to come or not marked)`,
  ...capped(a.rows, (r) => `${ptTime(r.at)} ${r.calendar}: ${r.name}, ${r.status}; with ${r.assignedTo ?? "nobody"}`),
  `No-shows the day before: ${a.yesterdayNoShows.length}`,
  ...capped(a.yesterdayNoShows, (r) => `${ptTime(r.at)} ${r.calendar}: ${r.name}; with ${r.assignedTo ?? "nobody"}`),
];

const fmtActivity = (a: Awaited<ReturnType<typeof staffActivity>>) => {
  if ("error" in a && a.error) return [a.error];
  const win = windowRange(a.date);
  return [
    `Hand-sent activity ${dayLabel(a.date)} (automated messages not counted; window ${ptTime(win.start)} to ${ptTime(win.end)}):`,
    ...a.rows.map(
      (r) =>
        `- ${r.person}: ${countsText(r.total)}${r.first ? `; first ${ptTime(r.first)}, last ${ptTime(r.last!)}` : ""} | 9-12: ${countsText(r.window)}`,
    ),
    ...(a.unattributed ? [`Sent by hand but not tied to a person in Kilo: ${a.unattributed}`] : []),
  ];
};

const fmtStory = (s: Awaited<ReturnType<typeof leadStory>>) => {
  if (s.status === "not_found") return [`No lead in Kilo matches "${s.query}".`];
  if (s.status === "matches") {
    return [
      `${s.matches.length} leads match "${s.query}". Ask again with the full name or the id:`,
      ...capped(s.matches, (m) => `${m.name} (id ${m.id}): added ${m.addedAt ? ptStamp(m.addedAt) : "unknown"}; ${m.stage ?? "no lead card"}`),
    ];
  }
  return [
    `Lead story: ${s.lead.name}`,
    `Added: ${s.lead.addedAt ? ptStamp(s.lead.addedAt) : "unknown"}${s.lead.source ? ` from ${s.lead.source}` : ""}; now: ${s.stage ?? "no lead card"}${s.stageSince ? ` since ${ptStamp(s.stageSince)}` : ""}; assigned ${s.assignedTo ?? "nobody"}`,
    `First hand-sent touch: ${s.firstHandTouch ? `${s.firstHandTouch.by ?? "unknown"}, ${s.firstHandTouch.after} after the lead came in` : "none yet"}`,
    `Longest wait for a reply from us: ${s.longestWait ? `${s.longestWait.length} (from ${ptStamp(s.longestWait.from)}${s.longestWait.to ? "" : ", still waiting"})` : "none"}`,
    `Totals: ${s.handSent} hand-sent, ${s.automated} automated, ${s.inbound} from the lead`,
    "Timeline:",
    ...s.lines.map((l) => `- ${l}`),
  ];
};

export interface LeadsAnswer {
  view: View;
  date: string;
  text: string;
  data: unknown;
}

export async function leadFollowUp(opts: { view: View; date?: string; person?: string; lead?: string }): Promise<LeadsAnswer> {
  const now = Date.now();
  const day = opts.date ?? today();
  const head = (what: string) => `Lead follow-up, ${what}, ${dayLabel(day)} (as of ${ptTime(now)} PT)`;
  let lines: string[];
  let data: unknown;
  switch (opts.view) {
    case "waiting": {
      data = await waitingLeads();
      lines = [`Lead follow-up, waiting on us (as of ${ptStamp(now)} PT)`, ...fmtWaiting(data as Awaited<ReturnType<typeof waitingLeads>>)];
      break;
    }
    case "new": {
      data = await newLeads(day);
      lines = [head("new leads"), ...fmtNew(data as Awaited<ReturnType<typeof newLeads>>)];
      break;
    }
    case "appointments": {
      data = await appointments(day);
      lines = [head("appointments"), ...fmtAppointments(data as Awaited<ReturnType<typeof appointments>>)];
      break;
    }
    case "activity": {
      data = await staffActivity(day, opts.person);
      lines = [head("activity"), ...fmtActivity(data as Awaited<ReturnType<typeof staffActivity>>)];
      break;
    }
    case "story": {
      if (!opts.lead?.trim()) {
        lines = ["Say which lead: a name, phone number or Kilo contact id."];
        data = { status: "need_lead" };
        break;
      }
      data = await leadStory(opts.lead);
      lines = fmtStory(data as Awaited<ReturnType<typeof leadStory>>);
      break;
    }
    case "brief": {
      const past = day < today();
      const asOf = past ? dayRange(day).end : undefined;
      const [w, n, act] = await Promise.all([waitingLeads(asOf, FULL_QUOTE_CHARS), newLeads(day), staffActivity(day)]);
      data = { waiting: w, new: n, activity: act };
      lines = [
        `Lead brief data, ${dayLabel(day)} (${past ? "as of the end of that day, worked out from message history; CRM stages are today's" : `as of ${ptTime(now)} PT`})`,
        ...fmtBriefWaiting(w),
        ...fmtBriefNew(n),
        `ACTIVITY ${past ? dayLabel(day) : "TODAY SO FAR"}:`,
        ...fmtActivity(act).slice(1),
      ];
      break;
    }
    default: {
      const [w, n, a, act] = await Promise.all([waitingLeads(), newLeads(day), appointments(day), staffActivity(day, opts.person)]);
      data = { waiting: w, new: n, appointments: a, activity: act };
      lines = [head("summary"), ...fmtWaiting(w), ...fmtNew(n), ...fmtAppointments(a), ...fmtActivity(act)];
    }
  }
  lines.push(`Data: live from Kilo, generated ${ptStamp(now)} (Pacific).`);
  return { view: opts.view, date: day, text: lines.join("\n"), data };
}

/** The oldest day the activity view reads (each day back means reading more conversations) */
export const oldestActivityDay = () => addDays(today(), -ACTIVITY_MAX_DAYS_BACK);
