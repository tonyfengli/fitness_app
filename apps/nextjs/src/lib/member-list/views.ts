/**
 * The members on the sales list as answers, for /api/agent/member-list and the tools call_list, member_cards, member_picks,
 * member_off and member_story. The rules are in facts.ts, the words in cards.ts; gather.ts reads what they need. Read-only.
 */

import type { MemberFacts, Named, Places, Said, Sorted, TakenOff, Talk } from "./facts";
import type { Gym } from "./gather";
import { shortError } from "../error-text";
import { addDays, ptDay, ptHour } from "../kilo-leads-core";
import { labelOf } from "../sales-process/board";
import { cardText, moneyLine, storyText } from "./cards";
import { cardFailedOf, CONTACT_SHOWN_DAYS, contactsFrom, doneBy, lastContact, NO_TALK, outcomeOf, PICKED_FROM_HOUR, placesOf, repliesFrom, restsBecause, SILENT_DAYS, sortOut, talkedSince, triedSince, wroteSince } from "./facts";
import { awayOf, candidateIds, clearedSince, findMembers, flagNow, loggedContacts, owesNow, readCandidates, readGym, readKilo, readStory, sincePicked } from "./gather";
import { offNow, picksOf } from "./store";

/** What was asked for can't be answered that way. The words are for the person asking. */
export class MemberAskError extends Error {}

/** How far back we look for somebody who still waits for our answer, and for what a reply is about */
const TALK_DAYS = 60;
const THREAD = 8; // the last ones of both sides, for choosing what to tell
const REPLY_CHARS = 500;
const DAY_MS = 86_400_000;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Something of our own record, or why it can't be read: the rest of the list goes out all the same */
async function kept<T>(what: string, reading: Promise<T>): Promise<{ is: T | null; why: string | null }> {
  try {
    return { is: await reading, why: null };
  } catch (err) {
    const why = shortError(err);
    console.warn(`[member-list] ${what} couldn't be read:`, why);
    return { is: null, why };
  }
}
/** Today's picks and who is off the list. Without the picks nobody is asked to pick, or a second four would be made. */
async function placesToday(day: string): Promise<Places & { hasPicks: boolean; unreadable: string | null; takenOff: TakenOff[]; offUnreadable: string | null }> {
  const [picked, off] = await Promise.all([kept("today's picks", picksOf(day)), kept("who was taken off", offNow())]);
  return { ...placesOf(picked.is ?? [], off.is ?? []), hasPicks: !!picked.is?.length, unreadable: picked.why, takenOff: off.is ?? [], offUnreadable: off.why };
}

const inShort = (m: MemberFacts) => ({ memberId: m.memberId, name: m.name });

/** Who can be picked, for the assistant to choose from */
export async function cardsView(now = new Date()) {
  const day = ptDay(now);
  const [members, places] = await Promise.all([readCandidates(now), placesToday(day)]);
  const sorted = sortOut(members, now.getTime(), places);
  return {
    view: "cards" as const,
    asOf: now.toISOString(),
    day,
    /** Picked already. With `toPick` beside them somebody was taken off, and the place is free. */
    picked: places.picks.map((p) => ({ memberId: p.memberId, name: p.name, line: p.line })),
    unreadable: places.unreadable,
    toPick: sorted.toPick,
    money: sorted.money.map((m) => ({ ...inShort(m), text: moneyLine(m) })),
    cards: sorted.others.map((m) => ({ ...inShort(m), text: cardText(m, now) })),
    resting: sorted.resting.map(({ member, why }) => ({ ...inShort(member), why })),
  };
}
/** The same people, for checking what is picked: with who is off the list, and whether today's were picked before */
export async function sortedNow(now = new Date()): Promise<Sorted & { off: string[]; isPicked: boolean }> {
  const [members, places] = await Promise.all([readCandidates(now, false), placesToday(ptDay(now))]);
  return { ...sortOut(members, now.getTime(), places), off: places.off, isPicked: places.hasPicks };
}

const saidOf = (s: Said) => ({ at: s.at, by: s.by, who: s.who, how: s.how, text: cut(s.text, REPLY_CHARS), ...(s.call && { call: s.call }) });

/** Off the list until a founder puts them back, with what is unpaid. Whoever isn't a member any more isn't told. */
const offOf = (takenOff: TakenOff[], gym: Gym) => takenOff.filter((m) => gym.current.has(m.memberId)).map((m) => ({ ...m, since: m.since.toISOString(), owes: owesNow(gym, m.memberId)?.total ?? null }));

/** The members' part of the list as it stands now: who owes money, who isn't charged, the four with what became of them, who wrote back and who didn't */
export async function todayView(now = new Date()) {
  const day = ptDay(now);
  const from = repliesFrom(now.getTime());
  const [gym, kilo, { picks, free, off, hasPicks, takenOff, ...places }] = await Promise.all([readGym(now), readKilo(day), placesToday(day)]);
  const moved = (await kilo.movedSince(from)).filter((id) => gym.current.has(id));
  const pick = places.unreadable ? ("unreadable" as const) : hasPicks ? ("done" as const) : ptHour(now) < PICKED_FROM_HOUR ? ("early" as const) : ("yet" as const);
  const ids = candidateIds(gym).filter((id) => !off.includes(id));
  const cameBack = gym.backSince(addDays(day, 1 - SILENT_DAYS));
  const back = [...cameBack.keys()].filter((id) => gym.current.has(id) && !off.includes(id));
  const flagged = ids.filter((id) => flagNow(gym, id)); // on the payments lines
  const others = ids.filter((id) => !flagged.includes(id) && !picks.some((p) => p.memberId === id));
  const toFill = pick === "yet" || pick === "done" ? free : 0;
  const [talks, since, logged] = await Promise.all([
    kilo.talks([...new Set([...ids, ...back, ...moved])], now.getTime() - TALK_DAYS * DAY_MS),
    sincePicked(picks, gym, kilo, now),
    kept("what founders said they did", loggedContacts(flagged, addDays(day, 1 - CONTACT_SHOWN_DAYS))),
  ]);
  const talkWith = (id: string): Talk => talks.get(id) ?? NO_TALK;
  // Told apart from every member, not only from who is on the list: a first name alone is nobody when there are two
  const all = [...gym.current.values()].map((m) => m.name);
  const onLine = flagged
    .map((id) => {
      const [member, flag, owes] = [gym.current.get(id)!, flagNow(gym, id), owesNow(gym, id)];
      const contact = lastContact({ talk: talkWith(id), owes, logged: logged.is?.get(id) ?? [] }, now.getTime());
      return { ...member, label: labelOf(member.name, all), flag, owes: owes?.total ?? 0, contact, contactsFrom: contactsFrom(owes, now.getTime()), text: moneyLine({ ...member, owes, flag, cardFailed: cardFailedOf(gym.bills.get(id)!) }) };
    })
    .sort((a, b) => b.owes - a.owes || a.name.localeCompare(b.name));
  const sinceDay = ptDay(from);
  const cleared = clearedSince(gym, sinceDay).filter((m) => !off.includes(m.memberId));
  // Told on the list is only who is on it for a reason: new, quiet, or owing money. A regular who writes is answered in Kilo.
  const lastWord = (id: string) => talkWith(id).said.filter((s) => s.by === "them" && !s.wordless).at(-1)?.at ?? "";
  const onIt = [...new Set([...ids, ...back])];
  const waiting = onIt.filter((id) => talkWith(id).owed).sort((a, b) => talkWith(a).owed!.at.localeCompare(talkWith(b).owed!.at));
  const wrote = moved.filter((id) => !waiting.includes(id) && wroteSince(talkWith(id), from).length).sort((a, b) => lastWord(b).localeCompare(lastWord(a)));
  const spoke = moved.map((id) => ({ member: gym.current.get(id)!, calls: talkedSince(talkWith(id), from) })).filter((r) => r.calls.length);
  const available = others.filter((id) => !restsBecause({ talk: talkWith(id), flag: null, quiet: awayOf(gym, id) }, now.getTime()));
  const { reached, silent } = outcomeOf(
    onIt.filter((id) => (gym.quiet.has(id) || back.includes(id)) && !flagged.includes(id)).map((id) => ({ member: gym.current.get(id)!, talk: talkWith(id), away: awayOf(gym, id), cameBack: cameBack.get(id) })),
    now.getTime(),
  );
  const toldOf = (id: string) => ({ ...gym.current.get(id)!, label: labelOf(gym.current.get(id)!.name, all), waiting: !!talkWith(id).owed, thread: talkWith(id).said.slice(-THREAD).map(saidOf) });
  return {
    view: "today" as const,
    asOf: now.toISOString(),
    day,
    /** "yet" = nobody picked today; "early" = too early to; "unreadable" = the picks can't be read */
    pick,
    unreadable: places.unreadable,
    /** Nobody to pick from: nobody is new or away, or all of them wrote back */
    nobody: !available.length,
    /** How many are to be picked now: the four in the morning, later one for whoever was taken off */
    toPick: Math.min(toFill, available.length),
    /** Who owes money, the most first, by the same rule as the Payments tab: off it once it is paid. `contact`: the last there was between us since `contactsFrom`. */
    payments: onLine.filter((m) => m.flag === "owes"),
    /** Whose sign-up was never finished, so GymMaster runs none of their bills */
    notCharged: onLine.filter((m) => m.flag === "not_charged"),
    /** Off the payments line since that day without a founder's doing, and how */
    cleared: cleared.map(({ memberId, name, how, on, until }) => ({ memberId, name, label: labelOf(name, all), how, on, until })).sort((a, b) => a.name.localeCompare(b.name)),
    clearedSince: sinceDay,
    loggedUnreadable: logged.why,
    off: offOf(takenOff, gym),
    offUnreadable: places.offUnreadable,
    picks: picks.map((p) => {
      const s = since.get(p.memberId)!;
      return { memberId: p.memberId, name: p.name, label: labelOf(p.name, all), line: p.line, why: p.why, done: doneBy(p, s), tried: triedSince(s.talk, p.pickedAt.getTime()), booked: s.next };
    }),
    reached,
    /** Who still waits for our answer, the longest first, then who wrote yesterday or today */
    replies: [...waiting, ...wrote.filter((id) => onIt.includes(id))].map(toldOf),
    /** Everybody else who wrote in that time: not on the list, only for whoever asks */
    alsoWrote: wrote.filter((id) => !onIt.includes(id)).map(toldOf),
    /** Quiet, and no answer so far; whoever has come to class again is off it */
    silent: silent
      .flatMap(({ member, away, ours }) => (away ? [{ ...member, label: labelOf(member.name, all), ...away, by: ours.by, on: ours.last }] : []))
      .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name)),
    talked: spoke.map(({ member, calls }) => ({ ...member, calls: calls.map(saidOf) })),
  };
}

const MOST_NAMED = 8;
/** The one somebody means by a number or a name. With nobody or several it says so, for the person asking. */
function theOne(who: string, among: Pick<Gym, "current" | "people">): Named & { isCurrent: boolean } {
  const found = findMembers(who, among);
  if (!found.length) throw new MemberAskError(`Nobody in GymMaster is called "${who}". Check the spelling, or look at the members tool. A lead who hasn't joined is in lead_followup, view story.`);
  if (found.length > MOST_NAMED) throw new MemberAskError(`${found.length} people fit "${who}". Ask for the full name.`);
  if (found.length > 1) throw new MemberAskError(`${found.length} people fit "${who}": ${found.map((m) => `${m.name} (member ${m.memberId}${among.current.has(m.memberId) ? "" : ", not a current member"})`).join("; ")}. Ask which one, then use the member number.`);
  return { ...found[0]!, isCurrent: among.current.has(found[0]!.memberId) };
}
/** Who somebody wants off the list, what is unpaid, whether they were on the payments lines, and whether that frees one of today's places */
export async function toTakeOff(who: string, now = new Date()) {
  const [gym, { picks }] = await Promise.all([readGym(now), placesToday(ptDay(now))]);
  const member = theOne(who, gym);
  return { ...member, owes: owesNow(gym, member.memberId)?.total ?? null, flag: flagNow(gym, member.memberId), isPicked: picks.some((p) => p.memberId === member.memberId) };
}
/** Who somebody wants back: only among those who are off it */
export function toPutBack(who: string, off: TakenOff[]): TakenOff {
  const found = findMembers(who, { current: new Map(off.map((m) => [m.memberId, m])), people: [] });
  if (found.length !== 1) {
    const names = off.map((m) => `${m.name} (member ${m.memberId})`).join("; ");
    throw new MemberAskError(`${found.length ? `more than one of them fits "${who}", so ask which one and use the member number` : `"${who}" isn't off the list`}. ${names ? `Off it now: ${names}.` : "Nobody is."}`);
  }
  return off.find((m) => m.memberId === found[0]!.memberId)!;
}

/** One member, everything there is */
export async function storyView(who: string, now = new Date()) {
  const [gym, off] = await Promise.all([readGym(now), kept("who was taken off", offNow())]);
  const { memberId, name, isCurrent } = theOne(who, gym);
  const story = await readStory(memberId, gym, off.is ?? [], now);
  return { view: "story" as const, asOf: now.toISOString(), memberId, name, isCurrent, text: storyText(story, now) };
}
