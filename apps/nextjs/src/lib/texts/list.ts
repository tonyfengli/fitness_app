/**
 * Who gets a text, and who doesn't and why. Somebody said by name has to be one person for sure: anything
 * less is asked about, with who it could be. A group is whoever fits it (audience.ts). Nobody is ever added
 * to Kilo here: a new contact there gets a call and a text by itself.
 */

import { createHash } from "node:crypto";

import type { Founder } from "../team/people";
import type { Group, Need, Person } from "./audience";
import type { Crowd } from "./people";
import type { LeftOut } from "./report";
import type { Sending } from "./send";
import type { TextRow } from "./store";
import { phoneKey } from "../kilo";
import { mapLimit } from "../kilo-leads";
import { ptDate, ptDay, ptTime } from "../kilo-leads-core";
import { AskError } from "../mcp/gym-mcp";
import { firstName, founderNamed } from "../team/people";
import { cantText, isAnswerTo, meantFirst, needsOf, pick, PLANS, UNREAD } from "./audience";
import { single } from "./report";
import { DOUBT_MS, mayHaveGone } from "./store";
import { blanksIn, dayInWords, fillIn, plainName, timeInWords } from "./words";

export const hashOf = (words: string) => createHash("sha256").update(words.replace(/\s+/g, " ").trim()).digest("hex");
export const last4 = (phone: string) => `number ending ${phone.slice(-4)}`;

const KIND = { team: "team", member: "member", former_member: "former member", lead: "lead", other: null } as const;
/** Who someone is, for whoever has to say yes: 'lead, card in "Day 2", appointment Mon, Jan 4, 5:00 PM' */
export function about(p: Person): string {
  const [next] = p.upcoming;
  return [KIND[p.kind] ?? p.aside, p.kind === "member" && p.plan && PLANS[p.plan], p.listedAs && `on the member list as "${p.listedAs}"`, p.column && `card in "${p.column}"`, next && `appointment ${ptDate(next)}, ${ptTime(next)}`].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------------------
// Somebody by name

/** Each word that was said is one of the name's, in the same order; a single letter stands for a word: "robin v". A part of a word fits nobody: "chris lee" isn't Chris Leeds. */
function fitsName(said: string, name: string): boolean {
  let left = plainName(name).split(" ");
  return plainName(said).split(" ").every((w) => {
    const found = left.findIndex((n) => (w.length === 1 ? n.startsWith(w) : n === w));
    left = left.slice(found + 1);
    return found >= 0;
  });
}
const isName = (said: string, p: Person) => plainName(p.name) === plainName(said);
/** Those with exactly that name, else those it could be. One word is never a whole name: "chris" is a contact who has only that, and Chris Leeds. */
function called(said: string, people: Person[]): Person[] {
  const name = plainName(said);
  if (!name) return [];
  const whole = name.includes(" ") ? people.filter((p) => isName(said, p)) : [];
  return whole.length ? whole : people.filter((p) => fitsName(said, p.name));
}

const MOST_NAMED = 8;
const listed = (people: Person[]) => people.map((p) => `- ${p.name}: ${about(p) || "in Kilo"}, ${p.phone ? last4(p.phone) : "no phone number"}. Kilo id ${p.kiloId}`).join("\n");
const nothingSent = (why: string) => new AskError(`Nothing was sent: ${why}`);

export interface Asker {
  all: Founder[];
  /** The founder the assistant works for */
  me: Founder;
}

const isMe = (said: string) => /^(me|myself)$/i.test(said.trim());

interface Meant {
  /** By their Kilo id or phone number: nothing to guess */
  exactly?: Person[];
  phone?: string;
  founder?: Founder;
  /** That founder's own contacts, known by their email address or phone number: a name can be anybody's */
  own: Person[];
  /** Everybody the words could be */
  fits: Person[];
}
function meantBy(asked: string, people: Person[], { teamBy }: Crowd, { all, me }: Asker): Meant {
  const phone = /^[\d\s().+-]+$/.test(asked) ? phoneKey(asked) : null;
  const exactly = people.filter((p) => (phone ? phoneKey(p.phone) === phone : p.kiloId === asked));
  if (phone !== null || exactly.length) return { exactly, ...(phone && { phone }), own: [], fits: exactly };
  const founder = isMe(asked) ? me : founderNamed(all, asked);
  const own = founder ? people.filter((p) => p.kiloId && teamBy.get(p.kiloId) === founder.userId) : [];
  return { founder, own, fits: isMe(asked) ? own : called(asked, people) };
}

function theOne(said: string, crowd: Crowd, as: Asker): Person {
  const people = crowd.people.filter((p) => p.kiloId);
  const asked = said.trim();
  const { exactly, phone, founder, own, fits: named } = meantBy(asked, people, crowd, as);
  if (exactly) {
    const only = single(exactly);
    if (only) return only;
    throw nothingSent(`${exactly.length ? "several contacts in Kilo have" : "no contact in Kilo has"} the number ending ${phone?.slice(-4)}. This never adds anyone to Kilo.`);
  }

  let fits = named;
  if (founder) {
    const others = fits.filter((p) => !own.includes(p));
    if (!own.length) {
      const same = others.filter((p) => isName(asked, p));
      throw nothingSent(`${firstName(founder)} from the team isn't in Kilo under their own number or email address, and this never adds anyone.${same.length ? ` If they mean this contact, use its Kilo id:\n${listed(same)}` : ""}`);
    }
    const only = single(own) ?? single(own.filter((p) => p.phone));
    if (only && (founder === as.me || plainName(asked).includes(" ") || !others.length)) return only;
    fits = [...own, ...others];
  } else {
    // One person, or the same name twice and only one of them has a phone number at all
    const only = single(fits) ?? (fits.every((p) => isName(asked, p)) ? single(fits.filter((p) => p.phone)) : undefined);
    if (only) return only;
  }
  if (!fits.length) {
    const words = plainName(asked).split(" ").filter((w) => w.length > 2);
    const close = people.filter((p) => plainName(p.name).split(" ").some((n) => words.some((w) => n.startsWith(w) || (n.length > 2 && w.startsWith(n))))).slice(0, MOST_NAMED);
    throw nothingSent(`nobody in Kilo is called "${asked}", and this never adds anyone.${close.length ? ` Ask whether they mean one of these:\n${listed(close)}` : " Check the spelling, or add them in Kilo first."}`);
  }
  if (fits.length > MOST_NAMED) throw nothingSent(`${fits.length} people in Kilo fit "${asked}". Ask for the full name or the phone number.`);
  throw nothingSent(`it isn't clear who "${asked}" is. Ask which one, then use their Kilo id:\n${listed(fits)}`);
}

/** Somebody on the list who shouldn't get it after all */
function offTheList(said: string, list: Person[], crowd: Crowd, as: Asker): Person {
  const { founder, own, fits: named } = meantBy(said.trim(), list, crowd, as);
  const fits = founder === as.me ? own : [...new Set([...own, ...named])];
  const only = single(fits);
  if (only) return only;
  throw nothingSent(fits.length ? `${fits.length} people on the list fit "${said}", who should be left out. Ask which one:\n${listed(fits)}` : `nobody on the list is called "${said}", so they can't be left out. Check the name: they may be on it under another one.`);
}

// ---------------------------------------------------------------------------
// The whole list

/** The same words to somebody in a group: once a day */
export const SAME_GROUP_MS = 24 * 3600_000;

export interface Asked {
  to?: string | string[];
  groups?: Group[];
  leave_out?: string[];
  /** The text, when there is one yet */
  text?: string;
}
export interface Goes {
  person: Person & { kiloId: string; phone: string };
  words: string;
  /** It counts as us getting back to them (isAnswerTo) */
  isReply: boolean;
  /** Every time this text was for them, or for somebody with their phone, newest first */
  before: TextRow[];
  /** Who said on that phone that they aren't interested: they did, or somebody who shares it */
  saidNo: string | null;
}
export interface Round {
  goes: Goes[];
  out: LeftOut[];
  /** Who was meant by a name that isn't their whole name: '"robin" as Robin Vale' */
  takenFor: string[];
  /** The groups in words, as they were understood */
  pickedBy: string | null;
  /** What went out in the last day, newest first; null when that couldn't be read */
  lately: TextRow[] | null;
}

/** The last time a text went there, or may have */
export const lastTime = (before: TextRow[], now: Date) => before.find((t) => mayHaveGone(t, now.getTime()));
/** "got", or "may have got" when nobody knows for sure */
export const gotIt = (t: TextRow) => (t.state === "sent" ? "got" : "may have got");

type Asking = Pick<Sending, "kilo" | "texts" | "now"> & { people: (needs: Set<Need>, now: Date) => Promise<Crowd> };

/** A text with these words. Kilo may put a line of its own behind them ("Reply STOP to unsubscribe"). */
const isText = (hash: string) => (body: string) => {
  const words = body.trim().split(/\s+/);
  return words.some((_, i) => hashOf(words.slice(0, i + 1).join(" ")) === hash);
};
/** Texts nobody is sure of are looked up in Kilo: they went out, or they never got there */
export async function settleDoubts(gym: Asking, rows: TextRow[]): Promise<TextRow[]> {
  const now = gym.now().getTime();
  return mapLimit(rows, 5, async (row) => {
    if (!["sending", "unsure"].includes(row.state) || now - row.startedAt.getTime() < DOUBT_MS) return row;
    const messageId = await gym.kilo.findText(row.kiloId, isText(row.wordsHash), row.startedAt).catch(() => undefined);
    if (messageId === undefined) return row;
    const how = messageId ? { state: "sent" as const, messageId } : { state: "failed" as const, why: "it never got to Kilo" };
    await gym.texts.settle(row.id, how);
    return { ...row, ...how };
  });
}

export async function whoGets(asked: Asked, as: Asker, gym: Asking): Promise<Round> {
  const names = asked.to === undefined ? [] : [asked.to].flat();
  const groups = asked.groups ?? [];
  if (!names.length && !groups.length) throw nothingSent("it doesn't say who it is for. Pass `to` for people by name, `groups` for everybody who fits a description, or both.");
  const now = gym.now();
  const text = asked.text ?? "";
  const blanks = blanksIn(text).known;
  const needs = needsOf(groups);
  if (blanks.includes("plan")) needs.add("members");
  if (blanks.some((b) => b.startsWith("appointment"))) needs.add("appointments");
  const [crowd, before] = await Promise.all([gym.people(needs, now), gym.texts.textsSince(new Date(now.getTime() - SAME_GROUP_MS)).catch(() => null)]);
  const lately = before && (await settleDoubts(gym, before));

  const named = names.map((n) => theOne(n, crowd, as));
  const group = groups.length ? pick(crowd.people, groups, crowd.known, ptDay(now)) : null;
  const picked = new Set(group?.picked);
  const list = [...new Set([...named, ...picked, ...(group?.unsure.keys() ?? [])])];
  const off = (asked.leave_out ?? []).map((n) => offTheList(n, list, crowd, as));
  const offPhones = new Set(off.map((p) => p.phone));
  const takenFor = [...names, ...(asked.leave_out ?? [])].flatMap((said, i) => {
    const p = [...named, ...off][i];
    return !p || isName(said, p) || isMe(said) || said.trim() === p.kiloId || !/\p{L}/u.test(said) ? [] : [`"${said.trim()}" as ${p.name}`];
  });

  // A text goes to a phone, whoever has it: a mother and her child, or one person who is in Kilo twice
  const byPhone = new Map<string, Person[]>();
  for (const p of crowd.people) if (p.kiloId && p.phone) byPhone.set(p.phone, [...(byPhone.get(p.phone) ?? []), p]);
  const onPhone = (p: Person) => byPhone.get(p.phone ?? "") ?? [];
  const wordsFor = (p: Person) => {
    const [next] = meantFirst(p.upcoming, groups);
    return fillIn(text, { first_name: p.firstName, appointment_day: next ? dayInWords(next) : null, appointment_time: next ? timeInWords(next) : null, plan: p.plan && PLANS[p.plan], owner_first_name: p.owner?.split(" ")[0] ?? null });
  };
  /** Every time this text was for them, on any contact of theirs, or for whoever shares their phone, who got it with a name of their own in it */
  const timesFor = (p: Person) => {
    const theirs = new Map<string, string>();
    for (const o of [...onPhone(p), p]) {
      const filled = wordsFor(o);
      if ("words" in filled) for (const id of o.contacts) theirs.set(id, hashOf(filled.words));
    }
    return (lately ?? []).filter((t) => theirs.get(t.kiloId) === t.wordsHash);
  };

  const goes: Goes[] = [];
  const out: LeftOut[] = [];
  const phones = new Set<string>();
  for (const p of list) {
    const { kiloId, phone } = p;
    const filled = wordsFor(p);
    const times = text ? timesFor(p) : [];
    const last = lastTime(times, now);
    const saidNo = [p, ...onPhone(p)].find((o) => o.saidNo) ?? null;
    const no = saidNo && (saidNo === p ? "said they aren't interested" : "somebody with the same phone number said they aren't interested");
    // In the order somebody would want to know it. Who was asked for by name gets it even when a group wouldn't include them.
    const notInAGroup = named.includes(p) ? null : (p.aside ?? no ?? (p.talkUnread ? UNREAD : (group?.unsure.get(p) ?? null)));
    const why =
      (off.includes(p) ? "left out as asked" : null) ??
      cantText(p) ??
      (offPhones.has(phone) ? "same phone number as somebody left out" : null) ??
      notInAGroup ??
      (phone && phones.has(phone) ? "same phone number as somebody else on the list" : null) ??
      ("missing" in filled ? `${filled.missing}, and the text needs it` : null) ??
      (groups.length && last ? `${gotIt(last)} these same words in the last 24 hours` : null);
    if (why === null && kiloId && phone && "words" in filled) {
      phones.add(phone);
      goes.push({ person: { ...p, kiloId, phone, upcoming: meantFirst(p.upcoming, groups) }, words: filled.words, isReply: isAnswerTo(p, { groups, named: names.length, isPicked: picked.has(p) }), before: times, saidNo: saidNo?.name ?? null });
    } else out.push({ name: p.name, why: why ?? "no phone number" });
  }
  return { goes, out, takenFor, pickedBy: group?.words ?? null, lately };
}

/** Changes with every name, number and word, with the day, when one of them wrote or said no, and once these words went to them: a yes is good for one send */
export function codeOf(round: Round, now: Date): string {
  const lines = round.goes.map(({ person, words, before, saidNo }) => [person.kiloId, person.phone, words, before.length, saidNo, person.waitingSince].join("\n"));
  return createHash("sha256").update([ptDay(now), ...lines.sort()].join("\n\n")).digest("hex").slice(0, 8);
}
