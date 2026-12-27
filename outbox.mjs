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
      const recipients = item.recipients ?? [item.recipient];
      const recipientEvents = item.wrappers.recipientEvents ?? [item.wrappers.recipient];
      if (!Array.isArray(recipients) || recipients.length < 1 || recipients.length > 3
        || new Set(recipients).size !== recipients.length
        || recipients.some(key => !/^[0-9a-f]{64}$/.test(key))
        || !Array.isArray(recipientEvents) || recipientEvents.length !== recipients.length
        || (recipients.length > 1 && (!item.accepted.group || typeof item.accepted.group !== "object"
          || Object.keys(item.accepted.group).length !== recipients.length
          || recipients.some(key => !Array.isArray(item.accepted.group[key])
            || new Set(item.accepted.group[key]).size !== item.accepted.group[key].length
            || item.accepted.group[key].some(url => !PROFILE_RELAYS.includes(url)))))) {
        throw new Error("Invalid pending message.");
      }
      for (const [index, event] of recipientEvents.entries()) {
        if (!event || event.kind !== 1059 || !verifyEvent(event) || !Array.isArray(event.tags)
          || event.tags.filter(tag => Array.isArray(tag) && tag[0] === "p").length !== 1
          || !event.tags.some(tag => tag[0] === "p" && tag[1] === recipients[index])) {
          throw new Error("Invalid pending message.");
        }
      }
      for (const role of ["recipient", "sender"]) {
        const event = item.wrappers[role];
        const target = role === "sender" ? owner : recipients[0];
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
  if (item.recipients?.length > 1) {
    return item.recipients.every(key => item.accepted.group?.[key]?.length > 0)
      && item.accepted.sender.length > 0;
  }
  return item.accepted.recipient.length > 0 && item.accepted.sender.length > 0;
}

export function messageFullyPublished(item) {
  const recipients = item.recipients ?? [item.recipient];
  return recipients.every(key => (item.recipients?.length > 1
    ? item.accepted.group[key] : item.accepted.recipient).length === PROFILE_RELAYS.length)
    && item.accepted.sender.length === PROFILE_RELAYS.length;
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
  const item = created.recipients.length > 1
    ? { ...created, accepted: {
      recipient: [], sender: [], group: Object.fromEntries(created.recipients.map(key => [key, []]))
    } }
    : { ...created, accepted: { recipient: [], sender: [] } };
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
  const targets = (item.recipients ?? [item.recipient]).map((key, index) => ({
    key, role: "recipient", event: item.wrappers.recipientEvents?.[index] ?? item.wrappers.recipient
  }));
  targets.push({ key: owner, role: "sender", event: item.wrappers.sender });
  for (const target of targets) {
    for (const relay of PROFILE_RELAYS) {
      const accepted = target.role === "sender" ? item.accepted.sender
        : item.recipients?.length > 1 ? item.accepted.group[target.key] : item.accepted.recipient;
      if (accepted.includes(relay)) continue;
      jobs.push((async () => {
        const confirmed = await publish(relay, target.event);
        if (confirmed !== true) throw new Error("The service did not accept the message.");
        await locks.request(PREFIX + owner, async () => {
          const current = readOutbox(secret, storage);
          const pending = current.find(entry => entry.id === id);
          if (!pending) throw new Error("Pending message no longer exists.");
          const pendingAccepted = target.role === "sender" ? pending.accepted.sender
            : pending.recipients?.length > 1 ? pending.accepted.group[target.key] : pending.accepted.recipient;
          if (!pendingAccepted.includes(relay)) pendingAccepted.push(relay);
          if (target.role === "recipient" && pending.recipients?.length > 1
            && target.key === pending.recipients[0] && !pending.accepted.recipient.includes(relay)) {
            pending.accepted.recipient.push(relay);
          }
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
