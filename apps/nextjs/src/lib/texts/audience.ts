/**
 * Who a text goes to. A group is put together from filters, so a new idea ("open gym members who joined this
 * month, but nobody who owes") needs no new code: all of a group's filters have to fit, a filter with several
 * values fits any of them, and several groups together are everybody in any of them.
 *
 * A filter that names something the gym doesn't have (a column, a tag), or that doesn't exist, is an error,
 * never an empty or a bigger group. Whoever a filter can't be told for (their card couldn't be checked) is
 * named and left out, never guessed about. Days are whole days in Pacific time, so a list can't change by the
 * minute between showing it and sending to it. No network; tests in audience.test.ts. Where the facts come
 * from: people.ts.
 */

import { z } from "zod/v4";

import { AskError } from "../mcp/gym-mcp";
import { addDays, ptDay } from "../kilo-leads-core";

export interface Person {
  /** Kilo's contact id; null for a current member Kilo doesn't have */
  kiloId: string | null;
  /** Every contact in Kilo that is them, this one included */
  contacts: string[];
  name: string;
  /** "other": in Kilo, and neither a lead nor a member (`aside` says what) */
  kind: "team" | "member" | "former_member" | "lead" | "other";
  aside: string | null;
  firstName: string | null;
  /** "+17145550101"; null when Kilo has none a text can go to */
  phone: string | null;
  /** Why they get no texts, whoever asks: they, or somebody in Kilo, switched them off */
  textsOff: string | null;
  /** They told us they aren't interested, and haven't asked for anything since */
  saidNo: boolean;
  /** Something was said since the hourly job, and Kilo wouldn't show it just now */
  talkUnread: boolean;
  tags: string[];
  owner: string | null;
  source: string | null;
  wants: string | null;
  cameInOn: string | null;
  /** The column their open card is in on the sales board, now */
  column: string | null;
  /** The contact that card is on: somebody who is in Kilo twice may have it on the other one */
  cardOn: string | null;
  card: string | null;
  /** Their appointments still to come, soonest first */
  upcoming: string[];
  visits: { day: string; result: string }[];
  /** Since what day something of theirs waits for an answer from a person */
  waitingSince: string | null;
  lastWord: { day: string; by: string } | null;
  /** Of a current member. Null: not known, or not looked up because nobody asked. */
  plan: Plan | null;
  atRisk: boolean | null;
  joinedOn: string | null;
  daysSinceClass: number | null;
  /** On the payments list, by the one rule for it (lib/payments/rules.ts) */
  owes: boolean | null;
  /** And their card was refused */
  paymentFailed: boolean | null;
  /** Nothing is unpaid, and they are being charged. During a hold something can be, and nobody asks for it: neither of the two. */
  paidUp: boolean | null;
  /** Their name on the member list, when Kilo has another one: it may be the phone of somebody in the family */
  listedAs: string | null;
}

export const PLANS = { open_gym: "Open Gym", unlimited_classes: "Unlimited Classes", limited_classes: "Limited Classes", personal_training: "Personal Training" } as const;
export type Plan = keyof typeof PLANS;
/** What kind of plan it is, by the name it has in GymMaster ("Founders Special - Unlimited Classes") */
export function planIn(name: string | null | undefined): Plan | null {
  const plan = name ?? "";
  if (/open gym/i.test(plan)) return "open_gym";
  if (/one on one|personal training|\bpt\b/i.test(plan)) return "personal_training";
  if (/unlimited/i.test(plan)) return "unlimited_classes";
  return /limited|class/i.test(plan) ? "limited_classes" : null;
}

const oneOf = <const T extends readonly [string, ...string[]]>(values: T) => z.array(z.enum(values)).min(1).optional();
const words = () => z.array(z.string().min(1).max(80)).min(1).max(20).optional();
const day = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const days = () => z.number().int().min(0).max(1000).optional();

const FILTER = {
  status: oneOf(["current_member", "at_risk", "former_member", "lead", "team"]).describe("current_member = the gym's current clients. at_risk = those of them on the at-risk list. former_member = left. lead = showed interest and hasn't joined. team = the founders"),
  column: words().describe("The column their open card is in on the sales board: 'Day 1', 'Needs human', 'Booking confirmed'"),
  card: oneOf(["open", "won", "lost", "abandoned"]).describe("How their sales card stands"),
  tags: words().describe("Has any of these tags in Kilo"),
  owner: words().describe("Who has them in Kilo, by first name. 'nobody' = no one"),
  source: words().describe("Where they came from: 'Instagram', 'Referral', 'Website'"),
  interested_in: oneOf(["classes", "open_gym", "personal_training"]).describe("What a lead asked about"),
  plan: oneOf(["open_gym", "unlimited_classes", "limited_classes", "personal_training"]).describe("A current member's plan"),
  payment: oneOf(["owing", "failed", "paid_up"]).describe("Of current members, by the same rule as the payments list. owing = a bill of theirs isn't paid. failed = the same, and their card was refused. paid_up = nothing is unpaid"),
  appointment: oneOf(["upcoming", "showed", "no_show", "cancelled"]).describe("upcoming = still to come in Kilo's calendar. The others: how a visit went. With appointment_from and _to: only on those days"),
  appointment_from: day(),
  appointment_to: day(),
  came_in_from: day().describe("The day they first showed interest, YYYY-MM-DD"),
  came_in_to: day(),
  joined_from: day().describe("The day they first joined, YYYY-MM-DD: somebody who left and came back keeps their first one. Without whoever left since, unless status says former_member. New members this month: from its first day"),
  joined_to: day(),
  days_since_class_min: days().describe("Current members whose last class was at least this many days ago"),
  days_since_class_max: days(),
  waiting_days: days().describe("They wrote or rang, and nobody has got back to them for at least this many days. 0 = anyone waiting"),
  last_word_from: oneOf(["them", "us"]).describe("Who wrote or called last, automatic texts aside"),
  quiet_days: days().describe("No message or call by either side for at least this many days, automatic texts aside"),
};
/** The same without the explanations, so the assistant reads them once */
const BARE = Object.fromEntries(Object.entries(FILTER).map(([name, type]) => [name, type.meta({ description: undefined })])) as typeof FILTER;

// Strict: a filter that is spelled wrong would otherwise be dropped, and the group would be bigger than asked for
const GROUP = z.strictObject({ ...FILTER, not: z.strictObject(BARE).optional().describe("Leaves out whoever fits ANY ONE of these. The same filters as above") });
export type Filter = z.infer<z.ZodObject<typeof FILTER>>;
export type Group = z.infer<typeof GROUP>;
export const GROUPS = z
  .array(GROUP)
  .min(1)
  .max(6)
  .describe("Everybody who fits a description. Inside one group every filter has to fit, and a filter with several values fits any of them. Several groups: everybody in any of them. E.g. current clients: [{status:['current_member']}]. Upcoming appointments: [{appointment:['upcoming']}]. Came to a visit and never joined: [{status:['lead'],appointment:['showed']}]");

/** What there is to pick from */
export interface Known {
  columns: string[];
  tags: string[];
  owners: string[];
  sources: string[];
}

export const NOBODY = "nobody";
const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const MOST_LISTED = 40;
/** The ones that are meant: by their whole name, or when `loose` by words of it. One that doesn't exist is an error. */
function meant(said: string[], there: string[], what: string, loose: boolean): string[] {
  return said.flatMap((s) => {
    const hits = there.filter((t) => (loose ? plain(t).includes(plain(s)) : plain(t) === plain(s)));
    if (hits.length) return hits;
    const close = there.filter((t) => plain(s).trim().split(" ").some((w) => w.length > 2 && plain(t).includes(` ${w} `)));
    const list = close.length ? close : there;
    throw new AskError(`Nobody was picked, and nothing was sent: there is no ${what} called "${s}". There is: ${list.slice(0, MOST_LISTED).join(", ")}${list.length > MOST_LISTED ? ", ..." : ""}.`);
  });
}

interface Rule {
  words: string;
  fits: (p: Person) => boolean;
  /** Why it can't be told for someone, or null when it can */
  unsure?: (p: Person) => string | null;
}
const either = (values: string[]) => [...new Set(values)].map((v) => v.replace(/_/g, " ")).join(" or ");
const within = (on: string | null, from?: string, to?: string) => !!on && (!from || on >= from) && (!to || on <= to);
const span = (from?: string, to?: string) => [from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(" ");

/** Why nobody can say what somebody last wrote */
export const UNREAD = "their last messages couldn't be read just now";
const unread = (p: Person) => (p.talkUnread ? UNREAD : null);

function rulesOf(f: Filter, known: Known, today: string): Rule[] {
  const rules: Rule[] = [];
  const rule = (words: string, fits: Rule["fits"], unsure?: Rule["unsure"]) => rules.push({ words, fits, unsure });
  const ago = (n: number) => addDays(today, -n);

  if (f.status) {
    const is = new Set<string>(f.status);
    rule(either(f.status), (p) => (p.kind === "member" ? is.has("current_member") || (is.has("at_risk") && !!p.atRisk) : is.has(p.kind)));
  }
  if (f.column) {
    const columns = meant(f.column, known.columns, "column on the sales board", true);
    rule(`in ${columns.map((c) => `"${c}"`).join(" or ")}`, (p) => !!p.column && columns.includes(p.column));
  }
  if (f.card) {
    const cards: string[] = f.card;
    rule(`sales card ${either(cards)}`, (p) => !!p.card && cards.includes(p.card));
  }
  if (f.tags) {
    const tags = meant(f.tags, known.tags, "tag in Kilo", false);
    rule(`tagged ${tags.map((t) => `"${t}"`).join(" or ")}`, (p) => p.tags.some((t) => tags.includes(t)));
  }
  if (f.owner) {
    const owners = meant(f.owner, [...known.owners, NOBODY], "one in Kilo", true);
    rule(`with ${either(owners)}`, (p) => owners.includes(p.owner ?? NOBODY));
  }
  if (f.source) {
    const sources = meant(f.source, known.sources, "source", true);
    rule(`from ${sources.join(" or ")}`, (p) => !!p.source && sources.includes(p.source));
  }
  if (f.interested_in) {
    const wants: string[] = f.interested_in;
    rule(`asked about ${either(wants)}`, (p) => !!p.wants && wants.includes(p.wants));
  }
  if (f.plan) {
    const plans = f.plan;
    rule(`on ${either(plans)}`, (p) => p.kind === "member" && !!p.plan && plans.includes(p.plan), (p) => (p.kind === "member" && !p.plan ? "the gym app doesn't know their plan just now" : null));
  }
  if (f.payment) {
    const pay = new Set(f.payment);
    rule(
      `payment ${either(f.payment)}`,
      (p) => p.kind === "member" && ((pay.has("owing") && p.owes === true) || (pay.has("failed") && p.paymentFailed === true) || (pay.has("paid_up") && p.paidUp === true)),
      (p) => (p.kind === "member" && (p.owes === null || (pay.has("failed") && p.paymentFailed === null)) ? "their payments couldn't be checked just now" : null),
    );
  }
  if (f.appointment ?? f.appointment_from ?? f.appointment_to) {
    const asked = f.appointment ?? ["upcoming"];
    const [from, to] = [f.appointment_from, f.appointment_to];
    const results = asked.map((a) => ({ upcoming: "ahead", showed: "came", no_show: "missed", cancelled: "cancelled" })[a]);
    rule(`appointment ${either(asked)} ${span(from, to)}`.trim(), (p) => (asked.includes("upcoming") && p.upcoming.some((at) => within(ptDay(at), from, to))) || p.visits.some((v) => v.result !== "ahead" && results.includes(v.result) && within(v.day, from, to)));
  }
  if (f.came_in_from ?? f.came_in_to) rule(`came in ${span(f.came_in_from, f.came_in_to)}`, (p) => within(p.cameInOn, f.came_in_from, f.came_in_to));
  if (f.joined_from ?? f.joined_to) rule(`joined ${span(f.joined_from, f.joined_to)}`, (p) => within(p.joinedOn, f.joined_from, f.joined_to), (p) => (p.kind === "member" && !p.joinedOn ? "GymMaster doesn't say when they joined" : null));
  if (f.days_since_class_min !== undefined || f.days_since_class_max !== undefined) {
    const [min = 0, max = Infinity] = [f.days_since_class_min, f.days_since_class_max];
    rule(`last class ${min} ${max === Infinity ? "or more" : `to ${max}`} days ago`, (p) => p.kind === "member" && p.daysSinceClass !== null && p.daysSinceClass >= min && p.daysSinceClass <= max, (p) => (p.kind === "member" && p.daysSinceClass === null ? "not in the record of classes yet" : null));
  }
  if (f.waiting_days !== undefined) {
    const since = ago(f.waiting_days);
    rule(`waiting for an answer for ${f.waiting_days}+ days`, (p) => !!p.waitingSince && p.waitingSince <= since, unread);
  }
  if (f.last_word_from) {
    const by: string[] = f.last_word_from;
    rule(`last word from ${either(by)}`, (p) => !!p.lastWord && by.includes(p.lastWord.by), unread);
  }
  if (f.quiet_days !== undefined) {
    const since = ago(f.quiet_days);
    // Without a word so far, it has been quiet since they came in
    rule(`quiet for ${f.quiet_days}+ days`, (p) => (p.lastWord?.day ?? p.cameInOn ?? "") <= since, unread);
  }
  return rules;
}

/** What has to be known about people before these groups can be told apart: the slow parts are only read when they are asked for */
export type Need = "members" | "at_risk" | "payments" | "joined" | "classes" | "appointments";
export function needsOf(groups: Group[]): Set<Need> {
  const needs = new Set<Need>();
  for (const f of groups.flatMap((g): Filter[] => [g, ...(g.not ? [g.not] : [])])) {
    if (f.status ?? f.plan) needs.add("members");
    if (f.status?.includes("at_risk")) needs.add("at_risk");
    if (f.payment) needs.add("members").add("payments");
    if (f.joined_from ?? f.joined_to) needs.add("members").add("joined");
    if (f.days_since_class_min !== undefined || f.days_since_class_max !== undefined) needs.add("members").add("classes");
    if (f.appointment?.includes("upcoming") || (!f.appointment && (f.appointment_from ?? f.appointment_to))) needs.add("appointments");
  }
  return needs;
}

/** People we go after because they went quiet. Any other group gets a greeting or an announcement. */
const isReachingOut = (g: Group) => g.waiting_days !== undefined || g.status?.join() === "at_risk" || (g.days_since_class_min ?? 0) > 0;
/**
 * Whether a text counts as us getting back to someone. To one person by name it does, and to people picked for
 * waiting (`isPicked`: by a group, and not only named beside it). To others we go after (at risk, gone quiet,
 * several by name) it does unless they wait for an answer: this isn't it, and they would be forgotten. A
 * greeting to a group never does.
 */
export function isAnswerTo(p: Person, { groups, named, isPicked }: { groups: Group[]; named: number; isPicked: boolean }): boolean {
  if (groups.length ? isPicked && groups.every((g) => g.waiting_days !== undefined) : named === 1) return true;
  return groups.every(isReachingOut) && !p.waitingSince;
}

/** Someone's appointments to come, with the ones the groups are about first: "everybody who comes on Wednesday" means that one */
export function meantFirst(upcoming: string[], groups: Group[]): string[] {
  const isMeant = (at: string) => groups.some((g) => (g.appointment_from ?? g.appointment_to) && within(ptDay(at), g.appointment_from, g.appointment_to));
  return [...upcoming.filter(isMeant), ...upcoming.filter((at) => !isMeant(at))];
}

/** Who joined when is asked about the gym's members: a welcome shouldn't go to somebody who left since */
const withoutTheGone = (g: Group): Group => (!g.status && (g.joined_from ?? g.joined_to) ? { ...g, not: { ...g.not, status: [...(g.not?.status ?? []), "former_member"] } } : g);

interface Picked {
  picked: Person[];
  /** Who may be in one of the groups, and why that can't be told */
  unsure: Map<Person, string>;
  /** The groups in words */
  words: string;
}
/** Everybody in any of the groups */
export function pick(people: Person[], groups: Group[], known: Known, today: string): Picked {
  const all = groups.map(withoutTheGone).map((g) => {
    const rules = rulesOf(g, known, today);
    const not = g.not ? rulesOf(g.not, known, today) : [];
    if (!rules.length) throw new AskError("Nobody was picked, and nothing was sent: a group needs at least one filter that says who is in it.");
    return { rules, not, team: !!g.status?.includes("team") };
  });
  const picked: Person[] = [];
  const unsure = new Map<Person, string>();
  for (const p of people) {
    const tell = (r: Rule) => r.unsure?.(p) ?? r.fits(p);
    /** In it, or why that can't be told; false when any one filter keeps them out for sure */
    const isIn = all.map((g): boolean | string => {
      if (p.kind === "team" && !g.team) return false;
      const [fits, not] = [g.rules.map(tell), g.not.map(tell)];
      if (fits.includes(false) || not.includes(true)) return false;
      return [...fits, ...not].find((x) => typeof x === "string") ?? true;
    });
    const why = isIn.find((x) => typeof x === "string");
    if (isIn.includes(true)) picked.push(p);
    else if (why) unsure.set(p, why);
  }
  return { picked, unsure, words: all.map((g) => [g.rules.map((r) => r.words).join(", "), ...g.not.map((r) => `not ${r.words}`)].join(", ")).join("; and ") };
}

/** Why no text can go to someone, whoever asks for it */
export const cantText = (p: Person): string | null => (!p.kiloId ? (p.aside ?? "not in Kilo") : (p.textsOff ?? (p.phone ? null : "no phone number in Kilo a text can go to")));
