import { getPublicKey } from "nostr-tools/pure";

const PREFIX = "roof-tiles-draft-v1:";
const GAME_ID = /^[0-9a-f]{32}$/;
const EVENT_ID = /^[0-9a-f]{64}$/;

function key(secret, gameId) {
  if (!GAME_ID.test(gameId)) throw new Error("Invalid game ID.");
  return `${PREFIX}${getPublicKey(secret)}:${gameId}`;
}

export function readDraft(secret, gameId, storage = globalThis.localStorage) {
  let raw;
  try {
    raw = storage.getItem(key(secret, gameId));
  } catch (error) {
    throw new Error("Couldn’t open your saved turn.", { cause: error });
  }
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || saved.owner !== getPublicKey(secret) || saved.gameId !== gameId
      || !EVENT_ID.test(saved.parentId) || !saved.draft || !Array.isArray(saved.draft.random)
      || !Number.isInteger(saved.pendingDraws)
      || saved.pendingDraws < 0 || saved.pendingDraws > 7) throw new Error("Invalid draft.");
    return saved;
  } catch (error) {
    throw new Error("Your saved turn is damaged. It has not been replaced.", { cause: error });
  }
}

export function writeDraft(secret, value, storage = globalThis.localStorage) {
  if (value.version !== 1 || value.owner !== getPublicKey(secret) || !EVENT_ID.test(value.parentId)
    || !value.draft || !Number.isInteger(value.pendingDraws) || value.pendingDraws < 0 || value.pendingDraws > 7) {
    throw new Error("Invalid turn draft.");
  }
  try {
    storage.setItem(key(secret, value.gameId), JSON.stringify(value));
  } catch (error) {
    throw new Error("Couldn’t save fresh-tiles progress on this device.", { cause: error });
  }
}
