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
const canAddressGroup = (type, body) => ["game-request", "game-response", "turn", "resign"].includes(type)
  || (type === "chat" && body?.scope === "game");

export function privateKeyBytes(value) {
  if (typeof value !== "string" || !PUBLIC_KEY.test(value)) throw new Error("Invalid account key.");
  return Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
}

export function createMessage(secret, recipient, type, body) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error("Invalid account key.");
  const sender = getPublicKey(secret);
  const recipients = Array.isArray(recipient) ? [...new Set(recipient)] : [recipient];
  if (recipients.length < 1 || recipients.length > 3 || recipients.some(key => !PUBLIC_KEY.test(key) || key === sender)
    || (Array.isArray(recipient) && recipients.length !== recipient.length)
    || (recipients.length > 1 && !canAddressGroup(type, body))) {
    throw new Error("Choose one to three different players.");
  }
  if (!MESSAGE_TYPES.has(type) || !body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Invalid message.");
  }
  const nonce = new Uint8Array(16);
  crypto.getRandomValues(nonce);
  const content = JSON.stringify({
    app: APP_TAG, version: 1, type, recipient: recipients[0],
    ...(recipients.length > 1 ? { recipients } : {}),
    nonce: Array.from(nonce, byte => byte.toString(16).padStart(2, "0")).join(""),
    body
  });
  if (new TextEncoder().encode(content).length > MAX_CONTENT) throw new Error("Message is too large.");
  const rumor = createRumor({ kind: RUMOR_KIND, tags: [...recipients.map(key => ["p", key]), ["t", APP_TAG]], content }, secret);
  const wrap = target => createWrap(createSeal(rumor, secret, target), target);
  const recipientEvents = recipients.map(wrap);
  return {
    id: rumor.id, recipient: recipients[0], recipients,
    wrappers: { recipient: recipientEvents[0], recipientEvents, sender: wrap(sender) }
  };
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
  const targets = payload?.recipients ?? [payload?.recipient];
  if (!payload || payload.app !== APP_TAG || payload.version !== 1
    || !MESSAGE_TYPES.has(payload.type) || !PUBLIC_KEY.test(payload.recipient)
    || !/^[0-9a-f]{32}$/.test(payload.nonce)
    || !payload.body || typeof payload.body !== "object" || Array.isArray(payload.body)
    || !Array.isArray(targets) || targets.length < 1 || targets.length > 3
    || new Set(targets).size !== targets.length || targets.some(key => !PUBLIC_KEY.test(key) || key === rumor.pubkey)
    || targets[0] !== payload.recipient
    || (targets.length > 1 && !canAddressGroup(payload.type, payload.body))
    || recipients.length !== targets.length
    || new Set(recipients.map(tag => tag[1])).size !== targets.length
    || targets.some(key => !recipients.some(tag => tag[1] === key))
    || (ownKey !== rumor.pubkey && !targets.includes(ownKey))
    || payload.recipient === rumor.pubkey) {
    throw new Error("Invalid message contents.");
  }
  const message = {
    id: rumor.id, author: rumor.pubkey, recipient: payload.recipient,
    recipients: targets, type: payload.type, body: payload.body
  };
  if (cacheKey) {
    if (openMessageCache.size >= OPEN_CACHE_LIMIT) {
      openMessageCache.delete(openMessageCache.keys().next().value);
    }
    openMessageCache.set(cacheKey, { raw: serializedEvent ?? JSON.stringify(event), message });
  }
  return message;
}
