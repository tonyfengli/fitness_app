/** The three stories the founders agreed on (December 25, 2026), with the list as Tony approved it a day later: "Try 1", tasks before members, and a picture of it for who asks. Played through the tools as Grok would: what is sent is checked word for word. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DANA, MONDAY, play, rang, ROBIN, said, SAM } from "./test-shift";

const MATS = "Order the new mats: due yesterday";
const MEMBERS = "Now members:\nCasey: call, card declined Dec 10\nJordan: text, no class in 16 days\nAlex: text, no class in 12 days\nRiley: welcome call, joined Dec 21";
const ON_THE_PICTURE = {
  dana: ["NEW LEADS", "Dana | New today, wants classes | Call, Try 1"],
  sam: ["VISITS SINCE FRIDAY", "Sam | Came Saturday, Small Group Trial | Call"],
  robin: ["WAITING ON US", "Robin | Texted yesterday, asked about the price | Text"],
  others: ["YOUR TASK", "Order the new mats | Due yesterday", "MEMBERS", "Casey | Card declined Dec 10, $148 | Call", "Jordan | Quiet, no class in 16 days | Text", "Alex | Quiet, no class in 12 days | Text", "Riley | Joined Dec 21, welcome call | Call"],
};
const conversation = (l: typeof DANA) => (l.log as { conversationId: string }).conversationId;

void describe("the shift thread, as agreed", () => {
  void it("Engaged: answers everything", async () => {
    const g = play({ messages: { [conversation(ROBIN)]: [said("12-13 20:00", "How much for 2 days a week?")] } });
    const first = await g.start();
    assert.deepEqual(first.texts, ["Morning! 8 things today: 3 leads, 1 task, 4 members. Leads first:\nDana: call, Try 1\nSam: call, came Saturday\nRobin: text, waiting since yesterday"]);
    assert.deepEqual(g.list(), ["Monday morning, Practice, Dec 14: 4 calls, 3 texts, 1 task", ...ON_THE_PICTURE.dana, ...ON_THE_PICTURE.sam, ...ON_THE_PICTURE.robin, ...ON_THE_PICTURE.others]);

    const asked = await g.look({ they_wrote: "what did robin ask exactly?", about: "robin" });
    assert.match(asked.text, /Sun|Dec 13, 8:00 PM, they wrote \(text\): "How much for 2 days a week\?"/);

    assert.deepEqual((await g.clock("09:40")).texts, []);
    const leads = await g.tell({
      results: [
        { who: "Dana", outcome: "visit", visit: "2026-12-17T18:00", heard_from: "Instagram" },
        { who: "Robin", outcome: "closed", reason: "price" },
        { who: "Sam", outcome: "talked", said: "loved it", back: "2027-01-04" },
      ],
    });
    assert.deepEqual(leads.texts, ["Save this?\nDana, visit Thu 6 PM, Instagram\nSam, loved it, call back Jan 4\nRobin, closed, price"]);
    assert.equal(g.item("Dana").status, "open"); // nothing before the yes
    assert.deepEqual((await g.yes(leads.code)).texts, [`Saved. Now your task:\n${MATS}`]);
    // Their own task needs no yes
    assert.deepEqual((await g.tell({ results: [{ who: "mats", outcome: "moved", back: "2026-12-18", said: "waiting on a quote" }] })).texts, [`Moved to Friday. ${MEMBERS}`]);

    assert.deepEqual((await g.clock("10:50")).texts, []);
    const members = await g.tell({
      results: [
        { who: "Casey", outcome: "talked", said: "new card tonight" },
        { who: "Jordan", outcome: "talked", said: "sick, back Monday" },
        { who: "Alex", outcome: "no_answer" },
        { who: "Riley", outcome: "talked", said: "loves 6 AM" },
      ],
    });
    assert.deepEqual(members.texts, ["Save this?\nCasey, new card tonight\nJordan, sick, back Monday\nAlex, no answer, retry Wed\nRiley, welcomed, loves 6 AM"]);
    const changed = await g.yes(members.code, [{ who: "Alex", back: "2026-12-17" }]);
    assert.deepEqual(changed.texts, ["Saved, Alex is Thursday."]);
    assert.equal(g.item("Alex").backOn, "2026-12-17");

    assert.deepEqual((await g.clock("11:30")).texts, ["New lead just now: Morgan, wants open gym. Can you call?"]);
    await g.look({ they_wrote: "on it" });
    assert.deepEqual((await g.clock("11:42")).texts, []);
    const late = await g.tell({ results: [{ who: "Morgan", outcome: "visit", visit: "2026-12-15T10:00" }] });
    assert.deepEqual(late.texts, ["Save: Morgan, visit tomorrow 10 AM?"]);
    assert.deepEqual((await g.yes(late.code)).texts, ["Saved. That's everything: 2 visits booked, 3 members reached. Nice shift!"]);

    // Nothing more until the end, and nothing left the practice
    assert.deepEqual((await g.clock("13:00")).texts, []);
    assert.deepEqual(g.real, []);
    assert.ok(g.store.shifts[0]!.items.every((i) => i.status === "done" && i.savedTo === "practice"));
  });

  void it("Half engaged: does some, says little", async () => {
    const g = play({ leads: [DANA, SAM], messages: { [conversation(DANA)]: [rang("12-14 09:50", 0)], [conversation(SAM)]: [rang("12-14 09:58", 372)] } });
    assert.deepEqual((await g.start()).texts, ["Morning! 7 things today: 2 leads, 1 task, 4 members. Leads first:\nDana: call, Try 1\nSam: call, came Saturday"]);
    assert.deepEqual(g.list(), ["Monday morning, Practice, Dec 14: 4 calls, 2 texts, 1 task", ...ON_THE_PICTURE.dana, ...ON_THE_PICTURE.sam, ...ON_THE_PICTURE.others]);
    assert.deepEqual((await g.clock("10:10")).texts, []);
    const called = await g.look({ they_wrote: "called both" });
    assert.match(called.text, /If they say they called, send: Kilo shows Dana, no answer, and Sam, 6 minutes\. How did Sam like it\?/);

    // "good" doesn't say what comes next
    assert.deepEqual((await g.tell({ results: [{ who: "Sam", outcome: "talked", said: "liked it" }] })).texts, ["Is Sam joining, coming again, or thinking about it?"]);
    const sam = await g.tell({ results: [{ who: "Sam", outcome: "talked", said: "liked it", next: "thinking" }] });
    assert.deepEqual(sam.texts, ["Save for Sam: liked it, thinking about it, call back Fri?"]);
    assert.deepEqual((await g.yes(sam.code)).texts, [`Saved. Now your task:\n${MATS}`]);
    assert.deepEqual((await g.tell({ later: ["mats"] })).texts, ["OK, later."]);

    assert.deepEqual((await g.clock("11:35")).texts, []);
    const texted = await g.tell({ results: [{ who: "Casey", outcome: "texted" }, { who: "Jordan", outcome: "texted" }] });
    assert.deepEqual(texted.texts, ["Save: Casey and Jordan, texted?"]);
    assert.deepEqual((await g.yes(texted.code)).texts, ["Saved. Now members:\nAlex: text, no class in 12 days\nRiley: welcome call, joined Dec 21"]);
    assert.deepEqual((await g.tell({ later: ["Riley"] })).texts, ["OK, later."]);

    assert.deepEqual((await g.clock("12:30")).texts, ["30 minutes left. Riley now, or hand over to the afternoon caller?"]);
    assert.deepEqual((await g.tell({ hand_over: ["Riley"] })).texts, ['Done. "Order the new mats" was due yesterday. New day?']);
    assert.deepEqual((await g.tell({ results: [{ who: "mats", outcome: "moved", back: "2026-12-15" }] })).texts, ["Moved to tomorrow. 4 of 7 done. The afternoon caller gets Riley and tries Dana again. Alex goes first tomorrow."]);
    // All of it was said: the end of the shift is silent
    assert.deepEqual((await g.clock("13:00")).texts, []);
  });

  void it("Ghosting: never replies", async () => {
    const g = play({ leads: [DANA, SAM], messages: { [conversation(SAM)]: [rang("12-14 09:20", 372)] } });
    await g.start();
    assert.deepEqual((await g.clock("10:15")).texts, ["Saw your call with Sam, 6 minutes. How did it go?"]);
    assert.deepEqual((await g.clock("11:45")).texts, ["Dana still needs a first call, and Casey's card was declined. Say \"pass\" and I'll hand them over."]);
    assert.deepEqual((await g.clock("12:45")).texts, ['Handing over Dana, Casey and Riley. "Order the new mats", Jordan and Alex wait for tomorrow.']);
    const last = await g.clock("12:50");
    assert.deepEqual(last.texts, ["Quiet morning: 1 of 7 done, no replies. The afternoon caller gets:\nDana: call, Try 1\nCasey: call, card declined Dec 10\nRiley: welcome call, joined Dec 21\n\nSam was called, but nobody said how it went."]);
    assert.match(last.text, /for the founder/);

    // What the founder finds out later still counts
    const sam = await g.tell({ results: [{ who: "Sam", outcome: "talked", said: "loved it", next: "joining" }] });
    assert.deepEqual((await g.yes(sam.code)).texts, ["Saved."]);
    assert.equal(g.item("Sam").said, "loved it, wants to join");
  });

  void it("the afternoon gets what the morning handed over, first", async () => {
    const g = play({ leads: [DANA, SAM] });
    await g.start();
    await g.clock("12:50");
    const { texts, text } = await g.start("afternoon");
    assert.deepEqual(texts, ["Afternoon! 4 things today: 2 leads, 2 members. Leads first:\nDana: call, Try 1\nSam: call, came Saturday"]);
    assert.deepEqual(g.list(), ["Monday afternoon, Practice, Dec 14: 4 calls", ...ON_THE_PICTURE.dana, ...ON_THE_PICTURE.sam, "MEMBERS", ON_THE_PICTURE.others[3], ON_THE_PICTURE.others[6]]); // Jordan, Alex and the mats wait
    assert.ok(!/Jordan|Alex/.test(text));
    assert.equal(g.store.shifts.at(-1)!.shift.day, MONDAY);
  });
});
