import test from "node:test";
import assert from "node:assert/strict";
import { createGame, evaluateMove, passTurn, redrawTiles, touchesLetter } from "./engine.mjs";
import { HINTS_PER_GAME, findBetterMoves, findHint, hintStatus, readHints, recordAttempt, useHint } from "./hints.mjs";

const dictionary = new Set(["CAT", "CATS", "AT", "AS", "TO", "CAR", "ART", "RAT", "CART", "RAIN", "TA", "ZA", "ZAX", "AX"]);

function fixture(rack, existing = {}) {
  const state = createGame(["Sam", "Rose"], () => .5);
  state.players[0].rack = [...rack];
  for (const [index, letter] of Object.entries(existing)) state.board[index] = { letter, blank: false };
  return state;
}

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

// Spending a blank on a letter you already hold only scores less, so compare the best score per placement.
function bestScores(plays) {
  const best = {};
  for (const { placements, score } of plays) {
    const key = placements.map(({ index, letter }) => `${index}${letter}`).sort().join();
    best[key] = Math.max(best[key] ?? 0, score);
  }
  return best;
}

// Try every ordered selection of rack tiles on every line, checked only by the engine.
function bruteForcePlays(state) {
  const size = 15;
  const plays = [];
  const rack = state.players[0].rack;
  const extend = (start, step, limit, placements) => {
    if (placements.length) {
      const result = evaluateMove(state, placements, dictionary);
      if (result.valid) plays.push({ placements, score: result.score });
    }
    let index = placements.length ? placements.at(-1).index + step : start;
    while (index < limit && state.board[index]) index += step;
    if (index >= limit) return;
    rack.forEach((tile, rackIndex) => {
      if (placements.some(placement => placement.rackIndex === rackIndex)) return;
      for (const letter of tile === "?" ? "ACINORSTXZ" : tile) extend(start, step, limit, [...placements, { index, rackIndex, letter }]);
    });
  };
  for (let index = 0; index < size * size; index++) {
    if (state.board[index]) continue;
    extend(index, 1, (Math.floor(index / size) + 1) * size, []);
    extend(index, size, size * size, []);
  }
  return plays;
}

test("the move finder reaches every play the engine allows, including crossings and blanks", () => {
  const board = { 111: "C", 112: "A", 113: "T", 127: "X" };
  for (const state of [fixture("CART"), fixture("CAT?"), fixture("SRAT", board), fixture("A?TZ", board)]) {
    assert.deepEqual(bestScores(findBetterMoves(state, dictionary)), bestScores(bruteForcePlays(state)));
  }
});

test("a hint gives only an empty square and direction for a word beating the best attempt", () => {
  const state = fixture("SRATZ", { 111: "C", 112: "A", 113: "T" });
  const scores = findBetterMoves(state, dictionary).map(move => move.score);
  for (const beat of [-1, ...scores.filter(score => score < Math.max(...scores))]) {
    const hint = findHint(state, dictionary, beat);
    assert.deepEqual(Object.keys(hint).sort(), ["direction", "index", "score"]);
    assert.equal(state.board[hint.index], null);
    assert.ok(touchesLetter(state, hint.index));
    assert.ok(findBetterMoves(state, dictionary, beat).some(move => move.score === hint.score
      && move.direction === hint.direction && move.placements.some(tile => tile.index === hint.index)));
  }
  assert.equal(findHint(state, dictionary, Math.max(...scores)), null);
});

test("hints mark the empty square for words that hook onto or run beside a played word", () => {
  const hook = findHint(fixture("SA", { 111: "C", 112: "A", 113: "T" }), new Set(["CATS", "AS"]), 9);
  assert.deepEqual([hook.index, hook.direction], [114, "vertical"]);
  const beside = findHint(fixture("XO", { 111: "A", 112: "T" }), new Set(["AT", "AX", "TO", "XO"]), 21);
  assert.deepEqual([beside.index, beside.direction], [126, "horizontal"]);
});

test("a hint for a word spanning two distant letters sits beside one of them, not between them", () => {
  const state = fixture("SORELND", { 106: "H", 111: "A" });
  const hint = findHint(state, new Set(["SHORELAND"]));
  assert.deepEqual([hint.index, hint.direction], [105, "horizontal"]);
  const middle = findHint(fixture("OUSEBT", { 105: "H", 112: "A" }), new Set(["HOUSEBOAT"]));
  assert.equal(middle, null);
  const boat = findHint(fixture("OUSEBOT", { 105: "H", 112: "A" }), new Set(["HOUSEBOAT"]));
  assert.deepEqual([boat.index, boat.direction], [106, "horizontal"]);
  assert.equal(findHint(fixture("CAT"), new Set(["CAT"])).index, 112);
});

test("a hint saved in open space is refunded, while a well-placed one stays spent", () => {
  const storage = memoryStorage();
  const state = fixture("SRATZ", { 111: "C", 112: "A", 113: "T" });
  const hint = useHint("me", "g1", state, dictionary, storage);
  const save = index => storage.setItem("roof-tiles-hints-v1:me:g1",
    JSON.stringify({ usedTurns: [state.turn], best: null, hint: { ...hint, index } }));
  save(hint.index);
  assert.equal(hintStatus(readHints("me", "g1", storage), state).usedThisTurn, true);
  save(52);
  const status = hintStatus(readHints("me", "g1", storage), state);
  assert.deepEqual([status.hint, status.usedThisTurn, status.remaining], [null, false, HINTS_PER_GAME]);
  assert.ok(touchesLetter(state, useHint("me", "g1", state, dictionary, storage).index));
  assert.equal(hintStatus(readHints("me", "g1", storage), state).remaining, HINTS_PER_GAME - 1);
});

test("the best attempt is kept for the turn and rack, and a hint must beat it", () => {
  const storage = memoryStorage();
  const state = fixture("CATRAIN");
  recordAttempt("me", "g1", state, { words: ["AT"], score: 4 }, storage);
  recordAttempt("me", "g1", state, { words: ["CAT"], score: 10 }, storage);
  recordAttempt("me", "g1", state, { words: ["RAT"], score: 6 }, storage);
  assert.deepEqual(hintStatus(readHints("me", "g1", storage), state).best.words, ["CAT"]);
  assert.equal(hintStatus(readHints("me", "g2", storage), state).best, null);
  const redrawn = { ...state, players: [{ ...state.players[0], rack: [..."CATRAIO"] }, state.players[1]] };
  assert.equal(hintStatus(readHints("me", "g1", storage), redrawn).best, null);
  assert.equal(hintStatus(readHints("me", "g1", storage), passTurn(state)).best, null);
});

test("hints are limited to one per turn and five per game", () => {
  const storage = memoryStorage();
  const state = fixture("CATRAIN");
  for (let used = 0; used < HINTS_PER_GAME; used++) {
    const turn = { ...state, turn: 1 + used * 2 };
    assert.equal(hintStatus(readHints("me", "g1", storage), turn).remaining, HINTS_PER_GAME - used);
    const hint = useHint("me", "g1", turn, dictionary, storage);
    assert.deepEqual(hintStatus(readHints("me", "g1", storage), turn).hint, hint);
    assert.throws(() => useHint("me", "g1", turn, dictionary, storage), /this turn/);
    const redrawn = redrawTiles(turn, () => .3);
    assert.equal(hintStatus(readHints("me", "g1", storage), redrawn).usedThisTurn, true);
  }
  assert.throws(() => useHint("me", "g1", { ...state, turn: 99 }, dictionary, storage), /all your hints/);
});

test("a hint retires once an attempt scores at least as much as the hinted word", () => {
  const storage = memoryStorage();
  const state = fixture("CATRAIN");
  const { score } = useHint("me", "g1", state, dictionary, storage);
  recordAttempt("me", "g1", state, { words: ["AT"], score: score - 1 }, storage);
  assert.ok(hintStatus(readHints("me", "g1", storage), state).hint);
  recordAttempt("me", "g1", state, { words: ["CART"], score }, storage);
  const status = hintStatus(readHints("me", "g1", storage), state);
  assert.equal(status.hint, null);
  assert.equal(status.beaten, true);
});

test("finding nothing better does not spend a hint", () => {
  const storage = memoryStorage();
  const state = fixture("CATRAIN");
  recordAttempt("me", "g1", state, { words: ["CAT"], score: 999 }, storage);
  assert.equal(useHint("me", "g1", state, dictionary, storage), null);
  assert.equal(hintStatus(readHints("me", "g1", storage), state).remaining, HINTS_PER_GAME);
});
