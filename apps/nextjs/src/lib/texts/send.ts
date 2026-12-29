/**
 * Sending what a founder said yes to: to one person or to many, each of them written down before the first
 * text goes out (store.ts). What it guards against:
 *
 *  - Twice: whoever takes a text to send takes it for good. One that Kilo didn't answer for is looked up
 *    in Kilo, never sent again on a guess.
 *  - The wrong number, or cards that move: of a group, one person from every column of the sales board goes
 *    first. If their text left from another number, or Kilo moved a card (its own automation then starts
 *    texting them), the rest isn't sent. Nor when that couldn't be seen.
 *  - Too late: from 8 PM to 9 AM nobody but the team gets a text, also halfway through a long list.
 *
 * No network of its own: Kilo and the database come in as `Sending`. Tests in mcp/changes/texts.test.ts.
 */

import type * as KiloText from "./kilo-text";
import type * as Store from "./store";
import type { TextRow, TextState } from "./store";
import type { boardNow } from "../kilo-leads";
import { KiloError } from "../kilo";
import { mapLimit } from "../kilo-leads";
import { ptHour } from "../kilo-leads-core";
import { sayable } from "../mcp/gym-mcp";
import { GYM_NUMBER, GYM_NUMBER_SAID } from "./kilo-text";
import { isFinal, isLost } from "./store";

export interface Sending {
  texts: Pick<typeof Store, "beginSend" | "noteAfter" | "settle" | "skipRest" | "takeTurn" | "textsOfSend" | "textsSince">;
  kilo: Pick<typeof KiloText, "findText" | "sendText" | "textNow">;
  boardNow: typeof boardNow;
  /** Wait, in milliseconds (tests don't) */
  pause: (ms: number) => Promise<void>;
  now: () => Date;
}

const FROM_HOUR = 9;
const TO_HOUR = 20;
export const HOURS = "9 AM to 8 PM";
/** Whether leads and members can be texted at this hour. The team can be at any. */
export const isOpen = (at: Date) => ptHour(at) >= FROM_HOUR && ptHour(at) < TO_HOUR;
export const isBefore = (at: Date) => ptHour(at) < FROM_HOUR;

/** Kilo takes 100 requests in 10 seconds, from everything the gym app does together */
const LANES = 3;
const GAP_MS = 400;
const TOO_FAST_MS = 5_000;
const TRIES = 4;
/** That many refusals one after the other aren't about the people any more */
const REFUSED_IN_A_ROW = 5;
/** Kilo's automations move a card about 10 seconds after a text; nearly every text arrives within a few */
const LOOK_MS = 4_000;
const LOOKS = 4;
const CARD_LOOKS = 3;
/** Whatever isn't known by then is looked up when somebody asks who wrote back */
const LOOK_FOR_MS = 60_000;
/** How many people of one column can go first before somebody's text gets there */
const FIRSTS = 4;

/** How much of a column's name is kept (text_message.card) */
export const COLUMN = 80;

export const NO_PERMISSION = "the gym's key in Kilo isn't allowed to send texts yet";
const TOO_LATE = `texts to leads and members only go out from ${HOURS}`;

/** Why Kilo refused, in its own words, without anybody's phone number */
function refusal(err: KiloError): string {
  if (err.status === 401 || err.status === 403) return NO_PERMISSION;
  const said = /"message":\s*(?:\[\s*)?"([^"]{3,200})/.exec(err.message)?.[1];
  return said ? `Kilo said: ${sayable(said).replace(/\+?\d[\d\s().-]{5,}\d/g, "…")}` : `Kilo refused it (${err.status})`;
}

interface Went {
  state: TextState;
  messageId?: string;
  why?: string;
  /** Nobody else gets one either */
  stop?: string;
}

export interface ToSend {
  row: TextRow;
  words: string;
  isTeam: boolean;
  /** The contact their card is on: somebody who is in Kilo twice may have it on the other one */
  cardOn: string | null;
}

async function sendOne(on: Sending, { row: { kiloId }, words, isTeam }: ToSend): Promise<Went> {
  for (let tried = 1; ; tried++) {
    if (!isTeam && !isOpen(on.now())) return { state: "skipped", why: TOO_LATE, stop: TOO_LATE };
    const at = on.now();
    try {
      return { state: "sent", ...(await on.kilo.sendText(kiloId, words)) };
    } catch (err) {
      if (err instanceof KiloError && err.status < 500) {
        if (err.status === 429 && tried < TRIES) {
          await on.pause(TOO_FAST_MS * tried);
          continue;
        }
        const why = refusal(err);
        return { state: "failed", why, ...([401, 403, 429].includes(err.status) && { stop: why }) };
      }
      await on.pause(LOOK_MS);
      const messageId = await on.kilo.findText(kiloId, words, at).catch(() => null);
      return messageId ? { state: "sent", messageId } : { state: "unsure", why: "Kilo didn't answer" };
    }
  }
}

/** Send them all, and see what came of it. Never throws: how it went is in the rows. */
export async function sendAll(on: Sending, send: string, list: ToSend[]): Promise<void> {
  /** Why nobody else gets one, once that is so */
  const halt: { why: string | null } = { why: null };
  let refused = 0;
  /** What Kilo has said about the ones it took */
  const sent = new Map<ToSend, { messageId: string; delivery: string | null; from: string | null }>();

  const lanes = async (part: ToSend[]) => {
    let next = 0;
    const lane = async () => {
      for (let t = part[next++]; t && !halt.why; t = part[next++]) {
        try {
          if (!(await on.texts.takeTurn(t.row.id))) continue;
        } catch {
          halt.why ??= "the gym app couldn't keep track of them any more";
          return;
        }
        const { stop, ...went } = await sendOne(on, t);
        if (went.messageId) sent.set(t, { messageId: went.messageId, delivery: null, from: null });
        // Once more when the database hiccups: a text that went out and isn't written down looks like one nobody is sure of
        await on.texts.settle(t.row.id, went).catch(() => on.pause(LOOK_MS).then(() => on.texts.settle(t.row.id, went)).catch(() => undefined));
        refused = went.state === "failed" ? refused + 1 : 0;
        halt.why ??= stop ?? (refused >= REFUSED_IN_A_ROW ? `Kilo refused ${REFUSED_IN_A_ROW} in a row` : null);
        await on.pause(GAP_MS);
      }
    };
    await Promise.all(Array.from({ length: Math.min(LANES, part.length) }, lane));
  };

  const seen = new Set<ToSend>();
  /**
   * Whether these arrived, from which number, and where their cards are now. Answers with why nobody else
   * should get one: another number, a moved card, or neither could be seen.
   */
  const look = async (these: ToSend[]): Promise<string | null> => {
    const texts = these.flatMap((t) => (sent.has(t) && !seen.has(t) ? [t] : []));
    texts.forEach((t) => seen.add(t));
    const cards = texts.filter((t) => t.row.card);
    const began = on.now().getTime();
    for (let looked = 1; looked <= LOOKS; looked++) {
      const open = texts.filter((t) => !isFinal(sent.get(t)?.delivery ?? null) || !sent.get(t)?.from);
      if ((!open.length && (!cards.length || looked > CARD_LOOKS)) || on.now().getTime() - began > LOOK_FOR_MS) break;
      await on.pause(LOOK_MS);
      await mapLimit(open, LANES, async (t) => {
        const text = sent.get(t);
        if (!text) return;
        const now = await on.kilo.textNow(text.messageId).catch(() => null);
        await on.pause(GAP_MS);
        if (!now) return;
        Object.assign(text, { delivery: now.status, from: now.from ?? text.from });
        await on.texts.noteAfter([t.row.id], { delivery: text.delivery, leftFrom: text.from }).catch(() => undefined);
      });
    }
    const numbers = texts.map((t) => sent.get(t)?.from);
    const other = numbers.find((from) => from && from !== GYM_NUMBER);
    const wrong = other ? otherNumber(other) : null;

    if (cards.length) {
      const board = (await on.boardNow("open").catch(() => null)) ?? (await on.pause(LOOK_MS).then(() => on.boardNow("open")).catch(() => null));
      if (!board) return wrong ?? "the sales board couldn't be read, to see whether Kilo moves cards";
      const column = new Map(board.cards.map((c) => [c.contactId, board.stages.find((s) => s.id === c.stageId)?.name.slice(0, COLUMN) ?? "another column"]));
      const moved = cards.flatMap(({ row, cardOn }) => {
        const now = column.get(cardOn ?? row.kiloId) ?? "no longer open";
        return now === row.card ? [] : [{ id: row.id, now }];
      });
      const at = on.now();
      await on.texts.noteAfter(cards.map((t) => t.row.id), { cardCheckedAt: at }).catch(() => undefined);
      for (const { id, now } of moved) await on.texts.noteAfter([id], { cardMovedTo: now, cardCheckedAt: at }).catch(() => undefined);
      if (moved.length) return wrong ?? "Kilo moved a card when its lead got the text";
    }
    return wrong ?? (texts.length && !numbers.some(Boolean) ? "Kilo didn't say which number the first texts left from" : null);
  };

  // One from every column first, and the next one there when theirs didn't go out or didn't arrive. Without any cards, one person.
  const gotThere = (t: ToSend) => sent.has(t) && !isLost(sent.get(t)?.delivery ?? null);
  const left = new Set(list);
  const columns = new Set(list.flatMap((t) => t.row.card ?? []));
  const open = new Set<string | null>(columns.size ? columns : [null]);
  for (let round = 1; open.size && !halt.why; round++) {
    const firsts = [...open].flatMap((column) => [...left].find((t) => t.row.card === column) ?? []);
    firsts.forEach((t) => left.delete(t));
    await lanes(firsts);
    if (halt.why || !left.size) break;
    halt.why = await look(firsts);
    for (const column of [...open]) {
      if (firsts.some((t) => t.row.card === column && gotThere(t)) || ![...left].some((t) => t.row.card === column)) open.delete(column);
    }
    // None of those with a card got theirs, so nothing could be seen yet: then somebody without one goes before the rest
    if (!open.size && left.size && !list.some(gotThere)) open.add(null);
    if (open.size && round === FIRSTS) halt.why ??= "the first texts didn't get there";
  }
  if (!halt.why) await lanes([...left]);
  if (halt.why) await on.texts.skipRest(send, halt.why).catch(() => undefined);
  await look(list);
}

export const otherNumber = (from: string) => `a text left from the number ending ${from.slice(-4)} and not from ${GYM_NUMBER_SAID}`;
