import { snippet } from "../kilo-leads-core";

const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,63}/g;
const LONGEST = 200_000; // characters of a message as it came, pictures and styles included
const WORDS = 10_000; // and of what they wrote themselves
/** Where the mail they answered begins: "On Tue, Dec 1, Elev8 wrote:", Outlook's "From: … Sent: …", or a line of its own */
const THEIRS_ENDS = /\bOn (?=[\s\S]{0,80}\d)[\s\S]{5,250}? wrote:|\bFrom:[\s\S]{1,200}?\b(Sent|Date):|-{3,} ?(Original|Forwarded) message/i;
/** What a phone or a mail program adds under everything */
const ADDED = /^\s*(sent from (my|yahoo|mail for)\b.*|get outlook for \w+)\s*$/i;

/** Someone's own words on one line: without the mail they replied to, phone numbers or addresses */
export function ownWords(body: string | null | undefined): string {
  const text = (body ?? "")
    .slice(0, LONGEST)
    .replace(/<(style|script)[^<>]*>[\s\S]*?(<\/\1>|$)/gi, " ")
    .replace(/<blockquote[\s\S]*$/i, " ")
    .replace(/<(br|\/p|\/div|\/tr)\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .split(THEIRS_ENDS)[0]!
    .split("\n")
    .filter((line) => !line.trim().startsWith(">") && !ADDED.test(line))
    .join("\n");
  return snippet(text.slice(0, WORDS).replace(EMAIL, "[email]"), WORDS);
}

/** The latest of several messages that fit, each of them whole. The last one is always in it, cut when it is too long itself. */
export function latestThatFit(said: string[], most: number): string {
  const last = said.at(-1) ?? "";
  let text = last.length > most ? `${last.slice(0, most - 1).trimEnd()}…` : last;
  for (const earlier of said.slice(0, -1).reverse()) {
    if (earlier.length + text.length + 3 > most) return `… / ${text}`;
    text = `${earlier} / ${text}`;
  }
  return text;
}
