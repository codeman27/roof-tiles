import { getPublicKey, verifyEvent } from "nostr-tools/pure";
import { PROFILE_RELAYS, publishProfileRelay } from "./identity.mjs";
import { createMessage, openMessage } from "./messaging.mjs";

const PREFIX = "roof-tiles-outbox-v1:";
const outboxCache = new WeakMap();

function assertStorage(storage, owner) {
  let raw;
  try {
    raw = storage.getItem(PREFIX + owner);
  } catch (error) {
    throw new Error("Couldn’t open pending messages on this device.", { cause: error });
  }
  if (!raw) return { version: 1, owner, items: [] };
  try {
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || saved.owner !== owner || !Array.isArray(saved.items)) throw new Error("Invalid outbox.");
    const ids = new Set();
    for (const item of saved.items) {
      if (!item || typeof item.id !== "string" || ids.has(item.id)
        || !/^[0-9a-f]{64}$/.test(item.recipient) || !item.wrappers || !item.accepted) throw new Error("Invalid pending message.");
      ids.add(item.id);
      for (const role of ["recipient", "sender"]) {
        const event = item.wrappers[role];
        const target = role === "sender" ? owner : item.recipient;
        if (!event || event.kind !== 1059 || !verifyEvent(event) || !Array.isArray(event.tags)
          || event.tags.filter(tag => Array.isArray(tag) && tag[0] === "p").length !== 1
          || !event.tags.some(tag => Array.isArray(tag) && tag[0] === "p" && tag[1] === target)
          || !Array.isArray(item.accepted[role]) || new Set(item.accepted[role]).size !== item.accepted[role].length
          || item.accepted[role].some(url => !PROFILE_RELAYS.includes(url))) throw new Error("Invalid pending message.");
      }
    }
    return saved;
  } catch (error) {
    throw new Error("Pending messages are damaged. They have not been replaced.", { cause: error });
  }
}

function writeOutbox(storage, owner, saved) {
  try {
    storage.setItem(PREFIX + owner, JSON.stringify(saved));
  } catch (error) {
    throw new Error("Couldn’t save pending-message status on this device. Check storage before retrying.", { cause: error });
  }
}

export function messageSent(item) {
  return item.accepted.recipient.length > 0 && item.accepted.sender.length > 0;
}

export function readOutbox(secret, storage = globalThis.localStorage) {
  const owner = getPublicKey(secret);
  let raw;
  try {
    raw = storage.getItem(PREFIX + owner);
  } catch (error) {
    throw new Error("Couldn’t open pending messages on this device.", { cause: error });
  }
  if (!raw) return [];
  const byOwner = outboxCache.get(storage);
  const cached = byOwner?.get(owner);
  if (cached && cached.raw === raw) return [...cached.items];
  const saved = assertStorage(storage, owner);
  for (const item of saved.items) {
    let message;
    try {
      message = openMessage(item.wrappers.sender, secret);
    } catch (error) {
      throw new Error("Pending messages are damaged. They have not been replaced.", { cause: error });
    }
    if (message.id !== item.id || message.author !== owner || message.recipient !== item.recipient) {
      throw new Error("Pending messages are damaged. They have not been replaced.");
    }
  }
  if (storage && typeof storage === "object") {
    const map = byOwner ?? new Map();
    if (!byOwner) outboxCache.set(storage, map);
    map.set(owner, { raw, items: saved.items });
  }
  return [...saved.items];
}

export async function queueMessage(secret, recipient, type, body, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely save pending messages.");
  const owner = getPublicKey(secret);
  const created = createMessage(secret, recipient, type, body);
  const item = { ...created, accepted: { recipient: [], sender: [] } };
  await locks.request(PREFIX + owner, async () => {
    const items = readOutbox(secret, storage);
    items.push(item);
    writeOutbox(storage, owner, { version: 1, owner, items });
  });
  return item;
}

export async function retryMessage(secret, id, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks, publish = publishProfileRelay
} = {}) {
  if (!locks) throw new Error("This browser cannot safely save pending messages.");
  const owner = getPublicKey(secret);
  const items = readOutbox(secret, storage);
  const item = items.find(entry => entry.id === id);
  if (!item) throw new Error("Pending message not found.");
  const jobs = [];
  for (const role of ["recipient", "sender"]) {
    for (const relay of PROFILE_RELAYS) {
      if (item.accepted[role].includes(relay)) continue;
      jobs.push((async () => {
        const accepted = await publish(relay, item.wrappers[role]);
        if (accepted !== true) throw new Error("The service did not accept the message.");
        await locks.request(PREFIX + owner, async () => {
          const current = readOutbox(secret, storage);
          const pending = current.find(entry => entry.id === id);
          if (!pending) throw new Error("Pending message no longer exists.");
          if (!pending.accepted[role].includes(relay)) pending.accepted[role].push(relay);
          writeOutbox(storage, owner, { version: 1, owner, items: current });
        });
      })());
    }
  }
  const results = await Promise.allSettled(jobs);
  return {
    item: readOutbox(secret, storage).find(entry => entry.id === id),
    errors: results.filter(result => result.status === "rejected").map(result => result.reason.message)
  };
}
