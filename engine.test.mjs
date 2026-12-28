import test from "node:test";
import assert from "node:assert/strict";
import { createGame, evaluateMove, explainPlay, playMove, passTurn, exchangeTiles, redrawTiles, isValidState, getBoardSize, getPoints, getPremiums, getFreshTilesRemaining, wordsAt } from "./engine.mjs";

const dictionary = new Set(["CAT", "CATS", "AT", "AS", "TO", "CAR", "ART", "RAT", "CART", "RAIN", "READ", "RATE", "RETAINS", "DOG", "ZA", "AA"]);
const tile = (letter, blank = false) => ({ letter, blank });
const placement = (index, rackIndex, letter) => ({ index, rackIndex, letter });
function fixture(rack = "CATRAIN", existing = {}) {
  const state = createGame(["Sam", "Rose"], () => .5);
  state.players[0].rack = [...rack];
  state.board = Array(225).fill(null);
  for (const [index, letter] of Object.entries(existing)) state.board[index] = typeof letter === "string" ? tile(letter) : letter;
  return state;
}
const opening = [placement(111, 0, "C"), placement(112, 1, "A"), placement(113, 2, "T")];

test("played tile lookup returns crossing words without wrapping rows", () => {
  const state = fixture("", { 111: "C", 112: tile("A", true), 113: "T", 97: "R", 127: "T", 14: "A", 15: "T" });
  assert.deepEqual(wordsAt(state, 112), [{ word: "CAT", direction: "across" }, { word: "RAT", direction: "down" }]);
  assert.deepEqual(wordsAt(state, 111), [{ word: "CAT", direction: "across" }]);
  assert.deepEqual(wordsAt(state, 14), []);
  assert.deepEqual(wordsAt(state, 0), []);
  const compact = { board: Array(121).fill(null) };
  compact.board[10] = tile("A");
  compact.board[21] = tile("T");
  assert.deepEqual(wordsAt(compact, 10), [{ word: "AT", direction: "down" }]);
});
test("initial state, inventory, and saved-state validation survive real moves", () => {
  let state = createGame();
  assert.equal(getBoardSize(state), 15);
  assert.equal(state.board.length, 225);
  assert.equal(state.bag.length, 86);
  assert.deepEqual(state.players.map(player => player.rack.length), [7, 7]);
  assert.equal(state.bag.length + state.players.reduce((total, player) => total + player.rack.length, 0), 100);
  assert.equal(isValidState(JSON.parse(JSON.stringify(state))), true);
  for (let i = 0; i < 6; i++) state = passTurn(state);
  assert.equal(state.over, true);
  assert.equal(isValidState(state), true);
  for (const change of [
    copy => { copy.board.pop(); },
    copy => { copy.players[0].rack[0] = "?"; copy.bag.push("Q"); },
    copy => { copy.board[0] = { letter: "?", blank: true }; },
    copy => { copy.players[0].score = Infinity; },
    copy => { copy.currentPlayer = 2; },
    copy => { copy.scorelessTurns = -1; },
    copy => { copy.over = false; }
  ]) {
    const copy = structuredClone(state);
    change(copy);
    assert.equal(isValidState(copy), false);
  }
  assert.equal(isValidState(null), false);
});

test("games support two to four players with round-robin turns and a three-round scoreless limit", () => {
  for (const count of [2, 3, 4]) {
    let state = createGame(Array.from({ length: count }, (_, index) => `Player ${index + 1}`), () => .5);
    assert.equal(state.players.length, count);
    assert.equal(state.freshTilesRemaining.length, count);
    for (let turn = 0; turn < count * 3; turn++) {
      assert.equal(state.currentPlayer, turn % count);
      if (turn < count * 3 - 1) {
        state = passTurn(state);
        assert.equal(state.over, false);
      }
    }
    state = passTurn(state);
    assert.equal(state.over, true);
    assert.equal(isValidState(state), true);
  }
  for (const names of [["Solo"], Array(5).fill("Player")]) {
    assert.throws(() => createGame(names), /two and four/);
  }
});

test("rack-out adjustments transfer every opponent's remaining tile value", () => {
  const state = createGame(["Sam", "Rose", "Kai", "Lee"], () => .5);
  state.players[0].rack = ["C", "A", "T"];
  state.players[1].rack = ["Z"];
  state.players[2].rack = ["E"];
  state.players[3].rack = ["S"];
  state.bag = [];
  const ended = playMove(state, opening, dictionary);
  assert.equal(ended.over, true);
  assert.equal(ended.players[0].score, 28);
  assert.deepEqual(ended.players.slice(1).map(player => player.score), [-10, -1, -1]);
});

test("first word covers the center, scores double, and commits without mutation", () => {
  const state = fixture();
  const before = JSON.stringify(state);
  assert.deepEqual(evaluateMove(state, opening, dictionary), { valid: true, error: "", score: 16, words: ["CAT"] });
  const next = playMove(state, opening, dictionary);
  assert.equal(next.players[0].score, 16);
  assert.deepEqual(next.players[0].lastPlay, { words: ["CAT"], score: 16 });
  assert.deepEqual(next.board[112], tile("A"));
  assert.equal(next.players[0].rack.length, 7);
  assert.equal(next.bag.length, state.bag.length - 3);
  assert.equal(next.currentPlayer, 1);
  assert.equal(JSON.stringify(state), before);
});

test("rejects off-center, one-letter, gapped, diagonal and unknown opening words", () => {
  const state = fixture();
  for (const placements of [
    [placement(0, 0, "C"), placement(1, 1, "A")],
    [placement(112, 1, "A")],
    [placement(110, 0, "C"), placement(112, 1, "A")],
    [placement(112, 0, "C"), placement(128, 1, "A")],
    [placement(112, 0, "C"), placement(113, 2, "T")]
  ]) assert.equal(evaluateMove(state, placements, dictionary).valid, false);
});

test("invalid inputs cannot overwrite, duplicate, or impersonate rack letters", () => {
  const state = fixture("CATRAIN", { 111: "C" });
  for (const placements of [
    [], [null], [placement(-1, 0, "C")], [placement(225, 0, "C")],
    [placement(112, 99, "A")], [placement(112, 0, "?")],
    [placement(112, 0, "Z")], [placement(111, 0, "C")],
    [placement(112, 0, "C"), placement(113, 0, "C")],
    [placement(112, 0, "C"), placement(112, 1, "A")]
  ]) {
    const result = evaluateMove(state, placements, dictionary);
    assert.equal(result.valid, false);
    assert.ok(result.error);
    assert.throws(() => playMove(state, placements, dictionary));
  }
  assert.equal(evaluateMove(state, opening, null).valid, false);
});

test("allows filling around existing letters and requires board connection", () => {
  const state = fixture("CT", { 112: "A" });
  assert.equal(evaluateMove(state, [placement(111, 0, "C"), placement(113, 1, "T")], dictionary).score, 8);
  assert.equal(evaluateMove(state, [placement(0, 0, "C"), placement(1, 1, "T")], dictionary).valid, false);
  assert.equal(evaluateMove(fixture("AT", { 14: "C" }), [placement(15, 0, "A"), placement(16, 1, "T")], dictionary).valid, false);
});

test("single tile can score both axes, including each new-square premium", () => {
  const state = fixture("A", { 111: "C", 113: "T", 97: "R", 127: "T" });
  const result = evaluateMove(state, [placement(112, 0, "A")], dictionary);
  assert.equal(result.valid, true);
  assert.deepEqual(result.words, ["CAT", "RAT"]);
  assert.equal(result.score, 22);
  assert.equal(evaluateMove(state, [placement(112, 0, "A")], new Set(["CAT"])).valid, false);
});

test("existing premiums are not reused; multiple word scores are added independently", () => {
  const state = fixture("S", { 111: "C", 112: "A", 113: "T" });
  assert.equal(evaluateMove(state, [placement(114, 0, "S")], dictionary).score, 9);
  const crossed = fixture("AT", { 96: "C", 111: "C", 98: "A" });
  const result = evaluateMove(crossed, [placement(112, 0, "A"), placement(113, 1, "T")], new Set(["CAT", "AT"]));
  assert.equal(result.valid, true);
  // CAT across center (16), AT vertically at column 9 (2).
  assert.equal(result.score, 18);
  assert.deepEqual(playMove(crossed, [placement(112, 0, "A"), placement(113, 1, "T")], new Set(["CAT", "AT"])).players[0].lastPlay,
    { words: result.words, score: 18 });
});

test("blank letters score zero now and on subsequent turns", () => {
  const state = fixture("C?T");
  assert.equal(evaluateMove(state, opening, dictionary).score, 14);
  const next = playMove(state, opening, dictionary);
  assert.deepEqual(next.board[112], tile("A", true));
  next.players[1].rack = ["S"];
  assert.equal(evaluateMove(next, [placement(114, 0, "S")], dictionary).score, 8);
});

test("canonical corner triples, letter bonuses and seven-letter bonus", () => {
  const state = fixture("CAT", { 15: "A" });
  assert.equal(evaluateMove(state, [placement(0, 0, "C"), placement(1, 1, "A"), placement(2, 2, "T")], new Set(["CAT", "CA"])).score, 45);
  const bingo = fixture("RETAINS");
  const result = evaluateMove(bingo, [..."RETAINS"].map((letter, i) => placement(108 + i, i, letter)), dictionary);
  assert.equal(result.score, 58);
});

test("playing five, six, or seven letters earns 10, 20, or 40, while older games keep only 50 for seven", () => {
  const words = new Set(["RETA", "RETAI", "RETAIN", "RETAINS"]);
  const legacy = fixture("RETAINS");
  delete legacy.rules;
  for (const [count, bonus, legacyBonus] of [[4, 0, 0], [5, 10, 0], [6, 20, 0], [7, 40, 50]]) {
    const move = [..."RETAINS"].slice(0, count).map((letter, i) => placement(110 + i, i, letter));
    for (const [state, expected] of [[fixture("RETAINS"), bonus], [legacy, legacyBonus]]) {
      const play = explainPlay(playMove(state, move, words), move);
      assert.equal(play.bonus, expected);
      assert.equal(play.total, play.words[0].score + expected);
      assert.equal(play.total, evaluateMove(state, move, words).score);
    }
  }
  assert.equal(isValidState(createGame()), true);
  assert.equal(isValidState({ ...createGame(), rules: 3 }), false);
  assert.equal("rules" in createGame(["Sam", "Rose"], Math.random, 1), false);
  assert.equal(playMove(fixture("CAT"), opening, dictionary).rules, 2);
});

test("tiles use the new points, while older games keep their original points in play and at the end", () => {
  const table = { 0: "?", 1: "AEIORST", 2: "DLNU", 3: "GY", 4: "BFHP", 5: "MW", 6: "CKV", 10: "JQXZ" };
  const expected = Object.fromEntries(Object.entries(table).flatMap(([points, letters]) => [...letters].map(letter => [letter, Number(points)])));
  assert.deepEqual({ ...getPoints(createGame()) }, expected);
  assert.equal(Object.keys(expected).length, 27);
  const legacy = fixture("CAT");
  delete legacy.rules;
  legacy.bag = [];
  legacy.players[1].rack = ["K"];
  assert.equal(evaluateMove(legacy, opening, dictionary).score, 10);
  assert.deepEqual(playMove(legacy, opening, dictionary).players.map(player => player.score), [15, -5]);
});

test("a play breakdown shows each word's tiles, new-square multipliers, and blanks", () => {
  const state = fixture("SOA", { 111: "C", 112: tile("A", true), 113: "T" });
  const move = [placement(114, 0, "S"), placement(129, 1, "O")];
  const { words, bonus, total } = explainPlay(playMove(state, move, new Set(["CATS", "SO"])), move);
  assert.equal(bonus, 0);
  assert.deepEqual(words.map(({ word, sum, wordMultipliers, score }) => [word, sum, wordMultipliers, score]),
    [["CATS", 8, [], 8], ["SO", 2, [], 2]]);
  assert.deepEqual(words[0].tiles.map(tile => tile.points), [6, 0, 1, 1]);
  assert.equal(total, 10);
  const corner = fixture("CAT", { 15: "A" });
  const triple = [placement(0, 0, "C"), placement(1, 1, "A"), placement(2, 2, "T")];
  assert.deepEqual(explainPlay(playMove(corner, triple, new Set(["CAT", "CA"])), triple).words
    .map(({ sum, wordMultipliers, score }) => [sum, wordMultipliers, score]), [[8, [3], 24], [7, [3], 21]]);
});

test("15 by 15 boards use the classic bonus layout", () => {
  const premiums = getPremiums(fixture());
  assert.equal(premiums.filter(item => item.label === "3W").length, 8);
  assert.equal(premiums.filter(item => item.label === "2W").length, 17);
  assert.equal(premiums.filter(item => item.label === "3L").length, 12);
  assert.equal(premiums.filter(item => item.label === "2L").length, 24);
  for (let index = 0; index < 225; index++) assert.deepEqual(premiums[index], premiums[224 - index]);
});

test("empty bag alone does not end play; rack-out transfers remaining points", () => {
  const state = fixture("CATS");
  state.bag = [];
  state.players[1].rack = ["Z", "?"];
  const next = playMove(state, opening, dictionary);
  assert.equal(next.over, false);
  assert.equal(next.players[0].rack.length, 1);
  const last = fixture("CAT");
  last.bag = [];
  last.players[1].rack = ["Z", "?"];
  const ended = playMove(last, opening, dictionary);
  assert.equal(ended.over, true);
  assert.equal(ended.players[0].score, 26);
  assert.deepEqual(ended.players[0].lastPlay, { words: ["CAT"], score: 16 });
  assert.equal(ended.players[1].score, -10);
  assert.equal(last.players[1].score, 0);
});

test("six scoreless turns deduct racks once and reject subsequent actions", () => {
  let state = fixture("CAT");
  state.players[1].rack = ["Z"];
  const original = JSON.stringify(state);
  for (let i = 0; i < 5; i++) state = passTurn(state);
  assert.equal(state.over, false);
  state = passTurn(state);
  assert.equal(state.over, true);
  assert.deepEqual(state.players.map(player => player.score), [-8, -10]);
  assert.throws(() => passTurn(state));
  assert.throws(() => exchangeTiles(state, [0]));
  assert.throws(() => playMove(state, opening, dictionary));
  assert.equal(JSON.parse(original).players[0].score, 0);
});

test("scoring resets scoreless turns; zero-point blank play advances them", () => {
  const state = fixture();
  state.scorelessTurns = 5;
  assert.equal(playMove(state, opening, dictionary).scorelessTurns, 0);
  const blanks = fixture("??");
  blanks.scorelessTurns = 5;
  const next = playMove(blanks, [placement(112, 0, "A"), placement(113, 1, "A")], dictionary);
  assert.equal(next.over, true);
  assert.equal(next.scorelessTurns, 6);
});

test("exchange draws before returning tiles, conserves inventory, and can end play", () => {
  const state = fixture("ZCAT");
  state.bag = Array(7).fill("E");
  const before = JSON.stringify(state);
  const next = exchangeTiles(state, [0], () => .5);
  assert.deepEqual(next.players[0].rack, ["C", "A", "T", "E"]);
  assert.equal(next.bag.length, 7);
  assert.equal(next.bag.includes("Z"), true);
  assert.equal(next.currentPlayer, 1);
  assert.equal(JSON.stringify(state), before);
  state.scorelessTurns = 5;
  assert.equal(exchangeTiles(state, [0]).over, true);
  for (const indices of [[], [0, 0], [-1], [4], [1.5]]) assert.throws(() => exchangeTiles(state, indices));
  state.bag = Array(6).fill("E");
  assert.throws(() => exchangeTiles(state, [0]));
});

test("fresh tiles shuffle the whole rack into the bag without ending the turn", () => {
  const state = createGame(["Sam", "Rose"], () => .5);
  const before = structuredClone(state);
  const expectedPool = [...state.bag, ...state.players[0].rack].sort();
  const next = redrawTiles(state, () => .5);
  assert.deepEqual(state, before);
  assert.notDeepEqual(next.players[0].rack, state.players[0].rack);
  assert.deepEqual([...next.bag, ...next.players[0].rack].sort(), expectedPool);
  assert.equal(next.players[0].rack.length, 7);
  assert.deepEqual(next.players[1], state.players[1]);
  assert.equal(next.currentPlayer, state.currentPlayer);
  assert.equal(next.turn, state.turn);
  assert.equal(next.scorelessTurns, state.scorelessTurns);
  assert.equal(next.lastMove, state.lastMove);
  assert.equal(isValidState(JSON.parse(JSON.stringify(next))), true);
  assert.throws(() => redrawTiles(next), /already been used/);
  assert.equal(passTurn(next).freshTilesUsed, false);
  assert.equal(exchangeTiles(next, [0], () => .5).freshTilesUsed, false);
  assert.throws(() => redrawTiles(state, () => 1), /Random values/);
});

test("fresh tiles can reuse the rack with a small bag, but require seven available", () => {
  const state = createGame();
  const pool = [...state.bag, ...state.players[0].rack];
  state.players[0].rack = pool.splice(0, 7);
  state.bag = [];
  for (const [index, letter] of pool.entries()) state.board[index] = tile(letter === "?" ? "A" : letter, letter === "?");
  assert.equal(isValidState(state), true);
  const next = redrawTiles(state, () => .5);
  assert.equal(next.bag.length, 0);
  assert.deepEqual([...next.players[0].rack].sort(), [...state.players[0].rack].sort());
  assert.equal(isValidState(next), true);
  const partialRack = structuredClone(state);
  partialRack.bag.push(partialRack.players[0].rack.pop());
  const refilled = redrawTiles(partialRack, () => .5);
  assert.equal(refilled.players[0].rack.length, 7);
  assert.equal(refilled.bag.length, 0);
  assert.equal(isValidState(refilled), true);
  const removed = state.players[0].rack.pop();
  state.board[pool.length] = tile(removed === "?" ? "A" : removed, removed === "?");
  assert.equal(isValidState(state), true);
  assert.throws(() => redrawTiles(state), /At least seven tiles/);
  state.over = true;
  assert.throws(() => redrawTiles(state), /already ended/);
});

test("a completed word resets the fresh-tiles allowance for the next turn", () => {
  const state = fixture();
  state.freshTilesUsed = true;
  state.freshTilesRemaining = [2, 3];
  const next = playMove(state, opening, dictionary);
  assert.equal(next.freshTilesUsed, false);
  assert.deepEqual(next.freshTilesRemaining, [2, 3]);
});

test("fresh-tiles uses are limited per player and persist across turns and saves", () => {
  let state = createGame(["Sam", "Rose"], () => .5);
  state = redrawTiles(state, () => .5);
  assert.deepEqual(state.freshTilesRemaining, [2, 3]);
  assert.throws(() => redrawTiles(state), /already been used/);
  state = passTurn(state);
  state = redrawTiles(state, () => .5);
  assert.deepEqual(state.freshTilesRemaining, [2, 2]);
  state = passTurn(state);
  state = redrawTiles(state, () => .5);
  state = passTurn(state);
  state = passTurn(state);
  state = redrawTiles(state, () => .5);
  state = JSON.parse(JSON.stringify(state));
  assert.equal(isValidState(state), true);
  assert.deepEqual(state.freshTilesRemaining, [0, 2]);
  state.freshTilesUsed = false;
  assert.throws(() => redrawTiles(state), /No fresh tiles uses remain/);
  state = passTurn(state);
  assert.equal(getFreshTilesRemaining(state), 2);
  assert.deepEqual(redrawTiles(state, () => .5).freshTilesRemaining, [0, 1]);
});

test("legacy fresh-tiles saves count a known use and reject invalid allowances", () => {
  const legacy = createGame(["Sam", "Rose"], () => .5);
  delete legacy.freshTilesRemaining;
  assert.equal(isValidState(legacy), true);
  assert.equal(getFreshTilesRemaining(legacy), 3);
  assert.deepEqual(redrawTiles(legacy, () => .5).freshTilesRemaining, [2, 3]);
  legacy.freshTilesUsed = true;
  assert.equal(getFreshTilesRemaining(legacy), 2);
  assert.deepEqual(passTurn(legacy).freshTilesRemaining, [2, 3]);
  for (const value of [[4, 3], [-1, 3], [1.5, 3], [1], [3, 3], null]) {
    const invalid = { ...legacy, freshTilesRemaining: value };
    assert.equal(isValidState(invalid), false);
  }
});

test("real inventory and assigned blanks survive validation after play and exchange", () => {
  let state = createGame();
  state.board = Array(225).fill(null);
  const pool = [...state.bag, ...state.players.flatMap(player => player.rack)];
  const take = word => [...word].map(letter => {
    const index = pool.indexOf(letter);
    assert.notEqual(index, -1);
    return pool.splice(index, 1)[0];
  });
  state.players[0].rack = take("C?TRAIN");
  state.players[1].rack = take("DOGSEAT");
  state.bag = pool;
  assert.equal(isValidState(state), true);
  state = playMove(state, opening, dictionary);
  assert.equal(isValidState(state), true);
  state = exchangeTiles(state, [0, 1]);
  assert.equal(isValidState(state), true);
});

test("last plays belong to each player and survive passes, exchanges and reloads", () => {
  let state = playMove(fixture(), opening, dictionary);
  state.players[1].rack = ["S"];
  state = playMove(state, [placement(114, 0, "S")], dictionary);
  const expected = [{ words: ["CAT"], score: 16 }, { words: ["CATS"], score: 9 }];
  assert.deepEqual(state.players.map(player => player.lastPlay), expected);
  state = passTurn(state);
  state = exchangeTiles(state, [0], () => .5);
  assert.deepEqual(JSON.parse(JSON.stringify(state)).players.map(player => player.lastPlay), expected);
  const blanks = playMove(fixture("??"), [placement(112, 0, "A"), placement(113, 1, "A")], dictionary);
  assert.deepEqual(blanks.players[0].lastPlay, { words: ["AA"], score: 0 });
});

test("save validation accepts legacy last-play absence and rejects damaged play records", () => {
  const state = createGame();
  assert.equal(isValidState(state), true);
  state.players[0].lastPlay = { words: ["CAT", "AT"], score: 12 };
  assert.equal(isValidState(JSON.parse(JSON.stringify(state))), true);
  for (const lastPlay of [
    null, {}, { words: [], score: 0 }, { words: ["A"], score: 1 },
    { words: ["cat"], score: 5 }, { words: ["CAT"], score: -1 },
    { words: ["CAT"], score: 1.5 }, { words: Array(9).fill("AT"), score: 18 }
  ]) {
    state.players[0].lastPlay = lastPlay;
    assert.equal(isValidState(state), false);
  }
  delete state.players[0].lastPlay;
  state.freshTilesUsed = "yes";
  assert.equal(isValidState(state), false);
});

test("11 by 11 games score openings and crossings using the smaller board", () => {
  const state = fixture("CATRAIN");
  state.board = Array(121).fill(null);
  const move = [placement(59, 0, "C"), placement(60, 1, "A"), placement(61, 2, "T")];
  assert.deepEqual(evaluateMove(state, move, dictionary), { valid: true, error: "", score: 16, words: ["CAT"] });
  const vertical = [placement(49, 0, "C"), placement(60, 1, "A"), placement(71, 2, "T")];
  assert.equal(evaluateMove(state, vertical, dictionary).score, 16);
  state.board[59] = tile("C");
  state.board[61] = tile("T");
  state.board[49] = tile("R");
  state.board[71] = tile("T");
  assert.deepEqual(evaluateMove(state, [placement(60, 1, "A")], dictionary),
    { valid: true, error: "", score: 22, words: ["CAT", "RAT"] });
});

test("smaller board bounds, center, row edges, and seven-letter bonuses are enforced", () => {
  const state = fixture("CATRAIN");
  state.board = Array(121).fill(null);
  for (const move of [
    [placement(121, 0, "C")],
    [placement(112, 0, "C"), placement(113, 1, "A"), placement(114, 2, "T")],
    [placement(60, 0, "C"), placement(72, 1, "A")]
  ]) assert.equal(evaluateMove(state, move, dictionary).valid, false);
  state.board[10] = tile("C");
  assert.equal(evaluateMove(state, [placement(11, 1, "A"), placement(12, 2, "T")], dictionary).valid, false);
  const bingo = fixture("RETAINS");
  bingo.board = Array(121).fill(null);
  assert.equal(evaluateMove(bingo, [..."RETAINS"].map((letter, i) => placement(57 + i, i, letter)), dictionary).score, 60);
});

test("existing 11 by 11 inventory, blanks, saves, and symmetric bonuses stay valid", () => {
  let state = createGame();
  state.board = Array(121).fill(null);
  assert.equal(getBoardSize(state), 11);
  const pool = [...state.bag, ...state.players.flatMap(player => player.rack)];
  const take = word => [...word].map(letter => {
    const index = pool.indexOf(letter);
    assert.notEqual(index, -1);
    return pool.splice(index, 1)[0];
  });
  state.players[0].rack = take("C?TRAIN");
  state.players[1].rack = take("DOGSEAT");
  state.bag = pool;
  state = playMove(state, [placement(59, 0, "C"), placement(60, 1, "A"), placement(61, 2, "T")], dictionary);
  assert.equal(state.players[0].score, 14);
  assert.deepEqual(state.board[60], tile("A", true));
  assert.equal(isValidState(JSON.parse(JSON.stringify(state))), true);
  state = exchangeTiles(state, [0, 1]);
  assert.equal(isValidState(state), true);
  const premiums = getPremiums(state);
  for (let index = 0; index < 121; index++) {
    const row = Math.floor(index / 11);
    const column = index % 11;
    assert.deepEqual(premiums[index], premiums[120 - index]);
    assert.deepEqual(premiums[index], premiums[column * 11 + row]);
  }
});
