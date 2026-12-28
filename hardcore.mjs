import { evaluateMove } from "./engine.mjs";

export const TRIES_PER_TURN = 3;

const ANY_WORD = { has: () => true };
const storageKey = (owner, gameId) => `roof-tiles-tries-v1:${owner}:${gameId}`;
const quoted = words => words.map(word => `“${word}”`).join(" and ");
const notWords = words => `${quoted(words)} ${words.length === 1 ? "isn’t a word" : "aren’t words"}.`;

// Each miss lists the words that failed. Misses belong to one turn, so an older turn's record is ignored.
export function readMisses(owner, gameId, turn, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(storageKey(owner, gameId)));
    if (saved?.turn === turn && Array.isArray(saved.misses) && saved.misses.every(Array.isArray)) return saved.misses;
  } catch {}
  return [];
}

function recordMiss(owner, gameId, turn, words, storage) {
  const misses = [...readMisses(owner, gameId, turn, storage), words];
  storage.setItem(storageKey(owner, gameId), JSON.stringify({ turn, misses }));
  return misses;
}

// Checks placement and score without revealing whether untried words are real.
export function previewPlay(state, placements, misses) {
  const result = evaluateMove(state, placements, ANY_WORD);
  if (!result.valid) return result;
  const missed = new Set(misses.flat());
  const repeated = result.words.filter(word => missed.has(word));
  if (repeated.length) return { ...result, valid: false, error: `${notWords(repeated)} You already tried that this turn.` };
  return { ...result, unchecked: true };
}

// Saves a miss before reporting it, so closing the app cannot win a try back.
export function submitPlay(owner, gameId, state, placements, dictionary, storage = globalThis.localStorage) {
  const misses = readMisses(owner, gameId, state.turn, storage);
  if (misses.length >= TRIES_PER_TURN) throw new Error("You have no tries left this turn.");
  const preview = previewPlay(state, placements, misses);
  if (!preview.valid) throw new Error(preview.error);
  const wrong = [...new Set(preview.words.filter(word => !dictionary.has(word)))];
  if (!wrong.length) return { valid: true };
  const left = TRIES_PER_TURN - recordMiss(owner, gameId, state.turn, wrong, storage).length;
  return { valid: false, left, message: notWords(wrong) };
}

export function tryPrompt({ words, score }, left) {
  const play = `${words.join(", ")} for ${score} ${score === 1 ? "point" : "points"}`;
  if (left === 1) {
    return { heading: "Last chance! Make sure it’s a word.",
      description: `${play}. This is your last try. If it isn’t a word, your turn is skipped.` };
  }
  return { heading: `Try ${TRIES_PER_TURN - left + 1} of ${TRIES_PER_TURN}: are you sure?`,
    description: `${play}. If it’s a word, this ends your turn. If it isn’t, you’ll have ${left - 1} ${left === 2 ? "try" : "tries"} left.` };
}
