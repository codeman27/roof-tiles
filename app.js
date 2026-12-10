import { BOARD_SIZE, FRESH_TILES_PER_GAME, POINTS, getBoardSize, getPremiums, getFreshTilesRemaining, createGame, evaluateMove, playMove, passTurn, exchangeTiles, redrawTiles, isValidState, wordsAt } from "./engine.mjs";
import { findDefinitions, findWiktionaryDefinitions } from "./definitions.mjs";

const $ = id => document.getElementById(id);
const boardViewport = document.querySelector(".board-viewport");
function resizeApp() {
  const viewport = window.visualViewport;
  if (viewport && viewport.scale !== 1) return;
  document.documentElement.style.setProperty("--app-height", `${viewport?.height ?? window.innerHeight}px`);
}
resizeApp();
window.addEventListener("resize", resizeApp);
window.addEventListener("pageshow", resizeApp);
window.visualViewport?.addEventListener("resize", resizeApp);
document.addEventListener("gesturestart", event => event.preventDefault(), { passive: false });

const SAVE_KEY = "wordwell-local-v1";
let state = null;
let games = [];
let selectedGameId = null;
let saveBlocked = false;
let dictionary = null;
let definitions = null;
let wiktionaryDefinitions = null;
let definitionRequest = 0;
let locked = true;
let placements = [];
let selected = null;
let exchanging = false;
let exchangeSelection = new Set();
let activeScreen = "home";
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
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const RULES = [
  ["Place your letters", "Tap a rack letter, then a board square, or drag it there. The board zooms in after your first letter; drag an empty area to see the rest. Drag unplayed letters to another square or back to the shelf. Tap an unplayed tile to recall it, use the undo button to recall letters one at a time, or use Recall letters to take them all back. Your first word must cross the center star and have at least two letters."],
  ["Build on a word", "Place your new letters in one row or column, without gaps. Connect to a letter already played. Every word you make, including crossing words, is checked before you play."],
  ["Make the most of a square", "2L and 3L multiply a letter’s points. 2W and 3W multiply the word; the center is 2W. Only new tiles activate bonuses. Use all seven letters for 50 extra points. Blanks keep their chosen letter and always score zero."],
  ["Pass or exchange", "Use the buttons above the board to pass or exchange letters instead of playing a word. Exchanging requires at least seven letters in the bag and uses your turn. Select letters, then confirm the exchange."],
  ["Fresh tiles", "Each player can use Fresh tiles up to three times per game, and only once per turn. Return all your letters to the bag and draw seven. Your turn continues, and returned letters might come back. At least seven tiles must be available between your rack and the bag."],
  ["Finishing a game", "When the bag is empty and someone uses their last letter, the other player’s remaining letter points are deducted and given to that player. Six consecutive turns without points also end play, with each player’s remaining letters deducted."],
  ["Keep your letters private", "Completed turns are saved in this browser; unplayed tiles are not. Going home or switching apps hides letters and recalls unplayed tiles. Pass-screen privacy hides letters from casual view, not from someone inspecting the browser’s saved data."],
  ["About the dictionary", "Words are checked offline using combined word-list, Wordnik, and ESDB/SCOWL lists. Tap a played tile to look up offline definitions from Open English WordNet and Wiktionary. Some playable words have no definition. This is not an official Scrabble list; names and one-letter words are not supported."]
];

function reportError(message, source = "general") {
  $("app-error").textContent = message;
  $("app-error").dataset.source = source;
  $("app-error").hidden = false;
}

function readSave() {
  pendingDraws = [0, 0];
  games = [];
  selectedGameId = null;
  saveBlocked = false;
  try {
    const saved = localStorage.getItem(SAVE_KEY);
    if (!saved) return null;
    const envelope = JSON.parse(saved);
    if (envelope.version === 1) {
      games = [{ id: 1, state: envelope.state, pendingDraws: envelope.pendingDraws === undefined ? [0, 0] : envelope.pendingDraws }];
      selectedGameId = 1;
    } else if (envelope.version === 2 && Array.isArray(envelope.games)) {
      games = envelope.games;
      selectedGameId = envelope.selectedGameId;
    } else {
      throw new Error("The saved game has an unsupported or damaged format.");
    }
    const ids = new Set();
    for (const game of games) {
      if (!game || !Number.isSafeInteger(game.id) || game.id < 1 || ids.has(game.id) || !isValidState(game.state)) {
        throw new Error("The saved game has an unsupported or damaged format.");
      }
      ids.add(game.id);
      if (!Array.isArray(game.pendingDraws) || game.pendingDraws.length !== 2
        || !game.pendingDraws.every((count, index) => Number.isInteger(count)
          && count >= 0 && count <= game.state.players[index].rack.length)) {
        throw new Error("The saved tile draw has an unsupported or damaged format.");
      }
    }
    const selectedGame = games.find(game => game.id === selectedGameId);
    if ((games.length && !selectedGame) || (!games.length && selectedGameId !== null)) {
      throw new Error("The selected game has an unsupported or damaged format.");
    }
    if (!selectedGame) return null;
    pendingDraws = [...selectedGame.pendingDraws];
    return selectedGame.state;
  } catch (error) {
    games = [];
    selectedGameId = null;
    saveBlocked = true;
    reportError(`Your saved games could not be opened: ${error.message} Your saved data has not been replaced.`);
    return null;
  }
}

function save() {
  if (saveBlocked) return false;
  const game = games.find(item => item.id === selectedGameId);
  if (game) {
    game.state = state;
    game.pendingDraws = [...pendingDraws];
  }
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 2, games, selectedGameId }));
    return true;
  } catch (error) {
    reportError(`This game could not be saved: ${error.message} You can keep playing, but reloading may lose progress.`);
    return false;
  }
}

function clearDraft() {
  cancelTileDrag();
  cancelBoardPan();
  placements = [];
  boardViewport.classList.remove("zoomed");
  selected = null;
  exchanging = false;
  exchangeSelection.clear();
}

function hideLetters() {
  clearTimeout(drawTimer);
  drawTimer = null;
  locked = true;
  clearDraft();
  confirmAction = null;
  $("confirm-dialog").close();
  $("blank-dialog").close();
  $("word-dialog").close();
  $("game-menu-dialog").close();
  render();
}

function showScreen(name) {
  if (activeScreen === "board" && name !== "board") hideLetters();
  activeScreen = name;
  document.body.classList.toggle("board-screen", name === "board");
  document.body.classList.toggle("playing-board", name === "board" && !$("game-content").hidden);
  ["home", "games", "board", "friends"].forEach(screen => {
    $(`screen-${screen}`).hidden = screen !== name;
  });
  document.querySelectorAll("[data-screen]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.screen === name || (button.dataset.screen === "home" && name === "games")));
  });
  document.querySelector(`#screen-${name} h1`).focus();
  updateMenu();
}

function updateMenu() {
  $("game-turn-actions").hidden = activeScreen !== "board" || !state || locked || state.over;
  $("game-details").disabled = !state;
  $("new-game").disabled = saveBlocked;
}

document.querySelectorAll("[data-screen], [data-goto]").forEach(button => {
  button.addEventListener("click", () => {
    $("game-menu-dialog").close();
    showScreen(button.dataset.screen || button.dataset.goto);
  });
});
document.querySelector(".brand").addEventListener("click", event => {
  event.preventDefault();
  showScreen("home");
});

function openNewGame() {
  $("game-menu-dialog").close();
  if (saveBlocked) return;
  $("restart-warning").textContent = "Two players, one device. Your other local games will stay saved.";
  $("names-error").hidden = true;
  $("new-game-dialog").showModal();
}
$("new-game").addEventListener("click", openNewGame);
$("home-play").addEventListener("click", () => {
  if (games.length > 1) showScreen("games");
  else if (state) showScreen("board");
  else openNewGame();
});
$("new-game-form").addEventListener("submit", event => {
  event.preventDefault();
  const names = [$("player-one").value.trim(), $("player-two").value.trim()];
  if (names.some(name => !name) || names[0].toLowerCase() === names[1].toLowerCase()) {
    $("names-error").textContent = "Choose two different names so it’s clear whose turn it is.";
    $("names-error").hidden = false;
    return;
  }
  hideLetters();
  state = createGame(names);
  pendingDraws = [7, 7];
  selectedGameId = games.reduce((max, game) => Math.max(max, game.id), 0) + 1;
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
  button.addEventListener("click", () => $(button.dataset.close).close());
});
document.querySelectorAll("[data-back]").forEach(button => {
  button.addEventListener("click", () => {
    button.closest("dialog").close();
    $(button.dataset.back).showModal();
  });
  button.closest("dialog").addEventListener("cancel", event => {
    event.preventDefault();
    button.click();
  });
});
document.querySelectorAll("[data-open]").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
    if (button.dataset.open === "rules-dialog") {
      rulesPage = 0;
      renderRules();
    }
    $(button.dataset.open).showModal();
  });
});
function renderRules() {
  $("rules-heading").textContent = RULES[rulesPage][0];
  $("rules-copy").textContent = RULES[rulesPage][1];
  $("rules-page").textContent = `${rulesPage + 1} of ${RULES.length}`;
  $("rules-previous").disabled = rulesPage === 0;
  $("rules-next").disabled = rulesPage === RULES.length - 1;
  $("rules-license").hidden = rulesPage !== RULES.length - 1;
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

function renderHome() {
  const multiple = games.length > 1;
  $("home-turn").textContent = multiple ? `${games.length} local games` : state ? (state.over ? "Game complete" : `${state.players[state.currentPlayer].name}’s turn`) : "Make yourself at home";
  $("home-turn").title = $("home-turn").textContent;
  $("ready-heading").textContent = multiple ? "Your local games" : state ? (state.over ? "A game well played" : "Your local game") : "A word with a friend";
  $("home-scores").replaceChildren();
  if (multiple) {
    $("home-scores").textContent = "Pick up where you left off.";
  } else if (state) {
    state.players.forEach(player => {
      const span = document.createElement("span");
      const name = document.createElement("span");
      name.className = "home-player-name";
      name.textContent = player.name;
      name.title = player.name;
      const score = document.createElement("strong");
      score.textContent = player.score;
      span.append(name, score);
      $("home-scores").append(span);
    });
  } else {
    $("home-scores").textContent = "Ready when you are.";
  }
  $("home-play").textContent = multiple ? "View your games →" : state ? (state.over ? "View finished game →" : "Continue local game →") : "Start a local game →";
  $("home-play").disabled = saveBlocked && !state;
  document.querySelector(".home-games-link").hidden = multiple;
}

function renderGames() {
  const list = $("games-list");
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

function render() {
  renderHome();
  renderGames();
  const needsHandoff = !state || (locked && !state.over);
  $("handoff").hidden = !needsHandoff;
  $("game-content").hidden = needsHandoff;
  document.body.classList.toggle("playing-board", activeScreen === "board" && !needsHandoff);
  updateMenu();
  $("pass-turn").disabled = needsHandoff || state?.over || exchanging || drawingTiles();
  $("swap-tiles").disabled = needsHandoff || state?.over || drawingTiles();
  updateFreshTilesControl();
  $("rack").replaceChildren();
  $("board").replaceChildren();
  $("game-result").hidden = !state?.over;
  if (needsHandoff) $("move-preview").textContent = "";
  if (!state) return;
  const current = state.players[state.currentPlayer];
  $("board-heading").textContent = `${state.players[0].name} & ${state.players[1].name}`;
  $("game-subtitle").textContent = state.over ? "A little word time, well spent." : `Turn ${state.turn} · ${current.name}’s word time`;
  $("handoff-heading").textContent = `Pass the device to ${current.name}.`;
  $("handoff-description").textContent = "Your letters stay hidden until you’re ready.";
  $("reveal-rack").textContent = "Show my letters";
  $("last-move").textContent = state.lastMove;
  renderBagCount();
  if (needsHandoff) return;
  $("player-scores").replaceChildren();
  state.players.forEach((player, index) => {
    const card = document.createElement("div");
    card.className = `player-score${index === state.currentPlayer && !state.over ? " current" : ""}`;
    const label = document.createElement("span");
    label.textContent = player.name;
    const turn = document.createElement("small");
    turn.textContent = state.over ? "Final score" : (index === state.currentPlayer ? "Your turn" : "Next turn");
    label.append(turn);
    const score = document.createElement("strong");
    score.textContent = player.score;
    const last = document.createElement("small");
    last.className = "player-last-play";
    const words = document.createElement("span");
    words.textContent = player.lastPlay ? `Last: ${player.lastPlay.words.join(" + ")}` : "Last: —";
    last.append(words);
    if (player.lastPlay) {
      const points = document.createElement("span");
      points.textContent = `+${player.lastPlay.score} pts`;
      last.append(points);
      last.title = `Last play: ${player.lastPlay.words.join(" + ")} for ${player.lastPlay.score} points.`;
      last.setAttribute("aria-label", last.title);
    }
    card.append(label, score, last);
    $("player-scores").append(card);
  });
  $("last-move").textContent = state.lastMove;
  $("rack-section").hidden = state.over;
  if (state.over) {
    const [a, b] = state.players;
    $("game-result").textContent = a.score === b.score
      ? `A tie! ${a.name} and ${b.name} finished with ${a.score} points each.`
      : `${a.score > b.score ? a.name : b.name} wins, ${Math.max(a.score, b.score)} to ${Math.min(a.score, b.score)}. ${state.lastMove}`;
  }
  renderBoard();
  if (!state.over) renderRack();
}

function renderBoard() {
  cancelTileDrag();
  const board = $("board");
  board.replaceChildren();
  const size = getBoardSize(state);
  const premiums = getPremiums(state);
  board.style.setProperty("--board-size", size);
  board.setAttribute("aria-label", `${size} by ${size} word game board`);
  if (focusedCell >= state.board.length) focusedCell = Math.floor(state.board.length / 2);
  for (let index = 0; index < state.board.length; index++) {
    const draft = placements.find(tile => tile.index === index);
    const tile = draft ? { letter: draft.letter, blank: state.players[state.currentPlayer].rack[draft.rackIndex] === "?" } : state.board[index];
    const premium = premiums[index];
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "board-cell";
    cell.dataset.index = index;
    cell.tabIndex = index === focusedCell ? 0 : -1;
    const coordinate = `Row ${Math.floor(index / size) + 1}, column ${index % size + 1}`;
    if (tile) {
      cell.classList.add("letter");
      if (draft) cell.classList.add("draft");
      if (tile.blank) cell.classList.add("blank-tile");
      cell.textContent = tile.letter;
      const points = document.createElement("small");
      points.textContent = tile.blank ? 0 : POINTS[tile.letter];
      cell.append(points);
      cell.setAttribute("aria-label", `${coordinate}: ${tile.blank ? "blank as " : ""}${tile.letter}${draft ? ", unplayed; tap to recall" : ", played; tap to look up words"}`);
    } else {
      if (premium.word > 1) cell.classList.add("word-bonus");
      if (premium.letter > 1) cell.classList.add("letter-bonus");
      const center = index === Math.floor(state.board.length / 2);
      cell.textContent = center ? "★" : premium.label;
      cell.setAttribute("aria-label", `${coordinate}: ${center ? "center star, " : ""}${premium.label || "empty"}`);
    }
    board.append(cell);
  }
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
  if (isZoomed !== wasZoomed && oldRect.width > 0 && !reducedMotion.matches) animateZoom(oldRect);
}

// Animate from the previous on-screen board rect to the new one with a transform, since the layout change is instant.
function animateZoom(oldRect) {
  const board = $("board");
  const rect = board.getBoundingClientRect();
  const scale = oldRect.width / rect.width;
  board.getAnimations().forEach(animation => animation.cancel());
  board.animate([
    { transformOrigin: "0 0", transform: `translate(${oldRect.left - rect.left}px, ${oldRect.top - rect.top}px) scale(${scale})` },
    { transformOrigin: "0 0", transform: "none" }
  ], { duration: 180, easing: "ease-out" });
}

function renderRack() {
  cancelTileDrag();
  const rack = $("rack");
  rack.replaceChildren();
  const letters = state.players[state.currentPlayer].rack;
  const drawing = drawingTiles();
  $("rack").inert = drawing;
  $("board").inert = drawing;
  document.querySelector(".turn-actions").inert = drawing;
  for (let rackIndex = 0; rackIndex < 7; rackIndex++) {
    const letter = letters[rackIndex];
    if (!letter || rackIndex >= letters.length - pendingDraws[state.currentPlayer]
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
    button.dataset.rackIndex = rackIndex;
    button.setAttribute("aria-label", `${letter === "?" ? "Blank" : letter}, ${POINTS[letter]} points`);
    button.setAttribute("aria-pressed", String(exchanging ? exchangeSelection.has(rackIndex) : selected === rackIndex));
    button.textContent = letter === "?" ? "◇" : letter;
    const score = document.createElement("small");
    score.textContent = POINTS[letter];
    score.setAttribute("aria-hidden", "true");
    button.append(score);
    button.addEventListener("click", () => {
      if (exchanging) {
        if (exchangeSelection.has(rackIndex)) exchangeSelection.delete(rackIndex);
        else exchangeSelection.add(rackIndex);
      } else {
        selected = selected === rackIndex ? null : rackIndex;
      }
      renderRack();
      rack.querySelector(`[data-rack-index="${rackIndex}"]`)?.focus({ preventScroll: true });
      announce(exchanging
        ? `${exchangeSelection.size} letters selected to exchange.`
        : (selected === null ? "Choose a letter when you’re ready." : `${letter === "?" ? "Blank" : letter} selected. Now choose an empty square.`));
    });
    rack.append(button);
  }
  renderBagCount();
  $("rack-heading").textContent = exchanging ? "Choose letters to exchange" : `${state.players[state.currentPlayer].name}’s letters`;
  $("board-clear").textContent = exchanging ? "Cancel exchange" : "Recall letters";
  $("undo-letter").disabled = exchanging || drawing || !placements.length;
  $("pass-turn").disabled = exchanging || drawing;
  $("swap-tiles").disabled = drawing;
  updateFreshTilesControl();
  updatePreview();
}

function updateFreshTilesControl() {
  const used = Boolean(state?.freshTilesUsed);
  const remaining = state ? getFreshTilesRemaining(state) : FRESH_TILES_PER_GAME;
  const exhausted = remaining === 0;
  const tooFew = state && state.bag.length + state.players[state.currentPlayer].rack.length < 7;
  $("fresh-tiles").disabled = !state || locked || state.over || drawingTiles() || exchanging;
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

function drawingTiles() {
  return Boolean(state && !state.over && !locked && pendingDraws[state.currentPlayer]);
}

function renderBagCount() {
  const count = state.bag.length + (state.over ? 0 : pendingDraws[0] + pendingDraws[1]);
  const text = `${count} ${count === 1 ? "tile" : "tiles"} left`;
  $("tiles-remaining").textContent = text;
  $("bag-count").textContent = `${text} in the bag`;
}

function revealDrawnTile() {
  drawTimer = null;
  if (!drawingTiles()) return;
  pendingDraws[state.currentPlayer]--;
  save();
  renderRack();
  const rackIndex = state.players[state.currentPlayer].rack.length - pendingDraws[state.currentPlayer] - 1;
  $("rack").querySelector(`[data-rack-index="${rackIndex}"]`)?.classList.add("tile-arriving");
  if (drawingTiles()) {
    drawTimer = setTimeout(revealDrawnTile, 300);
  } else {
    announce("Your letters are ready.");
    $("rack").querySelector("button")?.focus({ preventScroll: true });
  }
}

function startTileDraw() {
  if (!drawingTiles()) return;
  if (reducedMotion.matches) {
    pendingDraws[state.currentPlayer] = 0;
    save();
    renderRack();
    return;
  }
  announce("Drawing your letters…");
  drawTimer = setTimeout(revealDrawnTile, 300);
}

function updatePreview() {
  const result = placements.length && dictionary ? evaluateMove(state, placements, dictionary) : null;
  $("move-preview").textContent = !dictionary ? "Word checking is unavailable until the dictionary loads."
    : exchanging ? "Select letters to exchange."
      : result ? (result.valid ? `${result.words.join(" + ")} · ${result.score} points` : result.error)
        : "";
  $("board").querySelector(".move-badge")?.remove();
  $("board").querySelector(".feedback-anchor")?.classList.remove("feedback-anchor");
  $("board").querySelectorAll(".board-cell.draft").forEach(cell => {
    cell.classList.toggle("move-valid", Boolean(result?.valid));
    cell.classList.toggle("move-invalid", Boolean(result && !result.valid));
    cell.title = $("move-preview").textContent;
    cell.setAttribute("aria-describedby", "move-preview");
  });
  if (placements.length) {
    const index = Math.max(...placements.map(tile => tile.index));
    const anchor = $("board").querySelector(`[data-index="${index}"]`);
    const badge = document.createElement("span");
    badge.className = `move-badge ${result ? (result.valid ? "valid" : "invalid") : "pending"}`;
    badge.textContent = result ? (result.valid ? result.score : "!") : "…";
    badge.setAttribute("aria-hidden", "true");
    anchor.classList.add("feedback-anchor");
    anchor.append(badge);
  }
  $("play-word").textContent = exchanging ? `Exchange (${exchangeSelection.size})` : "Play word";
  $("play-word").disabled = drawingTiles() || (exchanging ? !exchangeSelection.size : !dictionary || !placements.length);
}

function announce(message, visible = false) {
  $("board-status-text").textContent = message;
  $("board-status-text").classList.toggle("notice", visible);
}

function cancelTileDrag() {
  const drag = tileDrag;
  tileDrag = null;
  if (!drag) return;
  if (drag.active) suppressTileClick = true;
  drag.ghost?.remove();
  drag.source.classList.remove("drag-origin");
  document.querySelectorAll(".tile-drop-target").forEach(target => target.classList.remove("tile-drop-target"));
  if (drag.source.hasPointerCapture(drag.pointerId)) drag.source.releasePointerCapture(drag.pointerId);
}

function cancelBoardPan() {
  const pan = boardPan;
  boardPan = null;
  const viewport = boardViewport;
  viewport.classList.remove("panning");
  if (pan && viewport.hasPointerCapture(pan.pointerId)) viewport.releasePointerCapture(pan.pointerId);
}

function positionTileDrag(event, drag) {
  const { width, height } = drag;
  const left = Math.max(4, Math.min(innerWidth - width - 4, event.clientX - width / 2));
  const top = Math.max(4, Math.min(innerHeight - height - 4, event.clientY - (event.pointerType === "touch" ? height + 16 : height / 2)));
  drag.ghost.style.left = `${left}px`;
  drag.ghost.style.top = `${top}px`;
  return event.pointerType === "touch"
    ? { x: left + width / 2, y: top + height / 2 }
    : { x: event.clientX, y: event.clientY };
}

function tileDropTarget(x, y) {
  const target = document.elementFromPoint(x, y);
  if (target?.closest("#rack-shelf")) {
    return $("rack-shelf");
  }
  const cell = target?.closest(".board-cell");
  if (cell) return cell;
  const board = $("board");
  if (target !== board) return null;
  const size = getBoardSize(state);
  const first = board.firstElementChild.getBoundingClientRect();
  const last = board.lastElementChild.getBoundingClientRect();
  if (x < first.left || x > last.right || y < first.top || y > last.bottom) return null;
  const col = Math.round((x - (first.left + first.width / 2)) / ((last.left - first.left) / (size - 1)));
  const row = Math.round((y - (first.top + first.height / 2)) / ((last.top - first.top) / (size - 1)));
  return board.children[Math.max(0, Math.min(size - 1, row)) * size + Math.max(0, Math.min(size - 1, col))];
}

function canDropTile(target, drag) {
  if (!target) return false;
  if (target === $("rack-shelf")) return true;
  const index = Number(target.dataset.index);
  return !state.board[index] && !placements.some(tile => tile.index === index && tile.rackIndex !== drag.rackIndex);
}

function showTileDropTarget(target, drag) {
  const onBoard = target && target !== $("rack-shelf");
  const allowed = canDropTile(target, drag);
  drag.ghost.classList.toggle("over-board", Boolean(onBoard));
  drag.ghost.classList.toggle("invalid-drop-target", Boolean(onBoard && !allowed));
  if (onBoard) {
    const bounds = target.getBoundingClientRect();
    drag.ghost.style.left = `${bounds.left}px`;
    drag.ghost.style.top = `${bounds.top}px`;
    drag.ghost.style.width = `${bounds.width}px`;
    drag.ghost.style.height = `${bounds.height}px`;
    drag.ghost.style.fontSize = `${Math.max(8, Math.min(24, bounds.width * 0.7))}px`;
  } else {
    drag.ghost.style.width = `${drag.width}px`;
    drag.ghost.style.height = `${drag.height}px`;
    drag.ghost.style.fontSize = "";
  }
  document.querySelectorAll(".tile-drop-target").forEach(element => element.classList.remove("tile-drop-target"));
  if (allowed) target.classList.add("tile-drop-target");
}

document.addEventListener("pointerdown", event => {
  if (tileDrag) cancelTileDrag();
  suppressTileClick = false;
  suppressBoardClick = false;
  const source = event.target.closest(".rack-tile, .board-cell.draft");
  if (!source || !event.isPrimary || event.button !== 0 || !state || locked || state.over || exchanging || document.querySelector("dialog[open]")) return;
  const originIndex = source.classList.contains("draft") ? Number(source.dataset.index) : null;
  const rackIndex = originIndex === null ? Number(source.dataset.rackIndex)
    : placements.find(tile => tile.index === originIndex).rackIndex;
  tileDrag = { source, rackIndex, originIndex, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false, ghost: null };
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
    document.body.append(drag.ghost);
    drag.source.classList.add("drag-origin");
  }
  const point = positionTileDrag(event, drag);
  drag.target = tileDropTarget(point.x, point.y);
  showTileDropTarget(drag.target, drag);
}, { passive: false });

document.addEventListener("pointerup", event => {
  const drag = tileDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  // Keep the last visible target even if the pointer shifts as it lifts.
  const target = drag.active ? drag.target : null;
  const allowed = canDropTile(target, drag);
  cancelTileDrag();
  if (!drag.active) return;
  event.preventDefault();
  if (!allowed) {
    announce("That spot isn’t available. Drop on an empty square, or return an unplayed letter to the shelf.", true);
  } else if (target === $("rack-shelf")) {
    if (drag.originIndex === null) {
      announce("Letter left on the shelf.");
    } else {
      recallTile(placements.find(tile => tile.rackIndex === drag.rackIndex));
      $("rack").querySelector(`[data-rack-index="${drag.rackIndex}"]`).focus({ preventScroll: true });
    }
  } else {
    const index = Number(target.dataset.index);
    if (index === drag.originIndex) {
      announce("Letter left on that square.");
      return;
    }
    focusedCell = index;
    const draft = placements.find(tile => tile.rackIndex === drag.rackIndex);
    if (draft) placeTile(index, drag.rackIndex, draft.letter);
    else requestPlacement(index, drag.rackIndex);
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

$("game-menu").addEventListener("click", () => $("game-menu-dialog").showModal());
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
  if (!cell || (locked && !state.over)) return;
  const index = Number(cell.dataset.index);
  focusedCell = index;
  $("board").querySelector('[tabindex="0"]').tabIndex = -1;
  cell.tabIndex = 0;
  if (state.board[index]) {
    showWordOptions(index);
    return;
  }
  if (state.over) return;
  if (exchanging) {
    announce("Cancel the exchange before placing letters.", true);
    return;
  }
  const draft = placements.find(tile => tile.index === index);
  if (draft) {
    recallTile(draft);
    $("board").querySelector(`[data-index="${index}"]`).focus({ preventScroll: true });
  } else if (selected === null) {
    announce("Choose a letter from your rack first.", true);
  } else {
    requestPlacement(index, selected);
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
      result.textContent = "No definition is available in the local dictionary for this word.";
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

function recallTile(tile) {
  placements = placements.filter(placement => placement.rackIndex !== tile.rackIndex);
  selected = tile.rackIndex;
  renderBoard();
  renderRack();
  announce("Letter recalled and selected. Choose another square.");
}

function requestPlacement(index, rackIndex) {
  if (state.players[state.currentPlayer].rack[rackIndex] === "?") {
    selected = rackIndex;
    renderRack();
    blankTarget = { index, rackIndex };
    $("blank-dialog").showModal();
  } else {
    placeTile(index, rackIndex, state.players[state.currentPlayer].rack[rackIndex]);
  }
}

function placeTile(index, rackIndex, letter) {
  placements = placements.filter(tile => tile.rackIndex !== rackIndex);
  placements.push({ index, rackIndex, letter });
  selected = null;
  renderBoard();
  renderRack();
  announce(`${letter} placed. Choose another letter, or play your word.`);
  $("board").querySelector(`[data-index="${index}"]`).focus({ preventScroll: true });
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
  clearDraft();
  renderBoard();
  renderRack();
  announce("");
});
$("undo-letter").addEventListener("click", () => {
  if (exchanging || !placements.length) return;
  recallTile(placements[placements.length - 1]);
});
function commit(nextState, drawnCount = 0) {
  pendingDraws[state.currentPlayer] = drawnCount;
  state = nextState;
  if (state.over) pendingDraws = [0, 0];
  save();
  hideLetters();
  if (!state.over) $("handoff-heading").focus();
  else $("board-heading").focus();
}
$("play-word").addEventListener("click", () => {
  if (exchanging) return exchangeAction();
  const result = evaluateMove(state, placements, dictionary);
  if (!result.valid) {
    announce(result.error, true);
    return;
  }
  askConfirmation(`Play for ${result.score} points?`, `${result.words.join(", ")}. This ends your turn and hides your letters.`, "Play word", () => {
    const drawnCount = Math.min(7 - state.players[state.currentPlayer].rack.length + placements.length, state.bag.length);
    commit(playMove(state, placements, dictionary), drawnCount);
  });
});
function askConfirmation(heading, description, label, action, available = true) {
  $("confirm-heading").textContent = heading;
  $("confirm-description").textContent = description;
  $("confirm-action").textContent = label;
  $("confirm-action").disabled = !available;
  confirmAction = action;
  $("confirm-dialog").showModal();
}
$("confirm-action").addEventListener("click", () => {
  const action = confirmAction;
  $("confirm-dialog").close();
  if (!action) return;
  try {
    action();
  } catch (error) {
    reportError(`That turn could not be completed: ${error.message}`);
  }
});
$("confirm-dialog").addEventListener("close", () => {
  if (!$("confirm-dialog").open) confirmAction = null;
});
$("pass-turn").addEventListener("click", () => {
  askConfirmation("Pass this turn?", "This ends your turn. Any unplayed letters return to your rack, and your letters will be hidden for the next person.", "Pass turn", () => commit(passTurn(state)));
});
function exchangeAction() {
  if (state.bag.length < 7) {
    askConfirmation("Exchange unavailable", "You need at least seven letters in the bag to exchange.", "Choose letters", null, false);
    return;
  }
  if (!exchanging) {
    askConfirmation("Exchange letters?", "Choose letters from your rack to exchange. Unplayed letters return to your rack. The exchange ends your turn and needs at least seven tiles in the bag.", "Choose letters", () => {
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
    askConfirmation(`Exchange ${exchangeSelection.size} letters?`, "You’ll draw fresh letters. This uses your turn.", "Exchange letters", () => commit(exchangeTiles(state, [...exchangeSelection]), exchangeSelection.size));
  }
}
$("swap-tiles").addEventListener("click", exchangeAction);
$("fresh-tiles").addEventListener("click", () => {
  if (!getFreshTilesRemaining(state) || state.freshTilesUsed || state.bag.length + state.players[state.currentPlayer].rack.length < 7) {
    askConfirmation("Fresh tiles unavailable", $("fresh-tiles-help").textContent, "Draw fresh tiles", null, false);
    return;
  }
  const remaining = getFreshTilesRemaining(state);
  askConfirmation("Draw fresh tiles?", `All your letters, including any on the board, return to the bag before you draw seven. Some may come back. Your turn continues. You have ${remaining} Fresh tiles ${remaining === 1 ? "use" : "uses"} left, including this one.`, "Draw fresh tiles", () => {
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
$("reveal-rack").addEventListener("click", () => {
  if (!state) return openNewGame();
  locked = false;
  render();
  announce("");
  startTileDraw();
  $("rack").querySelector("button")?.focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state && !state.over) hideLetters();
});
window.addEventListener("storage", event => {
  if (event.key !== SAVE_KEY && event.key !== null) return;
  state = readSave();
  if (state) focusedCell = Math.floor(state.board.length / 2);
  hideLetters();
  if (!saveBlocked) reportError("The saved games changed in another tab. This tab has refreshed them and hidden the letters. Use one tab at a time.");
});

async function loadDictionary() {
  $("dictionary-status").classList.remove("ready");
  $("dictionary-status").textContent = "Loading dictionary…";
  $("dictionary-retry").hidden = true;
  try {
    const response = await fetch("./data/words.txt");
    if (!response.ok) throw new Error(`Dictionary request failed (${response.status}).`);
    const words = (await response.text()).split(/\r?\n/).filter(word => /^[a-z]{2,15}$/.test(word));
    if (words.length < 100000 || !words.includes("cat")) throw new Error("The dictionary file is incomplete.");
    dictionary = new Set(words.map(word => word.toUpperCase()));
    $("dictionary-status").classList.add("ready");
    $("dictionary-status").textContent = "English dictionary ready.";
    if ($("app-error").dataset.source === "dictionary") $("app-error").hidden = true;
    if (state && !locked && !state.over) updatePreview();
  } catch (error) {
    $("dictionary-status").textContent = `Dictionary unavailable: ${error.message}`;
    $("dictionary-retry").hidden = false;
    reportError("Word checking could not load. Open Menu → About to retry.", "dictionary");
  }
}
$("dictionary-retry").addEventListener("click", loadDictionary);

[
  { name: "Rose", code: "MOSS-1234", avatar: "avatar-rose" },
  { name: "Jamie", code: "LAKE-7788", avatar: "avatar-blue" },
  { name: "Pat", code: "PINE-0456", avatar: "avatar-sam" }
].forEach(friend => {
  const item = document.createElement("li");
  const avatar = document.createElement("span");
  avatar.className = `avatar ${friend.avatar}`;
  avatar.textContent = friend.name[0];
  avatar.setAttribute("aria-hidden", "true");
  const details = document.createElement("div");
  details.className = "friend-details";
  const name = document.createElement("strong");
  name.textContent = friend.name;
  const code = document.createElement("span");
  code.textContent = friend.code;
  details.append(name, code);
  item.append(avatar, details);
  $("friends-list").append(item);
});
$("invite-form").addEventListener("submit", event => {
  event.preventDefault();
  const value = $("friend-code-input").value.trim().toUpperCase();
  const valid = /^[A-Z]+-\d{4}$/.test(value);
  $("friend-code-input").setAttribute("aria-invalid", String(!valid));
  $("invite-feedback").classList.toggle("error", !valid);
  if (!valid) {
    $("invite-feedback").textContent = "Use letters, a dash, and four digits, like MOSS-1234.";
    $("friend-code-input").focus();
    return;
  }
  $("friend-code-input").value = value;
  $("invite-feedback").textContent = value === "MOSS-1234"
    ? "Preview: invite Rose? Nothing was sent."
    : `Preview only: ${value} wasn’t looked up. Nothing was sent.`;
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
if (!$("install-offer").hidden) $("install-dialog").showModal();
loadDictionary();
if ("serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) $("reload-update").hidden = false;
  });
  $("offline-status").textContent = "Preparing offline play…";
  const offlineTimeout = setTimeout(() => {
    $("offline-status").textContent = "Offline setup incomplete. Keep this page open.";
  }, 15000);
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(registration => {
    const showReady = () => {
      clearTimeout(offlineTimeout);
      $("offline-status").textContent = "Offline ready on this device.";
    };
    if (registration.active) showReady();
    const worker = registration.installing;
    if (worker) worker.addEventListener("statechange", () => {
      if (worker.state === "activated") showReady();
      if (worker.state === "redundant") {
        clearTimeout(offlineTimeout);
        $("offline-status").textContent = "Offline setup failed. Reconnect and reload.";
      }
    });
  }).catch(error => {
    clearTimeout(offlineTimeout);
    $("offline-status").textContent = `Offline setup failed: ${error.message}`;
  });
} else {
  $("offline-status").textContent = "Offline installation unavailable. Keep this page open.";
}
