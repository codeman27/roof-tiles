import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./app.js", import.meta.url), "utf8");
const start = source.indexOf('$("board").addEventListener("click", event => {');
const end = source.indexOf("\n});", start);
assert.ok(start >= 0 && end > start, "board click handler must be present");
const handlerSource = source.slice(start, end + "\n});".length);

function clickBoard({ played = false, locked = false, over = false, canEdit = true, draft = false }) {
  const calls = [];
  const cell = { dataset: { index: "1" }, tabIndex: -1 };
  const previous = { tabIndex: 0 };
  const board = {
    addEventListener(type, handler) { this.handler = handler; },
    querySelector(selector) { return selector === '[tabindex="0"]' ? previous : cell; }
  };
  const context = {
    $: id => id === "board" ? board : { querySelector: () => null },
    state: { board: [null, played ? { letter: "A" } : null], over },
    locked,
    onlineCanEdit: () => canEdit,
    focusedCell: 0,
    placements: draft ? [{ index: 1, rackIndex: 0 }] : [],
    selected: 0,
    exchanging: false,
    showWordOptions: index => calls.push(["lookup", index]),
    recallTile: tile => calls.push(["recall", tile.index]),
    requestPlacement: index => calls.push(["place", index]),
    tileMotionFrom: () => null,
    announce: () => calls.push(["announce"])
  };
  vm.runInNewContext(handlerSource, context);
  board.handler({ target: { closest: () => cell } });
  return calls;
}

test("played tiles open word lookup while locked or after the game", () => {
  assert.deepEqual(clickBoard({ played: true, locked: true, canEdit: false }), [["lookup", 1]]);
  assert.deepEqual(clickBoard({ played: true, locked: true, over: true }), [["lookup", 1]]);
});

test("locked and opponent-turn boards cannot place or recall letters", () => {
  assert.deepEqual(clickBoard({ locked: true }), []);
  assert.deepEqual(clickBoard({ locked: true, draft: true }), []);
  assert.deepEqual(clickBoard({ canEdit: false }), []);
});

test("an unlocked player's turn still permits placing a letter", () => {
  assert.deepEqual(clickBoard({}), [["place", 1]]);
});

const localIndexStart = source.indexOf("function localPlayerIndex(");
const localIndexEnd = source.indexOf("\nfunction onlineIsTurn", localIndexStart);
assert.ok(localIndexStart >= 0 && localIndexEnd > localIndexStart, "localPlayerIndex helper must be present");
const localIndexSource = source.slice(localIndexStart, localIndexEnd);

test("localPlayerIndex always resolves the signed-in player's rack, even on the opponent's turn", () => {
  const indexWhenMyTurn = vm.runInNewContext(`${localIndexSource}\nlocalPlayerIndex()`, {
    state: { currentPlayer: 1 },
    onlineGame: { players: ["friend-pubkey", "owner-pubkey"] },
    gameService: { friends: { owner: "owner-pubkey" } }
  });
  const indexWhenTheirTurn = vm.runInNewContext(`${localIndexSource}\nlocalPlayerIndex()`, {
    state: { currentPlayer: 0 },
    onlineGame: { players: ["friend-pubkey", "owner-pubkey"] },
    gameService: { friends: { owner: "owner-pubkey" } }
  });
  assert.equal(indexWhenMyTurn, 1);
  assert.equal(indexWhenTheirTurn, 1);
});

const drawnStart = source.indexOf("function onlineDrawnCount(");
const drawnEnd = source.indexOf("\nasync function applyOnlineBoard", drawnStart);
assert.ok(drawnStart >= 0 && drawnEnd > drawnStart, "onlineDrawnCount helper must be present");
const drawnSource = source.slice(drawnStart, drawnEnd);

function drawnCount(previous, game, playerIndex) {
  return vm.runInNewContext(`${drawnSource}\nonlineDrawnCount(previous, game, playerIndex)`, {
    previous, game, playerIndex
  });
}

test("onlineDrawnCount counts replacement tiles drawn by the local player on play and exchange", () => {
  const previous = { currentPlayer: 1, bag: Array(40), players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "E", "F", "G"] }] };
  const afterPlay = {
    state: { currentPlayer: 0, over: false, bag: Array(37), players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "X", "Y", "Z"] }] },
    turns: [{ body: { turn: { transcript: { action: "play" } } } }]
  };
  assert.equal(drawnCount(previous, afterPlay, 1), 3);
  assert.equal(drawnCount(previous, afterPlay, 0), 0);

  const afterExchange = {
    state: { currentPlayer: 0, over: false, bag: Array(40), players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "E", "X", "Y"] }] },
    turns: [{ body: { turn: { transcript: { action: "exchange", rackIndices: [5, 6] } } } }]
  };
  assert.equal(drawnCount(previous, afterExchange, 1), 2);

  const afterPass = {
    state: { currentPlayer: 0, over: false, bag: Array(40), players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "E", "F", "G"] }] },
    turns: [{ body: { turn: { transcript: { action: "pass" } } } }]
  };
  assert.equal(drawnCount(previous, afterPass, 1), 0);
});
