/**
 * Lead follow-up from Kilo: the pure parts (no network), shared by ~/lib/kilo-leads and its tests.
 * Times are Pacific. "Hand-sent" = a message or call with a Kilo user on it that no workflow sent;
 * automated follow-ups carry the assigned user too, so the source is what tells them apart.
 * Plan and reasons: docs/LEAD-FOLLOWUP-PLAN.md.
 */

export const TZ = "America/Los_Angeles";
export const WINDOW_START_HOUR = 9; // the committed follow-up window, 9:00 to 12:00 Pacific
export const WINDOW_END_HOUR = 12;
export const CONNECTED_CALL_SECONDS = 30;
export const MAX_ROWS = 10;
export const SNIPPET_CHARS = 80;
export const MEMBER_TAG = "current members";

export interface KiloMessage {
  id: string;
  contactId?: string;
  conversationId?: string;
  direction?: string;
  messageType?: string;
  source?: string | null;
  userId?: string | null;
  dateAdded: string;
  body?: string | null;
  status?: string | null;
  meta?: { call?: { duration?: number; status?: string } } | null;
  /** Entries Kilo writes itself (TYPE_ACTIVITY_...): a card that moved, an appointment that was made */
  activity?: { title?: string; data?: { id?: string; status?: string; pipeline?: string; stage?: { newStageName?: string | null; oldStageName?: string | null } | null } | null } | null;
}

export interface KiloUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  deleted?: boolean;
}

// ---------------------------------------------------------------------------
// Pacific time

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function ptParts(at: Date | number | string) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

/** YYYY-MM-DD in Pacific */
export const ptDay = (at: Date | number | string) => ptParts(at).day;
/** The hour of the day there, 0 to 23 */
export const ptHour = (at: Date | number | string) => ptParts(at).hour;

/** The instant a Pacific wall-clock hour starts on a day (handles daylight saving) */
export function ptInstant(day: string, hour = 0): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  for (const offset of [8, 7]) {
    const t = Date.UTC(y, m - 1, d, hour + offset);
    const p = ptParts(t);
    if (p.day === day && p.hour === hour && p.minute === 0) return t;
  }
  return Date.UTC(y, m - 1, d, hour + 8);
}

export const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** [start, end) of a Pacific day, in ms */
export const dayRange = (day: string) => ({ start: ptInstant(day, 0), end: ptInstant(addDays(day, 1), 0) });

/** [start, end) of the 9 to 12 window on a Pacific day, in ms */
export const windowRange = (day: string) => ({ start: ptInstant(day, WINDOW_START_HOUR), end: ptInstant(day, WINDOW_END_HOUR) });

const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
const shortDateFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });

/** "9:42 AM" */
export const ptTime = (at: Date | number | string) => timeFmt.format(new Date(at));
/** "Wed, Dec 9" */
export const ptDate = (at: Date | number | string) => dateFmt.format(new Date(at));
/** "Dec 9, 9:42 AM" */
export const ptStamp = (at: Date | number | string) => `${shortDateFmt.format(new Date(at))}, ${ptTime(at)}`;
/** A day string as "Wed, Dec 9" */
export const dayLabel = (day: string) => ptDate(ptInstant(day, 12));

/** "45m", "3h", "2d 4h" */
export function duration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h`;
  const d = Math.floor(h / 24);
  const rest = h % 24;
  return rest ? `${d}d ${rest}h` : `${d}d`;
}

// ---------------------------------------------------------------------------
// Staff: one person per name (a person may have two Kilo logins)

export interface Person {
  key: string;
  name: string;
  userIds: string[];
}

/**
 * One person per first and last name, holding all their logins. A founder who works from two Kilo
 * logins (work email and personal email) is one person: decided Dec 9, 2026. If a login is ever
 * renamed so the names differ, it shows as a separate row.
 */
export function mergeStaff(users: KiloUser[]): { persons: Person[]; byUserId: Map<string, Person> } {
  const groups = new Map<string, { first: string; last: string; ids: string[] }>();
  for (const u of users) {
    if (u.deleted) continue;
    const first = (u.firstName ?? "").trim() || "Unnamed";
    const last = (u.lastName ?? "").trim();
    const key = `${first} ${last}`.toLowerCase();
    const g = groups.get(key) ?? { first, last, ids: [] };
    g.ids.push(u.id);
    groups.set(key, g);
  }
  const firstCount = new Map<string, number>();
  for (const g of groups.values()) firstCount.set(g.first.toLowerCase(), (firstCount.get(g.first.toLowerCase()) ?? 0) + 1);
  const persons = [...groups.entries()].map(([key, g]) => ({
    key,
    name: (firstCount.get(g.first.toLowerCase()) ?? 0) > 1 && g.last ? `${g.first} ${g.last[0]}.` : g.first,
    userIds: g.ids,
  }));
  persons.sort((a, b) => a.name.localeCompare(b.name));
  const byUserId = new Map<string, Person>();
  for (const p of persons) for (const id of p.userIds) byUserId.set(id, p);
  return { persons, byUserId };
}

/** Match a person by name: exact first, then a name that starts with the text */
export function findPerson(persons: Person[], text: string): Person | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  return (
    persons.find((p) => p.name.toLowerCase() === t || p.key === t) ??
    persons.find((p) => p.name.toLowerCase().startsWith(t) || p.key.startsWith(t)) ??
    null
  );
}

// ---------------------------------------------------------------------------
// What counts

const TEXT_TYPES = new Set(["TYPE_SMS", "TYPE_WHATSAPP"]);
const SOCIAL_TYPES = new Set(["TYPE_INSTAGRAM", "TYPE_FACEBOOK", "TYPE_GMB", "TYPE_LIVE_CHAT", "TYPE_WEBCHAT"]);
export type Kind = "text" | "email" | "call" | "social" | "note";

export function kindOf(m: KiloMessage): Kind | null {
  const t = m.messageType ?? "";
  if (TEXT_TYPES.has(t)) return "text";
  if (t === "TYPE_EMAIL") return "email";
  if (t === "TYPE_CALL") return "call";
  if (SOCIAL_TYPES.has(t)) return "social";
  if (t === "TYPE_INTERNAL_COMMENT") return "note";
  return null; // activity entries (opportunity, appointment, contact) and anything unknown
}

export const isAutomated = (m: KiloMessage) => m.source === "workflow";

const MISSED_CALL_TEXT = /\bmissed your call\b/i;
const MISSED_CALL_TEXT_WITHIN_MS = 5 * 60_000;
/**
 * Kilo answers a missed call by itself, some two minutes later ("I saw that we just missed your call how can I
 * help?"), and signs that text with a login as if someone had typed it. It counts as automatic, or everybody who
 * rang and got it would look answered. A person who writes the same thing does so later.
 */
export function markMissedCallTexts(messages: KiloMessage[]): KiloMessage[] {
  const hungUp = messages.filter((m) => m.direction === "inbound" && kindOf(m) === "call").map((m) => Date.parse(m.dateAdded) + (m.meta?.call?.duration ?? 0) * 1000);
  if (!hungUp.length) return messages;
  return messages.map((m) => {
    if (m.direction !== "outbound" || kindOf(m) !== "text" || !MISSED_CALL_TEXT.test(m.body ?? "")) return m;
    const sent = Date.parse(m.dateAdded);
    return hungUp.some((end) => sent >= end && sent - end <= MISSED_CALL_TEXT_WITHIN_MS) ? { ...m, source: "workflow" } : m;
  });
}

/** A person did this: texts, emails and social messages they sent, calls they were on, notes they wrote */
export function isHandSent(m: KiloMessage): boolean {
  const kind = kindOf(m);
  if (!kind || !m.userId || isAutomated(m)) return false;
  if (kind === "call" || kind === "note") return true;
  return m.direction === "outbound";
}

export const isConnectedCall = (m: KiloMessage) => m.messageType === "TYPE_CALL" && (m.meta?.call?.duration ?? 0) >= CONNECTED_CALL_SECONDS;

/**
 * Our hand-sent touches on one lead, for the brief: texts, emails and DMs we sent, calls we made,
 * and calls from the lead that connected. Notes and missed calls from the lead are not touches.
 */
export function leadTouches(msgs: KiloMessage[], from: number, personName: (userId?: string | null) => string | null) {
  const ours = msgs
    .filter((m) => isHandSent(m) && kindOf(m) !== "note" && (m.direction === "outbound" || isConnectedCall(m)))
    .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  const first = ours[0];
  return {
    count: ours.length,
    first: first ? { by: personName(first.userId), at: first.dateAdded, after: duration(Math.max(0, Date.parse(first.dateAdded) - from)) } : null,
  };
}

// ---------------------------------------------------------------------------
// Activity per person

export interface Counts {
  texts: number;
  emails: number;
  calls: number;
  connectedCalls: number;
  social: number;
  notes: number;
  leads: number; // distinct contacts touched
}

export interface ActivityRow {
  person: string;
  total: Counts;
  window: Counts;
  first: string | null;
  last: string | null;
}

const zero = (): Counts => ({ texts: 0, emails: 0, calls: 0, connectedCalls: 0, social: 0, notes: 0, leads: 0 });
export const actions = (c: Counts) => c.texts + c.emails + c.calls + c.social + c.notes;

export function tallyActivity(
  messages: KiloMessage[],
  day: string,
  staff: { persons: Person[]; byUserId: Map<string, Person> },
): { rows: ActivityRow[]; unattributed: number } {
  const { start, end } = dayRange(day);
  const win = windowRange(day);
  const acc = new Map<string, { total: Counts; window: Counts; leads: Set<string>; winLeads: Set<string>; first: number; last: number }>();
  for (const p of staff.persons) acc.set(p.key, { total: zero(), window: zero(), leads: new Set(), winLeads: new Set(), first: Infinity, last: -Infinity });
  let unattributed = 0;
  const seen = new Set<string>();
  for (const m of messages) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    const t = Date.parse(m.dateAdded);
    if (!(t >= start && t < end)) continue;
    const kind = kindOf(m);
    if (!kind) continue;
    if (!m.userId && !isAutomated(m) && m.direction === "outbound" && kind !== "note") unattributed++;
    if (!isHandSent(m)) continue;
    const person = staff.byUserId.get(m.userId!);
    if (!person) continue;
    const a = acc.get(person.key)!;
    const inWindow = t >= win.start && t < win.end;
    for (const [c, leads] of inWindow ? ([[a.total, a.leads], [a.window, a.winLeads]] as const) : ([[a.total, a.leads]] as const)) {
      if (kind === "text") c.texts++;
      else if (kind === "email") c.emails++;
      else if (kind === "social") c.social++;
      else if (kind === "note") c.notes++;
      else {
        c.calls++;
        if (isConnectedCall(m)) c.connectedCalls++;
      }
      if (kind !== "note" && m.contactId) leads.add(m.contactId);
    }
    a.first = Math.min(a.first, t);
    a.last = Math.max(a.last, t);
  }
  const rows = staff.persons.map((p) => {
    const a = acc.get(p.key)!;
    a.total.leads = a.leads.size;
    a.window.leads = a.winLeads.size;
    return {
      person: p.name,
      total: a.total,
      window: a.window,
      first: Number.isFinite(a.first) ? new Date(a.first).toISOString() : null,
      last: Number.isFinite(a.last) ? new Date(a.last).toISOString() : null,
    };
  });
  rows.sort((a, b) => actions(b.total) - actions(a.total) || a.person.localeCompare(b.person));
  return { rows, unattributed };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "12 texts, 3 emails, 1 call (1 connected), 4 leads" or "none" */
export function countsText(c: Counts): string {
  if (!actions(c)) return "none";
  const parts = [
    c.texts && plural(c.texts, "text"),
    c.emails && plural(c.emails, "email"),
    c.calls && `${plural(c.calls, "call")}${c.connectedCalls ? ` (${c.connectedCalls} connected)` : ""}`,
    c.social && plural(c.social, "social message"),
    c.notes && plural(c.notes, "note"),
  ].filter(Boolean);
  return `${parts.join(", ")}; ${plural(c.leads, "lead")} touched`;
}

// ---------------------------------------------------------------------------
// Text helpers

/** First characters of a message, on one line, with long digit runs (phone numbers) hidden */
export function snippet(body: string | null | undefined, max = SNIPPET_CHARS): string {
  const s = (body ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\+?\(?\d[\d\s().-]{8,}\d/g, "[number]")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export const FULL_QUOTE_CHARS = 500; // the brief quotes a lead's message in full, up to this

const NOT_INTERESTED = /\b(not interested|no longer interested|not looking|no thanks|no thank you|unsubscribe|remove me|stop texting|stop messaging)\b|^\s*(no|nope|stop)\s*[.!]*\s*$/i;
const LEAVE_ME_ALONE = /\b(unsubscribe|remove me|stop texting|stop messaging)\b|^\s*stop\s*[.!]*\s*$/i;
const REFUSED = /\b(not interested(?! in\b)|no longer interested|no thanks|no thank you)\b/i;
/**
 * A no that needs no answer. The wording above is wider, for a flag: a bare "no" can answer any question
 * of ours, "not looking to lose weight" isn't a no, and someone who asks something back wants an answer.
 */
export const clearlyNo = (said: string) => LEAVE_ME_ALONE.test(said) || (REFUSED.test(said) && !said.includes("?"));
const PITCH = /\b(seo|marketing agency|our agency|grow your (gym|business|studio)|more (leads|clients|members) for your|book a (quick )?call|is your calendar ready|partnership opportunit|sponsorship|collab(oration)? opportunit|we help (gyms|studios|fitness)|custom (activewear|apparel|merch)|quick[- ]turnaround)|\bwe (make|build|offer|provide|create)\b[^.!?]{0,60}\bfor (gyms|studios|fitness)|\bi (run|manage) (social media|marketing|ads) for (\w+ )?(businesses|brands|gyms|companies|clients)\b|\b(i|we) help (\w+ )?(coaches|trainers|gyms|studios|businesses|owners) (to )?(get|grow|fill|book|find|scale)\b|\b(calling|writing|reaching out|emailing) on behalf of (?!(my|our|his|her|a friend|myself)\b)|\bsend (you )?an? care package\b|\bbring you (some )?free value\b|\bi have an app called\b|\byou (stop|come) by our (store|shop)\b/i;
// Softer signs of someone selling to the gym: flagged for the reader, never taken out of the count
const MAYBE_PITCH_NAME = /\b(content creator|creative|agency|industries|media|marketing|photograph\w*|videograph\w*)\b/i;
const MAYBE_PITCH_SAID = /\b(take (some )?(photos|pictures|videos) for you|shoot (content|photos|video) for you|photographer|videographer)\b/i;

const OWN_ACCOUNT = /\belev8\b|\bg1 fitness\b/i; // the gym's own social accounts writing into the inbox
const NOTIFICATION = /^\s*valyou fit\s*:/i; // an app's automatic notice, not a person writing in
const JUST_A_TEST = /^\W*test(ing)?\W*$/i; // one of us trying the inbox out
const NOT_A_LEAD_TAG = /^not[\s_-]*(a[\s_-]*)?lead$/i; // the Kilo tag staff put on a contact: "not a lead"

/**
 * Hints for whoever picks which leads to chase. Code only flags wording; the reader decides.
 * "said not interested": the lead's own words say no.
 * "possibly a pitch", "name matches a staff member": only for a conversation with no lead card.
 */
export function leadFlags(said: string, c?: { name: string; hasLeadCard: boolean; staffNames?: string[] }): string[] {
  const flags = NOT_INTERESTED.test(said) ? ["said not interested"] : [];
  if (c && !c.hasLeadCard) {
    if (MAYBE_PITCH_NAME.test(c.name) || MAYBE_PITCH_SAID.test(said)) flags.push("possibly a pitch");
    if (matchesStaffName(c.name, c.staffNames ?? [])) flags.push("name matches a staff member");
  }
  return flags;
}

/** The lead's name is a staff member's full name, or just their first name (a personal account writing in) */
export function matchesStaffName(name: string, staffNames: string[]): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  const n = norm(name);
  return !!n && staffNames.some((s) => n === norm(s) || n === norm(s).split(" ")[0]);
}

/**
 * Why a conversation waiting on us is not a lead, or null when it is one. These are left out of the
 * waiting count and listed on their own with this reason, so nothing is hidden.
 * A staff member's personal account cannot be told from a lead by its name: tag it "not a lead" in Kilo.
 */
export function notLeadReason(c: { name: string; said: string; hasLeadCard: boolean; tags?: string[] | null }): string | null {
  if ((c.tags ?? []).some((t) => NOT_A_LEAD_TAG.test(t.trim()))) return 'tagged "not a lead" in Kilo';
  if (OWN_ACCOUNT.test(c.name)) return "our own account";
  if (JUST_A_TEST.test(c.said)) return "test contact";
  if (NOTIFICATION.test(c.said)) return "automatic notification, not a person writing in";
  if (!c.hasLeadCard && PITCH.test(c.said)) return "sales pitch (no lead card)";
  return null;
}

/** First n rows, then "+N more" */
export function capped<T>(rows: T[], line: (r: T) => string, max = MAX_ROWS): string[] {
  const out = rows.slice(0, max).map((r) => `- ${line(r)}`);
  if (rows.length > max) out.push(`- +${rows.length - max} more`);
  return out;
}

export const channelName = (messageType?: string | null) =>
  ({ TYPE_SMS: "text", TYPE_EMAIL: "email", TYPE_CALL: "call", TYPE_INSTAGRAM: "Instagram", TYPE_FACEBOOK: "Facebook", TYPE_WHATSAPP: "WhatsApp", TYPE_GMB: "Google", TYPE_LIVE_CHAT: "web chat", TYPE_WEBCHAT: "web chat" })[messageType ?? ""] ??
  (messageType ?? "message").replace(/^TYPE_/, "").toLowerCase();

// ---------------------------------------------------------------------------
// A lead's story: one line per event, automated runs folded together

export interface StoryAppointment {
  startTime: string;
  calendar: string;
  status: string;
  assignedTo: string | null;
}

export interface StoryInput {
  createdAt: string;
  source: string | null;
  messages: KiloMessage[];
  appointments: StoryAppointment[];
  personName: (userId: string | null | undefined) => string | null;
}

export interface Story {
  lines: string[];
  firstHandTouch: { at: string; by: string | null; after: string } | null;
  longestWait: { from: string; to: string | null; length: string } | null;
  handSent: number;
  automated: number;
  inbound: number;
}

const MAX_STORY_LINES = 40;

export function buildStory(input: StoryInput, now = Date.now()): Story {
  type Ev = { t: number; line: string; auto?: Kind };
  const evs: Ev[] = [];
  const created = Date.parse(input.createdAt);
  evs.push({ t: created, line: `Lead created${input.source ? ` (source: ${input.source})` : ""}` });
  const msgs = [...new Map(input.messages.map((m) => [m.id, m])).values()].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  let handSent = 0;
  let automated = 0;
  let inbound = 0;
  let firstHandTouch: Story["firstHandTouch"] = null;
  let waitingSince: number | null = null;
  let longest: { from: number; to: number | null; ms: number } | null = null;
  for (const m of msgs) {
    const kind = kindOf(m);
    if (!kind) continue;
    const t = Date.parse(m.dateAdded);
    const who = input.personName(m.userId);
    const what = channelName(m.messageType);
    if (kind === "note") {
      evs.push({ t, line: `Note by ${who ?? "someone"}: "${snippet(m.body)}"` });
      continue;
    }
    if (kind === "call") {
      const secs = m.meta?.call?.duration ?? 0;
      const dir = m.direction === "inbound" ? "Call from the lead" : `Call by ${who ?? "unknown"}`;
      evs.push({ t, line: `${dir}, ${secs >= CONNECTED_CALL_SECONDS ? `connected ${Math.round(secs / 60) || 1}m` : "not connected"}` });
      if (isHandSent(m)) {
        handSent++;
        if (!firstHandTouch) firstHandTouch = { at: m.dateAdded, by: who, after: duration(t - created) };
      }
      if (m.direction === "inbound") inbound++;
      if (isHandSent(m) && waitingSince !== null && secs >= CONNECTED_CALL_SECONDS) {
        const ms = t - waitingSince;
        if (!longest || ms > longest.ms) longest = { from: waitingSince, to: t, ms };
        waitingSince = null;
      }
      continue;
    }
    if (m.direction === "inbound") {
      inbound++;
      evs.push({ t, line: `Lead ${what} in: "${snippet(m.body)}"` });
      if (waitingSince === null) waitingSince = t;
    } else if (isAutomated(m)) {
      automated++;
      evs.push({ t, line: "", auto: kind });
    } else {
      handSent++;
      evs.push({ t, line: `${who ?? "Unattributed"} ${what} out: "${snippet(m.body)}"` });
      if (!firstHandTouch && m.userId) firstHandTouch = { at: m.dateAdded, by: who, after: duration(t - created) };
      if (waitingSince !== null) {
        const ms = t - waitingSince;
        if (!longest || ms > longest.ms) longest = { from: waitingSince, to: t, ms };
        waitingSince = null;
      }
    }
  }
  if (waitingSince !== null) {
    const ms = now - waitingSince;
    if (!longest || ms > longest.ms) longest = { from: waitingSince, to: null, ms };
  }
  for (const a of input.appointments) {
    evs.push({ t: Date.parse(a.startTime), line: `Appointment: ${a.calendar}${a.assignedTo ? ` with ${a.assignedTo}` : ""}, ${a.status}` });
  }
  evs.sort((a, b) => a.t - b.t);

  // Fold consecutive automated messages into one line
  const folded: { t: number; line: string }[] = [];
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i]!;
    if (!e.auto) {
      folded.push(e);
      continue;
    }
    let j = i;
    const kinds = new Map<Kind, number>();
    while (j < evs.length && evs[j]!.auto) {
      kinds.set(evs[j]!.auto!, (kinds.get(evs[j]!.auto!) ?? 0) + 1);
      j++;
    }
    const last = evs[j - 1]!;
    const what = [...kinds].map(([k, n]) => plural(n, `automated ${k === "social" ? "social message" : k}`)).join(", ");
    const span = ptDay(e.t) === ptDay(last.t) ? "" : ` (through ${ptStamp(last.t)})`;
    folded.push({ t: e.t, line: `${what}${span}` });
    i = j - 1;
  }
  let lines = folded.map((e) => `${ptStamp(e.t)}  ${e.line}`);
  if (lines.length > MAX_STORY_LINES) {
    const head = lines.slice(0, 10);
    const tail = lines.slice(-(MAX_STORY_LINES - 11));
    lines = [...head, `… ${lines.length - head.length - tail.length} events in between …`, ...tail];
  }
  return {
    lines,
    firstHandTouch,
    longestWait: longest
      ? { from: new Date(longest.from).toISOString(), to: longest.to ? new Date(longest.to).toISOString() : null, length: duration(longest.ms) }
      : null,
    handSent,
    automated,
    inbound,
  };
}
