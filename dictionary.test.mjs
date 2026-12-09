import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createGame, evaluateMove } from "./engine.mjs";

const words = (await readFile(new URL("./data/words.txt", import.meta.url), "utf8")).trim().split("\n");
const dictionary = new Set(words.map(word => word.toUpperCase()));

test("the bundled dictionary accepts newly supported and existing game words", () => {
  for (const word of ["ZEN", "EW", "SELFIE", "BITCOIN", "CAT", "QI", "ZA", "QAT", "QOPH", "ZAX", "ZO"]) {
    const state = createGame();
    state.players[0].rack = [...word];
    const start = Math.floor(state.board.length / 2) - Math.floor(word.length / 2);
    const placements = [...word].map((letter, rackIndex) => ({ index: start + rackIndex, rackIndex, letter }));
    assert.equal(evaluateMove(state, placements, dictionary).valid, true, word);
  }
});

test("the merged list stays game-shaped and does not manufacture words from names or punctuation", () => {
  assert.ok(words.length > 275000, "A source dictionary may be missing.");
  assert.equal(new Set(words).size, words.length);
  assert.ok(words.every(word => /^[a-z]{2,15}$/.test(word)));
  for (const word of ["LONDON", "NASA", "CAN'T", "HELLO-WORLD", "QZXQZX"]) {
    assert.equal(dictionary.has(word), false, word);
  }
});
