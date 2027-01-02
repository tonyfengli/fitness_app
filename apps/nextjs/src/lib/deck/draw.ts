/**
 * How each layout looks, as Google Slides draws it. Fixed rules: the same words always come out the same.
 *
 * partsOf says what stands on a slide: pieces with a role ("title", "table"), a place and a text size.
 * `create` draws them all. `change` draws the slide as it was and as it should be, and touches only the
 * pieces that differ, so whatever somebody changed by hand in Google Slides stays. Every piece carries its
 * role in its id, which is how read.ts finds it again.
 *
 * Sizes are in points (72 to an inch) on a slide of 960 by 540. The logo and the page number aren't drawn
 * here: they belong to the template (template.pptx).
 */

import { isDeepStrictEqual } from "node:util";

import type { Bullet, Slide } from "./slides";
import type { Face } from "./text-width";
import { BLANK } from "./slides";
import { linesOf } from "./text-width";

/** One request of Google's presentations.batchUpdate */
export type SlidesRequest = Record<string, unknown>;

/** The template's own layouts: a title with text under it, a title in the middle, a title and nothing else */
export const BASES = ["text", "big", "plain"] as const;
export type Base = (typeof BASES)[number];
/** One of them, or the empty sample slide the template has of it: its id, and the ids of its places for text */
export interface BasePage {
  id: string;
  title: string;
  body?: string;
}
export type Bases = Record<Base, BasePage>;

const INK = "1A1A1A";
const MUTED = "6B7280";
const PROMPT = "9CA3AF";
const ACCENT = "D71920";
const LINE = "E5E7EB";
const WHITE = "FFFFFF";
/** The titles have the font of the celebration cards; everything else is plain */
const FONTS: Record<Face, string> = { regular: "Helvetica Neue", bold: "Helvetica Neue", title: "Montserrat" };

const LEFT = 57.6;
const WIDTH = 842.4;
const TOP = 122.4;
const BOTTOM = 475;
/** The room Google keeps free inside a box or a cell, on each side */
const INSET = 7.2;
const LINE_HEIGHT: Record<Face, number> = { regular: 1.2, bold: 1.2, title: 1.22 };

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Style {
  size: number;
  color: string;
  face?: Face;
}
interface Line extends Style {
  text: string;
  /** Space under it */
  after?: number;
  /** A bullet of this level */
  level?: number;
  link?: string;
}
type Align = "TOP" | "MIDDLE" | "BOTTOM";
type Part = { role: string } & (
  | { kind: "text"; /** Its own box, or the place the template has for it */ box?: Box; align?: Align; lines: Line[] }
  | { kind: "table"; box: Box; widths: number[]; rowHeight: number; header: boolean; rows: Line[][] }
  | { kind: "rule"; box: Box }
);

const heightOf = (lines: Line[], width: number) =>
  lines.reduce((sum, l, i) => sum + linesOf(l.text, l.size, width - (l.level ? INDENT[l.level - 1]?.text ?? 0 : 0), l.face) * l.size * LINE_HEIGHT[l.face ?? "regular"] + (i < lines.length - 1 ? (l.after ?? 0) : 0), 0);

/** The first size, from big to small, at which the lines fit; null when even the smallest doesn't */
function sized<T>(sizes: number[], at: (size: number) => T, ok: (made: T) => boolean): T | null {
  for (const size of sizes) {
    const made = at(size);
    if (ok(made)) return made;
  }
  return null;
}

// ——— The layouts ———

const TITLE: Box = { x: LEFT, y: 28.8, w: WIDTH, h: 86.4 };
const BIG_TITLE: Box = { x: LEFT, y: 108, w: WIDTH, h: 180 };
const BODY: Box = { x: LEFT, y: 118.8, w: WIDTH, h: 356 };

const boxFits = (lines: Line[], box: Box) => heightOf(lines, box.w - 2 * INSET) <= box.h - 2 * INSET;
const inBox = (role: string, box: Box | undefined, lines: Line[], align?: Align): Part => ({ kind: "text", role, ...(box && { box }), ...(align && { align }), lines });

const titlePart = (text: string, big = false): Part | null =>
  sized(big ? [54, 44, 36, 32] : [40, 36, 32, 28], (size) => inBox("title", undefined, [{ text, size, color: INK, face: "title" }]), (p) => p.kind === "text" && boxFits(p.lines, big ? BIG_TITLE : TITLE));

/** Where a bullet and its words begin, by level */
const INDENT = [{ bullet: 0, text: 24 }, { bullet: 28, text: 50 }, { bullet: 54, text: 74 }];

function bulletsPart(bullets: Bullet[], sizes: number[], roomy: boolean): Part | null {
  const lines = (size: number): Line[] =>
    bullets.map(({ text, level }, i) => {
      const own = Math.max(16, size - 2 * (level - 1));
      // Close to what is under it, and further from the next main bullet
      const next = bullets[i + 1]?.level ?? 1;
      return { text, level, size: own, color: INK, after: Math.round(size * (roomy ? 0.5 : next === 1 ? 0.55 : 0.18)) };
    });
  return sized(sizes, (size) => inBox("body", undefined, lines(size)), (p) => p.kind === "text" && boxFits(p.lines, BODY));
}

const CELL = { smallest: 36, tallest: 58 };
interface Look {
  /** Shares of the width, one for each column */
  shares: number[];
  header?: string[];
  cell: (row: number, column: number) => Omit<Style, "size">;
}
function tablePart(rows: string[][], { shares, header, cell }: Look): Part | null {
  const whole = shares.reduce((a, b) => a + b, 0);
  const widths = shares.map((s) => Math.round((WIDTH * s) / whole));
  const room = BOTTOM - TOP;
  const make = (size: number): Part & { kind: "table" } => {
    const body = rows.map((row, r) => row.map((text, c): Line => ({ text, size, ...cell(r, c) })));
    const all = [...(header ? [header.map((text): Line => ({ text, size, color: INK, face: "bold" }))] : []), ...body];
    // Tall rows when there is room for them, and close together when there isn't: two heights only, so a small change moves nothing
    const roomy = Math.max(CELL.smallest, Math.min(CELL.tallest, Math.floor(room / all.length)));
    const table = (rowHeight: number) => ({ kind: "table" as const, role: "table", box: { x: LEFT, y: TOP, w: WIDTH, h: rowHeight * all.length }, widths, rowHeight, header: !!header, rows: all });
    return tableHeight(table(roomy)) <= room ? table(roomy) : table(CELL.smallest);
  };
  return sized([24, 22, 20, 18, 16], make, (t) => tableHeight(t) <= room);
}
const tableHeight = (t: Part & { kind: "table" }) =>
  t.rows.reduce((sum, row) => sum + Math.max(t.rowHeight, ...row.map((line, c) => heightOf([line], (t.widths[c] ?? 0) - 2 * INSET) + 2 * INSET)), 0);

/** A column's share goes by its longest words, in three steps, so changing a word rarely moves the columns */
const shareOf = (cells: string[]) => {
  const longest = Math.max(...cells.map((c) => c.length));
  return longest <= 12 ? 1 : longest <= 30 ? 1.8 : 3;
};

const LINK_NAMES: [RegExp, string][] = [
  [/^docs\.google\.com\/presentation/, "Open the slides"],
  [/^docs\.google\.com\/document/, "Open the document"],
  [/^docs\.google\.com\/spreadsheets/, "Open the sheet"],
  [/^(?:www\.)?(?:youtube\.com|youtu\.be|vimeo\.com|loom\.com)/, "Watch the video"],
];
function linkName(link: string): string {
  const { hostname, pathname } = new URL(link);
  return LINK_NAMES.find(([at]) => at.test(hostname + pathname))?.[1] ?? `Open ${hostname.replace(/^www\./, "")}`;
}

function coverParts(slide: Slide & { layout: "cover" }): (Part | null)[] {
  const under: [string, Omit<Line, "text">, string][] = [
    ...(slide.date ? [["date", { size: 24, color: MUTED }, slide.date] as [string, Omit<Line, "text">, string]] : []),
    ...(slide.person ? [["person", { size: 24, color: INK }, slide.person] as [string, Omit<Line, "text">, string]] : []),
    ...(slide.link ? [["link", { size: 20, color: ACCENT, link: slide.link }, linkName(slide.link)] as [string, Omit<Line, "text">, string]] : []),
  ];
  return [
    titlePart(slide.title, true),
    ...under.map(([role, look, text], i) => {
      const box = { x: LEFT, y: 298 + i * 46, w: WIDTH, h: 44 };
      const lines = [{ text, ...look }];
      return boxFits(lines, box) ? inBox(role, box, lines) : null;
    }),
  ];
}

function scoreParts(slide: Slide & { layout: "scoreboard" }): (Part | null)[] {
  const wide = WIDTH / slide.numbers.length;
  const boxes = slide.numbers.map((_, i) => ({ x: LEFT + i * wide, w: wide - 12 }));
  const row = (role: string, words: string[], y: number, h: number, sizes: number[], look: Omit<Style, "size">, align: Align, mostLines: number) => {
    // One size for the whole row, so the numbers can be compared at a glance
    const size = sizes.find((s) => words.every((text, i) => linesOf(text, s, (boxes[i]?.w ?? 0) - 2 * INSET, look.face) <= mostLines));
    return words.map((text, i) => (size === undefined ? null : text ? inBox(`${role}${i + 1}`, { ...(boxes[i] ?? { x: 0, w: 0 }), y, h }, [{ text, size, ...look }], align) : []));
  };
  const ruleAt = (role: string, box: Box): Part => ({ kind: "rule", role, box });
  const takeaway = slide.takeaway ? sized([24, 22, 20, 18], (size) => inBox("takeaway", { x: LEFT, y: 392, w: WIDTH, h: 75 }, [{ text: slide.takeaway ?? "", size, color: INK }], "MIDDLE"), (p) => p.kind === "text" && boxFits(p.lines, { x: 0, y: 0, w: WIDTH, h: 75 })) : [];
  return [
    titlePart(slide.title),
    ...row("name", slide.numbers.map((n) => n.name), 130, 70, [22, 20, 18], { color: MUTED }, "BOTTOM", 2),
    ...row("now", slide.numbers.map((n) => n.now), 200, 92, [66, 60, 54, 48, 40, 32], { color: INK, face: "bold" }, "MIDDLE", 1),
    ...row("change", slide.numbers.map((n) => n.change), 292, 68, [22, 20, 18], { color: MUTED }, "TOP", 2),
    ...boxes.slice(1).map(({ x }, i) => ruleAt(`rule${i + 1}`, { x: x - 6, y: 150, w: 1, h: 190 })),
    ...(slide.takeaway ? [ruleAt("line", { x: LEFT, y: 384, w: WIDTH, h: 1 }), takeaway] : []),
  ].flat();
}

/** Everything that stands on a slide, or null when its words don't fit */
function partsOf(slide: Slide): Part[] | null {
  const parts = ((): (Part | null)[] => {
    switch (slide.layout) {
      case "cover": return coverParts(slide);
      case "question": {
        const lines: Line[] = slide.followUps.map((text) => ({ text, size: 24, color: MUTED, after: 10 }));
        const box = { x: LEFT, y: 298, w: WIDTH, h: 160 };
        return [titlePart(slide.title, true), ...(lines.length ? [boxFits(lines, box) ? inBox("body", box, lines) : null] : [])];
      }
      case "scoreboard": return scoreParts(slide);
      case "people": return [titlePart(slide.title), tablePart(slide.rows, { shares: [1, 4], cell: (_, c) => ({ color: INK, ...(c === 0 && { face: "bold" }) }) })];
      case "proposal":
        return [
          titlePart(slide.title),
          tablePart([["Why", slide.why], ["If it goes wrong", slide.risk], ["Decided", slide.decided]], { shares: [1, 3.2], cell: (r, c) => (c === 0 ? { color: MUTED } : { color: INK, ...(r === 2 && { face: "bold" }) }) }),
        ];
      case "who_does_what": return [titlePart(slide.title), tablePart(slide.rows, { shares: [3, 1.3, 1.3], header: ["Job", "Owner", "Due"], cell: () => ({ color: INK }) })];
      case "table": {
        const columns = slide.columns.map((name, c) => shareOf([name, ...slide.rows.map((row) => row[c] ?? "")]));
        return [titlePart(slide.title), tablePart(slide.rows, { shares: columns, header: slide.columns, cell: () => ({ color: INK }) })];
      }
      case "steps": {
        const rows = slide.steps.map((step, i) => [String(i + 1), step, slide.now === i + 1 ? "Now" : ""]);
        const cell = (r: number, c: number): Omit<Style, "size"> => ({ color: slide.now === r + 1 && c !== 1 ? ACCENT : c === 1 ? INK : MUTED, ...(slide.now === r + 1 && { face: "bold" }) });
        return [titlePart(slide.title), tablePart(rows, { shares: [0.7, 9, 1.3], cell })];
      }
      case "short_bullets": return [titlePart(slide.title), bulletsPart(slide.bullets, [28, 26, 24, 22, 20], true)];
      case "full_bullets": return [titlePart(slide.title), bulletsPart(slide.bullets, [24, 22, 20, 18], false)];
    }
  })();
  const all = parts.filter((p) => p !== null);
  return all.length === parts.length ? all : null;
}

export const fits = (slide: Slide) => partsOf(slide) !== null;
const drawn = (slide: Slide): Part[] => {
  const parts = partsOf(slide);
  if (!parts) throw new Error("a slide that doesn't fit got past the check");
  return parts;
};

const baseOf = (slide: Slide): Base => (slide.layout === "cover" || slide.layout === "question" ? "big" : slide.layout.endsWith("_bullets") ? "text" : "plain");

// ——— Google's requests ———

const pt = (magnitude: number) => ({ magnitude, unit: "PT" });
const rgb = (hex: string) => ({ rgbColor: { red: parseInt(hex.slice(0, 2), 16) / 255, green: parseInt(hex.slice(2, 4), 16) / 255, blue: parseInt(hex.slice(4, 6), 16) / 255 } });
const fill = (hex: string) => ({ solidFill: { color: rgb(hex) } });
const place = (page: string, { x, y, w, h }: Box) => ({ pageObjectId: page, size: { width: pt(w), height: pt(h) }, transform: { scaleX: 1, scaleY: 1, translateX: x, translateY: y, unit: "PT" } });

/** Where text goes: a box, or a cell of a table */
interface Target {
  objectId: string;
  cellLocation?: { rowIndex: number; columnIndex: number };
}
const ALL = { type: "ALL" };
const between = (startIndex: number, endIndex: number) => ({ type: "FIXED_RANGE", startIndex, endIndex });

function styled(target: Target, style: Style & { link?: string }, textRange: object): SlidesRequest {
  return {
    updateTextStyle: {
      ...target,
      textRange,
      style: { fontFamily: FONTS[style.face ?? "regular"], fontSize: pt(style.size), bold: (style.face ?? "regular") !== "regular", italic: false, underline: !!style.link, foregroundColor: { opaqueColor: rgb(style.color) }, ...(style.link && { link: { url: style.link } }) },
      fields: `fontFamily,fontSize,bold,italic,underline,foregroundColor${style.link ? ",link" : ""}`,
    },
  };
}

/** Puts lines where they belong, in place of what is there (`before`) */
function write(target: Target, lines: Line[], before: { text: boolean; bullets: boolean } = { text: false, bullets: false }): SlidesRequest[] {
  const clear: SlidesRequest[] = [...(before.text && before.bullets ? [{ deleteParagraphBullets: { ...target, textRange: ALL } }] : []), ...(before.text ? [{ deleteText: { ...target, textRange: ALL } }] : [])];
  const text = lines.map((l) => l.text).join("\n");
  const [first] = lines;
  if (!first || !text) return clear;
  const bullets = lines.some((l) => l.level);
  // Tabs in front say how deep a bullet is. Google takes them out again when it makes the bullets, so every place below counts without them.
  const typed = bullets ? lines.map((l) => "\t".repeat((l.level ?? 1) - 1) + l.text).join("\n") : text;
  const requests: SlidesRequest[] = [...clear, { insertText: { ...target, insertionIndex: 0, text: typed } }];
  if (bullets) requests.push({ createParagraphBullets: { ...target, textRange: ALL, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  requests.push(styled(target, first, ALL));
  let at = 0;
  lines.forEach((line, i) => {
    const end = at + line.text.length;
    const last = i === lines.length - 1;
    // With the line's end in it, the bullet takes the same look
    if (i && !isDeepStrictEqual(look(line), look(first))) requests.push(styled(target, line, between(at, last ? end : end + 1)));
    for (const blank of line.text.matchAll(new RegExp(BLANK, "g"))) requests.push(styled(target, { ...line, color: PROMPT, face: "regular" }, between(at + blank.index, at + blank.index + BLANK.length)));
    at = end + 1;
  });
  return [...requests, ...spaced(target, lines)];
}
const look = ({ size, color, face, link }: Line) => ({ size, color, face: face ?? "regular", link });

/** Room between the lines, and how far in each begins */
function spaced(target: Target, lines: Line[]): SlidesRequest[] {
  let at = 0;
  return lines.map((line) => {
    const [start, end] = [at, at + line.text.length];
    at = end + 1;
    const indent = line.level ? INDENT[line.level - 1] : undefined;
    return {
      updateParagraphStyle: {
        ...target,
        textRange: between(start, end),
        style: { alignment: "START", lineSpacing: 100, spaceAbove: pt(0), spaceBelow: pt(line.after ?? 0), indentFirstLine: pt(indent?.bullet ?? 0), indentStart: pt(indent?.text ?? 0) },
        fields: "alignment,lineSpacing,spaceAbove,spaceBelow,indentFirstLine,indentStart",
      },
    };
  });
}

function add(page: string, objectId: string, part: Part): SlidesRequest[] {
  if (part.kind === "text") {
    return [
      ...(part.box ? [{ createShape: { objectId, shapeType: "TEXT_BOX", elementProperties: place(page, part.box) } }] : []),
      ...write({ objectId }, part.lines),
      ...(part.align ? [{ updateShapeProperties: { objectId, shapeProperties: { contentAlignment: part.align }, fields: "contentAlignment" } }] : []),
    ];
  }
  if (part.kind === "rule") {
    return [
      { createShape: { objectId, shapeType: "RECTANGLE", elementProperties: place(page, part.box) } },
      { updateShapeProperties: { objectId, shapeProperties: { shapeBackgroundFill: fill(LINE), outline: { propertyState: "NOT_RENDERED" } }, fields: "shapeBackgroundFill.solidFill.color,outline.propertyState" } },
    ];
  }
  const border = (borderPosition: string, color: string, weight: number, tableRange?: object): SlidesRequest => ({
    updateTableBorderProperties: { objectId, ...(tableRange && { tableRange }), borderPosition, tableBorderProperties: { tableBorderFill: fill(color), weight: pt(weight), dashStyle: "SOLID" }, fields: "tableBorderFill.solidFill.color,weight,dashStyle" },
  });
  const columns = part.widths.length;
  return [
    { createTable: { objectId, rows: part.rows.length, columns, elementProperties: place(page, part.box) } },
    ...part.widths.map((width, c) => ({ updateTableColumnProperties: { objectId, columnIndices: [c], tableColumnProperties: { columnWidth: pt(width) }, fields: "columnWidth" } })),
    { updateTableRowProperties: { objectId, tableRowProperties: { minRowHeight: pt(part.rowHeight) }, fields: "minRowHeight" } },
    { updateTableCellProperties: { objectId, tableCellProperties: { contentAlignment: "MIDDLE" }, fields: "contentAlignment" } },
    border("ALL", WHITE, 1),
    ...(part.rows.length > 1 ? [border("INNER_HORIZONTAL", LINE, 1)] : []),
    ...(part.header ? [border("BOTTOM", INK, 1.5, { location: { rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: columns })] : []),
    ...part.rows.flatMap((row, rowIndex) => row.flatMap((line, columnIndex) => write({ objectId, cellLocation: { rowIndex, columnIndex } }, [line]))),
  ];
}

/** "k3f9a2c1:table:x7d1": the slide's own key, what the piece is, and a tail that keeps a redrawn piece apart from the one before it */
const pieceId = (key: string, role: string, tail: string) => `${key}:${role}:${tail}`;
export function pieceOf(objectId: string): { key: string; role: string } | null {
  const [, key = "", role = ""] = /^([a-z0-9]{8}):([a-z]+\d?):[a-z0-9]{4}$/.exec(objectId) ?? [];
  return key ? { key, role } : null;
}
export const slideId = (key: string, slide: Slide) => `${key}:${slide.layout}`;
export function slideOf(objectId: string): { key: string; layout: string } | null {
  const [, key = "", layout = ""] = /^([a-z0-9]{8}):([a-z_]+)$/.exec(objectId) ?? [];
  return key ? { key, layout } : null;
}

/** Random letters and digits, `n` of them */
export type Random = (n: number) => string;

/**
 * A new slide. In a new deck it is a copy of the template's sample, which has the page number on it, and it
 * ends up right behind that sample. In a deck that is there already it comes from the layout, on the place
 * `at` (counted from 0).
 */
export function create(slide: Slide, bases: Bases, at: number | "copy", random: Random): { id: string; requests: SlidesRequest[] } {
  const key = random(8);
  const id = slideId(key, slide);
  const base = bases[baseOf(slide)];
  const parts = drawn(slide).map((part) => ({ part, id: pieceId(key, part.role, random(4)) }));
  const places = parts.flatMap((piece) => {
    const spot = piece.part.kind === "text" && !piece.part.box ? base[piece.part.role === "title" ? "title" : "body"] : undefined;
    return spot ? [{ spot, id: piece.id }] : [];
  });
  const start =
    at === "copy"
      ? { duplicateObject: { objectId: base.id, objectIds: Object.fromEntries<string>([[base.id, id], ...places.map((p): [string, string] => [p.spot, p.id])]) } }
      : { createSlide: { objectId: id, insertionIndex: at, slideLayoutReference: { layoutId: base.id }, placeholderIdMappings: places.map((p) => ({ layoutPlaceholderObjectId: p.spot, objectId: p.id })) } };
  return { id, requests: [start, ...parts.flatMap((piece) => add(id, piece.id, piece.part))] };
}

/** Puts copies of the samples in their order and takes the samples out. `made`: each slide, and the sample it is a copy of. */
export function inOrder(samples: string[], made: { id: string; sample: string }[]): SlidesRequest[] {
  const now = [...samples];
  for (const { id, sample } of made) now.splice(now.indexOf(sample) + 1, 0, id);
  const left = now.filter((id) => !samples.includes(id));
  const moves = made.flatMap(({ id }, i): SlidesRequest[] => {
    const from = left.indexOf(id);
    if (from === i) return [];
    left.splice(i, 0, ...left.splice(from, 1));
    return [{ updateSlidesPosition: { slideObjectIds: [id], insertionIndex: i } }];
  });
  return [...samples.map((objectId) => ({ deleteObject: { objectId } })), ...moves];
}
export const sampleFor = (slide: Slide, samples: Bases) => samples[baseOf(slide)].id;

/** What a slide of ours has on it right now */
export interface Pieces {
  /** The id of each piece, by its role */
  ids: Map<string, string>;
  /** Where there is text at all: "title", "table:0:1". Google refuses to clear a place that has none. */
  filled: Set<string>;
}

/** The same slide with other words, both of the same layout. Null when what somebody typed by hand no longer fits these rules: then it has to be drawn anew. */
export function change(page: string, was: Slide, slide: Slide, { ids, filled }: Pieces, random: Random): SlidesRequest[] | null {
  const key = slideOf(page)?.key ?? random(8);
  const [before, after] = [partsOf(was), drawn(slide)];
  if (!before) return null;
  const gone = before.filter((b) => !after.some((a) => a.role === b.role)).flatMap(({ role }) => remove(ids.get(role)));
  return [
    ...gone,
    ...after.flatMap((part) => {
      const old = before.find((b) => b.role === part.role);
      const id = ids.get(part.role);
      if (old && id) {
        if (isDeepStrictEqual(old, part)) return [];
        if (old.kind === "text" && part.kind === "text" && isDeepStrictEqual(old.box, part.box)) return write({ objectId: id }, part.lines, { text: filled.has(part.role), bullets: old.lines.some((l) => l.level) });
        if (old.kind === "table" && part.kind === "table" && sameGrid(old, part)) {
          return part.rows.flatMap((row, rowIndex) =>
            row.flatMap((line, columnIndex) => {
              const same = isDeepStrictEqual(old.rows[rowIndex]?.[columnIndex], line);
              return same ? [] : write({ objectId: id, cellLocation: { rowIndex, columnIndex } }, [line], { text: filled.has(`${part.role}:${rowIndex}:${columnIndex}`), bullets: false });
            }),
          );
        }
      }
      return [...remove(id), ...add(page, pieceId(key, part.role, random(4)), part)];
    }),
  ];
}
const remove = (objectId?: string): SlidesRequest[] => (objectId ? [{ deleteObject: { objectId } }] : []);
const sameGrid = (a: Part & { kind: "table" }, b: Part & { kind: "table" }) =>
  isDeepStrictEqual([a.widths, a.rowHeight, a.rows.length, a.rows[0]?.[0]?.size], [b.widths, b.rowHeight, b.rows.length, b.rows[0]?.[0]?.size]);
