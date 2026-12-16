import { createInitialGame, RULES_VERSION, verifyInitialGame, verifyTurn } from "./turns.mjs";

export const DICTIONARY_HASH = "f92fa576bcaeee0368fe7212d05e1998543ee898999db200f68d0bd12f43b025";
const KEY = /^[0-9a-f]{64}$/;
const GAME_ID = /^[0-9a-f]{32}$/;

export async function hashDictionary(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function makeGameRequest(ownName, friendName) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return {
    gameId: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""),
    rules: RULES_VERSION,
    dictionary: DICTIONARY_HASH,
    initial: await createInitialGame([ownName, friendName])
  };
}

export async function deriveGames(messages, owner, friendKeys, dictionary, delivery = new Map(), dictionaryHash = "") {
  if (!KEY.test(owner) || !Array.isArray(messages) || !(friendKeys instanceof Set)) {
    throw new Error("Invalid game history.");
  }
  const unique = new Map();
  for (const message of messages) {
    if (!message || !KEY.test(message.id) || !KEY.test(message.author) || !KEY.test(message.recipient)
      || message.author === message.recipient || (message.author !== owner && message.recipient !== owner)) continue;
    if (!unique.has(message.id)) unique.set(message.id, message);
  }
  const all = [...unique.values()];
  const requests = all.filter(message => message.type === "game-request" && GAME_ID.test(message.body?.gameId));
  const gameCounts = new Map();
  for (const request of requests) gameCounts.set(request.body.gameId, (gameCounts.get(request.body.gameId) ?? 0) + 1);
  const games = [];
  for (const request of requests) {
    const body = request.body;
    const peer = request.author === owner ? request.recipient : request.author;
    const game = {
      id: body.gameId, requestId: request.id, peer, players: [request.author, request.recipient],
      status: "pending", state: null, initialState: null, acceptanceId: null, head: null, turns: [], issue: ""
    };
    games.push(game);
    if (gameCounts.get(body.gameId) > 1) {
      game.status = "conflict";
      game.issue = "Multiple invitations use this game ID.";
      continue;
    }
    if (!friendKeys.has(peer)) {
      game.status = "incomplete";
      game.issue = "This game’s friendship is missing or unconfirmed.";
      continue;
    }
    if (body.rules !== RULES_VERSION || body.dictionary !== DICTIONARY_HASH || dictionaryHash !== DICTIONARY_HASH) {
      game.status = "incompatible";
      game.issue = "This game uses a different rules or dictionary version.";
      continue;
    }
    if (!dictionary || typeof dictionary.has !== "function") {
      game.status = "incomplete";
      game.issue = "The game dictionary is not ready.";
      continue;
    }
    try {
      game.state = await verifyInitialGame(body.initial);
      game.initialState = game.state;
    } catch (error) {
      game.status = "invalid";
      game.issue = `Invalid initial game: ${error.message}`;
      continue;
    }
    if (request.author === owner && delivery.get(request.id) !== "sent") {
      game.status = "not-sent";
      game.issue = "The invitation has not been confirmed by both recipients.";
      continue;
    }
    const responses = all.filter(message => message.type === "game-response"
      && message.author === request.recipient && message.recipient === request.author
      && message.body?.requestId === request.id && message.body?.gameId === game.id
      && message.body?.initialHash === body.initial.hash && ["accept", "decline"].includes(message.body?.decision));
    if (responses.length > 1) {
      game.status = "conflict";
      game.issue = "This invitation has multiple responses.";
      continue;
    }
    const response = responses[0];
    if (!response) continue;
    if (response.author === owner && delivery.get(response.id) !== "sent") {
      game.status = "not-sent";
      game.issue = "The response has not been confirmed by both recipients.";
      continue;
    }
    if (response.body.decision === "decline") {
      game.status = "declined";
      continue;
    }
    game.head = response.id;
    game.acceptanceId = response.id;
    game.status = "active";
    const pending = all.filter(message => message.type === "turn"
      && message.body?.gameId === game.id && message.body?.requestId === request.id
      && message.body?.rules === RULES_VERSION && message.body?.dictionary === DICTIONARY_HASH
      && game.players.includes(message.author) && game.players.includes(message.recipient));
    const resignations = all.filter(message => message.type === "resign"
      && message.body?.gameId === game.id && message.body?.requestId === request.id
      && message.body?.rules === RULES_VERSION && message.body?.dictionary === DICTIONARY_HASH
      && game.players.includes(message.author) && game.players.includes(message.recipient));
    const used = new Set();
    const positions = [{ head: game.head, state: game.state, turns: 0 }];
    while (true) {
      const candidates = pending.filter(message => !used.has(message.id) && message.body?.previousId === game.head);
      if (!candidates.length) break;
      const verified = [];
      for (const turn of candidates) {
        if (turn.author !== game.players[game.state.currentPlayer]
          || turn.recipient !== game.players[1 - game.state.currentPlayer]
          || turn.body?.turnNumber !== game.state.turn) {
          game.status = "invalid";
          game.issue = "A turn has an unexpected player or number.";
          break;
        }
        try {
          verified.push({ turn, state: await verifyTurn(game.state, turn.body.turn, dictionary) });
        } catch (error) {
          game.status = "invalid";
          game.issue = `A turn could not be verified: ${error.message}`;
          break;
        }
      }
      if (game.status === "invalid") break;
      if (verified.length > 1) {
        game.status = "conflict";
        game.issue = "This game has conflicting turns. No branch was chosen.";
        break;
      }
      const { turn, state } = verified[0];
      game.state = state;
      game.head = turn.id;
      game.turns.push(turn);
      used.add(turn.id);
      positions.push({ head: game.head, state: game.state, turns: game.turns.length });
      if (turn.author === owner && delivery.get(turn.id) !== "sent") {
        game.status = "not-sent";
        game.issue = "Your turn has not been confirmed by both recipients.";
        break;
      }
      if (game.state.over) {
        game.status = "finished";
        break;
      }
    }
    // The earliest resignation ends the game at the position its author last saw, discarding any turn built on
    // it. A game that reached its normal end is final, so a late resignation can never rewrite its result.
    let resigned = false;
    const normalEnd = positions.at(-1).state.over;
    for (const position of normalEnd ? [] : positions) {
      const resigning = resignations.filter(message => message.body.previousId === position.head
        && message.body.turnNumber === position.state.turn);
      if (!resigning.length) continue;
      const players = game.players.filter(key => resigning.some(message => message.author === key));
      const names = players.map(key => position.state.players[game.players.indexOf(key)].name);
      game.resignation = { players, ids: resigning.map(message => message.id).sort() };
      game.state = { ...position.state, over: true,
        lastMove: players.length > 1 ? "Both players resigned." : `${names[0]} resigned.` };
      game.turns = game.turns.slice(0, position.turns);
      game.head = game.resignation.ids[0];
      game.status = "finished";
      game.issue = "";
      resigned = true;
      const own = resigning.find(message => message.author === owner);
      if (own && delivery.get(own.id) !== "sent") {
        game.status = "not-sent";
        game.issue = "Your resignation has not been confirmed by both recipients.";
      }
      break;
    }
    const unknownResignation = resignations.some(message => !positions.some(position => position.head === message.body.previousId));
    if (!resigned && ((["active", "finished"].includes(game.status) && pending.some(turn => !used.has(turn.id)))
      || (game.status === "active" && unknownResignation))) {
      game.status = "incomplete";
      game.issue = "Some game history is missing or does not follow the accepted turn.";
    }
  }
  return games;
}
