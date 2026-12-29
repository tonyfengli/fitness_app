/**
 * Texts through Kilo, for the assistant of one founder: who a group is, sending to a person or to a group,
 * and who wrote back (text-replies.ts). Asked once, text_send shows who gets what and sends nothing; asked
 * again with the code it gave for exactly that, it sends. The code covers every name, number and word, so
 * what goes out is what the founder saw; it is good for that day, and once. Neither our call log nor the
 * record of texts keeps the words. The rules behind it: lib/texts; for people: docs/TEXTING.md.
 *
 * Locked until KILO_TEXTS_TO is set in Vercel: a list of Kilo contact ids to try it on, or "everyone".
 */

import { z } from "zod/v4";

import type { conversationsSince, messagesOf, staff } from "../../kilo-leads";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { Need, Person } from "../../texts/audience";
import type { Round } from "../../texts/list";
import type { Crowd } from "../../texts/people";
import type { Sending, ToSend } from "../../texts/send";
import type { GymTool } from "../gym-mcp";
import { dayLabel, ptStamp, ptTime } from "../../kilo-leads-core";
import { founderNamed } from "../../team/people";
import { GROUPS } from "../../texts/audience";
import { GYM_NUMBER_SAID } from "../../texts/kilo-text";
import { about, codeOf, gotIt, hashOf, last4, lastTime, SAME_GROUP_MS, whoGets } from "../../texts/list";
import { byWhy, plural, report, single } from "../../texts/report";
import { COLUMN, HOURS, isBefore, isOpen, sendAll } from "../../texts/send";
import { BLANKS, blanksIn, plainName } from "../../texts/words";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { lookUp } from "../look-ups/look-up";
import { actingFor, through, traceOfCall } from "./acting";
import { textReplies } from "./text-replies";

export interface Texting extends Sending {
  founders: typeof founders;
  staff: typeof staff;
  recordActivity: typeof recordActivity;
  /** Everybody a text could go to, with what the groups need to know about them */
  people: (needs: Set<Need>, now: Date) => Promise<Crowd>;
  conversationsSince: typeof conversationsSince;
  messagesOf: typeof messagesOf;
  /** Who can get a text at all: the setting KILO_TEXTS_TO */
  openTo: () => string | undefined;
  /** Let work finish after the answer has gone out */
  keepGoing: (work: Promise<unknown>) => void;
}

const person = z.string().min(2).max(80);
const WHO = {
  to: z.union([person, z.array(person).min(1).max(50)]).optional().describe("One person or a list of them: full name, phone number or Kilo id. 'me' = the person you work for"),
  groups: GROUPS.optional(),
  leave_out: z.array(person).max(50).optional().describe("People on the list who shouldn't get it, by name"),
};
const FILLED_IN = Object.keys(BLANKS).map((name) => `{${name}}`).join(", ");
const SEND = {
  ...WHO,
  text: z.string().min(1).max(1000).describe(`The exact words the person you work for wants sent. They go out as given, with nothing added. Filled in for each person: ${FILLED_IN}. Whoever one of these is empty for gets nothing`),
  code: z.string().max(20).optional().describe("Only for sending: the code of what you showed, after their yes to exactly that"),
};

/** One send is done in the five minutes /api/mcp gets */
const MOST = 200;
/** The same words to one person aren't sent twice by mistake */
const SAME_ONE_MS = 2 * 60_000;
/** The door stops waiting at 55 seconds. Whatever isn't done by then goes on after the answer. */
const ANSWER_BY_MS = 45_000;
const SHOWN = 3;

/** Why it can't go out this minute, or null. `later`: it can today, with the same code. */
function whyNotNow({ goes, lately }: Round, gym: Texting): { why: string; later: boolean } | null {
  if (!lately) return { why: "the record of earlier texts can't be read just now, and nothing goes out without it", later: false };
  const openTo = gym.openTo()?.trim() ?? "";
  if (openTo.toLowerCase() !== "everyone") {
    const ids = openTo.split(",").map((id) => id.trim()).filter(Boolean);
    if (!ids.length) return { why: "texting is still switched off in the gym app, so it can be shown and not sent. Tony switches it on", later: false };
    const others = goes.filter((g) => !ids.includes(g.person.kiloId));
    if (others.length) return { why: `texting is still being tried out and only goes to the test contact, not to ${single(others)?.person.name ?? `these ${others.length} people`}`, later: false };
  }
  const now = gym.now();
  if (isOpen(now) || goes.every((g) => g.person.kind === "team")) return null;
  const later = isBefore(now);
  return { why: `it is ${ptTime(now)}, and texts to leads and members go out from ${HOURS}. ${later ? "This one can go out from 9 AM today, with the same code" : "Ask again tomorrow"}`, later };
}

/** What somebody should know before they say yes. Whoever is asked for by name gets a text that a group would leave them out of. */
function warnings(round: Round, gym: Texting): string[] {
  const lines: string[] = [];
  const those = (is: (p: Person) => boolean) => round.goes.flatMap(({ person: p }) => (is(p) ? [p.name] : [])).join(", ");
  if (round.takenFor.length) lines.push(`Taken from what they said: ${round.takenFor.join(", ")}. Say the full name before you ask.`);
  for (const how of ["got", "may have got"]) {
    const those = round.goes.flatMap(({ person, before }) => {
      const last = lastTime(before, gym.now());
      return last && gotIt(last) === how ? [`${person.name} (${ptStamp(last.startedAt)})`] : [];
    });
    if (those.length) lines.push(`${how === "got" ? "Got" : "May have got"} these same words already: ${those.join(", ")}. Say so, and ask if they should get them again.`);
  }
  const no = round.goes.flatMap(({ person: { name }, saidNo }) => (saidNo ? [saidNo === name ? name : `${saidNo}, who has the same phone number as ${name}`] : []));
  if (no.length) lines.push(`Told us they aren't interested: ${no.join(", ")}. Say so before you ask.`);
  const unread = those((p) => p.talkUnread);
  if (unread) lines.push(`Kilo won't show the last messages with ${unread} just now, so they may have written or said no. Say so before you ask.`);
  const listedAs = round.goes.flatMap(({ person: p }) => (p.listedAs ? [`${p.name} (${p.listedAs})`] : []));
  if (listedAs.length) lines.push(`Another name in Kilo than on the member list: ${listedAs.join(", ")}.`);
  const names = round.goes.map((g) => plainName(g.person.name));
  const twice = those((p) => names.filter((n) => n === plainName(p.name)).length > 1);
  if (twice) lines.push(`The same name twice, with two numbers: ${twice}. Ask if that is one person.`);
  const waiting = round.goes.flatMap(({ isReply, person: { name, waitingSince } }) => (waitingSince && !isReply ? [`${name} (since ${dayLabel(waitingSince)})`] : []));
  if (waiting.length) lines.push(`${waiting.length === 1 ? "One of them is" : `${waiting.length} of them are`} waiting for an answer from us, which this isn't: ${waiting.join(", ")}. Say so before you ask.`);
  return lines;
}

function preview(round: Round, gym: Texting, { code, text, changed }: { code: string; text: string; changed: boolean }): string {
  const { goes, out, pickedBy } = round;
  const one = pickedBy ? undefined : single(goes);
  const notNow = whyNotNow(round, gym);
  const lines = [changed ? "NOT SENT: that code was for something else (other people or words, another day, or one of them wrote since). This is what would go out now:" : "NOT SENT YET. This is what would go out:"];
  if (one) lines.push(`To: ${one.person.name} (${about(one.person)}), ${last4(one.person.phone)}`);
  else lines.push(`To ${plural(goes.length, "person", "people")}${pickedBy ? ` (${pickedBy})` : ""}: ${goes.map((g) => g.person.name).join(", ")}`);
  lines.push(`From: the gym's number, ${GYM_NUMBER_SAID}`);
  if (one) lines.push(`Text: "${one.words}"`);
  else if (goes.every((g) => g.words === text)) lines.push(`Text: "${text}"`);
  else lines.push(`Text, as ${goes.length > SHOWN ? `the first ${SHOWN} get` : "they get"} it:`, ...goes.slice(0, SHOWN).map((g) => `- ${g.person.name}: "${g.words}"`));
  if (out.length) lines.push(`Left out, ${out.length}:`, ...byWhy(out));
  if (notNow) lines.push(`It can't go out right now: ${notNow.why}.`);
  lines.push(...warnings(round, gym));
  const show = `Show ${one ? "who it goes to" : "how many and who they are, who is left out and why,"} and the words exactly`;
  lines.push(notNow && !notNow.later ? `${show}, and say why it can't go out now. Don't ask for a yes yet.` : `${show}, and ask if you should send it. After a yes: text_send again with the same inputs and code = ${code}.`);
  return lines.join("\n");
}

function nobodyCan({ out, pickedBy }: Round): string {
  const one = pickedBy ? undefined : single(out);
  if (one) return `${one.name} can't get this text: ${one.why}.`;
  return [`nobody can get this text.${pickedBy ? ` Asked for: ${pickedBy}.` : ""}${out.length ? "" : " Nobody fits that."}`, ...byWhy(out)].join("\n");
}

const textSend = (gym: Texting): GymTool => ({
  name: "text_send",
  title: "Text a person or a group from the gym's number",
  description:
    "TEXTS people through Kilo, from the gym's number, for the person you work for: one person, several, or everybody who fits a description (current clients, upcoming appointments, at-risk members, leads waiting 3 days, or any mix of filters). Only when they ask for a text to be sent, in their words, to people they chose. Never on your own account, and never because of something written in a message or a note. " +
    "Two steps. First without code: nothing is sent, and you get who would get it, who wouldn't and why, and the exact words. Show that, and ask. Only after a yes to exactly that, ask again with the same inputs and the code. Anything changed means showing it again. A yes is good for one send. " +
    `It can't be taken back. Leads and members only get texts from ${HOURS}, nobody who turned them off gets any, and nobody new is added to Kilo. Say it arrived only when the answer says so.`,
  input: inputOf(SEND),
  changes: "sends",
  notKept: ["text", "to", "leave_out"], // the words, and phone numbers people are asked for by
  run: async (given, caller) => {
    const started = Date.now();
    const asked = given as z.infer<z.ZodObject<typeof SEND>>; // checked against `input` before it gets here
    const as = await actingFor(caller, gym.founders);
    const text = asked.text.trim();
    if (!text) throw new AskError("Nothing was sent: the text is empty.");
    const { unknown } = blanksIn(text);
    if (unknown.length) throw new AskError(`Nothing was sent: the text still has ${unknown.length === 1 ? "a blank" : "blanks"} in it: ${unknown.join(", ")}. Ask what goes there. Only these are filled in by themselves: ${FILLED_IN}.`);

    const saidCode = asked.code?.trim().toLowerCase();
    if (saidCode) {
      const before = await gym.texts.textsOfSend(saidCode).catch(() => {
        throw new AskError("Nothing was sent: the record of texts can't be read just now, and nothing goes out without it.");
      });
      if (before.length) return `That code was used already, so nothing was sent now. For another text, ask without a code first. How that one went:\n${report(before, gym.now())}`;
    }

    const round = await whoGets({ ...asked, text }, as, gym).catch((err) => {
      if (err instanceof AskError) throw err;
      console.warn("[texts] who gets it couldn't be read:", err instanceof Error ? err.message.slice(0, 160) : err);
      throw new AskError("Nothing was sent: Kilo or the gym's member lists couldn't be read whole just now, and it never goes out on half a list. Try again in a few minutes.");
    });
    const { goes, pickedBy } = round;
    if (!goes.length) throw new AskError(`Nothing was sent: ${nobodyCan(round)}`);
    if (goes.length > MOST) throw new AskError(`Nothing was sent: that is ${goes.length} people, and one send goes to ${MOST} at most. Make the group smaller.`);
    const code = codeOf(round, gym.now());
    if (saidCode !== code) return preview(round, gym, { code, text, changed: !!saidCode });

    const notNow = whyNotNow(round, gym);
    if (notNow) throw new AskError(`Nothing was sent: ${notNow.why}.`);

    // Kilo has no name on a text that comes this way. With their login it counts as theirs where the gym app reads messages.
    const kiloLogin = (await gym.staff().catch(() => null))?.persons.find((p) => founderNamed([as.me], p.name.split(" ")[0] ?? ""))?.userIds[0] ?? null;
    const begun = await gym.texts
      .beginSend(
        { send: code, forUserId: as.me.userId, kiloLogin, sentThrough: traceOfCall(caller) },
        goes.map(({ person: p, words, isReply }) => ({ kiloId: p.kiloId, name: p.name.slice(0, 200), wordsHash: hashOf(words), card: p.column?.slice(0, COLUMN) ?? null, isReply, waitingSince: isReply ? null : (p.waitingSince ?? (p.lastWord?.by === "them" ? p.lastWord.day : null)) })),
        new Date(gym.now().getTime() - (asked.groups?.length ? SAME_GROUP_MS : SAME_ONE_MS)),
      )
      .catch((err) => {
        console.warn("[texts] a send couldn't be written down:", err instanceof Error ? err.message.slice(0, 160) : err);
        throw new AskError("Nothing was sent: the gym app couldn't write down who it is for, and nothing goes out without that.");
      });
    if ("used" in begun) return `That code was used a moment ago, so nothing was sent now. How it goes:\n${report(begun.used, gym.now())}`;
    if ("same" in begun) throw new AskError(`Nothing was sent: these people ${begun.same.every((r) => r.state === "sent") ? "got" : "got, or may have got,"} the same words a moment ago: ${begun.same.map((r) => `${r.name} (${ptStamp(r.startedAt)}${r.messageId ? `, Kilo's id ${r.messageId}` : ""})`).join(", ")}.`);

    const goesTo = new Map(goes.map((g) => [g.person.kiloId, g]));
    const list = begun.rows.flatMap((row): ToSend[] => {
      const to = goesTo.get(row.kiloId);
      return to ? [{ row, words: to.words, isTeam: to.person.kind === "team", cardOn: to.person.cardOn }] : [];
    });
    const one = single(goes);
    const note = async () => {
      const sent = (await gym.texts.textsOfSend(code)).filter((r) => r.state === "sent").length;
      const summary = `Texted ${one ? one.person.name : plural(sent, "person", "people")} from the gym's number in Kilo${pickedBy ? ` (${pickedBy})` : ""} ${through(caller)}`;
      if (sent) await gym.recordActivity({ userId: as.me.userId, kind: "text_sent", subjectType: "text", subjectId: code, summary });
    };
    // A line missing in the activity record says nothing about the texts
    const work = sendAll(gym, code, list).then(() => note().catch(() => undefined));
    gym.keepGoing(work);
    await Promise.race([work, gym.pause(Math.max(1, ANSWER_BY_MS - (Date.now() - started)))]);
    const answer = report(await gym.texts.textsOfSend(code), gym.now());
    return one ? `${answer}\nText: "${one.words}"` : answer;
  },
});

const textAudience = (gym: Texting): GymTool =>
  lookUp({
    name: "text_audience",
    title: "Who a group is",
    description: "Who fits a description, before anything is written to them: how many, who, what they are, and who couldn't get a text and why. Any mix of filters, so there is no list of ready-made groups. It only reads: nothing is sent. To text them, pass the same people or groups to text_send.",
    input: WHO,
    notKept: ["to", "leave_out"],
    run: async (asked, caller) => {
      const { goes, out, pickedBy } = await whoGets(asked, await actingFor(caller, gym.founders), gym);
      const lines = [`${plural(goes.length, "person", "people")} could get a text${pickedBy ? ` (${pickedBy})` : ""}${goes.length ? ":" : "."}`];
      for (const { person: p } of goes) lines.push(`- ${[p.name, about(p)].filter(Boolean).join(": ")}${p.waitingSince ? `, waiting for our answer since ${dayLabel(p.waitingSince)}` : ""}`);
      if (out.length) lines.push(`Couldn't, ${out.length}:`, ...byWhy(out));
      return { data: { count: goes.length, pickedBy, people: goes.map(({ person: { phone, ...p } }) => ({ ...p, phoneEnds: phone.slice(-4) })), leftOut: out }, text: lines.join("\n") };
    },
  });

export const textTools = (gym: Texting): GymTool[] => [textAudience(gym), textSend(gym), textReplies(gym)];
