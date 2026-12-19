import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./app.js", import.meta.url), "utf8");
const start = source.indexOf('$("board").addEventListener("click", event => {');
const end = source.indexOf("\n});", start);
assert.ok(start >= 0 && end > start, "board click handler must be present");
const handlerSource = source.slice(start, end + "\n});".length);

function clickBoard({ played = false, locked = false, over = false, canEdit = true, draft = false, hasTabZero = true }) {
  const calls = [];
  const cell = { dataset: { index: "1" }, tabIndex: -1 };
  const previous = hasTabZero ? { tabIndex: 0 } : null;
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

test("played tiles open word lookup for active, inactive, locked, and finished games", () => {
  assert.deepEqual(clickBoard({ played: true, locked: false, canEdit: true }), [["lookup", 1]]);
  assert.deepEqual(clickBoard({ played: true, locked: false, canEdit: false }), [["lookup", 1]]);
  assert.deepEqual(clickBoard({ played: true, locked: true, canEdit: false }), [["lookup", 1]]);
  assert.deepEqual(clickBoard({ played: true, locked: true, over: true }), [["lookup", 1]]);
  assert.deepEqual(clickBoard({ played: true, hasTabZero: false }), [["lookup", 1]]);
});

const renderBoardStart = source.indexOf("function renderBoard(");
const renderBoardEnd = source.indexOf("\n// Animate from the previous", renderBoardStart);
assert.ok(renderBoardStart >= 0 && renderBoardEnd > renderBoardStart, "renderBoard helper must be present");
const renderBoardSource = source.slice(renderBoardStart, renderBoardEnd);

test("renderBoard explicitly sets tabindex=0 on the focused newly created button cell", () => {
  const created = [];
  const makeButton = () => {
    const attrs = new Map();
    let tabIndex = 0; // HTMLButtonElement defaults to tabIndex 0 without a tabindex attribute
    const btn = {
      dataset: {},
      className: "",
      classList: { remove() {} },
      setAttribute(name, value) { attrs.set(name, String(value)); },
      removeAttribute(name) { attrs.delete(name); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      append() {},
      get tabIndex() { return tabIndex; },
      set tabIndex(value) { tabIndex = value; attrs.set("tabindex", String(value)); }
    };
    created.push(btn);
    return btn;
  };
  const board = {
    dataset: {},
    style: { setProperty() {} },
    setAttribute() {},
    children: [],
    replaceChildren(frag) { this.children = frag.items; },
    getBoundingClientRect() { return { width: 0 }; }
  };
  const context = {
    $: id => id === "board" ? board : null,
    document: {
      createElement: tag => tag === "button" ? makeButton() : { textContent: "" },
      createDocumentFragment: () => ({ items: [], append(item) { this.items.push(item); } })
    },
    clearTileFlights: () => {},
    cancelTileDrag: () => {},
    getBoardSize: () => 2,
    getPremiums: () => Array.from({ length: 4 }, () => ({ word: 1, letter: 1, label: "" })),
    boardMotionKey: () => "g1",
    state: { board: [null, { letter: "A", blank: false }, null, null], players: [{ rack: [] }], currentPlayer: 0 },
    focusedCell: 1,
    placements: [],
    POINTS: { A: 1 },
    lastPlayedTurn: () => null,
    animatePlayedTiles: () => {},
    animateLastPlayCallout: () => {},
    animateZoom: () => {},
    boardViewport: { classList: { contains: () => false, toggle: () => {} } }
  };
  vm.runInNewContext(`${renderBoardSource}\nrenderBoard()`, context);
  assert.equal(created[1].getAttribute("tabindex"), "0");
  assert.equal(created[0].getAttribute("tabindex"), "-1");
});

const lastPlayStart = source.indexOf("function lastPlayedTurn(");
const lastPlayEnd = source.indexOf("\nfunction animatePlayedTiles(", lastPlayStart);
assert.ok(lastPlayStart >= 0 && lastPlayEnd > lastPlayStart, "lastPlayedTurn helper must be present");
const lastPlaySource = source.slice(lastPlayStart, lastPlayEnd);

const calloutStart = source.indexOf("function animateLastPlayCallout(");
const calloutEnd = source.indexOf("\n// Warm sparks drift up", calloutStart);
assert.ok(calloutStart >= 0 && calloutEnd > calloutStart, "animateLastPlayCallout helper must be present");
const calloutSource = source.slice(calloutStart, calloutEnd);

test("lastPlayedTurn resolves sorted placements for the latest play and flags opponent plays", () => {
  const board = [null, { letter: "A" }, { letter: "T" }, null];
  const resolve = (onlineGame, owner = "me") => {
    const result = vm.runInNewContext(`${lastPlaySource}\nlastPlayedTurn()`, {
      state: { board },
      onlineGame,
      gameService: { friends: { owner } },
      localLastPlay: null,
      selectedGameId: null
    });
    return result ? { key: result.key, indices: [...result.indices], byOpponent: result.byOpponent } : result;
  };

  const opponentPlay = {
    id: "g1",
    turns: [{
      id: "t1",
      author: "friend",
      body: { turn: { transcript: { action: "play", placements: [{ index: 2 }, { index: 1 }] } } }
    }]
  };
  assert.deepEqual(resolve(opponentPlay), { key: "g1:t1", indices: [1, 2], byOpponent: true });

  const ownPlay = { ...opponentPlay, turns: [{ ...opponentPlay.turns[0], author: "me" }] };
  assert.deepEqual(resolve(ownPlay), { key: "g1:t1", indices: [1, 2], byOpponent: false });

  const afterPass = {
    id: "g1",
    turns: [
      opponentPlay.turns[0],
      { id: "t2", author: "friend", body: { turn: { transcript: { action: "pass" } } } }
    ]
  };
  assert.equal(resolve(afterPass), null);

  const afterResign = { ...opponentPlay, resignation: { players: ["friend"], ids: ["r1"] } };
  assert.deepEqual(resolve(afterResign), { key: "g1:t1", indices: [1, 2], byOpponent: false });
});

test("renderBoard marks only the last played non-draft tiles with last-play class and label", () => {
  const created = [];
  const makeButton = () => {
    const attrs = new Map();
    let tabIndex = 0;
    const btn = {
      dataset: {},
      className: "",
      classList: { remove() {} },
      setAttribute(name, value) { attrs.set(name, String(value)); },
      removeAttribute(name) { attrs.delete(name); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      append() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
      get tabIndex() { return tabIndex; },
      set tabIndex(value) { tabIndex = value; attrs.set("tabindex", String(value)); }
    };
    created.push(btn);
    return btn;
  };
  const board = {
    dataset: {},
    style: { setProperty() {} },
    setAttribute() {},
    children: [],
    replaceChildren(frag) { this.children = frag.items; },
    getBoundingClientRect() { return { width: 0 }; }
  };
  const context = {
    $: id => id === "board" ? board : null,
    document: {
      createElement: tag => tag === "button" ? makeButton() : { textContent: "" },
      createDocumentFragment: () => ({ items: [], append(item) { this.items.push(item); } })
    },
    clearTileFlights: () => {},
    cancelTileDrag: () => {},
    getBoardSize: () => 2,
    getPremiums: () => Array.from({ length: 4 }, () => ({ word: 1, letter: 1, label: "" })),
    boardMotionKey: () => "g1",
    state: {
      board: [{ letter: "C", blank: false }, { letter: "A", blank: false }, null, null],
      players: [{ rack: ["T"] }],
      currentPlayer: 0
    },
    focusedCell: 0,
    placements: [{ index: 2, rackIndex: 0, letter: "T" }],
    POINTS: { C: 3, A: 1, T: 1 },
    lastPlayedTurn: () => ({ key: "g1:t1", indices: [1], byOpponent: true }),
    animatePlayedTiles: () => {},
    animateLastPlayCallout: () => {},
    animateZoom: () => {},
    boardViewport: { classList: { contains: () => false, toggle: () => {} }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }), scrollLeft: 0, scrollTop: 0 }
  };
  vm.runInNewContext(`${renderBoardSource}\nrenderBoard()`, context);
  assert.equal(created[0].className.includes("last-play"), false);
  assert.equal(created[1].className.includes("last-play"), true);
  assert.match(created[1].getAttribute("aria-label"), /last played/);
  assert.equal(created[2].className.includes("last-play"), false);
});

test("animateLastPlayCallout animates opponent play once when board is visible and ready", () => {
  const animations = [];
  const makeCell = index => {
    const classes = new Set();
    return {
      index,
      classes,
      classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
      animate(keyframes, options) {
        const listeners = {};
        const anim = {
          index, keyframes, options, currentTime: 0,
          addEventListener(type, fn) { listeners[type] = fn; },
          finish() { listeners.finish?.(); }
        };
        animations.push(anim);
        return anim;
      }
    };
  };
  const board = { children: [makeCell(0), makeCell(1), makeCell(2), makeCell(3)] };
  let now = 1000;
  const ctx = vm.createContext({
    board,
    state: { board: [null, { letter: "A" }, { letter: "T" }, null] },
    boardMotionKey: () => "g1",
    activeScreen: "home",
    onlineBoardLoading: true,
    onlineBoardError: "",
    document: { hidden: false },
    motionAllowed: () => true,
    performance: { now: () => now },
    LAST_PLAY_DELAY_MS: 180,
    LAST_PLAY_STAGGER_MS: 65,
    LAST_PLAY_CALLOUT_MS: 1150,
    MOTION_EASE: "ease",
    boardLastPlayReveal: null,
    lastPlayCalloutKey: null,
    lastPlay: { key: "g1:t1", indices: [1, 2], byOpponent: true }
  });
  vm.runInContext(calloutSource, ctx);

  // Should not trigger while off-board or loading.
  vm.runInContext("animateLastPlayCallout(board, lastPlay)", ctx);
  assert.equal(animations.length, 0);

  // Once visible and loaded, should trigger staggered grow/shrink callout on each placed tile.
  ctx.activeScreen = "board";
  ctx.onlineBoardLoading = false;
  vm.runInContext("animateLastPlayCallout(board, lastPlay)", ctx);
  assert.equal(animations.length, 2);
  assert.equal(animations[0].index, 1);
  assert.equal(animations[1].index, 2);
  assert.equal(animations[0].options.delay, 180);
  assert.equal(animations[1].options.delay, 245);
  assert.equal(board.children[1].classes.has("last-play-callout"), true);

  // Re-rendering for the same turn should not re-animate the same cells.
  now += 50;
  vm.runInContext("animateLastPlayCallout(board, lastPlay)", ctx);
  assert.equal(animations.length, 2);

  // Finishing cleans up the temporary callout z-index class.
  animations[0].finish();
  assert.equal(board.children[1].classes.has("last-play-callout"), false);

  // A new opponent turn triggers a fresh callout.
  now += 2000;
  ctx.lastPlay = { key: "g1:t2", indices: [1], byOpponent: true };
  vm.runInContext("animateLastPlayCallout(board, lastPlay)", ctx);
  assert.equal(animations.length, 3);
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

const dropTargetStart = source.indexOf("function tileDropTarget(");
const dropTargetEnd = source.indexOf("\nfunction canDropTile", dropTargetStart);
assert.ok(dropTargetStart >= 0 && dropTargetEnd > dropTargetStart, "tileDropTarget helper must be present");
const dropTargetSource = source.slice(dropTargetStart, dropTargetEnd);

test("tileDropTarget resolves shelf, visible board cells, and clips to the zoomed viewport", () => {
  const shelfEl = { id: "rack-shelf" };
  const cells = Array.from({ length: 9 }, (_, index) => ({ dataset: { index: String(index) } }));
  const geo = {
    board: { children: cells },
    shelfEl,
    size: 3,
    first: { left: 0, top: 0, width: 30, height: 30, right: 30, bottom: 30 },
    last: { left: 64, top: 64, width: 30, height: 30, right: 94, bottom: 94 },
    viewport: { left: 0, top: 0, right: 70, bottom: 70 },
    shelf: { left: 0, top: 120, right: 100, bottom: 180 },
    stepX: 32,
    stepY: 32
  };
  const resolve = (x, y) => vm.runInNewContext(`${dropTargetSource}\ntileDropTarget(x, y, geo)`, { x, y, geo });

  assert.equal(resolve(50, 150), shelfEl);
  assert.equal(resolve(15, 15), cells[0]);
  assert.equal(resolve(47, 47), cells[4]);
  assert.equal(resolve(85, 85), null, "cells clipped outside the zoomed viewport must not match");
  assert.equal(resolve(50, 105), null, "gap between board and shelf must return null");
});
