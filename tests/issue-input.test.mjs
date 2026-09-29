import assert from "node:assert/strict";
import test from "node:test";
import { boundedInsertAt, parseOptionalDate, parseOptionalSafeInt } from "../src/lib/server/issue-input.js";

test("issue input keeps null clearing distinct and accepts safe zero", () => {
  assert.equal(parseOptionalDate(null), null);
  assert.equal(parseOptionalSafeInt(0, "storyPoints"), 0);
  assert.equal(parseOptionalSafeInt("", "estimateMin"), null);
  assert.equal(parseOptionalDate("2030-01-01T00:00:00.000Z").toISOString(), "2030-01-01T00:00:00.000Z");
});

test("issue input rejects invalid dates, fractions, unsafe values, and negative positions", () => {
  assert.throws(() => parseOptionalDate("tomorrow"), /Invalid dueDate/);
  assert.throws(() => parseOptionalSafeInt(1.5, "storyPoints"), /Invalid storyPoints/);
  assert.throws(() => parseOptionalSafeInt(-1, "storyPoints"), /Invalid storyPoints/);
  assert.equal(parseOptionalSafeInt(2147483647, "estimateMin"), 2147483647);
  assert.throws(() => parseOptionalSafeInt(2147483648, "estimateMin"), /Invalid estimateMin/);
  assert.throws(() => parseOptionalSafeInt(Number.MAX_SAFE_INTEGER + 1, "estimateMin"), /Invalid estimateMin/);
  assert.equal(boundedInsertAt(100, 2), 2);
  assert.throws(() => boundedInsertAt(-1, 2), /Invalid position/);
  for (const value of [null, true, [], "  "]) {
    assert.throws(() => boundedInsertAt(value, 2), /Invalid position/);
  }
});

// Easy mode: this whole file imports the production helpers directly, with no
// vm.SourceTextModule and no Prisma stubs. Copy this test as your template
// before attempting the route harness in issue-routes.test.mjs - if a rule can
// be proved here, prove it here.
test("boundedInsertAt is the single position boundary the move route relies on", () => {
  // Omission is the documented default, not an error: the move route sends
  // toPosition straight through, so "no position given" must mean the front.
  assert.equal(boundedInsertAt(undefined, 3), 0);

  // Numeric strings are accepted because a JSON body from a form often carries
  // them; the conversion happens once, here, and never in the route.
  assert.equal(boundedInsertAt("2", 3), 2);

  // Clamping, not rejection, for a position past the end - dragging a card to
  // the bottom of a column that shrank underneath you is not a client error.
  assert.equal(boundedInsertAt(99, 3), 3);
  assert.equal(boundedInsertAt(0, 0), 0);

  // Everything JavaScript would silently coerce to a number is rejected.
  for (const value of [null, true, false, [], {}, "", "  ", "2.5", 2.5, -1, NaN, Infinity]) {
    assert.throws(() => boundedInsertAt(value, 3), /Invalid position/);
  }

  // The thrown error carries the status the API handler will use, which is why
  // the route needs no if-statement of its own.
  try {
    boundedInsertAt(-1, 3);
    assert.fail("expected a rejection");
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.message, "Invalid position");
  }
});
