/** Tests for the birthday card tools (no network, no database, no image model). Members are made up. Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";

import type { Card, RenderedCard } from "../../celebrations/service";
import type { ActivityInput } from "../../team/activity";
import type { Cards } from "./cards";
import { CardChangeError, CardHalfSentError } from "../../celebrations/service";
import { SlackRefusedError } from "../../team/notify";
import { cardTools } from "./cards";
import { FOUNDERS, testDoor } from "./test-door";

const ID = "11111111-2222-4333-8444-555555555555";
const CARD = {
  id: ID, memberId: "101", memberName: "Alex Example", type: "birthday", occasionDate: "2026-12-30", status: "ready", themeKey: "sunrise", usePhoto: true, photoSource: null, headline: null, subline: null, backgroundUrl: null,
  aiEditPrompt: null, imageUrl: "https://blob.example/card.png", renderedAt: new Date("2026-12-20T18:00:00Z"),
} as unknown as Card;
const RENDERED: RenderedCard = { imageUrl: "https://blob.example/card.png", themeKey: "sunrise", headline: "HAPPY BIRTHDAY, ALEX", subline: null, photo: "member has none", background: "the design's" };
const MATCH = { nickname: "Alex E.", exactName: true, status: "suggested", sourceImageUrl: "https://groupme.example/alex.jpg" };
const PNG = await sharp({ create: { width: 1600, height: 1600, channels: 3, background: "#ff8800" } }).png().toBuffer();

function setup(over: { card?: Partial<Card>; work?: Promise<unknown>; last?: { kind: string; at: Date; summary: string }; claimed?: Date; sending?: { sent: boolean; at: Date }; image?: Buffer | null; noMatch?: boolean; saved?: Partial<Card>; decided?: boolean } = {}) {
  const did: unknown[][] = [];
  const recorded: ActivityInput[] = [];
  const kept: Promise<unknown>[] = [];
  let begun = false;
  const doing = (result: unknown, ...what: unknown[]) => ((begun = true), did.push(what.map((w) => (w && typeof w === "object" ? Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined)) : w))), over.work ?? Promise.resolve(result));
  const cards = {
    founders: () => Promise.resolve(FOUNDERS),
    getCard: (id: string) => Promise.resolve(id === ID ? { ...CARD, ...over.card, ...(begun ? over.saved : {}) } : null),
    cardPicture: () => Promise.resolve(over.image === undefined ? PNG : over.image),
    rebuildCard: (id: string, parts: unknown) => doing(RENDERED, "rebuildCard", id, parts),
    renderCard: (id: string) => doing(RENDERED, "renderCard", id),
    editCard: (id: string, words: string) => doing({}, "editCard", id, words),
    photoSuggestion: () => (over.noMatch ? Promise.reject(new CardChangeError("No GroupMe picture was found for Alex Example.")) : Promise.resolve({ card: CARD, match: { ...MATCH, ...(begun && over.decided ? { status: "approved" } : {}) } })),
    decidePhoto: (...args: unknown[]) => doing({ card: { ...RENDERED, photo: "shown" } }, "decidePhoto", ...args),
    sendCard: (...args: unknown[]) => doing({}, "sendCard", ...args),
    fetchMemberPhoto: (url: string) => (assert.equal(url, MATCH.sourceImageUrl), Promise.resolve(over.image === undefined ? PNG : over.image)),
    recordActivity: (a: ActivityInput) => (recorded.push(a), Promise.resolve()),
    lastCardChange: () => Promise.resolve(over.last ?? null),
    claimCard: (id: string, by: unknown, summary: string, within: number) => (did.push(["claimCard", id, by, summary, within]), Promise.resolve(over.claimed ?? null)),
    claimSend: (card: Card, to: unknown, summary: string, within: number) => (did.push(["claimSend", card.id, to, summary, within]), Promise.resolve(over.sending ?? null)),
    keepGoing: (work: Promise<unknown>) => void kept.push(work),
    // Time passes only for work that isn't done by itself
    pause: () => new Promise<void>((resolve) => setTimeout(resolve, 30)),
  } as unknown as Cards;
  return { ...testDoor(cardTools(cards)), did, recorded, kept };
}

const CLAIM = ["claimCard", ID, { userId: "u-tony", slackUserId: "U0TONY" }];

test("a card is shown as a picture, with what is on it and a link to save it", async () => {
  const { ask, did } = setup({ card: { photoSource: "groupme", headline: "GO ALEX", aiEditPrompt: "add balloons" } });
  const { text, pictures } = await ask("card_show", { id: ID });
  assert.equal(text, `Alex Example's birthday card (Wed, Dec 30): waiting to be posted. design sunrise, with their photo (from GroupMe), own words, redrawn by the AI ("add balloons"). Drawn Dec 20, 2026, 10:00 AM.\nTo open or save it: https://blob.example/card.png?v=${CARD.renderedAt!.getTime()}`);
  assert.equal(pictures.length, 1);
  assert.equal(pictures[0]!.mimeType, "image/jpeg");
  const { format, width, height } = await sharp(Buffer.from(pictures[0]!.data!, "base64")).metadata();
  assert.deepEqual([format, width, height], ["jpeg", 1080, 1080]);
  assert.deepEqual(did, []);

  const blind = await setup({ image: null }).ask("card_show", { id: ID });
  assert.equal(blind.pictures.length, 0);
  assert.match(blind.text, /couldn't be loaded just now[\s\S]+To open or save it: https/);
  assert.match((await setup({ card: { imageUrl: null } }).ask("card_show", { id: ID })).text, /hasn't been drawn yet/);
  assert.match((await ask("card_show", { id: ID.replace("1", "2") })).text, /no card has the id/);
});

test("a rebuild changes only the parts named, says what the card now has, and shows it", async () => {
  const { ask, did, recorded, kept } = setup();
  const { text, pictures, isError } = await ask("card_rebuild", { id: ID, headline: "30 AND STRONG", subline: "none", photo: "off" });
  assert.equal(isError, false, text);
  assert.match(text, /^Rebuilt: design sunrise; words "HAPPY BIRTHDAY, ALEX" \(no second line\); photo member has none; background the design's\.\nAlex Example's birthday card/);
  assert.equal(pictures.length, 1);
  assert.deepEqual(did, [[...CLAIM, "Started rebuilding Alex Example's birthday card (Wed, Dec 30) (through Grok)", 300000], ["rebuildCard", ID, { headline: "30 AND STRONG", subline: "none", photo: "off" }]]);
  assert.deepEqual(recorded.map((r) => [r.kind, r.subjectId, r.summary]), [["card_changed", ID, "Rebuilt Alex Example's birthday card (Wed, Dec 30) from its parts (headline, subline, photo) (through Grok)"]]);
  assert.equal(kept.length, 1);

  const own = setup();
  await own.ask("card_rebuild", { id: ID, headline: "design", subline: "Design" });
  assert.deepEqual(own.did[1], ["rebuildCard", ID, { headline: "", subline: "" }]); // the design's own words back
  const undo = setup();
  await undo.ask("card_rebuild", { id: ID });
  assert.deepEqual(undo.did[1], ["renderCard", ID]); // as designed: what the AI drew is gone
  assert.match((await setup().ask("card_rebuild", { id: ID, backgroundHint: "more blue" })).text, /^Nothing was changed: backgroundHint goes with background new/);
});

test("a drawing that takes longer goes on by itself, and card_show says how it ended", async () => {
  let finish: (result: unknown) => void = () => undefined;
  const slow = setup({ work: new Promise((resolve) => (finish = resolve)) });
  const { text, pictures, isError } = await slow.ask("card_edit", { id: ID, instruction: "make it more fun" });
  assert.equal(isError, false);
  assert.match(text, /^Not finished yet: redrawing Alex Example's birthday card .+ say it's done only when card_show shows it\. Don't ask for the change again\.$/);
  assert.equal(pictures.length, 0);
  assert.equal(slow.recorded.length, 0);
  finish({});
  await Promise.all(slow.kept);
  assert.deepEqual(slow.recorded.map((r) => [r.kind, r.summary]), [["card_changed", 'Had the AI redraw Alex Example\'s birthday card (Wed, Dec 30): "make it more fun" (through Grok)']]);

  const began = (minutes: number) => ({ kind: "card_change_started", at: new Date(Date.now() - minutes * 60_000), summary: "" });
  const going = await setup({ last: began(1) }).ask("card_show", { id: ID });
  assert.match(going.text, /^A change to .+ is still being drawn \(started 60 seconds ago\)\. .+ Don't ask for the change again\.$/);
  assert.equal(going.pictures.length, 0);
  const lost = await setup({ last: began(6) }).ask("card_show", { id: ID });
  assert.match(lost.text, /^The last change \(.+\) never finished, so this is the card before it\.\n/);
  assert.equal(lost.pictures.length, 1);
  assert.match((await setup({ last: { ...began(1), kind: "card_change_failed", summary: "Couldn't finish redrawing it: no credit" } }).ask("card_show", { id: ID })).text, /^The last change didn't work \(.+\): Couldn't finish redrawing it: no credit\n/);
});

test("one change to a card at a time, and a drawing that fails says why without passing on a key", async () => {
  const busy = setup({ claimed: new Date(Date.now() - 20_000) });
  const { text, isError } = await busy.ask("card_edit", { id: ID, instruction: "add balloons" });
  assert.equal(isError, true);
  assert.match(text, /^Nothing was changed: another change to .+ is still being drawn \(started 20 seconds ago\)/);
  assert.equal(busy.did.length, 1);

  const broken = setup({ work: Promise.reject(new Error("OpenAI 429 at https://api.example/v1 for made_up_key_abcdefghijklmnopqrstuvwxyz")) });
  const failed = await broken.ask("card_edit", { id: ID, instruction: "add balloons" });
  assert.equal(failed.isError, true);
  assert.equal(failed.text, "It didn't work, and the picture is as it was. The drawing failed: OpenAI 429 at … for …. Try once more at most.");
  assert.equal(broken.recorded[0]!.kind, "card_change_failed");
  assert.doesNotMatch(JSON.stringify(broken.recorded), /made_up_key|https/);
  const refused = await setup({ work: Promise.reject(new CardChangeError('No birthday design called "neon".')) }).ask("card_rebuild", { id: ID, design: "neon" });
  assert.deepEqual([refused.isError, refused.text], [true, 'Nothing was changed: No birthday design called "neon".']);
});

test("a drawing that fails after the words, the design or the yes were saved says that they were", async () => {
  const down = () => Promise.reject(new Error("storage is down"));
  const again = "It didn't work, and the picture is as it was. The drawing failed: storage is down. What was asked for is saved, though, and comes with the next drawing: to try that once more, use card_rebuild with nothing but the id.";
  const words = setup({ work: down(), saved: { headline: "30 AND STRONG" } });
  assert.deepEqual([(await words.ask("card_rebuild", { id: ID, headline: "30 AND STRONG" })).text, words.recorded[0]!.summary], [again, "Couldn't finish rebuilding Alex Example's birthday card (Wed, Dec 30): storage is down. What was asked for is saved, though, and comes with the next drawing: to try that once more, use card_rebuild with nothing but the id. (through Grok)"]);
  assert.equal((await setup({ work: down(), decided: true }).ask("card_photo", { id: ID, decision: "use" })).text, again);
  for (const [tool, args] of [["card_rebuild", { id: ID, headline: "30 AND STRONG" }], ["card_photo", { id: ID, decision: "use" }]] as const) assert.match((await setup({ work: down() }).ask(tool, args)).text, /storage is down\. Try once more at most\.$/);
});

test("a GroupMe picture is shown before anyone decides, and a yes or no is the founder's", async () => {
  const show = setup();
  const { text, pictures } = await show.ask("card_photo", { id: ID, decision: "show" });
  assert.match(text, /^The GroupMe picture for .+: "Alex E\." in the members' group \(the same name\)\. So far: suggested\.\nAsk: use it, or not\? If several people are in it, which one is Alex\?/);
  assert.equal(pictures.length, 1);
  assert.deepEqual([show.did, show.recorded.map((r) => r.kind)], [[], ["card_photo_shown"]]);

  const yes = setup();
  assert.match((await yes.ask("card_photo", { id: ID, decision: "use", note: "the woman on the left" })).text, /^Approved "Alex E\."'s GroupMe picture; the portrait made from it is kept for later cards\. The card is now: .+ photo shown/);
  assert.deepEqual(yes.did[1], ["decidePhoto", ID, "use", "u-tony", "the woman on the left"]);
  assert.equal(yes.recorded[0]!.kind, "card_photo_decided");
  assert.match((await setup().ask("card_photo", { id: ID, decision: "reject" })).text, /^Turned down "Alex E\."'s GroupMe picture; it won't be suggested again/);
  assert.match((await setup({ noMatch: true }).ask("card_photo", { id: ID, decision: "use" })).text, /^Nothing was changed: No GroupMe picture was found for Alex Example\.$/);
});

test("a card goes to the founder named, once, and never while it is being drawn", async () => {
  const { ask, did, recorded, list } = setup();
  assert.match((await ask("card_send", { id: ID, to: "dana", text: "For Wednesday" })).text, /^Sent Alex Example's birthday card \(Wed, Dec 30\) to Dana in Slack, as a direct message from the gym's bot\.$/);
  const claim = ["claimSend", ID, { userId: "u-dana", slackUserId: "U0DANA" }, "Started sending Alex Example's birthday card (Wed, Dec 30) (through Grok)", 600000];
  assert.deepEqual(did, [claim, ["sendCard", ID, "U0DANA", "For Wednesday", undefined, { through: "(through Grok)", picture: PNG }]]);
  assert.deepEqual(recorded, []); // sendCard keeps its own record
  const before = (seconds: number) => new Date(Date.now() - seconds * 1000);
  for (const [sending, said] of [[{ sent: true, at: before(200) }, "Not sent again: Dana got this same picture 3 minutes ago."], [{ sent: false, at: before(5) }, "Not sent again: it is on its way to Dana right now (since 5 seconds ago)."]] as const) {
    const twice = setup({ sending });
    assert.deepEqual([(await twice.ask("card_send", { id: ID, to: "Dana" })).text, twice.did], [said, [claim]]);
  }
  assert.match((await ask("card_send", { id: ID, to: "Sam" })).text, /^Nothing was sent: Sam has no Slack account on file\.$/);
  assert.match((await ask("card_send", { id: ID, to: "Riley" })).text, /isn't one of the founders/);
  const drawing = setup({ last: { kind: "card_change_started", at: new Date(), summary: "" } });
  assert.match((await drawing.ask("card_send", { id: ID, to: "Dana" })).text, /^Nothing was sent: a change to .+ is still being drawn/);
  // The picture drawn a moment ago somewhere else can't be had yet: better none than the one before it
  const early = setup({ image: null });
  const none = await early.ask("card_send", { id: ID, to: "Dana" });
  assert.deepEqual([none.isError, none.text], [true, "Nothing was sent: the picture of Alex Example's birthday card (Wed, Dec 30) can't be loaded just yet. Try once more in half a minute."]);
  assert.match((await setup({ card: { imageUrl: null } }).ask("card_send", { id: ID, to: "Dana" })).text, /^Nothing was sent: .+ hasn't been drawn yet\.$/);
  assert.deepEqual([drawing.did, early.did], [[], []]);

  const marks = Object.fromEntries((await list()).map((t) => [t.name, t.annotations]));
  assert.deepEqual(Object.entries(marks).map(([name, m]) => [name, m.readOnlyHint, m.openWorldHint]), [["card_show", true, false], ["card_rebuild", false, false], ["card_edit", false, false], ["card_photo", false, false], ["card_send", false, true]]);
});

test("a card that didn't get through says how far it came, and leaves that in the record", async () => {
  const send = async (err: Error) => {
    const { ask, recorded } = setup({ work: Promise.reject(err) });
    const { text, isError } = await ask("card_send", { id: ID, to: "Dana" });
    assert.equal(isError, true);
    return { text, recorded: recorded.map((r) => [r.kind, r.slackUserId, r.summary]) };
  };
  const half = await send(new CardHalfSentError("Slack took the message but not the image"));
  assert.equal(half.text, "Only the words went to Dana in Slack: Slack didn't take the picture. Say so, and send it again only if they ask, because it is a second message.");
  assert.deepEqual(half.recorded, []); // sendCard has recorded it
  const no = await send(new SlackRefusedError("Slack chat.postMessage: account_inactive"));
  assert.equal(no.text, "Nothing was sent: Slack chat.postMessage: account_inactive.");
  assert.deepEqual(no.recorded, [["card_send_failed", "U0DANA", "Couldn't send Alex Example's birthday card (Wed, Dec 30) (Slack chat.postMessage: account_inactive) (through Grok)"]]);
  const unclear = await send(new Error("The operation was aborted due to timeout"));
  assert.doesNotMatch(unclear.text, /^Nothing was sent/);
  assert.match(unclear.recorded[0]![2]!, /^Tried to send Alex Example's birthday card \(Wed, Dec 30\), and can't tell whether it arrived \(through Grok\)$/);
});

