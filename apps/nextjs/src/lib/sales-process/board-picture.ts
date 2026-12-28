/**
 * The sales list (board.ts) as a picture, for who asks to see it: a line for each column, and with it the names. The same
 * list always gives the same picture: no model is involved, and the letters are the birthday cards' own font, so Vercel
 * draws them like a Mac does.
 */

import sharp from "sharp";

import type { Weight } from "../celebrations/text";
import type { Column } from "./board";
import { cutText, drawable, textPath, textWidth } from "../celebrations/text";
import { ptTime } from "../kilo-leads-core";
import { leadsIn, weekday } from "./board";

const WIDTH = 1080;
const SIDE = 52;
const RIGHT = WIDTH - SIDE;
const HEAD = 120;
const INK = "#111827";
const GREY = "#64748b";
const PALE = "#94a3b8";
const GREEN = "#16a34a";
const RULE = "#e8edf3";
/** The tick box, and where the words begin behind it */
const BOX = 46;
const TEXT = SIDE + 72;
const TITLE = { size: 40, weight: "extrabold" } as const;
const NAMES = { size: 31, weight: "semibold" } as const;
const NAMES_LINE = 42;
/** With more names than fit in so many lines, the rest is counted */
const MOST_LINES = 4;
/** Somebody whose name the font can't write */
const NO_LETTERS = "See Kilo";

interface Style {
  size: number;
  weight: Weight;
  fill: string;
  letterSpacing?: number;
}
const widthOf = (text: string, { size, weight, letterSpacing = 0 }: Omit<Style, "fill">) => textWidth(text, size, weight) + letterSpacing * Math.max(0, text.length - 1);
const rect = (x: number, y: number, wide: number, high: number, fill: string, more = "") => `<rect x="${x}" y="${y}" width="${wide}" height="${high}" fill="${fill}" ${more}/>`;
/** One line that begins at x, or ends there */
function write(text: string, x: number, y: number, { fill, ...style }: Style, { ends = false, crossed = false } = {}): string {
  const wide = widthOf(text, style);
  const left = ends ? x - wide : x;
  return `<path d="${textPath(text, { ...style, cx: left + wide / 2, y }).d}" fill="${fill}"/>${crossed ? rect(left - 3, y - style.size * 0.33, wide + 6, 3, fill) : ""}`;
}
const rule = (y: number) => rect(SIDE, y, RIGHT - SIDE, 2, RULE);
const readable = (text: string, weight: Weight) => drawable(text, weight) || NO_LETTERS;

/** Around `middle`: empty, or ticked when nobody is left in the column */
function drawBox(isClear: boolean, middle: number): string {
  const top = middle - BOX / 2;
  if (!isClear) return rect(SIDE + 2, top + 2, BOX - 4, BOX - 4, "#ffffff", `rx="11" stroke="${PALE}" stroke-width="4"`);
  const at = (x: number, y: number) => `${SIDE + BOX * x} ${top + BOX * y}`;
  return `${rect(SIDE, top, BOX, BOX, GREEN, `rx="12"`)}<path d="M${at(0.24, 0.53)} L${at(0.43, 0.71)} L${at(0.77, 0.32)}" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Whoever has no name is counted, behind the others */
function namesIn({ leads }: Column): string[] {
  const named = leads.flatMap((l) => l.label ?? []);
  const nameless = leads.length - named.length;
  return [...named, ...(nameless ? [`${nameless} with no name`] : [])];
}
/** The names one behind the other, and "and 9 others" when there isn't room for all */
function drawNames(all: string[], top: number): { svg: string; bottom: number } {
  const style = { ...NAMES, fill: GREY };
  const names = all.map((name) => cutText(readable(name, NAMES.weight), NAMES.size, NAMES.weight, 500));
  const others = (n: number) => `and ${n} ${n === 1 ? "other" : "others"}`;
  const comma = widthOf(", ", NAMES);
  const y = (l: number) => top + 32 + l * NAMES_LINE;
  const parts: string[] = [];
  let x = TEXT;
  let line = 0;
  for (const [i, name] of names.entries()) {
    const wide = widthOf(name, NAMES);
    const isLast = i === names.length - 1;
    const room = RIGHT - (isLast ? 0 : line === MOST_LINES - 1 ? comma + widthOf(others(names.length - i - 1), NAMES) : comma);
    if (x > TEXT && x + wide > room) {
      if (line === MOST_LINES - 1) {
        parts.push(write(others(names.length - i), x, y(line), style));
        break;
      }
      line++;
      x = TEXT;
    }
    parts.push(write(isLast ? name : `${name},`, x, y(line), style));
    x += wide + comma;
  }
  return { svg: parts.join(""), bottom: y(line) + 22 };
}

/** A column from `top` on, and where the next one begins */
function drawColumn(column: Column, top: number): { svg: string; bottom: number } {
  const middle = top + 46;
  const isClear = !column.leads.length;
  const says = write(isClear ? "clear" : leadsIn(column.leads.length), RIGHT, middle + 13, { size: 35, weight: isClear ? "semibold" : "extrabold", fill: isClear ? GREEN : INK }, { ends: true });
  const names = isClear ? { svg: "", bottom: top + 92 } : drawNames(namesIn(column), top + 78);
  return { svg: drawBox(isClear, middle) + write(column.title, TEXT, middle + 14, { ...TITLE, fill: isClear ? PALE : INK }, { crossed: isClear }) + says + names.svg, bottom: names.bottom };
}

export async function drawBoard(columns: Column[], at: Date): Promise<Buffer> {
  const big = { size: 48, weight: "extrabold", fill: "#ffffff" } as const;
  const left = columns.reduce((n, c) => n + c.leads.length, 0);
  const parts = [
    rect(0, 0, WIDTH, HEAD, INK),
    write(weekday(at), SIDE, 77, big),
    write(ptTime(at), SIDE + widthOf(weekday(at), big) + 22, 77, { size: 32, weight: "semibold", fill: "#cbd5e1" }),
    write(left ? leadsIn(left) : "All clear", RIGHT, 77, { size: 32, weight: "extrabold", fill: "#ffffff" }, { ends: true }),
  ];
  let y = HEAD + 10;
  columns.forEach((column, i) => {
    if (i) parts.push(rule(y));
    const { svg, bottom } = drawColumn(column, y);
    parts.push(svg);
    y = bottom;
  });
  const height = Math.ceil(y + 18);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}">${rect(0, 0, WIDTH, height, "#ffffff")}${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
