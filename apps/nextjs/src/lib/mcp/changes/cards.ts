/**
 * Birthday cards, for an assistant that works for one of the founders: see one, change one, send one to
 * a founder. The cards are made by lib/celebrations/service.ts, as they are for G1 Bot. Posting one in
 * GroupMe stays a founder's own step, and "posted" is said on the card's task (task_update).
 *
 *  - The picture is part of the answer, so the founder sees it where they asked.
 *  - A drawing can take longer than an assistant waits. The work goes on after the answer (`keepGoing`),
 *    how it ended goes into the activity record, and card_show says which: done, still being drawn, or
 *    failed and why.
 *  - One change to a card at a time (`claimCard`). A second one while the first is being drawn is refused.
 *  - A card goes to a founder once (`claimSend`), as the picture it is now.
 *  - card_edit and a "yes" to a GroupMe picture send the picture to OpenAI (Tony's decision, Nov 12, 2026).
 */

import sharp from "sharp";
import { z } from "zod/v4";

import type { fetchMemberPhoto } from "../../celebrations/photo";
import type * as Library from "../../celebrations/service";
import type { ActivityInput, claimCard, claimSend, lastCardChange, recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { Answer, Caller, GymTool, Picture } from "../gym-mcp";
import { CardChangeError, CardHalfSentError, cardLink } from "../../celebrations/service";
import { SlackRefusedError } from "../../team/notify";
import { firstName } from "../../team/people";
import { AskError, sayable } from "../gym-mcp";
import { inputOf } from "../input";
import { ymdDay } from "../look-ups/marketing";
import { pacific } from "../look-ups/wording";
import { actingFor, named, through } from "./acting";

export type Cards = Pick<typeof Library, "cardPicture" | "decidePhoto" | "editCard" | "getCard" | "photoSuggestion" | "rebuildCard" | "renderCard" | "sendCard"> & {
  founders: typeof founders;
  fetchMemberPhoto: typeof fetchMemberPhoto;
  recordActivity: typeof recordActivity;
  lastCardChange: typeof lastCardChange;
  claimCard: typeof claimCard;
  claimSend: typeof claimSend;
  /** Let work finish after the answer has gone out */
  keepGoing: (work: Promise<unknown>) => void;
  /** Wait, in milliseconds (tests don't) */
  pause: (ms: number) => Promise<void>;
};

type Card = Library.Card;

/** How long one answer waits for a drawing: the door gives up at 55 seconds (gym-mcp.ts) */
const WAIT_MS = 40_000;
/** /api/mcp is stopped after 5 minutes (maxDuration), and a drawing with it */
const LONGEST_MS = 5 * 60_000;
/** The same picture to the same founder within this time is one message, not two */
const SENT_AGAIN_MS = 10 * 60_000;
/** How long a send waits for the picture, so there is time left for Slack */
const LOAD_MS = 25_000;

const CARD_ID = z.string().uuid().describe("The card's id, from celebrations");

const label = (c: Card) => `${c.memberName}'s ${c.type} card (${ymdDay(c.occasionDate)})`;
const ago = (at: Date) => {
  const seconds = Math.max(1, Math.round((Date.now() - at.getTime()) / 1000));
  return seconds < 100 ? `${seconds} seconds ago` : `${Math.round(seconds / 60)} minutes ago`;
};
const why = (err: unknown) => sayable(err instanceof Error ? err.message : String(err));

async function find(cards: Cards, id: string): Promise<Card> {
  const card = await cards.getCard(id);
  if (!card) throw new AskError(`Nothing was changed: no card has the id ${id}. Look it up with celebrations.`);
  return card;
}

const stillDrawing = (last: { kind: string; at: Date } | null) => last?.kind === "card_change_started" && Date.now() - last.at.getTime() < LONGEST_MS;

async function toShow(image: Buffer): Promise<Picture> {
  const jpeg = await sharp(image).rotate().flatten({ background: "#ffffff" }).resize({ width: 1080, height: 1080, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return { mimeType: "image/jpeg", data: jpeg.toString("base64") };
}

const look = (c: Card) =>
  [
    `design ${c.themeKey}`,
    c.photoSource ? `with their photo${c.photoSource === "groupme" ? " (from GroupMe)" : ""}` : c.usePhoto ? "no photo" : "photo turned off",
    ...(c.headline !== null || c.subline !== null ? ["own words"] : []),
    ...(c.backgroundUrl ? ["own background"] : []),
    ...(c.aiEditPrompt ? [`redrawn by the AI ("${c.aiEditPrompt.slice(0, 80)}")`] : []),
  ].join(", ");

const STATUS = { ready: "waiting to be posted", posted: "posted", skipped: "skipped" };

/** The card's picture as it is now, when it can be had within `ms` */
const pictureOf = (cards: Cards, card: Card, ms: number) => Promise.race([cards.cardPicture(card), cards.pause(ms).then(() => null)]).catch(() => null);

/** The card as it is now, with its picture */
async function shown(cards: Cards, id: string, first: string[]): Promise<Answer> {
  const card = await find(cards, id);
  const lines = [...first, `${label(card)}: ${STATUS[card.status]}. ${look(card)}. Drawn ${pacific(card.renderedAt?.toISOString())}.`];
  const image = await pictureOf(cards, card, WAIT_MS);
  const picture = image && (await toShow(image));
  return {
    text: [...lines, ...(picture ? [] : ["The picture itself couldn't be loaded just now. Try card_show again in half a minute, or open the link."]), `To open or save it: ${cardLink(card)}`].join("\n"),
    pictures: picture ? [picture] : [],
  };
}

const cardShow = (cards: Cards): GymTool => ({
  name: "card_show",
  title: "Show a birthday card",
  description:
    "Shows one card's picture as it is now, with a link to save it from. Get the id from celebrations. One call per card. " +
    "Use it for 'show me her card', and after a change that was still being drawn: it says when it is done, or why it failed.",
  input: inputOf({ id: CARD_ID }),
  run: async (given) => {
    const card = await find(cards, given.id as string);
    if (!card.imageUrl) return `${label(card)} hasn't been drawn yet.`;
    const last = await cards.lastCardChange(card.id);
    if (last && stillDrawing(last)) return `A change to ${label(card)} is still being drawn (started ${ago(last.at)}). Look again in about half a minute. Don't ask for the change again.`;
    if (last?.kind === "card_change_started") return shown(cards, card.id, [`The last change (${pacific(last.at.toISOString())}) never finished, so this is the card before it.`]);
    return shown(cards, card.id, last?.kind === "card_change_failed" ? [`The last change didn't work (${pacific(last.at.toISOString())}): ${last.summary}`] : []);
  },
});

interface Change {
  doing: string;
  kind: "card_changed" | "card_photo_decided";
  done: string;
  work: (userId: string) => Promise<string>;
  /** After a drawing that failed: whether what they asked for was saved before that, and comes with the next one */
  saved: () => Promise<boolean>;
}

/** Make a change that may take longer than the assistant waits, and show what came of it */
async function draw(cards: Cards, caller: Caller, card: Card, change: Change): Promise<string | Answer> {
  const { me } = await actingFor(caller, cards.founders);
  const { userId, slackUserId } = me;
  if (!slackUserId) throw new AskError(`Nothing was changed: ${firstName(me)} has no Slack account on file, and the record of card changes needs one.`);
  const since = await cards.claimCard(card.id, { userId, slackUserId }, `Started ${change.doing} ${through(caller)}`, LONGEST_MS);
  if (since) throw new AskError(`Nothing was changed: another change to ${label(card)} is still being drawn (started ${ago(since)}). Look at it with card_show first, then ask again.`);
  const record = (kind: ActivityInput["kind"], summary: string) => cards.recordActivity({ userId, slackUserId, kind, subjectType: "card", subjectId: card.id, summary: `${summary} ${through(caller)}` });
  const outcome = change.work(userId).then(
    async (said) => (await record(change.kind, change.done), { said, failed: false }),
    async (err: unknown) => {
      if (err instanceof CardChangeError) {
        await record("card_change_failed", `Couldn't finish ${change.doing}: ${err.message}`);
        return { said: `Nothing was changed: ${err.message}`, failed: true };
      }
      const next = (await change.saved().catch(() => false))
        ? "What was asked for is saved, though, and comes with the next drawing: to try that once more, use card_rebuild with nothing but the id"
        : "Try once more at most";
      await record("card_change_failed", `Couldn't finish ${change.doing}: ${why(err)}. ${next}.`);
      return { said: `It didn't work, and the picture is as it was. The drawing failed: ${why(err)}. ${next}.`, failed: true };
    },
  );
  cards.keepGoing(outcome);
  const soon = await Promise.race([outcome, cards.pause(WAIT_MS)]);
  if (!soon) return `Not finished yet: ${change.doing} takes a while and goes on by itself. Look with card_show in about half a minute, and say it's done only when card_show shows it. Don't ask for the change again.`;
  if (soon.failed) throw new AskError(soon.said);
  return shown(cards, card.id, [soon.said]);
}

const described = (card: Library.RenderedCard) =>
  `design ${card.themeKey}; words "${card.headline}"${card.subline ? ` / "${card.subline}"` : " (no second line)"}; photo ${card.photo}; background ${card.background}`;

/** A card's parts, and what was decided about a GroupMe picture: to see whether a change was saved */
const partsOf = (c: Card | null) => JSON.stringify([c?.themeKey, c?.headline, c?.subline, c?.usePhoto, c?.backgroundUrl]);
const decisionOn = (m: { status: string; decidedAt: Date | null }) => JSON.stringify([m.status, m.decidedAt]);

const PARTS = {
  id: CARD_ID,
  design: z.string().max(60).optional().describe("A design's name from celebrations, or 'next' for a different one"),
  headline: z.string().max(120).optional().describe("The new words, exactly as they should read. 'design' puts the design's own back."),
  subline: z.string().max(120).optional().describe("The new second line, exactly as it should read. 'design' puts the design's own back; 'none' takes the line off."),
  photo: z.enum(["on", "off"]).optional().describe("off = the layout without a photo"),
  background: z.enum(["new", "design"]).optional().describe("new = new art for this card alone (about half a minute); design = back to the design's own"),
  backgroundHint: z.string().max(300).optional().describe("With background new: what they asked for, 'more blue, fewer weights'"),
};

const cardRebuild = (cards: Cards): GymTool => ({
  name: "card_rebuild",
  title: "Change a birthday card's words, photo or design",
  description:
    "CHANGES one card: puts it together again from its parts, and shows it. Only when the person you work for asks for it. Give only the parts they asked to change; the rest stay. " +
    "Use it for the words (spelled exactly as given), the photo on or off, another design, or another background. For its look or feel ('more fun', 'warmer'), use card_edit. " +
    "It takes off whatever card_edit drew, so with both to do, do this first. With no part given it draws the card again as designed: that is how to undo card_edit.",
  input: inputOf(PARTS),
  changes: "replaces",
  run: async (given, caller) => {
    const { id, ...parts } = given as z.infer<z.ZodObject<typeof PARTS>>; // checked against `input` before it gets here
    if (parts.backgroundHint && parts.background !== "new") throw new AskError("Nothing was changed: backgroundHint goes with background new.");
    const own = (words?: string) => (words?.trim().toLowerCase() === "design" ? "" : words);
    const card = await find(cards, id);
    const wanted = Object.keys(parts).length ? { ...parts, headline: own(parts.headline), subline: own(parts.subline) } : null;
    return draw(cards, caller, card, {
      doing: `rebuilding ${label(card)}`,
      kind: "card_changed",
      done: `Rebuilt ${label(card)} from its parts${wanted ? ` (${Object.keys(parts).join(", ")})` : ""}`,
      work: async () => `Rebuilt: ${described(await (wanted ? cards.rebuildCard(card.id, wanted) : cards.renderCard(card.id)))}.`,
      saved: async () => partsOf(await cards.getCard(card.id)) !== partsOf(card),
    });
  },
});

const EDIT = { id: CARD_ID, instruction: z.string().min(3).max(600).describe("What they asked for, in their own words: 'make it more fun, add balloons'") };

const cardEdit = (cards: Cards): GymTool => ({
  name: "card_edit",
  title: "Have the AI redraw a birthday card",
  description:
    "CHANGES one card: the image model redraws it the way the person you work for asked, and shows it. Only when they ask for it. For its look or feel: 'more fun', 'warmer colors', 'add balloons', 'make the photo bigger'. " +
    "The card goes to OpenAI with the member's photo on it, and comes back in up to a minute or two. Each edit starts from the card as it is now, so one can build on another. " +
    "For the words, use card_rebuild, which spells them exactly. To undo what the AI drew, use card_rebuild with nothing but the id. Look at the result: if a name or a face came out wrong, say so.",
  input: inputOf(EDIT),
  changes: "replaces",
  run: async (given, caller) => {
    const { id, instruction } = given as z.infer<z.ZodObject<typeof EDIT>>; // checked against `input` before it gets here
    const card = await find(cards, id);
    return draw(cards, caller, card, {
      doing: `redrawing ${label(card)}`,
      kind: "card_changed",
      done: `Had the AI redraw ${label(card)}: "${instruction.trim().slice(0, 120)}"`,
      work: async () => (await cards.editCard(card.id, instruction), "Redrawn as asked."),
      saved: () => Promise.resolve(false),
    });
  },
});

const PHOTO = {
  id: CARD_ID,
  decision: z.enum(["show", "use", "reject"]),
  note: z.string().max(300).optional().describe("use: who the member is in the picture, in the founder's words ('the woman on the left'). Needed when more than one person is in it."),
};

const cardPhoto = (cards: Cards): GymTool => ({
  name: "card_photo",
  title: "A member's GroupMe picture for their card",
  description:
    "CHANGES which picture a card may use, for a member with no photo in GymMaster but a likely one in the members' GroupMe group (celebrations says it is waiting for a founder's yes or no). " +
    "show = show that picture here and ask: use it or not, and if several people are in it, which one is the member? use = the person you work for said yes. It goes to OpenAI once to make a clean portrait of just the member, and the card is drawn again with it. reject = they said no; it is never suggested again. " +
    "Only on their clear yes or no, after they have seen it: never decide yourself. The answer is kept for every later card of that member.",
  input: inputOf(PHOTO),
  changes: "replaces",
  run: async (given, caller) => {
    const { id, decision, note } = given as z.infer<z.ZodObject<typeof PHOTO>>; // checked against `input` before it gets here
    const card = await find(cards, id);
    const suggested = await cards.photoSuggestion(card.id).catch((err: unknown) => {
      if (err instanceof CardChangeError) throw new AskError(`Nothing was changed: ${err.message}`);
      throw err;
    });
    const { match } = suggested;
    if (decision !== "show") {
      const yes = decision === "use";
      return draw(cards, caller, card, {
        doing: yes ? `making a portrait for ${label(card)}` : `taking the GroupMe picture off ${label(card)}`,
        kind: "card_photo_decided",
        done: yes ? `Approved the GroupMe picture for ${label(card)}; portrait made` : `Turned down the GroupMe picture for ${label(card)}`,
        work: async (userId) => {
          const decided = await cards.decidePhoto(card.id, decision, userId, note);
          const now = decided.card ? ` The card is now: ${described(decided.card)}.` : " This card was already posted or skipped, so it wasn't drawn again.";
          return yes ? `Approved "${match.nickname}"'s GroupMe picture; the portrait made from it is kept for later cards.${now}` : `Turned down "${match.nickname}"'s GroupMe picture; it won't be suggested again.${now}`;
        },
        saved: async () => decisionOn((await cards.photoSuggestion(card.id)).match) !== decisionOn(match),
      });
    }
    const { me } = await actingFor(caller, cards.founders);
    const image = await cards.fetchMemberPhoto(match.sourceImageUrl);
    if (!image) throw new AskError(`Nothing was changed: ${match.nickname}'s GroupMe picture couldn't be downloaded. They may have taken it off.`);
    await cards.recordActivity({ userId: me.userId, kind: "card_photo_shown", subjectType: "card", subjectId: card.id, summary: `Showed them the GroupMe picture of "${match.nickname}" for ${label(card)}; waiting for use it / no ${through(caller)}` });
    const sure = match.exactName ? "the same name" : "a name that only partly matches, so check it's the same person";
    return {
      text: `The GroupMe picture for ${label(card)}: "${match.nickname}" in the members' group (${sure}). So far: ${match.status}.\nAsk: use it, or not? If several people are in it, which one is ${card.memberName.split(" ")[0]}? Say once that an AI will clean it up into a portrait.`,
      pictures: [await toShow(image)],
    };
  },
});

const SEND = {
  id: CARD_ID,
  to: z.string().max(60).describe("The founder who gets it, by first name. 'me' is the person you work for."),
  text: z.string().max(500).optional().describe("One line to go with it, in their words. Left out: whose card it is, and the date."),
};

const cardSend = (cards: Cards): GymTool => ({
  name: "card_send",
  title: "Send a birthday card to a founder in Slack",
  description:
    "MESSAGES a founder: sends one card's picture to them in Slack, as a direct message from the gym's bot. Only when the person you work for asks for it to be sent to that founder. It goes out at once and can't be taken back, so if they didn't say who, ask. " +
    "To show the card to the person you work for, use card_show: this is for someone else, or when they want it in Slack.",
  input: inputOf(SEND),
  changes: "sends",
  run: async (given, caller) => {
    const { id, to, text } = given as z.infer<z.ZodObject<typeof SEND>>; // checked against `input` before it gets here
    const { all, me } = await actingFor(caller, cards.founders);
    const founder = named(to, { all, me });
    const card = await find(cards, id);
    const { userId, slackUserId } = founder;
    const who = userId === me.userId ? "you" : firstName(founder);
    if (!slackUserId) throw new AskError(`Nothing was sent: ${firstName(founder)} has no Slack account on file.`);
    if (!card.imageUrl) throw new AskError(`Nothing was sent: ${label(card)} hasn't been drawn yet.`);
    if (stillDrawing(await cards.lastCardChange(card.id))) throw new AskError(`Nothing was sent: a change to ${label(card)} is still being drawn. Look at it with card_show first, then send it.`);
    // The picture is fetched first, so what goes out is the card as it is now
    const picture = await pictureOf(cards, card, LOAD_MS);
    if (!picture) throw new AskError(`Nothing was sent: the picture of ${label(card)} can't be loaded just yet. Try once more in half a minute.`);
    const already = await cards.claimSend(card, { userId, slackUserId }, `Started sending ${label(card)} ${through(caller)}`, SENT_AGAIN_MS);
    if (already) return already.sent ? `Not sent again: ${who} got this same picture ${ago(already.at)}.` : `Not sent again: it is on its way to ${who} right now (since ${ago(already.at)}).`;
    try {
      await cards.sendCard(card.id, slackUserId, text, undefined, { through: through(caller), picture });
    } catch (err) {
      if (err instanceof CardHalfSentError) throw new AskError(`Only the words went to ${who} in Slack: Slack didn't take the picture. Say so, and send it again only if they ask, because it is a second message.`);
      const refused = err instanceof CardChangeError || err instanceof SlackRefusedError;
      await cards.recordActivity({ userId, slackUserId, kind: "card_send_failed", subjectType: "card", subjectId: card.id, summary: `${refused ? `Couldn't send ${label(card)} (${why(err)})` : `Tried to send ${label(card)}, and can't tell whether it arrived`} ${through(caller)}` });
      if (refused) throw new AskError(`Nothing was sent: ${why(err).replace(/\.$/, "")}.`);
      throw err;
    }
    return `Sent ${label(card)} to ${who} in Slack, as a direct message from the gym's bot.`;
  },
});

export const cardTools = (cards: Cards): GymTool[] => [cardShow(cards), cardRebuild(cards), cardEdit(cards), cardPhoto(cards), cardSend(cards)];
