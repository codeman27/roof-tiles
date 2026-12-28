import assert from "node:assert/strict";
import test from "node:test";
import { celebrationLevel } from "./celebration.mjs";

test("celebrations grow at 15, 30, and 45 points", () => {
  assert.deepEqual([0, 14, 15, 29, 30, 44, 45, 120].map(celebrationLevel), [0, 0, 1, 1, 2, 2, 3, 3]);
});
