import { recoverInterruptedRestore, restoreAccountSnapshot, RESTORE_JOURNAL } from "./backup.mjs";
import { PROFILE_KEY, readProfile } from "./identity.mjs";

const ACCOUNT_LOCK = "roof-tiles-account-use-v1";
const STARTUP_KEY = "roof-tiles-startup-v1";

async function sharedLease(locks, storage) {
  let entered;
  let failed;
  const ready = new Promise((resolve, reject) => { entered = resolve; failed = reject; });
  let release;
  const completed = locks.request(ACCOUNT_LOCK, { mode: "shared" }, async () => {
    if (storage.getItem(RESTORE_JOURNAL)) {
      entered(false);
      return;
    }
    await new Promise(resolve => {
      release = resolve;
      entered(true);
    });
  });
  completed.catch(failed);
  if (!await ready) {
    await completed;
    return null;
  }
  return {
    async release() {
      if (release) {
        release();
        release = null;
      }
      await completed;
    }
  };
}

async function exclusive(locks, action) {
  return locks.request(ACCOUNT_LOCK, { ifAvailable: true }, lock => {
    if (!lock) throw new Error("Close other Roof Tiles tabs on this browser, then try again.");
    return action();
  });
}

async function withLocks(locks, names, action) {
  if (!names.length) return action();
  return locks.request(names[0], async () => withLocks(locks, names.slice(1), action));
}

export async function openAccountSession({
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely open an online account.");
  while (true) {
    const lease = await sharedLease(locks, storage);
    if (lease) return lease;
    await exclusive(locks, () => recoverInterruptedRestore({ storage, locks }));
  }
}

export async function deleteAccountWithSession(lease, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!lease || typeof lease.release !== "function" || !locks) {
    throw new Error("The account session is not ready.");
  }
  await lease.release();
  await recoverInterruptedRestore({ storage, locks });
  return locks.request(RESTORE_JOURNAL, { ifAvailable: true }, restoreLock => {
    if (!restoreLock) throw new Error("An account operation is in progress. Please try again.");
    if (storage.getItem(RESTORE_JOURNAL)) {
      throw new Error("Reopen the app to finish account recovery before deleting this account.");
    }
    return exclusive(locks, async () => {
      const profile = readProfile(storage);
      if (!profile) throw new Error("There is no saved account to delete.");
      const owner = profile.event.pubkey;
      const lockNames = [
        `roof-tiles-game-action:${owner}`,
        `roof-tiles-friend-action:${owner}`,
        `roof-tiles-chat-action:${owner}`,
        `roof-tiles-inbox-v1:${owner}`,
        `roof-tiles-outbox-v1:${owner}`,
        `roof-tiles-stats-v1:${owner}`,
        PROFILE_KEY
      ];
      return withLocks(locks, lockNames, () => {
        const current = readProfile(storage);
        if (!current || current.event.pubkey !== owner) {
          throw new Error("The account changed in another tab. Please retry.");
        }
        const keys = [];
        for (let index = 0; index < storage.length; index++) {
          const key = storage.key(index);
          if (key?.startsWith(`roof-tiles-draft-v1:${owner}:`)
            || key?.startsWith(`roof-tiles-hints-v1:${owner}:`)
            || key?.startsWith(`roof-tiles-tries-v1:${owner}:`)) keys.push(key);
        }
        keys.push(
          `roof-tiles-inbox-v1:${owner}`,
          `roof-tiles-outbox-v1:${owner}`,
          `roof-tiles-stats-v1:${owner}`,
          `roof-tiles-seen-results-v1:${owner}`,
          `roof-tiles-chat-seen-v1:${owner}`,
          STARTUP_KEY,
          PROFILE_KEY
        );
        try {
          for (const key of keys) storage.removeItem(key);
        } catch (error) {
          throw new Error("Couldn’t finish deleting the account from this device. Reopen Profile and retry.", {
            cause: error
          });
        }
      });
    });
  });
}

export async function restoreWithSession(lease, snapshot, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks, confirmReplacement = false, expectedOwner
} = {}) {
  if (!lease || typeof lease.release !== "function" || !locks) throw new Error("The account session is not ready.");
  await lease.release();
  return exclusive(locks, async () => {
    await recoverInterruptedRestore({ storage, locks });
    return restoreAccountSnapshot(snapshot, { storage, locks, confirmReplacement, expectedOwner });
  });
}
