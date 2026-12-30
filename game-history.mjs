import { createInitialGame, HARDCORE_RULES_VERSION, RULES_VERSION, supportsRules, verifyInitialGame, verifyTurn } from "./turns.mjs";

// New games use this word list. Every game keeps the list named in its invitation, so when words.txt changes,
// archive the previous file and add it to DICTIONARY_FILES. Never edit or remove an archived list.
export const DICTIONARY_HASH = "c86e499c458298fe3a92607225b9b9f77eb76204f0945d836bff35391dd7963d";
export const DICTIONARY_FILES = new Map([
  ["f92fa576bcaeee0368fe7212d05e1998543ee898999db200f68d0bd12f43b025", "data/words-v1.txt"],
  [DICTIONARY_HASH, "data/words.txt"]
]);
const KEY = /^[0-9a-f]{64}$/;
const GAME_ID = /^[0-9a-f]{32}$/;

function addressedToOtherPlayers(message, players) {
  const recipients = message.recipients ?? [message.recipient];
  const expected = players.filter(key => key !== message.author);
  return recipients.length === expected.length && expected.every(key => recipients.includes(key));
}

export async function hashDictionary(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function makeGameRequest(names, { hardcore = false } = {}) {
  if (names.length < 2 || names.length > 4) throw new Error("Choose one to three friends for a game.");
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const sayings = [
    `${names[0]} would like to have a word with you`,
    "Let’s tile one on!",
    "Hope you’re feeling word-erful.",
    "This could be a real letter-opener.",
    "Ready to spell it like it is?",
    "We’re about to have a tile of fun.",
    "No need to take it for granite—just bring your best words.",
    "Let’s make some cross words."
  ];
  const random = new Uint32Array(sayings.length);
  crypto.getRandomValues(random);
  const extraCount = random[0] % 4;
  const extras = sayings.slice(1);
  for (let index = extras.length - 1; index > 0; index--) {
    const other = random[extras.length - index] % (index + 1);
    [extras[index], extras[other]] = [extras[other], extras[index]];
  }
  const rules = hardcore ? HARDCORE_RULES_VERSION : RULES_VERSION;
  return {
    gameId: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""),
    rules,
    dictionary: DICTIONARY_HASH,
    initial: await createInitialGame(names, rules),
    sayings: [sayings[0], ...extras.slice(0, extraCount)]
  };
}

export async function deriveGames(messages, owner, friendKeys, dictionaries, delivery = new Map()) {
  if (!KEY.test(owner) || !Array.isArray(messages) || !(friendKeys instanceof Set) || !(dictionaries instanceof Map)) {
    throw new Error("Invalid game history.");
  }
  const unique = new Map();
  for (const message of messages) {
    if (!message || !KEY.test(message.id) || !KEY.test(message.author) || !KEY.test(message.recipient)
      || message.author === message.recipient
      || (message.author !== owner && !(message.recipients ?? [message.recipient]).includes(owner))) continue;
    if (!unique.has(message.id)) unique.set(message.id, message);
  }
  const all = [...unique.values()];
  const requests = all.filter(message => message.type === "game-request" && GAME_ID.test(message.body?.gameId));
  const gameCounts = new Map();
  for (const request of requests) gameCounts.set(request.body.gameId, (gameCounts.get(request.body.gameId) ?? 0) + 1);
  const games = [];
  for (const request of requests) {
    const body = request.body;
    const players = [request.author, ...(request.recipients ?? [request.recipient])];
    const peers = players.filter(key => key !== owner);
    const peer = peers[0];
    const game = {
      id: body.gameId, requestId: request.id, rules: body.rules, dictionary: body.dictionary, peer, players,
      status: "pending", state: null, initialState: null, acceptanceId: null, head: null,
      turns: [], responses: [], sayings: body.sayings, canRespond: false, issue: ""
    };
    games.push(game);
    if (gameCounts.get(body.gameId) > 1) {
      game.status = "conflict";
      game.issue = "Multiple invitations use this game ID.";
      continue;
    }
    if (players.length < 2 || players.length > 4 || new Set(players).size !== players.length
      || players.some(key => !KEY.test(key)) || !players.includes(owner)) {
      game.status = "invalid";
      game.issue = "The invitation has an invalid player list.";
      continue;
    }
    if ((request.author === owner && peers.some(key => !friendKeys.has(key)))
      || (request.author !== owner && !friendKeys.has(request.author))) {
      game.status = "incomplete";
      game.issue = "This game’s friendship is missing or unconfirmed.";
      continue;
    }
    if (body.sayings !== undefined && (!Array.isArray(body.sayings) || body.sayings.length < 1 || body.sayings.length > 4
      || !body.sayings.every(saying => typeof saying === "string" && saying.length > 0 && saying.length <= 120)
      || body.sayings[0] !== `${body.initial?.names?.[0]} would like to have a word with you`)) {
      game.status = "invalid";
      game.issue = "This invitation has invalid game sayings.";
      continue;
    }
    if (!supportsRules(body.rules) || !DICTIONARY_FILES.has(body.dictionary)) {
      game.status = "incompatible";
      game.issue = "This game uses a different rules or dictionary version.";
      continue;
    }
    const dictionary = dictionaries.get(body.dictionary);
    if (!dictionary || typeof dictionary.has !== "function") {
      game.status = "incomplete";
      game.issue = "The game dictionary is not ready.";
      continue;
    }
    try {
      game.state = await verifyInitialGame(body.initial, body.rules);
      game.initialState = game.state;
      if (game.state.players.length !== players.length) {
        throw new Error("The initial board does not match the invited players.");
      }
    } catch (error) {
      game.status = "invalid";
      game.issue = `Invalid initial game: ${error.message}`;
      continue;
    }
    if (request.author === owner && delivery.get(request.id) !== "sent") {
      game.status = "not-sent";
      game.issue = "The invitation has not been confirmed by every invitee.";
      continue;
    }
    const responses = all.filter(message => message.type === "game-response"
      && players.includes(message.author) && message.author !== request.author
      && message.body?.requestId === request.id && message.body?.gameId === game.id
      && message.body?.initialHash === body.initial.hash && ["accept", "decline"].includes(message.body?.decision)
      && addressedToOtherPlayers(message, players));
    const byPlayer = new Map();
    for (const response of responses) {
      const entries = byPlayer.get(response.author) ?? [];
      entries.push(response);
      byPlayer.set(response.author, entries);
    }
    game.responses = responses.map(response => ({ id: response.id, author: response.author, decision: response.body.decision }));
    game.canRespond = request.author !== owner && !byPlayer.has(owner);
    if (responses.some(response => response.author === owner && delivery.get(response.id) !== "sent")) {
      game.status = "not-sent";
      game.issue = "The response has not been confirmed by every player.";
      continue;
    }
    if ([...byPlayer.values()].some(entries => entries.length > 1)) {
      game.status = "conflict";
      game.issue = "A player has responded to this invitation more than once.";
      continue;
    }
    if (responses.some(response => response.body.decision === "decline")) {
      game.status = "declined";
      continue;
    }
    const expectedAccepts = players.length - 1;
    if (responses.length < expectedAccepts) continue;
    game.head = responses.map(response => response.id).sort().at(-1);
    game.acceptanceId = game.head;
    game.status = "active";
    const pending = all.filter(message => message.type === "turn"
      && message.body?.gameId === game.id && message.body?.requestId === request.id
      && message.body?.rules === body.rules && message.body?.dictionary === body.dictionary
      && game.players.includes(message.author) && addressedToOtherPlayers(message, game.players));
    const resignations = all.filter(message => message.type === "resign"
      && message.body?.gameId === game.id && message.body?.requestId === request.id
      && message.body?.rules === body.rules && message.body?.dictionary === body.dictionary
      && game.players.includes(message.author) && addressedToOtherPlayers(message, game.players));
    const used = new Set();
    const positions = [{ head: game.head, state: game.state, turns: 0 }];
    while (true) {
      const candidates = pending.filter(message => !used.has(message.id) && message.body?.previousId === game.head);
      if (!candidates.length) break;
      const verified = [];
      for (const turn of candidates) {
        if (turn.author !== game.players[game.state.currentPlayer]
          || !addressedToOtherPlayers(turn, game.players)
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
        game.issue = "Your turn has not been confirmed by every player.";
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
        lastMove: players.length > 1 ? "Several players resigned." : `${names[0]} resigned.` };
      game.turns = game.turns.slice(0, position.turns);
      game.head = game.resignation.ids[0];
      game.status = "finished";
      game.issue = "";
      resigned = true;
      const own = resigning.find(message => message.author === owner);
      if (own && delivery.get(own.id) !== "sent") {
        game.status = "not-sent";
        game.issue = "Your resignation has not been confirmed by every player.";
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
