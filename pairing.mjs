import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from "nostr-tools/pure";
import { getConversationKey, encrypt, decrypt } from "nostr-tools/nip44";

export const PAIRING_FORMAT = "roof-tiles-device-link";
export const PAIRING_KIND = 21060;
export const PAIRING_TTL_MS = 5 * 60 * 1000;
const PUBLIC_KEY = /^[0-9a-f]{64}$/;
const HEX_SECRET = /^[0-9a-f]{64}$/;
const HEX_NONCE = /^[0-9a-f]{32}$/;
const SESSION_ID = /^[0-9a-f]{32}$/;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function validateSecret(secret) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error("Invalid account key.");
  return secret;
}

function validateOffer(offer, now = Date.now()) {
  if (!offer || offer.format !== PAIRING_FORMAT || offer.version !== 1
    || !SESSION_ID.test(offer.sessionId) || !PUBLIC_KEY.test(offer.originalPubkey)
    || !PUBLIC_KEY.test(offer.originalEphemeralPublicKey)
    || !HEX_NONCE.test(offer.originalNonce)
    || !Number.isSafeInteger(offer.expiresAt) || offer.expiresAt <= now
    || offer.expiresAt > now + PAIRING_TTL_MS + 1000) {
    throw new Error("The pairing code is invalid or expired.");
  }
  return true;
}

function validateText(value, max, label) {
  if (typeof value !== "string" || !value || value.length > max) throw new Error(label);
  return value;
}

function publicKeyForSecretHex(secret) {
  if (typeof secret !== "string" || !HEX_SECRET.test(secret)) throw new Error("The pairing account key is invalid.");
  try {
    const bytes = Uint8Array.from(secret.match(/../g), pair => parseInt(pair, 16));
    return getPublicKey(bytes);
  } catch {
    throw new Error("The pairing account key is invalid.");
  }
}

export function canonicalPairing(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid pairing data.");
  return JSON.stringify(Object.keys(value).sort().reduce((result, key) => {
    const entry = value[key];
    if (entry !== undefined) result[key] = entry;
    return result;
  }, {}));
}

async function shaHex(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(bytes));
}

export async function createPairingOffer(accountSecret, {
  now = Date.now(), ttlMs = PAIRING_TTL_MS
} = {}) {
  validateSecret(accountSecret);
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > PAIRING_TTL_MS) {
    throw new Error("Invalid pairing expiry.");
  }
  const ephemeralSecret = generateSecretKey();
  const offer = {
    format: PAIRING_FORMAT,
    version: 1,
    sessionId: randomHex(16),
    expiresAt: now + ttlMs,
    originalPubkey: getPublicKey(accountSecret),
    originalEphemeralPublicKey: getPublicKey(ephemeralSecret),
    originalNonce: randomHex(16)
  };
  return {
    offer,
    state: { offer, originalEphemeralSecret: ephemeralSecret }
  };
}

export function createPairingJoin(offer, { now = Date.now() } = {}) {
  validateOffer(offer, now);
  const targetEphemeralSecret = generateSecretKey();
  const joinBody = {
    format: PAIRING_FORMAT,
    phase: "join",
    sessionId: offer.sessionId,
    expiresAt: offer.expiresAt,
    originalPubkey: offer.originalPubkey,
    targetNonce: randomHex(16),
    targetEphemeralPublicKey: getPublicKey(targetEphemeralSecret)
  };
  const event = finalizeEvent({
    kind: PAIRING_KIND,
    created_at: Math.floor(now / 1000),
    tags: [["p", offer.originalPubkey]],
    content: canonicalPairing(joinBody)
  }, targetEphemeralSecret);
  return {
    join: event,
    state: { offer, targetEphemeralSecret }
  };
}

export async function pairingTranscript(offer, join, { now = Date.now() } = {}) {
  validateOffer(offer, now);
  if (!join || !verifyEvent(join) || join.kind !== PAIRING_KIND
    || typeof join.content !== "string" || join.content.length > 4096) {
    throw new Error("Invalid pairing response.");
  }
  let body;
  try {
    body = JSON.parse(join.content);
  } catch {
    throw new Error("Invalid pairing response.");
  }
  if (!body || body.format !== PAIRING_FORMAT || body.phase !== "join"
    || body.sessionId !== offer.sessionId || body.expiresAt !== offer.expiresAt
    || body.originalPubkey !== offer.originalPubkey
    || !HEX_NONCE.test(body.targetNonce)
    || !PUBLIC_KEY.test(body.targetEphemeralPublicKey)
    || join.pubkey !== body.targetEphemeralPublicKey
    || !join.tags.some(tag => Array.isArray(tag) && tag[0] === "p" && tag[1] === offer.originalPubkey)) {
    throw new Error("The pairing response does not match this session.");
  }
  const transcript = {
    format: PAIRING_FORMAT,
    version: 1,
    sessionId: offer.sessionId,
    expiresAt: offer.expiresAt,
    originalPubkey: offer.originalPubkey,
    originalEphemeralPublicKey: offer.originalEphemeralPublicKey,
    originalNonce: offer.originalNonce,
    targetEphemeralPublicKey: body.targetEphemeralPublicKey,
    targetNonce: body.targetNonce
  };
  const transcriptHash = await shaHex(canonicalPairing(transcript));
  const codeNumber = parseInt(transcriptHash.slice(0, 6), 16) % 1000000;
  return {
    transcript,
    transcriptHash,
    matchingCode: codeNumber.toString().padStart(6, "0")
  };
}

export async function createPairingApproval(accountSecret, offerState, join, accountSnapshot, {
  now = Date.now()
} = {}) {
  validateSecret(accountSecret);
  if (!offerState || !(offerState.originalEphemeralSecret instanceof Uint8Array)
    || !offerState.offer) {
    throw new Error("The original pairing session is unavailable.");
  }
  validateOffer(offerState.offer, now);
  if (getPublicKey(accountSecret) !== offerState.offer.originalPubkey) throw new Error("The account changed.");
  const confirmation = await pairingTranscript(offerState.offer, join, { now });
  if (!accountSnapshot || typeof accountSnapshot !== "object" || Array.isArray(accountSnapshot)
    || typeof accountSnapshot.secret !== "string" || !HEX_SECRET.test(accountSnapshot.secret)) {
    throw new Error("The account pairing data is invalid.");
  }
  if (publicKeyForSecretHex(accountSnapshot.secret) !== getPublicKey(accountSecret)) {
    throw new Error("The pairing account key does not match.");
  }
  const snapshotText = JSON.stringify(accountSnapshot);
  validateText(snapshotText, 12 * 1024 * 1024, "Invalid account pairing data.");
  const targetPublicKey = confirmation.transcript.targetEphemeralPublicKey;
  const conversationKey = getConversationKey(offerState.originalEphemeralSecret, targetPublicKey);
  const payload = canonicalPairing({
    format: PAIRING_FORMAT,
    version: 1,
    phase: "account",
    sessionId: offerState.offer.sessionId,
    expiresAt: offerState.offer.expiresAt,
    originalPubkey: getPublicKey(accountSecret),
    targetEphemeralPublicKey: targetPublicKey,
    transcriptHash: confirmation.transcriptHash,
    account: accountSnapshot
  });
  const ciphertext = encrypt(payload, conversationKey);
  const event = finalizeEvent({
    kind: PAIRING_KIND,
    created_at: Math.floor(now / 1000),
    tags: [["p", targetPublicKey], ["session", offerState.offer.sessionId]],
    content: ciphertext
  }, accountSecret);
  return { approval: event, confirmation };
}

export async function openPairingApproval(approval, targetState, join, consumed = new Set(), {
  now = Date.now()
} = {}) {
  validateOffer(targetState?.offer, now);
  if (!targetState?.targetEphemeralSecret || targetState.targetEphemeralSecret.length !== 32
    || !approval || !verifyEvent(approval) || approval.kind !== PAIRING_KIND
    || typeof approval.content !== "string" || approval.content.length > 12 * 1024 * 1024
    || !approval.tags.some(tag => Array.isArray(tag) && tag[0] === "p"
      && tag[1] === getPublicKey(targetState.targetEphemeralSecret))
    || !approval.tags.some(tag => Array.isArray(tag) && tag[0] === "session"
      && tag[1] === targetState.offer.sessionId)) {
    throw new Error("Invalid pairing approval.");
  }
  if (approval.pubkey !== targetState.offer.originalPubkey) throw new Error("Invalid pairing approval.");
  if (consumed.has(targetState.offer.sessionId)) throw new Error("This pairing code was already used.");
  const confirmation = await pairingTranscript(targetState.offer, join, { now });
  const conversationKey = getConversationKey(targetState.targetEphemeralSecret,
    approval.pubkey === targetState.offer.originalPubkey
      ? targetState.offer.originalEphemeralPublicKey
      : targetState.offer.originalEphemeralPublicKey);
  let payload;
  try {
    payload = JSON.parse(decrypt(approval.content, conversationKey));
  } catch {
    throw new Error("The pairing approval could not be decrypted.");
  }
  if (!payload || payload.format !== PAIRING_FORMAT || payload.version !== 1
    || payload.phase !== "account" || payload.sessionId !== targetState.offer.sessionId
    || payload.expiresAt !== targetState.offer.expiresAt
    || payload.originalPubkey !== targetState.offer.originalPubkey
    || approval.pubkey !== payload.originalPubkey
    || payload.targetEphemeralPublicKey !== getPublicKey(targetState.targetEphemeralSecret)
    || payload.transcriptHash !== confirmation.transcriptHash) {
    throw Error("The pairing approval does not match this session.");
  }
  const account = payload.account;
  if (!account || typeof account !== "object") throw new Error("The pairing account data is invalid.");
  const secret = account.secret;
  if (typeof secret !== "string" || publicKeyForSecretHex(secret) !== payload.originalPubkey) {
    throw new Error("The pairing account key does not match.");
  }
  consumed.add(targetState.offer.sessionId);
  return { account, confirmation };
}
