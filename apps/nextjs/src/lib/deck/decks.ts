/**
 * The founders' meeting decks: one Google Slides file for each meeting, found again by its day.
 *
 *  - A deck is made in one go or not at all: a file that came out half built is thrown away and never
 *    counts as the meeting's deck.
 *  - A change touches one slide, and only the pieces of it that differ. It needs the code the slide had
 *    when it was last read, so nothing somebody typed in Google Slides is written over unseen.
 *  - Nothing is lost for good: Google keeps every earlier version (File > Version history).
 */

import { randomInt } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { Given } from "./check";
import type { Bases, Random, SlidesRequest } from "./draw";
import type { DeckFile, GoogleDecks } from "./google";
import type { SlideNow } from "./read";
import type { Slide } from "./slides";
import { checked, DeckRuleError } from "./check";
import { change, create, inOrder, sampleFor } from "./draw";
import { basesOf, readDeck } from "./read";
import { daysNamed } from "./slides";

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
export const randomLetters: Random = (n) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join("");

const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const part = (day: string, options: Intl.DateTimeFormatOptions) => noon(day).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
/** "Monday, January 4, 2027" */
export const wholeDay = (day: string) => part(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const isMonday = (day: string) => noon(day).getUTCDay() === 1;
const meetingName = (day: string) => (isMonday(day) ? "Monday Meeting" : "Founders Meeting");
/** As every deck in the folder is called: "January 4_Monday Meeting" */
const fileName = (day: string, nth: number) => `${part(day, { month: "long", day: "numeric" })}_${meetingName(day)}${nth > 1 ? ` v${nth}` : ""}`;
/** Today if it is a Monday, else the one that is coming */
export function comingMonday(today: string): string {
  const day = noon(today);
  day.setUTCDate(day.getUTCDate() + ((8 - day.getUTCDay()) % 7));
  return day.toISOString().slice(0, 10);
}
export const isRealDay = (day: string) => !Number.isNaN(noon(day).getTime()) && noon(day).toISOString().startsWith(day);

/** The first slide says which day it is for. Another day in its title would be last week's, left in. */
function dated(slide: Slide, meeting: string): Slide {
  if (slide.layout !== "cover") return slide;
  const named = daysNamed(`${slide.title} ${slide.person ?? ""}`);
  if (named.some((d) => d !== meeting.slice(5))) throw new DeckRuleError(`The first slide names another day than the deck's own, which is ${wholeDay(meeting)}.`);
  return { ...slide, date: named.length ? null : wholeDay(meeting) };
}

export interface Deck {
  file: DeckFile;
  slides: SlideNow[];
}
interface Opened extends Deck {
  revision?: string;
  layouts: Bases | null;
}

export interface Place {
  /** As the slides are counted on screen, from 1 */
  slide: number;
  code: string;
}

/** The slide on that place isn't the one that was read: somebody changed it, or the order, in between */
export class ChangedSinceError extends Error {
  constructor(
    readonly place: number,
    readonly deck: Deck,
  ) {
    super(`slide ${place} isn't as it was last read`);
  }
}

export function decksWith(google: GoogleDecks, pause: (ms: number) => Promise<unknown>, random: Random = randomLetters) {
  /** That meeting's deck. With no day: the coming Monday's, else the latest there is. */
  async function find(meeting: string | undefined, today: string): Promise<DeckFile | null> {
    const all = await google.list();
    if (meeting) return all.find((f) => f.meeting === meeting) ?? null;
    return all.find((f) => f.meeting === comingMonday(today)) ?? all[0] ?? null;
  }

  async function open(file: DeckFile): Promise<Opened> {
    const deck = await google.open(file.id);
    return { file, slides: readDeck(deck), revision: deck.revisionId, layouts: basesOf(deck.layouts, file.layouts) };
  }

  /** The deck to change. One that was made a moment ago can take Google a few seconds to find. */
  async function toChange(meeting: string | undefined, today: string): Promise<Opened> {
    for (const wait of [0, 1500, 3000]) {
      if (wait) await pause(wait);
      const file = await find(meeting, today);
      if (file) return open(file);
    }
    throw new DeckRuleError(meeting ? `There is no deck for ${wholeDay(meeting)}.` : "There is no deck yet.");
  }

  function at(deck: Opened, { slide, code }: Place): SlideNow {
    const there = deck.slides[slide - 1];
    if (!there) throw new DeckRuleError(`The deck has ${deck.slides.length} slides, so there is no slide ${slide}.`);
    if (there.code !== code) throw new ChangedSinceError(slide, deck);
    return there;
  }

  const layoutsIn = (deck: Opened) => {
    if (!deck.layouts) throw new DeckRuleError("The deck no longer has the Elev8 layouts (its theme was changed by hand), so no slide can be drawn in it.");
    return deck.layouts;
  };
  /** Draws slides one after the other, from that place on (counted from 0) */
  const drawAt = (slides: Slide[], place: number, layouts: Bases) => {
    const made = slides.map((slide, i) => create(slide, layouts, place + i, random));
    return { requests: made.flatMap((m) => m.requests), ids: made.map((m) => m.id) };
  };

  /** The deck as it is after a change, and which slides were touched, counted from 1. Null when it was changed but can't be read back. */
  async function done(deck: Opened, requests: SlidesRequest[], ids: string[]): Promise<{ deck: Deck | null; touched: number[] }> {
    await google.change(deck.file.id, requests, deck.revision);
    const now = await open(deck.file).catch(() => null);
    return { deck: now, touched: now ? ids.map((id) => now.slides.findIndex((s) => s.id === id) + 1).filter(Boolean) : [] };
  }

  return {
    async read(meeting: string | undefined, today: string): Promise<Deck | null> {
      const file = await find(meeting, today);
      return file && open(file);
    },

    /** Makes the meeting's deck. `already`: there is one, and nothing was made. */
    async make(meeting: string, given: Given[], another: boolean): Promise<{ already: DeckFile } | { file: DeckFile; deck: Deck | null; asSent: boolean; coverAdded: boolean }> {
      const slides = checked(given.map((g, i) => ({ given: g, name: `Slide ${i + 1}` }))).flat();
      const coverAdded = slides[0]?.layout !== "cover";
      if (coverAdded) slides.unshift({ layout: "cover", title: meetingName(meeting), person: null, link: null, date: null });
      const all = slides.map((slide, i) => (i ? slide : dated(slide, meeting)));

      const same = (await google.list()).filter((f) => f.meeting === meeting);
      if (same[0] && !another) return { already: same[0] };

      const name = fileName(meeting, same.length + 1);
      const id = await google.start(name);
      try {
        const empty = await google.open(id);
        const sampleIds = (empty.slides ?? []).map((s) => s.objectId);
        const layoutIds = (empty.slides ?? []).map((s) => s.slideProperties?.layoutObjectId ?? "");
        const samples = basesOf(empty.slides, sampleIds);
        const layouts = basesOf(empty.layouts, layoutIds);
        if (!layouts) throw new Error("the deck's template came out of Google without its layouts");
        // Copies of the samples have the page number on them. Without usable samples the slides come from the layouts, as an added one does.
        const copies = samples && all.map((slide) => ({ ...create(slide, samples, "copy", random), sample: sampleFor(slide, samples) }));
        const requests = copies ? [...copies.flatMap((c) => c.requests), ...inOrder(sampleIds, copies)] : [...drawAt(all, 0, layouts).requests, ...sampleIds.map((objectId) => ({ deleteObject: { objectId } }))];
        await google.change(id, requests);
        await google.finished(id, meeting, layoutIds);
        const file: DeckFile = { id, name, meeting, createdAt: "", layouts: layoutIds };
        const deck = await open(file).catch(() => null);
        return { file, deck, asSent: !deck || isDeepStrictEqual(deck.slides.map((s) => s.slide), all), coverAdded };
      } catch (err) {
        await google.trash(id).catch(() => undefined);
        throw err;
      }
    },

    /** One slide with other words, or another layout. Full bullets that no longer fit go on in a new slide after it. */
    async change(place: Place, given: Given, meeting: string | undefined, today: string) {
      const deck = await toChange(meeting, today);
      const now = at(deck, place);
      if (!now.slide) throw new DeckRuleError(`Slide ${place.slide} was made or taken apart by hand in Google Slides, so its words can only be changed there. It can be moved or taken out here, and a new one added.`);
      const [[first, ...more] = []] = checked([{ given, name: `Slide ${place.slide}`, was: now.slide }]);
      if (!first) throw new Error("a slide that passed the check is gone");
      const slide = first.layout === "cover" && now.slide.layout === "cover" && now.slide.date ? dated(first, deck.file.meeting) : first;

      const after = more.length ? drawAt(more, place.slide, layoutsIn(deck)) : { requests: [], ids: [] };
      const inPlace = slide.layout === now.slide.layout ? change(now.id, now.slide, slide, now.pieces, random) : null;
      if (inPlace) {
        const requests = [...inPlace, ...after.requests];
        return requests.length ? { was: now, ...(await done(deck, requests, [now.id, ...after.ids])) } : { was: now, deck, touched: [] };
      }
      if (now.byHand.words.length || now.byHand.things) throw new DeckRuleError(`Slide ${place.slide} would have to be drawn anew, and somebody put something on it by hand that would be lost. Change it in Google Slides, or add a new slide next to it.`);
      const anew = drawAt([slide, ...more], place.slide - 1, layoutsIn(deck));
      return { was: now, ...(await done(deck, [...anew.requests, { deleteObject: { objectId: now.id } }], anew.ids)) };
    },

    /** A new slide on that place, or at the end. `already`: a slide says exactly that, and none was added. */
    async add(place: number | undefined, given: Given, meeting: string | undefined, today: string) {
      const deck = await toChange(meeting, today);
      const last = deck.slides.length + 1;
      const where = place ?? last;
      if (where > last) throw new DeckRuleError(`The deck has ${deck.slides.length} slides, so a new one can be slide ${last} at most.`);
      const slides = checked([{ given, name: "The new slide" }]).flat();
      const already = deck.slides.findIndex((s) => isDeepStrictEqual(s.slide, slides[0]));
      if (already >= 0) return { already: already + 1, deck, touched: [] };
      const { requests, ids } = drawAt(slides, where - 1, layoutsIn(deck));
      return done(deck, requests, ids);
    },

    async remove(place: Place, meeting: string | undefined, today: string) {
      const deck = await toChange(meeting, today);
      const was = at(deck, place);
      if (deck.slides.length === 1) throw new DeckRuleError("It is the only slide left, and a deck needs one.");
      return { was, ...(await done(deck, [{ deleteObject: { objectId: was.id } }], [])) };
    },

    async move(place: Place, to: number, meeting: string | undefined, today: string) {
      const deck = await toChange(meeting, today);
      const was = at(deck, place);
      if (to > deck.slides.length) throw new DeckRuleError(`The deck has ${deck.slides.length} slides, so there is no place ${to}.`);
      if (to === place.slide) return { was, deck, touched: [] };
      // Google counts the places as they are before the move
      return { was, ...(await done(deck, [{ updateSlidesPosition: { slideObjectIds: [was.id], insertionIndex: to > place.slide ? to : to - 1 } }], [was.id])) };
    },
  };
}
export type Decks = ReturnType<typeof decksWith>;
