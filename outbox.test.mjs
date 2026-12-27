import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { PROFILE_RELAYS } from "./identity.mjs";
import { messageFullyPublished, messageSent, queueMessage, readOutbox, retryMessage } from "./outbox.mjs";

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
