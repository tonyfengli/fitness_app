/**
 * Draws the picture of a shift's list (picture.ts) as a JPEG. The same list always gives the same picture: no model
 * is involved, and the letters are the birthday cards' own font, so Vercel draws them like a Mac does.
 */

import sharp from "sharp";

import type { Weight } from "../celebrations/text";
import type { ListPicture, PictureRow } from "./picture";
import { cutText, drawable, fitLines, textPath, textWidth } from "../celebrations/text";

const WIDTH = 1080;
const SIDE = 52;
const RIGHT = WIDTH - SIDE;
const NAME_X = SIDE + 46; // behind the dot
const GAP = 28;
const HEAD = 190;
const INK = "#111827";
const GREY = "#64748b";
const PALE = "#cbd5e1";
const RED = "#dc2626";
const NAME = { size: 38, weight: "extrabold" } as const;
const FACT = { size: 27, weight: "semibold" } as const;
const WORD = { size: 30, weight: "extrabold" } as const;
const NAME_LINE = 46;
/** Somebody whose name the font can't write is in the texts */
const NO_LETTERS = "See the texts";

interface Style {
  size: number;
  weight: Weight;
  fill: string;
  letterSpacing?: number;
}
/** One line that begins at x, or ends there */
function write(text: string, x: number, y: number, { fill, ...style }: Style, end: "begins" | "ends" = "begins"): string {
  const half = (textWidth(text, style.size, style.weight) + (style.letterSpacing ?? 0) * Math.max(0, text.length - 1)) / 2;
  return `<path d="${textPath(text, { ...style, cx: end === "begins" ? x + half : x - half, y }).d}" fill="${fill}"/>`;
}
const dot = (cantWait: boolean, x: number, y: number) => (cantWait ? `<circle cx="${x}" cy="${y}" r="11" fill="${RED}"/>` : `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="#94a3b8" stroke-width="4"/>`);
const rule = (y: number, color: string) => `<rect x="0" y="${y}" width="${WIDTH}" height="2" fill="${color}"/>`;

/** One person or task from `top` on, and where the next one begins. A long title gets a second line. */
function drawRow(row: PictureRow, top: number): { svg: string; bottom: number } {
  const word = cutText(drawable(row.word, WORD.weight), WORD.size, WORD.weight, 420);
  const room = RIGHT - textWidth(word, WORD.size, WORD.weight) - GAP - NAME_X;
  const { lines } = fitLines(drawable(row.name, NAME.weight) || NO_LETTERS, NAME.weight, room, 2, NAME.size, NAME.size);
  const fact = drawable(row.fact, FACT.weight);
  const height = lines.length * NAME_LINE + (fact ? 36 : 0) + 34;
  const middle = top + height / 2;
  const first = top + 17 + 35;
  return {
    svg: [
      dot(row.cantWait, SIDE + 11, middle),
      ...lines.map((l, i) => write(cutText(l, NAME.size, NAME.weight, room), NAME_X, first + i * NAME_LINE, { ...NAME, fill: INK })),
      fact && write(cutText(fact, FACT.size, FACT.weight, room), NAME_X, first + lines.length * NAME_LINE - 6, { ...FACT, fill: GREY }),
      write(word, RIGHT, middle + 11, { ...WORD, fill: "#334155" }, "ends"),
    ].join(""),
    bottom: top + height,
  };
}

/** The key under the list, for the dots that are on it */
function drawKey({ groups, until }: ListPicture, top: number): string {
  const rows = groups.flatMap((g) => g.rows);
  const style = { size: 25, weight: "semibold", fill: GREY } as const;
  let x = SIDE;
  return [true, false]
    .filter((cantWait) => rows.some((r) => r.cantWait === cantWait))
    .map((cantWait) => {
      const text = cantWait ? "can't wait" : `can wait until ${until}`;
      const svg = `${dot(cantWait, x + 11, top + 44)}${write(text, x + 36, top + 53, style)}`;
      x += 36 + textWidth(text, style.size, style.weight) + 46;
      return svg;
    })
    .join("");
}

export async function drawList(list: ListPicture): Promise<Buffer> {
  const parts: string[] = [];
  let y = HEAD;
  for (const { title, rows } of list.groups) {
    parts.push(write(title.toUpperCase(), SIDE, y + 56, { size: 25, weight: "extrabold", letterSpacing: 1.4, fill: GREY }));
    y += 70;
    rows.forEach((row, i) => {
      if (i) parts.push(rule(y, "#eef2f6"));
      const { svg, bottom } = drawRow(row, y);
      parts.push(svg);
      y = bottom;
    });
  }
  parts.push(rule(y + 12, "#e2e8f0"), drawKey(list, y + 12));
  const height = y + 12 + 92;
  const count = String(list.count);
  const wide = Math.max(textWidth(count, 82, "extrabold"), textWidth("to do", 25, "semibold"));
  const head = [
    `<rect width="${WIDTH}" height="${HEAD}" fill="${INK}"/>`,
    write(list.title, SIDE, 92, { size: 54, weight: "extrabold", fill: "#ffffff" }),
    write(list.when, SIDE, 140, { size: 30, weight: "semibold", fill: PALE }),
    `<path d="${textPath(count, { size: 82, weight: "extrabold", cx: RIGHT - wide / 2, y: 106 }).d}" fill="#ffffff"/>`,
    `<path d="${textPath("to do", { size: 25, weight: "semibold", cx: RIGHT - wide / 2, y: 146 }).d}" fill="${PALE}"/>`,
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}"><rect width="${WIDTH}" height="${height}" fill="#ffffff"/>${head.join("")}${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
