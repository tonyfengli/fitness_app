/**
 * Google Drive and Google Slides, for the Monday decks only. Works as Tony, through an approval
 * he gave for this alone (three values, GOOGLE_DECKS_..., from scripts/google-decks-approval.mjs). It changes only files this app made, and
 * takes nothing away for good: a deck that came out half built goes to Google's trash.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { SlidesRequest } from "./draw";
import type { GoogleDeck } from "./read";

export interface Settings {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/** The three values, or null: then there are no deck tools at all */
export function deckSettings(env: Record<string, string | undefined> = process.env): Settings | null {
  const [clientId, clientSecret, refreshToken] = ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"].map((name) => env[`GOOGLE_DECKS_${name}`]?.trim());
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

/** Google said no, in words a person can use. Nothing was changed. */
export class GoogleError extends Error {}
/** Somebody changed the deck between reading it and changing it. Nothing was changed. */
export class MovedOnError extends Error {}

const DECK = "application/vnd.google-apps.presentation";
const FOLDER = "application/vnd.google-apps.folder";
const POWERPOINT = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** The decks' folder, found by its tag wherever it was moved and whatever it is called now. Made with the first deck. */
const TOPIC = "monday meeting";
const FOLDER_NAME = "Elev8 Monday Meeting Decks";
/** What marks a deck as this app's. The ones from the Mini don't have it, and can't be changed here. */
const MAKER = "gym-app";
const WAIT_MS = 20_000;
/** A sign-in is good for an hour */
const KEEP_MS = 45 * 60_000;

export interface DeckFile {
  id: string;
  name: string;
  /** The meeting's day, YYYY-MM-DD */
  meeting: string;
  createdAt: string;
  /** The ids of the template's three layouts in this deck, in order */
  layouts: string[];
}
interface DriveFile {
  id: string;
  name?: string;
  createdTime?: string;
  appProperties?: Record<string, string>;
}
interface Failure {
  error?: { message?: string; status?: string } | string;
}

export const linkTo = (id: string) => `https://docs.google.com/presentation/d/${id}/edit`;
const LAYOUT_TAGS = ["deckLayoutText", "deckLayoutBig", "deckLayoutPlain"];

export function googleDecks(settings: Settings, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  let signedIn: { token: string; until: number } | null = null;

  async function token(): Promise<string> {
    if (signedIn && signedIn.until > now()) return signedIn.token;
    const res = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, refresh_token: settings.refreshToken, grant_type: "refresh_token" }).toString(),
      signal: AbortSignal.timeout(WAIT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!res.ok || !data.access_token) {
      throw new GoogleError(data.error === "invalid_grant" ? "Google no longer takes the approval for the decks. Tony has to give it again." : `Google's sign-in for the decks didn't work (${data.error ?? res.status}).`);
    }
    signedIn = { token: data.access_token, until: now() + KEEP_MS };
    return signedIn.token;
  }

  async function ask<T>(url: string, init: { method?: string; body?: string | Uint8Array<ArrayBuffer>; type?: string } = {}): Promise<T> {
    const res = await fetcher(url, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${await token()}`, ...(init.body ? { "Content-Type": init.type ?? "application/json" } : {}) },
      body: init.body,
      signal: AbortSignal.timeout(WAIT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as T & Failure;
    if (res.ok) return data;
    const said = typeof data.error === "object" ? (data.error.message ?? "") : (data.error ?? "");
    if (res.status === 401) signedIn = null;
    if (res.status === 403 && /has not been used in project|is disabled/i.test(said)) throw new GoogleError("Google Slides is switched off in the Google project the decks use. Tony has to switch it on there.");
    if (res.status === 400 && /revision/i.test(said)) throw new MovedOnError(said);
    if (res.status === 429) throw new GoogleError("Google is getting too many requests just now. Try again in a minute.");
    // A "no" is a "no". Anything else may have gone through all the same, so it isn't called one.
    if (res.status < 500) throw new GoogleError(`Google answered ${res.status}: ${said || "no reason given"}`);
    throw new Error(`Google answered ${res.status}: ${said}`);
  }

  const drive = (path: string, query: Record<string, string> = {}) => `https://www.googleapis.com/${path}?${new URLSearchParams({ supportsAllDrives: "true", ...query }).toString()}`;

  async function files(q: string): Promise<DriveFile[]> {
    const found: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const page = await ask<{ files?: DriveFile[]; nextPageToken?: string }>(
        drive("drive/v3/files", { q: `${q} and trashed = false`, fields: "nextPageToken,files(id,name,createdTime,appProperties)", pageSize: "100", includeItemsFromAllDrives: "true", corpora: "allDrives", ...(pageToken && { pageToken }) }),
      );
      found.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return found;
  }
  const tagged = (key: string, value: string) => `appProperties has { key='${key}' and value='${value}' }`;

  async function folder(): Promise<string> {
    const [there] = await files(`mimeType = '${FOLDER}' and ${tagged("deckTopic", TOPIC)}`);
    if (there) return there.id;
    const made = await ask<DriveFile>(drive("drive/v3/files", { fields: "id" }), { method: "POST", body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER, appProperties: { deckTopic: TOPIC, deckKind: "topic" } }) });
    return made.id;
  }

  const set = (id: string, what: object) => ask<DriveFile>(drive(`drive/v3/files/${id}`, { fields: "id" }), { method: "PATCH", body: JSON.stringify(what) });

  return {
    /** Every deck this app made, the latest meeting first, and of one meeting the newest first */
    async list(): Promise<DeckFile[]> {
      const found = await files(`mimeType = '${DECK}' and ${tagged("deckMaker", MAKER)}`);
      return found
        .map((f) => ({ id: f.id, name: f.name ?? "", meeting: f.appProperties?.deckMeeting ?? "", createdAt: f.createdTime ?? "", layouts: LAYOUT_TAGS.map((tag) => f.appProperties?.[tag] ?? "") }))
        .filter((f) => f.meeting)
        .sort((a, b) => b.meeting.localeCompare(a.meeting) || b.createdAt.localeCompare(a.createdAt));
    },
    /** A new file from the template, in the decks' folder. It isn't one of the decks until it is `finished`. */
    async start(name: string): Promise<string> {
      const parent = await folder();
      const edge = `deck-${now()}`;
      const text = (part: string) => new TextEncoder().encode(part);
      const body = Buffer.concat([
        text(`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: DECK, parents: [parent] })}\r\n--${edge}\r\nContent-Type: ${POWERPOINT}\r\n\r\n`),
        readFileSync(join(process.cwd(), "src/lib/deck/template.pptx")),
        text(`\r\n--${edge}--`),
      ]);
      const made = await ask<DriveFile>(drive("upload/drive/v3/files", { uploadType: "multipart", fields: "id" }), { method: "POST", type: `multipart/related; boundary=${edge}`, body: new Uint8Array(body) });
      return made.id;
    },
    finished: (id: string, meeting: string, layouts: string[]) =>
      set(id, { appProperties: { deckMaker: MAKER, deckMeeting: meeting, ...Object.fromEntries(LAYOUT_TAGS.map((tag, i) => [tag, layouts[i] ?? ""])) } }),
    trash: (id: string) => set(id, { trashed: true }),
    open: (id: string) => ask<GoogleDeck>(`https://slides.googleapis.com/v1/presentations/${id}`),
    /** All of the requests or none of them, and only if the deck is still as it was read */
    change: (id: string, requests: SlidesRequest[], revision?: string) =>
      ask<object>(`https://slides.googleapis.com/v1/presentations/${id}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests, ...(revision && { writeControl: { requiredRevisionId: revision } }) }) }),
  };
}
export type GoogleDecks = ReturnType<typeof googleDecks>;
