import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools/pure";
import { decode, npubEncode } from "nostr-tools/nip19";

export const PROFILE_KEY = "roof-tiles-profile-v1";
export const PROFILE_KIND = 39999;
export const PROFILE_RELAYS = Object.freeze(["wss://relay.primal.net", "wss://nos.lol"]);
const PROFILE_CONTEXT = "roof-tiles-profile-v1";
const SUBSCRIPTION = "roof-tiles-profile";

export function normalizeName(value) {
  if (typeof value !== "string") throw new Error("Choose a name between 1 and 24 characters.");
  const name = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (name.length < 1 || name.length > 24 || !/^[\p{L}\p{M}\p{N} _'-]+$/u.test(name)) {
    throw new Error("Choose a name of 1–24 letters or numbers. Spaces, hyphens and apostrophes are fine.");
  }
  return name;
}

export function profileTag(code) {
  return `roof-tiles-profile:${code.normalize("NFKC").toLowerCase()}`;
}

export function normalizeFriendCode(value) {
  const match = typeof value === "string" && value.trim().match(/^(.+)-(\d{4})$/u);
  if (!match) throw new Error("Enter a complete friend code, like Robin-4821.");
  try {
    return `${normalizeName(match[1])}-${match[2]}`;
  } catch {
    throw new Error("Enter a complete friend code, like Robin-4821.");
  }
}

export function publicKeyCode(pubkey) {
  return npubEncode(pubkey);
}

export function verifyFriendKey(value, matches) {
  let decoded;
  try {
    decoded = decode(value.trim());
  } catch {
    throw new Error("Enter the complete verification key your friend shared.");
  }
  if (decoded.type !== "npub") throw new Error("Enter the complete verification key your friend shared.");
  return matches.find(match => match.pubkey === decoded.data) ?? null;
}

function randomSuffix() {
  const value = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(value);
  while (value[0] >= 4294960000);
  return String(value[0] % 10000).padStart(4, "0");
}

function secretToHex(secret) {
  return Array.from(secret, byte => byte.toString(16).padStart(2, "0")).join("");
}

function secretFromHex(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw new Error("Invalid private key.");
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}

function isProfileEvent(event, tag) {
  return event && event.kind === PROFILE_KIND && Array.isArray(event.tags)
    && event.tags.some(item => Array.isArray(item) && item[0] === "d" && item[1] === PROFILE_CONTEXT)
    && event.tags.some(item => Array.isArray(item) && item[0] === "t" && item[1] === tag)
    && verifyEvent(event);
}

export function readProfile(storage = globalThis.localStorage) {
  let saved;
  try {
    saved = storage.getItem(PROFILE_KEY);
  } catch (error) {
    throw new Error("Your name could not be opened on this device.", { cause: error });
  }
  if (!saved) return null;
  try {
    const profile = JSON.parse(saved);
    const name = normalizeName(profile.name);
    const suffix = profile.code?.slice(-4);
    if (profile.version !== 1 || !["pending", "ready"].includes(profile.status)
      || name !== profile.name || !/^\d{4}$/.test(suffix)
      || profile.code !== `${name}-${suffix}` || !Array.isArray(profile.publishedTo)
      || new Set(profile.publishedTo).size !== profile.publishedTo.length
      || profile.publishedTo.some(url => !PROFILE_RELAYS.includes(url))
      || (profile.status === "ready" && profile.publishedTo.length === 0)
      || profile.event?.pubkey !== getPublicKey(secretFromHex(profile.secret))
      || !isProfileEvent(profile.event, profileTag(profile.code))) {
      throw new Error("Invalid saved profile.");
    }
    const content = JSON.parse(profile.event.content);
    if (content.version !== 1 || content.name !== name || content.code !== profile.code
      || !Array.isArray(content.relays) || content.relays.join("|") !== PROFILE_RELAYS.join("|")) {
      throw new Error("Invalid saved profile.");
    }
    return profile;
  } catch (error) {
    throw new Error("Your saved name could not be opened. It has not been replaced.", { cause: error });
  }
}

function saveProfile(storage, profile) {
  try {
    storage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch (error) {
    throw new Error("Your name could not be saved on this device. Please check your browser storage and retry.", { cause: error });
  }
}

function relayExchange(url, onOpen, onMessage, { WebSocketImpl = globalThis.WebSocket, timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch (error) {
      reject(new Error("Could not open the connection.", { cause: error }));
      return;
    }
    let finished = false;
    const timer = setTimeout(() => finish(new Error("Connection timed out.")), timeoutMs);

    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (socket.readyState < 2) socket.close();
      if (error) reject(error);
      else resolve(result);
    }

    socket.addEventListener("open", () => {
      if (finished) return;
      try {
        onOpen(socket);
      } catch (error) {
        finish(new Error("Could not send the request.", { cause: error }));
      }
    });
    socket.addEventListener("message", event => {
      if (finished) return;
      if (typeof event.data !== "string" || event.data.length > 65536) {
        finish(new Error("The service sent an invalid response."));
        return;
      }
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        finish(new Error("The service sent an invalid response.", { cause: error }));
        return;
      }
      if (Array.isArray(message)) {
        try {
          onMessage(message, socket, finish);
        } catch (error) {
          finish(new Error("Could not process the service response.", { cause: error }));
        }
      }
    });
    socket.addEventListener("error", () => finish(new Error("Could not connect.")));
    socket.addEventListener("close", () => finish(new Error("The connection closed before the request finished.")));
  });
}

export function queryProfileEvents(url, code, options) {
  const tag = profileTag(code);
  const events = [];
  let received = 0;
  return relayExchange(url,
    socket => socket.send(JSON.stringify(["REQ", SUBSCRIPTION, { kinds: [PROFILE_KIND], "#t": [tag] }])),
    (message, socket, finish) => {
      if (message[1] !== SUBSCRIPTION) return;
      if (message[0] === "EVENT") {
        if (++received > 500) return finish(new Error("The name lookup returned too many results."));
        if (isProfileEvent(message[2], tag)) events.push(message[2]);
      }
      if (message[0] === "EOSE") finish(null, events);
      if (message[0] === "CLOSED") finish(new Error(`Name lookup was rejected: ${message[2] || "no reason provided"}`));
    }, options);
}

export async function queryProfileRelay(url, code, options) {
  return (await queryProfileEvents(url, code, options)).length > 0;
}

function directoryProfile(event, tag) {
  if (!isProfileEvent(event, tag)) return null;
  try {
    const content = JSON.parse(event.content);
    if (content.version !== 1 || normalizeName(content.name) !== content.name
      || normalizeFriendCode(content.code) !== content.code
      || content.code !== `${content.name}-${content.code.slice(-4)}`
      || profileTag(content.code) !== tag || !Array.isArray(content.relays)
      || !content.relays.length || content.relays.length > 8
      || content.relays.some(value => {
        if (typeof value !== "string") return true;
        const url = new URL(value);
        return url.protocol !== "wss:" || Boolean(url.username || url.password || url.hash);
      })) return null;
    return { name: content.name, code: content.code, pubkey: event.pubkey, relays: content.relays, event };
  } catch {
    return null;
  }
}

export async function findFriend(code, { query = queryProfileEvents } = {}) {
  const normalized = normalizeFriendCode(code);
  const tag = profileTag(normalized);
  const results = await Promise.allSettled(PROFILE_RELAYS.map(url => query(url, normalized)));
  if (results.some(result => result.status === "rejected")) {
    throw new Error("Couldn’t check both services. Please reconnect and try again.");
  }
  const profiles = new Map();
  for (const result of results) {
    for (const event of result.value) {
      const profile = directoryProfile(event, tag);
      if (!profile) continue;
      const existing = profiles.get(profile.pubkey);
      if (!existing || event.created_at > existing.event.created_at
        || (event.created_at === existing.event.created_at && event.id < existing.event.id)) {
        profiles.set(profile.pubkey, profile);
      }
    }
  }
  return [...profiles.values()].map(({ event, ...profile }) => profile);
}

export function publishProfileRelay(url, event, options) {
  let duplicate = false;
  let found = false;
  return relayExchange(url,
    socket => socket.send(JSON.stringify(["EVENT", event])),
    (message, socket, finish) => {
      if (message[0] === "OK" && message[1] === event.id) {
        if (message[2] === true) finish(null, true);
        else if (typeof message[3] === "string" && message[3].startsWith("duplicate:")) {
          duplicate = true;
          socket.send(JSON.stringify(["REQ", SUBSCRIPTION, { ids: [event.id], kinds: [event.kind] }]));
        } else finish(new Error(`Name registration was rejected: ${message[3] || "no reason provided"}`));
      } else if (duplicate && message[1] === SUBSCRIPTION) {
        if (message[0] === "EVENT" && message[2]?.id === event.id && verifyEvent(message[2])) found = true;
        if (message[0] === "EOSE") {
          if (found) finish(null, true);
          else finish(new Error("The service could not confirm the saved name."));
        }
        if (message[0] === "CLOSED") finish(new Error("The service could not confirm the saved name."));
      }
    }, options);
}

async function codeIsTaken(code, query) {
  const results = await Promise.allSettled(PROFILE_RELAYS.map(url => query(url, code)));
  if (results.some(result => result.status === "fulfilled" && result.value)) return true;
  if (!results.some(result => result.status === "fulfilled")) {
    throw new Error("Couldn’t check your name. Please reconnect and try again.");
  }
  return false;
}

export async function registerProfile(name, {
  storage = globalThis.localStorage,
  locks = globalThis.navigator?.locks,
  query = queryProfileRelay,
  publish = publishProfileRelay,
  suffix = randomSuffix
} = {}) {
  if (!locks) throw new Error("This browser cannot safely create a name. Please use an updated browser.");
  return locks.request(PROFILE_KEY, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error("Your name is being set up in another tab. Please finish there.");
    let profile = readProfile(storage);
    if (!profile) {
      const cleanName = normalizeName(name);
      let code;
      for (let attempt = 0; attempt < 16; attempt++) {
        const digits = suffix();
        if (typeof digits !== "string" || !/^\d{4}$/.test(digits)) throw new Error("Could not generate a friend code.");
        const candidate = `${cleanName}-${digits}`;
        if (!await codeIsTaken(candidate, query)) {
          code = candidate;
          break;
        }
      }
      if (!code) throw new Error("Couldn’t find an available code. Please try again.");
      const secret = generateSecretKey();
      const event = finalizeEvent({
        kind: PROFILE_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["d", PROFILE_CONTEXT], ["t", profileTag(code)]],
        content: JSON.stringify({ version: 1, name: cleanName, code, relays: PROFILE_RELAYS })
      }, secret);
      profile = { version: 1, status: "pending", name: cleanName, code, secret: secretToHex(secret), event, publishedTo: [] };
      saveProfile(storage, profile);
    }

    const remaining = PROFILE_RELAYS.filter(url => !profile.publishedTo.includes(url));
    const results = await Promise.allSettled(remaining.map(url => publish(url, profile.event)));
    const publishedTo = [...profile.publishedTo];
    results.forEach((result, index) => {
      if (result.status === "fulfilled" && result.value === true) publishedTo.push(remaining[index]);
    });
    if (!publishedTo.length) {
      throw new Error("Your name is saved on this device, but couldn’t be sent. Please reconnect and retry.");
    }
    profile = { ...profile, status: "ready", publishedTo };
    saveProfile(storage, profile);
    return profile;
  });
}
