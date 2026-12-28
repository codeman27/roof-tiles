import { searchMoves } from "./hints.mjs";

export const MAX_STARS = 3;
const GREAT_SHARE = .75;
const SLICE_MS = 8;

const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

// Finds the best and average scores available this turn, in short slices so the board stays responsive.
// Resolves to null if nothing can be played or the survey is no longer wanted.
export async function surveyPlays(state, dictionary, isWanted = () => true, pause = nextTask) {
  let best = 0;
  let total = 0;
  let count = 0;
  await pause();
  let sliceEnd = performance.now() + SLICE_MS;
  for (const choices of searchMoves(state, dictionary)) {
    if (choices) {
      const score = Math.max(...choices.map(choice => choice.score));
      best = Math.max(best, score);
      total += score;
      count++;
    }
    if (performance.now() < sliceEnd) continue;
    await pause();
    if (!isWanted()) return null;
    sliceEnd = performance.now() + SLICE_MS;
  }
  return count ? { best, average: total / count } : null;
}

export function rateScore(score, { best, average }) {
  if (score >= best * GREAT_SHARE) return 3;
  return score >= average ? 2 : 1;
}
