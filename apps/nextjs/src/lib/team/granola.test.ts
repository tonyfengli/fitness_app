/**
 * Tests for reading a Granola page (no network). The page is made up, in the shape Granola's has.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/team/granola.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { granolaNote, unescaped } from "./granola";

const HTML = "<h3>Marketing &amp; sales</h3><ul><li>Dana posts the flyer</li><li>Price: &lt;$200&gt; — it&#39;s “final”</li></ul><p>Next: Jan 4</p>";
const NOTES = "## Marketing & sales\n- Dana posts the flyer\n- Price: <$200> — it's “final”\nNext: Jan 4";
const push = (text: string) => `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`;
const page = (...pieces: string[]) => `<html><head><meta property="og:title" content="Q&amp;A with the city"/></head><body><script>self.__next_f.push([0])</script>${pieces.map(push).join("")}</body></html>`;
const note = (content: string) => `5:{"document":{"created_at":"2026-12-29T03:05:00.000Z","original_content":${JSON.stringify(content)}}}`;

test("a note's title, start and text come out of the page as plain text", () => {
  assert.deepEqual(granolaNote(page(note(HTML))), { title: "Q&A with the city", createdAt: "2026-12-29T03:05:00.000Z", notes: NOTES });
  // The page sends its data in pieces, cut anywhere
  const whole = note(HTML);
  assert.equal(granolaNote(page(whole.slice(0, 97), whole.slice(97))).notes, NOTES);
});

test("a long note is kept apart, and is measured in bytes, not letters", () => {
  const row = `1a:T${Buffer.byteLength(HTML).toString(16)},${HTML}`;
  assert.equal(granolaNote(page(`2:"—"\n`, `${row}2b:{"after":"not part of it"}\n`, note("$1a"))).notes, NOTES);
  assert.equal(granolaNote(page(note("$1a"))).notes, null); // the row isn't there
});

test("escaped characters read as themselves, and only once", () => {
  assert.equal(unescaped("Dana&#x27;s &quot;big&quot; plan &#8212; Q&amp;A&nbsp;2"), `Dana's "big" plan — Q&A 2`);
  assert.equal(unescaped("&amp;lt; AT&T &nope; &#9999999;"), "&lt; AT&T &nope; &#9999999;");
});

test("a page whose notes aren't up yet, or that changed, has none", () => {
  assert.deepEqual(granolaNote(page("5:{}")), { title: "Q&A with the city", createdAt: null, notes: null });
  assert.equal(granolaNote(page(note(""))).notes, null);
  assert.deepEqual(granolaNote("<html></html>"), { title: null, createdAt: null, notes: null });
});
