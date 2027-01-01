import assert from "node:assert/strict";
import test from "node:test";
import { getPublicKey, generateSecretKey } from "nostr-tools/pure";
import { registerProfile } from "./identity.mjs";
import { createMessage, privateKeyBytes } from "./messaging.mjs";
import { readMessages, receiveMessage } from "./inbox.mjs";
import { queueMessage, readOutbox, retryMessage } from "./outbox.mjs";
import { readSummaries, saveSummaries } from "./stats-store.mjs";
import { decryptBackup, encryptBackup, mergeAccountSnapshots, recoverInterruptedRestore,
  restoreAccountSnapshot, snapshotAccount, snapshotAccountSafely } from "./backup.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key), data };
}
const locks = { request: async (name, options, action) => (action ?? options)({ name }) };

async function fixture(name = "Alice") {
  const storage = memoryStorage();
  const profile = await registerProfile(name, {
    storage, locks, suffix: () => "1234", query: async () => false, publish: async () => true
  });
  const secret = privateKeyBytes(profile.secret);
  const friend = generateSecretKey();
  const event = createMessage(friend, getPublicKey(secret), "friend-request", { name: "Bob", code: "Bob-1234" });
  await receiveMessage(secret, event.wrappers.recipient, { storage, locks });
  await queueMessage(secret, getPublicKey(friend), "friend-request", { name, code: `${name}-1234` }, { storage, locks });
  await saveSummaries(secret, [{
    gameId: "a".repeat(32), peer: getPublicKey(friend), score: 100, opponentScore: 90,
    words: ["CAT"], bestPlay: { score: 10, words: ["CAT"] }, sevenLetterPlays: 0
  }], { storage, locks });
  return { storage, profile, snapshot: snapshotAccount(storage) };
}

test("backup encrypts the account, friend records and stats with a fresh salt and nonce", async () => {
  const { profile, snapshot } = await fixture();
  const first = await encryptBackup(snapshot, "a password");
  const second = await encryptBackup(snapshot, "a password");
  assert.notEqual(first, second);
  assert.equal(first.includes(profile.secret), false);
  assert.equal(first.includes(profile.name), false);
  const restored = await decryptBackup(first, "a password");
  assert.equal(restored.profile.code, profile.code);
  assert.equal(restored.friendEvents.length, 1);
  assert.equal(restored.outbox.length, 1);
  assert.equal(restored.summaries[0].score, 100);
});

test("wrong passwords and damaged files fail without changing existing data", async () => {
  const { storage, snapshot } = await fixture();
  const original = [...storage.data.entries()];
  const encrypted = await encryptBackup(snapshot, "a password");
  await assert.rejects(decryptBackup(encrypted, "wrong"), /password is incorrect or the backup is damaged/);
  const damaged = JSON.parse(encrypted);
  damaged.ciphertext = `${damaged.ciphertext.slice(0, -4)}AAAA`;
  await assert.rejects(decryptBackup(JSON.stringify(damaged), "a password"), /incorrect|damaged/);
  assert.deepEqual([...storage.data.entries()], original);
});

test("safe snapshots reject interrupted restores and account changes", async () => {
  const { storage, snapshot } = await fixture();
  assert.equal((await snapshotAccountSafely({ storage, locks })).profile.code, snapshot.profile.code);
  storage.setItem("roof-tiles-restore-journal-v1", "{}");
  await assert.rejects(snapshotAccountSafely({ storage, locks }), /interrupted restore/);
  storage.removeItem("roof-tiles-restore-journal-v1");
  const other = await fixture("Other");
  const changingLocks = {
    async request(name, options, action) {
      if (name === "roof-tiles-profile-v1") storage.setItem(name, JSON.stringify(other.profile));
      return (action ?? options)({ name });
    }
  };
  await assert.rejects(snapshotAccountSafely({ storage, locks: changingLocks }), /account changed/);
});

test("repeated same-account imports deduplicate and conflicting statistics are rejected", async () => {
  const { snapshot } = await fixture();
  const once = mergeAccountSnapshots(snapshot, snapshot);
  const twice = mergeAccountSnapshots(once, snapshot);
  assert.equal(twice.friendEvents.length, 1);
  assert.equal(twice.outbox.length, 1);
  assert.equal(twice.summaries.length, 1);
  const conflicting = structuredClone(snapshot);
  conflicting.summaries[0].score++;
  assert.throws(() => mergeAccountSnapshots(snapshot, conflicting), /Conflicting/);
  const other = await fixture("Other");
  assert.throws(() => mergeAccountSnapshots(snapshot, other.snapshot), /different account/);
});

test("restore merges the same account idempotently and requires confirmation for a different account", async () => {
  const { snapshot } = await fixture();
  const target = memoryStorage();
  await restoreAccountSnapshot(snapshot, { storage: target, locks });
  await restoreAccountSnapshot(snapshot, { storage: target, locks });
  const secret = privateKeyBytes(snapshot.profile.secret);
  assert.equal(readMessages(secret, target).length, 2);
  assert.equal(readSummaries(secret, target).length, 1);
  const other = await fixture("Other");
  const before = [...target.data.entries()];
  await assert.rejects(restoreAccountSnapshot(other.snapshot, { storage: target, locks }), /Confirm replacement/);
  await assert.rejects(restoreAccountSnapshot(other.snapshot, {
    storage: target, locks, confirmReplacement: true, expectedOwner: "0".repeat(64)
  }), /account changed/);
  assert.deepEqual([...target.data.entries()], before);
  await restoreAccountSnapshot(other.snapshot, { storage: target, locks, confirmReplacement: true });
  assert.equal(snapshotAccount(target).profile.name, "Other");
});

test("restoring friends does not discard other encrypted inbox or outbox messages", async () => {
  const { storage, profile, snapshot } = await fixture();
  const secret = privateKeyBytes(profile.secret);
  const peer = generateSecretKey();
  const incoming = createMessage(peer, getPublicKey(secret), "turn", { gameId: "test" });
  await receiveMessage(secret, incoming.wrappers.recipient, { storage, locks });
  const outgoing = await queueMessage(secret, getPublicKey(peer), "turn", { gameId: "test" }, { storage, locks });
  await restoreAccountSnapshot(snapshot, { storage, locks });
  const messages = readMessages(secret, storage);
  assert.ok(messages.some(message => message.id === incoming.id));
  assert.ok(messages.some(message => message.id === outgoing.id));
});

test("a failed restore rolls back to the existing account if storage recovers", async () => {
  const original = await fixture();
  const replacement = await fixture("Other");
  const before = [...original.storage.data.entries()];
  let fail = true;
  const storage = {
    ...original.storage,
    setItem(key, value) {
      if (fail && key.startsWith("roof-tiles-inbox-v1:")) {
        fail = false;
        throw new Error("storage full");
      }
      original.storage.setItem(key, value);
    }
  };
  await assert.rejects(restoreAccountSnapshot(replacement.snapshot, { storage, locks, confirmReplacement: true }), /preserved/);
  assert.deepEqual([...storage.data.entries()], before);
});

test("failed restores roll back or leave a recoverable journal without losing the account", async () => {
  const { snapshot } = await fixture();
  const target = memoryStorage();
  let failing = true;
  const storage = {
    ...target,
    setItem(key, value) {
      if (failing && key.startsWith("roof-tiles-inbox-v1:")) throw new Error("storage full");
      target.setItem(key, value);
    },
    removeItem(key) {
      if (failing && key.startsWith("roof-tiles-inbox-v1:")) throw new Error("storage full");
      target.removeItem(key);
    }
  };
  await assert.rejects(restoreAccountSnapshot(snapshot, { storage, locks }), /interrupted/);
  assert.ok(storage.getItem("roof-tiles-restore-journal-v1"));
  failing = false;
  assert.equal(await recoverInterruptedRestore({ storage, locks }), true);
  assert.equal(snapshotAccount(storage).profile.code, snapshot.profile.code);
  assert.equal(storage.getItem("roof-tiles-restore-journal-v1"), null);
});

test("backup and restore handle stripped delivered outbox records without crashing or duplicating ids", async () => {
  const { storage, profile, snapshot: preStripSnapshot } = await fixture();
  const secret = privateKeyBytes(profile.secret);
  const friendItem = readOutbox(secret, storage)[0];
  await retryMessage(secret, friendItem.id, { storage, locks, publish: async () => true });
  await receiveMessage(secret, friendItem.wrappers.sender, { storage, locks });
  assert.equal(readOutbox(secret, storage)[0].wrappers, null);

  // Taking a new snapshot after stripping must succeed and exclude wrapper-less items.
  const postStripSnapshot = snapshotAccount(storage);
  assert.equal(postStripSnapshot.outbox.length, 0);

  // Restoring an older backup that still has the unstripped friend item must deduplicate by id.
  await restoreAccountSnapshot(preStripSnapshot, { storage, locks });
  const restoredOutbox = readOutbox(secret, storage);
  assert.equal(restoredOutbox.length, 1);
  assert.equal(restoredOutbox[0].id, friendItem.id);
});
