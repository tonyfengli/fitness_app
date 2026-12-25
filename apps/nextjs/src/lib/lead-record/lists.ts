/**
 * The lead record next to the member lists the founders finalize each month (KPI Overview). Those lists
 * are checked by hand, so the two have to agree: every new member either came in as a lead or never was
 * one, and a lead who joined is on the list. Matched by GymMaster number. No network; tests in
 * record.test.ts.
 */

import type { LeadRow, Reading } from "./store";
import { ptDay } from "../kilo-leads-core";
import { leftOutBecause } from "./funnel";

/** One finalized month */
export interface ListMonth {
  month: string; // "2026-11"
  /** On the list at the end of it */
  members: Set<string>;
  /** New that month, as the Overview counts them */
  joined: { memberId: string; name: string }[];
}

export interface ListCheck {
  months: {
    month: string;
    newMembers: number;
    leads: number;
    oldList: number;
    /** New members who weren't a lead, and what they were */
    others: { memberId: string; name: string; why: string }[];
  }[];
  /** Leads who paid for a membership in a finalized month and have never been on a list */
  notListed: { memberId: string; name: string; joinedOn: string }[];
}

/** The finalized months each member was on the list, oldest first */
export function monthsListed(lists: ListMonth[]): Map<string, string[]> {
  const listed = new Map<string, string[]>();
  for (const { month, members } of lists) for (const id of members) listed.set(id, [...(listed.get(id) ?? []), month]);
  return listed;
}

export function checkLists(all: LeadRow[], readings: Map<string, Reading>, lists: ListMonth[], between: { from?: string; to?: string } = {}): ListCheck {
  const whyNot = (l: LeadRow) => leftOutBecause(l, readings.get(l.id));
  // One member can have two contacts: the one that counts as a lead speaks for them
  const rank = (l: LeadRow) => (whyNot(l) ? 2 : l.loaded ? 1 : 0);
  const contact = new Map<string, LeadRow>();
  for (const l of [...all].sort((a, b) => rank(a) - rank(b))) if (l.memberId && !contact.has(l.memberId)) contact.set(l.memberId, l);
  const begin = all.map((l) => ptDay(l.cameInAt).slice(0, 7)).sort()[0];
  const listed = monthsListed(lists);
  const asked = (month: string) => (!between.from || month >= between.from) && (!between.to || month <= between.to);
  const shown = lists.filter((m) => begin && m.month >= begin && asked(m.month));
  const last = lists.at(-1)?.month;

  return {
    months: shown.map(({ month, joined }) => {
      const ranks = joined.map((m) => (contact.has(m.memberId) ? rank(contact.get(m.memberId)!) : 2));
      const why = (memberId: string) => {
        const as = contact.get(memberId);
        return (listed.get(memberId)?.[0] ?? month) < month ? "a member before" : as ? whyNot(as)! : "no matching contact in Kilo";
      };
      return {
        month,
        newMembers: joined.length,
        leads: ranks.filter((r) => r === 0).length,
        oldList: ranks.filter((r) => r === 1).length,
        others: joined.filter((_, i) => ranks[i] === 2).map((m) => ({ ...m, why: why(m.memberId) })),
      };
    }),
    notListed: all
      .filter((l) => l.joinedOn && l.memberId && !whyNot(l) && last && l.joinedOn.slice(0, 7) <= last && asked(l.joinedOn.slice(0, 7)) && !listed.has(l.memberId) && l.listed !== "now")
      .map((l) => ({ memberId: l.memberId!, name: l.name, joinedOn: l.joinedOn! })),
  };
}
