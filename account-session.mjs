import { recoverInterruptedRestore, restoreAccountSnapshot, RESTORE_JOURNAL } from "./backup.mjs";

const ACCOUNT_LOCK = "roof-tiles-account-use-v1";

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
