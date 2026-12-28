import test from "node:test";
import assert from "node:assert/strict";
import { createGame, isValidState, missTurn } from "./engine.mjs";
import { previewPlay, readMisses, submitPlay, tryPrompt } from "./hardcore.mjs";

const dictionary = new Set(["CAT", "AT"]);

function fixture(rack = "CATXQ") {
  const state = createGame(["Sam", "Rose"], () => .5, undefined, true);
  state.players[0].rack = [...rack];
  return state;
}

function place(state, word, start = 111) {
  const rack = state.players[0].rack;
  return [...word].map((letter, offset) => ({ index: start + offset, rackIndex: rack.indexOf(letter), letter }));
}

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

test("a preview looks the same for real and made-up words, but still flags bad placement", () => {
  const state = fixture();
  const shape = word => Object.entries(previewPlay(state, place(state, word), []))
    .filter(([key]) => !["words", "score"].includes(key));
  assert.deepEqual(shape("CAT"), shape("TAC"));
  assert.equal(previewPlay(state, place(state, "TAC"), []).score, previewPlay(state, place(state, "CAT"), []).score);
  assert.equal(previewPlay(state, place(state, "CAT", 0), []).valid, false);
});

test("three misses use up a turn, survive a reload, and reset next turn", () => {
  const storage = memoryStorage();
  const state = fixture();
  const submit = (word, start) => submitPlay("me", "g1", state, place(state, word, start), dictionary, storage);
  assert.deepEqual(submit("TAC"), { valid: false, left: 2, message: "“TAC” isn’t a word." });
  assert.throws(() => submit("TAC"), /already tried/);
  assert.throws(() => submit("CAT", 0), /center star/);
  assert.equal(readMisses("me", "g1", state.turn, storage).length, 1);
  assert.equal(submit("XAT").left, 1);
  assert.deepEqual(submit("CAT"), { valid: true });
  assert.equal(submit("QAT").left, 0);
  assert.throws(() => submit("CAT"), /no tries left/);
  assert.deepEqual(readMisses("me", "g1", state.turn + 2, storage), []);
  assert.deepEqual(readMisses("me", "g2", state.turn, storage), []);
});

test("a try is not reported if the miss cannot be saved", () => {
  const state = fixture();
  const storage = { getItem: () => null, setItem() { throw new Error("Storage is full."); } };
  assert.throws(() => submitPlay("me", "g1", state, place(state, "TAC"), dictionary, storage), /full/);
});

test("each try warns, and the third is the last chance", () => {
  const play = { words: ["CAT"], score: 16 };
  assert.match(tryPrompt(play, 3).heading, /Try 1 of 3/);
  assert.match(tryPrompt(play, 2).description, /1 try left/);
  assert.equal(tryPrompt(play, 1).heading, "Last chance! Make sure it’s a word.");
});

test("a skipped turn keeps the rack, passes play on, and exists only in Hardcore games", () => {
  const state = createGame(["Sam", "Rose"], () => .5, undefined, true);
  const next = missTurn(state);
  assert.deepEqual([next.currentPlayer, next.turn, next.scorelessTurns, next.hardcore], [1, 2, 1, true]);
  assert.deepEqual(next.players[0].rack, state.players[0].rack);
  assert.equal(isValidState(next), true);
  assert.throws(() => missTurn(createGame()), /Hardcore/);
});
