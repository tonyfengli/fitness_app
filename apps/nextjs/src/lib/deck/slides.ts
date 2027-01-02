/**
 * What a slide of the Monday deck can be: ten layouts, agreed with Tony on January 1, 2027 after going
 * through every deck of 2026. The assistant picks a layout and fills in its words (the rules are in
 * check.ts); how it looks is decided in draw.ts, never by the assistant.
 */

export const LAYOUTS = ["cover", "people", "scoreboard", "table", "question", "proposal", "who_does_what", "steps", "short_bullets", "full_bullets"] as const;
export type Layout = (typeof LAYOUTS)[number];

export interface Bullet {
  text: string;
  /** 1 = a main bullet, 2 and 3 = under it */
  level: number;
}

/** A slide as it is drawn and read back. Every layout but the two with bullets and the cover comes down to rows of words. */
export type Slide = { title: string } & (
  | { layout: "cover"; person: string | null; link: string | null; /** The meeting's day, on the deck's first slide */ date: string | null }
  | { layout: "people" | "who_does_what"; rows: string[][] }
  | { layout: "table"; columns: string[]; rows: string[][] }
  | { layout: "scoreboard"; numbers: { name: string; now: string; change: string }[]; takeaway: string | null }
  | { layout: "question"; followUps: string[] }
  | { layout: "proposal"; why: string; risk: string; decided: string }
  | { layout: "steps"; steps: string[]; now: number | null }
  | { layout: "short_bullets" | "full_bullets"; bullets: Bullet[] }
);

export const BLANK = "____";

/** One line of plain words: no line breaks, no stars from chat formatting, one way to write a blank, and none of the signs Google leaves out */
export const clean = (text: string) =>
  text.replace(/[\p{Cc}\p{Co}\u2028\u2029]+/gu, " ").replace(/\*\*/g, "").replace(/_{2,}/g, BLANK).replace(/ {2,}/g, " ").trim();
/** Every word on a slide, in order */
export function wordsOf(slide: Slide): string[] {
  const rest = (): string[] => {
    switch (slide.layout) {
      case "cover": return [slide.person, slide.link].filter((w) => w !== null);
      case "people": case "who_does_what": return slide.rows.flat();
      case "table": return [...slide.columns, ...slide.rows.flat()];
      case "scoreboard": return [...slide.numbers.flatMap((n) => [n.name, n.now, n.change]), ...(slide.takeaway ? [slide.takeaway] : [])];
      case "question": return slide.followUps;
      case "proposal": return [slide.why, slide.risk, slide.decided];
      case "steps": return slide.steps;
      case "short_bullets": case "full_bullets": return slide.bullets.map((b) => b.text);
    }
  };
  return [slide.title, ...rest()];
}

/** How many places on it still wait for somebody's word */
export const blanksIn = (slide: Slide) => wordsOf(slide).join("\n").split(BLANK).length - 1;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The days named in a line, as "01-04". "May 3" is one; "march on" isn't. */
export function daysNamed(text: string): string[] {
  const two = (n: number) => String(n).padStart(2, "0");
  const named = [...text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*)\.? (\d{1,2})(?:st|nd|rd|th)?\b/gi)].flatMap(([, short = "", rest = "", day]) => {
    const month = MONTHS.findIndex((m) => m.startsWith(short.toLowerCase()));
    const whole = (short + rest).toLowerCase();
    return MONTHS[month]?.startsWith(whole) || whole === "sept" ? [`${two(month + 1)}-${two(Number(day))}`] : [];
  });
  const numbers = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g)].map(([, month, day]) => `${two(Number(month))}-${two(Number(day))}`);
  return [...named, ...numbers];
}

const NAMES: Record<Layout, string> = {
  cover: "COVER", people: "PEOPLE", scoreboard: "SCOREBOARD", table: "TABLE", question: "QUESTION", proposal: "PROPOSAL",
  who_does_what: "WHO DOES WHAT", steps: "STEPS", short_bullets: "SHORT BULLETS", full_bullets: "FULL BULLETS",
};
export const layoutName = (slide: Slide) => NAMES[slide.layout];

/** A slide as the skeleton in the chat writes it, without its number and layout */
export function skeleton(slide: Slide): string[] {
  const row = (cells: string[]) => cells.join(" | ");
  const body = (): string[] => {
    switch (slide.layout) {
      case "cover": return [...(slide.date ? [`Date: ${slide.date}`] : []), ...(slide.person ? [`Person: ${slide.person}`] : []), ...(slide.link ? [`Link: ${slide.link}`] : [])];
      case "people": return slide.rows.map(([name, line]) => `${name}: ${line}`);
      case "who_does_what": return slide.rows.map(row);
      case "table": return [slide.columns, ...slide.rows].map(row);
      case "scoreboard": return [...slide.numbers.map((n) => row([n.name, n.now, ...(n.change ? [n.change] : [])])), ...(slide.takeaway ? [`Takeaway: ${slide.takeaway}`] : [])];
      case "question": return slide.followUps.map((q) => `- ${q}`);
      case "proposal": return [`Why: ${slide.why}`, `If it goes wrong: ${slide.risk}`, `Decided: ${slide.decided}`];
      case "steps": return [...slide.steps.map((s, i) => `${i + 1}. ${s}`), `Now: ${slide.now ?? BLANK}`];
      case "short_bullets": case "full_bullets": return slide.bullets.map((b) => `${"  ".repeat(b.level - 1)}- ${b.text}`);
    }
  };
  return [`Title: ${slide.title}`, ...body()];
}
