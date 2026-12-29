/**
 * Who wrote or called in lately, what they said, and whether somebody got back to them; and how the last text
 * went. The gym app can't message an assistant, so it looks on a timer. Whether a message needs an answer goes
 * by the lead record's rule (lead-record/words.ts): a question does, "thanks" and a shared picture don't.
 */

import { z } from "zod/v4";

import type { KiloMessage } from "../../kilo-leads-core";
import type { TextRow } from "../../texts/store";
import type { GymTool } from "../gym-mcp";
import type { Texting } from "./texts";
import { CONCURRENCY, mapLimit } from "../../kilo-leads";
import { addDays, dayLabel, kindOf, ptDay, ptStamp } from "../../kilo-leads-core";
import { answered, byHand, readLog } from "../../lead-record/facts";
import { latestThatFit, ownWords } from "../../lead-record/own-words";
import { WHOLE_LOG } from "../../lead-record/sync";
import { about, settleDoubts } from "../../texts/list";
import { plural, report, wentWithout } from "../../texts/report";
import { isFinal } from "../../texts/store";
import { lookUp } from "../look-ups/look-up";

const HOUR = 60;
const DAY = 24 * HOUR;
const STILL_WAITING_DAYS = 14;
const LAST_SEND_MS = 2 * DAY * 60_000;
const MOST_SAID = 500;
const MOST_WAITING = 15;
const MOST_CHECKED = 40;
/** Not people who write to us: the lead record knows them by their first message */
const NO_ONE = /^(sales pitch|automatic notification|our own account)/;

const REPLIES = {
  minutes: z.number().int().min(5).max(7 * DAY).optional().describe(`How far back to look: ${HOUR} = the last hour (default), ${DAY} = the last day. When you look on a timer: the minutes since the last look, and a few more`),
};

interface Heard {
  at: string;
  how: string;
  said: string | null;
  asks: "yes" | "maybe" | "no";
  saidNo: boolean;
  /** Who got back to them after that, and when */
  answered: { by: string; at: string } | null;
  /** When somebody here last wrote to them before that */
  heardFromUs: string | null;
}

/** What came in on one conversation since then; null when nothing did. Messages newest first. */
function heardOn(all: KiloMessage[], since: number, nameOf: (id?: string | null) => string | null): Heard | null {
  const messages = all.filter((m) => kindOf(m) && kindOf(m) !== "note");
  const theirs = messages.filter((m) => m.direction === "inbound" && Date.parse(m.dateAdded) >= since).reverse();
  const [first, last] = [theirs[0], theirs.at(-1)];
  if (!first || !last) return null;
  const isCall = kindOf(last) === "call";
  const spoke = isCall && answered(last);
  const back = messages.filter((m) => m.dateAdded > last.dateAdded && (byHand(m) || (m.direction === "outbound" && answered(m)))).at(-1);
  const before = messages.find((m) => m.dateAdded < first.dateAdded && kindOf(m) !== "call" && byHand(m));
  const said = theirs.filter((m) => kindOf(m) !== "call").map((m) => ownWords(m.body)).filter(Boolean);
  const { owed, saidNo } = readLog(all, nameOf);
  return {
    at: last.dateAdded,
    how: !isCall ? "wrote" : spoke ? "called, and somebody spoke with them" : "called, and nobody picked up",
    said: said.length ? latestThatFit(said, MOST_SAID) : null,
    asks: owed?.asks ?? "no",
    saidNo,
    answered: back ? { by: nameOf(back.userId) ?? "Somebody", at: back.dateAdded } : null,
    heardFromUs: before?.dateAdded ?? null,
  };
}

function andNow({ answered: back, asks, saidNo, how }: Heard): string {
  if (back) return `${back.by} got back to them at ${ptStamp(back.at)}.`;
  if (asks === "yes") return "NOBODY HAS ANSWERED YET.";
  if (asks === "maybe") return "Nobody has answered yet. It isn't a question.";
  if (saidNo) return "That is a no: nothing to answer.";
  return how === "wrote" ? "Nothing to answer." : "";
}

/** Our own texts of the last days, newest first, with what Kilo says about them by now; null when they can't be read */
async function ourTexts(gym: Texting, since: number): Promise<TextRow[] | null> {
  const all = await gym.texts.textsSince(new Date(Math.min(since, gym.now().getTime() - LAST_SEND_MS))).catch(() => null);
  if (!all) return null;
  const rows = await settleDoubts(gym, all);
  const open = new Set(rows.filter((t) => t.state === "sent" && !isFinal(t.delivery)).slice(0, MOST_CHECKED));
  return mapLimit(rows, CONCURRENCY, async (t) => {
    if (!open.has(t) || !t.messageId) return t;
    const now = await gym.kilo.textNow(t.messageId).catch(() => null);
    if (!now) return t;
    const seen = { delivery: now.status, leftFrom: now.from ?? t.leftFrom };
    await gym.texts.noteAfter([t.id], seen).catch(() => undefined);
    return { ...t, ...seen };
  });
}

export const textReplies = (gym: Texting): GymTool =>
  lookUp({
    name: "text_replies",
    title: "Who wrote back",
    description:
      "Who wrote or called in lately, leads and members alike: what they said, whether anyone has got back to them, and when they last heard from us. Also who is still waiting from before, how the last group text went, and which of our texts didn't arrive. Use it when someone asks who replied or whether a text arrived, and on a timer to tell the person you work for as soon as somebody writes.",
    input: REPLIES,
    note: "A reply is for the person you work for to answer: tell them who wrote and what they said, word for word, and ask what to write back. Never answer anyone on your own account. When you looked on a timer and nobody wrote, say nothing at all.",
    run: async ({ minutes = HOUR }) => {
      const now = gym.now();
      const since = now.getTime() - minutes * 60_000;
      const [crowd, conversations, { byUserId }, texts] = await Promise.all([gym.people(new Set(), now), gym.conversationsSince(since), gym.staff(), ourTexts(gym, since)]);
      const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
      const personOf = new Map(crowd.people.map((p) => [p.kiloId, p]));

      /** Kilo wouldn't show what was said with them */
      const unread = new Map<string, string>();
      const heard = await mapLimit(conversations, CONCURRENCY, async (c) => {
        const p = personOf.get(c.contactId);
        const name = p?.name ?? c.fullName ?? c.contactName ?? "No name";
        const messages = await gym.messagesOf(c.id, 0, WHOLE_LOG, String(c.lastMessageDate ?? "")).catch(() => null);
        if (!messages) unread.set(c.contactId, name);
        const what = messages && heardOn(messages, since, nameOf);
        return what && { kiloId: c.contactId, name, about: p ? about(p) : "new in Kilo", isNoOne: NO_ONE.test(p?.aside ?? ""), ...what };
      });
      if (unread.size && unread.size === conversations.length) throw new Error("none of the conversations in Kilo could be read");
      const all = heard.filter((h) => h !== null);
      const pitches = all.filter((h) => h.isNoOne);
      const wordless = all.filter((h) => !h.isNoOne && h.how === "wrote" && !h.said && h.asks === "no");
      const urgency = (h: Heard) => (h.answered || h.asks === "no" ? 0 : h.asks === "yes" ? 2 : 1);
      const people = all.filter((h) => !pitches.includes(h) && !wordless.includes(h)).sort((a, b) => urgency(b) - urgency(a) || a.at.localeCompare(b.at));

      const from = addDays(ptDay(now), -STILL_WAITING_DAYS);
      const waiting = crowd.people
        .flatMap(({ kiloId, name, kind, waitingSince }) => (waitingSince && waitingSince >= from && !["team", "other"].includes(kind) && !unread.has(kiloId ?? "") && !all.some((h) => h.kiloId === kiloId) ? [{ kiloId, name, since: waitingSince }] : []))
        .sort((a, b) => a.since.localeCompare(b.since));
      const lastSend = (texts ?? []).filter((t) => t.send === texts?.[0]?.send);
      const earlier = (texts ?? []).filter((t) => !lastSend.includes(t));

      const lines = [
        people.length || !unread.size
          ? `${people.length ? plural(people.length, "person", "people") : "Nobody"} wrote or called in since ${ptStamp(since)}${people.length ? ":" : "."}`
          : `Somebody may have written since ${ptStamp(since)}, and it can't be seen just now. Say so.`,
      ];
      for (const h of people) {
        const words = h.said ? `: "${h.said}"` : h.how === "wrote" ? " (a picture, or something without words)" : "";
        lines.push([`- ${h.name} (${h.about}) ${h.how} at ${ptStamp(h.at)}${words}.`, andNow(h), h.heardFromUs && `Before that we last wrote ${ptStamp(h.heardFromUs)}.`, `Kilo id ${h.kiloId}`].filter(Boolean).join(" "));
      }
      if (unread.size) lines.push(`Something was said with these too, and Kilo won't show it just now: ${[...unread.values()].join(", ")}. They may have written: look in Kilo.`);
      if (wordless.length) lines.push(`Only shared a picture or a story: ${wordless.map((h) => h.name).join(", ")}`);
      if (pitches.length) lines.push(`Not counted: ${plural(pitches.length, "sales pitch or automatic message", "sales pitches or automatic messages")}.`);
      if (waiting.length) lines.push(`Still waiting for an answer from before, ${waiting.length}: ${waiting.slice(0, MOST_WAITING).map((p) => `${p.name} (since ${dayLabel(p.since)})`).join(", ")}${waiting.length > MOST_WAITING ? ", ..." : ""}`);
      if (lastSend.length) lines.push(`The last text sent this way:\n${report(lastSend, now)}`);
      lines.push(...wentWithout(earlier, texts ?? [], now));
      if (!texts) lines.push("Our own texts couldn't be read just now, so nobody can say here how the last ones went. Say so when they ask.");

      const how = lastSend.map(({ name, state, delivery, why, cardMovedTo }) => ({ name, state, delivery, why, cardMovedTo }));
      return { data: { since: new Date(since).toISOString(), wrote: people, waiting, lastSend: how }, text: lines.join("\n") };
    },
  });
