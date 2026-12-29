/**
 * The sales list (board.ts) as a picture, for who asks to see it: a line for each column somebody is on today, and with it
 * the names of who is left; under them today's members and tasks, and the names of who wrote back (what they wrote takes somebody to
 * read it). The same list always gives the same picture: no model is involved, and the letters are the birthday cards' own
 * font, so Vercel draws them like a Mac does.
 */

import sharp from "sharp";

import type { Weight } from "../celebrations/text";
import type { MembersNow } from "../member-list/list";
import type { TasksNow } from "../team/task-list";
import type { Placed } from "./day-lines";
import { cutText, drawable, textPath, textWidth } from "../celebrations/text";
import { ptTime } from "../kilo-leads-core";
import { NO_REPLIES, openMembers, paymentNames, pickLine, repliesTitle, replyNames, standOf } from "../member-list/list";
import { tasksSay, tasksTitle, toDo } from "../team/task-list";
import { NO_LEADS, shown, standSays, weekday } from "./board";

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

interface Drawn {
  svg: string;
  /** Where the next one begins */
  bottom: number;
}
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

/** Around `middle`: empty, or ticked when it is done */
function drawBox(isClear: boolean, middle: number, size = BOX): string {
  const top = middle - size / 2;
  const left = SIDE + (BOX - size) / 2;
  if (!isClear) return rect(left + 2, top + 2, size - 4, size - 4, "#ffffff", `rx="11" stroke="${PALE}" stroke-width="4"`);
  const at = (x: number, y: number) => `${left + size * x} ${top + size * y}`;
  return `${rect(left, top, size, size, GREEN, `rx="12"`)}<path d="M${at(0.24, 0.53)} L${at(0.43, 0.71)} L${at(0.77, 0.32)}" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Who is left; whoever has no name is counted, behind the others */
function namesIn({ leads }: Placed): string[] {
  const left = leads.filter((l) => !l.isDone);
  const named = left.flatMap((l) => l.label ?? []);
  const nameless = left.length - named.length;
  return [...named, ...(nameless ? [`${nameless} with no name`] : [])];
}
/** The names one behind the other, and "and 9 others" when there isn't room for all */
function drawNames(all: string[], top: number, from = TEXT): Drawn {
  const style = { ...NAMES, fill: GREY };
  const names = all.map((name) => cutText(readable(name, NAMES.weight), NAMES.size, NAMES.weight, 500));
  const others = (n: number) => `and ${n} ${n === 1 ? "other" : "others"}`;
  const comma = widthOf(", ", NAMES);
  const y = (l: number) => top + 32 + l * NAMES_LINE;
  const parts: string[] = [];
  let x = from;
  let line = 0;
  for (const [i, name] of names.entries()) {
    const wide = widthOf(name, NAMES);
    const isLast = i === names.length - 1;
    const room = RIGHT - (isLast ? 0 : line === MOST_LINES - 1 ? comma + widthOf(others(names.length - i - 1), NAMES) : comma);
    if (x > from && x + wide > room) {
      if (line === MOST_LINES - 1) {
        parts.push(write(others(names.length - i), x, y(line), style));
        break;
      }
      line++;
      x = from;
    }
    parts.push(write(isLast ? name : `${name},`, x, y(line), style));
    x += wide + comma;
  }
  return { svg: parts.join(""), bottom: y(line) + 22 };
}

/** A column from `top` on */
function drawColumn(column: Placed, top: number): Drawn {
  const middle = top + 46;
  const isDone = !column.left;
  const says = write(standSays(column), RIGHT, middle + 13, { size: 35, weight: isDone ? "semibold" : "extrabold", fill: isDone ? GREEN : INK }, { ends: true });
  const names = isDone ? { svg: "", bottom: top + 92 } : drawNames(namesIn(column), top + 78);
  return { svg: drawBox(isDone, middle) + write(column.title, TEXT, middle + 14, { ...TITLE, fill: isDone ? PALE : INK }, { crossed: isDone }) + says + names.svg, bottom: names.bottom };
}
/** Nobody on any of the four */
const drawNobody = (top: number): Drawn => ({
  svg: write("Leads", TEXT, top + 60, { ...TITLE, fill: PALE }) + write(NO_LEADS, RIGHT, top + 59, { size: 35, weight: "semibold", fill: GREY }, { ends: true }),
  bottom: top + 92,
});

const SMALL_BOX = 36;
const PICK_LINE = 60;
/** The heading of a part, how far it is on the right, and where its lines begin */
function drawTitle(title: string, says: string, isDone: boolean, top: number, fill = isDone ? GREEN : INK): Drawn {
  return { svg: write(title, SIDE, top + 60, { ...TITLE, fill: INK }) + write(says, RIGHT, top + 60, { size: 35, weight: isDone ? "semibold" : "extrabold", fill }, { ends: true }), bottom: top + 88 };
}
/** A tick box, a name and what is said behind it, on one line. Without a box it is off for today, and not because it was done. */
function drawPick({ label, says, isDone, isOff = false }: { label: string; says: string; isDone: boolean; isOff?: boolean }, top: number): Drawn {
  const middle = top + PICK_LINE / 2;
  const name = cutText(readable(label, "extrabold"), 33, "extrabold", 620);
  const style = { size: 33, weight: "extrabold", fill: isDone || isOff ? PALE : INK } as const;
  const x = TEXT + widthOf(name, style) + 16;
  const said = write(cutText(readable(says, NAMES.weight), NAMES.size, NAMES.weight, RIGHT - x), x, middle + 11, { ...NAMES, fill: isDone ? GREEN : GREY });
  return { svg: (isOff ? "" : drawBox(isDone, middle, SMALL_BOX)) + write(name, TEXT, middle + 12, style, { crossed: isDone }) + said, bottom: top + PICK_LINE };
}
/** Lines one under the other */
function stack<T>(items: T[], top: number, draw: (item: T, top: number) => Drawn): Drawn {
  return items.reduce<Drawn>(({ svg, bottom }, item) => {
    const next = draw(item, bottom);
    return { svg: svg + next.svg, bottom: next.bottom };
  }, { svg: "", bottom: top });
}
/** Who owes money, on as many lines as the names need */
function drawPayments(d: MembersNow, top: number): Drawn {
  if (!d.payments.length) return drawPick({ label: "Payments", says: "clear", isDone: true }, top);
  const middle = top + PICK_LINE / 2;
  const style = { size: 33, weight: "extrabold", fill: INK } as const;
  const names = drawNames(paymentNames(d), middle - 21, TEXT + widthOf("Payments", style) + 16);
  return { svg: drawBox(false, middle, SMALL_BOX) + write("Payments", TEXT, middle + 12, style) + names.svg, bottom: Math.max(top + PICK_LINE, names.bottom - 12) };
}
/** Today's members, a line each */
function drawMembers(d: MembersNow, top: number): Drawn {
  const title = drawTitle("Members", standOf(d), !openMembers(d) && (d.pick === "done" || d.nobody), top);
  const payments = drawPayments(d, title.bottom);
  const picks = stack(d.picks, payments.bottom, (p, y) => drawPick({ label: p.label, says: pickLine(p, d.day), isDone: !!p.done }, y));
  return { svg: title.svg + payments.svg + picks.svg, bottom: picks.bottom + 12 };
}
/** One founder's tasks of today */
function drawTasks(t: TasksNow, top: number): Drawn {
  const title = drawTitle(tasksTitle(t), tasksSay(t), t.picks.length ? !toDo(t) : !t.open, top);
  const picks = stack(t.picks, title.bottom, (p, y) => drawPick({ label: p.label, says: p.says, isDone: p.state === "done", isOff: p.state === "off" }, y));
  return { svg: title.svg + picks.svg, bottom: picks.bottom + 12 };
}
/** The names of who wrote back */
function drawReplies(d: MembersNow, top: number): Drawn {
  const none = !d.replies.length;
  const title = drawTitle(repliesTitle(d), none ? NO_REPLIES.toLowerCase() : String(d.replies.length), none, top, none ? GREY : INK);
  if (none) return { svg: title.svg, bottom: top + 84 };
  const names = drawNames(replyNames(d), top + 82, SIDE);
  return { svg: title.svg + names.svg, bottom: names.bottom };
}

export async function drawBoard(lines: Placed[], at: Date, members?: MembersNow | null, tasks: TasksNow[] = []): Promise<Buffer> {
  const big = { size: 48, weight: "extrabold", fill: "#ffffff" } as const;
  const columns = shown(lines);
  const left = columns.reduce((n, c) => n + c.left, 0);
  const parts = [
    rect(0, 0, WIDTH, HEAD, INK),
    write(weekday(at), SIDE, 77, big),
    write(ptTime(at), SIDE + widthOf(weekday(at), big) + 22, 77, { size: 32, weight: "semibold", fill: "#cbd5e1" }),
    write(left ? `${left} to go` : columns.length ? "All leads done" : "No leads", RIGHT, 77, { size: 32, weight: "extrabold", fill: "#ffffff" }, { ends: true }),
  ];
  let y = HEAD + 10;
  if (!columns.length) {
    const { svg, bottom } = drawNobody(y);
    parts.push(svg);
    y = bottom;
  }
  columns.forEach((column, i) => {
    if (i) parts.push(rule(y));
    const { svg, bottom } = drawColumn(column, y);
    parts.push(svg);
    y = bottom;
  });
  const others = [
    ...(members ? [(top: number) => drawMembers(members, top)] : []),
    ...tasks.map((t) => (top: number) => drawTasks(t, top)),
    ...(members ? [(top: number) => drawReplies(members, top)] : []),
  ];
  others.forEach((draw, i) => {
    parts.push(i ? rule(y) : rect(0, y + 8, WIDTH, 14, "#eef2f7"));
    const { svg, bottom } = draw(i ? y : y + 22);
    parts.push(svg);
    y = bottom;
  });
  const height = Math.ceil(y + 18);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}">${rect(0, 0, WIDTH, height, "#ffffff")}${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
