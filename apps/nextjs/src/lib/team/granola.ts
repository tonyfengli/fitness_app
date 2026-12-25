/**
 * Reading a meeting's notes from Granola's shared page. Granola posts a link in the gym's
 * #meetings-tasks channel when a meeting ends; the post has one line, the page has the notes.
 * No model is involved: the page's own data is decoded into plain text. Ported from ai-crew
 * gym/gym-mcp/granola.mjs, which G1 Bot and the Mini's nightly catch-up use.
 */

import { slack } from "./notify";

/** #meetings-tasks in the founders' Slack */
const MEETINGS_CHANNEL = process.env.MEETINGS_CHANNEL ?? "C0A36HEPEE5";
/** A note's link, and the note's own id in it */
const NOTE_LINK = /https:\/\/notes\.granola\.ai\/[dt]\/([0-9a-f-]{36})(?:-[a-z0-9]+)?/;

export interface GranolaNote {
  title: string | null;
  /** When the note was started, i.e. when the meeting was */
  createdAt: string | null;
  /** null while Granola is still writing them */
  notes: string | null;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Text from a web page as it reads: "&amp;" is &, and "&#39;" and "&#x27;" are ' */
export const unescaped = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,5})|#(\d{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (_, hex?: string, number?: string, name?: string) =>
    name ? (NAMED[name.toLowerCase()] ?? "") : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(number)),
  );

/** The note in a shared page: the page carries it as escaped HTML inside its own data */
export function granolaNote(html: string): GranolaNote {
  const head = /<meta property="og:title" content="([^"]*)"/.exec(html)?.[1];
  const title = head ? unescaped(head) : null;
  let data = "";
  for (const [, piece] of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      data += JSON.parse(piece ?? '""') as string;
    } catch {
      // not one of the pieces the note is in
    }
  }
  const key = '"original_content":';
  const at = data.indexOf(`${key}"`);
  const literal = at < 0 ? null : /^"(?:[^"\\]|\\.)*"/.exec(data.slice(at + key.length));
  if (!literal) return { title, createdAt: null, notes: null };
  let body = JSON.parse(literal[0]) as string;
  // Long notes are kept apart, as "$<id>": a row "<id>:T<length in bytes, hex>,<text>"
  const id = /^\$([0-9a-f]+)$/.exec(body)?.[1];
  if (id) {
    const row = new RegExp(`(?:^|\\n)${id}:T([0-9a-f]+),`).exec(data);
    if (!row) return { title, createdAt: null, notes: null };
    const start = Buffer.byteLength(data.slice(0, row.index + row[0].length));
    body = Buffer.from(data)
      .subarray(start, start + parseInt(row[1] ?? "0", 16))
      .toString("utf8");
  }
  const notes = unescaped(
    body
      .replace(/<h[1-6][^>]*>/g, "\n## ")
      .replace(/<\/h[1-6]>/g, "\n")
      .replace(/<li[^>]*>/g, "- ")
      .replace(/<\/li>/g, "\n")
      .replace(/<br\s*\/?>|<\/p>|<hr\s*\/?>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, createdAt: /"created_at":"([^"]+)"/.exec(data)?.[1] ?? null, notes: notes || null };
}

export async function readGranola(url: string): Promise<GranolaNote> {
  // The time in the address keeps an old copy of the page from being served
  const page = await fetch(`${url.split("?")[0]}?t=${Date.now()}`, { headers: { "User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
  if (!page.ok) throw new Error(`Granola answered ${page.status} for that note (it may not be shared by link)`);
  return granolaNote(await page.text());
}

/** The notes posted in #meetings-tasks in the last `days` days, newest first, each of them once */
export async function granolaPosts(days: number): Promise<{ url: string; postedAt: Date }[]> {
  const oldest = Math.floor(Date.now() / 1000) - days * 86400;
  // Newest first. The link is in the post's blocks, not in its text.
  const { messages = [] } = await slack<{ ok: boolean; messages?: { ts?: string; text?: string; blocks?: unknown }[] }>("conversations.history", { channel: MEETINGS_CHANNEL, oldest, limit: 200 }, true);
  const posts = new Map<string, { url: string; postedAt: Date }>();
  for (const m of messages) {
    const [url, note] = NOTE_LINK.exec(m.text ?? "") ?? NOTE_LINK.exec(JSON.stringify(m.blocks ?? [])) ?? [];
    if (url && note && !posts.has(note)) posts.set(note, { url, postedAt: new Date(Number(m.ts) * 1000) });
  }
  return [...posts.values()];
}
