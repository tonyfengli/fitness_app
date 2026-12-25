/**
 * What a message asks of us, by fixed rules (no network). Every message here is invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/words.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Asks } from "./words";
import { latestThatFit, ownWords } from "./own-words";
import { readWords } from "./words";

const read = (said: string, before = "", social = false) => readWords(said, social, before ? [{ body: before }] : []);
const all = (asks: Asks, ...messages: (string | [string, string])[]) => {
  for (const m of messages) assert.equal((typeof m === "string" ? read(m) : read(...m)).asks, asks, JSON.stringify(m));
};

test("thanks, goodbyes and an ok need no answer", () => {
  all("no", "Thank you!", "Thanks so much, have a great day", "ok", "Okay sounds good", "Gracias", "Merry Christmas to you too!", "I'll let you know", "I'll think about it", "thanks Maria", "👍", "Got it, see you tomorrow!");
  all("no", ["Sounds good, thanks!", "We'll see you then"], ["Perfect", "You're booked for Friday at 6"]);
  all("no", "Thanks for your help!", "Thank you for your time and your help, have a great evening!", ["Thanks for all your help", "Did you get a chance to sign up?"]);
  all("yes", "Thanks for your help! How do I sign up?", "I need your help", "Can you help me?");
});

test("anything that asks or tells something does", () => {
  all("yes", "Hi", "How much is it a month?", "thanks, but can I bring a friend", "I just filled it out", "Good morning! I will be there at 6", "Actually, can I come Friday?", "No worries, see you at 6", "Sorry, I'm running late", "Ok but what time?");
});

test("a yes to what we asked needs someone, a yes to nothing doesn't", () => {
  all("yes", ["ok", "Does Friday at 5 work?"], ["Sounds good", "Want me to book you in?"], ["Yes please", "Do you want more info?"]);
  all("no", ["ok", "The form is at https://example.com/form?x=1"], ["ok", "See you Friday"]);
});

test("one word more than a thanks is a name, unless it answers us", () => {
  const Q = "What day works best for you?";
  const L = "We have classes at 5, 6 and 7 PM. Let me know which day you would like to come in!";
  all("yes", ["Friday, thanks!", Q], ["Ok Friday", L], ["Perfect, tomorrow", L], ["Mornings, thank you", "Do you prefer mornings or evenings?"], ["Classes, thanks", "Are you interested in classes or open gym?"], ["Weightloss, thank you!", "What are your fitness goals?"], ["Definitely, thanks", "Would you like to come in?"], ["Both, thanks", "Classes or open gym?"]);
  all("yes", "More info, thank you", "Ok I'm in!", "Ok, deal!", ["Ok let me know", "I will check with the coach"], "Looking forward to hearing from you", "Thanks, I'm outside", ["Thanks, still waiting", "I will send you the prices soon"]);
  all("yes", ["Sí, gracias", "Quiere que le reserve una clase?"], ["Mañana, gracias", "Tell me which day."], ["Ok lunes", L], "Precios, gracias");
  all("no", ["Thanks, Sam", "See you tomorrow at 6."], ["Ok I'll be there", "See you at 6!"], "Okay, thank you for the details", "Thanks for the quick response!", "Thank you, have a good morning", "Gracias, buen día");
  all("no", ["Thanks Robin", "Let me know if you have any questions!"]);
});

test("a confirmed visit needs no answer, asking for another day does", () => {
  all("no", "C", "c.", "Confirmed", "Yes, confirmed");
  all("yes", "R", "Can we do Thursday instead?", "Confirmed?");
});

test("pictures, posts and reactions: nothing on social media, a picture sent as a text may be something", () => {
  assert.equal(read("", "", true).asks, "no");
  assert.equal(read("🔥🔥", "", true).asks, "no");
  assert.equal(read("https://instagram.com/p/abc", "", true).asks, "no");
  assert.equal(read("").asks, "yes");
  // What a phone sends for a heart or a thumb, in whatever language it is set to
  all("no", "Liked an image", ["Loved “Hi! Thanks for reaching out to us”", "Hi! Thanks for reaching out to us at the gym"], ["A Sam le encantó “We have open gym from 5 to 7”", "We have open gym from 5 to 7 on weekdays"]);
  assert.deepEqual(read("Liked “We have open gym from 5 to 7”", "We have open gym from 5 to 7 on weekdays"), { asks: "no", refused: false, wants: [], topics: [] }, "those are our words, not theirs");
  all("no", ["“We have open gym from 5 to 7”に「いいね」と応答", "We have open gym from 5 to 7 on weekdays"]);
  // They quote us or start with "Loved", and go on themselves
  all("yes", "Loved the video! How do I sign up?", "Loved the message, can you call me?", ['You said "We have open gym from 5 to 7 on weekdays", is it also open on Saturdays?', "Hi! We have open gym from 5 to 7 on weekdays, come by"], ["Questioned “We have open gym from 5 to 7”", "We have open gym from 5 to 7 on weekdays"]);
});

test("a clear no needs no answer; a no with something to act on does; anything less is for a person to read", () => {
  for (const no of ["Not interested, thanks", "No, thank you", "STOP", "Please remove my number", "Stop texting me", "Can you stop texting me?", "Please take me off your list", "Don't call me"]) assert.deepEqual([read(no).asks, read(no).refused], ["no", true], no);
  all("yes", "No thanks. What about open gym?", "No thank you. Tuesday at 12 works", "Maybe next week", "Please don't call me at work, can you text?");
  all("maybe", "No", "nope.", "Not at the moment", "Maybe next year", "I found another gym", "It's too far for me", "I'm not interested in classes, only open gym");
  all("maybe", "Sorry, $90 is over my budget", "It's too expensive for me", "I can't afford it right now", "The Costa Mesa gym is closer to my house", "Leave it for now, I'll circle back in spring", "I'd rather wait until the gym is finished");
  all("yes", "I toured three places and they were all over my budget", "The other gyms were too expensive", "That's over my budget, do you have anything else?", "I can afford two classes a week", "Anaheim is closer to me", "Is Costa Mesa closer?", "I'll wait outside");
  for (const other of ["No", "Maybe next year", "No worries, see you at 6", "No thanks. What about open gym?"]) assert.equal(read(other).refused, false, other);
});

test("whoever wants to be left alone is, however they put it", () => {
  const refused = (...said: string[]) => { for (const m of said) assert.deepEqual([read(m).asks, read(m).refused], ["no", true], m); };
  refused("Please stop", "STOPALL", "Stop sending me messages", "Please stop sending these", "Stop bothering me", "No more texts please", "Don't call this number again", "Never contact me again", "Please don't email me", "Lose my number", "Wrong number", "Please remove my phone number", "Take my number off your list", "Unsubscribe me", "Can you not call me?", "Stop calling me!!");
  refused("No thx", "Nope thanks", "Not intrested", "I'm no longer interested", "Not interested at the moment, thank you", "No thank you, the times wouldn't work for me");
  refused("No gracias", "No me interesa", "No estoy interesada gracias", "No me llamen mas por favor", "Dejen de mandarme mensajes", "Quítame de la lista", "Número equivocado");
  all("maybe", "Nah I'm good", "I don't want to join", "I signed up at LA Fitness", "I'm gonna have to pass", "I decided not to join", "I am no longer looking for a gym", "After much thought it's not a fit at the moment. Thank you for your time", "Ya encontré otro gimnasio", "Por ahora no", "I'm no longer interested in the trial, I just want to join");
});

test("a no to something else isn't a no to us", () => {
  const open = (...said: (string | [string, string])[]) => { for (const m of said) assert.deepEqual([(typeof m === "string" ? read(m) : read(...m)).asks, (typeof m === "string" ? read(m) : read(...m)).refused], ["yes", false], JSON.stringify(m)); };
  open("Can you take me off the 5pm class and put me in the 6pm?", "Hi, please remove me from the 6am class and add me to the 7am", "Can I opt out of the contract early if I move?", "Did you stop texting reminders? I missed my class", "I want to quit contacting other gyms and just join yours");
  open("Please don't call me, just text me", "Don't text me, call me", "Stop calling, just text me the prices", "I'm at work, please don't call me until after 5", "Please don't contact me by phone, email is best");
  open(["No thank you, I'm ready to sign up", "Would you like to try a free class first?"], "No thanks on the classes, but I am interested in personal training", "I was not interested before but now I am", "My husband is not interested but I am", "No thanks, Friday is better");
  // Nothing more to ask: all is well
  for (const said of ["No, thank you!", "No", "Nope, all good", "No, thank you! See you Friday"]) assert.deepEqual([read(said, "Do you have any questions before your visit tomorrow?").asks, read(said, "Do you have any questions before your visit tomorrow?").refused], ["no", false], said);
  assert.equal(read("No thanks, I'm not interested", "Any questions?").refused, true);
});

test("what they want, without what they say they don't want", () => {
  const wants = (said: string) => read(said).wants;
  assert.deepEqual(wants("Do you have open gym?"), ["open_gym"]);
  assert.deepEqual(wants("I just want to work out on my own"), ["open_gym"]);
  assert.deepEqual(wants("I don't want classes, just open gym"), ["open_gym"]);
  assert.deepEqual(wants("Looking for small group training"), ["classes"]);
  assert.deepEqual(wants("Do you do 1 on 1?"), ["personal_training"]);
  assert.deepEqual(wants("Classes and open gym please").sort(), ["classes", "open_gym"]);
  assert.deepEqual(wants("How much is it?"), []);
});

test("what they bring up", () => {
  const topics = (said: string) => read(said).topics;
  for (const [said, topic] of [
    ["What are your hours?", "hours"], ["Are you open Sundays?", "hours"], ["Is there open gym on weekends?", "hours"], ["Is it 24/7?", "hours"], ["Those times don't work for me", "hours"], ["Can I only come after 8 pm? I'm only available after 8", "hours"],
    ["How much is it?", "price"], ["Is the offer still good?", "price"], ["Any specials right now?", "price"],
    ["Is it month to month?", "contract"], ["Where are you located?", "distance"], ["It's too far", "distance"], ["Is there a free trial?", "trial"], ["Do you have squat racks?", "gym"],
    ["Is the build out finished?", "buildout"], ["I had knee surgery", "injury"], ["It's for my son", "kids"],
  ] as const) assert.ok(topics(said).includes(topic), `${said}: ${topics(said).join(", ")}`);
  for (const said of ["Do you offer personal training?", "I broke my foot", "That was a special class", "What time should I come?", "See you in the morning"]) assert.deepEqual(topics(said), [], said);
  assert.deepEqual(topics("How much is it, and are you open on Sundays?").sort(), ["hours", "price"]);
});

test("their own words: without the mail they answered, addresses and numbers", () => {
  assert.equal(ownWords("Yes, Friday works.\n\nOn Tue, Dec 1, 2026 at 9:00 AM Elev8 <hi@example.com> wrote:\n> Does Friday work?"), "Yes, Friday works.");
  assert.equal(ownWords("<div>Hi&nbsp;there</div><blockquote>What we wrote</blockquote>"), "Hi there");
  assert.equal(ownWords("Mail me at robin@example.com"), "Mail me at [email]");
  assert.ok(!ownWords("Call me at 714-555-0101").includes("0101"));
  assert.equal(ownWords("On Monday I can't, Tuesday is fine"), "On Monday I can't, Tuesday is fine");
  assert.equal(ownWords(null), "");
  const footer = "Elev8 - unsubscribe here";
  assert.equal(ownWords(`Yes, Friday at 5 works\n\nFrom: Elev8 <hi@example.com>\nSent: Tuesday, December 1, 2026 9:00 AM\nTo: Robin\nSubject: Hi\n${footer}`), "Yes, Friday at 5 works", "Outlook");
  assert.equal(ownWords(`Yes, Friday at 5 works\n\nOn Tuesday, December 1, 2026 at 09:00:00 AM PST, Elev8 Fitness of Anaheim, California\n<somebody.with.a.long.address@mail.example.com> wrote:\n${footer}`), "Yes, Friday at 5 works", "Yahoo, over two lines");
  assert.equal(ownWords("<div>Thanks!</div><div>Sent from my iPhone</div>"), "Thanks!");
  for (const long of ["a".repeat(150_000), "<".repeat(150_000), "On 1 ".repeat(40_000), "From: ".repeat(30_000)]) {
    const from = Date.now();
    ownWords(long);
    assert.ok(Date.now() - from < 1500, `${long.slice(0, 6)} took ${Date.now() - from} ms`);
  }
});

test("of several messages the latest that fit, and always the last", () => {
  assert.equal(latestThatFit(["Hi", "How much is it?", "Hello?"], 40), "Hi / How much is it? / Hello?");
  assert.equal(latestThatFit(["a long story about a knee", "How much is it?", "Hello?"], 40), "… / How much is it? / Hello?");
  assert.equal(latestThatFit(["Hi", "word ".repeat(20)], 40), `… / ${"word ".repeat(8).trimEnd()}…`);
  assert.equal(latestThatFit([], 40), "");
});
