/** Tests for saving a note about a lead (no network, no database, nobody real). Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeadNotes } from "./lead-note";
import { GONE } from "../../lead-record/facts";
import { isNote, markOf } from "../../lead-record/notes";
import { lead } from "../../sales-process/test-leads";
import { leadNoteTools } from "./lead-note";
import { FOUNDERS, testDoor } from "./test-door";

process.env.KILO_API_TOKEN = "made-up";
process.env.KILO_LOCATION_ID = "gym";

const LEADS = [
  lead("12-01 08:00", { name: "Robin Vale", kiloId: "kiloRobin", card: "Booked Trial" }),
  lead("12-10 08:00", { name: "Alex Moss", kiloId: "kiloAlex1", source: "Google" }),
  lead("12-12 08:00", { name: "Alex Moss", kiloId: "kiloAlex2", card: null }),
  lead("12-12 08:00", { name: "Jamie Gone", kiloId: "kiloGone", leftOut: GONE }),
  ...Array.from({ length: 7 }, (_, i) => lead("12-12 08:00", { name: `Casey ${i}` })),
];

function setup(there: { body: string; dateAdded: string }[] = [], over: Partial<Record<keyof LeadNotes, unknown>> = {}) {
  const added: unknown[][] = [];
  const recorded: Record<string, unknown>[] = [];
  const gym = {
    founders: () => Promise.resolve(FOUNDERS),
    savedLeads: () => Promise.resolve(LEADS),
    staff: () => Promise.resolve({ persons: [{ key: "dana sample", name: "Dana", userIds: ["kilo-dana"] }, { key: "tony example", name: "Tony E.", userIds: ["kilo-tony", "kilo-tony-2"] }], byUserId: new Map() }),
    noteOn: (id: string, body: string, userId: string | undefined, isSame: (t: { body: string; dateAdded: string }) => boolean) => {
      if (there.some(isSame)) return Promise.resolve({ added: false });
      added.push([id, body, userId]);
      there.push({ body: `<p>${body.replace(/'/g, "&#39;")}</p>`, dateAdded: new Date().toISOString() });
      return Promise.resolve({ added: true });
    },
    recordActivity: (a: Record<string, unknown>) => (recorded.push(a), Promise.resolve()),
    ...over,
  } as unknown as LeadNotes;
  return { ...testDoor(leadNoteTools(gym)), added, recorded };
}
const codeIn = (text: string) => /code = (\w+)/.exec(text)?.[1] ?? "";
const NOTE = { lead: "robin vale", said_by: "dana", note: "She liked the class\nand wants to start in January.  Price is fine." };

test("first it only shows the lead and the exact words; with the code it saves them, once", async () => {
  const { ask, added, recorded } = setup();
  const shown = await ask("lead_note", NOTE);
  assert.match(shown.text, /^NOT SAVED YET\. This is what would be saved:\nLead: Robin Vale \(came in Tue, Dec 1, Website, card Booked Trial \(open\)\)\nNote: "Dana: She liked the class and wants to start in January\. Price is fine\. \(saved through Grok\)"\n/);
  assert.deepEqual([added, recorded], [[], []]);
  const code = codeIn(shown.text);
  const saved = await ask("lead_note", { ...NOTE, code });
  const body = "Dana: She liked the class and wants to start in January. Price is fine. (saved through Grok)";
  assert.equal(saved.text, `Saved in Kilo on Robin Vale: "${body}"\nhttps://kilo.gymleadmachine.com/v2/location/gym/contacts/detail/kiloRobin\nIt can only be changed or taken out in Kilo itself.`);
  assert.deepEqual(added, [["kiloRobin", body, "kilo-tony"]], "with the login of the founder the assistant works for");
  assert.deepEqual([recorded[0]!.kind, recorded[0]!.subjectType, recorded[0]!.subjectId, recorded[0]!.userId], ["lead_note_added", "lead", "kiloRobin", "u-tony"]);
  assert.match(String(recorded[0]!.summary), /^Added a note from Dana to the lead Robin Vale in Kilo/);
  assert.doesNotMatch(String(recorded[0]!.summary), /January/, "its words stay in Kilo");
  assert.equal(markOf({ body, userId: "kilo-tony", dateAdded: "2026-12-28T18:00:00Z" }, () => "Tony")?.by, "Dana", "and the gym app reads it as Dana's");
  assert.match((await ask("lead_note", { ...NOTE, code })).text, /^Already in Kilo, so it wasn't added again\./);
  assert.deepEqual([added.length, recorded.length], [1, 1]);
});

test("only the very same note of a moment ago counts as there already", async () => {
  const saved = async (there: { body: string; dateAdded: string }[], note: string) => { const { ask } = setup(there); const code = codeIn((await ask("lead_note", { ...NOTE, note })).text); return (await ask("lead_note", { ...NOTE, note, code })).text.startsWith("Saved"); };
  const ago = (minutes: number, note: string) => [{ body: `Dana: ${note} (saved through Grok)`, dateAdded: new Date(Date.now() - minutes * 60_000).toISOString() }];
  assert.equal(await saved(ago(5, "Her new number is 714-555-0101"), "Her new number is 714-555-0101"), false);
  assert.equal(await saved(ago(5, "Her new number is 714-555-0101"), "Her new number is 714-555-0202"), true, "another number is another note");
  assert.equal(await saved(ago(3 * 24 * 60, "No answer again, texted her"), "No answer again, texted her"), true, "and so are the same words days later");
});

test("a code is for one lead and one text: anything else is shown again", async () => {
  const { ask, added } = setup();
  const code = codeIn((await ask("lead_note", NOTE)).text);
  for (const other of [{ note: "She hated the class." }, { said_by: "Sam" }, { lead: "kiloAlex1" }, { code: "00000000" }]) {
    const { text, isError } = await ask("lead_note", { ...NOTE, code, ...other });
    assert.equal(isError, false);
    assert.match(text, /^NOT SAVED: that code was for another lead or other words\./, JSON.stringify(other));
  }
  assert.deepEqual(added, []);
});

test("who said it: 'me' is the founder it works for, a trainer will do, and a name typed in front isn't doubled", async () => {
  const { ask } = setup();
  const shown = async (said_by: string, note: string) => /Note: "(.*)"/.exec((await ask("lead_note", { ...NOTE, said_by, note })).text)?.[1];
  assert.equal(await shown("me", "Price. Too much."), "Tony: Price. Too much. (saved through Grok)");
  assert.equal(await shown("kyle", "Kyle: great form"), "Kyle: great form (saved through Grok)");
  assert.equal(isNote({ body: (await shown("kyle", "great form"))!, userId: null, dateAdded: "2026-12-28T18:00:00Z" }), true);
});

test("a lead it can't be sure of is asked about, and nothing is saved", async () => {
  const { ask, added } = setup();
  const refused = async (over: Record<string, unknown>) => { const { text, isError } = await ask("lead_note", { ...NOTE, ...over }); assert.equal(isError, true, JSON.stringify(over)); assert.match(text, /^Nothing was changed: /); return text; };
  const two = await refused({ lead: "Alex Moss" });
  assert.match(two, /2 leads fit "Alex Moss"\. Ask which one, then use their Kilo id:\n- Alex Moss: came in Thu, Dec 10, Google, card New Lead \(open\)\. Kilo id kiloAlex1\n- Alex Moss: came in Sat, Dec 12, Website, no card\. Kilo id kiloAlex2$/);
  assert.match((await ask("lead_note", { ...NOTE, lead: "kiloAlex2" })).text, /^NOT SAVED YET\./);
  assert.match(await refused({ lead: "Casey" }), /7 leads fit "Casey"\. Ask for the full name\./);
  assert.match(await refused({ lead: "Nobody Here" }), /no lead called "Nobody Here"/);
  await refused({ lead: "Jamie Gone" });
  await refused({ said_by: "555-0101" });
  await refused({ note: "....." });
  await refused({ note: "x".repeat(700) });
  await refused({ said_by: undefined });
  await refused({ delete: true });
  assert.deepEqual(added, []);
});

test("without Kilo's list of logins it is saved all the same; when Kilo fails nobody hears that it is done", async () => {
  const noStaff = setup([], { staff: () => Promise.reject(new Error("down")) });
  const code = codeIn((await noStaff.ask("lead_note", NOTE)).text);
  assert.match((await noStaff.ask("lead_note", { ...NOTE, code })).text, /^Saved in Kilo/);
  assert.equal(noStaff.added[0]![2], undefined);
  const down = setup([], { noteOn: () => Promise.reject(new Error("502")) });
  const { text, isError } = await down.ask("lead_note", { ...NOTE, code });
  assert.equal(isError, true);
  assert.match(text, /It may or may not have gone through/);
  assert.deepEqual(down.recorded, []);
});

test("it is listed as a tool that adds, and names no founder", async () => {
  const [tool] = await setup().list();
  assert.deepEqual([tool!.name, tool!.annotations.readOnlyHint, tool!.annotations.destructiveHint], ["lead_note", false, false]);
  assert.doesNotMatch(JSON.stringify(tool), /David|Richie|Tony/);
});
