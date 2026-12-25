/**
 * What changed about the members between two days of the daily record. Pure: no network, no database
 * (changes.test.ts). The record is one row per member per day (table `retention_member_snapshot`).
 */

import type { PaymentRow } from "~/app/save-calls/types";
import type { MemberStanding } from "../at-risk";

/** One member on one day, as it is saved. Null is what nobody could tell that day, never "it is gone". */
export interface MemberDay {
  memberId: string;
  name: string;
  plan: string | null;
  planPrice: string | null; // "$148/mo"
  nextCharge: string | null;
  owed: number;
  cardStatus: string | null;
  signupIncomplete: boolean | null;
  monthlyRevenue: number;
  lastClass: string | null;
  daysGone: number;
  atRisk: boolean;
  pt: boolean;
  excluded: boolean;
}

/**
 * The day's rows, from the billing list and the at-risk count. Both come from the same live member
 * list; someone on only one of them joined or left in the minutes between, and is there next hour.
 */
export function memberDays(billing: PaymentRow[], standing: Map<string, MemberStanding>): MemberDay[] {
  return billing.flatMap((m) => {
    const s = standing.get(m.memberId);
    if (!s) return [];
    return [
      {
        memberId: m.memberId,
        name: m.name,
        plan: m.plan || null,
        planPrice: m.planPrice,
        nextCharge: /^\d{4}-\d{2}-\d{2}/.exec(m.nextCharge)?.[0] ?? null,
        owed: m.owed,
        cardStatus: m.cardStatus === "unknown" ? null : m.cardStatus,
        signupIncomplete: m.plansUnread ? null : !!m.signupIncomplete,
        monthlyRevenue: s.monthlyRevenue,
        lastClass: s.lastAttendance,
        daysGone: s.daysGone,
        atRisk: s.atRisk,
        pt: s.pt,
        excluded: s.excluded,
      },
    ];
  });
}

export interface RecordedDay {
  day: string;
  members: Map<string, MemberDay>;
}

export const CHANGES = {
  joined: "Joined",
  left: "Left",
  plan: "Plan changed",
  price: "Price changed",
  next_charge: "Next charge moved",
  owed: "Balance",
  card: "Card on file",
  signup: "Sign-up in GymMaster",
  at_risk_on: "Now on the at-risk list",
  at_risk_off: "Off the at-risk list",
} as const;
export type ChangeKind = keyof typeof CHANGES;

export interface MemberChange {
  kind: ChangeKind;
  memberId: string;
  name: string;
  /** The day it became what it is now */
  day: string;
  detail: string;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const said = (v: string | null) => v ?? "none";
/** Below zero is money they have with us: a credit */
const balance = (owed: number) => (owed > 0 ? `owes ${money(owed)}` : owed < 0 ? `${money(-owed)} in credit` : "paid up");
const balanceBefore = (owed: number, owesStill: boolean) => (owed > 0 ? `, ${owesStill ? "was" : "owed"} ${money(owed)}` : owed < 0 ? `, had ${money(-owed)} in credit` : "");
const CARD: Record<string, string> = { ok: "a working card", wallet: "a wallet card", expired: "an expired card", none: "no card" };

/** Things that can change while someone is a member */
const ASPECTS: { kind: ChangeKind; of: (m: MemberDay) => string | number | boolean | null; detail: (a: MemberDay, b: MemberDay) => string }[] = [
  { kind: "plan", of: (m) => m.plan, detail: (a, b) => `${said(a.plan)} → ${said(b.plan)}` },
  { kind: "price", of: (m) => m.planPrice, detail: (a, b) => `${said(a.planPrice)} → ${said(b.planPrice)}` },
  { kind: "owed", of: (m) => m.owed, detail: (a, b) => balance(b.owed) + balanceBefore(a.owed, b.owed > 0) },
  { kind: "card", of: (m) => m.cardStatus, detail: (a, b) => `${CARD[a.cardStatus ?? ""] ?? said(a.cardStatus)} → ${CARD[b.cardStatus ?? ""] ?? said(b.cardStatus)}` },
  { kind: "signup", of: (m) => m.signupIncomplete, detail: (_, b) => (b.signupIncomplete ? "not finished: no card is charged until it is" : "finished") },
];

/** The first of the unbroken run of days, up to the last of these, on which it was so */
function since<D>(days: D[], so: (d: D) => boolean): D {
  let i = days.length - 1;
  while (i > 0 && so(days[i - 1]!)) i--;
  return days[i]!;
}

/**
 * From the first of these days to the last. In between only says when: what came and went again isn't
 * a change. A day on which something couldn't be read is passed over, at either end too.
 */
export function changesBetween(days: RecordedDay[]): MemberChange[] {
  const [first, last] = [days[0], days.at(-1)];
  if (!first || !last || first === last) return [];
  const out: MemberChange[] = [];

  for (const id of new Set([...first.members.keys(), ...last.members.keys()])) {
    const theirs = days.flatMap(({ day, members }) => (members.has(id) ? [{ day, m: members.get(id)! }] : []));
    const latest = theirs.at(-1)!.m;
    const add = (kind: ChangeKind, day: string, detail: string) => out.push({ kind, memberId: id, name: latest.name, day, detail });
    const plan = [latest.plan, latest.planPrice].filter(Boolean).join(", ") || "plan not known";

    const [a, b] = [first.members.get(id), last.members.get(id)];
    if (!a) {
      add("joined", since(days, (d) => d.members.has(id)).day, plan);
      continue;
    }
    if (!b) {
      add("left", since(days, (d) => !d.members.has(id)).day, `had ${plan}${latest.atRisk ? `; was on the at-risk list, ${latest.daysGone} days gone` : ""}`);
      continue;
    }

    for (const { kind, of, detail } of ASPECTS) {
      const known = theirs.filter((d) => of(d.m) !== null);
      const [was, is] = [known[0], known.at(-1)];
      if (was && is && of(was.m) !== of(is.m)) add(kind, since(known, (d) => of(d.m) === of(is.m)).day, detail(was.m, is.m));
    }

    // A next charge moves on by itself once its day has come. Before that, somebody moved it.
    const charges = theirs.flatMap(({ day, m }) => (m.nextCharge ? [{ day, on: m.nextCharge }] : []));
    charges.forEach(({ day, on }, i) => {
      const before = charges[i - 1]?.on ?? on;
      if (before !== on && before > day) add("next_charge", day, `${before} → ${on}`);
    });

    if (a.atRisk !== b.atRisk) {
      const { day, m } = since(theirs, (d) => d.m.atRisk === b.atRisk); // what took them off is what was new that day, not what came after
      if (b.atRisk) add("at_risk_on", day, `now ${b.daysGone} days gone${b.lastClass ? `, last class ${b.lastClass}` : ""}`);
      else add("at_risk_off", day, m.lastClass && m.lastClass > (a.lastClass ?? "") ? `class on ${m.lastClass}` : m.excluded && !a.excluded ? "taken off by a founder" : m.pt && !a.pt ? "a PT client now" : "no longer counted as gone");
    }
  }
  const order = Object.keys(CHANGES);
  return out.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || y.day.localeCompare(x.day) || x.name.localeCompare(y.name));
}
