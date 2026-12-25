/**
 * Where Kilo says something else than what happened, or says nothing: what to put right there, with the
 * person who has the lead. Worked out from the lead record; no network (tests in record.test.ts).
 * It is a list of cards to fix, never a score of who keeps theirs tidy.
 */

import type { NoteDue } from "../sales-process/notes-due";
import type { LeadRow, Reading } from "./store";
import { ptDate, ptDay } from "../kilo-leads-core";
import { AGREED } from "../sales-process/half-days";
import { closedWithoutReason, laterWithoutTask, neverNoted, noteMissing } from "../sales-process/notes-due";
import { cardSays, UNKNOWN_CALLER } from "./facts";
import { logOf, NO_OWNER, readAsNotALead } from "./funnel";
import { REASONS } from "./notes";

/** In the order they matter: a wrong card spoils the reports, a missing note only leaves a gap */
export const FIXES = {
  joined_not_won: "Joined, but the card isn't on Won",
  won_not_paid: "Card says Won, but no membership payment found in GymMaster",
  showed_not_marked: "Visited, but the card never said so",
  booked_not_marked: "Booked a visit, but the card never said so",
  visit_not_marked: "A past appointment nobody marked as showed or no-show",
  call_to_return: "They called, and nobody has got back to them",
  no_note: "Spoke with us or visited, and nobody wrote a note",
  no_reason: "Closed without a reason, though they had talked to us",
  no_task: "To get back to later, and no task with a day for it",
  not_a_lead: "Read as not a lead: a person decides",
  no_card: "No sales card",
  no_owner: "Nobody has the lead",
  no_source: "No source filled in",
  no_note_yet: `To catch up on: spoke with us or visited before ${ptDate(`${AGREED}T20:00:00Z`)}, still open, and no note at all`,
} as const;
export type FixKind = keyof typeof FIXES;

export interface Fix {
  kind: FixKind;
  kiloId: string;
  name: string;
  owner: string | null;
  cameIn: string; // YYYY-MM-DD
  /** The same for as long as it is the same thing to put right, so whoever watches the list knows what is new */
  key: string;
  /** What to put in Kilo, and why */
  detail: string;
  /** Before the others of its kind */
  first?: true;
}

const day = (d: string) => ptDate(`${d}T20:00:00Z`);
const happened = (n: NoteDue) => `${n.kind === "talk_note" ? "a talk on the phone" : "came in"} ${ptDate(n.from)}`;

export function fixesFor(l: LeadRow, reading?: Reading, now = new Date()): Fix[] {
  const log = logOf(l);
  const out: Fix[] = [];
  const add = (kind: FixKind, detail: string, first = false, about = "") => out.push({ kind, key: [l.kiloId, kind, about].filter(Boolean).join("/"), kiloId: l.kiloId, name: l.name, owner: l.owner, cameIn: ptDay(l.cameInAt), detail, ...(first && { first }) });
  // How their calls ended says who to ring first: whoever got the voicemail may have said what it is about
  const rang = log.touches.filter((t) => t.by === "them" && t.how === "call" && log.missedCallAt && t.at >= log.missedCallAt);
  const voicemail = rang.some((t) => t.ended === "voicemail");
  const short = !voicemail && rang.some((t) => t.ended === "short");
  const missedCall = log.missedCallAt && !l.optedOut ? `called ${rang.length > 1 ? `${rang.length} times since ` : ""}${ptDate(log.missedCallAt)}${voicemail ? ", got our voicemail: listen to it first" : short ? ", somebody picked up and it was over within half a minute" : ""}` : null;

  // Someone who only ever rang isn't a lead yet, but the call is still to be returned
  if (l.leftOut === UNKNOWN_CALLER && missedCall) add("call_to_return", `${missedCall}, no name in Kilo`, voicemail, log.missedCallAt!);
  if (l.leftOut) return out;

  const card = l.card ? `on ${l.card} (${l.cardStatus ?? "open"})` : null;
  const says = cardSays(l.card, l.cardStatus);
  const ever = { booked: says.booked || !!log.cardBookedAt, showed: says.showed || !!log.cardShowedAt };
  if (l.joinedOn) {
    if (card && !says.won) add("joined_not_won", `joined ${day(l.joinedOn)}; the card is ${card}`);
  } else if (says.won) add("won_not_paid", `the card is ${card}; ${l.memberId ? `in GymMaster they are #${l.memberId}` : "nobody in GymMaster has their number, email or full name"}`);
  else if (l.showedOn) {
    if (card && !ever.showed) add("showed_not_marked", `came ${day(l.showedOn)}; the card is ${card}`);
  } else if (l.bookedOn && card && !ever.booked) add("booked_not_marked", `booked ${day(l.bookedOn)}; the card is ${card}`);

  if (l.unmarkedOn) add("visit_not_marked", `appointment on ${day(l.unmarkedOn)}`, false, l.unmarkedOn);
  if (missedCall) add("call_to_return", missedCall, voicemail, log.missedCallAt!);
  if (readAsNotALead(l, reading)) add("not_a_lead", `"${reading!.summary}" If that is right, close the card with the reason "${REASONS.not_a_lead}". Until then they count`);
  // People from an old list are left alone: nobody works them card by card
  if (l.loaded) return out;
  const note = noteMissing(l, now);
  if (note) add("no_note", `${happened(note)}, and no note since`, false, note.from);
  const closed = closedWithoutReason(l, now);
  if (closed) add("no_reason", `closed ${ptDate(closed)}`, false, closed);
  const later = laterWithoutTask(l, now);
  if (later) add("no_task", later.reason ? `closed ${ptDate(later.at)} with "${later.reason}"` : `a note of ${ptDate(later.at)} says there is something still to do`, false, later.at);
  if (!l.card) add("no_card", `${log.hadCard ? "they had one and it was deleted" : "they never had one"}${l.owner ? "" : ", and nobody has the lead"}`);
  else if (!l.owner) add("no_owner", "no owner on the card or the contact");
  if (l.sourceFrom !== "kilo") add("no_source", l.sourceFrom === "none" ? "nothing says where they came from: ask them" : `probably "${l.source}", ${l.sourceFrom === "form" ? "from their own answer on the form" : "from how they first got in touch"}`);
  const never = neverNoted(l, now);
  if (never) add("no_note_yet", `${happened(never)}, and nobody ever wrote a note`);
  return out;
}

export function fixList(leads: LeadRow[], readings: Map<string, Reading>, owner?: string, now = new Date()): Fix[] {
  const order = Object.keys(FIXES);
  return leads
    .flatMap((l) => fixesFor(l, readings.get(l.id), now))
    .filter((f) => !owner || (f.owner ?? NO_OWNER) === owner)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(!!b.first) - Number(!!a.first) || b.cameIn.localeCompare(a.cameIn) || a.name.localeCompare(b.name));
}
