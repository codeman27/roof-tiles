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

const arrivalsStart = source.indexOf("function getRackArrivals(");
const arrivalsEnd = source.indexOf("\nfunction animateRackArrivals", arrivalsStart);
assert.ok(arrivalsStart >= 0 && arrivalsEnd > arrivalsStart, "rack arrival helper must be present");
const arrivalsSource = source.slice(arrivalsStart, arrivalsEnd);

function rackArrivals(previous, next) {
  const result = vm.runInNewContext(`${arrivalsSource}\ngetRackArrivals(previous, next)`, { previous, next });
  return JSON.parse(JSON.stringify(result));
}

test("online rack draws animate replacement tiles, including duplicate letters", () => {
  const previous = {
    currentPlayer: 1, bag: Array(40),
    players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "E", "F", "G"] }]
  };
  const next = {
    currentPlayer: 0, bag: Array(38),
    players: [{ rack: ["A"] }, { rack: ["A", "B", "C", "D", "E", "A", "G"] }]
  };
  assert.deepEqual(rackArrivals(previous, next), [[], [5, 6]]);
});

test("online exchanges animate letters newly added to either rack", () => {
  const previous = {
    currentPlayer: 0, bag: ["X", "Y"],
    players: [{ rack: ["A", "B", "C"] }, { rack: ["D", "E"] }]
  };
  const next = {
    currentPlayer: 1, bag: ["A", "B"],
    players: [{ rack: ["A", "X", "C"] }, { rack: ["D", "E"] }]
  };
  assert.deepEqual(rackArrivals(previous, next), [[1], []]);
});
