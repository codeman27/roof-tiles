import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { readSummaries, saveSummaries } from "./stats-store.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), data };
}
const locks = { request: async (name, action) => action() };

test("completed summaries survive reload, merge idempotently and preserve conflicts", async () => {
  const secret = generateSecretKey();
  const storage = memoryStorage();
  const summary = { gameId: "a".repeat(32), peer: "b".repeat(64), score: 9, opponentScore: 4,
    words: [], bestPlay: null, sevenLetterPlays: 0 };
  await saveSummaries(secret, [summary], { storage, locks });
  await saveSummaries(secret, [summary], { storage, locks });
  assert.deepEqual(readSummaries(secret, storage), [summary]);
  await assert.rejects(saveSummaries(secret, [{ ...summary, score: 10 }], { storage, locks }), /Conflicting/);
  assert.deepEqual(readSummaries(secret, storage), [summary]);
});

test("damaged statistics are not overwritten", async () => {
  const secret = generateSecretKey();
  const storage = memoryStorage();
  const key = `roof-tiles-stats-v1:${getPublicKey(secret)}`;
  storage.data.set(key, "{bad");
  await assert.rejects(saveSummaries(secret, [], { storage, locks }), /damaged/);
  assert.equal(storage.data.get(key), "{bad");
});
