/**
 * The slides for the founders' meeting, for an assistant that works for one of the founders: look at the
 * deck, make it, change one slide. The assistant brings the words, already agreed in the chat; the ten
 * layouts, their rules and their look are the app's own (lib/deck).
 *
 *  - Only on a clear word: "build it" makes the deck, and a change is made when it is asked for.
 *  - Words on a slide can be private (a prayer point). They aren't kept in our own call log.
 */

import { z } from "zod/v4";

import type { Given } from "../../deck/check";
import type { Deck, Decks } from "../../deck/decks";
import type { SlideNow } from "../../deck/read";
import type { Slide } from "../../deck/slides";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import { DeckRuleError } from "../../deck/check";
import { ChangedSinceError, comingMonday, isRealDay, wholeDay } from "../../deck/decks";
import { GoogleError, linkTo, MovedOnError } from "../../deck/google";
import { blanksIn, layoutName, LAYOUTS, skeleton } from "../../deck/slides";
import { AskError, ReadError, sayable } from "../gym-mcp";
import { inputOf } from "../input";
import { lookUp } from "../look-ups/look-up";
import { pacificToday } from "../look-ups/wording";
import { actingFor, through } from "./acting";

export interface DeckTools {
  decks: Decks;
  founders: typeof founders;
  recordActivity: typeof recordActivity;
  today?: () => string;
}

const line = (most: number) => z.string().max(most);
const SLIDE = z
  .strictObject({
    layout: z.enum(LAYOUTS),
    title: line(200),
    person: line(120).optional().describe("cover: who presents"),
    link: line(500).optional().describe("cover: a link to open, https://"),
    people: z.array(z.strictObject({ name: line(60), line: line(200) })).max(12).optional().describe("people: a line for each person, 15 words at most"),
    numbers: z.array(z.strictObject({ name: line(60), now: line(30), change: line(60).optional().describe("The change ('up 2') or the goal ('goal: 50')") })).max(12).optional().describe("scoreboard: 1 to 4 numbers"),
    takeaway: line(300).optional().describe("scoreboard: what the numbers say, in one line"),
    columns: z.array(line(60)).max(12).optional().describe("table: the names of its columns, 4 at most"),
    rows: z.array(z.array(line(300)).max(12)).max(20).optional().describe("table: its rows, 7 at most, a cell for every column"),
    follow_ups: z.array(line(300)).max(6).optional().describe("question: 2 follow-up questions at most. The question itself is the title"),
    why: line(400).optional().describe("proposal"),
    risk: line(400).optional().describe("proposal: If it goes wrong"),
    decided: line(400).optional().describe("proposal: what was decided"),
    jobs: z.array(z.strictObject({ job: line(200), owner: line(60).optional(), due: line(40).optional() })).max(12).optional().describe("who_does_what: 6 jobs at most"),
    steps: z.array(line(200)).max(12).optional().describe("steps: 6 at most, in order, without their numbers"),
    now: z.number().int().optional().describe("steps: the number of the step they are on"),
    bullets: z.array(z.strictObject({ text: line(400), level: z.number().int().min(1).max(3).optional().describe("1 = a main bullet (default), 2 and 3 = under it") })).max(60).optional().describe("short_bullets: 4 at most, no sub-bullets. full_bullets: with sub-bullets; what doesn't fit goes on by itself on a '(continued)' slide"),
  })
  .describe("One slide. Only its layout, title and the fields of that layout. Leave a word nobody gave you as ____.");

const MEETING = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const LAYOUT_GUIDE =
  "Layouts: cover (title, person, link), people (one line each), scoreboard (numbers, takeaway), table (columns, rows), question (follow_ups), proposal (why, risk, decided), who_does_what (jobs), steps (steps, now), short_bullets, full_bullets (when nothing else clearly fits).";
const CODES = "Never send or read out the codes: they are for deck_update.";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What somebody put there by hand */
const byHand = ({ byHand: { words, things } }: SlideNow) => [...words.map((w) => `  ${w}`), ...(things ? [`  (${things} without words: a picture, a shape or the like)`] : [])];

function wordsOf(s: SlideNow): string[] {
  const hand = byHand(s);
  if (!s.slide) return ["Made or taken apart by hand in Google Slides. Its words can only be changed there:", ...(hand.length ? hand : ["  (nothing on it)"])];
  return [...skeleton(s.slide), ...(hand.length ? ["Added by hand:", ...hand] : [])];
}
const headOf = (s: SlideNow, n: number) => `${n}. ${s.slide ? layoutName(s.slide) : "BY HAND"}`;
const titleOf = (s: SlideNow) => s.slide?.title ?? s.byHand.words[0] ?? "(no words)";
const whole = (s: SlideNow, n: number) => [`${headOf(s, n)} [code ${s.code}]`, ...wordsOf(s)].join("\n");
const inShort = (s: SlideNow, n: number) => `${headOf(s, n)}: ${titleOf(s)} [code ${s.code}]`;

function blanks(slides: { slide: Slide | null }[]): string {
  const open = slides.flatMap(({ slide }, i) => {
    const n = slide ? blanksIn(slide) : 0;
    return n ? [`slide ${i + 1} (${n})`] : [];
  });
  return open.length ? `Still blank: ${open.join(", ")}.` : "Nothing is left blank.";
}

/** What went wrong, in the door's own kinds of error */
function said(err: unknown, changing: boolean): never {
  const nothing = changing ? "Nothing was changed. " : "";
  if (err instanceof ChangedSinceError) {
    const now = err.deck.slides[err.place - 1];
    throw new AskError(`${nothing}Slide ${err.place} isn't as you last read it: it was changed, or the order was. Check that it is the one they mean, and use this code and these words to go on.\n\n${now ? whole(now, err.place) : ""}`);
  }
  if (err instanceof DeckRuleError) throw new AskError(`${nothing}${err.message}`);
  if (err instanceof MovedOnError) throw new AskError(`${nothing}Somebody changed the deck at the same moment. Read it again with deck, then ask again.`);
  if (err instanceof GoogleError) throw new ReadError(`${sayable(err.message)}${changing ? " Nothing was changed." : ""}`);
  throw err;
}

const realDay = (meeting: string | undefined) => {
  if (meeting && !isRealDay(meeting)) throw new AskError(`${meeting} isn't a real day.`);
  return meeting;
};

const look = ({ decks, today = pacificToday }: DeckTools) =>
  lookUp({
    name: "deck",
    title: "The slides for the founders' meeting",
    description:
      "The founders' meeting deck as it is in Google Slides right now, slide by slide, with its link, what is still blank and what somebody added by hand. " +
      "Use it for 'show all', 'what's on slide 4', 'send me the link', and before deck_update, which needs each slide's code. With no day: the coming Monday's deck, else the latest. " +
      "It knows the decks made with deck_create. Older ones are only in Google Drive.",
    input: { meeting: MEETING.describe("The meeting's day, YYYY-MM-DD. Leave out for the coming Monday.") },
    note: `Show a slide the way it is written here, without its code. ${CODES} If there is no deck yet, the slides are still in the chat: offer to build them, and build only on a clear yes.`,
    run: async ({ meeting }) => {
      try {
        const deck = await decks.read(realDay(meeting), today());
        if (!deck) return { data: { deck: null }, text: meeting ? `There is no deck for ${wholeDay(meeting)}.` : "There is no deck yet." };
        const { file, slides } = deck;
        return {
          data: { meeting: file.meeting, name: file.name, link: linkTo(file.id), slides: slides.map((s, i) => ({ number: i + 1, code: s.code, slide: s.slide, byHand: s.byHand })) },
          text: [`The deck for ${wholeDay(file.meeting)}, "${file.name}": ${count(slides.length, "slide")}`, linkTo(file.id), blanks(slides), ...slides.map((s, i) => `\n${whole(s, i + 1)}`)].join("\n"),
        };
      } catch (err) {
        return said(err, false);
      }
    },
  });

const make = ({ decks, founders, recordActivity, today = pacificToday }: DeckTools): GymTool => ({
  name: "deck_create",
  title: "Build the meeting's slides",
  description:
    "MAKES the founders' meeting deck in Google Slides, styled, from the skeleton agreed in the chat. Only when the person you work for clearly says to build it ('build it'), never while the skeleton is still being talked about. " +
    "Send every slide, in order, with exactly the words of the skeleton. Slide 1 is the cover; the app puts the meeting's day on it. " +
    `${LAYOUT_GUIDE} ` +
    "Nobody's email address, password or login goes on a slide. If a slide breaks a rule nothing is made, and the answer says which slide and why: shorten it with them, don't cut words yourself. " +
    "There is one deck for each meeting: when there is one already, change it with deck_update. The answer has the link.",
  input: inputOf({
    slides: z.array(SLIDE).min(1).max(30),
    meeting: MEETING.describe("The meeting's day, YYYY-MM-DD. Leave out for the coming Monday (today, when today is one)."),
    another: z.boolean().optional().describe("true only when they clearly ask for a second deck for the same meeting. The first one stays as it is."),
  }),
  changes: "adds",
  notKept: ["slides"],
  run: async (args, caller) => {
    const { slides, meeting, another = false } = args as { slides: Given[]; meeting?: string; another?: boolean }; // checked against `input` before it gets here
    const day = realDay(meeting) ?? comingMonday(today());
    if (day < today()) throw new AskError(`Nothing was made: ${wholeDay(day)} has passed. Today is ${wholeDay(today())}.`);
    try {
      const acting = await actingFor(caller, founders);
      const made = await decks.make(day, slides, another);
      if ("already" in made) return `Not made again: there is already a deck for ${wholeDay(day)}, "${made.already.name}".\n${linkTo(made.already.id)}\nTo change it, read it with deck, then use deck_update.`;
      const { file, deck, asSent, coverAdded } = made;
      await recordActivity({ userId: acting.me.userId, kind: "deck_changed", subjectType: "deck", subjectId: file.id, summary: `Meeting slides ${through(caller)}: made "${file.name}"` });
      const head = [`Built "${file.name}" for ${wholeDay(day)}.`, linkTo(file.id), ...(coverAdded ? ["A cover with the day was put in front, as slide 1: the other slides count on from 2."] : [])];
      if (!deck) return [...head, "It couldn't be read back just now. Look at it with deck before you change anything."].join("\n");
      return [...head, ...(asSent ? [] : ["Google shows some of it differently from what was sent. Ask them to look it over."]), blanks(deck.slides), "", ...deck.slides.map((s, i) => inShort(s, i + 1)), "", CODES].join("\n");
    } catch (err) {
      return said(err, true);
    }
  },
});

const ACTIONS = {
  change: { needs: ["slide", "code", "content"], takes: [] },
  add: { needs: ["content"], takes: ["slide"] },
  remove: { needs: ["slide", "code"], takes: [] },
  move: { needs: ["slide", "code", "to"], takes: [] },
} satisfies Record<string, { needs: string[]; takes: string[] }>;
type Action = keyof typeof ACTIONS;
interface Update {
  action: Action;
  slide?: number;
  code?: string;
  content?: Given;
  to?: number;
  meeting?: string;
}

/** All of what was asked, or none of it */
function checkAsked({ action, meeting: _meeting, ...rest }: Update) {
  const { needs, takes }: { needs: readonly string[]; takes: readonly string[] } = ACTIONS[action];
  const given = Object.keys(rest).filter((name) => rest[name as keyof typeof rest] !== undefined);
  const missing = needs.filter((name) => !given.includes(name));
  if (missing.length) throw new AskError(`Nothing was changed: ${action} needs ${missing.join(", ")}.${missing.includes("code") ? " Read the deck first with deck: each slide has its code there." : ""}`);
  const unused = given.filter((name) => !needs.includes(name) && !takes.includes(name));
  if (unused.length) throw new AskError(`Nothing was changed: ${action} doesn't use ${unused.join(" or ")}.`);
}

const update = ({ decks, founders, recordActivity, today = pacificToday }: DeckTools): GymTool => ({
  name: "deck_update",
  title: "Change one slide",
  description:
    "CHANGES one slide of the founders' meeting deck in Google Slides. Only when the person you work for asks for it. The link stays the same, and every other slide is left alone. Each call does one thing:\n" +
    "change = slide, code, and content: the whole slide as it should be now, with every word that stays. To change one word, copy the slide as deck shows it and change that word. Another layout redraws the slide.\n" +
    "add = content, and slide for the place it gets (left out: at the end). remove = slide, code. move = slide, code, to.\n" +
    "slide is the number on screen, from 1. code comes from deck or from the last answer, and proves you read the slide as it is now: somebody may have typed on it. If it says the slide has changed, go on from the words it gives. " +
    "If it says no, say why, and don't try another way around it.",
  input: inputOf({
    action: z.enum(Object.keys(ACTIONS) as [Action, ...Action[]]),
    slide: z.number().int().min(1).max(60).optional(),
    code: z.string().max(20).optional(),
    content: SLIDE.optional(),
    to: z.number().int().min(1).max(60).optional().describe("move: the number it gets"),
    meeting: MEETING.describe("The meeting's day, YYYY-MM-DD. Leave out for the coming Monday's deck, else the latest."),
  }),
  changes: "replaces",
  notKept: ["content"],
  run: async (given, caller) => {
    const args = given as unknown as Update; // checked against `input` before it gets here
    checkAsked(args);
    const { action, slide: n = 0, code = "", content, to = 0 } = args;
    const meeting = realDay(args.meeting);
    const place = { slide: n, code };
    const note = (deck: Deck | null, what: string) =>
      actingFor(caller, founders).then(({ me }) => recordActivity({ userId: me.userId, kind: "deck_changed", subjectType: "deck", subjectId: deck?.file.id ?? "deck", summary: `Meeting slides ${through(caller)}: ${what}${deck ? ` in "${deck.file.name}"` : ""}` }));
    /** The change is made: a deck that can't be read back must not make it look otherwise */
    const after = (said: string, deck: Deck | null, slides: (d: Deck) => string[]) =>
      [said, ...(deck ? [linkTo(deck.file.id), blanks(deck.slides), "", ...slides(deck), "", CODES] : ["The deck couldn't be read back just now. Look at it with deck."])].join("\n");
    const touchedOnly = (touched: number[]) => (deck: Deck) => deck.slides.flatMap((s, i) => (touched.includes(i + 1) ? [whole(s, i + 1)] : []));
    const order = (deck: Deck) => deck.slides.map((s, i) => inShort(s, i + 1));
    try {
      await actingFor(caller, founders);
      if (action === "change" && content) {
        const { was, deck, touched } = await decks.change(place, content, meeting, today());
        if (deck && !touched.length) return `Nothing to change: slide ${n} says that already.`;
        await note(deck, `changed slide ${n}, "${titleOf(was)}"`);
        return after(`Changed slide ${n}.${touched.length > 1 ? ` It goes on on slide ${touched.slice(1).join(" and ")}: the words didn't fit on one.` : ""}`, deck, touchedOnly(touched));
      }
      if (action === "add" && content) {
        const added = await decks.add(args.slide, content, meeting, today());
        if ("already" in added) return `Not added again: slide ${added.already} says exactly that.`;
        await note(added.deck, `added "${content.title}"`);
        return after(`Added ${added.touched.length ? `slide ${added.touched.join(" and ")}` : "the slide"}.`, added.deck, order);
      }
      if (action === "remove") {
        const { was, deck } = await decks.remove(place, meeting, today());
        await note(deck, `took out slide ${n}, "${titleOf(was)}"`);
        return after(`Took out slide ${n}. It said:\n${wordsOf(was).join("\n")}\nTo put it back, add it again with these words, or use File > Version history in Google Slides.\n`, deck, order);
      }
      const { was, deck, touched } = await decks.move(place, to, meeting, today());
      if (deck && !touched.length) return `Nothing to change: it is slide ${n} already.`;
      await note(deck, `moved "${titleOf(was)}" from ${n} to ${to}`);
      return after(`Moved "${titleOf(was)}" from slide ${n} to ${to}.`, deck, order);
    } catch (err) {
      return said(err, true);
    }
  },
});

export const deckTools = (gym: DeckTools): GymTool[] => [look(gym), make(gym), update(gym)];
