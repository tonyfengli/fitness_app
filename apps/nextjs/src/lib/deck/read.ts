/**
 * Reads a deck back from Google Slides as it is now, hand-made changes included. A slide this app drew is
 * known by its id, and its words go back into the layout's fields. Any other slide, and one whose pieces
 * were taken off or rearranged, counts as made by hand: it is told as it stands and not redrawn.
 */

import { createHash } from "node:crypto";

import type { Bases, Pieces } from "./draw";
import type { Bullet, Slide } from "./slides";
import { pieceOf, slideOf } from "./draw";
import { BLANK, clean } from "./slides";

// The parts of Google's answer that are used here

interface GoogleText {
  textElements?: { paragraphMarker?: { bullet?: { nestingLevel?: number } }; textRun?: { content?: string; style?: { link?: { url?: string } } } }[];
}
export interface GoogleElement {
  objectId: string;
  shape?: { placeholder?: { type?: string; index?: number }; text?: GoogleText };
  table?: { tableRows?: { tableCells?: { text?: GoogleText }[] }[] };
  image?: object;
  elementGroup?: { children?: GoogleElement[] };
}
export interface GooglePage {
  objectId: string;
  slideProperties?: { layoutObjectId?: string };
  pageElements?: GoogleElement[];
}
export interface GoogleDeck {
  presentationId: string;
  revisionId?: string;
  slides?: GooglePage[];
  layouts?: GooglePage[];
}

interface Paragraph {
  text: string;
  level: number;
  link: string | null;
}
function paragraphs(text?: GoogleText): Paragraph[] {
  const found: Paragraph[] = [];
  for (const { paragraphMarker, textRun } of text?.textElements ?? []) {
    if (paragraphMarker) found.push({ text: "", level: (paragraphMarker.bullet?.nestingLevel ?? 0) + 1, link: null });
    const last = found.at(-1);
    if (!textRun || !last) continue;
    last.text += textRun.content ?? "";
    last.link ??= textRun.style?.link?.url ?? null;
  }
  return found.map((p) => ({ ...p, text: clean(p.text) })).filter((p) => p.text);
}
const plain = (text?: GoogleText) => paragraphs(text).map((p) => p.text).join(" ");
/** Is there anything at all, if only a space: what Google counts as text */
const holds = (text?: GoogleText) => (text?.textElements ?? []).map((e) => e.textRun?.content ?? "").join("").replace(/\n$/, "") !== "";

const ungrouped = (elements: GoogleElement[] = []): GoogleElement[] => elements.flatMap((e) => (e.elementGroup ? ungrouped(e.elementGroup.children) : [e]));
const cellsOf = (e: GoogleElement) => (e.table?.tableRows ?? []).map((row) => (row.tableCells ?? []).map((cell) => cell.text));

/** One slide of the deck */
export interface SlideNow {
  id: string;
  /** Changes with every word on the slide, so an assistant can't change a slide it hasn't read as it is now */
  code: string;
  /** Its words in the layout's fields; null for a slide made or taken apart by hand */
  slide: Slide | null;
  pieces: Pieces;
  /** What somebody put on it by hand: its words, and how many pictures, shapes and the like */
  byHand: { words: string[]; things: number };
}

function slideFrom(layout: string, has: Map<string, GoogleElement>): Slide | null {
  const text = (role: string) => plain(has.get(role)?.shape?.text);
  const title = text("title");
  const list = (role: string) => paragraphs(has.get(role)?.shape?.text);
  const table = () => cellsOf(has.get("table") ?? { objectId: "" }).map((row) => row.map(plain));
  const filled = (rows: string[][], columns: number) => (rows.length && rows.every((row) => row.length === columns) ? rows.map((row) => row.map((cell) => cell || BLANK)) : null);
  if (!has.has("title")) return null;
  switch (layout) {
    case "cover": return { layout, title, person: text("person") || null, link: list("link")[0]?.link ?? null, date: text("date") || null };
    case "question": return { layout, title, followUps: list("body").map((p) => p.text) };
    case "people": {
      const rows = filled(table(), 2);
      return rows && { layout, title, rows };
    }
    case "who_does_what": {
      const rows = filled(table().slice(1), 3);
      return rows && { layout, title, rows };
    }
    case "table": {
      const [columns = [], ...rest] = table();
      const rows = filled(rest, columns.length);
      return rows && { layout, title, columns: columns.map((c) => c || BLANK), rows };
    }
    case "proposal": {
      const rows = filled(table(), 2);
      return rows?.length === 3 ? { layout, title, why: rows[0]?.[1] ?? BLANK, risk: rows[1]?.[1] ?? BLANK, decided: rows[2]?.[1] ?? BLANK } : null;
    }
    case "steps": {
      const rows = table();
      if (!rows.length || rows.some((row) => row.length !== 3)) return null;
      const now = rows.findIndex((row) => row[2]);
      return { layout, title, steps: rows.map((row) => row[1] ?? ""), now: now < 0 ? null : now + 1 };
    }
    case "scoreboard": {
      const numbers = [1, 2, 3, 4].filter((n) => has.has(`now${n}`)).map((n) => ({ name: text(`name${n}`) || BLANK, now: text(`now${n}`) || BLANK, change: text(`change${n}`) }));
      const inOrder = numbers.every((_, i) => has.has(`now${i + 1}`) && has.has(`name${i + 1}`));
      return numbers.length && inOrder ? { layout, title, numbers, takeaway: text("takeaway") || null } : null;
    }
    case "short_bullets":
    case "full_bullets": {
      const bullets: Bullet[] = list("body").map(({ text: words, level }) => ({ text: words, level: Math.min(level, 3) }));
      return bullets.length ? { layout, title, bullets } : null;
    }
    default: return null;
  }
}

function readSlide(page: GooglePage): SlideNow {
  const ours = slideOf(page.objectId);
  const has = new Map<string, GoogleElement>();
  const others: GoogleElement[] = [];
  const empty = (e: GoogleElement) => !!e.shape?.placeholder && !holds(e.shape.text); // a place from the template nobody used
  for (const element of ungrouped(page.pageElements)) {
    const piece = pieceOf(element.objectId);
    if (piece && piece.key === ours?.key) has.set(piece.role, element);
    else if (!empty(element)) others.push(element);
  }
  const filled = new Set<string>();
  for (const [role, element] of has) {
    if (holds(element.shape?.text)) filled.add(role);
    cellsOf(element).forEach((row, r) => row.forEach((cell, c) => holds(cell) && filled.add(`${role}:${r}:${c}`)));
  }
  const words = (e: GoogleElement) => [...paragraphs(e.shape?.text).map((p) => p.text), ...cellsOf(e).map((row) => row.map(plain).join(" | "))];
  const slide = ours ? slideFrom(ours.layout, has) : null;
  const byHand = slide ? others : [...has.values(), ...others];
  const handWords = byHand.flatMap(words).filter(Boolean);
  return {
    id: page.objectId,
    code: createHash("sha256").update(JSON.stringify([page.objectId, slide, handWords])).digest("hex").slice(0, 8),
    slide,
    pieces: { ids: new Map([...has].map(([role, e]) => [role, e.objectId])), filled },
    byHand: { words: handWords, things: byHand.filter((e) => !words(e).length).length },
  };
}

export const readDeck = (deck: GoogleDeck): SlideNow[] => (deck.slides ?? []).map(readSlide);

/** The pages with these ids, each with its places for text: the template's three layouts, or its three sample slides */
export function basesOf(pages: GooglePage[] | undefined, ids: string[]): Bases | null {
  const [text, big, plainOne] = ids.map((id) => {
    const places = pages?.find((p) => p.objectId === id)?.pageElements?.filter((e) => e.shape?.placeholder) ?? [];
    const place = (type: RegExp) => places.find((e) => type.test(e.shape?.placeholder?.type ?? ""))?.objectId;
    const [title, body] = [place(/^(?:CENTERED_)?TITLE$/), place(/^(?:BODY|OBJECT)$/)];
    return title ? { id, title, ...(body && { body }) } : null;
  });
  return text?.body && big && plainOne ? { text, big, plain: plainOne } : null;
}
