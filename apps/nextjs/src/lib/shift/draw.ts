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
const GAP = 28;
const HEAD = 190;
const INK = "#111827";
const GREY = "#64748b";
const PALE = "#cbd5e1";
const NAME = { size: 38, weight: "extrabold" } as const;
const FACT = { size: 28, weight: "semibold" } as const;
const BUTTON = { size: 28, weight: "extrabold" } as const;
const NAME_LINE = 46;
/** Somebody whose name the font can't write */
const NO_LETTERS = "See Kilo";

type Button = NonNullable<PictureRow["button"]>;
/** Green to call, blue to write, grey for a time. The icons are 24 by 24. */
const LOOK: Record<Button["how"], { ink: string; back: string; icon?: string }> = {
  call: { ink: "#15803d", back: "#dcfce7", icon: "M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z" },
  text: { ink: "#1d4ed8", back: "#dbeafe", icon: "M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z" },
  time: { ink: "#334155", back: "#f1f5f9" },
};
const PILL = { height: 56, side: 28, icon: 60 };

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
const rule = (y: number, color: string) => `<rect x="0" y="${y}" width="${WIDTH}" height="2" fill="${color}"/>`;

const pillWidth = ({ how, words }: Button) => textWidth(words, BUTTON.size, BUTTON.weight) + (LOOK[how].icon ? PILL.icon : PILL.side) + PILL.side;
/** The button at the right edge, around `middle` */
function drawButton(button: Button, middle: number): string {
  const { ink, back, icon } = LOOK[button.how];
  const wide = pillWidth(button);
  const x = RIGHT - wide;
  return [
    `<rect x="${x}" y="${middle - PILL.height / 2}" width="${wide}" height="${PILL.height}" rx="${PILL.height / 2}" fill="${back}"/>`,
    icon && `<g transform="translate(${x + 20},${middle - 15}) scale(1.25)"><path fill="${ink}" d="${icon}"/></g>`,
    write(button.words, x + (icon ? PILL.icon : PILL.side), middle + 10, { ...BUTTON, fill: ink }),
  ].filter(Boolean).join("");
}

/** One person or task from `top` on, and where the next one begins. A long title gets a second line. */
function drawRow(row: PictureRow, top: number): { svg: string; bottom: number } {
  const room = RIGHT - SIDE - (row.button ? pillWidth(row.button) + GAP : 0);
  const { lines } = fitLines(drawable(row.name, NAME.weight) || NO_LETTERS, NAME.weight, room, 2, NAME.size, NAME.size);
  const fact = drawable(row.fact, FACT.weight);
  const height = lines.length * NAME_LINE + (fact ? 36 : 0) + 34;
  const middle = top + height / 2;
  const first = top + 17 + 35;
  return {
    svg: [
      ...lines.map((l, i) => write(cutText(l, NAME.size, NAME.weight, room), SIDE, first + i * NAME_LINE, { ...NAME, fill: INK })),
      fact && write(cutText(fact, FACT.size, FACT.weight, room), SIDE, first + lines.length * NAME_LINE - 6, { ...FACT, fill: GREY }),
      row.button && drawButton(row.button, middle),
    ].filter(Boolean).join(""),
    bottom: top + height,
  };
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
  if (list.more) {
    parts.push(rule(y, "#eef2f6"), write(list.more, SIDE, y + 54, { ...FACT, fill: GREY }));
    y += 66;
  }
  const height = y + 30;
  const head = [
    `<rect width="${WIDTH}" height="${HEAD}" fill="${INK}"/>`,
    write(list.title, SIDE, 92, { size: 54, weight: "extrabold", fill: "#ffffff" }),
    write(list.toDo, SIDE, 142, { size: 31, weight: "semibold", fill: PALE }),
    write(list.when, RIGHT, 142, { size: 31, weight: "semibold", fill: PALE }, "ends"),
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}"><rect width="${WIDTH}" height="${height}" fill="#ffffff"/>${head.join("")}${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
