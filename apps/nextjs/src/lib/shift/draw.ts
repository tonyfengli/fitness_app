/**
 * Draws the picture of a shift's checklist (picture.ts) as a JPEG. The same list always gives the same picture: no model
 * is involved, and the letters are the birthday cards' own font, so Vercel draws them like a Mac does.
 */

import sharp from "sharp";

import type { Weight } from "../celebrations/text";
import type { Box } from "./checklist";
import type { ListPicture, Name, PictureLine } from "./picture";
import { cutText, drawable, fitLines, textPath, textWidth } from "../celebrations/text";

const WIDTH = 1080;
const SIDE = 52;
const RIGHT = WIDTH - SIDE;
const GAP = 24;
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
const MOST_LINES = 3;
const PILL = { Call: { ink: "#15803d", back: "#dcfce7" }, Text: { ink: "#1d4ed8", back: "#dbeafe" } };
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

/** Around `middle`: empty, ticked, or a dash where there is nobody */
function drawBox(box: Box, middle: number): string {
  const top = middle - BOX / 2;
  if (box === "none") return rect(SIDE + 10, middle - 2, BOX - 20, 4, "#cbd5e1", `rx="2"`);
  if (box === "open") return rect(SIDE + 2, top + 2, BOX - 4, BOX - 4, "#ffffff", `rx="11" stroke="${PALE}" stroke-width="4"`);
  const at = (x: number, y: number) => `${SIDE + BOX * x} ${top + BOX * y}`;
  return `${rect(SIDE, top, BOX, BOX, GREEN, `rx="12"`)}<path d="M${at(0.24, 0.53)} L${at(0.43, 0.71)} L${at(0.77, 0.32)}" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** The names one behind the other, whoever is done crossed off, and "and 9 others" when there isn't room for all */
function drawNames(all: Name[], top: number): { svg: string; bottom: number } {
  const comma = widthOf(", ", NAMES);
  const names = all.map((n) => ({ ...n, name: cutText(readable(n.name, NAMES.weight), NAMES.size, NAMES.weight, 500) }));
  const placed: (Name & { x: number; line: number })[] = [];
  const others = (n: number) => `and ${n} ${n === 1 ? "other" : "others"}`;
  let x = TEXT;
  let line = 0;
  for (const [i, n] of names.entries()) {
    const wide = widthOf(n.name, NAMES);
    const isLast = i === names.length - 1;
    const room = RIGHT - (line === MOST_LINES - 1 && !isLast ? comma + widthOf(others(names.length - i - 1), NAMES) : isLast ? 0 : comma);
    if (x > TEXT && x + wide > room) {
      if (line === MOST_LINES - 1) break;
      line++;
      x = TEXT;
    }
    placed.push({ ...n, x, line });
    x += wide + comma;
  }
  const y = (l: number) => top + 32 + l * NAMES_LINE;
  const rest = names.length - placed.length;
  return {
    svg: [
      ...placed.map((n, i) => {
        const isEnd = i === names.length - 1;
        const wide = widthOf(n.name, NAMES);
        return write(n.name, n.x, y(n.line), { ...NAMES, fill: n.done ? PALE : GREY }, { crossed: n.done }) + (isEnd ? "" : write(",", n.x + wide, y(n.line), { ...NAMES, fill: GREY }));
      }),
      rest > 0 && write(others(rest), x, y(line), { ...NAMES, fill: GREY }),
    ].filter(Boolean).join(""),
    bottom: y(line) + 22,
  };
}

/** A line from `top` on, and where the next one begins */
function drawLine(line: PictureLine, top: number): { svg: string; bottom: number } {
  const middle = top + 46;
  const isOver = line.box !== "open";
  const style = { ...TITLE, fill: isOver ? PALE : INK };
  const crossed = line.box === "done";
  if ("names" in line) {
    const says = write(line.says, RIGHT, middle + 13, { size: 35, weight: isOver ? "semibold" : "extrabold", fill: line.box === "done" ? GREEN : isOver ? PALE : INK }, { ends: true });
    const names = line.names.length ? drawNames(line.names, top + 78) : { svg: "", bottom: top + 92 };
    return { svg: drawBox(line.box, middle) + write(line.title, TEXT, middle + 14, style, { crossed }) + says + names.svg, bottom: names.bottom };
  }
  const { button } = line;
  const pill = button ? widthOf(button, { ...NAMES, weight: "extrabold" }) + 52 : 0;
  const room = RIGHT - TEXT - (pill ? pill + GAP : 0);
  const fact = readable(line.fact, NAMES.weight);
  const name = readable(line.name, TITLE.weight);
  // On one line when there is room, else what it is about goes underneath. An own task may need two lines for itself.
  const isOne = widthOf(name, TITLE) + GAP + widthOf(fact, NAMES) <= room;
  const { lines } = fitLines(name, TITLE.weight, room, 2, TITLE.size, TITLE.size);
  const under = middle + 14 + lines.length * 46 - 4;
  return {
    svg: [
      drawBox(line.box, middle),
      ...lines.map((l, i) => write(cutText(l, TITLE.size, TITLE.weight, room), TEXT, middle + 14 + i * 46, style, { crossed })),
      isOne ? write(fact, TEXT + widthOf(name, TITLE) + GAP, middle + 12, { ...NAMES, fill: isOver ? PALE : GREY }) : write(cutText(fact, NAMES.size, NAMES.weight, room), TEXT, under, { ...NAMES, fill: isOver ? PALE : GREY }),
      button && rect(RIGHT - pill, middle - 28, pill, 56, PILL[button].back, `rx="28"`) + write(button, RIGHT - 26, middle + 11, { ...NAMES, weight: "extrabold", fill: PILL[button].ink }, { ends: true }),
    ].filter(Boolean).join(""),
    bottom: isOne ? top + 92 : under + 26,
  };
}

/** The day and the time, and what is left at the end of it: underneath when both don't fit on one line */
function drawHead({ day, when, left }: ListPicture): { svg: string; bottom: number } {
  const big = { size: 48, weight: "extrabold", fill: "#ffffff" } as const;
  const small = { size: 32, weight: "semibold", fill: "#cbd5e1" } as const;
  const count = { size: 32, weight: "extrabold", fill: "#ffffff" } as const;
  const time = SIDE + widthOf(day, big) + 22;
  const isOne = time + widthOf(when, small) + GAP + widthOf(left, count) <= RIGHT;
  const bottom = isOne ? HEAD : HEAD + 48;
  return { svg: [rect(0, 0, WIDTH, bottom, INK), write(day, SIDE, 77, big), write(when, time, 77, small), write(left, isOne ? RIGHT : SIDE, isOne ? 77 : 130, count, { ends: isOne })].join(""), bottom };
}

export async function drawList(list: ListPicture): Promise<Buffer> {
  const parts: string[] = [];
  const head = drawHead(list);
  let y = head.bottom + 10;
  list.parts.forEach(({ title, lines }, p) => {
    if (title) {
      parts.push(rule(y), write(title.toUpperCase(), SIDE, y + 48, { size: 25, weight: "extrabold", letterSpacing: 1.4, fill: PALE }));
      y += 58;
    }
    lines.forEach((line, i) => {
      if (i || (p && !title)) parts.push(rule(y));
      const { svg, bottom } = drawLine(line, y);
      parts.push(svg);
      y = bottom;
    });
  });
  if (list.coming) {
    const { lines } = fitLines(readable(list.coming, NAMES.weight), NAMES.weight, RIGHT - SIDE, 2, 28, 28);
    parts.push(rule(y), ...lines.map((l, i) => write(cutText(l, 28, NAMES.weight, RIGHT - SIDE), SIDE, y + 48 + i * 38, { size: 28, weight: "semibold", fill: PALE })));
    y += 26 + lines.length * 38;
  }
  const height = Math.ceil(y + 18);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}">${rect(0, 0, WIDTH, height, "#ffffff")}${head.svg}${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
