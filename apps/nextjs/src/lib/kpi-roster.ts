/**
 * KPI member roster: the list of members behind the KPI overview's "Total Members".
 *
 * The overview's count is a running tally, not a single month's paying list:
 * the first month's paying members, then each later month adds new members and
 * removes lost members (cancellations + holds), skipping the KPI page's
 * exclude_from_new / exclude_from_lost overrides, plus anyone marked lost by hand
 * (mark_lost) or counted as new by hand (mark_new) in that month. This rolls the same tally as a
 * member list over finalized snapshots, so Save Calls works off exactly the
 * members the KPI overview counts.
 *
 * Members paid for by someone else (KPI billing links) never show as paying, so
 * they ride along with their payer: on the roster whenever the payer is, from the
 * link's start month.
 */

import { asc, eq } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiBillingLink, KpiMonthlySnapshot, KpiMemberOverride } from "@acme/db/schema";

export interface KpiRosterMember {
  memberId: string;
  name: string;
  revenue: number; // paid in the latest month, else the amount they joined at
  paidBy?: { memberId: string; name: string }; // set when another member pays for them
}

/** How somebody came off the list: counted as lost by the month, marked lost by hand, or left out of the new ones by hand */
export interface OffRoster {
  how: "lost" | "marked_lost" | "left_out";
  month: number;
  year: number;
  name: string;
  /** Corrected by hand in a month that isn't finalized yet */
  isOpen?: true;
}

export interface KpiRoster {
  month: number; // latest finalized month the roster is rolled to
  year: number;
  members: KpiRosterMember[];
  /** Everybody who came off it and isn't back at the end of the last finalized month, by member number */
  off: Map<string, OffRoster>;
  /** Marked lost or left out by hand in a month that isn't finalized yet: `members` still has them, the live list doesn't */
  correctedSince: Map<string, OffRoster>;
  /** Taken off as a hold (not a cancellation) in a finalized month and not back since: the live list keeps them while their plan is live */
  holds: KpiRosterMember[];
}

/**
 * `onMonth` is called after each finalized month is rolled in, with who is on the list at the
 * end of that month: the roster's history (lib/retention-history.ts).
 */
export async function getKpiRoster(onMonth?: (month: number, year: number, members: KpiRosterMember[]) => void): Promise<KpiRoster | null> {
  const [snapshots, overrides, links] = await Promise.all([
    db
      .select()
      .from(KpiMonthlySnapshot)
      .where(eq(KpiMonthlySnapshot.status, "finalized"))
      .orderBy(asc(KpiMonthlySnapshot.year), asc(KpiMonthlySnapshot.month)),
    db.select().from(KpiMemberOverride),
    db.select().from(KpiBillingLink),
  ]);

  if (!snapshots.length) return null;

  const excluded = (month: number, year: number, type: string) =>
    new Set(overrides.filter(o => o.month === month && o.year === year && o.overrideType === type).map(o => o.memberId));

  const roster = new Map<string, KpiRosterMember>();
  const holds = new Map<string, KpiRosterMember>();
  const off = new Map<string, OffRoster>();

  // The name of somebody marked lost by hand is saved as the correction's reason
  const markedName = (id: string, month: number, year: number) => overrides.find(o => o.memberId === id && o.month === month && o.year === year && o.overrideType === "mark_lost")?.reason;
  const takeOff = (id: string, how: OffRoster["how"], { month, year }: { month: number; year: number }, name: string | null) => {
    off.set(id, { how, month, year, name: name ?? roster.get(id)?.name ?? markedName(id, month, year) ?? `Member ${id}` });
  };

  const applyLinks = (month: number, year: number) => {
    for (const link of links) {
      const started = year > link.startYear || (year === link.startYear && month >= link.startMonth);
      const was = roster.get(link.memberId);
      if (started && roster.has(link.paidByMemberId)) {
        roster.set(link.memberId, {
          memberId: link.memberId,
          name: link.memberName,
          revenue: 0, // their membership is in the payer's revenue
          paidBy: { memberId: link.paidByMemberId, name: link.paidByName },
        });
      } else if (was?.paidBy) {
        // They go as their payer went
        if (holds.has(link.paidByMemberId)) holds.set(link.memberId, was);
        else takeOff(link.memberId, "lost", { month, year }, link.memberName);
        roster.delete(link.memberId);
      }
    }
  };

  snapshots.forEach((snapshot, i) => {
    const data = snapshot.data;
    if (i === 0) {
      for (const m of data.payingMembers || []) {
        roster.set(m.memberId, { memberId: m.memberId, name: m.name, revenue: m.revenue });
      }
      const markedLost = excluded(snapshot.month, snapshot.year, "mark_lost");
      for (const id of markedLost) {
        takeOff(id, "marked_lost", snapshot, null);
        roster.delete(id);
      }
      applyLinks(snapshot.month, snapshot.year);
      for (const id of roster.keys()) off.delete(id);
      onMonth?.(snapshot.month, snapshot.year, [...roster.values()].map((m) => ({ ...m })));
      return;
    }
    const excludeFromNew = excluded(snapshot.month, snapshot.year, "exclude_from_new");
    const excludeFromLost = excluded(snapshot.month, snapshot.year, "exclude_from_lost");
    for (const m of data.newMembers || []) {
      if (!excludeFromNew.has(m.memberId)) roster.set(m.memberId, { memberId: m.memberId, name: m.name, revenue: m.revenue });
      else takeOff(m.memberId, "left_out", snapshot, m.name); // unless they are on the list already: see the end of the month
    }
    for (const m of data.lostMembers || []) {
      if (excludeFromLost.has(m.memberId)) continue;
      const was = roster.get(m.memberId);
      if (was && m.type === "hold") holds.set(m.memberId, was);
      else takeOff(m.memberId, "lost", snapshot, m.name);
      roster.delete(m.memberId);
    }
    for (const id of excluded(snapshot.month, snapshot.year, "mark_lost")) {
      takeOff(id, "marked_lost", snapshot, null);
      roster.delete(id);
      holds.delete(id);
    }
    // Counted as new by hand: only if they paid that month
    const addByHand = excluded(snapshot.month, snapshot.year, "mark_new");
    for (const m of data.payingMembers || []) {
      if (addByHand.has(m.memberId) && !roster.has(m.memberId)) roster.set(m.memberId, { memberId: m.memberId, name: m.name, revenue: m.revenue });
    }
    applyLinks(snapshot.month, snapshot.year);
    for (const id of roster.keys()) {
      // on the list, whatever it was before
      holds.delete(id);
      off.delete(id);
    }
    onMonth?.(snapshot.month, snapshot.year, [...roster.values()].map((m) => ({ ...m })));
  });

  // Prefer what each member actually paid in the latest month
  const latest = snapshots[snapshots.length - 1]!;
  for (const m of latest.data.payingMembers || []) {
    const member = roster.get(m.memberId);
    if (member) member.revenue = m.revenue;
  }

  const correctedSince = new Map<string, OffRoster>();
  for (const { memberId, month, year, overrideType: type } of overrides) {
    if (year < latest.year || (year === latest.year && month <= latest.month)) continue;
    const how = type === "mark_lost" ? ("marked_lost" as const) : type === "exclude_from_new" && !roster.has(memberId) ? ("left_out" as const) : null;
    if (how) correctedSince.set(memberId, { how, month, year, name: roster.get(memberId)?.name ?? markedName(memberId, month, year) ?? `Member ${memberId}`, isOpen: true });
  }

  return { month: latest.month, year: latest.year, members: [...roster.values()], off, correctedSince, holds: [...holds.values()] };
}
