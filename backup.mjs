import { getPublicKey } from "nostr-tools/pure";
import { PROFILE_KEY, PROFILE_RELAYS, readProfile } from "./identity.mjs";
import { readFriendEvents, readInboxEvents } from "./inbox.mjs";
import { openMessage, privateKeyBytes } from "./messaging.mjs";
import { readOutbox } from "./outbox.mjs";
import { mergeSummaries } from "./stats.mjs";
import { readSummaries } from "./stats-store.mjs";

const FORMAT = "roof-tiles-encrypted-backup";
const ITERATIONS = 600000;
const MAX_FILE = 12 * 1024 * 1024;
const FRIEND_TYPES = new Set(["friend-request", "friend-response"]);
export const RESTORE_JOURNAL = "roof-tiles-restore-journal-v1";

function encoded(bytes) {
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(text);
}

function decoded(value, length) {
  if (typeof value !== "string" || value.length > MAX_FILE) throw new Error("Invalid encrypted backup.");
  let binary;
  try {
    binary = atob(value);
  } catch {
    throw new Error("Invalid encrypted backup.");
  }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (length !== undefined && bytes.length !== length) throw new Error("Invalid encrypted backup.");
  return bytes;
}

function passwordBytes(password) {
  if (typeof password !== "string" || !password || password.length > 1024) throw new Error("Enter a backup password.");
  return new TextEncoder().encode(password);
}

async function passwordKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey("raw", passwordBytes(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

function validateSnapshot(snapshot) {
  if (!snapshot || snapshot.version !== 1 || typeof snapshot.exportedAt !== "string"
    || !Number.isFinite(Date.parse(snapshot.exportedAt)) || !Array.isArray(snapshot.friendEvents)
    || snapshot.friendEvents.length > 10000 || !Array.isArray(snapshot.outbox) || snapshot.outbox.length > 10000) {
    throw new Error("Invalid backup contents.");
  }
  const profile = readProfile({ getItem: key => key === PROFILE_KEY ? JSON.stringify(snapshot.profile) : null });
  if (!profile) throw new Error("Backup has no account.");
  const secret = privateKeyBytes(profile.secret);
  const owner = getPublicKey(secret);
  for (const event of snapshot.friendEvents) {
    if (!FRIEND_TYPES.has(openMessage(event, secret).type)) throw new Error("Invalid friend history in backup.");
  }
  const outboxKey = `roof-tiles-outbox-v1:${owner}`;
  const outbox = readOutbox(secret, { getItem: key => key === outboxKey
    ? JSON.stringify({ version: 1, owner, items: snapshot.outbox }) : null });
  if (outbox.some(item => !item.wrappers || !FRIEND_TYPES.has(openMessage(item.wrappers.sender, secret).type))) {
    throw new Error("Invalid pending friends in backup.");
  }
  const summaries = mergeSummaries(snapshot.summaries);
  if (summaries.some(summary => summary.peer === owner)) throw new Error("Invalid statistics in backup.");
  return { version: 1, exportedAt: snapshot.exportedAt, profile, friendEvents: snapshot.friendEvents, outbox, summaries };
}

function snapshotForProfile(profile, storage) {
  const secret = privateKeyBytes(profile.secret);
  return validateSnapshot({
    version: 1, exportedAt: new Date().toISOString(), profile,
    friendEvents: readFriendEvents(secret, storage),
    outbox: readOutbox(secret, storage).filter(item => item.wrappers && FRIEND_TYPES.has(openMessage(item.wrappers.sender, secret).type)),
    summaries: readSummaries(secret, storage)
  });
}

export function snapshotAccount(storage = globalThis.localStorage) {
  const profile = readProfile(storage);
  if (!profile) throw new Error("Create an account before backing it up.");
  return snapshotForProfile(profile, storage);
}

export async function snapshotAccountSafely({
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely back up an account.");
  return locks.request(RESTORE_JOURNAL, async () => {
    if (storage.getItem(RESTORE_JOURNAL)) throw new Error("Finish the interrupted restore before backing up.");
    const profile = readProfile(storage);
    if (!profile) throw new Error("Create an account before backing it up.");
    const owner = profile.event.pubkey;
    return withLocks(locks, accountLockNames([owner]), () => {
      const current = readProfile(storage);
      if (!current || current.event.pubkey !== owner) throw new Error("The account changed in another tab. Please retry.");
      return snapshotForProfile(current, storage);
    });
  });
}

export async function encryptBackup(snapshot, password) {
  const checked = validateSnapshot(snapshot);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const header = { format: FORMAT, version: 1, kdf: "PBKDF2-SHA-256", iterations: ITERATIONS, salt: encoded(salt), iv: encoded(iv) };
  const plaintext = new TextEncoder().encode(JSON.stringify(checked));
  if (plaintext.length > MAX_FILE / 2) throw new Error("The account backup is too large.");
  const key = await passwordKey(password, salt, ITERATIONS);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify(header))
  }, key, plaintext));
  return JSON.stringify({ ...header, ciphertext: encoded(ciphertext) });
}

export async function decryptBackup(file, password) {
  if (typeof file !== "string" || file.length > MAX_FILE) throw new Error("Invalid encrypted backup.");
  let parsed;
  try {
    parsed = JSON.parse(file);
  } catch {
    throw new Error("Invalid encrypted backup.");
  }
  if (!parsed || parsed.format !== FORMAT || parsed.version !== 1 || parsed.kdf !== "PBKDF2-SHA-256"
    || parsed.iterations !== ITERATIONS) throw new Error("Unsupported or damaged backup.");
  const salt = decoded(parsed.salt, 16);
  const iv = decoded(parsed.iv, 12);
  const ciphertext = decoded(parsed.ciphertext);
  const header = { format: FORMAT, version: 1, kdf: "PBKDF2-SHA-256", iterations: ITERATIONS, salt: parsed.salt, iv: parsed.iv };
  const key = await passwordKey(password, salt, ITERATIONS);
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt({
      name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify(header))
    }, key, ciphertext);
  } catch (error) {
    throw new Error("The password is incorrect or the backup is damaged.", { cause: error });
  }
  try {
    return validateSnapshot(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext)));
  } catch (error) {
    throw new Error("The backup contents are invalid. No account was changed.", { cause: error });
  }
}

export function mergeAccountSnapshots(current, incoming) {
  const restored = validateSnapshot(incoming);
  if (!current) return restored;
  const existing = validateSnapshot(current);
  if (existing.profile.event.pubkey !== restored.profile.event.pubkey) {
    throw new Error("A different account is already on this device.");
  }
  const secret = privateKeyBytes(existing.profile.secret);
  const events = new Map();
  for (const event of [...existing.friendEvents, ...restored.friendEvents]) {
    events.set(openMessage(event, secret).id, event);
  }
  const outbox = new Map();
  for (const item of [...existing.outbox, ...restored.outbox]) {
    const previous = outbox.get(item.id);
    if (!previous) {
      outbox.set(item.id, item);
      continue;
    }
    if (previous.wrappers.sender.id !== item.wrappers.sender.id
      || previous.wrappers.recipient.id !== item.wrappers.recipient.id) {
      throw new Error("Conflicting pending friend messages need attention.");
    }
    outbox.set(item.id, {
      ...previous,
      accepted: Object.fromEntries(["sender", "recipient"].map(role => [role,
        PROFILE_RELAYS.filter(url => previous.accepted[role].includes(url) || item.accepted[role].includes(url))]))
    });
  }
  const publishedTo = PROFILE_RELAYS.filter(url => existing.profile.publishedTo.includes(url) || restored.profile.publishedTo.includes(url));
  return validateSnapshot({
    version: 1, exportedAt: restored.exportedAt,
    profile: { ...existing.profile, status: publishedTo.length ? "ready" : "pending", publishedTo },
    friendEvents: [...events.values()], outbox: [...outbox.values()],
    summaries: mergeSummaries(existing.summaries, restored.summaries)
  });
}

function accountLockNames(owners) {
  return [...new Set(owners)].sort().flatMap(owner => [
    `roof-tiles-game-action:${owner}`, `roof-tiles-friend-action:${owner}`,
    `roof-tiles-outbox-v1:${owner}`, `roof-tiles-inbox-v1:${owner}`, `roof-tiles-stats-v1:${owner}`
  ]).concat(PROFILE_KEY);
}

async function withLocks(locks, names, action) {
  if (!names.length) return action();
  return locks.request(names[0], async () => withLocks(locks, names.slice(1), action));
}

function validateJournal(value) {
  if (!value || value.version !== 1 || !/^[0-9a-f]{64}$/.test(value.owner) || !Array.isArray(value.entries)) {
    throw new Error("The interrupted restore record is damaged.");
  }
  const expected = [
    `roof-tiles-outbox-v1:${value.owner}`, `roof-tiles-inbox-v1:${value.owner}`,
    `roof-tiles-stats-v1:${value.owner}`, PROFILE_KEY
  ];
  if (value.entries.length !== expected.length || value.entries.some((entry, index) =>
    !entry || entry.key !== expected[index] || !(entry.before === null || typeof entry.before === "string")
    || typeof entry.after !== "string")) throw new Error("The interrupted restore record is damaged.");
  const previous = value.entries.at(-1).before;
  const old = previous === null ? null : readProfile({ getItem: () => previous });
  const staged = new Map(value.entries.map(entry => [entry.key, entry.after]));
  const storage = { getItem: key => staged.get(key) ?? null };
  const profile = readProfile(storage);
  if (!profile || profile.event.pubkey !== value.owner) throw new Error("The interrupted restore record is damaged.");
  const secret = privateKeyBytes(profile.secret);
  readInboxEvents(secret, storage);
  readOutbox(secret, storage);
  readSummaries(secret, storage);
  return { ...value, previousOwner: old?.event.pubkey };
}

export async function recoverInterruptedRestore({
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely recover an interrupted restore.");
  return locks.request(RESTORE_JOURNAL, async () => {
    const raw = storage.getItem(RESTORE_JOURNAL);
    if (!raw) return false;
    let journal;
    try {
      journal = validateJournal(JSON.parse(raw));
    } catch (error) {
      throw new Error("The interrupted restore could not be opened. Existing data was preserved.", { cause: error });
    }
    return withLocks(locks, accountLockNames([journal.owner, journal.previousOwner].filter(Boolean)), () => {
      try {
        for (const entry of journal.entries) storage.setItem(entry.key, entry.after);
        storage.removeItem(RESTORE_JOURNAL);
      } catch (error) {
        throw new Error("The interrupted restore still needs attention. Check browser storage and retry.", { cause: error });
      }
      return true;
    });
  });
}

export async function restoreAccountSnapshot(snapshot, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks, confirmReplacement = false, expectedOwner
} = {}) {
  if (!locks) throw new Error("This browser cannot safely restore an account.");
  const incoming = validateSnapshot(snapshot);
  return locks.request(RESTORE_JOURNAL, async () => {
    if (storage.getItem(RESTORE_JOURNAL)) throw new Error("Finish the interrupted restore before starting another.");
    const existing = readProfile(storage);
    const previousOwner = existing?.event.pubkey;
    const owner = incoming.profile.event.pubkey;
    if (expectedOwner !== undefined && (previousOwner ?? null) !== expectedOwner) {
      throw new Error("The account changed in another tab. Please review the restore again.");
    }
    if (previousOwner && previousOwner !== owner && !confirmReplacement) {
      throw new Error("A different account is already on this device. Confirm replacement before restoring.");
    }
    return withLocks(locks, accountLockNames([owner, previousOwner].filter(Boolean)), () => {
      const current = readProfile(storage);
      if (current?.event.pubkey !== previousOwner) throw new Error("The account changed in another tab. Please retry.");
      const secret = privateKeyBytes(incoming.profile.secret);
      const targetProfile = previousOwner === owner ? current : incoming.profile;
      const merged = mergeAccountSnapshots(snapshotForProfile(targetProfile, storage), incoming);
      const otherEvents = readInboxEvents(secret, storage).filter(event => !FRIEND_TYPES.has(openMessage(event, secret).type));
      const mergedOutboxIds = new Set(merged.outbox.map(item => item.id));
      const otherOutbox = readOutbox(secret, storage).filter(item =>
        (!item.wrappers && !mergedOutboxIds.has(item.id))
        || (item.wrappers && !FRIEND_TYPES.has(openMessage(item.wrappers.sender, secret).type))
      );
      const values = [
        [`roof-tiles-outbox-v1:${owner}`, JSON.stringify({ version: 1, owner, items: [...otherOutbox, ...merged.outbox] })],
        [`roof-tiles-inbox-v1:${owner}`, JSON.stringify({ version: 1, owner, events: [...otherEvents, ...merged.friendEvents] })],
        [`roof-tiles-stats-v1:${owner}`, JSON.stringify({ version: 1, owner, summaries: merged.summaries })],
        [PROFILE_KEY, JSON.stringify(merged.profile)]
      ];
      const entries = values.map(([key, after]) => ({ key, before: storage.getItem(key), after }));
      try {
        storage.setItem(RESTORE_JOURNAL, JSON.stringify({ version: 1, owner, entries }));
      } catch (error) {
        throw new Error("Couldn’t prepare the restore. No account data was changed.", { cause: error });
      }
      try {
        for (const entry of entries) storage.setItem(entry.key, entry.after);
      } catch (error) {
        try {
          for (const entry of [...entries].reverse()) {
            if (entry.before === null) storage.removeItem(entry.key);
            else storage.setItem(entry.key, entry.before);
          }
          storage.removeItem(RESTORE_JOURNAL);
        } catch (rollbackError) {
          throw new Error("Restore was interrupted. Reopen the app to finish recovery before using the account.", { cause: rollbackError });
        }
        throw new Error("Couldn’t restore the account. Existing data was preserved.", { cause: error });
      }
      try {
        storage.removeItem(RESTORE_JOURNAL);
      } catch (error) {
        throw new Error("The account was restored, but cleanup needs attention. Reopen the app to finish recovery.", { cause: error });
      }
      return merged.profile;
    });
  });
}
