/** For the tests: made-up members, and messages as Kilo sends them. */

import type { KiloMessage } from "../kilo-leads-core";
import type { MemberFacts, MemberPick, Said } from "./facts";
import { ptInstant } from "../kilo-leads-core";
import { NO_TALK } from "./facts";

/** "12-28 09:15", Pacific, of 2026 */
export const at = (when: string) => new Date(ptInstant(`2026-${when.slice(0, 5)}`, Number(when.slice(6, 8))) + Number(when.slice(9) || 0) * 60_000).toISOString();

export const member = (memberId: string, name: string, more: Partial<MemberFacts> = {}): MemberFacts => ({
  memberId, name, plan: "Unlimited Classes", price: "$120.00 billed 28 days", since: "2026-08-03", startsOn: null, signupUnfinished: false, hold: null, newSince: null, quiet: null, owes: null, flag: more.owes ? "owes" : null, cardFailed: null,
  paysFor: [], paidBy: null, habit: null, booked: [], talk: NO_TALK, tasks: [], notes: [], asLead: null, pickedOn: [], url: `https://kilo.example/${memberId}`, ...more,
});
export const owing = (total: number, date = "2026-12-03") => ({ total, charges: [{ date, what: "Unlimited Classes", amount: total }] });
export const says = (by: Said["by"], when: string, text: string, more: Partial<Said> = {}): Said => ({ at: at(when), by, who: by === "us" ? "Sam" : null, how: "text", text, ...more });
export const talk = (...said: Said[]) => ({ ...NO_TALK, said });
export const pick = (more: Partial<MemberPick> = {}): MemberPick => ({ memberId: "1", name: "Ada Away", place: 1, reason: "come_back", line: "3 weeks quiet", why: "Strong habit, never this long away", pickedAt: new Date(at("12-28 09:00")), ...more });

let n = 0;
export const kiloText = (direction: "inbound" | "outbound", when: string, body: string, more: Partial<KiloMessage> = {}): KiloMessage =>
  ({ id: `m${++n}`, direction, dateAdded: at(when), body, messageType: "TYPE_SMS", ...(direction === "outbound" && { userId: "u-sam" }), ...more }) as KiloMessage;
export const nameOf = (id?: string | null) => (id === "u-sam" ? "Sam" : null);
