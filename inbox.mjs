import { getPublicKey } from "nostr-tools/pure";
import { openMessage } from "./messaging.mjs";
import { readOutbox } from "./outbox.mjs";

const PREFIX = "roof-tiles-inbox-v1:";

function readSaved(secret, storage) {
  const owner = getPublicKey(secret);
  let raw;
  try {
    raw = storage.getItem(PREFIX + owner);
  } catch (error) {
    throw new Error("Couldn’t open saved messages on this device.", { cause: error });
  }
  if (!raw) return { version: 1, owner, events: [], messages: [] };
  try {
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || saved.owner !== owner || !Array.isArray(saved.events) || saved.events.length > 10000) {
      throw new Error("Invalid inbox.");
    }
    return { ...saved, messages: saved.events.map(event => openMessage(event, secret)) };
  } catch (error) {
    throw new Error("Saved messages are damaged. They have not been replaced.", { cause: error });
  }
}

export function readMessages(secret, storage = globalThis.localStorage) {
  const incoming = readSaved(secret, storage).messages;
  const outgoing = readOutbox(secret, storage).map(item => openMessage(item.wrappers.sender, secret));
  const messages = new Map();
  for (const message of [...incoming, ...outgoing]) messages.set(message.id, message);
  return [...messages.values()];
}

export function readFriendEvents(secret, storage = globalThis.localStorage) {
  const saved = readSaved(secret, storage);
  return saved.events.filter((event, index) => ["friend-request", "friend-response"].includes(saved.messages[index].type));
}

export function readInboxEvents(secret, storage = globalThis.localStorage) {
  return readSaved(secret, storage).events;
}

export async function receiveMessage(secret, event, {
  storage = globalThis.localStorage, locks = globalThis.navigator?.locks
} = {}) {
  if (!locks) throw new Error("This browser cannot safely save incoming messages.");
  let message;
  try {
    message = openMessage(event, secret);
  } catch {
    return { accepted: false };
  }
  const owner = getPublicKey(secret);
  return locks.request(PREFIX + owner, async () => {
    const saved = readSaved(secret, storage);
    if (saved.messages.some(existing => existing.id === message.id)) return { accepted: true, duplicate: true, message };
    if (saved.events.length >= 10000) throw new Error("The message history is full.");
    saved.events.push(event);
    try {
      storage.setItem(PREFIX + owner, JSON.stringify({ version: 1, owner, events: saved.events }));
    } catch (error) {
      throw new Error("Couldn’t save an incoming message on this device.", { cause: error });
    }
    return { accepted: true, duplicate: false, message };
  });
}
