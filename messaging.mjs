import { getEventHash, getPublicKey, verifyEvent } from "nostr-tools/pure";
import { createRumor, createSeal, createWrap, unwrapEvent } from "nostr-tools/nip59";

const APP_TAG = "roof-tiles-message-v1";
const RUMOR_KIND = 14;
const MAX_CONTENT = 65536;
const PUBLIC_KEY = /^[0-9a-f]{64}$/;
const MESSAGE_TYPES = new Set([
  "friend-request", "friend-response", "game-request", "game-response", "turn", "resign", "chat"
]);
const OPEN_CACHE_LIMIT = 4096;
const openMessageCache = new Map();

export function privateKeyBytes(value) {
  if (typeof value !== "string" || !PUBLIC_KEY.test(value)) throw new Error("Invalid account key.");
  return Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
}

export function createMessage(secret, recipient, type, body) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error("Invalid account key.");
  const sender = getPublicKey(secret);
  if (!PUBLIC_KEY.test(recipient) || recipient === sender) throw new Error("Choose a different player.");
  if (!MESSAGE_TYPES.has(type) || !body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Invalid message.");
  }
  const nonce = new Uint8Array(16);
  crypto.getRandomValues(nonce);
  const content = JSON.stringify({
    app: APP_TAG, version: 1, type, recipient,
    nonce: Array.from(nonce, byte => byte.toString(16).padStart(2, "0")).join(""),
    body
  });
  if (new TextEncoder().encode(content).length > MAX_CONTENT) throw new Error("Message is too large.");
  const rumor = createRumor({ kind: RUMOR_KIND, tags: [["p", recipient], ["t", APP_TAG]], content }, secret);
  const wrap = target => createWrap(createSeal(rumor, secret, target), target);
  return { id: rumor.id, recipient, wrappers: { recipient: wrap(recipient), sender: wrap(sender) } };
}

export function openMessage(event, secret) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error("Invalid account key.");
  const ownKey = getPublicKey(secret);
  const cacheKey = event && typeof event.id === "string" && typeof event.sig === "string"
    ? `${ownKey}:${event.id}:${event.sig}` : null;
  let serializedEvent = null;
  if (cacheKey) {
    const cached = openMessageCache.get(cacheKey);
    if (cached) {
      serializedEvent = JSON.stringify(event);
      if (cached.raw === serializedEvent) return cached.message;
    }
  }
  if (!event || event.kind !== 1059 || typeof event.content !== "string"
    || event.content.length > MAX_CONTENT * 3 || !Array.isArray(event.tags)
    || event.tags.filter(tag => Array.isArray(tag) && tag[0] === "p").length !== 1
    || !event.tags.some(tag => Array.isArray(tag) && tag[0] === "p" && tag[1] === ownKey)
    || !verifyEvent(event)) {
    throw new Error("Invalid encrypted message.");
  }
  const rumor = unwrapEvent(event, secret);
  if (rumor.kind !== RUMOR_KIND || typeof rumor.content !== "string"
    || new TextEncoder().encode(rumor.content).length > MAX_CONTENT
    || !Array.isArray(rumor.tags) || getEventHash(rumor) !== rumor.id
    || !rumor.tags.some(tag => Array.isArray(tag) && tag[0] === "t" && tag[1] === APP_TAG)) {
    throw new Error("Invalid message contents.");
  }
  const payload = JSON.parse(rumor.content);
  const recipients = rumor.tags.filter(tag => Array.isArray(tag) && tag[0] === "p");
  if (!payload || payload.app !== APP_TAG || payload.version !== 1
    || !MESSAGE_TYPES.has(payload.type) || !PUBLIC_KEY.test(payload.recipient)
    || !/^[0-9a-f]{32}$/.test(payload.nonce)
    || !payload.body || typeof payload.body !== "object" || Array.isArray(payload.body)
    || recipients.length !== 1 || recipients[0][1] !== payload.recipient
    || (ownKey !== payload.recipient && ownKey !== rumor.pubkey)
    || payload.recipient === rumor.pubkey) {
    throw new Error("Invalid message contents.");
  }
  const message = { id: rumor.id, author: rumor.pubkey, recipient: payload.recipient, type: payload.type, body: payload.body };
  if (cacheKey) {
    if (openMessageCache.size >= OPEN_CACHE_LIMIT) {
      openMessageCache.delete(openMessageCache.keys().next().value);
    }
    openMessageCache.set(cacheKey, { raw: serializedEvent ?? JSON.stringify(event), message });
  }
  return message;
}
