/**
 * For the tests: Google Drive and Google Slides, as far as the decks use them, kept in memory and as strict
 * as the real ones. Requests are carried out in order, all or none, and what Google refuses is refused here:
 * an id used twice, a place outside the text, clearing a box that is empty, a request it doesn't know.
 */

import type { SlidesRequest } from "./draw";

interface Style {
  fontFamily?: string;
  fontSize?: { magnitude: number };
  bold?: boolean;
  underline?: boolean;
  foregroundColor?: { opaqueColor: { rgbColor: Record<string, number> } };
  link?: { url: string };
}
interface Letter {
  letter: string;
  style: Style;
}
export interface FakeParagraph {
  letters: Letter[];
  level: number | null;
  style: Record<string, unknown>;
}
export interface FakeText {
  paragraphs: FakeParagraph[];
}
type Size = Record<"x" | "y" | "w" | "h", number>;
export interface FakeElement {
  id: string;
  kind: "box" | "rule" | "table" | "picture" | "number";
  placeholder?: string;
  box: Size;
  text: FakeText;
  cells: FakeText[][];
  look: Record<string, unknown>;
  widths: number[];
  rowHeight: number;
  borders: Record<string, unknown>[];
}
export interface FakePage {
  id: string;
  layout: string;
  elements: FakeElement[];
}
export interface FakeDeck {
  slides: FakePage[];
  revision: number;
}
interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
  trashed: boolean;
  parents: string[];
  appProperties: Record<string, string>;
}

export const emptyText = (): FakeText => ({ paragraphs: [{ letters: [], level: null, style: {} }] });
const wordsOf = (t: FakeText) => t.paragraphs.map((p) => p.letters.map((l) => l.letter).join("")).join("\n");
const element = (id: string, kind: FakeElement["kind"], box: Size, more: Partial<FakeElement> = {}): FakeElement => ({ id, kind, box, text: emptyText(), cells: [], look: {}, widths: [], rowHeight: 0, borders: [], ...more });

/** The three layouts of template.pptx */
const TITLE: Size = { x: 57.6, y: 28.8, w: 842.4, h: 86.4 };
const LAYOUTS: Record<string, Record<string, Size>> = {
  "lay-text": { TITLE, BODY: { x: 57.6, y: 118.8, w: 842.4, h: 356 } },
  "lay-big": { TITLE: { x: 57.6, y: 108, w: 842.4, h: 180 } },
  "lay-plain": { TITLE },
};
const placesOf = (layout: string, id: (type: string) => string) => Object.entries(LAYOUTS[layout] ?? {}).map(([type, box]) => element(id(type), "box", box, { placeholder: type }));

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};
const need = <T>(value: T | undefined | null, why: string): T => value ?? refuse(why);

interface Range {
  type: string;
  startIndex?: number;
  endIndex?: number;
}
interface Body {
  objectId: string;
  cellLocation?: { rowIndex: number; columnIndex: number };
  textRange?: Range;
  fields?: string;
  [other: string]: unknown;
}

function apply(deck: FakeDeck, request: SlidesRequest) {
  const [[name = "", given] = [], ...more] = Object.entries(request);
  if (more.length) refuse("one request holds one thing");
  const body = given as Body;
  const ids = () => deck.slides.flatMap((s) => [s.id, ...s.elements.map((e) => e.id)]);
  const fresh = (id: string) => {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_\-:]{4,49}$/.test(id)) refuse(`"${id}" can't be an id`);
    if (ids().includes(id)) refuse(`The object ID ${id} is used already`);
    return id;
  };
  const find = (id: string) => need(deck.slides.flatMap((s) => s.elements).find((e) => e.id === id), `The object (${id}) could not be found`);
  const page = (id: string) => need(deck.slides.find((s) => s.id === id), `The page (${id}) could not be found`);
  const textOf = () => {
    const e = find(body.objectId);
    if (!body.cellLocation) return e.kind === "box" ? e.text : refuse(`${e.id} holds no text`);
    return need(e.cells[body.cellLocation.rowIndex]?.[body.cellLocation.columnIndex], "no such cell");
  };
  /** Start and end, checked as Google does: a range holds something, and ends inside the text */
  const range = (text: FakeText): [number, number] => {
    const length = wordsOf(text).length;
    const r = need(body.textRange, "a range is needed");
    if (r.type === "ALL") return [0, length];
    const [start, end] = [r.startIndex ?? 0, r.endIndex ?? 0];
    if (r.type !== "FIXED_RANGE" || start >= end || end > length) refuse(`The range ${start} to ${end} isn't inside the text (${length})`);
    return [start, end];
  };
  const inRange = (text: FakeText, [start, end]: [number, number]) => {
    let at = 0;
    return text.paragraphs.map((p) => {
      const from = at;
      at += p.letters.length + 1;
      return { p, touched: from < Math.max(end, start + 1) && from + p.letters.length >= start, letters: p.letters.filter((_, i) => from + i >= start && from + i < end) };
    });
  };
  const masked = (from: object, fields: string): Record<string, unknown> =>
    Object.fromEntries(
      fields.split(",").map((path) => {
        const [top = ""] = path.split(".");
        return [top, path.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], from) === undefined ? refuse(`${path} is in the fields and has no value`) : (from as Record<string, unknown>)[top]];
      }),
    );
  const placed = () => {
    const p = body.elementProperties as { pageObjectId: string; size: Record<"width" | "height", { magnitude: number }>; transform: { translateX: number; translateY: number } };
    return { on: page(p.pageObjectId), box: { x: p.transform.translateX, y: p.transform.translateY, w: p.size.width.magnitude, h: p.size.height.magnitude } };
  };

  switch (name) {
    case "createSlide": {
      const layout = need((body.slideLayoutReference as { layoutId?: string } | undefined)?.layoutId, "a layout is needed");
      if (!LAYOUTS[layout]) refuse(`no layout ${layout}`);
      const mapped = (body.placeholderIdMappings as { layoutPlaceholderObjectId: string; objectId: string }[]).map((m) => [m.layoutPlaceholderObjectId, fresh(m.objectId)]);
      const at = need(body.insertionIndex as number, "a place is needed");
      if (at < 0 || at > deck.slides.length) refuse(`no place ${at}`);
      const elements = placesOf(layout, (type) => mapped.find(([from]) => from === `${layout}-${type}`)?.[1] ?? `auto_${deck.slides.length}_${type}`);
      deck.slides.splice(at, 0, { id: fresh(body.objectId), layout, elements });
      return;
    }
    case "duplicateObject": {
      const from = page(body.objectId);
      const map = body.objectIds as Record<string, string>;
      for (const [old, id] of Object.entries(map)) {
        if (old !== from.id && !from.elements.some((e) => e.id === old)) refuse(`${old} isn't on that slide`);
        fresh(id);
      }
      const copy = structuredClone(from);
      deck.slides.splice(deck.slides.indexOf(from) + 1, 0, { ...copy, id: map[from.id] ?? `auto_${ids().length}`, elements: copy.elements.map((e, i) => ({ ...e, id: map[e.id] ?? `auto_${ids().length}_${i}` })) });
      return;
    }
    case "updateSlidesPosition": {
      const [id = "", ...others] = body.slideObjectIds as string[];
      const at = body.insertionIndex as number;
      if (others.length || at < 0 || at > deck.slides.length) refuse("no such place");
      const moved = page(id);
      const before = deck.slides.slice(0, at).filter((s) => s !== moved);
      deck.slides = [...before, moved, ...deck.slides.slice(at).filter((s) => s !== moved)];
      return;
    }
    case "deleteObject": {
      const slide = deck.slides.find((s) => s.id === body.objectId);
      if (slide) deck.slides = deck.slides.filter((s) => s !== slide);
      else {
        const e = find(body.objectId);
        for (const s of deck.slides) s.elements = s.elements.filter((other) => other !== e);
      }
      return;
    }
    case "createShape": {
      const { on, box } = placed();
      on.elements.push(element(fresh(body.objectId), body.shapeType === "TEXT_BOX" ? "box" : body.shapeType === "RECTANGLE" ? "rule" : refuse("unknown shape"), box));
      return;
    }
    case "createTable": {
      const { on, box } = placed();
      const [rows, columns] = [body.rows as number, body.columns as number];
      if (!(rows > 0 && columns > 0)) refuse("a table needs rows and columns");
      on.elements.push(element(fresh(body.objectId), "table", box, { cells: Array.from({ length: rows }, () => Array.from({ length: columns }, emptyText)), widths: Array.from({ length: columns }, () => box.w / columns) }));
      return;
    }
    case "insertText": {
      const text = textOf();
      const typed = String(body.text);
      if (!typed) refuse("there is no text to insert");
      if (body.insertionIndex !== 0 || wordsOf(text)) refuse("only into an empty place, in these tests");
      const style = text.paragraphs[0]?.style ?? {};
      text.paragraphs = typed.split("\n").map((l) => ({ letters: l.split("").map((letter) => ({ letter, style: {} })), level: null, style }));
      return;
    }
    case "deleteText": {
      const text = textOf();
      if (!wordsOf(text)) refuse("The start index must be less than the end index: there is no text");
      range(text);
      text.paragraphs = [{ letters: [], level: text.paragraphs.at(-1)?.level ?? null, style: text.paragraphs.at(-1)?.style ?? {} }];
      return;
    }
    case "createParagraphBullets": {
      const text = textOf();
      range(text);
      for (const p of text.paragraphs) {
        const tabs = p.letters.findIndex((l) => l.letter !== "\t");
        p.level = Math.max(0, tabs);
        p.letters.splice(0, p.level);
      }
      return;
    }
    case "deleteParagraphBullets": {
      const text = textOf();
      range(text);
      for (const p of text.paragraphs) p.level = null;
      return;
    }
    case "updateTextStyle": {
      const text = textOf();
      if (!wordsOf(text)) refuse("there is no text to style");
      const style = masked(body.style as object, need(body.fields, "fields are needed"));
      for (const { letters } of inRange(text, range(text))) for (const l of letters) l.style = { ...l.style, ...style };
      return;
    }
    case "updateParagraphStyle": {
      const text = textOf();
      const style = masked(body.style as object, need(body.fields, "fields are needed"));
      for (const { p, touched } of inRange(text, range(text))) if (touched) p.style = { ...p.style, ...style };
      return;
    }
    case "updateShapeProperties": {
      const e = find(body.objectId);
      if (e.kind === "table") refuse("a table isn't a shape");
      e.look = { ...e.look, ...masked(body.shapeProperties as object, need(body.fields, "fields are needed")) };
      return;
    }
    case "updateTableColumnProperties":
    case "updateTableRowProperties":
    case "updateTableCellProperties":
    case "updateTableBorderProperties": {
      const e = find(body.objectId);
      if (e.kind !== "table") refuse("not a table");
      const what = Object.entries(body).find(([k]) => k.endsWith("Properties"))?.[1] as object;
      const set = masked(what, need(body.fields, "fields are needed"));
      if (name === "updateTableColumnProperties") {
        const width = (set.columnWidth as { magnitude: number }).magnitude;
        if (width < 32) refuse("a column is at least 32 points wide");
        for (const c of body.columnIndices as number[]) e.widths[need(e.widths[c] === undefined ? null : c, "no such column")] = width;
      } else if (name === "updateTableRowProperties") e.rowHeight = (set.minRowHeight as { magnitude: number }).magnitude;
      else if (name === "updateTableCellProperties") e.look = { ...e.look, ...set };
      else e.borders.push({ ...set, position: body.borderPosition, range: body.tableRange });
      return;
    }
    default: refuse(`Unknown request: ${name}`);
  }
}

/** As Google tells it: a mark for every paragraph, then its words in runs of one look, the last ending in a line break */
function told(text: FakeText) {
  return {
    textElements: text.paragraphs.flatMap((p) => {
      const runs: { content: string; style: Style }[] = [];
      for (const { letter, style } of p.letters) {
        const last = runs.at(-1);
        if (last && JSON.stringify(last.style) === JSON.stringify(style)) last.content += letter;
        else runs.push({ content: letter, style });
      }
      const last = runs.at(-1);
      if (last) last.content += "\n";
      else runs.push({ content: "\n", style: {} });
      return [{ paragraphMarker: { ...(p.level === null ? {} : { bullet: { listId: "l", ...(p.level ? { nestingLevel: p.level } : {}) } }) } }, ...runs.map((textRun) => ({ textRun }))];
    }),
  };
}
const toldElement = (e: FakeElement) => {
  if (e.kind === "table") return { objectId: e.id, table: { rows: e.cells.length, columns: e.widths.length, tableRows: e.cells.map((row) => ({ tableCells: row.map((cell) => (wordsOf(cell) ? { text: told(cell) } : {})) })) } };
  if (e.kind === "picture") return { objectId: e.id, image: {} };
  if (e.kind === "number") return { objectId: e.id, shape: { placeholder: { type: "SLIDE_NUMBER", index: 0 }, text: { textElements: [{ paragraphMarker: {} }, { autoText: { type: "SLIDE_NUMBER" } }, { textRun: { content: "\n" } }] } } };
  return { objectId: e.id, shape: { ...(e.placeholder ? { placeholder: { type: e.placeholder, index: 0 } } : {}), ...(wordsOf(e.text) ? { text: told(e.text) } : {}) } };
};

export function fakeGoogle() {
  const files = new Map<string, FakeFile>();
  const decks = new Map<string, FakeDeck>();
  /** Every change sent to Google Slides */
  const sent: SlidesRequest[][] = [];
  /** Called before a request is answered; what it gives back is answered instead */
  let instead: ((url: string, method: string) => Response | undefined) | null = null;
  let made = 0;
  const asked: string[] = [];

  const json = (data: unknown, status = 200) => Response.json(data, { status });
  const no = (status: number, message: string) => json({ error: { code: status, message } }, status);

  const answer = (url: URL, method: string, headers: Headers, body: string): Response => {
    if (url.hostname === "oauth2.googleapis.com") {
      const given = new URLSearchParams(body);
      return given.get("refresh_token") === "refresh" && given.get("client_id") === "id" && given.get("client_secret") === "secret" ? json({ access_token: "token" }) : json({ error: "invalid_grant" }, 400);
    }
    if (headers.get("authorization") !== "Bearer token") return no(401, "not signed in");

    const slides = /^\/v1\/presentations\/([^/:]+)(:batchUpdate)?$/.exec(url.pathname);
    if (url.hostname === "slides.googleapis.com" && slides) {
      const deck = decks.get(slides[1] ?? "");
      if (!deck) return no(404, "Requested entity was not found.");
      if (!slides[2]) {
        return json({
          presentationId: slides[1],
          revisionId: `r${deck.revision}`,
          slides: deck.slides.map((s) => ({ objectId: s.id, slideProperties: { layoutObjectId: s.layout }, pageElements: s.elements.map(toldElement) })),
          layouts: [{ objectId: "lay-default", pageElements: [] }, ...Object.keys(LAYOUTS).map((id) => ({ objectId: id, pageElements: [{ objectId: `${id}-logo`, image: {} }, ...placesOf(id, (type) => `${id}-${type}`).map(toldElement)] }))],
        });
      }
      const { requests, writeControl } = JSON.parse(body) as { requests: SlidesRequest[]; writeControl?: { requiredRevisionId: string } };
      if (writeControl && writeControl.requiredRevisionId !== `r${deck.revision}`) return no(400, "The required revision ID does not match the latest revision.");
      const next = structuredClone(deck);
      for (const [i, request] of requests.entries()) {
        try {
          apply(next, request);
        } catch (err) {
          if (err instanceof Refused) return no(400, `Invalid requests[${i}]: ${err.message}`);
          throw err;
        }
      }
      sent.push(requests);
      decks.set(slides[1] ?? "", { ...next, revision: deck.revision + 1 });
      return json({});
    }

    if (url.searchParams.get("supportsAllDrives") !== "true") return no(404, "File not found: it is in a shared drive");
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      const [type] = /(?<=mimeType = ')[^']+/.exec(q) ?? [];
      const tags = [...q.matchAll(/appProperties has \{ key='([^']+)' and value='([^']+)' \}/g)];
      const hits = [...files.values()].filter((f) => !f.trashed && f.mimeType === type && tags.every(([, key = "", value]) => f.appProperties[key] === value));
      return json({ files: hits.map(({ id, name, createdTime, appProperties }) => ({ id, name, createdTime, appProperties })) });
    }
    const newFile = (meta: Partial<FakeFile>) => {
      made++;
      const file: FakeFile = { id: `file${made}`, name: "", mimeType: "", createdTime: new Date(Date.UTC(2027, 0, 1, 12, made)).toISOString(), trashed: false, parents: [], appProperties: {}, ...meta };
      files.set(file.id, file);
      return file;
    };
    if (url.pathname === "/drive/v3/files" && method === "POST") return json({ id: newFile(JSON.parse(body) as Partial<FakeFile>).id });
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const edge = /boundary=(\S+)/.exec(headers.get("content-type") ?? "")?.[1] ?? "?";
      const [, meta = "", file = ""] = body.split(`--${edge}`);
      if (!file.includes("PK")) return no(400, "no file in it");
      const { id } = newFile(JSON.parse(meta.slice(meta.indexOf("{"))) as Partial<FakeFile>);
      const sample = (layout: string, i: number): FakePage => ({ id: `p${i}`, layout, elements: [...placesOf(layout, (type) => `p${i}_${type}`), element(`p${i}_number`, "number", { x: 828, y: 497, w: 72, h: 22 })] });
      decks.set(id, { slides: Object.keys(LAYOUTS).map((layout, i) => sample(layout, i + 1)), revision: 1 });
      return json({ id });
    }
    const one = files.get(/^\/drive\/v3\/files\/(\w+)$/.exec(url.pathname)?.[1] ?? "");
    if (one && method === "PATCH") {
      const { appProperties, ...rest } = JSON.parse(body) as Partial<FakeFile>;
      for (const [key, value] of Object.entries(appProperties ?? {})) if (Buffer.byteLength(key + value) > 124) return no(400, "a property is too long");
      Object.assign(one, rest, { appProperties: { ...one.appProperties, ...appProperties } });
      return json({ id: one.id });
    }
    return no(404, `nothing at ${method} ${url.pathname}`);
  };

  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : init?.body ? Buffer.from(init.body as Uint8Array).toString("latin1") : "";
    asked.push(`${method} ${url.hostname}${url.pathname}`);
    return Promise.resolve(instead?.(url.href, method) ?? answer(url, method, new Headers(init?.headers), body));
  }) as typeof fetch;

  return {
    fetcher, files, decks, sent, asked,
    answerWith: (what: typeof instead) => void (instead = what),
    /** Somebody types in Google Slides: a box, or a cell of its table */
    type(deckId: string, slide: number, role: string, words: string, cell?: [number, number]) {
      const deck = need(decks.get(deckId), "no such deck");
      const e = need(deck.slides[slide - 1]?.elements.find((x) => x.id.includes(`:${role}:`)), `no ${role} on slide ${slide}`);
      const text = { paragraphs: words.split("\n").map((l) => ({ letters: l.split("").map((letter) => ({ letter, style: { bold: true } })), level: e.text.paragraphs[0]?.level ?? null, style: {} })) };
      if (cell) need(e.cells[cell[0]], "no such row")[cell[1]] = text;
      else e.text = text;
      deck.revision++;
    },
    /** Somebody puts a box with words, or a picture, on a slide */
    put(deckId: string, slide: number, words: string | null) {
      const deck = need(decks.get(deckId), "no such deck");
      const e = element(`hand_${Math.random().toString(36).slice(2, 10)}`, words === null ? "picture" : "box", { x: 600, y: 480, w: 200, h: 40 });
      if (words) e.text = { paragraphs: [{ letters: words.split("").map((letter) => ({ letter, style: {} })), level: null, style: {} }] };
      need(deck.slides[slide - 1], "no such slide").elements.push(e);
      deck.revision++;
    },
  };
}
export type FakeGoogle = ReturnType<typeof fakeGoogle>;
