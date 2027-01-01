import { BOARD_SIZE, FRESH_TILES_PER_GAME, getPoints, getBoardSize, getPremiums, getFreshTilesRemaining, createGame, evaluateMove, explainPlay, playMove, passTurn, exchangeTiles, redrawTiles, isValidState, wordsAt } from "./engine.mjs";
import { findDefinitions, findWiktionaryDefinitions } from "./definitions.mjs";
import { checkRelay } from "./relay-check.mjs";
import { PROFILE_KEY, PROFILE_RELAYS, readProfile, registerProfile, normalizeFriendCode, findFriend, publicKeyCode, verifyFriendKey } from "./identity.mjs";
import { FriendService } from "./friend-service.mjs";
import { GameService } from "./game-service.mjs";
import { DICTIONARY_FILES, DICTIONARY_HASH, hashDictionary } from "./game-history.mjs";
import { messageSent, readOutbox } from "./outbox.mjs";
import { readMessages } from "./inbox.mjs";
import { openMessage, privateKeyBytes } from "./messaging.mjs";
import { countUnread, deriveChats, markThreadSeen, normalizeChatText, readChatSeen, threadKey } from "./chat.mjs";
import { statsForGames, summarizeGame } from "./stats.mjs";
import { readSummaries, saveSummaries } from "./stats-store.mjs";
import { decryptBackup, encryptBackup, snapshotAccountSafely } from "./backup.mjs";
import { deleteAccountWithSession, openAccountSession, restoreWithSession } from "./account-session.mjs";
import QRCode from "qrcode";
import { PAIRING_KIND, createPairingOffer, createPairingJoin, pairingTranscript, createPairingApproval, openPairingApproval } from "./pairing.mjs";
import { NOTIFICATION_PREFERENCE, notificationForMessage } from "./notifications.mjs";
import { HINTS_PER_GAME, hintStatus, readHints, recordAttempt, useHint } from "./hints.mjs";
import { TRIES_PER_TURN, previewPlay, readMisses, submitPlay, tryPrompt } from "./hardcore.mjs";
import { MAX_STARS, rateScore, surveyPlays } from "./ratings.mjs";
import { celebrate, celebrationLevel, stopCelebration } from "./celebration.mjs";

const $ = id => document.getElementById(id);
const boardViewport = document.querySelector(".board-viewport");
function isTextInput(element) {
  if (!element) return false;
  if (element.tagName === "TEXTAREA") return true;
  if (element.tagName !== "INPUT") return false;
  return !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"].includes(element.type);
}
let lastViewportHeight = 0;
let lastViewportOffsetTop = -1;
let viewportScrollFrame = 0;
let chatStickToBottom = true;
let chatScrollFrame = 0;
function keepFocusedInputVisible() {
  const active = document.activeElement;
  if (!isTextInput(active)) return;
  if (active.closest("#chat-dialog")) {
    if (chatStickToBottom) scrollChatToBottom();
    return;
  }
  cancelAnimationFrame(viewportScrollFrame);
  viewportScrollFrame = requestAnimationFrame(() => {
    viewportScrollFrame = 0;
    if (document.activeElement !== active) return;
    active.scrollIntoView({ block: "center", inline: "nearest" });
    const screen = active.closest(".screen");
    const submit = active.closest("form")?.querySelector('button[type="submit"], button:not([type])');
    if (screen && submit) {
      const screenRect = screen.getBoundingClientRect();
      const submitRect = submit.getBoundingClientRect();
      const inputRect = active.getBoundingClientRect();
      const overflow = submitRect.bottom - screenRect.bottom;
      if (overflow > 0 && inputRect.top - (overflow + 8) >= screenRect.top + 8) {
        screen.scrollTop += overflow + 8;
      }
    }
  });
}
function resizeApp() {
  const viewport = window.visualViewport;
  if (viewport && viewport.scale !== 1) return;
  const height = Math.round(viewport?.height ?? window.innerHeight);
  const offsetTop = Math.max(0, Math.round(viewport?.offsetTop ?? 0));
  const active = document.activeElement;
  const keyboardOpen = isTextInput(active) && Boolean(viewport && window.innerHeight - height > 100);
  const heightChanged = height !== lastViewportHeight;
  if (heightChanged) {
    lastViewportHeight = height;
    document.documentElement.style.setProperty("--app-height", `${height}px`);
    if (isTextInput(active)) keepFocusedInputVisible();
  }
  if (offsetTop !== lastViewportOffsetTop) {
    lastViewportOffsetTop = offsetTop;
    document.documentElement.style.setProperty("--app-offset-top", `${offsetTop}px`);
  }
  document.body.classList.toggle("keyboard-open", keyboardOpen);
  if (heightChanged && $("chat-dialog")?.open && chatStickToBottom) {
    scrollChatToBottom();
  }
}
resizeApp();
window.addEventListener("resize", resizeApp);
window.addEventListener("pageshow", resizeApp);
window.visualViewport?.addEventListener("resize", resizeApp);
window.visualViewport?.addEventListener("scroll", resizeApp);
document.addEventListener("focusin", event => {
  if (!isTextInput(event.target)) return;
  resizeApp();
  keepFocusedInputVisible();
});
document.addEventListener("focusout", event => {
  if (!isTextInput(event.target) && !document.body.classList.contains("keyboard-open")) return;
  requestAnimationFrame(resizeApp);
});
document.addEventListener("gesturestart", event => event.preventDefault(), { passive: false });

const SAVE_KEY = "wordwell-local-v1";
const STARTUP_KEY = "roof-tiles-startup-v1";
let bootSnapshot = window.__roofTilesBoot?.screen === "home" ? window.__roofTilesBoot.snapshot : null;
let state = null;
let games = [];
let selectedGameId = null;
let onlineGame = null;
let onlineReady = false;
let onlineBoardVersion = 0;
let onlineBoardLoading = false;
let onlineBoardError = "";
let onlineBoardNotice = "";
let onlineBoardNoticeTimer = null;
let onlineDraftHash = null;
let saveBlocked = false;
let dictionary = null;
let dictionaries = new Map();
let playSurvey = null;
let definitions = null;
let wiktionaryDefinitions = null;
let definitionRequest = 0;
let locked = true;
let placements = [];
let selected = null;
let exchanging = false;
let exchangeSelection = new Set();
let rackOrder = [0, 1, 2, 3, 4, 5, 6];
let rackOrderKey = "";
let activeScreen = bootSnapshot ? "home" : "onboarding";
let accountRequired = !bootSnapshot;
let startupSettled = false;
let startupAccountSettled = false;
let dictionarySettled = false;
let localGamesSettled = false;
let localGamesLoaded = false;
const navigationSession = `${Date.now()}-${Math.random()}`;
let navigation = { session: navigationSession, screen: activeScreen, dialog: null, depth: 0 };
let navigationVersion = 0;
const navigationDialogs = new Set([
  "game-menu-dialog", "about-dialog", "dictionary-dialog", "rules-dialog", "delete-account-dialog",
  "invite-dialog", "backup-dialog", "restore-dialog", "device-link-dialog"
]);
history.replaceState({ ...history.state, roofTilesNavigation: navigation }, "");
let focusedCell = Math.floor(BOARD_SIZE * BOARD_SIZE / 2);
let blankTarget = null;
let confirmAction = null;
let rulesPage = 0;
let tileDrag = null;
let boardPan = null;
let suppressTileClick = false;
let suppressBoardClick = false;
let pendingDraws = [0, 0];
let drawTimer = null;
const seenInitialDraws = new Set();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const MOTION_EASE = "cubic-bezier(.2, .8, .2, 1)";
const TILE_MOTION_MS = 280;
const BOARD_ZOOM_MS = TILE_MOTION_MS;
const DRAW_INTERVAL_MS = 120;
const PLAYED_TILE_MS = 360;
const GLINT_DELAY_MS = 180;
const GLINT_MS = 850;
const LAST_PLAY_DELAY_MS = 180;
const LAST_PLAY_STAGGER_MS = 65;
const LAST_PLAY_CALLOUT_MS = 1150;
const SCORE_GAIN_MS = 1300;
const tileFlights = new Set();
let boardSnapshot = null;
let boardArrivals = null;
let localLastPlay = null;
const localPlayHistory = new Map();
let openPlayerPlaysIndex = null;
let openPlayerPlaysGameKey = null;
let playsListDrag = null;
let playsListDragged = false;
let expandedPlayTurn = null;
let suppressNextDismissClick = false;
let boardLastPlayReveal = null;
let lastPlayCalloutKey = null;
let scoreMemory = null;
let moveBadgeKey = "";
let activeChat = null;
let chatNotice = "";
let renderedChatKey = null;
const renderedChatRows = new Map();
const renderedChatDividers = new Map();
let chatUnreadBelow = 0;
let latestOnlineGames = [];
let notificationError = "";
let notificationBusy = false;

function motionAllowed() {
  return !reducedMotion.matches && typeof Element.prototype.animate === "function";
}

function tileMotionFrom(element) {
  if (!element?.isConnected) return null;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const style = getComputedStyle(element);
  return { rect, fontSize: style.fontSize, borderRadius: style.borderRadius };
}

function clearTileFlights() {
  for (const animation of [...tileFlights]) animation.cancel();
}

function settleTile(target, delay = 0) {
  if (!target || !motionAllowed()) return;
  target.animate([
    { scale: "1.08" },
    { scale: "1" }
  ], { duration: 180, delay, easing: MOTION_EASE, fill: "backwards" });
}

// Move a temporary copy so tiles can travel between the rack, board, and drag layer.
function flyTile(target, from, { delay = 0 } = {}) {
  if (!target?.isConnected || !from?.rect || !motionAllowed()) return;
  const to = target.getBoundingClientRect();
  if (!to.width || !to.height) return;
  const travel = Math.hypot(from.rect.left - to.left, from.rect.top - to.top)
    + Math.abs(from.rect.width - to.width) + Math.abs(from.rect.height - to.height);
  if (travel < 3) {
    settleTile(target, delay);
    return;
  }
  const targetStyle = getComputedStyle(target);
  const flyer = target.cloneNode(true);
  flyer.querySelector(".move-badge")?.remove();
  flyer.classList.remove("tile-landing", "feedback-anchor", "tile-drop-target", "drag-origin", "tile-arriving");
  flyer.classList.add("tile-flight");
  flyer.removeAttribute("data-index");
  flyer.removeAttribute("data-rack-index");
  flyer.removeAttribute("aria-describedby");
  flyer.setAttribute("aria-hidden", "true");
  flyer.setAttribute("aria-pressed", "false");
  flyer.tabIndex = -1;
  Object.assign(flyer.style, {
    left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`,
    fontSize: targetStyle.fontSize, borderRadius: targetStyle.borderRadius
  });
  document.body.append(flyer);
  target.classList.add("tile-landing");
  const dx = from.rect.left - to.left;
  const dy = from.rect.top - to.top;
  const sx = from.rect.width / to.width;
  const sy = from.rect.height / to.height;
  const animation = flyer.animate([
    { transformOrigin: "0 0", transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
    { transformOrigin: "0 0", transform: "translate3d(0, 0, 0) scale(1, 1)" }
  ], { duration: TILE_MOTION_MS, delay, easing: MOTION_EASE, fill: "backwards" });
  tileFlights.add(animation);
  const finish = () => {
    tileFlights.delete(animation);
    flyer.remove();
    target.classList.remove("tile-landing");
  };
  animation.finished.then(finish, finish);
}

function animateRackSelection(previous, next) {
  if (!motionAllowed()) return;
  const rack = $("rack");
  if (previous !== null && previous !== next) {
    rack.querySelector(`[data-rack-index="${previous}"]`)?.animate([{ translate: "0 -4px" }, { translate: "0 0" }],
      { duration: 150, easing: MOTION_EASE });
  }
  if (next !== null && next !== previous) {
    rack.querySelector(`[data-rack-index="${next}"]`)?.animate([{ translate: "0 4px" }, { translate: "0 0" }],
      { duration: 170, easing: MOTION_EASE });
  }
}

function boardMotionKey() {
  return onlineGame?.id ?? selectedGameId ?? "local";
}

function lastPlayedTurn() {
  if (!state?.board) return null;
  if (!onlineGame) {
    if (!localLastPlay || localLastPlay.boardId !== (selectedGameId ?? "local")) return null;
    const indices = localLastPlay.indices.filter(index => index >= 0 && index < state.board.length && state.board[index]);
    return indices.length ? { key: localLastPlay.key, indices, byOpponent: true } : null;
  }
  const turn = onlineGame.turns?.at(-1);
  const transcript = turn?.body?.turn?.transcript;
  if (transcript?.action !== "play" || !Array.isArray(transcript.placements)) return null;
  const indices = [...new Set(transcript.placements
    .map(tile => tile?.index)
    .filter(index => Number.isInteger(index) && index >= 0 && index < state.board.length && state.board[index]))]
    .sort((a, b) => a - b);
  if (!indices.length) return null;
  const owner = gameService?.friends?.owner;
  const byOpponent = !onlineGame.resignation && Boolean(owner && turn.author && turn.author !== owner);
  return { key: `${onlineGame.id}:${turn.id}`, indices, byOpponent };
}

function animatePlayedTiles(board, lastPlay = null) {
  const key = boardMotionKey();
  const letters = state.board.map(tile => tile?.letter ?? "");
  const now = performance.now();
  if (boardSnapshot?.key === key && boardSnapshot.letters.length === letters.length) {
    const added = letters.flatMap((letter, index) => letter && !boardSnapshot.letters[index] ? [index] : []);
    const handledByCallout = Boolean(lastPlay?.byOpponent && lastPlay.key !== lastPlayCalloutKey);
    if (added.length && !handledByCallout) {
      boardArrivals = { key, start: now, indices: added };
      celebrateOwnPlay(added);
    }
  }
  boardSnapshot = { key, letters };
  if (!motionAllowed() || boardArrivals?.key !== key) return;
  const elapsed = now - boardArrivals.start;
  const stagger = Math.max(0, boardArrivals.indices.length - 1) * 55;
  if (elapsed >= Math.max(PLAYED_TILE_MS, GLINT_DELAY_MS + GLINT_MS) + stagger) {
    boardArrivals = null;
    return;
  }
  const sparked = boardArrivals.sparked;
  boardArrivals.sparked = true;
  boardArrivals.indices.forEach((index, order) => {
    const cell = board.children[index];
    if (!cell || !state.board[index]) return;
    const animation = cell.animate([
      { opacity: 0, scale: "1.16" },
      { opacity: 1, scale: "1" }
    ], { duration: PLAYED_TILE_MS, delay: order * 55, easing: MOTION_EASE, fill: "backwards" });
    animation.currentTime = elapsed;
    // Re-renders rebuild the cells, so resume the glint where it left off.
    cell.classList.add("glint");
    cell.style.setProperty("--glint-delay", `${order * 55 + GLINT_DELAY_MS - elapsed}ms`);
    if (!sparked) setTimeout(() => releaseEmbers(index), Math.max(0, order * 55 + GLINT_DELAY_MS + 40 - elapsed));
  });
}

function animateLastPlayCallout(board, lastPlay) {
  const key = boardMotionKey();
  if (!lastPlay?.byOpponent) {
    if (boardLastPlayReveal?.key === key) boardLastPlayReveal = null;
    return;
  }
  if (activeScreen !== "board" || onlineBoardLoading || onlineBoardError || document.hidden) return;
  const now = performance.now();
  if (lastPlayCalloutKey !== lastPlay.key) {
    lastPlayCalloutKey = lastPlay.key;
    if (!motionAllowed()) {
      boardLastPlayReveal = null;
      return;
    }
    boardLastPlayReveal = { key, playKey: lastPlay.key, start: now, indices: lastPlay.indices, animated: new WeakSet() };
  }
  if (!motionAllowed() || boardLastPlayReveal?.key !== key || boardLastPlayReveal.playKey !== lastPlay.key) return;
  const elapsed = now - boardLastPlayReveal.start;
  const stagger = Math.max(0, boardLastPlayReveal.indices.length - 1) * LAST_PLAY_STAGGER_MS;
  if (elapsed >= LAST_PLAY_DELAY_MS + LAST_PLAY_CALLOUT_MS + stagger) {
    boardLastPlayReveal = null;
    return;
  }
  boardLastPlayReveal.indices.forEach((index, order) => {
    const cell = board.children[index];
    if (!cell || !state.board[index] || boardLastPlayReveal.animated.has(cell)) return;
    boardLastPlayReveal.animated.add(cell);
    cell.classList.add("last-play-callout");
    const animation = cell.animate([
      { transform: "scale(1)", boxShadow: "inset 0 -2px 0 #d6a965, inset 0 0 0 1.5px rgb(240 184 106 / .65), 0 0 8px -2px rgb(240 184 106 / .45)", offset: 0 },
      { transform: "scale(1.38)", boxShadow: "inset 0 -2px 0 #e0b56a, 0 0 0 2.5px #f5cd8e, 0 0 22px 4px rgb(240 184 106 / .9)", offset: 0.28 },
      { transform: "scale(0.95)", boxShadow: "inset 0 -2px 0 #d6a965, 0 0 0 1.5px var(--amber), 0 0 12px 1px rgb(240 184 106 / .55)", offset: 0.52 },
      { transform: "scale(1.18)", boxShadow: "inset 0 -2px 0 #e0b56a, 0 0 0 2px var(--amber), 0 0 16px 2px rgb(240 184 106 / .75)", offset: 0.72 },
      { transform: "scale(1)", boxShadow: "inset 0 -2px 0 #d6a965, inset 0 0 0 1.5px rgb(240 184 106 / .65), 0 0 8px -2px rgb(240 184 106 / .45)", offset: 1 }
    ], { duration: LAST_PLAY_CALLOUT_MS, delay: LAST_PLAY_DELAY_MS + order * LAST_PLAY_STAGGER_MS, easing: MOTION_EASE, fill: "backwards" });
    animation.currentTime = elapsed;
    const cleanup = () => cell.classList.remove("last-play-callout");
    animation.addEventListener("finish", cleanup, { once: true });
    animation.addEventListener("cancel", cleanup, { once: true });
  });
}

function celebrateOwnPlay(indices) {
  const turn = onlineGame?.turns?.at(-1);
  if (activeScreen !== "board" || document.hidden || !turn || turn.author !== gameService?.friends.owner
    || turn.body?.turn?.transcript?.action !== "play") return;
  const score = state.players[localPlayerIndex()].lastPlay?.score ?? 0;
  const level = celebrationLevel(score);
  if (!level) return;
  const key = boardMotionKey();
  // Wait for the tiles to land and the board to settle at its normal size.
  setTimeout(() => {
    if (activeScreen !== "board" || document.hidden || boardMotionKey() !== key) return;
    const origins = indices.map(index => $("board").children[index]?.getBoundingClientRect())
      .filter(rect => rect?.width)
      .map(rect => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }));
    celebrate(level, { origins, score, still: !motionAllowed() });
  }, motionAllowed() ? PLAYED_TILE_MS : 0);
}

// Warm sparks drift up from freshly played tiles, like embers off the lamp.
function releaseEmbers(index) {
  const cell = $("board").children[index];
  if (!cell || !motionAllowed()) return;
  const rect = cell.getBoundingClientRect();
  if (!rect.width) return;
  for (let i = 0; i < 5; i++) {
    const ember = document.createElement("span");
    ember.className = "ember";
    ember.setAttribute("aria-hidden", "true");
    ember.style.left = `${rect.left + rect.width * (.2 + Math.random() * .6)}px`;
    ember.style.top = `${rect.top + rect.height * .4}px`;
    ember.style.setProperty("--dx", `${(Math.random() - .5) * 36}px`);
    ember.style.setProperty("--dy", `${-28 - Math.random() * 42}px`);
    ember.style.animationDelay = `${Math.random() * 120}ms`;
    ember.addEventListener("animationend", () => ember.remove());
    document.body.append(ember);
  }
}

// Count the score up and float a "+N" chip; elapsed lets a re-render pick up mid-animation.
function animateScoreGain(card, score, { from, to }, elapsed) {
  const start = performance.now() - elapsed;
  const valueAt = now => {
    const t = Math.min(1, (now - start) / 700);
    return { t, value: Math.round(from + (to - from) * (1 - (1 - t) ** 3)) };
  };
  const step = now => {
    if (!score.isConnected) return;
    const { t, value } = valueAt(now);
    score.textContent = value;
    if (t < 1) requestAnimationFrame(step);
  };
  score.textContent = valueAt(performance.now()).value;
  requestAnimationFrame(step);
  if (elapsed < 550) {
    score.classList.add("score-bump");
    score.style.animationDelay = `${-elapsed}ms`;
  }
  const chip = document.createElement("span");
  chip.className = "score-gain";
  chip.setAttribute("aria-hidden", "true");
  chip.textContent = `+${to - from}`;
  chip.style.animationDelay = `${-elapsed}ms`;
  chip.addEventListener("animationend", () => chip.remove());
  card.append(chip);
}
const RULES = [
  ["Place your letters", "Tap a rack letter, then a board square, or drag it there. The board zooms in after your first letter; drag an empty area to see the rest. Drag unplayed letters to another square or back to the shelf. Tap an unplayed tile to recall it, use the undo button to recall letters one at a time, or use Recall letters to take them all back. Use the shuffle button beside your letters to rearrange them and spot new words. Your first word must cross the center star and have at least two letters."],
  ["Build on a word", "Place your new letters in one row or column, without gaps. Connect to a letter already played. Every word you make, including crossing words, is checked before you play."],
  ["Make the most of a square", "2L and 3L multiply a letter’s points. 2W and 3W multiply the word; the center is 2W. Only new tiles activate bonuses. Playing five letters from your shelf in one turn adds 10 points, six adds 20, and all seven adds 40. Blanks keep their chosen letter and always score zero."],
  ["Tile points", "1 point: A, E, I, O, R, S, T. 2 points: D, L, N, U. 3 points: G, Y. 4 points: B, F, H, P. 5 points: M, W. 6 points: C, K, V. 10 points: J, Q, X, Z. Blanks: 0. Games started before version 0.5.0 keep their original tile points and a bonus of 50 for seven letters only."],
  ["See how a word scored", "Tap a player’s score card to see their past words, then tap a word to see each tile’s points, any letter or word multipliers, and any bonus for playing five or more letters. Every tile on the board also shows its own points."],
  ["Star rating", "The stars above the board rate the word you’ve placed against every word you could play this turn with your letters. One star is below the average score available, two is average or better, and three is great: at least three quarters of the best possible score."],
  ["Pass or exchange", "Use the buttons above the board to pass or exchange letters instead of playing a word. Exchanging requires at least seven letters in the bag and uses your turn. Select letters, then confirm the exchange."],
  ["Fresh tiles", "Each player can use Fresh tiles up to three times per game, and only once per turn. Return all your letters to the bag and draw seven. Your turn continues, and returned letters might come back. At least seven tiles must be available between your rack and the bag."],
  ["Finishing a game", "When the bag is empty and someone uses their last letter, the other players’ remaining letter points are deducted and given to that player. Three rounds without points also end play, with each player’s remaining letters deducted."],
  ["Hints", "Tap Hint to see the best word you’ve tried this turn and its points; looking is free. To use a hint, choose Find a better word. It marks an empty square next to a letter on the board, and a higher-scoring word runs through it in the direction of the arrows; finding that word is up to you. You get five hints per game, at most one per turn. The better your best try, the better the hint."],
  ["Hardcore mode", "For a tougher game where you can’t keep guessing, choose Hardcore mode when you start a new game. While you place letters, you only see the potential points, not whether it’s a word. You find out when you play it. You get three tries each turn, with a warning before each one. If the third isn’t a word, your turn is skipped. Letters placed with gaps or not touching a word are still marked and don’t use a try, and neither does a word you already tried this turn. Hints and stars are off. Everyone in the game plays by the same rules."],
  ["Keep your letters private", "Going home or switching apps hides your letters and recalls unplayed placements. Online games send completed turns, not individual placements. The game data is encrypted from relays, but a technically curious opponent could inspect both racks and the bag."]
];

function reportError(message, source = "general") {
  $("app-error").textContent = message;
  $("app-error").dataset.source = source;
  $("app-error").hidden = false;
}

function readSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch {}
  pendingDraws = Array(state?.players?.length ?? 2).fill(0);
  games = [];
  selectedGameId = null;
  saveBlocked = false;
  return null;
}

function save() {
  return true;
}

function localPlayerIndex() {
  if (!state) return 0;
  if (onlineGame && gameService) {
    const index = onlineGame.players.indexOf(gameService.friends.owner);
    if (index >= 0) return index;
  }
  return state.currentPlayer;
}

function onlineIsTurn() {
  return Boolean(onlineGame && state && gameService
    && onlineGame.players[state.currentPlayer] === gameService.friends.owner);
}

function onlineCanEdit() {
  return !onlineGame || (onlineGame.status === "active" && onlineIsTurn()
    && !onlineBoardLoading && !onlineBoardError && !onlineBusy.has(`board:${onlineGame.id}`));
}

function onlineCanAct() {
  return onlineCanEdit() && (!onlineGame || onlineReady);
}

function clearDraft() {
  clearTileFlights();
  cancelTileDrag();
  cancelBoardPan();
  placements = [];
  boardViewport.classList.remove("zoomed");
  selected = null;
  exchanging = false;
  exchangeSelection.clear();
}

function hideLetters() {
  closePlayerPlays();
  clearTimeout(drawTimer);
  drawTimer = null;
  locked = true;
  clearDraft();
  confirmAction = null;
  $("confirm-dialog").close();
  $("blank-dialog").close();
  $("hint-dialog").close();
  $("word-dialog").close();
  if ($("game-menu-dialog").open) closeNavigationDialog("game-menu-dialog");
  render();
}

function saveNavigation(screen, dialog, mode = "push") {
  navigationVersion++;
  navigation = { session: navigationSession, screen, dialog, depth: navigation.depth + (mode === "push" ? 1 : 0) };
  history[mode === "push" ? "pushState" : "replaceState"]({ ...history.state, roofTilesNavigation: navigation }, "");
}

function showScreen(name, navigationMode = "push") {
  if (accountRequired && name !== "onboarding") name = "onboarding";
  else if (!accountRequired && name === "onboarding") name = "home";
  if (navigationMode !== "none" && (name !== activeScreen || navigation.dialog)) {
    saveNavigation(name, null, navigationMode);
  }
  if (activeScreen === "board" && name !== "board") {
    hideLetters();
    stopCelebration();
    lastPlayCalloutKey = null;
    boardLastPlayReveal = null;
  }
  if (activeScreen === "games" && name !== "games") {
    // One-shot notices (like the resignation confirmation) should not linger
    // after the user navigates away from Your games.
    onlineNotice = "";
    onlineListKey = "";
    scheduleOnlineGames();
  }
  activeScreen = name;
  $("screen-back").hidden = name === "home" || name === "onboarding";
  document.body.classList.toggle("board-screen", name === "board");
  document.body.classList.toggle("playing-board", name === "board" && !$("game-content").hidden);
  ["onboarding", "home", "games", "board", "friends", "profile"].forEach(screen => {
    $(`screen-${screen}`).hidden = screen !== name;
  });
  document.querySelectorAll("[data-screen]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.screen === name || (button.dataset.screen === "home" && name === "games")));
  });
  if (!document.body.classList.contains("app-opening")) document.querySelector(`#screen-${name} h1`).focus();
  updateMenu();
  updateBoardChatButton();
}

function finishStartup() {
  if (startupSettled || !startupAccountSettled) return;
  if (!accountRequired && friendService && (!dictionarySettled || (gameService && !localGamesSettled))) return;
  startupSettled = true;
  if (document.body.classList.contains("app-opening")) {
    $("app-opening").hidden = true;
    $("main").setAttribute("aria-busy", "false");
    document.body.classList.remove("app-opening");
    document.querySelector(`#screen-${activeScreen} h1`).focus();
  }
  if (friendService && !document.hidden) friendService.start();
  if (!accountRequired && !location.hash.startsWith("#pair=") && !$("install-offer").hidden) {
    $("install-dialog").showModal();
  }
}

function goBack() {
  if (navigation.depth > 0) history.back();
  else if (activeScreen !== "home" && !accountRequired) showScreen("home", "replace");
}

function openNavigationDialog(id) {
  closePlayerPlays();
  document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
  saveNavigation(activeScreen, id);
  $(id).showModal();
}

function closeNavigationDialog(id) {
  if (id === "restore-dialog" && accountTransition) return;
  if (navigation.dialog === id && navigation.depth > 0) goBack();
  else $(id).close();
}

$("screen-back").addEventListener("click", goBack);
window.addEventListener("popstate", event => {
  const target = event.state?.roofTilesNavigation;
  if (!target || target.session !== navigationSession) return;
  if (accountTransition) {
    const dialog = navigation.dialog;
    navigation = target;
    saveNavigation(activeScreen, dialog);
    return;
  }
  const openDialog = document.querySelector("dialog[open]");
  if (openDialog && !navigationDialogs.has(openDialog.id)) {
    openDialog.close();
    const dialog = navigation.dialog;
    navigation = target;
    saveNavigation(activeScreen, dialog);
    return;
  }
  navigation = target;
  const version = ++navigationVersion;
  if (openDialog) openDialog.close();
  const returningToBoard = target.screen === "board" && activeScreen !== "board";
  if (returningToBoard && (!onlineGame || !state || !gameService)) {
    showScreen("games", "replace");
    reportError("This game is no longer open. Choose it from Your games.");
    return;
  }
  showScreen(target.screen, "none");
  if (activeScreen !== target.screen) {
    saveNavigation(activeScreen, null, "replace");
    return;
  }
  if (target.dialog && navigationDialogs.has(target.dialog)) $(target.dialog).showModal();
  if (returningToBoard) {
    const service = gameService;
    const id = onlineGame.id;
    service.games().then(result => {
      if (version !== navigationVersion || activeScreen !== "board" || service !== gameService) return;
      const game = result.games.find(item => item.id === id);
      if (!game?.state || !game.head) throw new Error("This game is no longer available.");
      return openOnlineBoard(game, result, "none");
    }).catch(error => {
      if (version !== navigationVersion || activeScreen !== "board") return;
      showScreen("games", "replace");
      reportError(`Couldn’t open this game: ${error.message}`);
    });
  }
});

function updateMenu() {
  const notPlaying = activeScreen !== "board" || !state || locked || state.over
    || Boolean(onlineGame && !onlineIsTurn());
  $("game-turn-actions").hidden = notPlaying;
  $("word-rating").hidden = notPlaying || Boolean(state.hardcore);
  $("tries-left").hidden = notPlaying || !state.hardcore;
  $("hint").hidden = Boolean(state?.hardcore);
  if ($("new-game")) $("new-game").disabled = true;
}

document.querySelectorAll("[data-screen], [data-goto]").forEach(button => {
  button.addEventListener("click", () => {
    const name = button.dataset.screen || button.dataset.goto;
    if ($("game-menu-dialog").open) {
      if (name === activeScreen) {
        closeNavigationDialog("game-menu-dialog");
        return;
      }
      $("game-menu-dialog").close();
      showScreen(name, "replace");
    } else {
      showScreen(name);
    }
  });
});
document.querySelector(".brand").addEventListener("click", event => {
  event.preventDefault();
  showScreen("home");
});

function openNewGame() {
  $("game-menu-dialog").close();
  if (saveBlocked) return;
  $("restart-warning").textContent = "Start a new online game with a friend.";
  $("names-error").hidden = true;
  $("new-game-dialog").showModal();
}
$("new-game")?.addEventListener("click", openNewGame);
$("home-play").addEventListener("click", () => showScreen("games"));
$("new-game-form")?.addEventListener("submit", event => {
  event.preventDefault();
  const names = [$("player-one").value.trim(), $("player-two").value.trim()];
  if (names.some(name => !name) || names[0].toLowerCase() === names[1].toLowerCase()) {
    $("names-error").textContent = "Choose two different names so it’s clear whose turn it is.";
    $("names-error").hidden = false;
    return;
  }
  hideLetters();
  onlineGame = null;
  onlineBoardVersion++;
  state = createGame(names);
  pendingDraws = Array(state.players.length).fill(7);
  selectedGameId = games.reduce((max, game) => Math.max(max, game.id), 0) + 1;
  localPlayHistory.set(selectedGameId, [[], []]);
  games.push({ id: selectedGameId, state, pendingDraws: [...pendingDraws] });
  focusedCell = Math.floor(BOARD_SIZE * BOARD_SIZE / 2);
  $("app-error").hidden = true;
  save();
  hideLetters();
  $("new-game-dialog").close();
  showScreen("board");
  $("handoff-heading").focus();
});
document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => {
    if (navigationDialogs.has(button.dataset.close)) closeNavigationDialog(button.dataset.close);
    else $(button.dataset.close).close();
  });
});
document.querySelectorAll("[data-back]").forEach(button => {
  button.addEventListener("click", () => {
    closeNavigationDialog(button.closest("dialog").id);
  });
});
for (const id of navigationDialogs) {
  $(id).addEventListener("cancel", event => {
    event.preventDefault();
    closeNavigationDialog(id);
  });
}
document.querySelectorAll("[data-open]").forEach(button => {
  button.addEventListener("click", () => {
    if (button.dataset.open === "rules-dialog") {
      rulesPage = 0;
      renderRules();
    }
    if (button.dataset.open === "invite-dialog") resetInviteDialog();
    openNavigationDialog(button.dataset.open);
    if (button.dataset.open === "invite-dialog") $("friend-code-input").focus();
  });
});
function renderRules() {
  $("rules-heading").textContent = RULES[rulesPage][0];
  $("rules-copy").textContent = RULES[rulesPage][1];
  $("rules-page").textContent = `${rulesPage + 1} of ${RULES.length}`;
  $("rules-previous").disabled = rulesPage === 0;
  $("rules-next").disabled = rulesPage === RULES.length - 1;
}
$("rules-previous").addEventListener("click", () => {
  rulesPage--;
  renderRules();
  $("rules-heading").focus();
});
$("rules-next").addEventListener("click", () => {
  rulesPage++;
  renderRules();
  $("rules-heading").focus();
});

const SEEN_RESULTS_PREFIX = "roof-tiles-seen-results-v1:";

function readSeenResults(owner) {
  try {
    const saved = JSON.parse(localStorage.getItem(SEEN_RESULTS_PREFIX + owner) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string" && /^[0-9a-f]{32}$/.test(id)) : []);
  } catch {
    return new Set();
  }
}

function markResultSeen(owner, id) {
  const seen = readSeenResults(owner);
  if (seen.has(id)) return;
  seen.add(id);
  try { localStorage.setItem(SEEN_RESULTS_PREFIX + owner, JSON.stringify([...seen].slice(-500))); } catch {}
  scheduleOnlineGames();
}

function wonByResignation(game, owner) {
  return game.status === "finished" && Boolean(game.resignation) && !game.resignation.players.includes(owner);
}

function homeSummary(gameList, owner) {
  const active = gameList.filter(game => game.status === "active");
  const own = active.filter(game => game.players[game.state.currentPlayer] === owner);
  const pending = gameList.filter(game => game.status === "pending");
  const attention = gameList.filter(game => ["not-sent", "incomplete", "invalid", "conflict", "incompatible"].includes(game.status));
  const seen = owner ? readSeenResults(owner) : new Set();
  const wins = gameList.filter(game => wonByResignation(game, owner) && !seen.has(game.id));
  const count = active.length + pending.length;
  const turn = attention.length ? `${attention.length} ${attention.length === 1 ? "game needs" : "games need"} attention`
    : wins.length ? (wins.length === 1 ? "A friend resigned. You won!" : `${wins.length} friends resigned. You won!`)
    : own.length ? `${own.length} ${own.length === 1 ? "game needs" : "games need"} your turn`
    : pending.length ? `${pending.length} ${pending.length === 1 ? "invitation" : "invitations"} pending`
      : active.length ? "Waiting for a friend" : "Make yourself at home";
  return {
    turn,
    scores: count ? "Pick up where you left off." : "Ready when you are.",
    play: count || gameList.length ? "View your games →" : "Start a game →"
  };
}

function saveStartupSnapshot(service, gameList, previews) {
  bootSnapshot = null;
  try {
    localStorage.setItem(STARTUP_KEY, JSON.stringify({
      version: 1,
      owner: service.friends.owner,
      name: service.friends.profile.name,
      code: service.friends.profile.code,
      home: homeSummary(gameList, service.friends.owner),
      games: previews
    }));
  } catch {}
}

function clearStartupSnapshot() {
  bootSnapshot = null;
  try { localStorage.removeItem(STARTUP_KEY); } catch {}
}

function renderHome() {
  if (!accountRequired && !localGamesLoaded) {
    const failed = dictionarySettled && (!gameService || localGamesSettled);
    const preview = !failed && bootSnapshot?.home;
    $("home-turn").textContent = preview ? preview.turn
      : failed ? "Your games could not be opened" : "Opening your saved games…";
    $("home-turn").title = $("home-turn").textContent;
    $("ready-heading").textContent = "A word with a friend";
    $("home-scores").textContent = preview ? preview.scores : "Your saved games have not been checked yet.";
    $("home-play").textContent = preview ? preview.play : "View your games →";
    $("home-play").disabled = false;
    return;
  }
  const summary = homeSummary(statsGames, friendService?.owner);
  $("home-turn").textContent = summary.turn;
  $("home-turn").title = summary.turn;
  $("ready-heading").textContent = "A word with a friend";
  $("home-scores").textContent = summary.scores;
  $("home-play").textContent = summary.play;
  $("home-play").disabled = false;
}

function renderGames() {
  const list = $("games-list");
  if (!list) return;
  list.replaceChildren();
  $("games-empty").hidden = games.length > 0;
  games.forEach(game => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-list-item";
    const title = document.createElement("strong");
    title.textContent = game.state.players.map(player => player.name).join(" & ");
    const details = document.createElement("span");
    const scores = game.state.players.map(player => player.score).join(" – ");
    details.textContent = `${game.state.over ? "Game complete" : `${game.state.players[game.state.currentPlayer].name}’s turn`} · ${scores}`;
    button.append(title, details);
    button.addEventListener("click", () => {
      hideLetters();
      onlineGame = null;
      onlineBoardVersion++;
      selectedGameId = game.id;
      state = game.state;
      pendingDraws = [...game.pendingDraws];
      focusedCell = Math.floor(state.board.length / 2);
      save();
      render();
      showScreen("board");
    });
    list.append(button);
  });
}

function playerWordPlays(playerIndex) {
  if (!state?.players?.[playerIndex]) return [];
  if (onlineGame) {
    const playerKey = onlineGame.players?.[playerIndex];
    if (!playerKey || !Array.isArray(onlineGame.turns)) return [];
    const plays = [];
    for (const turn of onlineGame.turns) {
      if (turn?.author !== playerKey || turn?.body?.turn?.transcript?.action !== "play") continue;
      const play = turn.body?.turn?.state?.players?.[playerIndex]?.lastPlay;
      if (!play || !Array.isArray(play.words) || !play.words.length || !Number.isFinite(play.score)) continue;
      const placements = turn.body.turn.transcript.placements;
      const details = Array.isArray(placements) ? explainPlay(turn.body.turn.state, placements) : undefined;
      plays.push({ turn: turn.body?.turnNumber ?? null, words: [...play.words], score: play.score, details });
    }
    return plays.reverse();
  }
  const boardId = selectedGameId ?? "local";
  const recorded = localPlayHistory.get(boardId)?.[playerIndex];
  if (recorded?.length) return recorded.slice().reverse();
  const fallback = state.players[playerIndex].lastPlay;
  return fallback?.words?.length ? [{ turn: null, words: [...fallback.words], score: fallback.score }] : [];
}

// Spell out the arithmetic, such as "3 + 1×2 + 1 = 6" and then "6 × 2 = 12" for a double word.
function wordScoreSteps({ tiles, sum, wordMultipliers, score }) {
  const letters = tiles.map(({ points, multiplier }) => multiplier > 1 ? `${points}×${multiplier}` : points).join(" + ");
  const steps = [`${letters} = ${sum}`];
  if (wordMultipliers.length) {
    steps.push(`${wordMultipliers.map(value => value === 2 ? "Double word" : "Triple word").join(" and ")}: ${[sum, ...wordMultipliers].join(" × ")} = ${score}`);
  }
  return steps;
}

function renderPlayDetails({ words, lettersPlayed, bonus, total }) {
  const element = (tag, className, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const row = (className, label, points) => {
    const node = element("div", className);
    node.append(element("span", "", label), element("strong", "", points));
    return node;
  };
  const details = element("div", "play-details");
  for (const word of words) {
    const tiles = element("div", "score-tiles");
    tiles.setAttribute("aria-hidden", "true");
    for (const { letter, points, multiplier } of word.tiles) {
      const tile = element("span", "score-tile", letter);
      tile.append(element("small", "", String(points)));
      if (multiplier > 1) tile.append(element("em", multiplier > 2 ? "triple" : "", `${multiplier}L`));
      tiles.append(tile);
    }
    for (const value of word.wordMultipliers) tiles.append(element("span", `score-word-bonus${value > 2 ? " triple" : ""}`, `${value}W`));
    details.append(row("score-word", word.word, String(word.score)), tiles);
    for (const step of wordScoreSteps(word)) details.append(element("p", "score-step", step));
  }
  if (bonus) details.append(row("score-bonus", `${lettersPlayed} letters from your shelf`, `+${bonus}`));
  if (words.length > 1 || bonus) details.append(row("score-total", "Total", String(total)));
  return details;
}

function togglePlayDetails(turn) {
  const list = $("player-plays-list");
  const { scrollTop } = list;
  expandedPlayTurn = expandedPlayTurn === turn ? null : turn;
  renderPlayerPlaysPopover();
  list.scrollTop = scrollTop;
  const button = list.querySelector(`[data-turn="${turn}"]`);
  button.focus({ preventScroll: true });
  if (expandedPlayTurn === turn) button.parentElement.scrollIntoView({ block: "nearest" });
}

function closePlayerPlays() {
  openPlayerPlaysIndex = null;
  expandedPlayTurn = null;
  openPlayerPlaysGameKey = null;
  playsListDrag = null;
  const popover = $("player-plays-popover");
  if (popover) popover.hidden = true;
  const list = $("player-plays-list");
  if (list) list.classList.remove("dragging");
  $("player-scores")?.querySelectorAll(".player-score").forEach(button => {
    button.classList.remove("plays-open");
    button.setAttribute("aria-expanded", "false");
  });
}

function renderPlayerPlaysPopover({ resetScroll = false } = {}) {
  const popover = $("player-plays-popover");
  const list = $("player-plays-list");
  const empty = $("player-plays-empty");
  if (!popover || !list || !empty) return;
  if (openPlayerPlaysIndex === null || !state?.players?.[openPlayerPlaysIndex]) {
    closePlayerPlays();
    return;
  }
  const playerIndex = openPlayerPlaysIndex;
  const player = state.players[playerIndex];
  const plays = playerWordPlays(playerIndex);
  const isYou = playerIndex === localPlayerIndex();
  $("player-plays-header").classList.toggle("you", isYou);
  $("player-plays-avatar").textContent = initial(player.name);
  $("player-plays-heading").textContent = player.name;
  $("player-plays-meta").textContent = `${plays.length} ${plays.length === 1 ? "play" : "plays"}`;
  popover.classList.toggle("align-end", !isYou);
  list.replaceChildren();
  for (const play of plays) {
    const item = document.createElement("li");
    const words = document.createElement("span");
    words.className = "play-words";
    words.textContent = play.words.join(" + ");
    const points = document.createElement("span");
    points.className = "play-points";
    points.textContent = `+${play.score}`;
    if (play.details) {
      const expanded = expandedPlayTurn === play.turn;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "play-toggle";
      button.dataset.turn = play.turn;
      button.setAttribute("aria-expanded", String(expanded));
      button.append(words, points);
      item.append(button);
      if (expanded) item.append(renderPlayDetails(play.details));
    } else item.append(words, points);
    list.append(item);
  }
  empty.hidden = plays.length > 0;
  list.hidden = plays.length === 0;
  popover.hidden = false;
  if (resetScroll) list.scrollTop = 0;
  list.classList.toggle("scrollable", list.scrollHeight > list.clientHeight + 1);
  $("player-scores")?.querySelectorAll(".player-score").forEach(button => {
    const active = Number(button.dataset.playerIndex) === playerIndex;
    button.classList.toggle("plays-open", active);
    button.setAttribute("aria-expanded", String(active));
  });
}

function togglePlayerPlays(playerIndex) {
  if (!state?.players?.[playerIndex]) return;
  if (openPlayerPlaysIndex === playerIndex) {
    closePlayerPlays();
    return;
  }
  openPlayerPlaysIndex = playerIndex;
  expandedPlayTurn = null;
  openPlayerPlaysGameKey = boardMotionKey();
  renderPlayerPlaysPopover({ resetScroll: true });
}

$("player-plays-list")?.addEventListener("pointerdown", event => {
  const list = $("player-plays-list");
  playsListDragged = false;
  if (!list || event.pointerType !== "mouse" || event.button !== 0 || list.scrollHeight <= list.clientHeight + 1) return;
  playsListDrag = { pointerId: event.pointerId, startY: event.clientY, startScrollTop: list.scrollTop };
});
$("player-plays-list")?.addEventListener("pointermove", event => {
  const list = $("player-plays-list");
  if (!list || !playsListDrag || event.pointerId !== playsListDrag.pointerId) return;
  // Capture only once dragging starts; capturing on press would swallow clicks on a word.
  if (!playsListDragged) {
    if (Math.abs(event.clientY - playsListDrag.startY) < 5) return;
    playsListDragged = true;
    list.setPointerCapture?.(event.pointerId);
    list.classList.add("dragging");
  }
  list.scrollTop = playsListDrag.startScrollTop - (event.clientY - playsListDrag.startY);
});
function endPlaysListDrag(event) {
  const list = $("player-plays-list");
  if (!playsListDrag || (event && event.pointerId !== playsListDrag.pointerId)) return;
  list?.releasePointerCapture?.(playsListDrag.pointerId);
  list?.classList.remove("dragging");
  playsListDrag = null;
}
$("player-plays-list")?.addEventListener("pointerup", endPlaysListDrag);
$("player-plays-list")?.addEventListener("pointercancel", endPlaysListDrag);
$("player-plays-list")?.addEventListener("click", event => {
  const button = event.target.closest(".play-toggle");
  if (button && !playsListDragged) togglePlayDetails(Number(button.dataset.turn));
});

document.addEventListener("pointerdown", event => {
  if (openPlayerPlaysIndex === null) return;
  const popover = $("player-plays-popover");
  if (!popover || popover.hidden) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target && (popover.contains(target) || target.closest(".player-score"))) return;
  closePlayerPlays();
  suppressNextDismissClick = true;
  event.stopPropagation();
}, true);
function clearDismissClickSuppression() {
  if (!suppressNextDismissClick) return;
  setTimeout(() => { suppressNextDismissClick = false; }, 0);
}
document.addEventListener("pointerup", clearDismissClickSuppression, true);
document.addEventListener("pointercancel", clearDismissClickSuppression, true);
document.addEventListener("click", event => {
  if (!suppressNextDismissClick) return;
  suppressNextDismissClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || openPlayerPlaysIndex === null) return;
  const triggerIndex = openPlayerPlaysIndex;
  closePlayerPlays();
  $("player-scores")?.querySelector(`.player-score[data-player-index="${triggerIndex}"]`)?.focus();
});

function render() {
  renderHome();
  renderGames();
  const needsHandoff = !state || (!onlineGame && locked && !state.over);
  if ($("handoff")) $("handoff").hidden = !needsHandoff;
  $("game-content").hidden = needsHandoff;
  document.body.classList.toggle("playing-board", activeScreen === "board" && !needsHandoff);
  updateMenu();
  $("pass-turn").disabled = needsHandoff || state?.over || exchanging || drawingTiles();
  $("swap-tiles").disabled = needsHandoff || state?.over || drawingTiles();
  updateFreshTilesControl();
  updateHintControl();
  $("rack").replaceChildren();
  $("board").replaceChildren();
  $("board").inert = drawingTiles();
  $("game-result").hidden = !state?.over || Boolean(onlineGame && onlineGame.status !== "finished");
  $("board-mode").textContent = onlineGame ? "PLAYING WITH FRIENDS" : "ONLINE GAME";
  const boardStatusMessage = onlineGame
    ? (onlineBoardError || onlineGame.issue || (onlineBoardLoading ? "Opening your saved turn…"
      : onlineBusy.has(`board:${onlineGame.id}`) ? "Saving and sending your turn…"
        : !onlineReady ? "Checking for updates. You can arrange letters, but sending requires a connection."
          : onlineBoardNotice || ""))
    : "";
  $("online-board-status").textContent = boardStatusMessage;
  $("online-board-status").hidden = !boardStatusMessage;
  $("online-board-retry").hidden = !onlineGame || !onlineBoardError;
  if ($("reveal-rack")) $("reveal-rack").disabled = Boolean(onlineGame && (onlineBoardLoading || onlineBoardError));
  if (needsHandoff) $("move-preview").textContent = "";
  if (!state) {
    closePlayerPlays();
    return;
  }
  const current = state.players[state.currentPlayer];
  $("board-heading").textContent = state.players.map(player => player.name).join(" · ");
  $("game-subtitle").textContent = state.over ? "A little word time, well spent." : `Turn ${state.turn} · ${current.name}’s word time`;
  if ($("handoff-heading")) $("handoff-heading").textContent = onlineGame ? "Ready for your turn?" : `Pass the device to ${current.name}.`;
  if ($("handoff-description")) $("handoff-description").textContent = onlineGame ? "Only completed turns are sent; unplayed placements stay here." : "Your letters stay hidden until you’re ready.";
  if ($("reveal-rack")) $("reveal-rack").textContent = "Show my letters";
  renderBagCount();
  if (needsHandoff) {
    closePlayerPlays();
    return;
  }
  $("player-scores").replaceChildren();
  $("player-scores").classList.toggle("many", state.players.length > 2);
  const you = localPlayerIndex();
  const scoreKey = boardMotionKey();
  if (openPlayerPlaysIndex !== null && openPlayerPlaysGameKey !== scoreKey) closePlayerPlays();
  const previousScores = scoreMemory?.key === scoreKey ? scoreMemory : null;
  const scoreGains = previousScores?.gains ?? {};
  const scoredAt = performance.now();
  scoreMemory = { key: scoreKey, scores: state.players.map(player => player.score), gains: scoreGains };
  state.players.forEach((player, index) => {
    const isCurrent = index === state.currentPlayer && !state.over;
    const isOpen = openPlayerPlaysIndex === index;
    const card = document.createElement("button");
    card.type = "button";
    card.dataset.playerIndex = String(index);
    card.className = `player-score ${index === you ? "you" : "opponent"}${state.players.length > 2 ? " many-player" : ""}${isCurrent ? " current" : ""}${isOpen ? " plays-open" : ""}`;
    if (isCurrent) card.setAttribute("aria-current", "true");
    card.setAttribute("aria-haspopup", "true");
    card.setAttribute("aria-controls", "player-plays-popover");
    card.setAttribute("aria-expanded", String(isOpen));
    card.addEventListener("click", () => togglePlayerPlays(index));
    const name = document.createElement("span");
    name.className = "player-name";
    name.textContent = player.name;
    const lastPlay = document.createElement("small");
    lastPlay.className = "player-last-play";
    if (player.lastPlay) {
      const words = document.createElement("span");
      words.className = "last-word";
      words.textContent = player.lastPlay.words.join(" + ");
      const pts = document.createElement("span");
      pts.className = "last-pts";
      pts.textContent = `+${player.lastPlay.score}`;
      lastPlay.append(words, pts);
    } else {
      lastPlay.textContent = "No plays yet";
    }
    const turnNote = state.over ? (onlineGame && onlineGame.status !== "finished" ? "Unconfirmed score" : "Final score")
      : isCurrent ? (onlineGame && !onlineIsTurn() ? "Their turn" : "Your turn") : "";
    const lastPlayNote = player.lastPlay ? `Last play: ${player.lastPlay.words.join(" + ")} for ${player.lastPlay.score} points.` : "";
    card.title = [turnNote, lastPlayNote, "View past plays"].filter(Boolean).join(" · ");
    const score = document.createElement("strong");
    score.textContent = player.score;
    card.append(avatarFor(player.name), name, score, lastPlay);
    if (turnNote) {
      const srTurn = document.createElement("span");
      srTurn.className = "sr-only";
      srTurn.textContent = ` (${turnNote})`;
      card.append(srTurn);
    }
    const before = previousScores?.scores[index];
    if (before !== undefined && player.score > before) scoreGains[index] = { from: before, to: player.score, start: scoredAt };
    const gain = scoreGains[index];
    if (gain?.to === player.score && scoredAt - gain.start < SCORE_GAIN_MS && motionAllowed()) {
      animateScoreGain(card, score, gain, scoredAt - gain.start);
    }
    $("player-scores").append(card);
  });
  if (openPlayerPlaysIndex !== null) renderPlayerPlaysPopover();
  $("rack-section").hidden = state.over || Boolean(onlineGame && (locked || onlineBoardLoading || onlineBoardError));
  if (state.over) {
    const resignation = onlineGame?.resignation;
    if (resignation) {
      const owner = gameService?.friends.owner;
      const names = resignation.players.map(key => state.players[onlineGame.players.indexOf(key)]?.name).filter(Boolean);
      $("game-result").textContent = resignation.players.length > 1
        ? `${names.join(" and ")} resigned. No winner this time.`
        : resignation.players.includes(owner) ? `You resigned. ${names[0]} wins this one.`
          : `${names[0]} resigned. You win!`;
    } else {
      const highScore = Math.max(...state.players.map(player => player.score));
      const winners = state.players.filter(player => player.score === highScore);
      $("game-result").textContent = winners.length > 1
        ? `A tie! ${winners.map(player => player.name).join(", ")} finished with ${highScore} points.`
        : `${winners[0].name} wins with ${highScore} points. ${state.lastMove}`;
    }
  }
  renderBoard();
  if (!state.over && (!onlineGame || (!locked && !onlineBoardLoading && !onlineBoardError))) renderRack();
}

function renderBoard({ deferZoom = false } = {}) {
  clearTileFlights();
  cancelTileDrag();
  const board = $("board");
  const size = getBoardSize(state);
  const premiums = getPremiums(state);
  const motionKey = boardMotionKey();
  const switchedGame = board.dataset.motionKey !== motionKey;
  board.dataset.motionKey = motionKey;
  board.style.setProperty("--board-size", size);
  board.setAttribute("aria-label", `${size} by ${size} word game board`);
  if (focusedCell >= state.board.length) focusedCell = Math.floor(state.board.length / 2);
  const draftByIndex = new Map(placements.map(tile => [tile.index, tile]));
  const lastPlay = lastPlayedTurn();
  const lastPlaySet = lastPlay ? new Set(lastPlay.indices) : null;
  const reuse = board.children.length === state.board.length;
  const fragment = reuse ? null : document.createDocumentFragment();
  const centerIndex = Math.floor(state.board.length / 2);
  for (let index = 0; index < state.board.length; index++) {
    const draft = draftByIndex.get(index);
    const tile = draft ? { letter: draft.letter, blank: state.players[state.currentPlayer].rack[draft.rackIndex] === "?" } : state.board[index];
    const premium = premiums[index];
    const cell = reuse ? board.children[index] : document.createElement("button");
    const expectedTabIndex = index === focusedCell ? 0 : -1;
    let className = "board-cell";
    let label = "";
    let pointsText = "";
    let ariaLabel = "";
    const coordinate = `Row ${Math.floor(index / size) + 1}, column ${index % size + 1}`;
    if (tile) {
      const isLastPlay = !draft && Boolean(lastPlaySet?.has(index));
      className += " letter";
      if (draft) className += " draft";
      if (isLastPlay) className += " last-play";
      if (tile.blank) className += " blank-tile";
      label = tile.letter;
      pointsText = String(tile.blank ? 0 : getPoints(state)[tile.letter]);
      ariaLabel = `${coordinate}: ${tile.blank ? "blank as " : ""}${tile.letter}${draft ? ", unplayed; tap to recall" : `${isLastPlay ? ", last played" : ", played"}; tap to look up words`}`;
    } else {
      if (premium.word > 1) className += " word-bonus";
      if (premium.letter > 1) className += " letter-bonus";
      if (premium.word > 2 || premium.letter > 2) className += " triple";
      const center = index === centerIndex;
      if (center) className += " center";
      label = center ? "★" : premium.label;
      ariaLabel = `${coordinate}: ${center ? "center star, " : ""}${premium.label || "empty"}`;
    }
    const renderKey = `${className}|${label}|${pointsText}|${ariaLabel}`;
    if (!reuse) {
      cell.type = "button";
      cell.dataset.index = index;
    }
    if (!reuse || switchedGame || cell._renderKey !== renderKey) {
      cell._renderKey = renderKey;
      cell.className = className;
      cell.removeAttribute("title");
      cell.removeAttribute("aria-describedby");
      if (tile) {
        cell.textContent = label;
        const points = document.createElement("small");
        points.textContent = pointsText;
        cell.append(points);
      } else {
        cell.textContent = label;
      }
      cell.setAttribute("aria-label", ariaLabel);
    } else {
      cell.classList.remove("tile-landing", "tile-drop-target");
    }
    if (!reuse || cell.tabIndex !== expectedTabIndex) cell.tabIndex = expectedTabIndex;
    if (fragment) fragment.append(cell);
  }
  if (fragment) board.replaceChildren(fragment);
  animatePlayedTiles(board, lastPlay);
  animateLastPlayCallout(board, lastPlay);
  const viewport = boardViewport;
  const wasZoomed = viewport.classList.contains("zoomed");
  const isZoomed = placements.length > 0;
  const oldRect = board.getBoundingClientRect();
  viewport.classList.toggle("zoomed", isZoomed);
  if (isZoomed && !wasZoomed) {
    const cell = board.children[placements[0].index].getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    viewport.scrollLeft += cell.left + cell.width / 2 - (bounds.left + bounds.width / 2);
    viewport.scrollTop += cell.top + cell.height / 2 - (bounds.top + bounds.height / 2);
  }
  const zoomFrom = isZoomed !== wasZoomed && oldRect.width > 0 ? oldRect : null;
  if (!deferZoom) animateZoom(zoomFrom);
  return zoomFrom;
}

// Animate from the previous on-screen board rect to the new one with a transform, since the layout change is instant.
function animateZoom(oldRect) {
  if (!oldRect || !motionAllowed()) return;
  const board = $("board");
  const rect = board.getBoundingClientRect();
  if (!rect.width) return;
  const scale = oldRect.width / rect.width;
  board.getAnimations().forEach(animation => animation.cancel());
  board.animate([
    { transformOrigin: "0 0", transform: `translate(${oldRect.left - rect.left}px, ${oldRect.top - rect.top}px) scale(${scale})` },
    { transformOrigin: "0 0", transform: "none" }
  ], { duration: BOARD_ZOOM_MS, easing: MOTION_EASE });
}

// Shuffling only changes where letters appear; turns still refer to the original rack positions.
function shuffleRackOrder(order, letters, movable, random = Math.random) {
  const slots = order.flatMap((rackIndex, slot) => movable.includes(rackIndex) ? [slot] : []);
  if (new Set(movable.map(index => letters[index])).size < 2) return order;
  const next = [...order];
  for (let attempt = 0; attempt < 20; attempt++) {
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [next[slots[i]], next[slots[j]]] = [next[slots[j]], next[slots[i]]];
    }
    if (slots.some(slot => letters[next[slot]] !== letters[order[slot]])) break;
  }
  return next;
}

function movableRackIndices() {
  const playerIndex = localPlayerIndex();
  const placed = new Set(placements.map(tile => tile.rackIndex));
  return state.players[playerIndex].rack.map((_, index) => index).filter(index => !placed.has(index));
}

function renderRack() {
  clearTileFlights();
  cancelTileDrag();
  const rack = $("rack");
  rack.replaceChildren();
  const playerIndex = localPlayerIndex();
  const letters = state.players[playerIndex].rack;
  const drawing = drawingTiles();
  const canEdit = onlineCanEdit();
  $("rack").inert = drawing;
  $("board").inert = drawing;
  document.querySelector(".turn-actions").inert = drawing;
  const orderKey = `${boardMotionKey()}:${letters.join("")}`;
  if (rackOrderKey !== orderKey) {
    rackOrderKey = orderKey;
    rackOrder = [0, 1, 2, 3, 4, 5, 6];
  }
  for (const rackIndex of rackOrder) {
    const letter = letters[rackIndex];
    if (!letter || rackIndex >= letters.length - pendingDraws[playerIndex]
      || placements.some(tile => tile.rackIndex === rackIndex)) {
      const space = document.createElement("span");
      space.className = "rack-space";
      space.setAttribute("aria-hidden", "true");
      rack.append(space);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rack-tile";
    button.disabled = !canEdit;
    button.dataset.rackIndex = rackIndex;
    button.setAttribute("aria-label", `${letter === "?" ? "Blank" : letter}, ${getPoints(state)[letter]} ${getPoints(state)[letter] === 1 ? "point" : "points"}`);
    button.setAttribute("aria-pressed", String(exchanging ? exchangeSelection.has(rackIndex) : selected === rackIndex));
    button.textContent = letter === "?" ? "◇" : letter;
    const score = document.createElement("small");
    score.textContent = getPoints(state)[letter];
    score.setAttribute("aria-hidden", "true");
    button.append(score);
    button.addEventListener("click", () => {
      const previous = exchanging ? null : selected;
      const wasExchanging = exchangeSelection.has(rackIndex);
      if (exchanging) {
        if (exchangeSelection.has(rackIndex)) exchangeSelection.delete(rackIndex);
        else exchangeSelection.add(rackIndex);
      } else {
        selected = selected === rackIndex ? null : rackIndex;
      }
      renderRack();
      if (exchanging) animateRackSelection(wasExchanging ? rackIndex : null, wasExchanging ? null : rackIndex);
      else animateRackSelection(previous, selected);
      rack.querySelector(`[data-rack-index="${rackIndex}"]`)?.focus({ preventScroll: true });
      announce(exchanging
        ? `${exchangeSelection.size} letters selected to exchange.`
        : (selected === null ? "Choose a letter when you’re ready." : `${letter === "?" ? "Blank" : letter} selected. Now choose an empty square.`));
    });
    rack.append(button);
  }
  renderBagCount();
  $("rack-section").classList.toggle("exchanging", exchanging);
  $("rack-heading").textContent = exchanging ? "Choose letters to exchange" : `${state.players[playerIndex].name}’s letters`;
  $("board-clear").textContent = exchanging ? "Cancel exchange" : "Recall letters";
  $("board-clear").disabled = drawing || !canEdit || (!exchanging && !placements.length);
  $("undo-letter").disabled = exchanging || drawing || !placements.length;
  $("shuffle-rack").disabled = drawing || new Set(movableRackIndices().map(index => letters[index])).size < 2;
  $("pass-turn").disabled = exchanging || drawing || !onlineCanAct();
  $("swap-tiles").disabled = drawing || !onlineCanAct() || outOfTries();
  updateFreshTilesControl();
  updatePreview();
}

function updateFreshTilesControl() {
  const used = Boolean(state?.freshTilesUsed);
  const remaining = state ? getFreshTilesRemaining(state) : FRESH_TILES_PER_GAME;
  const exhausted = remaining === 0;
  const tooFew = state && state.bag.length + state.players[state.currentPlayer].rack.length < 7;
  $("fresh-tiles").disabled = !state || locked || state.over || drawingTiles() || exchanging || !onlineCanAct() || outOfTries();
  $("fresh-tiles").setAttribute("aria-disabled", String(exhausted || used || Boolean(tooFew)));
  $("fresh-tiles").classList.toggle("exhausted", exhausted);
  $("fresh-tiles-count").textContent = remaining;
  $("fresh-tiles-count").setAttribute("aria-label", `${remaining} ${remaining === 1 ? "use" : "uses"} remaining`);
  $("fresh-tiles-help").textContent = drawingTiles() ? "Wait for your letters to finish drawing."
    : exchanging ? "Cancel the exchange first."
      : exhausted ? "You have used all three Fresh tiles for this game."
      : used ? "Already used this turn."
        : tooFew ? "At least seven tiles must be available in your rack and the bag."
          : "Once per turn, up to three times per game. Your turn continues.";
}

function currentHints() {
  if (!onlineGame || !state || !gameService) return null;
  return hintStatus(readHints(gameService.friends.owner, onlineGame.id), state);
}

function updateHintControl() {
  const status = onlineCanEdit() ? currentHints() : null;
  const remaining = (status ?? currentHints())?.remaining ?? HINTS_PER_GAME;
  $("hint").disabled = !status || locked || state.over || drawingTiles() || exchanging || !dictionary;
  $("hint").classList.toggle("exhausted", !remaining && !status?.hint);
  $("hint-count").textContent = remaining;
  $("hint-count").setAttribute("aria-label", `${remaining} ${remaining === 1 ? "hint" : "hints"} remaining`);
  $("hint-help").textContent = "Shows your best word this turn and lets you use a hint.";
}

function hintText({ index, direction }, best) {
  const size = getBoardSize(state);
  const place = `row ${Math.floor(index / size) + 1}, column ${index % size + 1}`;
  return `A ${best ? "higher-scoring" : "playable"} word runs ${direction === "horizontal" ? "horizontally" : "vertically"} through the marked square at ${place}.`;
}

function renderHintMarker() {
  $("board").querySelector(".hint-marker")?.remove();
  const previous = $("board").querySelector(".hinted");
  previous?.classList.remove("hinted");
  previous?.removeAttribute("aria-description");
  const { hint, best } = (!locked && !state.over && onlineCanEdit() && currentHints()) || {};
  if (!hint) return;
  const cell = $("board").children[hint.index];
  const marker = document.createElement("span");
  marker.className = `hint-marker ${hint.direction}`;
  marker.setAttribute("aria-hidden", "true");
  cell.classList.add("hinted");
  cell.setAttribute("aria-description", `Hint: ${hintText(hint, best)}`);
  cell.append(marker);
}

function showHint({ best, hint }) {
  renderHintMarker();
  announce(hintText(hint, best));
  const cell = $("board").children[hint.index];
  if (boardViewport.classList.contains("zoomed")) {
    const view = boardViewport.getBoundingClientRect();
    const target = cell.getBoundingClientRect();
    boardViewport.scrollBy({
      left: target.left + target.width / 2 - view.left - view.width / 2,
      top: target.top + target.height / 2 - view.top - view.height / 2
    });
  }
  if (motionAllowed()) cell.querySelector(".hint-marker").classList.add("hint-enter");
}

function drawingTiles() {
  return Boolean(state && !state.over && !locked && pendingDraws[localPlayerIndex()]);
}

function renderBagCount() {
  const count = state.bag.length + (state.over ? 0 : pendingDraws.reduce((sum, value) => sum + value, 0));
  const text = `${count} ${count === 1 ? "tile" : "tiles"} left`;
  const remaining = $("tiles-remaining");
  remaining.replaceChildren();
  const num = document.createElement("strong");
  num.textContent = count;
  const unit = document.createElement("small");
  unit.textContent = "left";
  remaining.append(num, unit);
  remaining.setAttribute("aria-label", `${text} in the bag`);
  remaining.title = `${text} in the bag`;
}

function revealDrawnTile() {
  drawTimer = null;
  if (!drawingTiles()) return;
  const playerIndex = localPlayerIndex();
  pendingDraws[playerIndex]--;
  save();
  renderRack();
  const rackIndex = state.players[playerIndex].rack.length - pendingDraws[playerIndex] - 1;
  $("rack").querySelector(`[data-rack-index="${rackIndex}"]`)?.classList.add("tile-arriving");
  if (drawingTiles()) {
    drawTimer = setTimeout(revealDrawnTile, DRAW_INTERVAL_MS);
  } else {
    announce("Your letters are ready.");
    if (onlineCanEdit()) $("rack").querySelector("button")?.focus({ preventScroll: true });
  }
}

function startTileDraw() {
  clearTimeout(drawTimer);
  drawTimer = null;
  if (!drawingTiles()) return;
  const playerIndex = localPlayerIndex();
  if (reducedMotion.matches) {
    pendingDraws[playerIndex] = 0;
    save();
    renderRack();
    return;
  }
  announce("Drawing your letters…");
  drawTimer = setTimeout(revealDrawnTile, 180);
}

function boardDictionary() {
  return onlineGame ? dictionaries.get(onlineGame.dictionary) : dictionary;
}

function availableScores() {
  const tiles = state.board.map(tile => !tile ? "." : tile.blank ? tile.letter.toLowerCase() : tile.letter).join("");
  const key = `${onlineGame?.dictionary ?? ""}:${state.rules}:${tiles}:${state.players[state.currentPlayer].rack.join("")}`;
  if (playSurvey?.key !== key) {
    const survey = { key, scores: null };
    playSurvey = survey;
    surveyPlays(state, boardDictionary(), () => playSurvey === survey).then(scores => {
      if (playSurvey !== survey) return;
      survey.scores = scores;
      if (state) updateWordRating(evaluateDraft());
    });
  }
  return playSurvey.scores;
}

function updateWordRating(result) {
  const rating = $("word-rating");
  const scores = !rating.hidden && dictionary ? availableScores() : null;
  const stars = scores && result?.valid && !exchanging ? rateScore(result.score, scores) : 0;
  rating.dataset.stars = stars;
  $("word-rating-text").textContent = stars ? `${stars} out of ${MAX_STARS} stars` : "";
}

function currentMisses() {
  return state?.hardcore && onlineGame && gameService
    ? readMisses(gameService.friends.owner, onlineGame.id, state.turn) : [];
}

function outOfTries() {
  return currentMisses().length >= TRIES_PER_TURN;
}

function updateTriesLeft() {
  if ($("tries-left").hidden) return;
  const left = Math.max(0, TRIES_PER_TURN - currentMisses().length);
  $("tries-left").dataset.left = left;
  $("tries-left-text").textContent = left === 1 ? "Last chance!" : left ? `${left} tries left` : "No tries left";
}

function evaluateDraft() {
  if (!placements.length || !dictionary) return null;
  return state.hardcore ? previewPlay(state, placements, currentMisses()) : evaluateMove(state, placements, boardDictionary());
}

function updatePreview() {
  const result = evaluateDraft();
  updateWordRating(result);
  updateTriesLeft();
  $("move-preview").textContent = !dictionary ? "Word checking is unavailable until the dictionary loads."
    : exchanging ? "Select letters to exchange."
      : result ? (result.valid ? `${result.words.join(" + ")} · ${result.score} ${result.unchecked ? "potential points" : "points"}` : result.error)
        : "";
  $("board").querySelector(".move-badge")?.remove();
  $("board").querySelector(".feedback-anchor")?.classList.remove("feedback-anchor");
  $("board").querySelectorAll(".board-cell.draft").forEach(cell => {
    cell.classList.toggle("move-valid", Boolean(result?.valid && !result.unchecked));
    cell.classList.toggle("move-invalid", Boolean(result && !result.valid));
    cell.title = $("move-preview").textContent;
    cell.setAttribute("aria-describedby", "move-preview");
  });
  if (placements.length) {
    const index = Math.max(...placements.map(tile => tile.index));
    const anchor = $("board").querySelector(`[data-index="${index}"]`);
    const badge = document.createElement("span");
    badge.className = `move-badge ${result ? (result.unchecked ? "unchecked" : result.valid ? "valid" : "invalid") : "pending"}`;
    badge.textContent = result ? (result.valid ? result.score : "!") : "…";
    const key = `${index}:${badge.className}:${badge.textContent}`;
    if (key !== moveBadgeKey && motionAllowed()) badge.classList.add("badge-enter");
    moveBadgeKey = key;
    badge.setAttribute("aria-hidden", "true");
    anchor.classList.add("feedback-anchor");
    anchor.append(badge);
  } else {
    moveBadgeKey = "";
  }
  if (result?.valid && !result.unchecked && onlineGame && gameService && onlineCanEdit()) {
    try {
      recordAttempt(gameService.friends.owner, onlineGame.id, state, result);
    } catch {}
  }
  updateHintControl();
  renderHintMarker();
  const playWord = $("play-word");
  const mustSkip = !exchanging && outOfTries();
  playWord.textContent = exchanging ? `Exchange (${exchangeSelection.size})` : mustSkip ? "End turn" : "Play word";
  if (!exchanging && !mustSkip && result?.valid) {
    const points = document.createElement("span");
    points.className = "play-points";
    points.textContent = `+${result.score}`;
    playWord.append(points);
  }
  playWord.disabled = drawingTiles() || !onlineCanAct() || (exchanging ? !exchangeSelection.size
    : !mustSkip && (!dictionary || !placements.length));
}

function announce(message, visible = false) {
  $("board-status-text").textContent = message;
  $("board-status-text").classList.toggle("notice", visible);
}

function cancelTileDrag() {
  const drag = tileDrag;
  tileDrag = null;
  document.body.classList.remove("tile-dragging");
  if (!drag) return;
  if (drag.active) suppressTileClick = true;
  drag.ghost?.remove();
  drag.source.classList.remove("drag-origin");
  drag.highlighted?.classList.remove("tile-drop-target");
  if (drag.source.hasPointerCapture(drag.pointerId)) drag.source.releasePointerCapture(drag.pointerId);
}

function cancelBoardPan() {
  const pan = boardPan;
  boardPan = null;
  const viewport = boardViewport;
  viewport.classList.remove("panning");
  if (pan && viewport.hasPointerCapture(pan.pointerId)) viewport.releasePointerCapture(pan.pointerId);
}

function measureDragGeometry() {
  const board = $("board");
  const size = getBoardSize(state);
  const first = board.firstElementChild?.getBoundingClientRect() ?? null;
  const last = board.lastElementChild?.getBoundingClientRect() ?? null;
  const viewport = boardViewport.getBoundingClientRect();
  const shelf = $("rack-shelf").getBoundingClientRect();
  const stepX = first && last && size > 1 ? (last.left - first.left) / (size - 1) : 0;
  const stepY = first && last && size > 1 ? (last.top - first.top) / (size - 1) : 0;
  return {
    board,
    shelfEl: $("rack-shelf"),
    size,
    first,
    last,
    viewport,
    shelf,
    stepX,
    stepY,
    cellWidth: first?.width ?? 0,
    cellHeight: first?.height ?? 0,
    cellFontSize: first ? `${Math.max(8, Math.min(24, first.width * 0.7))}px` : ""
  };
}

function pointerDragCoords(event, drag) {
  const { width, height } = drag;
  const left = Math.max(4, Math.min(innerWidth - width - 4, event.clientX - width / 2));
  const top = Math.max(4, Math.min(innerHeight - height - 4, event.clientY - (event.pointerType === "touch" ? height + 16 : height / 2)));
  const point = event.pointerType === "touch"
    ? { x: left + width / 2, y: top + height / 2 }
    : { x: event.clientX, y: event.clientY };
  return { left, top, point };
}

function tileDropTarget(x, y, geo) {
  const { shelf, shelfEl, viewport, first, last, size, stepX, stepY, board } = geo;
  if (x >= shelf.left && x <= shelf.right && y >= shelf.top && y <= shelf.bottom) {
    return shelfEl;
  }
  if (!first || !last || !stepX || !stepY) return null;
  if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) return null;
  if (x < first.left || x > last.right || y < first.top || y > last.bottom) return null;
  const col = Math.max(0, Math.min(size - 1, Math.round((x - (first.left + first.width / 2)) / stepX)));
  const row = Math.max(0, Math.min(size - 1, Math.round((y - (first.top + first.height / 2)) / stepY)));
  return board.children[row * size + col] ?? null;
}

function canDropTile(target, drag) {
  if (!target) return false;
  if (target === $("rack-shelf")) return true;
  const index = Number(target.dataset.index);
  return !state.board[index] && !placements.some(tile => tile.index === index && tile.rackIndex !== drag.rackIndex);
}

function updateTileDrag(event, drag) {
  const { left, top, point } = pointerDragCoords(event, drag);
  const target = tileDropTarget(point.x, point.y, drag.geo);
  const onBoard = Boolean(target && target !== drag.geo.shelfEl);
  const targetChanged = target !== drag.target;
  let ghostLeft = left;
  let ghostTop = top;
  if (onBoard) {
    if (!drag.onBoard) {
      drag.onBoard = true;
      drag.ghost.classList.add("over-board");
      drag.ghost.style.width = `${drag.geo.cellWidth}px`;
      drag.ghost.style.height = `${drag.geo.cellHeight}px`;
      drag.ghost.style.fontSize = drag.geo.cellFontSize;
    }
    if (targetChanged) {
      const index = Number(target.dataset.index);
      const row = Math.floor(index / drag.geo.size);
      const col = index % drag.geo.size;
      ghostLeft = drag.geo.first.left + col * drag.geo.stepX;
      ghostTop = drag.geo.first.top + row * drag.geo.stepY;
      drag.ghost.style.translate = `${ghostLeft}px ${ghostTop}px 0`;
    }
  } else {
    if (drag.onBoard) {
      drag.onBoard = false;
      drag.ghost.classList.remove("over-board", "invalid-drop-target");
      drag.ghost.style.width = `${drag.width}px`;
      drag.ghost.style.height = `${drag.height}px`;
      drag.ghost.style.fontSize = "";
    }
    drag.ghost.style.translate = `${left}px ${top}px 0`;
  }
  if (targetChanged) {
    drag.target = target;
    const allowed = canDropTile(target, drag);
    if (onBoard) drag.ghost.classList.toggle("invalid-drop-target", !allowed);
    if (drag.highlighted && drag.highlighted !== target) drag.highlighted.classList.remove("tile-drop-target");
    drag.highlighted = allowed ? target : null;
    if (drag.highlighted) drag.highlighted.classList.add("tile-drop-target");
  }
  return { ghostLeft, ghostTop };
}

document.addEventListener("pointerdown", event => {
  if (tileDrag) cancelTileDrag();
  suppressTileClick = false;
  suppressBoardClick = false;
  const source = event.target.closest(".rack-tile, .board-cell.draft");
  if (!source || !event.isPrimary || event.button !== 0 || !state || locked || state.over || exchanging || !onlineCanEdit() || document.querySelector("dialog[open]")) return;
  const originIndex = source.classList.contains("draft") ? Number(source.dataset.index) : null;
  const rackIndex = originIndex === null ? Number(source.dataset.rackIndex)
    : placements.find(tile => tile.index === originIndex).rackIndex;
  tileDrag = {
    source, rackIndex, originIndex, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
    active: false, ghost: null, geo: null, target: undefined, highlighted: null, onBoard: false
  };
  source.setPointerCapture(event.pointerId);
});

document.addEventListener("pointermove", event => {
  const drag = tileDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
  event.preventDefault();
  if (!drag.active) {
    drag.active = true;
    const bounds = drag.source.getBoundingClientRect();
    drag.geo = measureDragGeometry();
    drag.ghost = drag.source.cloneNode(true);
    drag.ghost.querySelector(".move-badge")?.remove();
    drag.ghost.className = "rack-tile tile-drag-ghost";
    drag.ghost.removeAttribute("data-index");
    drag.ghost.removeAttribute("data-rack-index");
    drag.ghost.setAttribute("aria-hidden", "true");
    drag.ghost.setAttribute("aria-pressed", "false");
    drag.ghost.tabIndex = -1;
    drag.width = Math.max(48, bounds.width);
    drag.height = Math.max(48, bounds.height);
    drag.ghost.style.width = `${drag.width}px`;
    drag.ghost.style.height = `${drag.height}px`;
    document.body.classList.add("tile-dragging");
    document.body.append(drag.ghost);
    drag.source.classList.add("drag-origin");
    drag.liftFrom = bounds;
  }
  const { ghostLeft, ghostTop } = updateTileDrag(event, drag);
  if (drag.liftFrom) {
    if (motionAllowed()) {
      drag.ghost.animate([
        { transform: `translate3d(${drag.liftFrom.left - ghostLeft}px, ${drag.liftFrom.top - ghostTop}px, 0)`, scale: "1" },
        { transform: "translate3d(0, 0, 0)", scale: drag.onBoard ? "1" : "1.06" }
      ], { duration: 150, easing: MOTION_EASE });
    }
    drag.liftFrom = null;
  }
}, { passive: false });

document.addEventListener("pointerup", event => {
  const drag = tileDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  // Keep the last visible target even if the pointer shifts as it lifts.
  const target = drag.active ? drag.target : null;
  const allowed = canDropTile(target, drag);
  const from = drag.active ? tileMotionFrom(drag.ghost) : null;
  cancelTileDrag();
  if (!drag.active) return;
  event.preventDefault();
  if (!allowed) {
    flyTile(drag.source, from);
    announce("That spot isn’t available. Drop on an empty square, or return an unplayed letter to the shelf.", true);
  } else if (target === $("rack-shelf")) {
    if (drag.originIndex === null) {
      flyTile(drag.source, from);
      announce("Letter left on the shelf.");
    } else {
      recallTile(placements.find(tile => tile.rackIndex === drag.rackIndex), from);
      $("rack").querySelector(`[data-rack-index="${drag.rackIndex}"]`).focus({ preventScroll: true });
    }
  } else {
    const index = Number(target.dataset.index);
    if (index === drag.originIndex) {
      flyTile(drag.source, from);
      announce("Letter left on that square.");
      return;
    }
    focusedCell = index;
    const draft = placements.find(tile => tile.rackIndex === drag.rackIndex);
    if (draft) placeTile(index, drag.rackIndex, draft.letter, from);
    else requestPlacement(index, drag.rackIndex, from);
  }
});
document.addEventListener("pointercancel", event => {
  if (event.pointerId === tileDrag?.pointerId) cancelTileDrag();
});
document.addEventListener("lostpointercapture", event => {
  if (event.pointerId === tileDrag?.pointerId) cancelTileDrag();
});
boardViewport.addEventListener("pointerdown", event => {
  if (!boardViewport.classList.contains("zoomed") || event.pointerType !== "mouse"
    || !event.isPrimary || event.button !== 0 || event.target.closest(".board-cell.draft")) return;
  boardPan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
    left: boardViewport.scrollLeft, top: boardViewport.scrollTop, active: false };
});
document.addEventListener("pointermove", event => {
  const pan = boardPan;
  if (!pan || event.pointerId !== pan.pointerId) return;
  const dx = event.clientX - pan.x;
  const dy = event.clientY - pan.y;
  if (!pan.active && Math.hypot(dx, dy) < 8) return;
  if (!pan.active) {
    pan.active = true;
    boardViewport.setPointerCapture(event.pointerId);
    boardViewport.classList.add("panning");
  }
  event.preventDefault();
  boardViewport.scrollLeft = pan.left - dx;
  boardViewport.scrollTop = pan.top - dy;
});
document.addEventListener("pointerup", event => {
  if (event.pointerId !== boardPan?.pointerId) return;
  if (boardPan.active) suppressBoardClick = true;
  cancelBoardPan();
});
document.addEventListener("pointercancel", event => {
  if (event.pointerId === boardPan?.pointerId) cancelBoardPan();
});
boardViewport.addEventListener("lostpointercapture", event => {
  if (event.pointerId === boardPan?.pointerId) cancelBoardPan();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && tileDrag) {
    event.preventDefault();
    cancelTileDrag();
    announce("Drag cancelled. Your letter has not moved.");
  }
});
document.addEventListener("click", event => {
  if ((!suppressTileClick && !suppressBoardClick) || event.detail === 0) return;
  suppressTileClick = false;
  suppressBoardClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

$("game-menu").addEventListener("click", () => openNavigationDialog("game-menu-dialog"));
$("board").addEventListener("keydown", event => {
  const index = Number(event.target.dataset.index);
  if (!Number.isInteger(index)) return;
  const size = getBoardSize(state);
  const row = Math.floor(index / size);
  const col = index % size;
  const destinations = { ArrowLeft: row * size + Math.max(0, col - 1), ArrowRight: row * size + Math.min(size - 1, col + 1), ArrowUp: Math.max(0, row - 1) * size + col, ArrowDown: Math.min(size - 1, row + 1) * size + col };
  if (!(event.key in destinations)) return;
  event.preventDefault();
  focusedCell = destinations[event.key];
  event.target.tabIndex = -1;
  const next = $("board").querySelector(`[data-index="${focusedCell}"]`);
  next.tabIndex = 0;
  next.focus();
});
$("board").addEventListener("click", event => {
  const cell = event.target.closest("[data-index]");
  if (!cell) return;
  const index = Number(cell.dataset.index);
  focusedCell = index;
  const previous = $("board").querySelector('[tabindex="0"]');
  if (previous) previous.tabIndex = -1;
  cell.tabIndex = 0;
  if (state.board[index]) {
    showWordOptions(index);
    return;
  }
  if (locked || state.over || !onlineCanEdit()) return;
  if (exchanging) {
    announce("Cancel the exchange before placing letters.", true);
    return;
  }
  const draft = placements.find(tile => tile.index === index);
  if (draft) {
    recallTile(draft, tileMotionFrom(cell));
    $("board").querySelector(`[data-index="${index}"]`).focus({ preventScroll: true });
  } else if (selected === null) {
    announce("Choose a letter from your rack first.", true);
  } else {
    requestPlacement(index, selected, tileMotionFrom($("rack").querySelector(`[data-rack-index="${selected}"]`)));
  }
});

function showWordOptions(index) {
  const words = wordsAt(state, index);
  const options = $("word-options");
  options.replaceChildren();
  $("word-definition").replaceChildren();
  $("word-dialog-heading").textContent = "Look up a word";
  if (!words.length) {
    $("word-definition").textContent = "No complete played word crosses this tile.";
  }
  for (const { word, direction } of words) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary";
    button.textContent = `Look up ${word} (${direction})`;
    button.addEventListener("click", () => showDefinition(word));
    options.append(button);
  }
  $("word-dialog").showModal();
}

async function showDefinition(word) {
  const request = ++definitionRequest;
  const result = $("word-definition");
  $("word-dialog-heading").textContent = word;
  result.textContent = "Loading definition…";
  try {
    if (!definitions) {
      const response = await fetch("./data/definitions.json");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      definitions = await response.json();
    }
    if (request !== definitionRequest || !$("word-dialog").open) return;
    let matches;
    let wiktionary = false;
    if (Object.hasOwn(definitions, word.toLowerCase())) {
      matches = findDefinitions(definitions, word);
    } else {
      if (!wiktionaryDefinitions) {
        const response = await fetch("./data/wiktionary-definitions.json");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        wiktionaryDefinitions = await response.json();
      }
      if (request !== definitionRequest || !$("word-dialog").open) return;
      matches = findWiktionaryDefinitions(wiktionaryDefinitions, word);
      wiktionary = matches.length > 0;
      if (!wiktionary) matches = findDefinitions(definitions, word);
    }
    result.replaceChildren();
    if (!matches.length) {
      const message = document.createElement("p");
      message.textContent = "No definition is available in the local dictionary for this word.";
      const source = document.createElement("a");
      source.href = `https://en.wiktionary.org/wiki/${encodeURIComponent(word.toLowerCase())}#English`;
      source.target = "_blank";
      source.rel = "noopener noreferrer";
      source.textContent = `Look up ${word.toLowerCase()} on Wiktionary`;
      result.append(message, source);
      return;
    }
    for (const match of matches) {
      if (match.word !== word.toLowerCase()) {
        const label = document.createElement("p");
        label.textContent = `${wiktionary ? "Related form" : "Possible base form"}: ${match.word.toUpperCase()}`;
        result.append(label);
      }
      const list = document.createElement("ol");
      for (const [part, definition] of match.entries) {
        const item = document.createElement("li");
        item.textContent = `${part}: ${definition}`;
        list.append(item);
      }
      result.append(list);
      if (wiktionary) {
        const source = document.createElement("a");
        source.href = `https://en.wiktionary.org/wiki/${encodeURIComponent(match.word)}#English`;
        source.target = "_blank";
        source.rel = "noopener noreferrer";
        source.textContent = `Wiktionary: ${match.word}`;
        result.append(source);
      }
    }
  } catch (error) {
    if (request !== definitionRequest || !$("word-dialog").open) return;
    result.textContent = `Definitions could not be loaded: ${error.message}. Select the word to try again.`;
  }
}
$("word-dialog").addEventListener("close", () => { definitionRequest++; });

function recallTile(tile, from = null) {
  placements = placements.filter(placement => placement.rackIndex !== tile.rackIndex);
  selected = tile.rackIndex;
  const zoomFrom = renderBoard({ deferZoom: true });
  renderRack();
  flyTile($("rack").querySelector(`[data-rack-index="${tile.rackIndex}"]`), from);
  animateZoom(zoomFrom);
  announce("Letter recalled and selected. Choose another square.");
}

function requestPlacement(index, rackIndex, from = null) {
  if (state.players[state.currentPlayer].rack[rackIndex] === "?") {
    selected = rackIndex;
    renderRack();
    blankTarget = { index, rackIndex };
    $("blank-dialog").showModal();
  } else {
    placeTile(index, rackIndex, state.players[state.currentPlayer].rack[rackIndex], from);
  }
}

function placeTile(index, rackIndex, letter, from = null) {
  clearTransientOnlineBoardNotice();
  placements = placements.filter(tile => tile.rackIndex !== rackIndex);
  placements.push({ index, rackIndex, letter });
  selected = null;
  const zoomFrom = renderBoard({ deferZoom: true });
  renderRack();
  const cell = $("board").querySelector(`[data-index="${index}"]`);
  if (from) flyTile(cell, from);
  else settleTile(cell);
  animateZoom(zoomFrom);
  announce(`${letter} placed. Choose another letter, or play your word.`);
  cell.focus({ preventScroll: true });
}
"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach(letter => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = letter;
  button.className = "blank-choice";
  button.addEventListener("click", () => {
    const target = blankTarget;
    $("blank-dialog").close();
    if (!target || locked) return;
    placeTile(target.index, target.rackIndex, letter);
  });
  $("blank-choices").append(button);
});
$("blank-dialog").addEventListener("close", () => { blankTarget = null; });

$("board-clear").addEventListener("click", () => {
  const flights = placements.map(tile => ({
    rackIndex: tile.rackIndex,
    from: tileMotionFrom($("board").querySelector(`[data-index="${tile.index}"]`))
  }));
  const zoomFrom = boardViewport.classList.contains("zoomed") ? $("board").getBoundingClientRect() : null;
  clearDraft();
  renderBoard({ deferZoom: true });
  renderRack();
  flights.forEach((flight, order) => flyTile($("rack").querySelector(`[data-rack-index="${flight.rackIndex}"]`), flight.from, { delay: order * 35 }));
  animateZoom(zoomFrom);
  announce("");
});
$("undo-letter").addEventListener("click", () => {
  if (exchanging || !placements.length) return;
  const tile = placements[placements.length - 1];
  recallTile(tile, tileMotionFrom($("board").querySelector(`[data-index="${tile.index}"]`)));
});
$("shuffle-rack").addEventListener("click", () => {
  if (!state || state.over || drawingTiles()) return;
  const letters = state.players[localPlayerIndex()].rack;
  const movable = movableRackIndices();
  const tileAt = rackIndex => $("rack").querySelector(`[data-rack-index="${rackIndex}"]`);
  const flights = movable.map(rackIndex => ({ rackIndex, from: tileMotionFrom(tileAt(rackIndex)) }));
  rackOrder = shuffleRackOrder(rackOrder, letters, movable);
  renderRack();
  flights.forEach(flight => flyTile(tileAt(flight.rackIndex), flight.from));
  const shown = rackOrder.filter(rackIndex => movable.includes(rackIndex))
    .map(rackIndex => letters[rackIndex] === "?" ? "blank" : letters[rackIndex]);
  announce(`Letters shuffled: ${shown.join(", ")}.`);
});
function commit(nextState, drawnCount = 0, playedIndices = []) {
  const actingPlayer = state.currentPlayer;
  const turnNumber = state.turn;
  pendingDraws[actingPlayer] = drawnCount;
  state = nextState;
  const boardId = selectedGameId ?? "local";
  if (playedIndices.length && nextState.players[actingPlayer]?.lastPlay) {
    const history = localPlayHistory.get(boardId) ?? [[], []];
    const play = nextState.players[actingPlayer].lastPlay;
    history[actingPlayer].push({ turn: turnNumber, words: [...play.words], score: play.score });
    localPlayHistory.set(boardId, history);
  }
  localLastPlay = playedIndices.length
    ? { boardId, key: `${boardId}:${nextState.turn}`, indices: [...playedIndices].sort((a, b) => a - b) }
    : null;
  if (state.over) pendingDraws = Array(state.players.length).fill(0);
  save();
  hideLetters();
  if (!state.over) $("handoff-heading").focus();
  else $("board-heading").focus();
}
$("play-word").addEventListener("click", () => {
  if (!onlineCanAct()) return;
  if (exchanging) return exchangeAction();
  if (outOfTries()) {
    const head = onlineGame.head;
    askConfirmation("You’re out of tries", "You’ve used all three tries, so this turn is skipped.", "End turn", () => skipMissedTurn(head));
    return;
  }
  const result = evaluateDraft();
  if (!result.valid) {
    announce(result.error, true);
    return;
  }
  const action = { action: "play", fresh: Boolean(state.freshTilesUsed), placements: placements.map(tile => ({ ...tile })) };
  const head = onlineGame?.head;
  if (state.hardcore) {
    const { heading, description } = tryPrompt(result, TRIES_PER_TURN - currentMisses().length);
    askConfirmation(heading, description, "Play word", () => tryHardcorePlay(action, head));
    return;
  }
  askConfirmation(`Play for ${result.score} points?`, `${result.words.join(", ")}. This ends your turn and sends it to your opponent.`, "Play word", () => {
    if (onlineGame) return commitOnlineTurn(action, head);
    const drawnCount = Math.min(7 - state.players[state.currentPlayer].rack.length + placements.length, state.bag.length);
    const playedIndices = placements.map(tile => tile.index);
    commit(playMove(state, placements, boardDictionary()), drawnCount, playedIndices);
  });
});
function skipMissedTurn(head, reason = "") {
  return commitOnlineTurn({ action: "miss", fresh: Boolean(state.freshTilesUsed) }, head,
    { notice: `${reason} You’re out of tries, so your turn was skipped.`.trim(), noticeMs: 9000 });
}
async function tryHardcorePlay(action, head) {
  if (!onlineCanAct() || onlineGame?.head !== head) {
    throw new Error("The game changed. Review the board before trying again.");
  }
  const result = submitPlay(gameService.friends.owner, onlineGame.id, state, action.placements, boardDictionary());
  if (result.valid) return commitOnlineTurn(action, head);
  if (!result.left) return skipMissedTurn(head, result.message);
  updatePreview();
  announce(`${result.message} ${result.left === 1 ? "You have one last try." : `You have ${result.left} tries left.`}`, true);
}
function askConfirmation(heading, description, label, action, available = true) {
  $("confirm-heading").textContent = heading;
  $("confirm-description").textContent = description;
  $("confirm-action").textContent = label;
  $("confirm-action").disabled = !available;
  confirmAction = action;
  $("confirm-dialog").showModal();
}
$("confirm-action").addEventListener("click", async () => {
  const action = confirmAction;
  $("confirm-dialog").close();
  if (!action) return;
  try {
    await action();
  } catch (error) {
    reportError(`That turn could not be completed: ${error.message}`);
  }
});
$("confirm-dialog").addEventListener("close", () => {
  if (!$("confirm-dialog").open) confirmAction = null;
});
$("pass-turn").addEventListener("click", () => {
  if (!onlineCanAct()) return;
  const head = onlineGame?.head;
  const action = { action: "pass", fresh: Boolean(state.freshTilesUsed) };
  askConfirmation("Pass this turn?", "This ends your turn and sends it to your opponent.",
  "Pass turn", () => onlineGame ? commitOnlineTurn(action, head) : commit(passTurn(state)));
});
function exchangeAction() {
  if (!onlineCanAct()) return;
  if (state.bag.length < 7) {
    askConfirmation("Exchange unavailable", "You need at least seven letters in the bag to exchange.", "Choose letters", null, false);
    return;
  }
  if (!exchanging) {
    askConfirmation("Exchange letters?", "Choose letters from your rack to exchange. Unplayed letters return to your rack. The exchange ends your turn and needs at least seven tiles in the bag.", "Choose letters", () => {
      clearTransientOnlineBoardNotice();
      clearDraft();
      announce("");
      exchanging = true;
      renderBoard();
      renderRack();
      announce("Choose the letters you’d like to exchange.");
    });
  } else if (!exchangeSelection.size) {
    announce("Select at least one letter to exchange, or cancel.", true);
  } else {
    const indices = [...exchangeSelection];
    const head = onlineGame?.head;
    const action = { action: "exchange", fresh: Boolean(state.freshTilesUsed), rackIndices: indices };
    askConfirmation(`Exchange ${indices.length} letters?`, "You’ll draw fresh letters. This uses your turn.",
      "Exchange letters", () => onlineGame ? commitOnlineTurn(action, head) : commit(exchangeTiles(state, indices), indices.length));
  }
}
$("swap-tiles").addEventListener("click", exchangeAction);
$("fresh-tiles").addEventListener("click", () => {
  if (!onlineCanAct()) return;
  if (!getFreshTilesRemaining(state) || state.freshTilesUsed || state.bag.length + state.players[state.currentPlayer].rack.length < 7) {
    askConfirmation("Fresh tiles unavailable", $("fresh-tiles-help").textContent, "Draw fresh tiles", null, false);
    return;
  }
  const remaining = getFreshTilesRemaining(state);
  const head = onlineGame?.head;
  askConfirmation("Draw fresh tiles?", `All your letters, including any on the board, return to the bag before you draw seven. Some may come back. Your turn continues. You have ${remaining} Fresh tiles ${remaining === 1 ? "use" : "uses"} left, including this one.`, "Draw fresh tiles", () => {
    if (onlineGame) return drawOnlineFreshTiles(head);
    const next = redrawTiles(state);
    clearDraft();
    state = next;
    pendingDraws[state.currentPlayer] = 7;
    save();
    render();
    startTileDraw();
    if (!drawingTiles()) announce("Your fresh letters are ready.");
  });
});
function renderHintDialog(message = "") {
  const { best, hint, beaten, remaining, usedThisTurn } = currentHints();
  $("hint-best-word").textContent = best ? best.words.join(" + ") : "No word yet";
  $("hint-best-word").classList.toggle("empty", !best);
  $("hint-best-points").hidden = !best;
  $("hint-best-points").textContent = best ? `${best.score} ${best.score === 1 ? "point" : "points"}` : "";
  const left = `You have ${remaining} ${remaining === 1 ? "hint" : "hints"} left this game.`;
  $("hint-message").textContent = message || (hint ? hintText(hint, best)
    : beaten ? `Nice! That matches or beats this turn’s hint. ${left}`
      : usedThisTurn ? `You already used a hint this turn, before drawing fresh tiles. ${left}`
        : !remaining ? "You have used all five hints for this game."
          : `${best ? "Want to beat it?" : "Need a start?"} A hint marks a square and a direction for a ${best ? "higher-scoring word" : "word you can play"}. ${left}`);
  $("hint-spend").textContent = hint ? "Show on board" : best ? "Find a better word" : "Find a word";
  $("hint-spend").disabled = Boolean(message) || (!hint && (usedThisTurn || !remaining));
}

$("hint").addEventListener("click", () => {
  if (!currentHints() || !onlineCanEdit() || exchanging || drawingTiles()) return;
  renderHintDialog();
  $("hint-dialog").showModal();
});
$("hint-spend").addEventListener("click", async () => {
  const status = currentHints();
  if (!status || !onlineCanEdit()) return;
  if (status.hint) {
    $("hint-dialog").close();
    showHint(status);
    return;
  }
  const { id, head } = onlineGame;
  $("hint-spend").disabled = true;
  $("hint-spend").textContent = "Looking…";
  await new Promise(resolve => setTimeout(resolve, 30));
  if (!$("hint-dialog").open || onlineGame?.id !== id || onlineGame.head !== head || locked || !onlineCanEdit()) return;
  try {
    if (useHint(gameService.friends.owner, id, state, boardDictionary())) {
      $("hint-dialog").close();
      updateHintControl();
      showHint(currentHints());
    } else {
      renderHintDialog(status.best ? "Nothing scores higher. You found the best play, so no hint was used."
        : "No word can be played with these letters, so no hint was used.");
    }
  } catch (error) {
    renderHintDialog(`Couldn’t find a hint: ${error.message}`);
  }
});
$("reveal-rack")?.addEventListener("click", () => {
  if (!state) return openNewGame();
  locked = false;
  render();
  announce("");
  startTileDraw();
  $("rack").querySelector("button")?.focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state && !state.over) hideLetters();
  else if (!document.hidden && activeScreen === "board" && onlineGame
    && !onlineBoardLoading && !onlineBoardError) {
    locked = false;
    render();
    startTileDraw();
  }
});

async function loadDictionary() {
  $("dictionary-status").classList.remove("ready");
  $("dictionary-status").textContent = "Loading dictionary…";
  $("dictionary-retry").hidden = true;
  try {
    const loaded = new Map(await Promise.all([...DICTIONARY_FILES].map(async ([hash, file]) => {
      const response = await fetch(`./${file}`);
      if (!response.ok) throw new Error(`Dictionary request failed (${response.status}).`);
      const text = await response.text();
      const words = text.split(/\r?\n/).filter(word => /^[a-z]{2,15}$/.test(word));
      if (words.length < 100000 || !words.includes("cat")) throw new Error("The dictionary file is incomplete.");
      const verified = Boolean(globalThis.crypto?.subtle) && await hashDictionary(text) === hash;
      return [hash, { words: new Set(words.map(word => word.toUpperCase())), verified }];
    })));
    dictionary = loaded.get(DICTIONARY_HASH).words;
    dictionaries = new Map([...loaded].map(([hash, { words }]) => [hash, words]));
    dictionariesVerified = [...loaded.values()].every(({ verified }) => verified);
    $("dictionary-status").classList.add("ready");
    $("dictionary-status").textContent = "English dictionary ready.";
    if ($("app-error").dataset.source === "dictionary") $("app-error").hidden = true;
    if (state && !locked && !state.over) updatePreview();
    syncGameService();
  } catch (error) {
    $("dictionary-status").textContent = `Dictionary unavailable: ${error.message}`;
    $("dictionary-retry").hidden = false;
    reportError("Word checking could not load. Open Menu → About to retry.", "dictionary");
  } finally {
    dictionarySettled = true;
    renderHome();
    finishStartup();
  }
}
$("dictionary-retry").addEventListener("click", loadDictionary);

let friendService = null;
let gameService = null;
let dictionariesVerified = false;
let socialNotice = "";
let socialListKey = "";
let onlineNotice = "";
let onlineRenderVersion = 0;
let onlineListKey = "";
const onlineBusy = new Set();
let statsGames = [];
let statsHistoryReady = false;
let statsError = "";
let statsVersion = 0;

function recordLabel(record) {
  const percentage = record.winPercentage === null ? "—" : `${Math.round(record.winPercentage * 10) / 10}%`;
  return `${record.wins} wins · ${record.losses} losses · ${record.ties} ties · ${record.played} played · ${percentage} wins · ${record.winLossRatio ?? "—"} win/loss`;
}

function renderStats() {
  const status = $("stats-status");
  $("stats-content").hidden = true;
  $("stats-empty").hidden = true;
  if (!friendService) {
    status.textContent = "Create your name to start keeping a private record.";
    return;
  }
  try {
    const records = readSummaries(friendService.secret, friendService.storage);
    const { stats, excluded, unavailable } = statsForGames(records, statsGames, friendService.owner);
    const friends = friendService.state().friends;
    const friendName = peer => friends.find(friend => friend.pubkey === peer)?.name ?? "Friend unavailable";
    const notices = [
      statsError,
      excluded ? `${excluded} saved ${excluded === 1 ? "result needs" : "results need"} attention and ${excluded === 1 ? "is" : "are"} excluded.` : "",
      unavailable ? "Some game history is unavailable; saved results are included." : "",
      !statsHistoryReady ? "Still checking game history; these stats may be incomplete." : ""
    ];
    status.textContent = notices.filter(Boolean).join(" ") || "Only completed online games are counted.";
    if (!stats.overall.played) {
      $("stats-empty").hidden = false;
      return;
    }
    $("stats-content").hidden = false;
    $("stats-overall").textContent = recordLabel(stats.overall);
    $("stats-friends").replaceChildren();
    for (const record of stats.friends) {
      const item = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = friendName(record.peer);
      const detail = document.createElement("p");
      detail.textContent = recordLabel(record);
      item.append(name);
      const friend = friends.find(person => person.pubkey === record.peer);
      if (friend) item.append(friendInfo(friend));
      item.append(detail);
      $("stats-friends").append(item);
    }
    const bestGame = stats.bestGame
      ? `${stats.bestGame.score}–${stats.bestGame.opponentScore} with ${friendName(stats.bestGame.peer)}` : "—";
    const bestPlay = stats.bestPlay ? `${stats.bestPlay.words.join(" + ")} · ${stats.bestPlay.score} points` : "—";
    const longestWord = stats.longestWord ? `${stats.longestWord.word} · ${stats.longestWord.word.length} letters` : "—";
    const values = [
      ["Best game", bestGame], ["Average score", stats.averageScore === null ? "—" : stats.averageScore.toFixed(1)],
      ["Best play", bestPlay], ["Longest word", longestWord], ["Seven-letter plays", stats.sevenLetterPlays],
      ["Words played", stats.wordsPlayed], ["Different words", stats.uniqueWords], ["Total points", stats.totalPoints]
    ];
    $("stats-bests").replaceChildren();
    for (const [label, value] of values) {
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = String(value);
      $("stats-bests").append(term, detail);
    }
  } catch (error) {
    status.textContent = `Couldn’t open your statistics: ${error.message}`;
  }
}

async function updateStats(service, result) {
  const version = ++statsVersion;
  statsGames = result.games;
  statsHistoryReady = onlineConnectionReady(result);
  renderHome();
  try {
    const completed = result.games.filter(game => game.status === "finished")
      .map(game => summarizeGame(game, service.friends.owner));
    const existing = readSummaries(service.friends.secret, service.friends.storage);
    // A saved result that disagrees with history is reported as excluded; it must not block other games.
    const savedIds = new Set(existing.map(summary => summary.gameId));
    const fresh = completed.filter(summary => !savedIds.has(summary.gameId));
    if (fresh.length) {
      await saveSummaries(service.friends.secret, fresh, {
        storage: service.friends.storage, locks: service.friends.locks
      });
    }
    if (version !== statsVersion || service !== gameService) return;
    statsError = "";
  } catch (error) {
    if (version !== statsVersion || service !== gameService) return;
    statsError = `Couldn’t save completed-game statistics: ${error.message}`;
  }
  renderStats();
}

function onlineConnectionReady(result) {
  return !result.incomplete && result.statuses.some(status => status.state === "ready");
}

function onlineDrawnCount(previous, game, playerIndex) {
  if (!previous || !game?.state || game.state.over || previous.currentPlayer !== playerIndex) return 0;
  const rackLength = game.state.players[playerIndex]?.rack.length ?? 0;
  const transcript = game.turns?.at(-1)?.body?.turn?.transcript;
  if (transcript?.action === "exchange") return Math.min(transcript.rackIndices?.length ?? 0, rackLength);
  if (transcript?.action === "pass") return 0;
  return Math.min(Math.max(0, previous.bag.length - game.state.bag.length), rackLength);
}

function setOnlineBoardNotice(message, { autoClearMs = 0 } = {}) {
  clearTimeout(onlineBoardNoticeTimer);
  onlineBoardNoticeTimer = null;
  onlineBoardNotice = message;
  if (message && autoClearMs > 0) {
    onlineBoardNoticeTimer = setTimeout(() => {
      onlineBoardNoticeTimer = null;
      if (onlineBoardNotice !== message) return;
      onlineBoardNotice = "";
      if (activeScreen === "board") render();
    }, autoClearMs);
  }
}

function clearTransientOnlineBoardNotice() {
  if (!onlineBoardNoticeTimer) return;
  setOnlineBoardNotice("");
  if (!onlineBoardError && !onlineGame?.issue && !onlineBoardLoading && !onlineBusy.has(`board:${onlineGame?.id}`) && onlineReady) {
    $("online-board-status").textContent = "";
    $("online-board-status").hidden = true;
  }
}

async function applyOnlineBoard(game, result, force = false) {
  if (!onlineGame || onlineGame.id !== game.id || !gameService) return;
  const service = gameService;
  const changed = onlineGame.head !== game.head;
  const previousState = state;
  const oldStatus = onlineGame.status;
  const previousReady = onlineReady;
  onlineGame = game;
  onlineReady = onlineConnectionReady(result);
  if (!changed && !force) {
    if (oldStatus !== game.status || previousReady !== onlineReady) render();
    return;
  }
  const version = ++onlineBoardVersion;
  clearTimeout(drawTimer);
  drawTimer = null;
  if (changed) {
    const ownLatestTurn = game.turns?.at(-1)?.author === service.friends.owner;
    const interruptedDraft = placements.length > 0 || exchanging || $("confirm-dialog").open || $("blank-dialog").open;
    clearDraft();
    $("confirm-dialog").close();
    $("blank-dialog").close();
    $("hint-dialog").close();
    if (!onlineBusy.has(`board:${game.id}`) && (!ownLatestTurn || interruptedDraft)) {
      setOnlineBoardNotice("The game was updated. Review the board before playing.", { autoClearMs: 4500 });
    }
    locked = true;
  }
  state = game.state;
  const ownerIndex = localPlayerIndex();
  let drawnCount = changed ? onlineDrawnCount(previousState, game, ownerIndex) : 0;
  if (!changed && force && !game.state.over && !(game.turns?.length) && !seenInitialDraws.has(game.id)) {
    seenInitialDraws.add(game.id);
    drawnCount = game.state.players[ownerIndex]?.rack.length ?? 0;
  }
  pendingDraws = Array(game.state.players.length).fill(0);
  onlineDraftHash = null;
  onlineBoardLoading = true;
  onlineBoardError = "";
  render();
  try {
    if (game.status === "active" && game.players[game.state.currentPlayer] === service.friends.owner) {
      const saved = await service.currentDraft(game);
      if (saved?.pendingDraws) {
        drawnCount = saved.pendingDraws;
        await service.updateDrawProgress(game.id, 0, { expectedHead: game.head });
      }
      if (version !== onlineBoardVersion || service !== gameService || onlineGame?.head !== game.head) return;
      if (saved) {
        state = saved.draft.state;
        onlineDraftHash = saved.draft.hash;
      }
    }
    if (version !== onlineBoardVersion || service !== gameService || onlineGame?.head !== game.head) return;
    if (drawnCount > 0 && !state.over) pendingDraws[ownerIndex] = drawnCount;
    onlineBoardLoading = false;
    if (!document.hidden && activeScreen === "board") locked = false;
    render();
    startTileDraw();
  } catch (error) {
    if (version !== onlineBoardVersion || service !== gameService || onlineGame?.head !== game.head) return;
    onlineBoardLoading = false;
    onlineBoardError = `Couldn’t open this turn: ${error.message}`;
    render();
  }
}

async function openOnlineBoard(game, result, navigationMode = "push") {
  hideLetters();
  onlineGame = game;
  onlineReady = onlineConnectionReady(result);
  setOnlineBoardNotice("");
  onlineBoardError = "";
  onlineBoardLoading = true;
  state = game.state;
  pendingDraws = Array(game.state.players.length).fill(0);
  focusedCell = Math.floor(state.board.length / 2);
  render();
  showScreen("board", navigationMode);
  await applyOnlineBoard(game, result, true);
}

async function commitOnlineTurn(action, expectedHead, { notice = "", noticeMs = 3000 } = {}) {
  const service = gameService;
  const game = onlineGame;
  if (!service || !game || !onlineCanAct() || game.head !== expectedHead) {
    throw new Error("The game changed. Review the board before trying again.");
  }
  const key = `board:${game.id}`;
  onlineBusy.add(key);
  setOnlineBoardNotice("");
  render();
  try {
    const result = await service.commitTurn(game.id, action, { expectedHead, expectedDraftHash: onlineDraftHash });
    if (onlineGame?.id === game.id && service === gameService) {
      clearDraft();
      if (messageSent(result.item)) setOnlineBoardNotice(notice || "Turn sent.", { autoClearMs: noticeMs });
      else setOnlineBoardNotice(`${notice} Turn saved but not sent. Go to Home, then View your games to retry.`.trim());
    }
  } catch (error) {
    if (onlineGame?.id === game.id && service === gameService) {
      // The board banner (with its retry button) already surfaces this error;
      // rethrowing would make the confirm handler show the same failure twice.
      onlineBoardError = `Couldn’t complete this turn: ${error.message}`;
    } else {
      reportError(`That turn could not be completed: ${error.message}`);
    }
  } finally {
    onlineBusy.delete(key);
    if (onlineGame?.id === game.id) render();
    scheduleOnlineGames();
  }
}

async function drawOnlineFreshTiles(expectedHead) {
  const service = gameService;
  const game = onlineGame;
  if (!service || !game || !onlineCanAct() || game.head !== expectedHead) {
    throw new Error("The game changed. Review the board before trying again.");
  }
  const key = `board:${game.id}`;
  onlineBusy.add(key);
  render();
  try {
    await service.freshTiles(game.id, { expectedHead });
    if (onlineGame?.id === game.id && service === gameService) {
      clearDraft();
      const result = await service.games();
      const current = result.games.find(item => item.id === game.id);
      if (!current) throw new Error("The game is no longer available.");
      await applyOnlineBoard(current, result, true);
    }
  } finally {
    onlineBusy.delete(key);
    if (onlineGame?.id === game.id) render();
    scheduleOnlineGames();
  }
}

$("online-board-retry").addEventListener("click", async () => {
  const service = gameService;
  const id = onlineGame?.id;
  if (!service || !id) return;
  try {
    const result = await service.games();
    const game = result.games.find(item => item.id === id);
    if (!game) throw new Error("This game is no longer available.");
    await applyOnlineBoard(game, result, true);
  } catch (error) {
    onlineBoardError = `Couldn’t open this turn: ${error.message}`;
    render();
  }
});

function syncGameService() {
  const previous = gameService;
  if (!friendService || !dictionary || !dictionariesVerified) {
    gameService = null;
  } else if (gameService?.friends !== friendService || gameService.dictionaries !== dictionaries) {
    gameService = new GameService(friendService, {
      dictionaries, onChange: scheduleOnlineGames
    });
  }
  if (onlineGame && (!gameService || !onlineGame.players.includes(gameService.friends.owner))) {
    onlineBoardVersion++;
    onlineGame = null;
    state = null;
    pendingDraws = Array(state?.players?.length ?? 2).fill(0);
    hideLetters();
    if (!accountTransition) reportError("Your account changed. Open your games again.");
  }
  if (previous !== gameService) {
    statsVersion++;
    statsGames = [];
    statsHistoryReady = false;
    statsError = "";
    localGamesSettled = false;
    localGamesLoaded = false;
  }
  renderHome();
  renderStats();
  scheduleOnlineGames();
}

function scheduleOnlineGames() {
  const version = ++onlineRenderVersion;
  queueMicrotask(() => renderOnlineGames(version));
}

async function onlineAction(key, action) {
  if (onlineBusy.has(key)) return;
  onlineBusy.add(key);
  onlineNotice = "Sending…";
  scheduleOnlineGames();
  try {
    const result = await action();
    onlineNotice = messageSent(result.item)
      ? (result.errors.length ? "Sent. One connection still needs to catch up." : "Sent.")
      : "Not sent yet. Reconnect and retry.";
  } catch (error) {
    onlineNotice = error.message;
  } finally {
    onlineBusy.delete(key);
    scheduleOnlineGames();
  }
}

function onlineButton(label, key, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-secondary";
  button.textContent = label;
  button.disabled = onlineBusy.has(key);
  button.addEventListener("click", () => onlineAction(key, action));
  return button;
}

const FLAG_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5.5 21V3.5M5.5 4.5h11.5l-2.6 4 2.6 4H5.5"/></svg>';
let resignTarget = null;

function resignButton(game, name) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-resign";
  button.innerHTML = `${FLAG_ICON}<span>Resign</span>`;
  button.setAttribute("aria-label", `Resign game with ${name}`);
  button.disabled = onlineBusy.has(game.id);
  button.addEventListener("click", () => openResignDialog(game, name));
  return button;
}

function openResignDialog(game, name) {
  const service = gameService;
  if (!service || game.status !== "active") return;
  const mine = game.players.indexOf(service.friends.owner);
  resignTarget = { service, id: game.id, head: game.head, name };
  $("resign-heading").textContent = `Resign from your game with ${name}?`;
  $("resign-description").textContent = `The other players will be told you resigned. This can’t be undone.`;
  const cells = game.state.players.map((player, index) => [index === mine ? "You" : player.name, player.score]).map(([label, score]) => {
    const cell = document.createElement("span");
    const who = document.createElement("span");
    who.textContent = label;
    const points = document.createElement("strong");
    points.textContent = score;
    cell.append(who, points);
    return cell;
  });
  $("resign-scores").replaceChildren(...cells);
  $("resign-feedback").hidden = true;
  $("resign-feedback").textContent = "";
  $("resign-confirm").disabled = false;
  $("resign-dialog").showModal();
}

$("resign-confirm").addEventListener("click", async () => {
  const target = resignTarget;
  if (!target || target.service !== gameService) {
    $("resign-dialog").close();
    return;
  }
  $("resign-confirm").disabled = true;
  $("resign-feedback").classList.remove("error");
  $("resign-feedback").textContent = "Resigning…";
  $("resign-feedback").hidden = false;
  onlineBusy.add(target.id);
  scheduleOnlineGames();
  try {
    const result = await target.service.resign(target.id, { expectedHead: target.head });
    // showScreen clears one-shot notices when the user navigates away from
    // Your games; don't resurrect one after the request completes.
    if (activeScreen === "games") {
      onlineNotice = messageSent(result.item)
        ? `You resigned. ${target.name} has been told they won.`
        : "Resignation saved but not sent yet. Reconnect and use Retry on the game.";
    }
    if (resignTarget === target) $("resign-dialog").close();
  } catch (error) {
    if (resignTarget === target) {
      $("resign-feedback").classList.add("error");
      $("resign-feedback").textContent = `Couldn’t resign: ${error.message}`;
      $("resign-confirm").disabled = false;
    }
  } finally {
    onlineBusy.delete(target.id);
    scheduleOnlineGames();
  }
});
$("resign-dialog").addEventListener("close", () => { resignTarget = null; });

function selectedOnlineFriend() {
  return [...$("online-game-friend").querySelectorAll("input:checked")].map(input => input.value);
}

function updateOnlineFriendInfo() {
  const selected = selectedOnlineFriend();
  const friends = gameService?.friends.state().friends.filter(person => selected.includes(person.pubkey)) ?? [];
  $("online-game-send").disabled = !friends.length || friends.length > 3 || onlineBusy.has("request");
  $("online-game-send").textContent = friends.length
    ? `Invite ${friends.map(friend => friend.name).join(", ")}`
    : "Choose one to three friends";
}

function friendPickerOption(friend, unread = 0) {
  const row = document.createElement("div");
  row.className = "friend-option-row";
  const option = document.createElement("label");
  option.className = "friend-option";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.name = "online-game-friend";
  input.value = friend.pubkey;
  const text = document.createElement("span");
  text.className = "friend-option-text";
  const name = document.createElement("strong");
  name.textContent = friend.name;
  const code = document.createElement("span");
  code.textContent = friend.code;
  text.append(name, code);
  const check = document.createElement("span");
  check.className = "friend-option-check";
  check.setAttribute("aria-hidden", "true");
  option.append(input, avatarFor(friend.name), text, check);
  row.append(option, createChatButton({ scope: "friend", peer: friend.pubkey, name: friend.name, unread }));
  return row;
}

const GAME_GROUP_ORDER = { now: 0, waiting: 1, past: 2 };
const GAME_TONE_ORDER = { won: 0, turn: 1, invite: 2, alert: 3, waiting: 4, done: 5 };
let newGamePanelHadGames = null;

function gameCardStatus(game, owner, seen = new Set()) {
  if (game.status === "active") {
    return game.players[game.state.currentPlayer] === owner
      ? { group: "now", tone: "turn", pill: "Your turn", detail: "Your turn." }
      : { group: "waiting", tone: "waiting", pill: "Their turn", detail: "Waiting for another player." };
  }
  if (game.status === "pending") {
    return game.canRespond
      ? { group: "now", tone: "invite", pill: "New request", detail: "Wants to start a game with you." }
      : { group: "waiting", tone: "waiting", pill: "Invited", detail: "Waiting for them to accept." };
  }
  if (game.status === "finished" && game.resignation) {
    if (game.resignation.players.length > 1) return { group: "past", tone: "done", pill: "Resigned", detail: "Several players resigned." };
    if (game.resignation.players.includes(owner)) return { group: "past", tone: "done", pill: "You resigned", detail: "You resigned." };
    return seen.has(game.id)
      ? { group: "past", tone: "done", pill: "You won", detail: "Your friend resigned." }
      : { group: "now", tone: "won", pill: "You won!", detail: "Your friend resigned." };
  }
  if (game.status === "finished") {
    const mine = game.state?.players[game.players.indexOf(owner)]?.score;
    const high = Math.max(...(game.state?.players.map(player => player.score) ?? []));
    const winners = game.state?.players.filter(player => player.score === high).length ?? 0;
    const pill = mine === undefined ? "Finished" : mine !== high ? "You lost" : winners > 1 ? "Tie game" : "You won";
    return { group: "past", tone: "done", pill, detail: "Game complete." };
  }
  if (game.status === "declined") return { group: "past", tone: "done", pill: "Declined", detail: "Request declined." };
  return { group: "now", tone: "alert", pill: game.status === "not-sent" ? "Not sent" : "Needs attention", detail: "This game needs attention." };
}

function gameCard({ name, sub, status, detail, scores, actions = [] }) {
  const card = document.createElement("article");
  card.className = `game-card tone-${status.tone ?? "waiting"}`;
  card.setAttribute("aria-label", `${name}, ${status.pill}`);
  const head = document.createElement("div");
  head.className = "game-card-head";
  const text = document.createElement("div");
  text.className = "game-card-title";
  const title = document.createElement("strong");
  title.textContent = name;
  text.append(title);
  if (sub) {
    const subline = document.createElement("span");
    subline.textContent = sub;
    text.append(subline);
  }
  const pill = document.createElement("span");
  pill.className = "game-pill";
  pill.textContent = status.pill;
  head.append(avatarFor(name), text, pill);
  card.append(head);
  if (scores) {
    const row = document.createElement("div");
    row.className = "game-card-scores";
    for (const [label, score, leading] of scores) {
      const cell = document.createElement("span");
      if (leading) cell.className = "leading";
      const who = document.createElement("span");
      who.textContent = label;
      const points = document.createElement("strong");
      points.textContent = score;
      cell.append(who, points);
      row.append(cell);
    }
    card.append(row);
  }
  if (detail) {
    const note = document.createElement("p");
    note.className = "game-card-detail";
    note.textContent = detail;
    card.append(note);
  }
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "game-card-actions";
    row.append(...actions);
    card.append(row);
  }
  return card;
}

function gameGroupHeading(text, count) {
  const heading = document.createElement("h2");
  heading.className = "field-label games-group-heading";
  heading.textContent = text;
  if (count !== undefined) {
    const badge = document.createElement("span");
    badge.className = "games-group-count";
    badge.textContent = count;
    heading.append(badge);
  }
  return heading;
}

// Lay out cards so games that need you come first, then waiting games, with finished games tucked away.
function renderGameGroups(list, entries) {
  const ordered = entries.map((entry, order) => ({ ...entry, order })).sort((a, b) =>
    GAME_GROUP_ORDER[a.status.group] - GAME_GROUP_ORDER[b.status.group]
      || GAME_TONE_ORDER[a.status.tone] - GAME_TONE_ORDER[b.status.tone] || a.order - b.order);
  const groups = { now: [], waiting: [], past: [] };
  for (const entry of ordered) groups[entry.status.group ?? "waiting"].push(entry);
  const nodes = [];
  if (groups.now.length) nodes.push(gameGroupHeading("Your move", groups.now.length), ...groups.now.map(gameCard));
  if (groups.waiting.length) nodes.push(gameGroupHeading("Waiting on friends"), ...groups.waiting.map(gameCard));
  if (!groups.now.length && !groups.waiting.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No games in progress. Start one below.";
    nodes.push(empty);
  }
  if (groups.past.length) {
    const past = document.createElement("details");
    past.className = "past-games";
    past.open = list.querySelector(".past-games")?.open ?? false;
    const summary = document.createElement("summary");
    summary.textContent = `Finished games (${groups.past.length})`;
    past.append(summary, ...groups.past.map(gameCard));
    nodes.push(past);
  }
  list.replaceChildren(...nodes);
  const hasGames = groups.now.length + groups.waiting.length > 0;
  if (newGamePanelHadGames !== hasGames) {
    $("new-game-panel").open = !hasGames;
    newGamePanelHadGames = hasGames;
  }
}

async function renderOnlineGames(version) {
  const service = gameService;
  const status = $("online-games-status");
  const select = $("online-game-friend");
  if (!service) {
    $("online-game-form").hidden = true;
    select.replaceChildren();
    delete select.dataset.optionsKey;
    $("online-game-send").disabled = true;
    $("online-games-find-friend").hidden = true;
    if (!dictionarySettled && bootSnapshot?.games?.length) {
      const key = JSON.stringify({ boot: bootSnapshot.games });
      if (key !== onlineListKey) {
        onlineListKey = key;
        renderGameGroups($("online-games-list"), bootSnapshot.games.map(game => ({
          name: game.name ?? game.title,
          sub: game.sub,
          status: { group: game.group ?? "waiting", tone: game.tone ?? "waiting", pill: game.pill ?? game.detail },
          detail: game.name ? "" : game.detail
        })));
      }
      status.textContent = "Opening your saved games…";
      return;
    }
    $("online-games-list").replaceChildren();
    onlineListKey = "";
    status.textContent = !globalThis.crypto?.subtle ? "Online games need a secure HTTPS connection."
      : !friendService ? "Create your name and add a friend to send a game request."
        : !dictionary ? "Waiting for the dictionary."
        : "Online games are unavailable because the dictionary version does not match.";
    return;
  }
  try {
    const friends = service.friends.state().friends;
    $("online-game-form").hidden = friends.length === 0;
    $("online-games-find-friend").hidden = friends.length > 0;
    if (!friends.length) {
      const waiting = service.friends.state().requests.find(request => request.outgoing
        && request.status === "pending" && request.delivery !== "not-sent");
      $("online-games-find-friend-copy").textContent = waiting
        ? `Waiting for ${waiting.person?.name ?? "your friend"} to accept your friend request. Once they do, you can invite them to a game.`
        : "Add a friend to start playing. Once they accept, you can invite them to a game.";
    }
    const result = await service.games();
    if (version !== onlineRenderVersion || service !== gameService) return;
    latestOnlineGames = result.games;
    localGamesLoaded = true;
    updateStats(service, result);
    if (onlineGame) {
      const current = result.games.find(game => game.id === onlineGame.id);
      if (current?.state && current.head) {
        applyOnlineBoard(current, result).catch(error => {
          if (service !== gameService || onlineGame?.id !== current.id) return;
          onlineReady = false;
          onlineBoardError = `Couldn’t update this game: ${error.message}`;
          render();
        });
      } else {
        onlineReady = false;
        onlineBoardError = "This game’s history is unavailable. It has not been replaced.";
        render();
      }
    }
    const unsent = readOutbox(service.friends.secret, service.friends.storage)
      .filter(item => !messageSent(item))
      .map(item => ({ item, message: openMessage(item.wrappers.sender, service.friends.secret) }));
    const previous = new Set(selectedOnlineFriend());
    const { chats, seen: chatSeen } = currentChats(result.games);
    const friendUnread = new Map(friends.map(friend => [
      friend.pubkey,
      countUnread(chats.friends.get(friend.pubkey), chatSeen.get(threadKey({ peer: friend.pubkey })))
    ]));
    const gameUnread = new Map(result.games.map(game => [
      game.id,
      countUnread(chats.games.get(game.id), chatSeen.get(threadKey({ peer: game.peer, gameId: game.id })))
    ]));
    const optionsKey = JSON.stringify(friends.map(friend => [friend.pubkey, friend.name, friend.code, friendUnread.get(friend.pubkey) ?? 0]));
    if (select.dataset.optionsKey !== optionsKey) {
      select.replaceChildren(...friends.map(friend => friendPickerOption(friend, friendUnread.get(friend.pubkey) ?? 0)));
      for (const input of select.querySelectorAll("input")) input.checked = previous.has(input.value);
      select.dataset.optionsKey = optionsKey;
    }
    updateOnlineFriendInfo();
    const key = JSON.stringify({ games: result.games, friends, busy: [...onlineBusy],
      seen: [...readSeenResults(service.friends.owner)],
      gameUnread: [...gameUnread.entries()], notice: onlineNotice });
    if (key !== onlineListKey) {
      onlineListKey = key;
      const owner = service.friends.owner;
      const seen = readSeenResults(owner);
      const previews = [];
      const entries = [];
      const peerGames = new Map();
      for (const game of result.games) {
        if (!peerGames.has(game.peer)) peerGames.set(game.peer, []);
        peerGames.get(game.peer).push(game.id);
      }
      for (const ids of peerGames.values()) ids.sort();
      for (const game of result.games) {
        const name = game.players.map((key, index) => key === owner ? "" :
          game.state?.players[index]?.name ?? friends.find(person => person.pubkey === key)?.name ?? "A friend")
          .filter(Boolean).join(", ");
        const ids = peerGames.get(game.peer);
        const number = ids.length > 1 ? `Game ${ids.indexOf(game.id) + 1}` : "";
        const status = gameCardStatus(game, owner, seen);
        const sub = [number, game.state?.hardcore ? "Hardcore" : "", game.state ? `Turn ${game.state.turn}` : "Game request"].filter(Boolean).join(" · ");
        let detail = game.issue || (["invite", "alert"].includes(status.tone) ? status.detail : "");
        if (!game.issue && game.resignation) {
          detail = game.resignation.players.length > 1 ? "Several players resigned."
            : game.resignation.players.includes(owner) ? "You resigned this game."
              : status.tone === "won" ? `${name} resigned. You win!` : `${name} resigned.`;
        }
        const actions = [];
        if (game.status === "pending" && game.canRespond) {
          const accept = onlineButton("Accept", game.id, () => service.respondGame(game.id, "accept"));
          accept.className = "btn btn-primary";
          actions.push(accept, onlineButton("Decline", game.id, () => service.respondGame(game.id, "decline")));
        } else if (game.status === "not-sent") {
          const pending = unsent.find(entry => entry.message.body?.gameId === game.id
            && ["game-request", "game-response", "turn", "resign"].includes(entry.message.type));
          if (pending) actions.push(onlineButton("Retry", game.id, () => service.friends.retry(pending.item.id)));
          else detail = `${detail} Delivery status cannot be recovered on this device.`.trim();
        } else if (game.status === "active") {
          actions.push(resignButton(game, name));
        } else if (status.tone === "won") {
          const ok = document.createElement("button");
          ok.type = "button";
          ok.className = "btn btn-secondary";
          ok.textContent = "Got it";
          ok.addEventListener("click", () => markResultSeen(owner, game.id));
          actions.push(ok);
        }
        if (game.status === "pending" && game.sayings?.length) detail = game.sayings.join(" ");
        if (game.status === "pending" && game.state?.hardcore) {
          detail = `${detail} Hardcore mode: you get three tries to play a real word each turn, or the turn is skipped.`.trim();
        }
        previews.push({ title: `${number || "Game"} with ${name}`, detail: detail || status.detail,
          name, sub, group: status.group, tone: status.tone, pill: status.pill });
        if (game.state && game.head) {
          const open = document.createElement("button");
          open.type = "button";
          open.className = status.tone === "turn" ? "btn btn-primary" : "btn btn-secondary";
          open.textContent = status.tone === "turn" ? "Play your turn" : "View board";
          open.addEventListener("click", async () => {
            open.disabled = true;
            if (status.tone === "won") markResultSeen(owner, game.id);
            try {
              const latest = await service.games();
              const selected = latest.games.find(entry => entry.id === game.id);
              if (!selected?.state || !selected.head || service !== gameService) throw new Error("This game is no longer available.");
              await openOnlineBoard(selected, latest);
            } catch (error) {
              onlineNotice = error.message;
              scheduleOnlineGames();
            } finally {
              if (open.isConnected) open.disabled = false;
            }
          });
          actions.unshift(open);
          actions.push(createChatButton({
            scope: "game",
            peer: game.peer,
            name: friends.find(person => person.pubkey === game.peer)?.name ?? "A friend",
            gameId: game.id,
            gameLabel: number ? `${number} chat` : "Game chat",
            unread: gameUnread.get(game.id) ?? 0
          }));
        }
        const mine = game.players.indexOf(owner);
        const scores = game.state && mine >= 0 ? game.state.players.map((player, index) => [
          index === mine ? "You" : player.name, player.score,
          player.score === Math.max(...game.state.players.map(item => item.score))
        ]) : null;
        entries.push({ name, sub, status, detail, scores, actions });
      }
      renderGameGroups($("online-games-list"), entries);
      saveStartupSnapshot(service, result.games, previews);
    }
    const ready = result.statuses.some(item => item.state === "ready");
    const connection = result.incomplete ? "Some friend history is missing or unconfirmed."
      : ready ? "" : "Connecting; requests can be saved for retry.";
    status.textContent = [onlineNotice, connection].filter(Boolean).join(" ");
    updateBoardChatButton();
    if ($("chat-dialog").open && activeChat?.scope === "game") renderChatDialog();
    localGamesSettled = true;
    finishStartup();
  } catch (error) {
    if (version !== onlineRenderVersion || service !== gameService) return;
    status.textContent = `Couldn’t open game requests: ${error.message}`;
    statsHistoryReady = false;
    statsError = `Couldn’t check game history: ${error.message}`;
    localGamesSettled = true;
    renderHome();
    renderStats();
    finishStartup();
    if (onlineGame) {
      onlineReady = false;
      onlineBoardError = `Couldn’t check this game: ${error.message}`;
      render();
    }
  }
}

$("online-game-friend").addEventListener("change", event => {
  try {
    const selected = [...$("online-game-friend").querySelectorAll("input:checked")];
    if (selected.length > 3) {
      event.target.checked = false;
      $("online-games-status").textContent = "A game can have up to four players, including you.";
    }
    updateOnlineFriendInfo();
  } catch (error) {
    $("online-games-status").textContent = `Couldn’t open friend info: ${error.message}`;
  }
});
$("online-game-form").addEventListener("submit", event => {
  event.preventDefault();
  const service = gameService;
  const friends = selectedOnlineFriend();
  if (!service || !friends.length || friends.length > 3) {
    onlineNotice = "Choose one to three accepted friends.";
    scheduleOnlineGames();
    return;
  }
  onlineAction("request", () => service.requestGame(friends, { hardcore: $("online-game-hardcore").checked }));
});

function friendAction(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-secondary";
  button.textContent = label;
  button.addEventListener("click", async () => {
    button.disabled = true;
    socialNotice = "Sending…";
    renderFriends();
    try {
      const result = await action();
      socialNotice = messageSent(result.item)
        ? (result.errors.length ? "Sent. One connection still needs to catch up." : "Sent.")
        : "Not sent yet. Reconnect and retry.";
    } catch (error) {
      socialNotice = error.message;
    }
    if (button.isConnected) button.disabled = false;
    renderFriends();
  });
  return button;
}

function initial(name) {
  return [...(name ?? "").trim()][0]?.toUpperCase() || "?";
}

function avatarFor(name) {
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = initial(name);
  return avatar;
}

function friendInfo(person) {
  const info = document.createElement("details");
  info.className = "friend-info";
  const summary = document.createElement("summary");
  summary.textContent = "ⓘ";
  summary.setAttribute("aria-label", `Info for ${person.name}`);
  const code = document.createElement("p");
  code.textContent = `Friend code: ${person.code}`;
  info.append(summary, code);
  return info;
}

function currentChats(gamesList = latestOnlineGames) {
  if (!friendService) return { chats: { friends: new Map(), games: new Map() }, seen: new Map() };
  try {
    const friends = friendService.state().friends;
    const accepted = new Set(friends.map(friend => friend.pubkey));
    const validGames = new Map();
    for (const game of gamesList) {
      if (game?.id && game.players) validGames.set(game.id, game.players);
    }
    if (onlineGame?.id && onlineGame.players) validGames.set(onlineGame.id, onlineGame.players);
    const messages = readMessages(friendService.secret, friendService.storage);
    const delivery = new Map(readOutbox(friendService.secret, friendService.storage)
      .map(item => [item.id, messageSent(item) ? "sent" : "not-sent"]));
    return {
      chats: deriveChats(messages, friendService.owner, accepted, validGames, delivery),
      seen: readChatSeen(friendService.owner, friendService.storage)
    };
  } catch {
    return { chats: { friends: new Map(), games: new Map() }, seen: new Map() };
  }
}

function chatIconSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const bubble = document.createElementNS(ns, "path");
  bubble.setAttribute("d", "M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6.2L7.3 20.5a.5.5 0 0 1-.8-.4V17H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z");
  const lines = document.createElementNS(ns, "path");
  lines.setAttribute("d", "M8 9.25h8M8 12.75h5");
  svg.append(bubble, lines);
  return svg;
}

function createChatButton({ scope, peer, name, gameId = null, gameLabel = "", unread = 0 }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `chat-icon-btn${unread > 0 ? " has-unread" : ""}`;
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", "chat-dialog");
  const baseLabel = scope === "game"
    ? `${gameLabel || "Game chat"} with ${name}`
    : `Message ${name}`;
  const fullLabel = unread > 0 ? `${baseLabel} (${unread} unread)` : baseLabel;
  button.setAttribute("aria-label", fullLabel);
  button.title = fullLabel;
  button.append(chatIconSvg());
  if (unread > 0) {
    const badge = document.createElement("span");
    badge.className = "chat-badge";
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.setAttribute("aria-hidden", "true");
    button.append(badge);
  }
  button.addEventListener("click", event => {
    event.stopPropagation();
    openChat({ scope, peer, name, gameId, gameLabel });
  });
  return button;
}

function formatChatTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function chatDayKey(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatChatDay(ms) {
  const date = new Date(ms);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString([], sameYear
    ? { weekday: "short", month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}

function boardChatContext() {
  if (!onlineGame || !friendService) return null;
  const friends = friendService.state().friends;
  const friend = friends.find(person => person.pubkey === onlineGame.peer);
  const peerIndex = onlineGame.players.indexOf(onlineGame.peer);
  const name = friend?.name ?? state?.players?.[peerIndex]?.name ?? "Your friend";
  const peerGames = latestOnlineGames.filter(game => game.peer === onlineGame.peer).map(game => game.id).sort();
  const gameLabel = peerGames.length > 1 ? `Game ${peerGames.indexOf(onlineGame.id) + 1} chat` : "Game chat";
  return { scope: "game", peer: onlineGame.peer, name, gameId: onlineGame.id, gameLabel };
}

function updateBoardChatButton() {
  const button = $("board-chat");
  const badge = $("board-chat-badge");
  const visible = activeScreen === "board" && Boolean(onlineGame) && Boolean(friendService);
  button.hidden = !visible;
  if (!visible) {
    badge.hidden = true;
    return;
  }
  const context = boardChatContext();
  const { chats, seen } = currentChats();
  const unread = countUnread(
    chats.games.get(onlineGame.id),
    seen.get(threadKey({ peer: onlineGame.peer, gameId: onlineGame.id }))
  );
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? "99+" : String(unread);
  const label = unread > 0
    ? `${context.gameLabel} with ${context.name} (${unread} unread)`
    : `${context.gameLabel} with ${context.name}`;
  button.setAttribute("aria-label", label);
  button.title = label;
}

function resizeChatInput() {
  const input = $("chat-input");
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

function updateChatSendState() {
  $("chat-send").disabled = !$("chat-input").value.trim();
}

function renderChatFeedback() {
  const feedback = $("chat-feedback");
  feedback.textContent = chatNotice;
  feedback.hidden = !chatNotice;
}

function updateChatJumpButton() {
  const list = $("chat-messages");
  const jump = $("chat-jump");
  const label = $("chat-jump-label");
  if (!list || !jump) return;
  const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
  const show = chatUnreadBelow > 0 || distanceFromBottom > 180;
  jump.hidden = !show;
  jump.classList.toggle("has-unread", chatUnreadBelow > 0);
  if (chatUnreadBelow > 0) {
    label.textContent = chatUnreadBelow === 1 ? "New message" : `${chatUnreadBelow} new`;
    label.hidden = false;
    jump.setAttribute("aria-label", `Scroll to ${chatUnreadBelow} new messages`);
  } else {
    label.textContent = "";
    label.hidden = true;
    jump.setAttribute("aria-label", "Scroll to latest messages");
  }
}

function scrollChatToBottom({ smooth = false } = {}) {
  const list = $("chat-messages");
  if (!list) return;
  cancelAnimationFrame(chatScrollFrame);
  if (smooth && motionAllowed()) {
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    return;
  }
  list.scrollTop = list.scrollHeight;
  chatScrollFrame = requestAnimationFrame(() => {
    chatScrollFrame = 0;
    if (chatStickToBottom) list.scrollTop = list.scrollHeight;
  });
}

function chatMessageStatus(message) {
  if (!message.outgoing) return "in";
  if (friendService?.retrying.has(message.id)) return "sending";
  if (message.delivery === "not-sent") return "not-sent";
  return "sent";
}

function populateChatMeta(meta, message, status) {
  meta.replaceChildren();
  const time = document.createElement("span");
  time.textContent = formatChatTime(message.sentAt);
  meta.append(time);
  if (status === "sending") {
    const label = document.createElement("span");
    label.className = "chat-meta-status";
    label.textContent = "Sending…";
    meta.append(label);
  } else if (status === "not-sent") {
    const label = document.createElement("span");
    label.className = "chat-meta-status not-sent";
    label.textContent = "Not sent";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "chat-retry";
    retry.textContent = "Retry";
    retry.addEventListener("click", async () => {
      retry.disabled = true;
      chatNotice = "";
      renderChatFeedback();
      try {
        const result = await friendService.retry(message.id);
        if (!messageSent(result.item)) chatNotice = "Still not sent. Check your connection and retry.";
      } catch (error) {
        chatNotice = error.message;
      }
      renderChatDialog();
    });
    meta.append(label, retry);
  }
}

function createChatRow(message, status, { animate = false } = {}) {
  const row = document.createElement("div");
  row.className = `chat-row ${message.outgoing ? "outgoing" : "incoming"}`;
  row.dataset.messageId = message.id;
  if (animate) {
    row.classList.add("is-new");
    row.addEventListener("animationend", () => row.classList.remove("is-new"), { once: true });
  }
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.textContent = message.text;
  const meta = document.createElement("div");
  meta.className = "chat-meta";
  populateChatMeta(meta, message, status);
  row.classList.toggle("has-status", status === "sending" || status === "not-sent");
  row.append(bubble, meta);
  return { row, meta, status, message };
}

function openChat(target) {
  if (!friendService || !target?.peer) return;
  activeChat = {
    scope: target.scope === "game" ? "game" : "friend",
    peer: target.peer,
    name: target.name || "Friend",
    gameId: target.scope === "game" ? target.gameId : null,
    gameLabel: target.gameLabel || ""
  };
  chatNotice = "";
  chatStickToBottom = true;
  chatUnreadBelow = 0;
  $("chat-avatar").textContent = initial(activeChat.name);
  $("chat-heading").textContent = activeChat.name;
  const scope = $("chat-scope");
  scope.textContent = activeChat.scope === "game" ? (activeChat.gameLabel || "Game chat") : "Direct messages";
  scope.classList.toggle("is-game", activeChat.scope === "game");
  $("chat-input").value = "";
  resizeChatInput();
  updateChatSendState();
  const dialog = $("chat-dialog");
  if (!dialog.open) dialog.showModal();
  renderChatDialog({ scrollToEnd: true });
}

function renderChatDialog({ scrollToEnd = false } = {}) {
  const dialog = $("chat-dialog");
  if (!dialog.open || !activeChat || !friendService) return;
  const list = $("chat-messages");
  const key = threadKey(activeChat);
  const initialLoad = renderedChatKey !== key;
  const { chats } = currentChats();
  const messages = activeChat.scope === "game"
    ? (chats.games.get(activeChat.gameId) ?? [])
    : (chats.friends.get(activeChat.peer) ?? []);

  const incomingIds = messages.filter(message => !message.outgoing).map(message => message.id);
  if (incomingIds.length && markThreadSeen(friendService.owner, key, incomingIds, friendService.storage)) {
    queueMicrotask(() => {
      renderFriends();
      updateBoardChatButton();
    });
  }

  if (initialLoad) {
    renderedChatKey = key;
    renderedChatRows.clear();
    renderedChatDividers.clear();
    chatStickToBottom = true;
    chatUnreadBelow = 0;
    list.replaceChildren();
  }

  let newIncomingCount = 0;
  let hasNewOutgoing = false;

  if (!messages.length) {
    renderedChatRows.clear();
    renderedChatDividers.clear();
    const existingEmpty = list.firstElementChild?.classList.contains("chat-empty") ? list.firstElementChild : null;
    const emptyText = activeChat.scope === "game"
      ? `No messages in this game yet. Say hello to ${activeChat.name}!`
      : `No direct messages with ${activeChat.name} yet. Say hello!`;
    if (existingEmpty) {
      if (existingEmpty.textContent !== emptyText) existingEmpty.textContent = emptyText;
      while (existingEmpty.nextElementSibling) existingEmpty.nextElementSibling.remove();
    } else {
      const empty = document.createElement("p");
      empty.className = "chat-empty";
      empty.textContent = emptyText;
      list.replaceChildren(empty);
    }
  } else {
    const activeIds = new Set();
    const activeDays = new Set();
    const desiredNodes = [];
    let lastDay = null;
    const GROUP_WINDOW_MS = 5 * 60 * 1000;

    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      const prev = i > 0 ? messages[i - 1] : null;
      const next = i + 1 < messages.length ? messages[i + 1] : null;
      const day = chatDayKey(message.sentAt);
      activeIds.add(message.id);
      activeDays.add(day);

      if (day !== lastDay) {
        lastDay = day;
        let divider = renderedChatDividers.get(day);
        if (!divider) {
          divider = document.createElement("div");
          divider.className = "chat-day-divider";
          divider.dataset.dayKey = day;
          renderedChatDividers.set(day, divider);
        }
        const dayText = formatChatDay(message.sentAt);
        if (divider.textContent !== dayText) divider.textContent = dayText;
        desiredNodes.push(divider);
      }

      const status = chatMessageStatus(message);
      let entry = renderedChatRows.get(message.id);
      if (!entry) {
        entry = createChatRow(message, status, { animate: !initialLoad });
        renderedChatRows.set(message.id, entry);
        if (!initialLoad) {
          if (message.outgoing) hasNewOutgoing = true;
          else newIncomingCount++;
        }
      } else if (entry.status !== status) {
        entry.status = status;
        entry.message = message;
        populateChatMeta(entry.meta, message, status);
        entry.row.classList.toggle("has-status", status === "sending" || status === "not-sent");
      }

      const groupedPrev = Boolean(prev
        && prev.outgoing === message.outgoing
        && chatDayKey(prev.sentAt) === day
        && message.sentAt - prev.sentAt <= GROUP_WINDOW_MS);
      const groupedNext = Boolean(next
        && next.outgoing === message.outgoing
        && chatDayKey(next.sentAt) === day
        && next.sentAt - message.sentAt <= GROUP_WINDOW_MS);
      entry.row.classList.toggle("grouped-prev", groupedPrev);
      entry.row.classList.toggle("grouped-next", groupedNext);

      desiredNodes.push(entry.row);
    }

    for (const id of [...renderedChatRows.keys()]) {
      if (!activeIds.has(id)) renderedChatRows.delete(id);
    }
    for (const day of [...renderedChatDividers.keys()]) {
      if (!activeDays.has(day)) renderedChatDividers.delete(day);
    }

    let cursor = list.firstElementChild;
    for (const node of desiredNodes) {
      if (node === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        list.insertBefore(node, cursor);
      }
    }
    while (cursor) {
      const nextNode = cursor.nextElementSibling;
      cursor.remove();
      cursor = nextNode;
    }
  }

  renderChatFeedback();
  updateChatSendState();

  if (initialLoad || scrollToEnd || hasNewOutgoing || (newIncomingCount > 0 && chatStickToBottom)) {
    chatStickToBottom = true;
    chatUnreadBelow = 0;
    scrollChatToBottom();
  } else if (newIncomingCount > 0) {
    chatUnreadBelow += newIncomingCount;
  }
  updateChatJumpButton();
}

$("board-chat").addEventListener("click", () => {
  const context = boardChatContext();
  if (context) openChat(context);
});
$("chat-dialog").addEventListener("close", () => {
  cancelAnimationFrame(chatScrollFrame);
  chatScrollFrame = 0;
  activeChat = null;
  chatNotice = "";
  renderedChatKey = null;
  renderedChatRows.clear();
  renderedChatDividers.clear();
  chatStickToBottom = true;
  chatUnreadBelow = 0;
  $("chat-messages").replaceChildren();
  $("chat-jump").hidden = true;
});
$("chat-messages").addEventListener("scroll", () => {
  const list = $("chat-messages");
  const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
  chatStickToBottom = distanceFromBottom < 48;
  if (chatStickToBottom) chatUnreadBelow = 0;
  updateChatJumpButton();
}, { passive: true });
let chatListTapY = null;
$("chat-messages").addEventListener("pointerdown", event => {
  chatListTapY = event.clientY;
});
$("chat-messages").addEventListener("click", event => {
  const moved = chatListTapY !== null && Math.abs(event.clientY - chatListTapY) > 8;
  chatListTapY = null;
  if (moved || event.target.closest("button, a")) return;
  if (window.getSelection?.()?.toString()) return;
  if (document.activeElement === $("chat-input")) $("chat-input").blur();
});
$("chat-jump").addEventListener("click", () => {
  chatStickToBottom = true;
  chatUnreadBelow = 0;
  scrollChatToBottom({ smooth: true });
  updateChatJumpButton();
});
if (typeof ResizeObserver === "function") {
  new ResizeObserver(() => {
    if ($("chat-dialog").open && chatStickToBottom) {
      scrollChatToBottom();
    }
  }).observe($("chat-messages"));
}
function keepChatInputFocused(event) {
  if (document.activeElement === $("chat-input")) event.preventDefault();
}
$("chat-send").addEventListener("pointerdown", keepChatInputFocused);
$("chat-send").addEventListener("mousedown", keepChatInputFocused);
$("chat-input").addEventListener("input", () => {
  resizeChatInput();
  updateChatSendState();
});
$("chat-input").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("chat-form").requestSubmit();
  }
});
$("chat-form").addEventListener("submit", event => {
  event.preventDefault();
  if (!activeChat || !friendService) return;
  const input = $("chat-input");
  const raw = input.value;
  if (!raw.trim()) return;
  let text;
  try {
    text = normalizeChatText(raw);
  } catch (error) {
    chatNotice = error.message;
    renderChatFeedback();
    return;
  }
  const target = activeChat;
  const targetKey = threadKey(target);
  input.value = "";
  resizeChatInput();
  updateChatSendState();
  chatNotice = "";
  chatStickToBottom = true;
  renderChatFeedback();

  const sending = target.scope === "game"
    ? gameService.sendGameChat(target.gameId, text)
    : friendService.sendChat(target.peer, text);
  sending.then(result => {
    if (!messageSent(result.item) && activeChat && threadKey(activeChat) === targetKey) {
      chatNotice = "Saved on this device, but not sent yet. Reconnect or tap Retry.";
      renderChatFeedback();
    }
  }).catch(error => {
    if (activeChat && threadKey(activeChat) === targetKey) {
      if (!input.value) {
        input.value = text;
        resizeChatInput();
        updateChatSendState();
      }
      chatNotice = error.message;
      renderChatFeedback();
    }
  });
});

function updateFriendsBadge(count) {
  const badge = $("home-friends-badge");
  badge.hidden = count <= 0;
  badge.textContent = count > 99 ? "99+ new" : `${count} new`;
}

function renderFriends() {
  scheduleOnlineGames();
  const status = $("social-status");
  if (!friendService) {
    $("friends-list").replaceChildren();
    $("friend-requests").replaceChildren();
    $("friends-empty").hidden = false;
    $("friend-requests-group").hidden = true;
    updateFriendsBadge(0);
    status.classList.remove("error");
    status.textContent = socialNotice || "Create your name to connect with friends.";
    socialListKey = "";
    return;
  }
  try {
    const state = friendService.state();
    const { chats, seen: chatSeen } = currentChats();
    const friendUnread = new Map(state.friends.map(friend => [
      friend.pubkey,
      countUnread(chats.friends.get(friend.pubkey), chatSeen.get(threadKey({ peer: friend.pubkey })))
    ]));
    const key = JSON.stringify({ friends: state.friends, requests: state.requests, friendUnread: [...friendUnread.entries()] });
    if (key !== socialListKey) {
      socialListKey = key;
      $("friends-list").replaceChildren();
      for (const friend of state.friends) {
        const unread = friendUnread.get(friend.pubkey) ?? 0;
        const item = document.createElement("li");
        const text = document.createElement("div");
        text.className = "friend-row-text";
        const name = document.createElement("strong");
        name.textContent = friend.name;
        const detail = document.createElement("span");
        detail.className = unread > 0 ? "friend-row-unread" : "";
        detail.textContent = unread > 0 ? `${unread} new message${unread === 1 ? "" : "s"}` : friend.code;
        text.append(name, detail);
        const actions = document.createElement("div");
        actions.className = "friend-row-actions";
        actions.append(createChatButton({ scope: "friend", peer: friend.pubkey, name: friend.name, unread }));
        item.append(avatarFor(friend.name), text, actions);
        $("friends-list").append(item);
      }
      $("friends-empty").hidden = state.friends.length > 0;
      $("friend-requests").replaceChildren();
      const requests = state.requests.filter(request => request.status !== "accepted"
        && !(request.status === "pending" && state.friends.some(friend => friend.pubkey === request.pubkey)));
      for (const request of requests) {
        const item = document.createElement("li");
        const content = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = request.person?.name ?? "Player";
        const detail = document.createElement("p");
        if (request.status === "conflict") detail.textContent = "Conflicting responses. This request needs attention.";
        else if (request.status === "declined") detail.textContent = "Request declined.";
        else if (request.responsePending) detail.textContent = "Your response isn’t confirmed yet.";
        else if (!request.outgoing) detail.textContent = "Wants to be friends.";
        else if (request.delivery === "not-sent") detail.textContent = "Not sent yet.";
        else if (request.delivery === "unknown") detail.textContent = "Delivery status unavailable.";
        else detail.textContent = "Waiting for a response.";
        content.append(name, detail);
        if (request.person) content.append(friendInfo(request.person));
        const actions = document.createElement("div");
        actions.className = "request-actions";
        if (!request.outgoing && request.status === "pending" && !request.responsePending) {
          actions.append(friendAction("Accept", () => friendService.respond(request.id, "accept")),
            friendAction("Decline", () => friendService.respond(request.id, "decline")));
        } else if (request.responsePendingId) {
          actions.append(friendAction("Retry response", () => friendService.retry(request.responsePendingId)));
        } else if (request.outgoing && request.delivery === "not-sent") {
          actions.append(friendAction("Retry request", () => friendService.retry(request.id)));
        }
        item.append(avatarFor(name.textContent), content, actions);
        $("friend-requests").append(item);
      }
      $("friend-requests-group").hidden = requests.length === 0;
      const incoming = requests.filter(request => !request.outgoing && request.status === "pending" && !request.responsePending).length;
      updateFriendsBadge([...friendUnread.values()].reduce((sum, count) => sum + count, 0) + incoming);
    }
    const failed = state.statuses.find(item => ["error", "incomplete"].includes(item.state));
    const ready = state.statuses.filter(item => item.state === "ready").length;
    status.classList.toggle("error", Boolean(failed));
    const connection = state.incomplete ? "Some friend history is missing or unconfirmed."
      : failed ? failed.message : ready === PROFILE_RELAYS.length ? ""
        : ready ? "Some updates may take longer." : "Connecting to friends…";
    status.textContent = [socialNotice, connection].filter(Boolean).join(" ");
    updateBoardChatButton();
    if ($("chat-dialog").open) renderChatDialog();
  } catch (error) {
    status.classList.add("error");
    status.textContent = error.message;
  }
}

function syncFriendService(profile) {
  if (friendService && friendService.owner !== profile?.event?.pubkey) {
    friendService.stop();
    friendService = null;
    latestOnlineGames = [];
    if ($("chat-dialog").open) $("chat-dialog").close();
  }
  if (!friendService && profile?.status === "ready") {
    try {
      friendService = new FriendService(profile, { onChange: renderFriends, onMessage: notifyIncoming });
      if (!document.hidden && startupSettled) friendService.start();
    } catch (error) {
      socialNotice = error.message;
    }
  }
  renderFriends();
  syncGameService();
}

function appendFriendRequest(item, match) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-primary friend-request-action";
  button.textContent = "Send friend request";
  button.addEventListener("click", async () => {
    const feedback = $("invite-feedback");
    if (!friendService) {
      feedback.classList.add("error");
      feedback.textContent = "Create your name before sending a request.";
      return;
    }
    button.disabled = true;
    feedback.classList.remove("error");
    feedback.textContent = "Sending friend request…";
    try {
      const result = await friendService.requestFriend(match);
      feedback.textContent = messageSent(result.item)
        ? "Friend request sent. Waiting for a response."
        : "Request saved, but not sent yet. Reconnect and retry from Friends.";
    } catch (error) {
      feedback.classList.add("error");
      feedback.textContent = error.message;
      button.disabled = false;
    }
  });
  item.append(button);
}

let friendMatches = [];
function resetInviteDialog() {
  if ($("friend-search").disabled) return;
  friendMatches = [];
  $("friend-code-input").value = "";
  $("friend-code-input").removeAttribute("aria-invalid");
  $("friend-results").replaceChildren();
  $("friend-verify-form").hidden = true;
  $("friend-verify-key").value = "";
  $("friend-verify-feedback").textContent = "";
  $("invite-feedback").classList.remove("error");
  $("invite-feedback").textContent = "";
  $("invite-copy-feedback").classList.remove("error");
  $("invite-copy-feedback").textContent = "";
}
$("invite-copy-code").addEventListener("click", async () => {
  const feedback = $("invite-copy-feedback");
  try {
    await navigator.clipboard.writeText($("invite-own-code").textContent);
    feedback.classList.remove("error");
    feedback.textContent = "Friend code copied.";
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = `Couldn’t copy the code: ${error.message} You can select and copy it instead.`;
  }
});
$("friends-copy-code").addEventListener("click", async () => {
  const feedback = $("friends-copy-feedback");
  try {
    await navigator.clipboard.writeText($("friends-own-code").textContent);
    feedback.classList.remove("error");
    feedback.textContent = "Friend code copied.";
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = `Couldn’t copy the code: ${error.message} You can select and copy it instead.`;
  }
});
$("friend-code-input").addEventListener("input", () => {
  friendMatches = [];
  $("friend-results").replaceChildren();
  $("friend-verify-form").hidden = true;
  $("invite-feedback").textContent = "";
  $("friend-code-input").removeAttribute("aria-invalid");
});
$("invite-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("friend-code-input");
  const feedback = $("invite-feedback");
  const results = $("friend-results");
  friendMatches = [];
  results.replaceChildren();
  $("friend-verify-form").hidden = true;
  $("friend-verify-key").value = "";
  $("friend-verify-feedback").textContent = "";
  let code;
  try {
    code = normalizeFriendCode(input.value);
  } catch (error) {
    input.setAttribute("aria-invalid", "true");
    feedback.classList.add("error");
    feedback.textContent = error.message;
    $("friend-code-input").focus();
    return;
  }
  input.value = code;
  input.setAttribute("aria-invalid", "false");
  input.disabled = true;
  $("friend-search").disabled = true;
  feedback.classList.remove("error");
  feedback.textContent = "Looking for your friend…";
  try {
    friendMatches = await findFriend(code);
    if (!friendMatches.length) {
      feedback.textContent = "No player found with that code. Check it with your friend and try again.";
    } else {
      feedback.textContent = friendMatches.length === 1
        ? "Match found. Confirm it’s your friend before sending a request."
        : "More than one player has this code. Verify your friend before choosing anyone.";
      for (const match of friendMatches) {
        const item = document.createElement("li");
        const name = document.createElement("strong");
        name.textContent = match.name;
        const info = document.createElement("details");
        info.className = "friend-info";
        const summary = document.createElement("summary");
        summary.textContent = "ⓘ";
        summary.setAttribute("aria-label", `Info for ${match.name}`);
        const code = document.createElement("p");
        code.textContent = `Friend code: ${match.code}`;
        const key = document.createElement("p");
        key.textContent = `Verification key: ${publicKeyCode(match.pubkey)}`;
        info.append(summary, code, key);
        item.append(name, info);
        if (friendMatches.length === 1) appendFriendRequest(item, match);
        results.append(item);
      }
      $("friend-verify-form").hidden = friendMatches.length < 2;
    }
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = error.message;
  } finally {
    input.disabled = false;
    $("friend-search").disabled = false;
  }
});
$("friend-verify-key").addEventListener("input", () => {
  document.querySelectorAll(".friend-key-match").forEach(marker => marker.remove());
  document.querySelectorAll("#friend-results .friend-request-action").forEach(button => button.remove());
  $("friend-verify-feedback").textContent = "";
});
$("friend-verify-form").addEventListener("submit", event => {
  event.preventDefault();
  const feedback = $("friend-verify-feedback");
  document.querySelectorAll(".friend-key-match").forEach(marker => marker.remove());
  try {
    const match = verifyFriendKey($("friend-verify-key").value, friendMatches);
    feedback.classList.toggle("error", !match);
    feedback.textContent = match
      ? "The key matches the marked player. No invitation has been sent."
      : "That key doesn’t match these players. Check it with your friend and retry.";
    if (match) {
      const marker = document.createElement("p");
      marker.className = "friend-key-match";
      marker.textContent = "Verification key matches";
      const item = $("friend-results").children[friendMatches.indexOf(match)];
      item.append(marker);
      appendFriendRequest(item, match);
    }
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = error.message;
  }
});

let profileBusy = false;
let accountLease = null;
let accountOpening = false;
let accountTransition = false;
let accountError = "";
function updateAccountScreen(ready) {
  accountRequired = !ready;
  $("game-menu").hidden = !ready;
  renderNotificationSettings();
  if (!ready && (activeScreen !== "onboarding" || $("screen-onboarding").hidden)) showScreen("onboarding", "replace");
  else if (ready && activeScreen === "onboarding") showScreen("home", "replace");
}

function profileFeedback(message, isError = false) {
  for (const id of ["onboarding-feedback", "profile-feedback"]) {
    $(id).textContent = message;
    $(id).hidden = !message;
    $(id).classList.toggle("error", isError);
  }
}

function renderProfile(message = "", isError = false) {
  renderNotificationSettings();
  $("delete-account").hidden = true;
  if (!accountLease || accountTransition) {
    if (accountOpening && !startupAccountSettled && bootSnapshot) return;
    bootSnapshot = null;
    updateAccountScreen(false);
    $("profile-setup").hidden = false;
    $("profile-ready").hidden = true;
    $("profile-name-input").disabled = true;
    $("profile-create").disabled = true;
    document.querySelectorAll(".account-restore").forEach(button => { button.disabled = true; });
    $("account-open-retry").hidden = accountOpening || accountTransition || !accountError;
    profileFeedback(accountError || "Opening your account…", Boolean(accountError));
    syncFriendService(null);
    return;
  }
  $("account-open-retry").hidden = true;
  document.querySelectorAll(".account-restore").forEach(button => { button.disabled = false; });
  let profile;
  try {
    profile = readProfile();
  } catch (error) {
    clearStartupSnapshot();
    updateAccountScreen(false);
    $("profile-setup").hidden = false;
    $("profile-ready").hidden = true;
    $("profile-name-input").disabled = true;
    $("profile-create").disabled = true;
    profileFeedback(error.message, true);
    syncFriendService(null);
    return;
  }
  const ready = profile?.status === "ready";
  if (!ready) clearStartupSnapshot();
  if (ready) $("home-heading").textContent = `Welcome, ${profile.name}!`;
  updateAccountScreen(ready);
  $("profile-setup").hidden = ready;
  $("profile-ready").hidden = !ready;
  $("delete-account").hidden = !ready;
  $("profile-name-input").disabled = profileBusy || Boolean(profile);
  $("profile-create").disabled = profileBusy;
  $("profile-retry").disabled = profileBusy;
  if (profile) $("profile-name-input").value = profile.name;
  $("profile-create").textContent = profile ? "Finish setting up" : "Create my account";
  if (ready) {
    $("profile-name").textContent = profile.name;
    $("profile-code").textContent = profile.code;
    $("invite-own-code").textContent = profile.code;
    $("friends-own-code").textContent = profile.code;
    $("menu-player-name").textContent = profile.name;
    $("menu-player-code").textContent = profile.code;
    $("profile-avatar").textContent = $("menu-avatar").textContent = initial(profile.name);
    $("profile-public-key").textContent = publicKeyCode(profile.event.pubkey);
    $("profile-retry").hidden = profile.publishedTo.length === PROFILE_RELAYS.length;
  }
  $("menu-player").hidden = !ready;
  $("invite-share").hidden = !ready;
  $("friends-code").hidden = !ready;
  if (!message && profile?.status === "pending") {
    message = "Your name is saved here, but it still needs to connect. Choose Finish setting up to retry.";
  } else if (!message && ready && profile.publishedTo.length < PROFILE_RELAYS.length) {
    message = "Your name is ready, but one connection is unavailable. You can retry it under Account options.";
  }
  profileFeedback(message, isError);
  syncFriendService(profile);
}

async function setUpProfile() {
  if (!accountLease || accountTransition) return;
  const name = $("profile-name-input").value;
  profileBusy = true;
  renderProfile("Checking your name and connecting…");
  try {
    const profile = await registerProfile(name);
    profileBusy = false;
    renderProfile(profile.publishedTo.length === PROFILE_RELAYS.length
      ? "Your name is ready."
      : "Your name is ready, but one connection is unavailable. You can retry it under Account options.");
  } catch (error) {
    profileBusy = false;
    renderProfile(error.message, true);
  }
}
async function openAccount() {
  if (accountOpening || accountLease) return;
  accountOpening = true;
  accountError = "";
  renderProfile();
  try {
    accountLease = await openAccountSession();
  } catch (error) {
    accountError = `Couldn’t open your account: ${error.message}`;
  } finally {
    accountOpening = false;
    renderProfile();
    startupAccountSettled = true;
    finishStartup();
  }
}
$("account-open-retry").addEventListener("click", openAccount);
$("profile-form").addEventListener("submit", event => {
  event.preventDefault();
  setUpProfile();
});
$("profile-retry").addEventListener("click", setUpProfile);
$("delete-account-dialog").addEventListener("close", () => {
  $("delete-account-feedback").hidden = true;
  $("delete-account-feedback").textContent = "";
  $("delete-account-feedback").classList.remove("error");
});
$("delete-account-confirm").addEventListener("click", async () => {
  if (!accountLease || accountTransition || profileBusy) return;
  const lease = accountLease;
  accountLease = null;
  accountTransition = true;
  $("delete-account-confirm").disabled = true;
  $("delete-account-feedback").hidden = false;
  $("delete-account-feedback").textContent = "Deleting this account from the device…";
  $("main").inert = true;
  document.querySelector(".site-header").inert = true;
  syncFriendService(null);
  let deleted = false;
  let failure = "";
  try {
    await deleteAccountWithSession(lease);
    deleted = true;
  } catch (error) {
    failure = error.message;
  } finally {
    accountTransition = false;
    await openAccount();
    $("main").inert = false;
    document.querySelector(".site-header").inert = false;
    $("delete-account-confirm").disabled = false;
  }
  if (deleted) {
    closeNavigationDialog("delete-account-dialog");
    renderProfile("Account deleted from this device. You can create a new account now.");
  } else {
    $("delete-account-feedback").textContent = `Couldn’t delete the account: ${failure}`;
    $("delete-account-feedback").classList.add("error");
  }
});
$("copy-public-key").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("profile-public-key").textContent);
    renderProfile("Verification key copied.");
  } catch (error) {
    renderProfile(`Couldn’t copy the key: ${error.message} You can select and copy it instead.`, true);
  }
});
$("copy-friend-code").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("profile-code").textContent);
    renderProfile("Friend code copied.");
  } catch (error) {
    renderProfile(`Couldn’t copy the code: ${error.message} You can select and copy it instead.`, true);
  }
});

const pairingSockets = new Map();
let pairingSource = null;
let pairingTarget = null;

function closePairingSockets() {
  for (const socket of pairingSockets.values()) {
    try { socket.close(); } catch {}
  }
  pairingSockets.clear();
}

function subscribePairing(url, pubkey, onEvent) {
  const socket = new WebSocket(url);
  pairingSockets.set(`${url}-${pubkey}-${pairingSockets.size}`, socket);
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify(["REQ", `pair-${pubkey.slice(0, 8)}-${pairingSockets.size}`, {
      kinds: [21060], "#p": [pubkey], limit: 20
    }]));
  });
  socket.addEventListener("message", event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message?.[0] === "EVENT" && message[2]?.kind === 21060) onEvent(message[2]);
  });
  return socket;
}

function publishPairing(url, event) {
  return new Promise((resolve, reject) => {
    let socket;
    try { socket = new WebSocket(url); } catch (error) { reject(error); return; }
    const timer = setTimeout(() => finish(new Error("Pairing delivery timed out.")), 12000);
    let finished = false;
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (socket.readyState < 2) socket.close();
      if (error) reject(error);
      else resolve();
    }
    socket.addEventListener("open", () => socket.send(JSON.stringify(["EVENT", event])));
    socket.addEventListener("message", incoming => {
      let message;
      try { message = JSON.parse(incoming.data); } catch { return finish(new Error("The relay sent an invalid pairing response.")); }
      if (message[0] === "OK" && message[1] === event.id) {
        if (message[2]) finish();
        else finish(new Error(`The relay rejected pairing: ${message[3] || "no reason provided"}`));
      }
    });
    socket.addEventListener("error", () => finish(new Error("Couldn’t connect to the pairing relay.")));
  });
}

function encodePairingOffer(offer) {
  return btoa(JSON.stringify(offer)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodePairingOffer(value) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  return JSON.parse(atob(base64 + "=".repeat((4 - base64.length % 4) % 4)));
}

$("open-device-link").addEventListener("click", async () => {
  closePairingSockets();
  pairingSource = null;
  $("device-link-approve").disabled = true;
  $("device-link-code").textContent = "";
  $("device-link-status").textContent = "Preparing the secure link…";
  $("device-link-qr").hidden = true;
  try {
    const profile = readProfile();
    if (!profile?.secret) throw new Error("Create an account before linking.");
    const secret = privateKeyBytes(profile.secret);
    const created = await createPairingOffer(secret);
    pairingSource = { ...created, join: null, confirmation: null };
    const link = new URL(location.href);
    link.hash = `pair=${encodePairingOffer(created.offer)}`;
    $("device-link-copy").value = link.href;
    $("device-link-copy").hidden = false;
    $("device-link-copy-button").hidden = false;
    const qr = await QRCode.toDataURL(link.href, { width: 560, margin: 2 });
    $("device-link-qr").src = qr;
    $("device-link-qr").hidden = false;
    $("device-link-status").textContent = "Waiting for another device. This link expires in five minutes.";

    for (const url of PROFILE_RELAYS) {
      subscribePairing(url, created.offer.originalPubkey, async event => {
        if (pairingSource?.join) return;
        try {
          let body;
          try { body = JSON.parse(event.content); } catch { return; }
          if (body.sessionId !== created.offer.sessionId) return;
          const confirmation = await pairingTranscript(created.offer, event);
          pairingSource.join = event;
          pairingSource.confirmation = confirmation;
          $("device-link-code").textContent = confirmation.matchingCode;
          $("device-link-status").textContent = "Compare codes. Only approve when they match.";
          $("device-link-approve").disabled = false;
        } catch (error) {
          $("device-link-status").textContent = error.message;
        }
      });
    }
  } catch (error) {
    $("device-link-status").textContent = error.message;
  }
});

$("device-link-copy-button").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("device-link-copy").value);
    $("device-link-status").textContent = "Pairing link copied.";
  } catch {
    $("device-link-copy").hidden = false;
    $("device-link-copy").select();
  }
});

$("device-link-approve").addEventListener("click", async () => {
  if (!pairingSource?.join || !pairingSource.confirmation) return;
  $("device-link-approve").disabled = true;
  $("device-link-status").textContent = "Preparing account approval…";
  try {
    const profile = readProfile();
    const secret = privateKeyBytes(profile.secret);
    const snapshot = await snapshotAccountSafely();
    const pairingSnapshot = { ...snapshot, secret: profile.secret };
    const { approval } = await createPairingApproval(secret, pairingSource.state, pairingSource.join, pairingSnapshot);
    const results = await Promise.allSettled(PROFILE_RELAYS.map(url => publishPairing(url, approval)));
    if (!results.some(result => result.status === "fulfilled")) {
      const reasons = results.filter(result => result.status === "rejected").map(result => result.reason?.message).filter(Boolean);
      throw new Error(`Neither relay accepted the approval.${reasons.length ? ` ${reasons.join(" " )}` : ""}`);
    }
    $("device-link-status").textContent = "Device approved. Account access has been sent.";
  } catch (error) {
    $("device-link-status").textContent = error.message;
    $("device-link-approve").disabled = false;
  }
});

$("device-link-dialog").addEventListener("close", closePairingSockets);

async function handleIncomingPairing() {
  const match = location.hash.match(/^#pair=(.+)$/);
  if (!match) return;
  pairingTarget = null;
  $("join-link-status").textContent = "Checking the pairing link…";
  $("join-link-code").textContent = "";
  $("join-link-import").disabled = true;
  $("join-link-dialog").showModal();
  try {
    const offer = decodePairingOffer(match[1]);
    const created = createPairingJoin(offer);
    pairingTarget = { ...created, approval: null, confirmation: null };
    const confirmation = await pairingTranscript(created.state.offer, created.join);
    pairingTarget.confirmation = confirmation;
    $("join-link-code").textContent = confirmation.matchingCode;

    const profile = readProfile();
    if (profile && profile.event.pubkey !== offer.originalPubkey) {
      $("join-link-replacement").hidden = false;
    } else {
      $("join-link-replacement").hidden = true;
    }
    $("join-link-status").textContent = "Compare codes with the original device.";
    $("join-link-import").disabled = false;

    const joinBody = JSON.parse(created.join.content);
    subscribePairing(PROFILE_RELAYS[0], joinBody.targetEphemeralPublicKey, async event => {
      if (pairingTarget?.approval) return;
      try {
        if (event.kind !== PAIRING_KIND || !event.tags?.some(tag =>
          Array.isArray(tag) && tag[0] === "session" && tag[1] === created.state.offer.sessionId)) return;
        pairingTarget.approval = event;
        $("join-link-status").textContent = "Approval received. Confirm that the codes match.";
      } catch (error) {
        $("join-link-status").textContent = error.message;
      }
    });
    const results = await Promise.allSettled(PROFILE_RELAYS.map(url => publishPairing(url, created.join)));
    if (!results.some(result => result.status === "fulfilled")) throw new Error("Neither relay accepted the join.");
    $("join-link-status").textContent = "Waiting for approval on the original device.";
  } catch (error) {
    $("join-link-status").textContent = error.message;
  }
}

$("join-link-import").addEventListener("click", async () => {
  if (!pairingTarget?.approval) {
    $("join-link-status").textContent = "Waiting for approval on the original device.";
    return;
  }
  if (!pairingTarget.confirmation) return;
  if (!$("join-link-replacement").hidden && !$("join-link-confirm").checked) {
    $("join-link-status").textContent = "Confirm that you want to replace the account on this device.";
    return;
  }
  $("join-link-import").disabled = true;
  $("join-link-status").textContent = "Verifying and importing the account…";
  try {
    if (!accountLease) throw new Error("Close other Roof Tiles tabs and retry.");
    const consumed = new Set();
    const imported = await openPairingApproval(pairingTarget.approval, pairingTarget.state,
      pairingTarget.join, consumed);
    const current = readProfile();
    await restoreWithSession(accountLease, imported.account, {
      confirmReplacement: !$("join-link-replacement").hidden,
      expectedOwner: current?.event?.pubkey
    });
    accountLease = null;
    history.replaceState(history.state, "", location.pathname + location.search);
    $("join-link-status").textContent = "Account linked. Friends and stats are being checked.";
    closePairingSockets();
    await openAccount();
  } catch (error) {
    $("join-link-status").textContent = error.message;
    $("join-link-import").disabled = false;
  }
});

$("join-link-dialog").addEventListener("close", closePairingSockets);
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#pair=")) handleIncomingPairing();
});
let backupRun = 0;
$("backup-dialog").addEventListener("close", () => {
  backupRun++;
  $("backup-form").reset();
  $("backup-feedback").textContent = "";
  $("backup-save").disabled = false;
});
$("backup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const password = $("backup-password").value;
  const feedback = $("backup-feedback");
  if (!password || password !== $("backup-confirm").value) {
    feedback.textContent = "Enter the same password in both fields.";
    return;
  }
  const run = ++backupRun;
  $("backup-save").disabled = true;
  feedback.textContent = "Preparing your encrypted backup…";
  try {
    const service = gameService;
    let history;
    if (service) {
      history = await service.games();
      await updateStats(service, history);
      if (service !== gameService) throw new Error("The account changed. Please try again.");
    }
    const snapshot = await snapshotAccountSafely();
    let warning = "Game history could not be checked; some recent results may be missing.";
    if (service) {
      if (snapshot.profile.event.pubkey !== service.friends.owner) throw new Error("The account changed. Please try again.");
      const completed = history.games.filter(game => game.status === "finished")
        .map(game => summarizeGame(game, service.friends.owner));
      const savedIds = new Set(snapshot.summaries.map(summary => summary.gameId));
      if (completed.some(summary => !savedIds.has(summary.gameId))) {
        throw new Error("Recent results are still being saved. Please try again.");
      }
      const { excluded } = statsForGames(snapshot.summaries, history.games, service.friends.owner);
      warning = excluded ? "Some saved results have conflicting or incomplete history."
        : !onlineConnectionReady(history) ? "Game history could not be fully checked; some recent results may be missing." : "";
    }
    const encrypted = await encryptBackup(snapshot, password);
    if (run !== backupRun || !$("backup-dialog").open) return;
    const url = URL.createObjectURL(new Blob([encrypted], { type: "application/json" }));
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = "roof-tiles-backup.json";
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    $("backup-form").reset();
    feedback.textContent = ["Download started. Keep your file and password safe.", warning].filter(Boolean).join(" ");
  } catch (error) {
    if (run === backupRun && $("backup-dialog").open) feedback.textContent = `Couldn’t create the backup: ${error.message}`;
  } finally {
    if (run === backupRun) $("backup-save").disabled = false;
  }
});
let restoreRun = 0;
let restorePreview = null;
function clearRestorePreview() {
  restorePreview = null;
  $("restore-replacement").hidden = true;
  $("restore-confirm").checked = false;
}
$("restore-file").addEventListener("change", clearRestorePreview);
$("restore-password").addEventListener("input", clearRestorePreview);
$("restore-dialog").addEventListener("cancel", event => {
  if (accountTransition) event.preventDefault();
});
$("restore-dialog").addEventListener("close", () => {
  restoreRun++;
  $("restore-form").reset();
  clearRestorePreview();
  $("restore-feedback").textContent = "";
  $("restore-submit").disabled = false;
});
$("restore-form").addEventListener("submit", async event => {
  event.preventDefault();
  const feedback = $("restore-feedback");
  if (!accountLease || accountTransition || profileBusy) {
    feedback.textContent = "Wait until the current account operation finishes.";
    return;
  }
  const file = $("restore-file").files[0];
  if (!file || file.size > 12 * 1024 * 1024) {
    feedback.textContent = "Choose a valid backup file no larger than 12 MB.";
    return;
  }
  const run = ++restoreRun;
  $("restore-submit").disabled = true;
  feedback.textContent = "Checking the backup…";
  try {
    const snapshot = await decryptBackup(await file.text(), $("restore-password").value);
    if (run !== restoreRun || !$("restore-dialog").open) return;
    const current = readProfile();
    const owner = current?.event.pubkey ?? null;
    const incoming = snapshot.profile.event.pubkey;
    const replacement = Boolean(current && owner !== incoming);
    if (replacement && (!restorePreview || restorePreview.owner !== owner
      || restorePreview.incoming !== incoming || !$("restore-confirm").checked)) {
      restorePreview = { owner, incoming };
      $("restore-confirm").checked = false;
      $("restore-replacement").hidden = false;
      $("restore-replacement-copy").textContent = `Replace ${current.code} with ${snapshot.profile.code}? The current account will no longer be active on this device.`;
      feedback.textContent = "Confirm which account to keep, then choose Restore account again.";
      return;
    }
    const lease = accountLease;
    accountLease = null;
    accountTransition = true;
    $("restore-close").disabled = true;
    $("main").inert = true;
    document.querySelector(".site-header").inert = true;
    syncFriendService(null);
    feedback.textContent = "Restoring your account…";
    let restored = false;
    let failure = "";
    try {
      await restoreWithSession(lease, snapshot, { confirmReplacement: replacement, expectedOwner: owner });
      restored = true;
    } catch (error) {
      failure = error.message;
    } finally {
      accountTransition = false;
      await openAccount();
      $("main").inert = false;
      document.querySelector(".site-header").inert = false;
      $("restore-close").disabled = false;
    }
    if (!accountLease) {
      feedback.textContent = `${failure ? `${failure} ` : ""}${accountError} Account access is paused until recovery succeeds.`;
    } else if (restored) {
      $("restore-form").reset();
      clearRestorePreview();
      feedback.textContent = "Account restored. Friends and games are being checked. Game history or activity after the backup may be missing.";
      renderProfile("Account restored. Some game history or newer activity may be missing.");
    } else {
      feedback.textContent = `Couldn’t restore the account: ${failure}`;
    }
  } catch (error) {
    if (run === restoreRun && $("restore-dialog").open) feedback.textContent = `Couldn’t open the backup: ${error.message}`;
  } finally {
    if (run === restoreRun) $("restore-submit").disabled = false;
  }
});
function renderNotificationSettings() {
  const offer = $("notification-offer");
  const toggle = $("notification-toggle");
  const status = $("notification-status");
  let preference;
  try {
    preference = localStorage.getItem(NOTIFICATION_PREFERENCE);
  } catch (error) {
    offer.hidden = true;
    toggle.disabled = true;
    status.textContent = `Couldn’t read notification settings: ${error.message}`;
    return;
  }
  const supported = "Notification" in window && "serviceWorker" in navigator && window.isSecureContext;
  const permission = supported ? Notification.permission : "unavailable";
  const enabled = preference === "on" && permission === "granted";
  offer.hidden = accountRequired || !supported || preference !== null || permission === "denied";
  toggle.textContent = preference === "on" ? "Disable notifications" : "Enable notifications";
  toggle.disabled = notificationBusy || (preference !== "on" && (!supported || permission === "denied"));
  const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  status.textContent = notificationError || (!supported
    ? isAppleMobile ? "On iPhone or iPad, add Roof Tiles to your Home Screen and open it there to enable notifications."
      : "Notifications are unavailable in this browser or connection."
    : permission === "denied" ? "Notifications are blocked. Allow them in your device or browser settings first."
      : enabled ? "Notifications are enabled on this device."
        : preference === "on" ? "Notification permission is needed. Disable and re-enable notifications to allow them."
          : "Notifications are off on this device.");
}

async function setNotifications(enable) {
  if (notificationBusy) return;
  notificationError = "";
  notificationBusy = true;
  try {
    let preference = "off";
    if (enable) {
      if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.isSecureContext) {
        throw new Error("Notifications are unavailable in this browser or connection.");
      }
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission() : Notification.permission;
      if (permission === "granted") preference = "on";
      else if (permission === "denied") notificationError = "Notifications are blocked. Allow them in your device or browser settings first.";
      else notificationError = "Notification permission was not granted.";
    }
    localStorage.setItem(NOTIFICATION_PREFERENCE, preference);
  } catch (error) {
    notificationError = `Couldn’t change notification settings: ${error.message}`;
  } finally {
    notificationBusy = false;
    renderNotificationSettings();
  }
}

async function notifyIncoming(message) {
  const service = friendService;
  try {
    if (!service || document.hidden || localStorage.getItem(NOTIFICATION_PREFERENCE) !== "on"
      || !("Notification" in window) || Notification.permission !== "granted") return;
    if (message.type === "chat" && $("chat-dialog").open && activeChat) {
      const incomingKey = message.body?.scope === "game"
        ? threadKey({ peer: message.author, gameId: message.body.gameId })
        : threadKey({ peer: message.author });
      if (incomingKey === threadKey(activeChat)) return;
    }
    const social = service.state();
    const needsGames = message.type !== "friend-request" && !(message.type === "chat" && message.body?.scope === "friend");
    const gameResult = !needsGames ? { games: [] }
      : gameService?.friends === service ? await gameService.games() : null;
    if (!gameResult || service !== friendService || document.hidden
      || localStorage.getItem(NOTIFICATION_PREFERENCE) !== "on" || Notification.permission !== "granted") return;
    const notification = notificationForMessage(message, service.owner, social, gameResult.games);
    if (!notification) return;
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) throw new Error("The app’s service worker is not ready.");
    if (service !== friendService || document.hidden || localStorage.getItem(NOTIFICATION_PREFERENCE) !== "on"
      || Notification.permission !== "granted") return;
    await registration.showNotification(notification.title, {
      body: notification.body, tag: notification.tag, icon: "./icon-192.png"
    });
  } catch (error) {
    notificationError = `Couldn’t show a notification: ${error.message}`;
    renderNotificationSettings();
  }
}

$("notification-allow").addEventListener("click", () => setNotifications(true));
$("notification-decline").addEventListener("click", () => setNotifications(false));
$("notification-toggle").addEventListener("click", () => {
  try {
    setNotifications(localStorage.getItem(NOTIFICATION_PREFERENCE) !== "on");
  } catch (error) {
    notificationError = `Couldn’t read notification settings: ${error.message}`;
    renderNotificationSettings();
  }
});
window.addEventListener("storage", event => {
  if (event.key === NOTIFICATION_PREFERENCE) renderNotificationSettings();
  else if (event.key === PROFILE_KEY || event.key === null) renderProfile();
  else if (event.key.startsWith("roof-tiles-inbox-v1:") || event.key.startsWith("roof-tiles-outbox-v1:")
    || event.key.startsWith("roof-tiles-chat-seen-v1:")) renderFriends();
  else if (onlineGame && gameService
    && event.key === `roof-tiles-draft-v1:${gameService.friends.owner}:${onlineGame.id}`) {
    onlineBoardVersion++;
    onlineBoardLoading = false;
    onlineBoardError = "This turn changed in another tab. Open it again before playing.";
    clearDraft();
    $("confirm-dialog").close();
    $("blank-dialog").close();
    $("hint-dialog").close();
    render();
  }
  else if (friendService && event.key === `roof-tiles-stats-v1:${friendService.owner}`) renderStats();
});
document.addEventListener("visibilitychange", () => {
  renderNotificationSettings();
  if (!friendService) return;
  if (document.hidden) friendService.stop();
  else if (startupSettled) friendService.start();
});
renderNotificationSettings();
openAccount().finally(() => {
  handleIncomingPairing();
});

const onlineServices = [
  { url: "wss://relay.primal.net", status: $("primal-status") },
  { url: "wss://nos.lol", status: $("nos-status") }
];
$("check-connection").addEventListener("click", async () => {
  const button = $("check-connection");
  button.disabled = true;
  for (const service of onlineServices) service.status.textContent = "Checking…";
  await Promise.all(onlineServices.map(async service => {
    try {
      await checkRelay(service.url);
      service.status.textContent = "Responded";
    } catch (error) {
      service.status.textContent = `Unavailable: ${error.message}`;
    }
  }));
  button.disabled = false;
});

const standaloneDisplay = matchMedia("(display-mode: standalone)");
const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const mobileDevice = appleMobile || /Android|Mobi/.test(navigator.userAgent)
  || navigator.userAgentData?.mobile === true
  || (navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches);
let deferredInstallPrompt = null;
let installState = "available";

function updateInstallOffer() {
  const visible = mobileDevice && !standaloneDisplay.matches && navigator.standalone !== true;
  $("install-offer").hidden = !visible;
  document.body.classList.toggle("has-install-offer", visible);
  if (!visible) {
    $("install-dialog").close();
    return;
  }
  const added = installState !== "available";
  $("install-offer-copy").textContent = installState === "installed" ? "Ready on your Home Screen."
    : added ? "Finish adding Roof Tiles." : "Your game, one tap away.";
  $("open-install").textContent = installState === "installed" ? "How to open" : added ? "Next steps" : "Add app";
  $("install-heading").textContent = installState === "installed" ? "Open your home-screen app"
    : added ? "Finish installing Roof Tiles" : "Install Roof Tiles";
  $("install-now").hidden = added || !deferredInstallPrompt || !isSecureContext;
  $("install-instructions").textContent = added
    ? (installState === "installed" ? "Open Roof Tiles from your Home Screen to play full screen." : "Finish installation, then open Roof Tiles from your Home Screen.")
    : !isSecureContext
      ? "This Wi-Fi address can’t install apps. A secure HTTPS link is needed. You can still play here in your browser."
      : deferredInstallPrompt
        ? "Choose Install app below, then confirm in your browser."
        : appleMobile
          ? "In Safari, tap Share, choose Add to Home Screen, then tap Add."
          : /Android/.test(navigator.userAgent)
            ? "Open your browser menu and choose Install app or Add to Home screen. If neither appears, try opening this page in Chrome."
            : "Open your browser menu and choose Install app or Add to Home Screen. Available options depend on your browser.";
}

$("open-install").addEventListener("click", () => {
  $("install-error").hidden = true;
  updateInstallOffer();
  $("install-dialog").showModal();
});
$("install-now").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  $("install-now").disabled = true;
  $("install-error").hidden = true;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted" && installState !== "installed") installState = "requested";
    $("install-dialog").close();
  } catch (error) {
    $("install-error").textContent = `Installation couldn’t open: ${error.message} Try your browser’s menu instead.`;
    $("install-error").hidden = false;
  } finally {
    $("install-now").disabled = false;
    updateInstallOffer();
  }
});
window.addEventListener("beforeinstallprompt", event => {
  if (!mobileDevice || standaloneDisplay.matches || navigator.standalone === true) return;
  event.preventDefault();
  deferredInstallPrompt = event;
  updateInstallOffer();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installState = "installed";
  $("install-dialog").close();
  updateInstallOffer();
});
standaloneDisplay.addEventListener("change", updateInstallOffer);

state = readSave();
const updatedTime = $("app-updated");
if (updatedTime.dateTime) {
  updatedTime.textContent = new Date(updatedTime.dateTime).toLocaleString(undefined, {
    dateStyle: "medium", timeStyle: "long"
  });
}
$("reload-update").addEventListener("click", () => {
  if (placements.length || exchanging) {
    askConfirmation("Load the update?", "Unplayed letters will return to your rack. Completed turns are saved.", "Load update", () => location.reload());
  } else {
    location.reload();
  }
});
render();
updateInstallOffer();
loadDictionary();
if ("serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) $("reload-update").hidden = false;
  });
  $("offline-status").textContent = "Preparing game resources…";
  const offlineTimeout = setTimeout(() => {
    $("offline-status").textContent = "Game resources are still loading. Keep this page open.";
  }, 15000);
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(registration => {
    const showReady = () => {
      clearTimeout(offlineTimeout);
      $("offline-status").textContent = "Game resources are ready on this device.";
    };
    if (registration.active) showReady();
    const worker = registration.installing;
    if (worker) worker.addEventListener("statechange", () => {
      if (worker.state === "activated") showReady();
      if (worker.state === "redundant") {
        clearTimeout(offlineTimeout);
        $("offline-status").textContent = "Couldn’t prepare game resources. Check your connection and reload.";
      }
    });
  }).catch(error => {
    clearTimeout(offlineTimeout);
    $("offline-status").textContent = `Couldn’t prepare game resources: ${error.message}`;
  });
} else {
  $("offline-status").textContent = "Game resources can’t be saved on this browser. Keep this page open.";
}
