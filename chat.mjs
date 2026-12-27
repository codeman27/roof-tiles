const KEY = /^[0-9a-f]{64}$/;
const GAME_ID = /^[0-9a-f]{32}$/;

export const MAX_CHAT_LENGTH = 1000;
export const CHAT_SEEN_PREFIX = "roof-tiles-chat-seen-v1:";

export function normalizeChatText(value) {
  if (typeof value !== "string") throw new Error("Enter a message to send.");
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (!text) throw new Error("Enter a message to send.");
  if (text.length > MAX_CHAT_LENGTH) {
    throw new Error(`Messages can be up to ${MAX_CHAT_LENGTH} characters.`);
  }
  return text;
}

export function makeChatBody(text, { gameId = null, sentAt = Date.now() } = {}) {
  const normalized = normalizeChatText(text);
  if (!Number.isInteger(sentAt) || sentAt <= 0) throw new Error("Invalid message time.");
  if (gameId !== null && gameId !== undefined) {
    if (typeof gameId !== "string" || !GAME_ID.test(gameId)) throw new Error("Choose a valid game.");
    return { scope: "game", gameId, text: normalized, sentAt };
  }
  return { scope: "friend", text: normalized, sentAt };
}

export function threadKey({ peer, gameId = null }) {
  if (gameId) return `game:${gameId}`;
  return `friend:${peer}`;
}

export function deriveChats(messages, owner, acceptedFriends, validGames = new Map(), delivery = new Map()) {
  if (!KEY.test(owner) || !Array.isArray(messages) || !(acceptedFriends instanceof Set)) {
    throw new Error("Invalid chat history.");
  }
  const friends = new Map();
  const games = new Map();
  const seen = new Set();

  for (const message of messages) {
    if (!message || message.type !== "chat"
      || !KEY.test(message.id) || !KEY.test(message.author) || !KEY.test(message.recipient)
      || message.author === message.recipient
      || (message.author !== owner && !(message.recipients ?? [message.recipient]).includes(owner))
      || seen.has(message.id)) continue;
    seen.add(message.id);

    const body = message.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) continue;
    if (!Number.isInteger(body.sentAt) || body.sentAt <= 0) continue;

    let text;
    try {
      text = normalizeChatText(body.text);
    } catch {
      continue;
    }

    const outgoing = message.author === owner;
    const peer = outgoing ? message.recipient : message.author;
    const status = outgoing ? (delivery.get(message.id) ?? "unknown") : null;
    const entry = {
      id: message.id,
      author: message.author,
      recipient: message.recipient,
      peer,
      outgoing,
      scope: body.scope,
      gameId: body.scope === "game" ? body.gameId : null,
      text,
      sentAt: body.sentAt,
      delivery: status
    };

    if (body.scope === "friend" && body.gameId === undefined) {
      if (!acceptedFriends.has(peer)) continue;
      if (!friends.has(peer)) friends.set(peer, []);
      friends.get(peer).push(entry);
    } else if (body.scope === "game" && typeof body.gameId === "string" && GAME_ID.test(body.gameId)) {
      const participants = validGames.get(body.gameId);
      if (Array.isArray(participants)) {
        const recipients = message.recipients ?? [message.recipient];
        const expected = participants.filter(key => key !== message.author);
        if (!participants.includes(owner) || !participants.includes(message.author)
          || recipients.length !== expected.length || expected.some(key => !recipients.includes(key))) continue;
        entry.peer = outgoing ? participants.find(key => key !== owner) : message.author;
      } else if (participants !== peer) {
        continue;
      }
      if (!games.has(body.gameId)) games.set(body.gameId, []);
      games.get(body.gameId).push(entry);
    }
  }

  const compare = (a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id);
  for (const list of friends.values()) list.sort(compare);
  for (const list of games.values()) list.sort(compare);

  return { friends, games };
}

export function readChatSeen(owner, storage = globalThis.localStorage) {
  if (!KEY.test(owner)) return new Map();
  try {
    const raw = storage?.getItem(CHAT_SEEN_PREFIX + owner);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || parsed.owner !== owner || !parsed.threads || typeof parsed.threads !== "object") {
      return new Map();
    }
    const map = new Map();
    for (const [key, ids] of Object.entries(parsed.threads)) {
      if (Array.isArray(ids)) map.set(key, new Set(ids.filter(id => typeof id === "string" && KEY.test(id))));
    }
    return map;
  } catch {
    return new Map();
  }
}

export function markThreadSeen(owner, key, messageIds, storage = globalThis.localStorage) {
  if (!KEY.test(owner) || typeof key !== "string" || !key || !Array.isArray(messageIds) || !messageIds.length) {
    return false;
  }
  const map = readChatSeen(owner, storage);
  const existing = map.get(key) ?? new Set();
  let changed = false;
  for (const id of messageIds) {
    if (typeof id === "string" && KEY.test(id) && !existing.has(id)) {
      existing.add(id);
      changed = true;
    }
  }
  if (!changed) return false;
  map.set(key, existing);
  const threads = {};
  for (const [thread, ids] of map.entries()) {
    threads[thread] = [...ids].slice(-2000);
  }
  try {
    storage?.setItem(CHAT_SEEN_PREFIX + owner, JSON.stringify({ version: 1, owner, threads }));
  } catch {
    return false;
  }
  return true;
}

export function countUnread(messages, seenIds = new Set()) {
  if (!Array.isArray(messages) || !messages.length) return 0;
  let count = 0;
  for (const message of messages) {
    if (!message.outgoing && !seenIds.has(message.id)) count++;
  }
  return count;
}
