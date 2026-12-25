/** Made-up leads for the tests: what happened to them, in Pacific time ("12-21 09:30", or "2027-01-04 09:30") */

import type { SavedLog, Touch, Visit } from "../lead-record/facts";
import type { LeadRow } from "../lead-record/store";
import { EMPTY_BESIDE, EMPTY_LOG, standing } from "../lead-record/facts";
import { ptDay } from "../kilo-leads-core";

export function at(when: string): string {
  const full = when.length > 11 ? when : `2026-${when}`;
  const summer = full > "2026-03-08 02" && full < "2026-11-01 02";
  return new Date(`${full.replace(" ", "T")}:00${summer ? "-07:00" : "-08:00"}`).toISOString();
}

export const them = (when: string, how = "text", more: Partial<Touch> = {}): Touch => ({ at: at(when), by: "them", how, asks: "yes", ...more });
export const us = (when: string, how = "text"): Touch => ({ at: at(when), by: "us", how });
/** Our call: nobody picked up, unless `spoke` */
export const call = (when: string, spoke = false): Touch => ({ ...us(when, "call"), ...(spoke && { spoke: true as const }) });
export const visit = (when: string, result: Visit["result"], more: Partial<Visit> = {}): Visit => ({ at: at(when), what: "Small Group Trial Class", result, bookedAt: null, settledAt: null, ...more });

let made = 0;
export function lead(cameIn: string, over: Partial<Omit<LeadRow, "log">> & { touches?: Touch[]; visits?: Visit[]; log?: Partial<SavedLog> } = {}): LeadRow {
  const n = ++made;
  const { touches = [], visits = [], log, ...row } = over;
  const theirs = touches.filter((t) => t.by === "them");
  const wrote = theirs.filter((t) => t.how !== "call");
  const first = (of: Touch[]) => (of[0] ? new Date(of[0].at) : null);
  const last = touches.at(-1);
  const day = (v?: Visit) => (v ? ptDay(v.at) : null);
  return {
    id: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`, businessId: "b", kiloId: `k${n}`, name: `Lead ${n}`, cameInAt: new Date(at(cameIn)), loaded: false, leftOut: null, source: "Website", sourceFrom: "kilo",
    wants: null, owner: "Sam", card: "New Lead", cardStatus: "open", reachedOutAt: first(touches.filter((t) => t.by === "us")), reachedOutBy: null, talkedAt: first(touches.filter((t) => t.by === "them" || t.spoke)),
    bookedOn: day(visits[0]), showedOn: day(visits.find((v) => v.result === "came")), joinedOn: null, joinedPlan: null, listed: null, noShowOn: null, nextVisitOn: day(visits.find((v) => v.result === "ahead")), unmarkedOn: null,
    lastWordAt: last ? new Date(last.at) : null, lastWordBy: last?.by ?? null, optedOut: false, memberId: null, matchedBy: null, seen: "1", checkedAt: new Date(at("12-24 12:00")), ...row,
    log: { ...EMPTY_LOG, ...EMPTY_BESIDE, canCall: true, hadCard: true, conversationId: `c${n}`, touches, visits, ...standing(touches), firstBy: touches[0]?.by ?? null, theirMessages: wrote.length, theirLastAt: wrote.at(-1)?.at ?? null, ...log },
  };
}
