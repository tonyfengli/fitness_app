/**
 * Card text as SVG paths, so the card renders the same on Vercel (which ships no fonts) as on a
 * Mac. Montserrat (OFL, see fonts/OFL.txt) is bundled and read with opentype.js; sharp then
 * draws the outlines and never needs a system font.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import opentype from "opentype.js"; // CJS build: default import (types in src/types/opentype.js.d.ts)
import type { Font } from "opentype.js";

export type Weight = "extrabold" | "semibold";

const FILES: Record<Weight, string> = {
  extrabold: "Montserrat-ExtraBold.ttf",
  semibold: "Montserrat-SemiBold.ttf",
};

const fonts = new Map<Weight, Font>();

function font(weight: Weight): Font {
  let f = fonts.get(weight);
  if (!f) {
    // process.cwd() is the app root on Vercel and in `next dev`; next.config lists this folder in
    // outputFileTracingIncludes so the files ship with the functions.
    const buf = readFileSync(join(process.cwd(), "src/lib/celebrations/fonts", FILES[weight]));
    f = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    fonts.set(weight, f);
  }
  return f;
}

export interface TextPath {
  /** SVG path data, positioned so the text is centered on `cx` with its baseline at `y` */
  d: string;
  width: number;
}

/** The outline of one line of text, centered on cx */
export function textPath(text: string, opts: { size: number; weight: Weight; cx: number; y: number; letterSpacing?: number }): TextPath {
  const f = font(opts.weight);
  const spacing = opts.letterSpacing ?? 0;
  const width = f.getAdvanceWidth(text, opts.size) + spacing * Math.max(0, text.length - 1);
  const x = opts.cx - width / 2;
  if (!spacing) return { d: f.getPath(text, x, opts.y, opts.size).toPathData(2), width };
  // Letter-spaced: lay glyphs out one at a time
  let cursor = x;
  const parts: string[] = [];
  for (const ch of text) {
    parts.push(f.getPath(ch, cursor, opts.y, opts.size).toPathData(2));
    cursor += f.getAdvanceWidth(ch, opts.size) + spacing;
  }
  return { d: parts.join(" "), width };
}

export const textWidth = (text: string, size: number, weight: Weight): number => font(weight).getAdvanceWidth(text, size);

/** Without what the font has no letters for (emoji, other scripts), which would come out as empty boxes */
export const drawable = (text: string, weight: Weight): string =>
  [...text.normalize("NFC")].filter((ch) => /\s/.test(ch) || font(weight).charToGlyphIndex(ch) > 0).join("").replace(/\s+/g, " ").trim();

/** The text, or as much of it as fits in `maxWidth` with "…" behind it */
export function cutText(text: string, size: number, weight: Weight, maxWidth: number): string {
  if (textWidth(text, size, weight) <= maxWidth) return text;
  let cut = text;
  while (cut && textWidth(`${cut}…`, size, weight) > maxWidth) cut = cut.slice(0, -1).trimEnd();
  return `${cut}…`;
}

/** The largest size (down to `min`) at which the text fits in `maxWidth` */
export function fitSize(text: string, weight: Weight, maxWidth: number, max: number, min: number): number {
  const f = font(weight);
  let size = max;
  while (size > min && f.getAdvanceWidth(text, size) > maxWidth) size -= 2;
  return size;
}

/**
 * Break text into at most `maxLines` lines at the largest size (down to `min`) where every
 * line fits in `maxWidth`. Words are never split; at `min` an over-long line is left to overflow.
 */
export function fitLines(text: string, weight: Weight, maxWidth: number, maxLines: number, max: number, min: number): { size: number; lines: string[] } {
  const f = font(weight);
  const words = text.trim().split(/\s+/).filter(Boolean);
  const wrap = (size: number) => {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && f.getAdvanceWidth(`${last} ${word}`, size) <= maxWidth) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    return lines;
  };
  for (let size = max; size > min; size -= 4) {
    const lines = wrap(size);
    if (lines.length <= maxLines && lines.every((l) => f.getAdvanceWidth(l, size) <= maxWidth)) return { size, lines };
  }
  const lines = wrap(min);
  return { size: min, lines: lines.length <= maxLines ? lines : [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(" ")] };
}
