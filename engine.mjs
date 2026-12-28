const POINTS = Object.freeze({
  A: 1, B: 4, C: 6, D: 2, E: 1, F: 4, G: 3, H: 4, I: 1, J: 10, K: 6,
  L: 2, M: 5, N: 2, O: 1, P: 4, Q: 10, R: 1, S: 1, T: 1, U: 2, V: 6,
  W: 5, X: 10, Y: 3, Z: 10, "?": 0
});
const LEGACY_POINTS = Object.freeze({
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5,
  L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4,
  W: 4, X: 8, Y: 4, Z: 10, "?": 0
});
const COUNTS = {
  A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1,
  L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2,
  W: 2, X: 1, Y: 2, Z: 1, "?": 2
};
export const BOARD_SIZE = 15;
export const FRESH_TILES_PER_GAME = 3;
// Turns are verified by replaying them, so a game keeps the scoring it started with. Legacy states have no rules field.
export const CURRENT_RULES = 2;
const SCORING = Object.freeze({ points: POINTS, lengthBonuses: Object.freeze({ 5: 10, 6: 20, 7: 40 }) });
const LEGACY_SCORING = Object.freeze({ points: LEGACY_POINTS, lengthBonuses: Object.freeze({ 7: 50 }) });
const scoringFor = state => state.rules === CURRENT_RULES ? SCORING : LEGACY_SCORING;
export const getPoints = state => scoringFor(state).points;
const PATTERN = [
  "3W .. .. 2L .. .. .. 3W .. .. .. 2L .. .. 3W",
  ".. 2W .. .. .. 3L .. .. .. 3L .. .. .. 2W ..",
  ".. .. 2W .. .. .. 2L .. 2L .. .. .. 2W .. ..",
  "2L .. .. 2W .. .. .. 2L .. .. .. 2W .. .. 2L",
  ".. .. .. .. 2W .. .. .. .. .. 2W .. .. .. ..",
  ".. 3L .. .. .. 3L .. .. .. 3L .. .. .. 3L ..",
  ".. .. 2L .. .. .. 2L .. 2L .. .. .. 2L .. ..",
  "3W .. .. 2L .. .. .. 2W .. .. .. 2L .. .. 3W"
];
const COMPACT_PATTERN = [
  "3W .. .. 2L .. 3W .. 2L .. .. 3W",
  ".. 2W .. .. .. 3L .. .. .. 2W ..",
  ".. .. 2W .. .. 2L .. .. 2W .. ..",
  "2L .. .. 2W .. .. .. 2W .. .. 2L",
  ".. .. .. .. 2W .. 2W .. .. .. ..",
  "3W 3L 2L .. .. 2W .. .. 2L 3L 3W"
];
function makePremiums(pattern, size) {
  return Object.freeze(Array.from({ length: size * size }, (_, index) => {
    const row = Math.floor(index / size);
    const label = pattern[Math.min(row, size - 1 - row)].split(" ")[index % size];
    return Object.freeze({
      letter: label.endsWith("L") ? Number(label[0]) : 1,
      word: label.endsWith("W") ? Number(label[0]) : 1,
      label: label === ".." ? "" : label
    });
  }));
}
export const PREMIUMS = makePremiums(PATTERN, BOARD_SIZE);
const COMPACT_PREMIUMS = makePremiums(COMPACT_PATTERN, 11);
export const getBoardSize = state => state.board.length === 121 ? 11 : BOARD_SIZE;
export const getPremiums = state => getBoardSize(state) === 11 ? COMPACT_PREMIUMS : PREMIUMS;
const isLetter = value => typeof value === "string" && /^[A-Z]$/.test(value);
const isTile = value => isLetter(value) || value === "?";
const rackValue = (state, rack) => rack.reduce((sum, tile) => sum + getPoints(state)[tile], 0);

function shuffle(bag, random) {
  for (let index = bag.length - 1; index > 0; index--) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error("Random values must be between zero and one.");
    const other = Math.floor(value * (index + 1));
    [bag[index], bag[other]] = [bag[other], bag[index]];
  }
  return bag;
}

export function createGame(names = ["Sam", "Rose"], random = Math.random, rules = CURRENT_RULES, hardcore = false) {
  if (!Array.isArray(names) || names.length < 2 || names.length > 4 || names.some(name =>
    typeof name !== "string" || !name.trim() || name.trim().length > 24)) {
    throw new Error("Choose between two and four player names, each between 1 and 24 characters.");
  }
  const bag = shuffle(Object.entries(COUNTS).flatMap(([letter, count]) => Array(count).fill(letter)), random);
  return {
    board: Array(BOARD_SIZE * BOARD_SIZE).fill(null),
    players: names.map(name => ({ name: name.trim(), score: 0, rack: bag.splice(-7) })),
    currentPlayer: 0, bag, scorelessTurns: 0, over: false, turn: 1,
    freshTilesRemaining: names.map(() => FRESH_TILES_PER_GAME),
    ...(rules === CURRENT_RULES ? { rules } : {}),
    ...(hardcore ? { hardcore } : {}),
    lastMove: `${names[0].trim()} starts. Place a word across the center star.`
  };
}

export function getFreshTilesRemaining(state, playerIndex = state.currentPlayer) {
  if (state.freshTilesRemaining !== undefined) return state.freshTilesRemaining[playerIndex];
  return FRESH_TILES_PER_GAME - Number(Boolean(state.freshTilesUsed) && playerIndex === state.currentPlayer);
}

function neighbor(index, step, size) {
  const next = index + step;
  if (next < 0 || next >= size * size) return -1;
  if (Math.abs(step) === 1 && Math.floor(next / size) !== Math.floor(index / size)) return -1;
  return next;
}

export function touchesLetter(state, index, directions = ["horizontal", "vertical"]) {
  const size = getBoardSize(state);
  return directions.flatMap(direction => direction === "horizontal" ? [1, -1] : [size, -size])
    .some(step => Boolean(state.board[neighbor(index, step, size)]));
}

function collectWord(board, index, step, size) {
  let start = index;
  while (neighbor(start, -step, size) !== -1 && board[neighbor(start, -step, size)]) start = neighbor(start, -step, size);
  const indices = [];
  for (let current = start; current !== -1 && board[current]; current = neighbor(current, step, size)) indices.push(current);
  return { key: `${start}:${step}`, indices, word: indices.map(i => board[i].letter).join("") };
}

export function wordsAt(state, index) {
  const size = getBoardSize(state);
  if (!Number.isInteger(index) || index < 0 || index >= state.board.length || !state.board[index]) return [];
  return [1, size].map(step => collectWord(state.board, index, step, size))
    .filter(result => result.indices.length > 1)
    .map(result => ({
      word: result.word,
      direction: result.key.endsWith(":1") ? "across" : "down"
    }));
}

const invalid = error => ({ valid: false, error, score: 0, words: [] });

function scorePlay(state, board, words, placements) {
  const premiums = getPremiums(state);
  const { points, lengthBonuses } = scoringFor(state);
  const placed = new Set(placements.map(tile => tile.index));
  const scored = words.map(({ word, indices }) => {
    const tiles = indices.map(index => ({
      letter: board[index].letter,
      points: board[index].blank ? 0 : points[board[index].letter],
      multiplier: placed.has(index) ? premiums[index].letter : 1
    }));
    const wordMultipliers = indices.filter(index => placed.has(index) && premiums[index].word > 1)
      .map(index => premiums[index].word);
    const sum = tiles.reduce((total, tile) => total + tile.points * tile.multiplier, 0);
    return { word, tiles, sum, wordMultipliers, score: wordMultipliers.reduce((total, value) => total * value, sum) };
  });
  const bonus = lengthBonuses[placements.length] ?? 0;
  return {
    words: scored, lettersPlayed: placements.length, bonus,
    total: scored.reduce((total, word) => total + word.score, bonus)
  };
}

function wordsFormed(board, placements, size) {
  const words = new Map();
  for (const tile of placements) {
    for (const direction of [1, size]) {
      const word = collectWord(board, tile.index, direction, size);
      if (word.indices.length > 1) words.set(word.key, word);
    }
  }
  return [...words.values()];
}

// Break down a completed play from the state it produced.
export function explainPlay(state, placements) {
  return scorePlay(state, state.board, wordsFormed(state.board, placements, getBoardSize(state)), placements);
}

function analyzeMove(state, placements, dictionary) {
  if (!state || state.over) return invalid("This game is over. Start a new game to play again.");
  if (!dictionary || typeof dictionary.has !== "function") return invalid("Load the English dictionary before playing a word.");
  if (!Array.isArray(placements) || !placements.length) return invalid("Place at least one letter first.");
  const rack = state.players[state.currentPlayer].rack;
  const size = getBoardSize(state);
  const usedSquares = new Set();
  const usedRack = new Set();
  for (const tile of placements) {
    if (!tile || !Number.isInteger(tile.index) || tile.index < 0 || tile.index >= size * size) return invalid("Choose a square on the board.");
    if (!Number.isInteger(tile.rackIndex) || tile.rackIndex < 0 || tile.rackIndex >= rack.length) return invalid("Choose a letter from your rack.");
    if (!isLetter(tile.letter)) return invalid("Choose a letter from A to Z for each tile.");
    if (usedSquares.has(tile.index)) return invalid("Two letters cannot share a square.");
    if (usedRack.has(tile.rackIndex)) return invalid("A rack tile can only be used once.");
    if (state.board[tile.index]) return invalid("A played letter cannot be replaced.");
    if (rack[tile.rackIndex] !== "?" && rack[tile.rackIndex] !== tile.letter) return invalid("That letter does not match your rack.");
    usedSquares.add(tile.index);
    usedRack.add(tile.rackIndex);
  }
  const rows = new Set(placements.map(tile => Math.floor(tile.index / size)));
  const columns = new Set(placements.map(tile => tile.index % size));
  if (rows.size > 1 && columns.size > 1) return invalid("Place all your new letters in one row or one column.");
  const board = state.board.slice();
  for (const tile of placements) board[tile.index] = { letter: tile.letter, blank: rack[tile.rackIndex] === "?" };
  const sorted = placements.map(tile => tile.index).sort((a, b) => a - b);
  const step = rows.size === 1 ? 1 : size;
  for (let index = sorted[0]; index <= sorted.at(-1); index += step) {
    if (!board[index]) return invalid("Fill the gaps between your new letters.");
  }
  const firstMove = !state.board.some(Boolean);
  if (firstMove && !usedSquares.has(Math.floor(size * size / 2))) return invalid("Your first word must cross the center star.");
  if (!firstMove && !placements.some(tile => touchesLetter(state, tile.index))) {
    return invalid("Connect your word to a letter already on the board.");
  }
  const words = wordsFormed(board, placements, size);
  if (!words.length) return invalid("Make a word with at least two letters.");
  for (const { word } of words) {
    if (!dictionary.has(word)) return invalid(`“${word}” is not in this game's English dictionary.`);
  }
  const score = scorePlay(state, board, words, placements).total;
  return { valid: true, error: "", score, words: words.map(item => item.word), board };
}

export function evaluateMove(state, placements, dictionary) {
  const { board, ...result } = analyzeMove(state, placements, dictionary);
  return result;
}

function finishTurn(state, actingPlayer) {
  if (state.bag.length === 0 && state.players[actingPlayer].rack.length === 0) {
    const remaining = state.players.reduce((sum, player, index) =>
      sum + (index === actingPlayer ? 0 : rackValue(state, player.rack)), 0);
    state.players[actingPlayer].score += remaining;
    state.players.forEach((player, index) => {
      if (index !== actingPlayer) player.score -= rackValue(state, player.rack);
    });
    state.over = true;
    state.lastMove += " Bag and rack empty; final letter adjustments applied.";
  } else if (state.scorelessTurns >= state.players.length * 3) {
    state.players.forEach(player => { player.score -= rackValue(state, player.rack); });
    state.over = true;
    state.lastMove += " Six turns without points; remaining letter values deducted.";
  }
  return state;
}

function nextTurn(state) {
  return {
    ...state,
    players: state.players.map(player => ({ ...player, rack: [...player.rack] })),
    bag: [...state.bag], currentPlayer: (state.currentPlayer + 1) % state.players.length,
    turn: state.turn + 1, freshTilesUsed: false,
    freshTilesRemaining: state.players.map((_, index) => getFreshTilesRemaining(state, index))
  };
}

export function playMove(state, placements, dictionary) {
  const result = analyzeMove(state, placements, dictionary);
  if (!result.valid) throw new Error(result.error);
  const next = nextTurn(state);
  const player = next.players[state.currentPlayer];
  const used = new Set(placements.map(tile => tile.rackIndex));
  player.rack = player.rack.filter((_, index) => !used.has(index));
  player.rack.push(...next.bag.splice(-Math.min(7 - player.rack.length, next.bag.length)));
  player.score += result.score;
  player.lastPlay = { words: result.words, score: result.score };
  next.board = result.board;
  next.scorelessTurns = result.score > 0 ? 0 : state.scorelessTurns + 1;
  next.lastMove = `${player.name} played ${result.words.join(" + ")} for ${result.score} points.`;
  return finishTurn(next, state.currentPlayer);
}

export function passTurn(state) {
  if (!state || state.over) throw new Error("This game has already ended.");
  const next = nextTurn(state);
  next.scorelessTurns++;
  next.lastMove = `${state.players[state.currentPlayer].name} passed.`;
  return finishTurn(next, state.currentPlayer);
}

// Ends a Hardcore turn after its last try. It counts as a turn without points, like a pass.
export function missTurn(state) {
  if (!state?.hardcore) throw new Error("Only Hardcore games skip a turn after missed tries.");
  if (state.over) throw new Error("This game has already ended.");
  const next = nextTurn(state);
  next.scorelessTurns++;
  next.lastMove = `${state.players[state.currentPlayer].name} ran out of tries.`;
  return finishTurn(next, state.currentPlayer);
}

export function redrawTiles(state, random = Math.random) {
  if (!state || state.over) throw new Error("This game has already ended.");
  if (state.freshTilesUsed) throw new Error("Fresh tiles have already been used this turn.");
  if (getFreshTilesRemaining(state) === 0) throw new Error("No fresh tiles uses remain for this game.");
  const rack = state.players[state.currentPlayer].rack;
  if (state.bag.length + rack.length < 7) throw new Error("At least seven tiles must be available to draw fresh tiles.");
  const bag = shuffle([...state.bag, ...rack], random);
  const players = state.players.map(player => ({ ...player, rack: [...player.rack] }));
  players[state.currentPlayer].rack = bag.splice(-7);
  const freshTilesRemaining = players.map((_, index) => getFreshTilesRemaining(state, index));
  freshTilesRemaining[state.currentPlayer]--;
  return { ...state, players, bag, freshTilesUsed: true, freshTilesRemaining };
}

export function exchangeTiles(state, rackIndices, random = Math.random) {
  if (!state || state.over) throw new Error("This game has already ended.");
  if (state.bag.length < 7) throw new Error("At least seven letters must remain in the bag to exchange.");
  const rack = state.players[state.currentPlayer].rack;
  if (!Array.isArray(rackIndices) || !rackIndices.length ||
    new Set(rackIndices).size !== rackIndices.length ||
    rackIndices.some(index => !Number.isInteger(index) || index < 0 || index >= rack.length)) {
    throw new Error("Choose one or more different letters from your rack to exchange.");
  }
  const next = nextTurn(state);
  const indices = new Set(rackIndices);
  const replacements = next.bag.splice(-rackIndices.length);
  next.players[state.currentPlayer].rack = [...rack.filter((_, index) => !indices.has(index)), ...replacements];
  next.bag.push(...rackIndices.map(index => rack[index]));
  shuffle(next.bag, random);
  next.scorelessTurns++;
  next.lastMove = `${state.players[state.currentPlayer].name} exchanged ${rackIndices.length} letters.`;
  return finishTurn(next, state.currentPlayer);
}

export function isValidState(state) {
  if (!state || typeof state !== "object" || !Array.isArray(state.board) || ![121, BOARD_SIZE * BOARD_SIZE].includes(state.board.length)) return false;
  if (!Array.isArray(state.players) || state.players.length < 2 || state.players.length > 4 || !Array.isArray(state.bag)) return false;
  if (!Number.isInteger(state.currentPlayer) || state.currentPlayer < 0 || state.currentPlayer >= state.players.length) return false;
  if (typeof state.over !== "boolean" || !Number.isSafeInteger(state.turn) || state.turn < 1) return false;
  if (state.rules !== undefined && state.rules !== CURRENT_RULES) return false;
  if (state.hardcore !== undefined && (state.hardcore !== true || state.rules !== CURRENT_RULES)) return false;
  if (state.freshTilesUsed !== undefined && typeof state.freshTilesUsed !== "boolean") return false;
  if (state.freshTilesRemaining !== undefined && (!Array.isArray(state.freshTilesRemaining)
    || state.freshTilesRemaining.length !== state.players.length
    || !state.freshTilesRemaining.every(count => Number.isInteger(count) && count >= 0 && count <= FRESH_TILES_PER_GAME)
    || (state.freshTilesUsed && state.freshTilesRemaining[state.currentPlayer] === FRESH_TILES_PER_GAME))) return false;
  if (!Number.isInteger(state.scorelessTurns) || state.scorelessTurns < 0 || state.scorelessTurns > state.players.length * 3) return false;
  if (typeof state.lastMove !== "string" || state.lastMove.length > 1000) return false;
  const counts = Object.fromEntries(Object.keys(COUNTS).map(letter => [letter, 0]));
  for (const tile of state.board) {
    if (tile === null) continue;
    if (!tile || !isLetter(tile.letter) || typeof tile.blank !== "boolean") return false;
    counts[tile.blank ? "?" : tile.letter]++;
  }
  for (const player of state.players) {
    if (!player || typeof player.name !== "string" || !player.name.trim() || player.name.length > 24) return false;
    if (!Number.isSafeInteger(player.score) || !Array.isArray(player.rack) || player.rack.length > 7) return false;
    if (!player.rack.every(isTile)) return false;
    if (player.lastPlay !== undefined) {
      const last = player.lastPlay;
      if (!last || !Array.isArray(last.words) || last.words.length < 1 || last.words.length > 8
        || !last.words.every(word => typeof word === "string" && /^[A-Z]{2,15}$/.test(word))
        || !Number.isSafeInteger(last.score) || last.score < 0) return false;
    }
    for (const tile of player.rack) counts[tile]++;
  }
  if (state.bag.length > 100 || !state.bag.every(isTile)) return false;
  for (const tile of state.bag) counts[tile]++;
  if (Object.entries(COUNTS).some(([letter, count]) => counts[letter] !== count)) return false;
  const ended = state.scorelessTurns === state.players.length * 3 || (state.bag.length === 0 && state.players.some(player => player.rack.length === 0));
  return state.over === ended;
}
