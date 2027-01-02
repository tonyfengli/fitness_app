/**
 * Current members into Kilo (Gym Lead Machine), so founders text and call them from the
 * gym's number and the retention board can attach cards to them.
 *
 * Who counts as a current member is fitness_app's call, not GymMaster's: the live member list
 * (finalized months + the founders' overrides and billing links, plus anyone new who has
 * signed up or paid since the last finalized month).
 * Each run: a Kilo contact for every current member, tagged "current members" and carrying
 * their GymMaster number; the tag comes off anyone who dropped off that list. Nothing else
 * on a contact is touched, and contacts are never deleted. Members with no phone in either
 * GymMaster account are listed, not created.
 *
 * Creating a contact fires Kilo's "contact created" lead workflows unless they filter out
 * the "current members" tag, so the nightly run stays off (KILO_MEMBER_SYNC_ENABLED) until
 * those filters exist. Design and history: ai-crew/docs/KILO-INTEGRATION.md.
 */

import { getMemberName, getMemberPhone } from "./gymmaster-member";
import { firstLast, splitName } from "./gymmaster-standard";
import { kiloConfig, kiloRequest, listKiloContacts, listKiloCustomFields, phoneKey, type KiloContact } from "./kilo";
import { testMembersFromEnv } from "./kilo-retention";
import { getWholeRoster } from "./live-roster";

export const MEMBER_TAG = "current members"; // existing Kilo tag, reused
export const ID_FIELD = "GymMaster Member ID";

export interface CurrentMember {
  memberId: string;
  name: string; // "First Last"
  source: "roster" | "new" | "test"; // test: a founder's own record (KILO_RETENTION_TEST_MEMBERS), treated as current
}

export interface MemberSyncAction {
  memberId: string;
  name: string;
  kind: "create" | "tag" | "setId" | "untag";
  run: () => Promise<void>;
}

export interface MemberSyncResult {
  members: CurrentMember[];
  actions: MemberSyncAction[];
  inSync: number;
  noPhone: string[]; // current members with no phone anywhere: not created
  taggedByHand: string[]; // tagged in Kilo without a member number, not on the list: left alone
}

/** fitness_app's current members: the live member list (~/lib/live-roster), with anyone new who has signed up or paid */
export async function getCurrentMembers(now = new Date()): Promise<CurrentMember[]> {
  const roster = await getWholeRoster(now);
  if (!roster) throw new Error("No finalized KPI month: no roster");
  const joined = new Set(roster.joined.map((m) => m.memberId));
  const members = new Map(roster.members.map((m): [string, CurrentMember] => [m.memberId, { memberId: m.memberId, name: firstLast(m.name), source: joined.has(m.memberId) ? "new" : "roster" }]));
  for (const memberId of testMembersFromEnv() ?? []) {
    if (!members.has(memberId)) members.set(memberId, { memberId, name: (await getMemberName(memberId)) ?? `Member ${memberId}`, source: "test" });
  }
  return [...members.values()];
}

export async function syncKiloMembers(opts: { apply: boolean; now?: Date }): Promise<MemberSyncResult> {
  const { locationId } = kiloConfig();
  const [members, contacts, fields] = await Promise.all([getCurrentMembers(opts.now), listKiloContacts(), listKiloCustomFields()]);
  let idField = fields.find((f) => f.name === ID_FIELD);
  const idOf = (c: KiloContact) => (idField ? c.customFields?.find((f) => f.id === idField!.id)?.value : undefined);
  const byId = new Map(contacts.filter((c) => idOf(c)).map((c) => [String(idOf(c)), c]));
  const byPhone = new Map(contacts.filter((c) => phoneKey(c.phone)).map((c) => [phoneKey(c.phone)!, c]));
  const phones = new Map(await Promise.all(members.map(async (m) => [m.memberId, await getMemberPhone(m.memberId).catch(() => null)] as const)));

  const result: MemberSyncResult = { members, actions: [], inSync: 0, noPhone: [], taggedByHand: [] };
  const actions = result.actions;
  if (!idField) {
    actions.push({
      memberId: "", name: `custom field "${ID_FIELD}"`, kind: "setId",
      run: async () => {
        const r = await kiloRequest<{ customField: { id: string; name: string } }>("POST", `locations/${locationId}/customFields`, { body: { name: ID_FIELD, dataType: "TEXT", model: "contact" } });
        idField = r.customField;
      },
    });
  }

  for (const m of members) {
    const phone = phoneKey(phones.get(m.memberId));
    const contact = byId.get(m.memberId) ?? (phone ? byPhone.get(phone) : undefined);
    if (contact) {
      const needsTag = !(contact.tags ?? []).includes(MEMBER_TAG);
      const needsId = String(idOf(contact) ?? "") !== m.memberId;
      if (!needsTag && !needsId) result.inSync++;
      if (needsTag) actions.push({ memberId: m.memberId, name: m.name, kind: "tag", run: async () => void (await kiloRequest("POST", `contacts/${contact.id}/tags`, { body: { tags: [MEMBER_TAG] } })) });
      if (needsId)
        actions.push({ memberId: m.memberId, name: m.name, kind: "setId", run: async () => void (await kiloRequest("PUT", `contacts/${contact.id}`, { body: { customFields: [{ id: idField!.id, field_value: m.memberId }] } })) });
    } else if (phone) {
      actions.push({
        memberId: m.memberId, name: m.name, kind: "create",
        run: async () =>
          void (await kiloRequest("POST", "contacts/upsert", {
            body: { locationId, firstName: splitName(m.name).first, lastName: splitName(m.name).last, phone: `+1${phone}`, tags: [MEMBER_TAG], source: "Elev8 dashboard sync", customFields: [{ id: idField!.id, field_value: m.memberId }] },
          })),
      });
    } else {
      result.noPhone.push(`${m.name} (#${m.memberId})`);
    }
  }

  // Tagged in Kilo but no longer a current member: the tag comes off contacts the sync manages
  // (they carry a member number); anyone tagged by hand is reported and left alone
  const current = new Set(members.map((m) => m.memberId));
  for (const c of contacts) {
    if (!(c.tags ?? []).includes(MEMBER_TAG)) continue;
    const memberId = String(idOf(c) ?? "");
    if (!memberId) {
      result.taggedByHand.push([c.firstName, c.lastName].filter(Boolean).join(" ") || c.id);
      continue;
    }
    if (!current.has(memberId))
      actions.push({ memberId, name: [c.firstName, c.lastName].filter(Boolean).join(" "), kind: "untag", run: async () => void (await kiloRequest("DELETE", `contacts/${c.id}/tags`, { body: { tags: [MEMBER_TAG] } })) });
  }

  if (opts.apply) {
    for (const a of actions) {
      await a.run();
      await new Promise((r) => setTimeout(r, 150)); // gentle on the API
    }
  }
  return result;
}
