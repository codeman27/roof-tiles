import { getPublicKey } from "nostr-tools/pure";
import { mergeSummaries } from "./stats.mjs";

const PREFIX = "roof-tiles-stats-v1:";

export function readSummaries(secret, storage = globalThis.localStorage) {
  const owner = getPublicKey(secret);
  let raw;
  try {
    raw = storage.getItem(PREFIX + owner);
  } catch (error) {
    throw new Error("Couldn’t open your statistics.", { cause: error });
  }
  if (!raw) return [];
  try {
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || saved.owner !== owner) throw new Error("Invalid statistics.");
    return mergeSummaries(saved.summaries);
  } catch (error) {
    throw new Error("Your statistics are damaged. They have not been replaced.", { cause: error });
  }
}

export async function saveSummaries(secret, summaries, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely save statistics.");
  const owner = getPublicKey(secret);
  return locks.request(PREFIX + owner, async () => {
    const merged = mergeSummaries(readSummaries(secret, storage), summaries);
    try {
      storage.setItem(PREFIX + owner, JSON.stringify({ version: 1, owner, summaries: merged }));
    } catch (error) {
      throw new Error("Couldn’t save your statistics on this device.", { cause: error });
    }
    return merged;
  });
}
