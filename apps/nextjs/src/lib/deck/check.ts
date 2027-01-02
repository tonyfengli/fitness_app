/**
 * The rules a slide has to keep before it is drawn.
 *
 *  - Words stay as they were given. A slide that breaks a rule is turned down with the reason, never
 *    quietly cut. Only full bullets go on by themselves, on a second slide with every word kept.
 *  - What nobody has said yet is a blank, "____": it is drawn in grey and counted, never filled in.
 *  - A password, a login or an email address never gets onto a slide.
 */

import type { Bullet, Layout, Slide } from "./slides";
import { fits } from "./draw";
import { BLANK, clean, wordsOf } from "./slides";

/** A slide as it is asked for: its layout, its title, and only the fields that layout has */
export interface Given {
  layout: Layout;
  title: string;
  person?: string;
  link?: string;
  people?: { name: string; line: string }[];
  numbers?: { name: string; now: string; change?: string }[];
  takeaway?: string;
  columns?: string[];
  rows?: string[][];
  follow_ups?: string[];
  why?: string;
  risk?: string;
  decided?: string;
  jobs?: { job: string; owner?: string; due?: string }[];
  steps?: string[];
  now?: number;
  bullets?: { text: string; level?: number }[];
}

/** Something about the slide, or the deck, that has to be put right first. Nothing was changed. */
export class DeckRuleError extends Error {}

const orBlank = (text?: string) => clean(text ?? "") || BLANK;
const orNone = (text?: string) => clean(text ?? "") || null;
/** Without the dash or number somebody typed in front: the layout brings its own */
const unmarked = (text: string) => clean(text).replace(/^(?:[-•–]\s+|\d{1,2}[.)]\s+)/, "");

/** What each layout takes besides its title */
const FIELDS: Record<Layout, { needs: (keyof Given)[]; takes: (keyof Given)[] }> = {
  cover: { needs: [], takes: ["person", "link"] },
  people: { needs: ["people"], takes: [] },
  scoreboard: { needs: ["numbers"], takes: ["takeaway"] },
  table: { needs: ["columns", "rows"], takes: [] },
  question: { needs: [], takes: ["follow_ups"] },
  proposal: { needs: [], takes: ["why", "risk", "decided"] },
  who_does_what: { needs: ["jobs"], takes: [] },
  steps: { needs: ["steps"], takes: ["now"] },
  short_bullets: { needs: ["bullets"], takes: [] },
  full_bullets: { needs: ["bullets"], takes: [] },
};
const PERSON_WORDS = 15;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What a slide can't say, whoever wrote it. The words themselves are never repeated in the reason. */
function secretIn(text: string): string | null {
  if (/[\w.+-]+@[\w-]+\.\w{2,}/.test(text)) return "an email address";
  if (/\bpin\b(?: is)?\s*[:=]?\s*\d/i.test(text) || /\b(?:pass ?(?:word|code)|pwd?|log-?in|user ?name)\b(?: is)?\s*[:=]\s*(?!_)\S/i.test(text) || /\bpass(?:word|code) is (?!_|not\b)\S*\d/i.test(text)) return "a password or a login";
  const outside = text.replace(/https?:\/\/\S+/g, "");
  if (/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{28,}\b/i.test(outside) || /[?&](?:token|key|password|pwd|secret)=/i.test(text)) return "a key or a code to get in";
  return null;
}

/** A link that opens: https, and no login inside it */
function checkLink(link: string): string | null {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !url.username && !url.password ? null : "the link has to start with https://";
  } catch {
    return "the link isn't a whole address, starting with https://";
  }
}

const shape = (given: Given): Slide => {
  const title = clean(given.title);
  const bullets = (given.bullets ?? []).map((b) => ({ text: unmarked(b.text), level: b.level ?? 1 })).filter((b) => b.text);
  switch (given.layout) {
    case "cover": return { layout: "cover", title, person: orNone(given.person), link: orNone(given.link), date: null };
    case "people": return { layout: "people", title, rows: (given.people ?? []).map((p) => [orBlank(p.name), orBlank(p.line)]) };
    case "scoreboard": return { layout: "scoreboard", title, numbers: (given.numbers ?? []).map((n) => ({ name: orBlank(n.name), now: orBlank(n.now), change: clean(n.change ?? "") })), takeaway: orNone(given.takeaway) };
    case "table": return { layout: "table", title, columns: (given.columns ?? []).map(orBlank), rows: (given.rows ?? []).map((row) => row.map(orBlank)) };
    case "question": return { layout: "question", title, followUps: (given.follow_ups ?? []).map(unmarked).filter(Boolean) };
    case "proposal": return { layout: "proposal", title, why: orBlank(given.why), risk: orBlank(given.risk), decided: orBlank(given.decided) };
    case "who_does_what": return { layout: "who_does_what", title, rows: (given.jobs ?? []).map((j) => [orBlank(j.job), orBlank(j.owner), orBlank(j.due)]) };
    case "steps": return { layout: "steps", title, steps: (given.steps ?? []).map(unmarked).filter(Boolean), now: given.now ?? null };
    case "short_bullets": return { layout: "short_bullets", title, bullets };
    case "full_bullets": return { layout: "full_bullets", title, bullets };
  }
};

/** What is wrong with a slide. `was`: the slide it replaces, whose own words and number of rows are never what is wrong. */
function problems(given: Given, slide: Slide, was?: Slide): string[] {
  const { needs, takes } = FIELDS[given.layout];
  const there = (Object.keys(given) as (keyof Given)[]).filter((f) => given[f] !== undefined && f !== "layout" && f !== "title");
  const missing = needs.filter((f) => !there.includes(f));
  const unused = there.filter((f) => !needs.includes(f) && !takes.includes(f));
  if (missing.length) return [`it needs ${missing.join(" and ")}`];
  if (unused.length) return [`this layout has no ${unused.join(" or ")}`];
  if (!slide.title) return ["it needs a title"];

  const old = new Set(was ? wordsOf(was) : []);
  const same = was?.layout === slide.layout ? was : null;
  const wrong: string[] = [];
  const upTo = (n: number, most: number, before: number | undefined, one: string) => {
    if (n < 1) wrong.push(`it needs at least one ${one}`);
    if (n > Math.max(most, before ?? 0)) wrong.push(`it holds ${count(most, one)} at most, and this has ${n}`);
  };
  switch (slide.layout) {
    case "cover": {
      const bad = slide.link && !old.has(slide.link) ? checkLink(slide.link) : null;
      if (bad) wrong.push(bad);
      break;
    }
    case "people":
      upTo(slide.rows.length, 7, same?.layout === "people" ? same.rows.length : 0, "person");
      for (const [name = "", line = ""] of slide.rows) {
        const words = line.split(" ").length;
        if (words > PERSON_WORDS && !old.has(line)) wrong.push(`the line for ${name} has ${words} words, and ${PERSON_WORDS} is the most`);
      }
      break;
    case "who_does_what":
      upTo(slide.rows.length, 6, same?.layout === "who_does_what" ? same.rows.length : 0, "job");
      break;
    case "table":
      upTo(slide.columns.length, 4, same?.layout === "table" ? same.columns.length : 0, "column");
      upTo(slide.rows.length, 7, same?.layout === "table" ? same.rows.length : 0, "row");
      if (slide.rows.some((row) => row.length !== slide.columns.length)) wrong.push(`every row needs ${count(slide.columns.length, "cell")}, one for each column`);
      break;
    case "scoreboard":
      upTo(slide.numbers.length, 4, 0, "number");
      break;
    case "question":
      if (slide.followUps.length > 2) wrong.push(`it holds 2 follow-up questions at most, and this has ${slide.followUps.length}`);
      break;
    case "steps":
      upTo(slide.steps.length, 6, same?.layout === "steps" ? same.steps.length : 0, "step");
      if (slide.now !== null && (slide.now < 1 || slide.now > slide.steps.length)) wrong.push(`"now" has to be the number of one of its steps, 1 to ${slide.steps.length}`);
      break;
    case "short_bullets":
      upTo(slide.bullets.length, 4, same?.layout === "short_bullets" ? same.bullets.length : 0, "bullet");
      if (slide.bullets.some((b) => b.level > 1)) wrong.push("it has no sub-bullets: use full_bullets for those");
      break;
    case "full_bullets": {
      upTo(slide.bullets.length, 60, 0, "line");
      const jump = slide.bullets.find((b, i) => b.level > (slide.bullets[i - 1]?.level ?? (same ? 3 : 0)) + 1);
      if (jump) wrong.push(`"${jump.text.slice(0, 40)}" is a level ${jump.level} bullet with nothing above it to belong to`);
    }
  }
  const secret = wordsOf(slide).filter((w) => !old.has(w)).map(secretIn).find(Boolean);
  if (secret) wrong.push(`it has what looks like ${secret}, and that can't go on a slide`);
  return wrong;
}

const TOO_LONG = "its words don't fit, and the text isn't made any smaller than this. Shorten it, or split it over two slides";
const CONTINUED = " (continued)";

/** The longest start of a run of bullets that fits on one slide */
function startThatFits(title: string, bullets: Bullet[]): number {
  let end = 0;
  let mains = 0;
  while (end < bullets.length) {
    if (bullets[end]?.level === 1) mains++;
    if (mains > 5 || !fits({ layout: "full_bullets", title, bullets: bullets.slice(0, end + 1) })) break;
    end++;
  }
  if (end === bullets.length) return end;
  // A main bullet goes to the next slide with everything under it, unless that leaves this one half empty
  const block = bullets.slice(0, end + 1).map((b) => b.level).lastIndexOf(1);
  return block >= end / 2 && block > 0 ? block : end;
}

/** Full bullets over as many slides as they need. Any other slide is one slide, or doesn't fit. */
function pages(slide: Slide): Slide[] | null {
  if (slide.layout !== "full_bullets") return fits(slide) ? [slide] : null;
  const made: Slide[] = [];
  let left = slide.bullets;
  while (left.length) {
    const title = made.length && !slide.title.endsWith(CONTINUED) ? slide.title + CONTINUED : slide.title;
    const end = startThatFits(title, left);
    if (!end) return null;
    made.push({ layout: "full_bullets", title, bullets: left.slice(0, end) });
    left = left.slice(end);
  }
  return made;
}

/** The slides as they can be drawn, more than one only for full bullets that go on. Everything that is wrong is said at once. */
export function checked(asked: { given: Given; name: string; was?: Slide }[]): Slide[][] {
  const wrong: string[] = [];
  const good = asked.map(({ given, name, was }) => {
    const slide = shape(given);
    const found = problems(given, slide, was);
    const made = found.length ? null : pages(slide);
    if (!found.length && !made) found.push(TOO_LONG);
    wrong.push(...found.map((why) => `${name} (${given.layout}): ${why}.`));
    return made ?? [];
  });
  if (wrong.length) throw new DeckRuleError(wrong.slice(0, 12).join("\n"));
  return good;
}
