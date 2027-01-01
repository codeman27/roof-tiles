import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { PROFILE_RELAYS } from "./identity.mjs";
import { messageFullyPublished, messageSent, pruneDeliveredOutbox, queueMessage, readOutbox, retryMessage, writeOutbox } from "./outbox.mjs";
import { readMessages } from "./inbox.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), data };
}
const locks = { request: async (name, action) => action() };

test("saves encrypted copies before sending and retries the same wrappers", async () => {
  const alice = generateSecretKey();
  const bob = getPublicKey(generateSecretKey());
  const storage = memoryStorage();
  const item = await queueMessage(alice, bob, "friend-request", { name: "Alice" }, { storage, locks });
  const sent = [];
  const first = await retryMessage(alice, item.id, { storage, locks, publish: async (url, event) => {
    assert.equal(readOutbox(alice, storage).length, 1);
    sent.push(event.id);
    if (url === PROFILE_RELAYS[1]) throw new Error("offline");
    return true;
  } });
  assert.equal(first.errors.length, 2);
  assert.equal(messageSent(first.item), true);
  assert.deepEqual(first.item.accepted, { recipient: [PROFILE_RELAYS[0]], sender: [PROFILE_RELAYS[0]] });
  const second = await retryMessage(alice, item.id, { storage, locks, publish: async (url, event) => {
    assert.equal(url, PROFILE_RELAYS[1]);
    assert.ok(sent.includes(event.id));
    return true;
  } });
  assert.deepEqual(second.errors, []);
  assert.deepEqual(second.item.accepted, { recipient: PROFILE_RELAYS, sender: PROFILE_RELAYS });
});

test("does not claim sent until each recipient has a relay acceptance", async () => {
  const alice = generateSecretKey();
  const storage = memoryStorage();
  const item = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", {}, { storage, locks });
  const result = await retryMessage(alice, item.id, { storage, locks, publish: async (url, event) => {
    if (event.id === item.wrappers.sender.id) throw new Error("offline");
    return true;
  } });
  assert.equal(messageSent(result.item), false);
  assert.equal(result.errors.length, 2);
});

test("group delivery tracks every invitee and retries only missing recipient copies", async () => {
  const alice = generateSecretKey();
  const recipients = Array.from({ length: 3 }, () => getPublicKey(generateSecretKey()));
  const storage = memoryStorage();
  const item = await queueMessage(alice, recipients, "game-request", { gameId: "group" }, { storage, locks });
  const first = await retryMessage(alice, item.id, {
    storage, locks,
    publish: async (url, event) => event.id !== item.wrappers.recipientEvents[2].id
  });
  assert.equal(messageSent(first.item), false);
  assert.equal(first.item.accepted.group[recipients[0]].length, PROFILE_RELAYS.length);
  assert.equal(first.item.accepted.group[recipients[2]].length, 0);
  const second = await retryMessage(alice, item.id, { storage, locks, publish: async () => true });
  assert.equal(messageSent(second.item), true);
  assert.equal(messageFullyPublished(second.item), true);
});

test("does not overwrite damaged storage or publish when saving fails", async () => {
  const alice = generateSecretKey();
  const storage = memoryStorage();
  storage.data.set(`roof-tiles-outbox-v1:${getPublicKey(alice)}`, "{bad");
  await assert.rejects(queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", {}, { storage, locks }), /damaged/);
  const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
  await assert.rejects(queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", {}, { storage: full, locks }), /Couldn’t save/);
});

test("strips delivered outbox wrappers only once the sender wrapper is saved in the inbox", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  const storage = memoryStorage();
  const item = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks });
  await retryMessage(alice, item.id, { storage, locks, publish: async () => true });
  assert.equal(readOutbox(alice, storage).length, 1);
  // Sent but not yet echoed back: the delivery record must keep its wrappers so history survives.
  assert.equal(await pruneDeliveredOutbox(alice, { storage, locks }), false);
  assert.equal(readOutbox(alice, storage)[0].wrappers.sender.id, item.wrappers.sender.id);
  storage.data.set(`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [item.wrappers.sender] }));
  assert.equal(await pruneDeliveredOutbox(alice, { storage, locks }), true);
  // The lightweight delivery record stays so sent status is still derivable.
  const kept = readOutbox(alice, storage);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, item.id);
  assert.equal(kept[0].wrappers, null);
  assert.equal(messageSent(kept[0]), true);
  assert.equal(readMessages(alice, storage)[0].id, item.id);
});

test("retries a full outbox write by stripping delivered wrappers", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  const storage = memoryStorage();
  const delivered = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks });
  const pending = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Bob" }, { storage, locks });
  await retryMessage(alice, delivered.id, { storage, locks, publish: async () => true });
  storage.data.set(`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [delivered.wrappers.sender] }));
  const quota = () => { const error = new Error("full"); error.name = "QuotaExceededError"; return error; };
  const items = readOutbox(alice, storage);
  const fullLength = JSON.stringify({ version: 1, owner, items }).length;
  const strippedLength = JSON.stringify({ version: 1, owner, items: items.map(item => item.id === delivered.id ? { ...item, wrappers: null } : item) }).length;
  // The retry payload must fit under the threshold even with the extra
  // "wrappers": null key, so leave a margin below the stripped length.
  const threshold = strippedLength + 64;
  const failing = {
    getItem: key => storage.getItem(key),
    setItem: (key, value) => {
      if (value.length > threshold) throw quota();
      storage.setItem(key, value);
    }
  };
  writeOutbox(failing, owner, { version: 1, owner, items: readOutbox(alice, storage) });
  const kept = readOutbox(alice, storage);
  assert.equal(kept.length, 2);
  assert.equal(kept.find(item => item.id === delivered.id).wrappers, null);
  assert.ok(kept.find(item => item.id === pending.id).wrappers);
});

test("distinguishes blocked storage and logs the underlying cause", async () => {
  const alice = generateSecretKey();
  const blocked = new Error("denied");
  blocked.name = "SecurityError";
  const storage = { getItem: () => null, setItem: () => { throw blocked; } };
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await assert.rejects(queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", {}, { storage, locks }), /blocks local storage/);
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1], blocked);
});

test("preserves wrappers during normal pruning when only a subset of relays accepted, but strips under quota pressure", async () => {
  const alice = generateSecretKey();
  const owner = getPublicKey(alice);
  const storage = memoryStorage();
  const item = await queueMessage(alice, getPublicKey(generateSecretKey()), "friend-request", { name: "Alice" }, { storage, locks });
  // Only the first relay accepts; second relay fails.
  await retryMessage(alice, item.id, {
    storage, locks,
    publish: async url => {
      if (url !== PROFILE_RELAYS[0]) throw new Error("offline");
      return true;
    }
  });
  storage.data.set(`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [item.wrappers.sender] }));
  assert.equal(await pruneDeliveredOutbox(alice, { storage, locks }), false);
  assert.ok(readOutbox(alice, storage)[0].wrappers);
  assert.equal(await pruneDeliveredOutbox(alice, { storage, locks, aggressive: true }), true);
  assert.equal(readOutbox(alice, storage)[0].wrappers, null);
});
