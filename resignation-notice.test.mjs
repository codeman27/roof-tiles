import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./app.js", import.meta.url), "utf8");
const start = source.indexOf("function showScreen(");
const end = source.indexOf("\n}", start);
assert.ok(start >= 0 && end > start, "showScreen must be present");
const showScreenSource = source.slice(start, end + "\n}".length);

function navigate({ activeScreen, name, navigation = {} }) {
  const calls = [];
  const context = {
    accountRequired: false,
    activeScreen,
    navigation,
    onlineNotice: "You resigned. Friend has been told they won.",
    onlineListKey: "cached-key",
    saveNavigation: (target, state, mode) => calls.push(["saveNavigation", target, mode]),
    hideLetters: () => calls.push(["hideLetters"]),
    scheduleOnlineGames: () => calls.push(["scheduleOnlineGames"]),
    updateMenu: () => calls.push(["updateMenu"]),
    updateBoardChatButton: () => calls.push(["updateBoardChatButton"]),
    $: () => ({ hidden: false, focus() {} }),
    document: {
      body: { classList: { toggle() {}, contains: () => false } },
      querySelectorAll: () => [],
      querySelector: () => ({ focus() {} })
    }
  };
  vm.runInNewContext(showScreenSource, context);
  context.showScreen(name);
  return { context, calls };
}

test("leaving Your games clears the one-shot resignation notice", () => {
  const { context, calls } = navigate({ activeScreen: "games", name: "home" });
  assert.equal(context.onlineNotice, "");
  assert.equal(context.onlineListKey, "");
  assert.equal(context.activeScreen, "home");
  assert.ok(calls.some(([call]) => call === "scheduleOnlineGames"), "status line must refresh after clearing");
});

test("staying on Your games keeps the notice", () => {
  const { context } = navigate({ activeScreen: "games", name: "games" });
  assert.equal(context.onlineNotice, "You resigned. Friend has been told they won.");
  assert.equal(context.onlineListKey, "cached-key");
});

test("navigating within other screens keeps the notice", () => {
  const { context } = navigate({ activeScreen: "friends", name: "games" });
  assert.equal(context.onlineNotice, "You resigned. Friend has been told they won.");
});

const resignStart = source.indexOf('$("resign-confirm").addEventListener("click", async () => {');
const resignEnd = source.indexOf("\n});", resignStart);
assert.ok(resignStart >= 0 && resignEnd > resignStart, "resign-confirm handler must be present");
const resignHandlerSource = source.slice(resignStart, resignEnd + "\n});".length);

function runResignHandler({ activeScreen, sent = true, resignPromise }) {
  let handler;
  const context = {
    activeScreen,
    onlineNotice: "",
    onlineBusy: new Set(),
    messageSent: () => sent,
    scheduleOnlineGames: () => {},
    onlineAction: () => {}
  };
  // The handler checks target.service !== gameService; both must be the same object.
  const gameService = { resign: resignPromise ?? (async () => ({ item: {} })) };
  context.gameService = gameService;
  context.resignTarget = { id: "game-1", head: "head-1", name: "Friend", service: gameService };
  // Capture the click handler registered via addEventListener on the $() stub.
  context.$ = (id) => {
    if (id === "resign-confirm") {
      return {
        disabled: false,
        addEventListener: (_event, fn) => { handler = fn; },
        classList: { add() {}, remove() {} }
      };
    }
    return { hidden: true, textContent: "", classList: { add() {}, remove() {} }, close() {} };
  };
  vm.runInNewContext(resignHandlerSource, context);
  return { context, handler };
}

test("resign notice is not restored after navigating away mid-request", async () => {
  // Simulate: user confirms, navigates away while the request is pending,
  // then the request completes. The handler must not re-set the notice.
  let resolveResign;
  const resignPromise = new Promise(resolve => { resolveResign = resolve; });
  const { context, handler } = runResignHandler({
    activeScreen: "home", // already navigated away before completion
    resignPromise
  });
  const pending = handler();
  resolveResign({ item: {} });
  await pending;
  assert.equal(context.onlineNotice, "");
});

test("resign notice is set when the user is still on Your games", async () => {
  const { context, handler } = runResignHandler({ activeScreen: "games" });
  await handler();
  // The handler reads activeScreen from the vm context; confirm it was "games"
  // at the time the notice was assigned.
  assert.equal(context.activeScreen, "games");
  assert.equal(context.onlineNotice, "You resigned. Friend has been told they won.");
});

test("the games list cache key includes the notice so the status line refreshes", () => {
  const keyStart = source.indexOf("const key = JSON.stringify({ games: result.games");
  assert.ok(keyStart >= 0, "renderOnlineGames cache key must be present");
  const keySource = source.slice(keyStart, source.indexOf("});", keyStart));
  assert.match(keySource, /notice: onlineNotice/);
});