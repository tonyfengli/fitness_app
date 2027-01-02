/**
 * How wide words are on a slide, so the size of the text is known before Google draws it, in thousandths of
 * the text size. For the words Helvetica's own widths (Adobe's published table): Helvetica Neue, which the
 * slides use, is a hair narrower. For the titles Montserrat Bold, measured in Chrome. A little is added on top.
 */

const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500,
  667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556,
  500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556,
  722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611,
  556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const TITLE = [
  283, 289, 437, 720, 638, 877, 728, 230, 357, 358, 434, 599, 262, 386, 262, 392, 679, 392, 590, 592, 689, 595, 637, 620, 660, 637, 262, 262, 599, 599, 599, 589, 1035, 766, 765, 724, 826, 671, 639, 771, 808, 328, 541,
  740, 604, 955, 808, 844, 732, 844, 735, 638, 618, 788, 746, 1163, 714, 676, 671, 368, 392, 368, 600, 500, 600, 617, 690, 591, 692, 631, 387, 700, 691, 301, 307, 655, 301, 1049, 691, 655, 690, 690, 431, 531, 435, 687,
  598, 937, 595, 598, 543, 391, 309, 391, 599,
];
/** The three kinds of letters on a slide */
const WIDTHS = { regular: REGULAR, bold: BOLD, title: TITLE };
export type Face = keyof typeof WIDTHS;

/** A letter that isn't in the table: as wide as a wide one. An emoji or a Chinese character takes the whole square. */
const OTHER = 722;
const SQUARE = 1000;
const SPARE = 1.03;

export function widthOf(text: string, size: number, face: Face = "regular"): number {
  const table = WIDTHS[face];
  let sum = 0;
  for (const letter of text) {
    const code = letter.codePointAt(0) ?? 0;
    sum += table[code - 32] ?? (code > 0x2e00 ? SQUARE : OTHER);
  }
  return (sum / 1000) * size * SPARE;
}

/** How many lines the text takes in this width. A word that is wider than that is broken, as Google does. */
export function linesOf(text: string, size: number, width: number, face: Face = "regular"): number {
  const space = widthOf(" ", size, face);
  let lines = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const wide = widthOf(word, size, face);
    if (used && used + space + wide <= width) {
      used += space + wide;
      continue;
    }
    if (used) lines++;
    used = wide;
    if (wide > width) {
      lines += Math.ceil(wide / width) - 1;
      used = wide % width;
    }
  }
  return lines;
}
