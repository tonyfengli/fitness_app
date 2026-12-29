/** Tests for the words of a text (no network, nobody real) */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Filled } from "./words";
import { blanksIn, dayInWords, fillIn, firstNameOf, isSameName, plainName, properName, timeInWords } from "./words";

const NOBODY: Filled = { first_name: null, appointment_day: null, appointment_time: null, plan: null, owner_first_name: null };

test("blanks we can fill in, also the way Kilo writes them, and the ones nobody filled in", () => {
  assert.deepEqual(blanksIn("Hi {first_name}, {{contact.first_name}}, { Appointment Day }"), { known: ["first_name", "appointment_day"], unknown: [] });
  assert.deepEqual(blanksIn("Hi {name} on [Day] at <time> with ____ {").unknown, ["{name}", "[Day]", "<time>", "____", "{"]);
  assert.deepEqual(blanksIn("Hi (name), %first_name%, $first_name at XX:XX on __ (Date), TBD").unknown.sort(), ["$first_name", "%first_name%", "(Date)", "(name)", "TBD", "XX", "XX", "__"]);
  for (const [open, shut] of ["[]", "<>"]) assert.deepEqual(blanksIn(`Hi ${open}${"their first name, or what they like to be called ".repeat(3)}${shut}`).unknown.length, 1);
  assert.deepEqual(blanksIn("5 > 3 :) Class is $20, see you @ 5 (bring a friend) <3 xx 50% off, 100% free. XXL tees https://a.b/c__d?x=%20"), { known: [], unknown: [] });
});

test("filled in for one person, or what is missing; everything else stays as given", () => {
  assert.deepEqual(fillIn("Hi {first_name}!\n\nSee you  soon {{contact.first_name}} 💪", { ...NOBODY, first_name: "Robin" }), { words: "Hi Robin!\n\nSee you  soon Robin 💪" });
  assert.deepEqual(fillIn("Hi {first_name}, see you {appointment_day}", { ...NOBODY, first_name: "Robin" }), { missing: "no appointment coming up" });
  assert.deepEqual(fillIn("Hi {first_name}", { ...NOBODY, first_name: " " }), { missing: "no first name in Kilo that can go in a text" });
  assert.deepEqual(fillIn("Hi {first_name}", { ...NOBODY, first_name: "$& {plan}" }), { words: "Hi $& {plan}" }, "a name is only ever a name");
});

test("days and times in Pacific time, as people write them", () => {
  assert.deepEqual([dayInWords("2027-01-05T01:00:00Z"), timeInWords("2027-01-05T01:00:00Z"), timeInWords("2027-01-05T01:30:00Z")], ["Monday, January 4", "5 PM", "5:30 PM"]);
});

test("what to call someone", () => {
  const names: [string | null, string | null, string | null][] = [
    ["robin", "vale", "Robin"], ["ROBIN", "VALE", "Robin"], ["robin vale", "", "Robin"], [" robin ", null, "Robin"], ["Robin Vale", "Moss", "Robin"],
    ["DeShawn", "X", "DeShawn"], ["JP", "X", "JP"], ["J.P.", "x", "J.P."], ["jean-luc", "x", "Jean-Luc"], ["o'neil", "x", "O'Neil"], ["José", "x", "José"], ["Łukasz", "x", "Łukasz"],
    // The team's emojis, and names from Instagram
    ["🔥 Robin", "Vale", "Robin"], ["🥶", "robin vale", "Robin"], ["🥶", "vale", null], ["✰ Robin ✰", "", "Robin"], ["Robin⚔️❤️", "", "Robin"], ["𝓡𝓸𝓫𝓲𝓷", "x", "Robin"], ["Robin | Coach", "🔥", "Robin"],
    ["robin13", "", null], ["robin_vale", "", null], ["robin.fit", "", null], ["Robin$", "", null], ["Elev8", "", null], ["ʀᴏʙɪɴ ᴠᴀʟᴇ", "", null], ["7145550101", "", null],
    ["", "vale", null], ["no name", "", null], ["No", "Name", null], ["Test", "x", null], ["😀", "x", null], [null, null, null],
    ["DO NOT", "TEXT", null], ["Mr", "Vale", null], ["Mom", "of Robin", null], ["New", "Lead", null], ["The", "Rock", null], ["Do", "Vale", "Do"], ["Newton", "x", "Newton"],
  ];
  for (const [first, last, called] of names) assert.equal(firstNameOf({ first, last }), called, `${first} / ${last}`);
  assert.deepEqual(["robin vale", "ROBIN McVALE", "JP Vale", "🔥 robin"].map(properName), ["Robin Vale", "Robin McVALE", "JP Vale", "🔥 Robin"]);
});

test("whether two names can be one person's", () => {
  assert.equal(plainName("🔥 José  O'Neil"), "jose o neil");
  const same = [["Robin Vale", "robin VALE 🐺"], ["Robin", "Robin Vale"], ["Robin Vale", "Robin Ann Vale"], ["quinn_fit", "Quinn Park"], ["", "Quinn Park"], ["José Vale", "Jose Vale"], ["robinvale", "Robin Vale"]];
  const other = [["Flo Vale", "Gia Vale"], ["Rob Vale", "Robin Vale"], ["Robin Vale", "Robin Moss"], ["Ann", "Anna Vale"], ["Mom of Robin", "Robin Vale"]];
  for (const [a = "", b = ""] of same) assert.deepEqual([isSameName(a, b), isSameName(b, a)], [true, true], `${a} / ${b}`);
  for (const [a = "", b = ""] of other) assert.deepEqual([isSameName(a, b), isSameName(b, a)], [false, false], `${a} / ${b}`);
});
