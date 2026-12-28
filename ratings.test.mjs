import test from "node:test";
import assert from "node:assert/strict";
import { createGame } from "./engine.mjs";
import { findBetterMoves } from "./hints.mjs";
import { rateScore, surveyPlays } from "./ratings.mjs";

const dictionary = new Set(["CAT", "CATS", "AT", "AS", "TO", "CAR", "ART", "RAT", "CART", "TA", "ZA", "ZAX", "AX"]);

function fixture(rack, existing = {}) {
  const state = createGame(["Sam", "Rose"], () => .5);
  state.players[0].rack = [...rack];
  for (const [index, letter] of Object.entries(existing)) state.board[index] = { letter, blank: false };
  return state;
}

test("stars rate a score against the best and average plays available", () => {
  const scores = { best: 40, average: 12.5 };
  assert.deepEqual([0, 12, 13, 29, 30, 40].map(score => rateScore(score, scores)), [1, 1, 2, 2, 3, 3]);
  assert.equal(rateScore(6, { best: 6, average: 6 }), 3);
});

test("the survey finds the scores available for the current letters and board", async () => {
  const state = fixture("SRATZ", { 111: "C", 112: "A", 113: "T" });
  const scores = findBetterMoves(state, dictionary).map(move => move.score);
  const survey = await surveyPlays(state, dictionary);
  assert.equal(survey.best, Math.max(...scores));
  assert.ok(Math.abs(survey.average - scores.reduce((sum, score) => sum + score) / scores.length) < 1e-9);
});

test("wasting a blank on a letter already held does not lower the average", async () => {
  const plain = await surveyPlays(fixture("CAT"), new Set(["CAT"]));
  const withBlank = await surveyPlays(fixture("CAT?"), new Set(["CAT"]));
  assert.deepEqual(withBlank, plain);
});

test("the survey reports nothing when no word fits or it is no longer wanted", async () => {
  assert.equal(await surveyPlays(fixture("QQ"), dictionary), null);
  const many = new Set(Array.from({ length: 26 ** 3 }, (_, i) =>
    String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26) % 26, 65 + Math.floor(i / 676))));
  assert.equal(await surveyPlays(fixture("CATRAI?"), many, () => false), null);
});
