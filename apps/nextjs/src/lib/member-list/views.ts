/**
 * The members on the sales list as answers, for /api/agent/member-list and the tools call_list, member_cards, member_picks
 * and member_story. The rules are in facts.ts, the words in cards.ts; gather.ts reads what they need. Read-only.
 */

import type { MemberFacts, MemberPick, Said, Sorted, Talk } from "./facts";
import { shortError } from "../error-text";
import { ptDay, ptHour, ptInstant } from "../kilo-leads-core";
import { labelOf } from "../sales-process/board";
import { cardText, moneyLine, storyText } from "./cards";
import { cardFailedOf, doneBy, NO_TALK, oursSince, repliesFrom, restsBecause, restsFrom, sortOut, talkedSince, triedSince, wroteSince } from "./facts";
import { candidateIds, findMembers, owesNow, readCandidates, readGym, readKilo, readStory, sincePicked } from "./gather";
import { picksOf } from "./store";

/** What was asked for can't be answered that way. The words are for the person asking. */
export class MemberAskError extends Error {}

/** The four are for a working day: who asks in the middle of the night doesn't pick tomorrow's */
const PICKED_FROM_HOUR = 7;
const CONTEXT_DAYS = 14; // back from a reply, for what it answers
const REPLY_CHARS = 500;
const DAY_MS = 86_400_000;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Today's picks. Null when they can't be read: then nobody is asked to pick, or a second four would be made. */
async function todaysPicks(day: string): Promise<{ picks: MemberPick[] | null; why: string | null }> {
  try {
    return { picks: await picksOf(day), why: null };
  } catch (err) {
    const why = shortError(err);
    console.warn("[member-list] today's picks couldn't be read:", why);
    return { picks: null, why };
  }
}

const inShort = (m: MemberFacts) => ({ memberId: m.memberId, name: m.name });

/** Who can be picked, for the assistant to choose from */
export async function cardsView(now = new Date()) {
  const day = ptDay(now);
  const [members, { picks, why }] = await Promise.all([readCandidates(now), todaysPicks(day)]);
  const sorted = sortOut(members, now.getTime());
  return {
    view: "cards" as const,
    asOf: now.toISOString(),
    day,
    /** Picked already: there is nothing left to choose today */
    picked: picks?.map((p) => ({ memberId: p.memberId, name: p.name, line: p.line })) ?? [],
    unreadable: why,
    toPick: sorted.toPick,
    money: sorted.money.map((m) => ({ ...inShort(m), text: moneyLine(m) })),
    cards: sorted.others.map((m) => ({ ...inShort(m), text: cardText(m, now) })),
    resting: sorted.resting.map(({ member, why }) => ({ ...inShort(member), why, ...(member.owes && { owes: member.owes.total }) })),
  };
}
/** The same people, for checking what was picked */
export const sortedNow = async (now = new Date()): Promise<Sorted> => sortOut(await readCandidates(now, false), now.getTime());

const saidOf = (s: Said) => ({ at: s.at, by: s.by, who: s.who, how: s.how, text: cut(s.text, REPLY_CHARS), ...(s.call && { call: s.call }) });

/** The members' part of the list as it stands now: who owes money, the four with what became of them, and everybody who wrote back */
export async function todayView(now = new Date()) {
  const day = ptDay(now);
  const from = repliesFrom(now.getTime());
  const [gym, kilo, { picks, why }] = await Promise.all([readGym(now), readKilo(day), todaysPicks(day)]);
  const moved = (await kilo.movedSince(from)).filter((id) => gym.current.has(id));
  const pick = !picks ? ("unreadable" as const) : picks.length ? ("done" as const) : ptHour(now) < PICKED_FROM_HOUR ? ("early" as const) : ("yet" as const);
  const ids = candidateIds(gym);
  const owing = ids.filter((id) => owesNow(gym, id));
  const others = ids.filter((id) => !owesNow(gym, id));
  const [talks, since, owingTalks, otherTalks] = await Promise.all([
    kilo.talks(moved, from - CONTEXT_DAYS * DAY_MS),
    sincePicked(picks ?? [], gym, kilo, now),
    kilo.talks(owing, restsFrom(true, now.getTime())),
    // Only as long as nobody is picked does it matter whether there is anybody to pick
    pick === "yet" ? kilo.talks(others, restsFrom(false, now.getTime())) : new Map<string, Talk>(),
  ]);
  const payments = owing
    .map((id) => {
      const owes = owesNow(gym, id)!;
      const talk = owingTalks.get(id) ?? NO_TALK;
      return { member: gym.current.get(id)!, owes, talk, rests: restsBecause({ talk, owes }, now.getTime()), text: moneyLine({ ...gym.current.get(id)!, owes, cardFailed: cardFailedOf(gym.bills.get(id)!) }) };
    })
    .sort((a, b) => b.owes.total - a.owes.total || a.member.name.localeCompare(b.member.name));
  const wrote = moved
    .map((id) => ({ member: gym.current.get(id)!, talk: talks.get(id)!, theirs: wroteSince(talks.get(id)!, from) }))
    .filter((r) => r.theirs.length)
    .sort((a, b) => b.theirs.at(-1)!.at.localeCompare(a.theirs.at(-1)!.at));
  const spoke = moved.map((id) => ({ member: gym.current.get(id)!, calls: talkedSince(talks.get(id)!, from) })).filter((r) => r.calls.length);
  // Told apart from every member, not only from who is on the list: a first name alone is nobody when there are two
  const all = [...gym.current.values()].map((m) => m.name);
  return {
    view: "today" as const,
    asOf: now.toISOString(),
    day,
    /** "yet" = nobody picked today; "early" = too early to; "unreadable" = the picks can't be read */
    pick,
    unreadable: why,
    /** Nobody to pick from: nobody is new or away, or all of them wrote back */
    nobody: others.every((id) => restsBecause({ talk: otherTalks.get(id) ?? NO_TALK, owes: null }, now.getTime())),
    /** The payments line, the most owed first: whoever pays or writes back leaves it */
    payments: payments.filter((p) => !p.rests).map(({ member, owes, talk, text }) => ({ ...member, label: labelOf(member.name, all), owes: owes.total, tried: triedSince(talk, ptInstant(day)), text })),
    paymentsResting: payments.filter((p) => p.rests).map(({ member, owes, rests }) => ({ ...member, owes: owes.total, why: rests })),
    picks: (picks ?? []).map((p) => {
      const s = since.get(p.memberId)!;
      return { memberId: p.memberId, name: p.name, label: labelOf(p.name, all), line: p.line, why: p.why, done: doneBy(p, s), tried: triedSince(s.talk, p.pickedAt.getTime()), booked: s.next };
    }),
    repliesFrom: new Date(from).toISOString(),
    replies: wrote.map(({ member, talk, theirs }) => {
      const first = theirs[0]!;
      const before = talk.said.filter((s) => s.by === "us" && s.at < first.at).at(-1);
      return { ...member, label: labelOf(member.name, all), theirs: theirs.slice(-4).map(saidOf), before: before ? saidOf(before) : null, answered: oursSince(talk, Date.parse(theirs.at(-1)!.at)).length > 0, waiting: !!talk.owed };
    }),
    talked: spoke.map(({ member, calls }) => ({ ...member, calls: calls.map(saidOf) })),
  };
}

const MOST_NAMED = 8;
/** One member, everything there is */
export async function storyView(who: string, now = new Date()) {
  const gym = await readGym(now);
  const found = findMembers(who, gym);
  if (!found.length) throw new MemberAskError(`Nobody in GymMaster is called "${who}". Check the spelling, or look at the members tool. A lead who hasn't joined is in lead_followup, view story.`);
  if (found.length > MOST_NAMED) throw new MemberAskError(`${found.length} people fit "${who}". Ask for the full name.`);
  if (found.length > 1) throw new MemberAskError(`${found.length} people fit "${who}": ${found.map((m) => `${m.name} (member ${m.memberId}${gym.current.has(m.memberId) ? "" : ", not a current member"})`).join("; ")}. Ask which one, then use the member number.`);
  const [member] = found;
  const story = await readStory(member!.memberId, gym, now);
  return { view: "story" as const, asOf: now.toISOString(), ...member!, isCurrent: gym.current.has(member!.memberId), text: storyText(story, now) };
}
