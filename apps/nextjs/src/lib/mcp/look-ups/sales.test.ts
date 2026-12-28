/**
 * What the scorecard and the insights say (no network, no database); the list is in sales-process/board.test.ts. Everyone here is invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/look-ups/sales.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Json, Read } from "./read";
import { classTimes, whatCallingBrings, whereTheyStopped } from "../../sales-process/insights";
import { scorecard } from "../../sales-process/scorecard";
import { at, call, lead, them, us, visit } from "../../sales-process/test-leads";
import { missing } from "./read";
import { salesLookUps } from "./sales";

const NOW = new Date(); // an answer older than two hours says so
const asOf = NOW.toISOString();
const link = (id: string) => `https://kilo.example/${id}`;

function setup(page: Json) {
  const asked: unknown[] = [];
  const read: Read = (name, query = {}) => {
    asked.push([name, Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined))]);
    assert.deepEqual(missing(name, page), [], "the page has every field the answer needs");
    return Promise.resolve(page as unknown);
  };
  const tools = new Map(salesLookUps(read).map((t) => [t.name, t]));
  const ask = async (name: string, args: Record<string, unknown> = {}) => {
    const answer = await tools.get(name)!.run(args, { id: "grok", owner: "Tony", traceId: "ab".repeat(16) });
    return typeof answer === "string" ? answer : answer.text;
  };
  return { asked, ask };
}

const quiet = them("12-01 08:01", "text", { asks: "no" });

test("no founder is named by the sales tools", () => {
  const read: Read = () => Promise.reject(new Error("not asked"));
  assert.doesNotMatch(JSON.stringify(salesLookUps(read)), /David|Richie|Tony/);
});

test("an empty record says when it fills", async () => {
  const empty = setup({ view: "scorecard", status: "no_data", message: "The lead record isn't filled in yet." });
  for (const [tool, args] of [["sales_scorecard", {}], ["lead_insights", { view: "calling" }]] as const) assert.match(await empty.ask(tool, args), /^The lead record isn't filled in yet\./, tool);
});

const LEADS = [
  lead("12-14 08:00", { name: "Ada New", kiloId: "ada", wants: "open_gym", touches: [call("12-14 09:00"), us("12-14 13:00")] }),
  lead("12-01 08:00", { name: "Ben Wrote", kiloId: "ben", touches: [them("12-14 09:00"), us("12-14 15:00"), them("12-15 13:00")], log: { broughtUp: { hours: at("12-14 09:00") } } }),
  lead("12-01 08:00", { name: "Flo Came", kiloId: "flo", wants: "classes", joinedOn: "2026-12-20", touches: [quiet, call("12-15 09:00", true)], visits: [visit("12-14 18:00", "came")] }),
];
test("the scorecard in words: morning and afternoon apart, never a person's score", async () => {
  const { slips, ...card } = scorecard(LEADS, { from: "2026-12-14", to: "2026-12-15", by: "day" }, new Date(at("12-20 12:00")));
  const page = { view: "scorecard", asOf, by: "day", agreed: "2026-12-28", ...card, slips: slips.map((s) => ({ ...s, url: link(s.kiloId) })) };
  const { ask, asked } = setup(page);
  const text = await ask("sales_scorecard", { by: "day", from: "2026-12-14", to: "2026-12-15", names: true });
  assert.deepEqual(asked, [["sales-process", { view: "scorecard", by: "day", from: "2026-12-14", to: "2026-12-15", names: "1" }]]);
  for (const line of [
    "FOLLOW-UP WITH LEADS, DAY BY DAY: Mon, Dec 14 to Tue, Dec 15",
    "  Calls due to new leads (1 lead, two calls a day each): morning 1 of 1 in time | afternoon 0 of 1 in time; 1 only written to",
    "  Answers due to people who wrote or rang: morning 0 of 1 in time; 1 later the same day | afternoon none due",
    "  Answers due to people who wrote or rang: morning none due | afternoon 0 of 1 in time; 1 never answered",
    "  Calls due after a visit: morning 1 of 1 in time | afternoon none due",
    "  Calls made: morning 1 (1 picked up) | afternoon 0",
    "ALL TOGETHER",
    "NOT DONE, BY LEAD (2)",
    "- Ben Wrote: an answer Dec 15 PM | https://kilo.example/ben",
    "- Ada New: calls as a new lead Dec 14 PM (only written to), Dec 15 AM, Dec 15 PM | https://kilo.example/ada",
  ]) assert.ok(text.split("\n").includes(line), `${line}\n\nnot in:\n${text}`);
  assert.match(text, /This starts Mon, Dec 28: the days before show how things stood before anyone worked to it, and notes are only counted from then\./);
  assert.doesNotMatch(text.split("---")[0]!, /Days off in it/);
  assert.doesNotMatch(await setup({ ...page, slips: null }).ask("sales_scorecard"), /NOT DONE, BY LEAD/);
  const later = { ...page.total, from: "2027-01-04", to: "2027-01-05" };
  assert.doesNotMatch(await setup({ ...page, total: later, slips: null }).ask("sales_scorecard"), /This starts/, "nothing to say about a start that is behind us");
  const off = scorecard(LEADS, { from: "2026-12-24", to: "2026-12-24", by: "day" }, new Date(at("12-25 12:00")));
  assert.match(await setup({ ...page, ...off, slips: null }).ask("sales_scorecard"), /^Nothing was due on Thu, Dec 24: weekends and holidays don't count, and calls made then aren't in here\. The last working day before was Wed, Dec 23\.\n/);
  const week = scorecard(LEADS, { from: "2026-12-14", to: "2026-12-25", by: "month" }, new Date(at("12-28 12:00")));
  assert.match(await setup({ ...page, ...week, by: "month", slips: null }).ask("sales_scorecard"), /^FOLLOW-UP WITH LEADS, MONTH BY MONTH: Mon, Dec 14 to Fri, Dec 25\nDays off in it: Thu, Dec 24; Fri, Dec 25\.\n/);
  const none = scorecard([], { from: "2026-12-14", to: "2026-12-15", by: "day" }, NOW);
  assert.match(await setup({ ...page, ...none, slips: null }).ask("sales_scorecard"), /^Nobody has called a lead through Kilo yet/);
});

test("the scorecard counts notes from the day the process starts", async () => {
  const noted = { at: at("12-28 09:20"), by: "Sam" };
  const leads = [
    lead("12-01 08:00", { name: "Ada Spoke", kiloId: "ada", touches: [quiet, call("12-28 09:00", true), call("12-28 14:00", true)], log: { tab: { readAt: at("12-30 08:15"), notes: [noted] } } }),
    lead("12-01 08:00", { name: "Flo Came", kiloId: "flo", touches: [quiet, call("12-22 14:00", true)], visits: [visit("12-28 18:00", "came")], log: { tab: { readAt: at("12-30 08:15"), notes: [] } } }),
  ];
  const { slips, ...card } = scorecard(leads, { from: "2026-12-21", to: "2026-12-29", by: "week" }, new Date(at("12-30 09:00")));
  const text = await setup({ view: "scorecard", asOf, by: "week", agreed: "2026-12-28", ...card, slips: slips.map((s) => ({ ...s, url: link(s.kiloId) })) }).ask("sales_scorecard", { names: true });
  for (const line of ["  Phone talks with a note that same day: morning 1 of 1 in time | afternoon 0 of 1 in time; 1 without one", "  Visits with a note by the next working noon: morning 0 of 1 in time; 1 without one | afternoon none", "- Ada Spoke: a note on the talk Dec 28 PM | https://kilo.example/ada"]) assert.ok(text.split("\n").includes(line), `${line}\n\nnot in:\n${text}`);
  assert.match(text, /\n- Flo Came: .*a note on the visit Dec 29 AM \| /);
  assert.equal(text.split("Phone talks with a note").length, 3, "in the week of the start and in the total, not in the week before");
});

test("why leads join or don't: the counts, a group with its people, class times and calling", async () => {
  const now = new Date(at("12-24 12:00"));
  const oldList = { count: 0, endings: {} };
  const stopped = { view: "stopped", asOf, ...whereTheyStopped(LEADS, now), oldList, group: null };
  const text = await setup(stopped).ask("lead_insights", { view: "stopped" });
  assert.match(text, /^HOW IT STANDS WITH THE LEADS: Joined 1; Waiting on an answer from us 1; We reached out, they never answered 1 \(went quiet = 7 days or more without a word\)\nNobody has tried again by hand with 0 of those who went quiet and 1 of those who never answered \(tried_again = no names them\)\.\n\nWHERE THEY STOPPED/);
  const more = await setup({ ...stopped, byWants: stopped.byWants.map((w) => ({ ...w, endings: { ...w.endings, quiet: 3 }, notTriedAgain: w.wants === "open_gym" ? 2 : 0 })), oldList: { count: 5, endings: { joined: 1, untouched: 4 } } }).ask("lead_insights", { view: "stopped" });
  assert.match(more, /\nApart from these, the old list put into Kilo all at once, 5 people: Joined 1; Nobody has reached out by hand 4 \(old_list = true names them\)\.\n/);
  assert.match(more, /\n- open gym: .* \| went quiet 3, 2 of them not tried again\n/);
  assert.match(more, /\n- classes: .* \| went quiet 3\n/);
  assert.match(text, /\n- everyone who wrote to us: 2 \| 1 \| 1 \| 1 \| went quiet 0\n- Hours and days: 1 \| 0 \| 0 \| 0 \| went quiet 0\n/);
  assert.match(text, /someone who brought a thing up didn't necessarily leave over it/i);

  const person = { name: "Ben Wrote", cameIn: "2026-12-01", wants: null, stop: "talked", ending: "waiting", lastWord: { by: "them", at: at("12-15 13:00") }, broughtUp: ["hours", "price"], lastThing: ["hours"], read: { summary: "Works nights." }, triesSince: 0, canCall: true, undelivered: false, optedOut: false, url: link("ben") };
  const { ask, asked } = setup({ ...stopped, group: { about: "hours", ending: "waiting", count: 1, endings: { waiting: 1, quiet: 0 }, lastThing: 0, unread: 1, people: [person] } });
  const group = await ask("lead_insights", { view: "stopped", about: "hours", ending: "waiting" });
  assert.deepEqual(asked, [["sales-process", { view: "stopped", about: "hours", ending: "waiting" }]]);
  assert.match(group, /^1 LEAD: brought up hours; waiting on an answer from us\n\n- Ben Wrote \| lead since Tue, Dec 1 \| wants never said \| talked to us, never booked \| last word theirs, Tue, Dec 15 \| brought up hours \(last\), price \| read: "Works nights\." \| https:\/\/kilo\.example\/ben\n\n1 of them wrote something nobody has read yet/);
  // Without an ending it says how it stands with each: the way to see what became of everyone who asked about hours
  const both = [{ ...person, ending: "quiet", triesSince: 1 }, { ...person, name: "Ada New", ending: "joined", stop: "joined", lastWord: { by: "us", at: at("12-15 13:00") }, lastThing: [], read: null }];
  const all = await setup({ ...stopped, group: { about: "hours", count: 2, endings: { joined: 1, quiet: 1 }, lastThing: 1, unread: 0, people: both } }).ask("lead_insights", { view: "stopped", about: "hours" });
  assert.match(all, /^2 LEADS: brought up hours\nHow it stands: Joined 1; Went quiet 1 \(went quiet = 7 days or more without a word\)\nOf the 1 who went quiet, 1 had it in the last thing they wrote\. "\(last\)" below says so\.\n\n- Ben Wrote \|.*\| went quiet \| last word theirs, Tue, Dec 15 \(needed no answer\) \| tried again on 1 day since \|.*\n- Ada New \| lead since Tue, Dec 1 \| wants never said \| joined \| last word ours, Tue, Dec 15 \| brought up hours, price \|/, "who joined needs no other try");

  // Who went quiet and never got a second try, and the old list
  const cold = { ...person, ending: "quiet", broughtUp: [], lastThing: [], read: null };
  const asks = setup({ ...stopped, group: { ending: "quiet", at: "talked", triedAgain: "no", oldList: false, count: 2, endings: { quiet: 2 }, lastThing: null, unread: 0, people: [cold, { ...cold, name: "Cy Bounced", canCall: false, undelivered: true }] } });
  assert.match(
    await asks.ask("lead_insights", { view: "stopped", ending: "quiet", at: "talked", tried_again: "no" }),
    /^2 LEADS: went quiet; talked to us, never booked; nobody tried again by hand\n\n- Ben Wrote \| lead since Tue, Dec 1 \| wants never said \| last word theirs, Tue, Dec 15 \(needed no answer\) \| https:\/\/kilo\.example\/ben\n- Cy Bounced \|.*\| NO NUMBER: write to them \| OUR LAST TEXT DIDN'T ARRIVE: call \| https/,
  );
  assert.deepEqual(asks.asked, [["sales-process", { view: "stopped", ending: "quiet", at: "talked", tried_again: "no" }]]);
  const said_no = setup({ ...stopped, group: { ending: "said_no", oldList: false, count: 1, endings: { said_no: 1 }, lastThing: null, unread: 0, people: [{ ...cold, ending: "said_no", optedOut: true, canCall: false }] } });
  assert.doesNotMatch(await said_no.ask("lead_insights", { view: "stopped", ending: "said_no" }), /call, don't write|NO NUMBER/, "someone who said no is left alone");
  const not_now = setup({ ...stopped, group: { ending: "not_now", oldList: false, count: 1, endings: { not_now: 1 }, lastThing: null, unread: 0, people: [{ ...cold, ending: "not_now", canCall: false }] } });
  assert.match(await not_now.ask("lead_insights", { view: "stopped", ending: "not_now" }), /^1 LEAD: said not now, or trains elsewhere\n\n- Ben Wrote \| lead since Tue, Dec 1 \| wants never said \| talked to us, never booked \| last word theirs, Tue, Dec 15 \| https/, "no nudge to write to them either");
  const either = { ...stopped, group: { triedAgain: "no", oldList: false, count: 1, endings: { quiet: 1 }, lastThing: null, unread: 0, people: [cold] } };
  assert.match(await setup(either).ask("lead_insights", { view: "stopped", tried_again: "no" }), /^1 LEAD: went quiet or never answered, and nobody tried again by hand\n/);
  assert.match(await setup({ ...either, group: { ...either.group, triedAgain: "yes" } }).ask("lead_insights", { view: "stopped", tried_again: "yes" }), /^1 LEAD: went quiet or never answered, though somebody tried again by hand\n/);
  const list = setup({ ...stopped, group: { ending: "untouched", oldList: true, count: 1, endings: { untouched: 1 }, lastThing: null, unread: 1, people: [{ ...cold, name: "Dee Old", ending: "untouched", lastWord: null }] } });
  const old = await list.ask("lead_insights", { view: "stopped", ending: "untouched", old_list: true });
  assert.match(old, /^1 LEAD: on the old list; nobody has reached out by hand\n\n- Dee Old \| https:\/\/kilo\.example\/ben\n\nCounted by fixed word rules .*, only the leads from the old list\./, "nobody knows when they came in, and there is nothing to read");
  assert.deepEqual(list.asked, [["sales-process", { view: "stopped", ending: "untouched", old_list: "1" }]]);

  const classes = setup({ view: "class_times", asOf, ...classTimes(LEADS) });
  const times = await classes.ask("lead_insights", { view: "class_times", wants: "classes" });
  assert.deepEqual(classes.asked, [["sales-process", { view: "class_times" }]], "a group is only for the first view");
  assert.match(times, /^CLASSES BY THE HOUR: .*\n- 6 PM: 1 \| 1 \| 1\n[\s\S]*\n- Monday: 1 \| 1 \| 1\n[\s\S]*\n- Monday 6 PM: 1 \| 1 \| 1\n[\s\S]*\n- A class: 1 \| 1 \| 1\n1 lead joined in all, 0 without a visit on record before it/);
  assert.match(times, /not who is better/);

  const calling = await setup({ view: "calling", asOf, ...whatCallingBrings(LEADS, now) }).ask("lead_insights", { view: "calling" });
  assert.match(calling, /^CALLS TO LEADS THAT WERE PICKED UP \(.*\): 1 of 2\nBy hour: 9 AM 1 of 2\n/, "no percentage of two calls");
  assert.match(calling, /half of them 360 minutes or less; 0 of 1 within the hour/);
});
