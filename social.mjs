import { normalizeFriendCode, normalizeName } from "./identity.mjs";

const KEY = /^[0-9a-f]{64}$/;

function player(body) {
  try {
    if (!body || normalizeName(body.name) !== body.name
      || normalizeFriendCode(body.code) !== body.code
      || body.code !== `${body.name}-${body.code.slice(-4)}`) return null;
    return { name: body.name, code: body.code };
  } catch {
    return null;
  }
}

export function deriveFriendships(messages, owner) {
  if (!KEY.test(owner) || !Array.isArray(messages)) throw new Error("Invalid friend history.");
  const requests = new Map();
  const responses = [];
  const ids = new Set();
  for (const message of messages) {
    if (!message || !KEY.test(message.id) || !KEY.test(message.author) || !KEY.test(message.recipient)
      || message.author === message.recipient || (message.author !== owner && message.recipient !== owner)) continue;
    if (ids.has(message.id)) continue;
    ids.add(message.id);
    if (message.type === "friend-request") {
      const person = player(message.body);
      if (person) requests.set(message.id, { ...message, person, target: player(message.body.target), responses: [] });
    } else if (message.type === "friend-response" && KEY.test(message.body?.requestId)
      && ["accept", "decline"].includes(message.body?.decision) && player(message.body)) {
      responses.push(message);
    }
  }
  const missing = [];
  for (const response of responses) {
    const request = requests.get(response.body.requestId);
    if (!request) {
      missing.push(response.body.requestId);
    } else if (request.author === response.recipient && request.recipient === response.author) {
      request.responses.push(response);
    }
  }
  const friends = new Map();
  const entries = [...requests.values()].sort((a, b) => a.id.localeCompare(b.id)).map(request => {
    const decisions = new Set(request.responses.map(response => response.body.decision));
    const status = decisions.size > 1 ? "conflict" : decisions.has("accept") ? "accepted"
      : decisions.has("decline") ? "declined" : "pending";
    const outgoing = request.author === owner;
    const pubkey = outgoing ? request.recipient : request.author;
    const acceptedResponse = request.responses.filter(response => response.body.decision === "accept")
      .sort((a, b) => a.id.localeCompare(b.id))[0];
    const person = outgoing ? player(acceptedResponse?.body) ?? request.target : request.person;
    if (status === "accepted" && person && !friends.has(pubkey)) friends.set(pubkey, { pubkey, ...person });
    return { id: request.id, pubkey, outgoing, status, person: person ?? (outgoing ? null : request.person) };
  });
  return { friends: [...friends.values()], requests: entries, missing: [...new Set(missing)] };
}
