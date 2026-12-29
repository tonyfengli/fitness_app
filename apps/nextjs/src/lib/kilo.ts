/**
 * Kilo (Gym Lead Machine, built on HighLevel) API v2 client, server-side.
 * Private Integration token with contacts r/w, conversations + messages read, users read,
 * locations / custom fields / tags read (custom fields write). Sending texts is a permission of its own
 * (conversations/message.write), off until Tony turns it on in Kilo: only ~/lib/texts sends.
 * Docs: ai-crew/docs/KILO-INTEGRATION.md.
 */

const BASE = "https://services.leadconnectorhq.com/";

export interface KiloContact {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  firstNameRaw?: string | null; // as it was typed: Kilo's own first and last name are all lower case
  lastNameRaw?: string | null;
  phone?: string | null;
  email?: string | null;
  tags?: string[];
  customFields?: { id: string; value?: unknown }[];
  dateAdded?: string;
  source?: string | null;
  assignedTo?: string | null; // a Kilo login's id
  attributions?: { medium?: string | null }[]; // how Kilo got them: "instagram", "manual" (typed in), "other" (a call or text)
  dnd?: boolean;
  dndSettings?: Record<string, { status?: string; message?: string } | null> | null; // per channel: "active" or "permanent" = off, and what turned it off
}

/** Where a contact is in Kilo, for people */
export const contactUrl = (contactId: string) => `https://kilo.gymleadmachine.com/v2/location/${kiloConfig().locationId}/contacts/detail/${contactId}`;

export function kiloConfig() {
  const token = process.env.KILO_API_TOKEN;
  const locationId = process.env.KILO_LOCATION_ID;
  if (!token || !locationId) throw new Error("Missing KILO_API_TOKEN or KILO_LOCATION_ID");
  return { token, locationId };
}

// Kilo takes 100 requests per 10 seconds. A read over that is asked again a little later; a write never is.
const TOO_FAST = 429;
const READ_TRIES = 4;

/** Kilo answered, and it was a no. Any other error means there was no answer: a write may have gone through. */
export class KiloError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function kiloRequest<T>(method: string, path: string, opts: { query?: Record<string, string | number>; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const { token } = kiloConfig();
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, String(v));
  const send = () =>
    fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Version: "2021-07-28",
        Accept: "application/json",
        // Cloudflare in front of the API rejects requests without a normal user agent (error 1010)
        "User-Agent": "elev8-dashboard-sync/1.0",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
    });
  let res = await send();
  for (let tried = 1; method === "GET" && res.status === TOO_FAST && tried < READ_TRIES; tried++) {
    await new Promise((resolve) => setTimeout(resolve, 1500 * tried));
    res = await send();
  }
  const text = await res.text();
  if (!res.ok) throw new KiloError(`Kilo ${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`, res.status);
  return (text ? JSON.parse(text) : {}) as T;
}

/** Every contact in the location (paged 100 at a time) */
export async function listKiloContacts(): Promise<KiloContact[]> {
  const { locationId } = kiloConfig();
  const all: KiloContact[] = [];
  let startAfter: number | undefined;
  let startAfterId: string | undefined;
  for (;;) {
    const page = await kiloRequest<{ contacts: (KiloContact & { startAfter?: [number, string] })[] }>("GET", "contacts/", {
      query: { locationId, limit: 100, ...(startAfterId ? { startAfter: startAfter ?? 0, startAfterId } : {}) },
    });
    all.push(...page.contacts);
    const last = page.contacts[page.contacts.length - 1];
    if (page.contacts.length < 100 || !last) break;
    [startAfter, startAfterId] = last.startAfter ?? [0, last.id];
  }
  return all;
}

export async function listKiloCustomFields(): Promise<{ id: string; name: string }[]> {
  const { locationId } = kiloConfig();
  const r = await kiloRequest<{ customFields: { id: string; name: string }[] }>("GET", `locations/${locationId}/customFields`);
  return r.customFields;
}

/** Last 10 digits, for matching phone numbers written in different formats */
export const phoneKey = (phone: unknown) => {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
};
