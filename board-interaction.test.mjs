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
    getPoints: () => ({ A: 1 }),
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
    getPoints: () => ({ C: 3, A: 1, T: 1 }),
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

const playerPlaysStart = source.indexOf("function playerWordPlays(");
const playerPlaysEnd = source.indexOf("\nfunction render()", playerPlaysStart);
assert.ok(playerPlaysStart >= 0 && playerPlaysEnd > playerPlaysStart, "player play history helpers must be present");
const playerPlaysSource = source.slice(playerPlaysStart, playerPlaysEnd);

test("playerWordPlays lists each player's past word plays newest-first, skipping passes and exchanges", () => {
  const onlineGame = {
    id: "g1",
    players: ["alice-key", "bob-key"],
    turns: [
      { author: "alice-key", body: { turnNumber: 1, turn: { transcript: { action: "play" }, state: { players: [{ lastPlay: { words: ["CAT"], score: 10 } }, {}] } } } },
      { author: "bob-key", body: { turnNumber: 2, turn: { transcript: { action: "pass" }, state: { players: [{ lastPlay: { words: ["CAT"], score: 10 } }, {}] } } } },
      { author: "alice-key", body: { turnNumber: 3, turn: { transcript: { action: "exchange" }, state: { players: [{ lastPlay: { words: ["CAT"], score: 10 } }, {}] } } } },
      { author: "bob-key", body: { turnNumber: 4, turn: { transcript: { action: "play" }, state: { players: [{ lastPlay: { words: ["CAT"], score: 10 } }, { lastPlay: { words: ["BOAT", "AT"], score: 18 } }] } } } },
      { author: "alice-key", body: { turnNumber: 5, turn: { transcript: { action: "play" }, state: { players: [{ lastPlay: { words: ["QUIZ"], score: 44 } }, { lastPlay: { words: ["BOAT", "AT"], score: 18 } }] } } } }
    ]
  };
  const ctx = vm.createContext({
    state: { players: [{ name: "Alice" }, { name: "Bob" }] },
    onlineGame,
    selectedGameId: null,
    localPlayHistory: new Map(),
    $: () => null,
    document: { addEventListener() {} }
  });
  vm.runInContext(playerPlaysSource, ctx);

  const playsOf = index => JSON.parse(JSON.stringify(vm.runInContext(`playerWordPlays(${index})`, ctx)));

  assert.deepEqual(playsOf(0), [
    { turn: 5, words: ["QUIZ"], score: 44 },
    { turn: 1, words: ["CAT"], score: 10 }
  ]);
  assert.deepEqual(playsOf(1), [
    { turn: 4, words: ["BOAT", "AT"], score: 18 }
  ]);

  // Local games read from localPlayHistory in newest-first order.
  ctx.onlineGame = null;
  ctx.selectedGameId = 7;
  ctx.localPlayHistory.set(7, [
    [{ turn: 1, words: ["BLOOM"], score: 22 }, { turn: 3, words: ["TILE"], score: 12 }],
    []
  ]);
  assert.deepEqual(playsOf(0), [
    { turn: 3, words: ["TILE"], score: 12 },
    { turn: 1, words: ["BLOOM"], score: 22 }
  ]);
  assert.deepEqual(playsOf(1), []);
});

test("player plays popover toggles, switches players, drag-scrolls, and closes on outside click or Escape", () => {
  class FakeElement {
    constructor(tag = "div", id = "") {
      this.tagName = tag;
      this.id = id;
      this.hidden = false;
      this.textContent = "";
      this.children = [];
      this.dataset = {};
      this.attrs = new Map();
      this.listeners = new Map();
      this.classes = new Set();
      this.scrollTop = 0;
      this.scrollHeight = 400;
      this.clientHeight = 160;
      this.focused = false;
      this.classList = {
        add: name => this.classes.add(name),
        remove: name => this.classes.delete(name),
        toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name),
        contains: name => this.classes.has(name)
      };
    }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    getAttribute(name) { return this.attrs.get(name) ?? null; }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    replaceChildren(...items) { this.children = [...items]; }
    append(...items) { this.children.push(...items); }
    contains(target) { return target === this || this.children.some(child => child.contains?.(target)); }
    closest(selector) { return selector === ".player-score" && this.classes.has("player-score") ? this : null; }
    focus() { this.focused = true; }
  }

  const popover = new FakeElement("div", "player-plays-popover");
  popover.hidden = true;
  const header = new FakeElement("div", "player-plays-header");
  const avatar = new FakeElement("span", "player-plays-avatar");
  const heading = new FakeElement("strong", "player-plays-heading");
  const meta = new FakeElement("small", "player-plays-meta");
  const list = new FakeElement("ol", "player-plays-list");
  const empty = new FakeElement("p", "player-plays-empty");
  popover.append(header, list, empty);

  const card0 = new FakeElement("button");
  card0.classes.add("player-score");
  card0.dataset.playerIndex = "0";
  const card1 = new FakeElement("button");
  card1.classes.add("player-score");
  card1.dataset.playerIndex = "1";
  const scores = new FakeElement("div", "player-scores");
  scores.append(card0, card1);
  scores.querySelectorAll = () => [card0, card1];
  scores.querySelector = sel => sel.includes('"0"') ? card0 : card1;

  const outsideEl = new FakeElement("button");
  const docListeners = new Map();
  const elements = {
    "player-plays-popover": popover,
    "player-plays-header": header,
    "player-plays-avatar": avatar,
    "player-plays-heading": heading,
    "player-plays-meta": meta,
    "player-plays-list": list,
    "player-plays-empty": empty,
    "player-scores": scores
  };

  const ctx = vm.createContext({
    Element: FakeElement,
    $: id => elements[id] ?? null,
    document: {
      createElement: tag => new FakeElement(tag),
      addEventListener(type, fn) { docListeners.set(type, fn); }
    },
    setTimeout: fn => fn(),
    state: { players: [{ name: "Sam", score: 34 }, { name: "Rose", score: 18 }] },
    onlineGame: {
      id: "g1",
      players: ["sam", "rose"],
      turns: [
        { author: "sam", body: { turnNumber: 1, turn: { transcript: { action: "play" }, state: { players: [{ lastPlay: { words: ["BLOOM"], score: 22 } }, {}] } } } },
        { author: "rose", body: { turnNumber: 2, turn: { transcript: { action: "play" }, state: { players: [{}, { lastPlay: { words: ["MOSS"], score: 18 } }] } } } },
        { author: "sam", body: { turnNumber: 3, turn: { transcript: { action: "play" }, state: { players: [{ lastPlay: { words: ["TILE"], score: 12 } }, {}] } } } }
      ]
    },
    selectedGameId: null,
    localPlayHistory: new Map(),
    openPlayerPlaysIndex: null,
    openPlayerPlaysGameKey: null,
    playsListDrag: null,
    playsListDragged: false,
    expandedPlayTurn: null,
    suppressNextDismissClick: false,
    localPlayerIndex: () => 0,
    boardMotionKey: () => "g1",
    initial: name => name[0]
  });
  vm.runInContext(playerPlaysSource, ctx);

  // Open player 0's plays
  vm.runInContext("togglePlayerPlays(0)", ctx);
  assert.equal(popover.hidden, false);
  assert.equal(heading.textContent, "Sam");
  assert.equal(meta.textContent, "2 plays");
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].children[0].textContent, "TILE");
  assert.equal(list.children[0].children[1].textContent, "+12");
  assert.equal(popover.classes.has("align-end"), false);
  assert.equal(card0.getAttribute("aria-expanded"), "true");

  // Mouse drag-to-scroll updates scrollTop without closing
  list.listeners.get("pointerdown")({ pointerType: "mouse", button: 0, pointerId: 1, clientY: 200 });
  list.listeners.get("pointermove")({ pointerId: 1, clientY: 140 });
  assert.equal(list.scrollTop, 60);
  list.listeners.get("pointerup")({ pointerId: 1 });
  assert.equal(popover.hidden, false);

  // Switching to opponent updates popover and aligns to end
  vm.runInContext("togglePlayerPlays(1)", ctx);
  assert.equal(popover.hidden, false);
  assert.equal(heading.textContent, "Rose");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[0].textContent, "MOSS");
  assert.equal(list.children[0].children[1].textContent, "+18");
  assert.equal(popover.classes.has("align-end"), true);
  assert.equal(card1.getAttribute("aria-expanded"), "true");
  assert.equal(card0.getAttribute("aria-expanded"), "false");

  // Clicking outside closes the popover and suppresses the stray click
  let stopped = false;
  docListeners.get("pointerdown")({ target: outsideEl, stopPropagation() { stopped = true; } });
  assert.equal(popover.hidden, true);
  assert.equal(stopped, true);
  assert.equal(card1.getAttribute("aria-expanded"), "false");

  // Escape closes and returns focus to the open player card
  vm.runInContext("togglePlayerPlays(0)", ctx);
  assert.equal(popover.hidden, false);
  docListeners.get("keydown")({ key: "Escape" });
  assert.equal(popover.hidden, true);
  assert.equal(card0.focused, true);
});


test("a play's scoring steps spell out letter and word multipliers", () => {
  const steps = word => {
    const ctx = vm.createContext({ $: () => null, document: { addEventListener() {} }, word });
    vm.runInContext(playerPlaysSource, ctx);
    return [...vm.runInContext("wordScoreSteps(word)", ctx)];
  };
  const tiles = [{ points: 3, multiplier: 1 }, { points: 1, multiplier: 2 }, { points: 0, multiplier: 1 }];
  assert.deepEqual(steps({ tiles, sum: 5, wordMultipliers: [], score: 5 }), ["3 + 1×2 + 0 = 5"]);
  assert.deepEqual(steps({ tiles, sum: 5, wordMultipliers: [2, 3], score: 30 }),
    ["3 + 1×2 + 0 = 5", "Double word and Triple word: 5 × 2 × 3 = 30"]);
});

const shuffleStart = source.indexOf("function shuffleRackOrder(");
const shuffleEnd = source.indexOf("\nfunction movableRackIndices(", shuffleStart);
assert.ok(shuffleStart >= 0 && shuffleEnd > shuffleStart, "shuffleRackOrder helper must be present");
const shuffleRackOrder = vm.runInThisContext(`(${source.slice(shuffleStart, shuffleEnd)})`);

test("shuffling visibly rearranges loose letters without losing or moving placed ones", () => {
  const order = [0, 1, 2, 3, 4, 5, 6];
  const letters = ["A", "A", "B", "C", "?", "D", "E"];
  for (let run = 0; run < 200; run++) {
    const next = shuffleRackOrder(order, letters, [0, 1, 3, 4, 6]);
    assert.deepEqual([...next].sort(), order);
    assert.equal(next[2], 2);
    assert.equal(next[5], 5);
    assert.notEqual(next.map(index => letters[index]).join(""), letters.join(""));
  }
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6]);
});

test("shuffling leaves identical or single letters alone", () => {
  const order = [0, 1, 2, 3, 4, 5, 6];
  assert.deepEqual(shuffleRackOrder(order, ["A", "A", "A"], [0, 1, 2]), order);
  assert.deepEqual(shuffleRackOrder(order, ["A", "B"], [1]), order);
});

const ownPlayStart = source.indexOf("function celebrateOwnPlay(");
const ownPlayEnd = source.indexOf("\n// Warm sparks drift up", ownPlayStart);
assert.ok(ownPlayStart >= 0 && ownPlayEnd > ownPlayStart, "celebrateOwnPlay helper must be present");

test("only the player's own scoring plays are celebrated", () => {
  const celebrated = ({ author = "me", action = "play", score = 32, screen = "board" }) => {
    const calls = [];
    vm.runInNewContext(`${source.slice(ownPlayStart, ownPlayEnd)}\ncelebrateOwnPlay([0])`, {
      onlineGame: { turns: [{ author, body: { turn: { transcript: { action } } } }] },
      gameService: { friends: { owner: "me" } },
      state: { players: [{ lastPlay: { score } }] },
      activeScreen: screen,
      document: { hidden: false },
      localPlayerIndex: () => 0,
      boardMotionKey: () => "g1",
      motionAllowed: () => true,
      PLAYED_TILE_MS: 360,
      celebrationLevel: value => value >= 15 ? 1 : 0,
      celebrate: (level, options) => calls.push(options.score),
      setTimeout: callback => callback(),
      $: () => ({ children: [{ getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) }] })
    });
    return calls;
  };
  assert.deepEqual(celebrated({}), [32]);
  assert.deepEqual(celebrated({ author: "friend" }), []);
  assert.deepEqual(celebrated({ action: "exchange" }), []);
  assert.deepEqual(celebrated({ score: 9 }), []);
  assert.deepEqual(celebrated({ screen: "home" }), []);
});
