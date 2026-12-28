import assert from "node:assert/strict";
import test from "node:test";
import { registerProfile, readProfile, PROFILE_KEY } from "./identity.mjs";
import { snapshotAccount, restoreAccountSnapshot, RESTORE_JOURNAL } from "./backup.mjs";
import { deleteAccountWithSession, openAccountSession, restoreWithSession } from "./account-session.mjs";

function memoryStorage() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
}
const locks = navigator.locks;
async function fixture(name) {
  const storage = memoryStorage();
  const profile = await registerProfile(name, {
    storage, locks, suffix: () => "1234", query: async () => false, publish: async () => true
  });
  return { storage, profile, snapshot: snapshotAccount(storage) };
}

test("restore requires other active tabs to close and leaves data unchanged when blocked", async () => {
  const original = await fixture("Alice");
  const replacement = await fixture("Bob");
  const first = await openAccountSession({ storage: original.storage, locks });
  const second = await openAccountSession({ storage: original.storage, locks });
  try {
    await assert.rejects(restoreWithSession(first, replacement.snapshot, {
      storage: original.storage, locks, confirmReplacement: true
    }), /Close other Roof Tiles tabs/);
    assert.equal(readProfile(original.storage).code, original.profile.code);
  } finally {
    await first.release();
    await second.release();
  }
  const retry = await openAccountSession({ storage: original.storage, locks });
  await restoreWithSession(retry, replacement.snapshot, {
    storage: original.storage, locks, confirmReplacement: true
  });
  assert.equal(readProfile(original.storage).code, replacement.profile.code);
});

test("a new tab waits until an exclusive restore has finished", async () => {
  const original = await fixture("Alice");
  const replacement = await fixture("Bob");
  let releaseProfile;
  let profileHeld;
  const held = new Promise(resolve => { profileHeld = resolve; });
  const blocked = locks.request(PROFILE_KEY, async () => {
    profileHeld();
    await new Promise(resolve => { releaseProfile = resolve; });
  });
  await held;
  let restoreReachedProfile;
  const reached = new Promise(resolve => { restoreReachedProfile = resolve; });
  const tracedLocks = {
    request(name, ...args) {
      if (name === PROFILE_KEY) restoreReachedProfile();
      return locks.request(name, ...args);
    }
  };
  const lease = await openAccountSession({ storage: original.storage, locks: tracedLocks });
  const restoring = restoreWithSession(lease, replacement.snapshot, {
    storage: original.storage, locks: tracedLocks, confirmReplacement: true
  });
  await reached;
  const newTab = openAccountSession({ storage: original.storage, locks: tracedLocks });
  const state = await locks.query();
  assert.ok(state.held.some(lock => lock.name === "roof-tiles-account-use-v1" && lock.mode === "exclusive"));
  assert.ok(state.pending.some(lock => lock.name === "roof-tiles-account-use-v1" && lock.mode === "shared"));
  releaseProfile();
  await blocked;
  await restoring;
  const newLease = await newTab;
  try {
    assert.equal(readProfile(original.storage).code, replacement.profile.code);
  } finally {
    await newLease.release();
  }
});

test("a new session completes an interrupted restore before granting account access", async () => {
  const replacement = await fixture("Bob");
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
  await assert.rejects(restoreAccountSnapshot(replacement.snapshot, { storage, locks }), /interrupted/);
  assert.ok(storage.getItem(RESTORE_JOURNAL));
  failing = false;
  const lease = await openAccountSession({ storage, locks });
  try {
    assert.equal(readProfile(storage).code, replacement.profile.code);
    assert.equal(storage.getItem(RESTORE_JOURNAL), null);
  } finally {
    await lease.release();
  }
});

test("a damaged recovery record blocks account access without changing saved data", async () => {
  const original = await fixture("Alice");
  original.storage.setItem(RESTORE_JOURNAL, "{\"version\":1}");
  await assert.rejects(openAccountSession({ storage: original.storage, locks }), /interrupted restore could not be opened/);
  assert.equal(readProfile(original.storage).code, original.profile.code);
  assert.equal(original.storage.getItem(RESTORE_JOURNAL), "{\"version\":1}");
  const state = await locks.query();
  assert.equal(state.held.some(lock => lock.name === "roof-tiles-account-use-v1"), false);
});

test("deleting an account removes its device data and allows a new account", async () => {
  const account = await fixture("Alice");
  const owner = account.profile.event.pubkey;
  const otherOwner = "a".repeat(64);
  account.storage.setItem(`roof-tiles-draft-v1:${owner}:${"b".repeat(32)}`, "draft");
  account.storage.setItem(`roof-tiles-hints-v1:${owner}:${"b".repeat(32)}`, "hints");
  account.storage.setItem(`roof-tiles-tries-v1:${owner}:${"b".repeat(32)}`, "tries");
  account.storage.setItem(`roof-tiles-inbox-v1:${owner}`, "inbox");
  account.storage.setItem(`roof-tiles-outbox-v1:${owner}`, "outbox");
  account.storage.setItem(`roof-tiles-stats-v1:${owner}`, "stats");
  account.storage.setItem(`roof-tiles-draft-v1:${otherOwner}:${"c".repeat(32)}`, "other draft");
  account.storage.setItem("roof-tiles-startup-v1", JSON.stringify({ owner }));

  const lease = await openAccountSession({ storage: account.storage, locks });
  await deleteAccountWithSession(lease, { storage: account.storage, locks });

  assert.equal(readProfile(account.storage), null);
  assert.equal(account.storage.getItem(`roof-tiles-draft-v1:${owner}:${"b".repeat(32)}`), null);
  assert.equal(account.storage.getItem(`roof-tiles-hints-v1:${owner}:${"b".repeat(32)}`), null);
  assert.equal(account.storage.getItem(`roof-tiles-tries-v1:${owner}:${"b".repeat(32)}`), null);
  assert.equal(account.storage.getItem(`roof-tiles-inbox-v1:${owner}`), null);
  assert.equal(account.storage.getItem(`roof-tiles-outbox-v1:${owner}`), null);
  assert.equal(account.storage.getItem(`roof-tiles-stats-v1:${owner}`), null);
  assert.equal(account.storage.getItem("roof-tiles-startup-v1"), null);
  assert.equal(account.storage.getItem(`roof-tiles-draft-v1:${otherOwner}:${"c".repeat(32)}`), "other draft");

  const nextLease = await openAccountSession({ storage: account.storage, locks });
  try {
    const next = await registerProfile("Charlie", {
      storage: account.storage, locks, suffix: () => "5678", query: async () => false, publish: async () => true
    });
    assert.equal(next.code, "Charlie-5678");
  } finally {
    await nextLease.release();
  }
});
