import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMessage } from "./messaging.mjs";
import { queueMessage } from "./outbox.mjs";
import { readMessages, receiveMessage } from "./inbox.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), data };
}
const locks = { request: async (name, action) => action() };

test("persists incoming encrypted messages and deduplicates relay and recovery copies", async () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const storage = memoryStorage();
  const sent = createMessage(alice, getPublicKey(bob), "friend-request", { name: "Alice" });
  const received = await receiveMessage(bob, sent.wrappers.recipient, { storage, locks });
  assert.equal(received.accepted, true);
  assert.equal(received.duplicate, false);
  assert.equal((await receiveMessage(bob, sent.wrappers.recipient, { storage, locks })).duplicate, true);
  assert.equal(readMessages(bob, storage)[0].id, sent.id);
  assert.equal([...storage.data.values()][0].includes('"name":"Alice"'), false);

  const ownStorage = memoryStorage();
  const own = await queueMessage(alice, getPublicKey(bob), "friend-request", { name: "Alice" }, { storage: ownStorage, locks });
  await receiveMessage(alice, own.wrappers.sender, { storage: ownStorage, locks });
  assert.equal(readMessages(alice, ownStorage).length, 1);
});

test("ignores unrelated messages but surfaces damaged or unavailable storage", async () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const other = generateSecretKey();
  const event = createMessage(alice, getPublicKey(other), "friend-request", {}).wrappers.recipient;
  const storage = memoryStorage();
  assert.deepEqual(await receiveMessage(bob, event, { storage, locks }), { accepted: false });
  assert.equal(storage.data.size, 0);
  storage.data.set(`roof-tiles-inbox-v1:${getPublicKey(bob)}`, "{bad");
  assert.throws(() => readMessages(bob, storage), /damaged/);
  const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
  const valid = createMessage(alice, getPublicKey(bob), "friend-request", {}).wrappers.recipient;
  await assert.rejects(receiveMessage(bob, valid, { storage: full, locks }), /Couldn’t save/);
});
