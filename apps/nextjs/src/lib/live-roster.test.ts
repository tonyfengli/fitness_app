/**
 * Who joins the member list between two finalized months (no network, no database).
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/live-roster.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Plan } from "./live-roster";
import { joins } from "./live-roster";

const plan = (over: Partial<Plan> = {}): Plan => ({ isMember: true, signed: true, price: 148, start: "2027-01-05", ...over });
const off = (how: "lost" | "marked_lost" | "left_out") => ({ how, month: 12, year: 2026, name: "Ada Example" });

test("anyone new: signed up or paid, either one, also for a plan that starts later", () => {
  assert.equal(joins([plan()], 0), true);
  assert.equal(joins([plan({ signed: false })], 148), true);
  assert.equal(joins([plan({ start: "2027-02-01" })], 0), true);
  assert.equal(joins([plan({ signed: false })], 0), false);
  assert.equal(joins([], 148), false);
  // A free pass that was signed for, and a trial, staff or add-on plan whatever was paid
  assert.equal(joins([plan({ price: 0 })], 0), false);
  assert.equal(joins([plan({ isMember: false })], 148), false);
});

test("whoever a founder took off by hand stays off until they take a new plan", () => {
  for (const how of ["marked_lost", "left_out"] as const) {
    const old = plan({ start: "2026-12-01" });
    assert.equal(joins([old], 148, off(how)), false, how); // GymMaster going on charging them changes nothing
    assert.equal(joins([old, plan({ signed: false })], 0, off(how)), false, how);
    assert.equal(joins([old, plan()], 0, off(how)), true, how);
  }
});

test("whoever a month counted as lost comes back by paying, or with a new plan", () => {
  const old = plan({ start: "2026-11-05" });
  assert.equal(joins([old], 0, off("lost")), false);
  assert.equal(joins([old], 148, off("lost")), true);
  assert.equal(joins([plan()], 0, off("lost")), true);
  assert.equal(joins([plan({ isMember: false })], 148, off("lost")), false);
});
