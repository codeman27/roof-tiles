import { evaluateMove, getBoardSize, touchesLetter } from "./engine.mjs";

export const HINTS_PER_GAME = 5;

const ALL_LETTERS = (1 << 26) - 1;
const codeOf = letter => letter.charCodeAt(0) - 65;
const indexes = new WeakMap();

function indexWords(dictionary) {
  let index = indexes.get(dictionary);
  if (index) return index;
  const words = [...dictionary];
  const masks = new Int32Array(words.length);
  words.forEach((word, position) => {
    let mask = 0;
    for (let i = 0; i < word.length; i++) mask |= 1 << (word.charCodeAt(i) - 65);
    masks[position] = mask;
  });
  index = { words, masks };
  indexes.set(dictionary, index);
  return index;
}

function bitCount(value) {
  let count = 0;
  for (; value; value &= value - 1) count++;
  return count;
}

// For each empty square, the letters that keep the word crossing it valid, or null if nothing crosses it.
function crossingLetters(board, lines, dictionary) {
  const allowed = Array(board.length).fill(null);
  for (const line of lines) {
    line.forEach((square, position) => {
      if (board[square]) return;
      let before = "";
      let after = "";
      for (let i = position - 1; i >= 0 && board[line[i]]; i--) before = board[line[i]].letter + before;
      for (let i = position + 1; i < line.length && board[line[i]]; i++) after += board[line[i]].letter;
      if (!before && !after) return;
      let mask = 0;
      for (let code = 0; code < 26; code++) {
        if (dictionary.has(before + String.fromCharCode(65 + code) + after)) mask |= 1 << code;
      }
      allowed[square] = mask;
    });
  }
  return allowed;
}

// When a letter is short on real tiles, which copy uses the blank changes the score.
function tileChoices(squares, rack) {
  const choices = [];
  const needed = {};
  const owned = {};
  for (const { letter } of squares) needed[letter] = (needed[letter] ?? 0) + 1;
  rack.forEach((letter, rackIndex) => (owned[letter] ??= []).push(rackIndex));
  const assign = (position, placements, real, short, blanks) => {
    if (position === squares.length) {
      choices.push(placements);
      return;
    }
    const { index, letter } = squares[position];
    const used = real[letter] ?? 0;
    if (used < (owned[letter]?.length ?? 0)) {
      assign(position + 1, [...placements, { index, letter, rackIndex: owned[letter][used] }],
        { ...real, [letter]: used + 1 }, short, blanks);
    }
    if (short[letter] > 0) {
      assign(position + 1, [...placements, { index, letter, rackIndex: owned["?"][blanks] }],
        real, { ...short, [letter]: short[letter] - 1 }, blanks + 1);
    }
  };
  const short = Object.fromEntries(Object.entries(needed)
    .map(([letter, count]) => [letter, count - (owned[letter]?.length ?? 0)]));
  assign(0, [], {}, short, 0);
  return choices.filter(placements => placements.length === squares.length);
}

// Yields the scored tile choices for each playable placement, and null at regular points where a caller may pause.
export function* searchMoves(state, dictionary) {
  const { board } = state;
  const size = getBoardSize(state);
  const rack = state.players[state.currentPlayer].rack;
  const { words, masks } = indexWords(dictionary);
  const center = Math.floor(board.length / 2);
  const firstMove = !board.some(Boolean);
  const rows = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => row * size + column));
  const columns = rows.map((_, column) => rows.map(row => row[column]));
  const counts = new Int8Array(26);
  let rackMask = 0;
  let blanks = 0;
  for (const letter of rack) {
    if (letter === "?") blanks++;
    else {
      counts[codeOf(letter)]++;
      rackMask |= 1 << codeOf(letter);
    }
  }

  function* searchLine(line, crossing, direction) {
    const joins = line.map(square => !board[square] && (firstMove ? square === center : crossing[square] !== null));
    if (!line.some((square, position) => board[square] || joins[position])) return;
    const letters = line.map(square => board[square] ? codeOf(board[square].letter) : -1);
    const allowed = line.map(square => crossing[square] ?? ALL_LETTERS);
    const available = letters.reduce((mask, code) => code < 0 ? mask : mask | 1 << code, rackMask);
    const taken = new Int8Array(size);
    for (let entry = 0; entry < words.length; entry++) {
      if (entry % 2048 === 0) yield null;
      const missing = masks[entry] & ~available;
      if (missing && bitCount(missing) > blanks) continue;
      const word = words[entry];
      for (let start = 0; start + word.length <= size; start++) {
        const end = start + word.length;
        if ((start && letters[start - 1] >= 0) || (end < size && letters[end] >= 0)) continue;
        let blanksLeft = blanks;
        let placed = 0;
        let connected = false;
        let position = start;
        for (; position < end; position++) {
          const code = word.charCodeAt(position - start) - 65;
          taken[position] = 0;
          if (letters[position] >= 0) {
            if (letters[position] !== code) break;
            connected = true;
            continue;
          }
          if (!(allowed[position] & 1 << code)) break;
          if (counts[code] > 0) {
            counts[code]--;
            taken[position] = 1;
          } else if (blanksLeft > 0) blanksLeft--;
          else break;
          placed++;
          if (joins[position]) connected = true;
        }
        const fits = position === end && placed > 0 && connected;
        for (let i = start; i < Math.min(position + 1, end); i++) {
          if (taken[i]) counts[word.charCodeAt(i - start) - 65]++;
          taken[i] = 0;
        }
        if (!fits) continue;
        const span = line.slice(start, end);
        const squares = span.flatMap((index, i) => board[index] ? [] : [{ index, letter: word[i] }]);
        const choices = [];
        for (const placements of tileChoices(squares, rack)) {
          const { valid, score } = evaluateMove(state, placements, dictionary);
          if (valid) choices.push({ word, score, placements, direction });
        }
        if (choices.length) yield choices;
      }
    }
  }

  const acrossCrossings = crossingLetters(board, columns, dictionary);
  const downCrossings = crossingLetters(board, rows, dictionary);
  for (const line of rows) yield* searchLine(line, acrossCrossings, "horizontal");
  for (const line of columns) yield* searchLine(line, downCrossings, "vertical");
}

export function findBetterMoves(state, dictionary, scoreToBeat = -1) {
  const moves = [];
  for (const choices of searchMoves(state, dictionary)) {
    if (choices) moves.push(...choices.filter(move => move.score > scoreToBeat));
  }
  return moves;
}

// Mark a square next to a played letter, ideally in line with the word, or the center star on the first move.
function hintSquare(state, placements, direction) {
  const squares = placements.map(tile => tile.index);
  return squares.find(index => touchesLetter(state, index, [direction]))
    ?? squares.find(index => touchesLetter(state, index))
    ?? Math.floor(state.board.length / 2);
}

// Aim halfway between the best attempt and the best possible move, so hints improve as attempts do.
export function findHint(state, dictionary, scoreToBeat = -1) {
  const moves = findBetterMoves(state, dictionary, scoreToBeat);
  if (!moves.length) return null;
  const best = moves.reduce((max, move) => Math.max(max, move.score), 0);
  const target = (Math.max(scoreToBeat, 0) + best) / 2;
  const { placements, direction, score } = moves.filter(move => move.score >= target)
    .reduce((lowest, move) => move.score < lowest.score ? move : lowest);
  return { index: hintSquare(state, placements, direction), direction, score };
}

const storageKey = (owner, gameId) => `roof-tiles-hints-v1:${owner}:${gameId}`;
const turnKey = state => `${state.turn}:${state.players[state.currentPlayer].rack.join("")}`;

export function readHints(owner, gameId, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(storageKey(owner, gameId)));
    if (saved && Array.isArray(saved.usedTurns) && saved.usedTurns.every(Number.isInteger)) {
      return { usedTurns: saved.usedTurns, best: saved.best ?? null, hint: saved.hint ?? null };
    }
  } catch {}
  return { usedTurns: [], best: null, hint: null };
}

function writeHints(owner, gameId, record, storage) {
  storage.setItem(storageKey(owner, gameId), JSON.stringify(record));
}

// Version 0.5.0 could mark a square in open space; return that hint so it can be used again.
function refundStrayHint(record, state) {
  if (record.hint?.key !== turnKey(state) || !state.board.some(Boolean) || touchesLetter(state, record.hint.index)) return record;
  return { ...record, usedTurns: record.usedTurns.filter(turn => turn !== state.turn), hint: null };
}

// Fresh tiles change the rack, so an earlier attempt or hint no longer applies to the same turn.
export function hintStatus(saved, state) {
  const record = refundStrayHint(saved, state);
  const key = turnKey(state);
  const best = record.best?.key === key ? record.best : null;
  const hint = record.hint?.key === key ? record.hint : null;
  const beaten = Boolean(hint && best && best.score >= hint.score);
  return {
    remaining: Math.max(0, HINTS_PER_GAME - record.usedTurns.length),
    usedThisTurn: record.usedTurns.includes(state.turn),
    best,
    hint: beaten ? null : hint,
    beaten
  };
}

export function recordAttempt(owner, gameId, state, { words, score }, storage = globalThis.localStorage) {
  const record = readHints(owner, gameId, storage);
  const { best } = hintStatus(record, state);
  if (best && best.score >= score) return;
  writeHints(owner, gameId, { ...record, best: { key: turnKey(state), words, score } }, storage);
}

export function useHint(owner, gameId, state, dictionary, storage = globalThis.localStorage) {
  const record = refundStrayHint(readHints(owner, gameId, storage), state);
  const { remaining, usedThisTurn, best } = hintStatus(record, state);
  if (usedThisTurn) throw new Error("You have already used a hint this turn.");
  if (!remaining) throw new Error("You have used all your hints for this game.");
  const found = findHint(state, dictionary, best?.score);
  if (!found) return null;
  const hint = { ...found, key: turnKey(state) };
  writeHints(owner, gameId, { ...record, usedTurns: [...record.usedTurns, state.turn], hint }, storage);
  return hint;
}
