/**
 * Where Kilo says something else than what happened, or says nothing: what to put right there, with the
 * person who has the lead. Worked out from the lead record; no network (tests in record.test.ts).
 * It is a list of cards to fix, never a score of who keeps theirs tidy.
 */

import type { LeadRow, Reading } from "./store";
import { ptDate, ptDay } from "../kilo-leads-core";
import { cardSays, UNKNOWN_CALLER } from "./facts";
import { leftOutBecause, logOf, NO_OWNER } from "./funnel";

/** In the order they matter: a wrong card spoils the reports, a missing note only leaves a gap */
export const FIXES = {
  joined_not_won: "Joined, but the card isn't on Won",
  won_not_paid: "Card says Won, but no membership payment found in GymMaster",
  showed_not_marked: "Came in, but the card never said so",
  booked_not_marked: "Booked a visit, but the card never said so",
  visit_not_marked: "A past appointment nobody marked as showed or no-show",
  call_to_return: "They called, and nobody has got back to them",
  no_card: "No sales card",
  no_owner: "Nobody has the lead",
  no_source: "No source filled in",
} as const;
export type FixKind = keyof typeof FIXES;

export interface Fix {
  kind: FixKind;
  kiloId: string;
  name: string;
  owner: string | null;
  cameIn: string; // YYYY-MM-DD
  /** What to put in Kilo, and why */
  detail: string;
}

const day = (d: string) => ptDate(`${d}T20:00:00Z`);

export function fixesFor(l: LeadRow, reading?: Reading): Fix[] {
  const log = logOf(l);
  const out: Fix[] = [];
  const add = (kind: FixKind, detail: string) => out.push({ kind, kiloId: l.kiloId, name: l.name, owner: l.owner, cameIn: ptDay(l.cameInAt), detail });
  const missedCall = log.missedCallAt && !l.optedOut ? `called ${ptDate(log.missedCallAt)}` : null;

  // Someone who only ever rang isn't a lead yet, but the call is still to be returned
  if (l.leftOut === UNKNOWN_CALLER && missedCall) add("call_to_return", `${missedCall}, no name in Kilo`);
  if (leftOutBecause(l, reading)) return out;

  const card = l.card ? `on ${l.card} (${l.cardStatus ?? "open"})` : null;
  const now = cardSays(l.card, l.cardStatus);
  const ever = { booked: now.booked || !!log.cardBookedAt, showed: now.showed || !!log.cardShowedAt };
  if (l.joinedOn) {
    if (card && !now.won) add("joined_not_won", `joined ${day(l.joinedOn)}; the card is ${card}`);
  } else if (now.won) add("won_not_paid", `the card is ${card}; ${l.memberId ? `in GymMaster they are #${l.memberId}` : "nobody in GymMaster has their number, email or full name"}`);
  else if (l.showedOn) {
    if (card && !ever.showed) add("showed_not_marked", `came ${day(l.showedOn)}; the card is ${card}`);
  } else if (l.bookedOn && card && !ever.booked) add("booked_not_marked", `booked ${day(l.bookedOn)}; the card is ${card}`);

  if (l.unmarkedOn) add("visit_not_marked", `appointment on ${day(l.unmarkedOn)}`);
  if (missedCall) add("call_to_return", missedCall);
  // People from an old list are left alone: nobody works them card by card
  if (l.loaded) return out;
  if (!l.card) add("no_card", `${log.hadCard ? "they had one and it was deleted" : "they never had one"}${l.owner ? "" : ", and nobody has the lead"}`);
  else if (!l.owner) add("no_owner", "no owner on the card or the contact");
  if (l.sourceFrom !== "kilo") add("no_source", l.sourceFrom === "none" ? "nothing says where they came from: ask them" : `probably "${l.source}", ${l.sourceFrom === "form" ? "from their own answer on the form" : "from how they first got in touch"}`);
  return out;
}

export function fixList(leads: LeadRow[], readings: Map<string, Reading>, owner?: string): Fix[] {
  const order = Object.keys(FIXES);
  return leads
    .flatMap((l) => fixesFor(l, readings.get(l.id)))
    .filter((f) => !owner || (f.owner ?? NO_OWNER) === owner)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.cameIn.localeCompare(a.cameIn) || a.name.localeCompare(b.name));
}
