import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMessage } from "./messaging.mjs";
import { queueMessage, readOutbox, retryMessage } from "./outbox.mjs";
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

test("strips the sent outbox copy once the sender wrapper is echoed back", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  const storage = memoryStorage();
  const item = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks });
  await retryMessage(alice, item.id, { storage, locks, publish: async () => true });
  assert.equal(readOutbox(alice, storage).length, 1);
  const received = await receiveMessage(alice, item.wrappers.sender, { storage, locks });
  assert.equal(received.accepted, true);
  // The delivery record stays (without wrappers) so sent status survives.
  const kept = readOutbox(alice, storage);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, item.id);
  assert.equal(kept[0].wrappers, null);
  assert.equal(readMessages(alice, storage)[0].id, item.id);
});

test("frees space on a full inbox write by pruning delivered outbox items", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  let capacity = Infinity;
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      const next = new Map(data);
      next.set(key, value);
      let total = 0;
      for (const entry of next.values()) total += entry.length;
      if (total > capacity) {
        const error = new Error("full");
        error.name = "QuotaExceededError";
        throw error;
      }
      data.clear();
      for (const [entryKey, entryValue] of next) data.set(entryKey, entryValue);
    },
    data
  };
  const delivered = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks });
  const incoming = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Bob" }, { storage, locks });
  await retryMessage(alice, delivered.id, { storage, locks, publish: async () => true });
  // Seed the inbox with the delivered sender wrapper without going through receiveMessage,
  // so the outbox copy is still present when the quota error hits.
  data.set(`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [delivered.wrappers.sender] }));
  const inboxWithIncoming = JSON.stringify({ version: 1, owner, events: [delivered.wrappers.sender, incoming.wrappers.sender] });
  const outboxStripped = JSON.parse(data.get(`roof-tiles-outbox-v1:${owner}`));
  outboxStripped.items = outboxStripped.items.map(item => item.id === delivered.id ? { ...item, wrappers: null } : item);
  capacity = inboxWithIncoming.length + JSON.stringify(outboxStripped).length + 10;
  const received = await receiveMessage(alice, incoming.wrappers.sender, { storage, locks });
  assert.equal(received.accepted, true);
  const kept = readOutbox(alice, storage);
  assert.equal(kept.length, 2);
  assert.equal(kept.find(item => item.id === delivered.id).wrappers, null);
  assert.ok(kept.find(item => item.id === incoming.id).wrappers);
  assert.equal(readMessages(alice, storage).length, 2);
});

test("inbox quota recovery never nests outbox lock inside inbox lock", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  let capacity = Infinity;
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
      const next = new Map(data);
      next.set(key, value);
      let total = 0;
      for (const entry of next.values()) total += entry.length;
      if (total > capacity) {
        const error = new Error("full");
        error.name = "QuotaExceededError";
        throw error;
      }
      data.clear();
      for (const [entryKey, entryValue] of next) data.set(entryKey, entryValue);
    }
  };
  const held = new Set();
  const checkedLocks = {
    request: async (name, options, action) => {
      const fn = action ?? options;
      if (name.startsWith("roof-tiles-outbox-v1:") && [...held].some(k => k.startsWith("roof-tiles-inbox-v1:"))) {
        throw new Error("Lock-order inversion: acquired outbox while holding inbox");
      }
      held.add(name);
      try {
        return await fn({ name });
      } finally {
        held.delete(name);
      }
    }
  };
  const delivered = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks: checkedLocks });
  const incoming = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Bob" }, { storage, locks: checkedLocks });
  await retryMessage(alice, delivered.id, { storage, locks: checkedLocks, publish: async () => true });
  data.set(`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [delivered.wrappers.sender] }));
  const inboxWithIncoming = JSON.stringify({ version: 1, owner, events: [delivered.wrappers.sender, incoming.wrappers.sender] });
  const outboxStripped = JSON.parse(data.get(`roof-tiles-outbox-v1:${owner}`));
  outboxStripped.items = outboxStripped.items.map(item => item.id === delivered.id ? { ...item, wrappers: null } : item);
  capacity = inboxWithIncoming.length + JSON.stringify(outboxStripped).length + 10;
  const received = await receiveMessage(alice, incoming.wrappers.sender, { storage, locks: checkedLocks });
  assert.equal(received.accepted, true);
});
