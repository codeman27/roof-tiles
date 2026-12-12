import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMessage, openMessage } from "./messaging.mjs";
import { createTurn, RULES_VERSION } from "./turns.mjs";
import { deriveGames, DICTIONARY_HASH, hashDictionary, makeGameRequest } from "./game-history.mjs";

const dictionary = new Set(["AT", "CAT"]);
function send(secret, recipient, type, body) {
  const message = createMessage(secret, getPublicKey(recipient), type, body);
  return openMessage(message.wrappers.recipient, recipient);
}
async function setup() {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const body = await makeGameRequest("Alice", "Bob");
  const request = send(alice, bob, "game-request", body);
  const response = send(bob, alice, "game-response", {
    gameId: body.gameId, requestId: request.id, initialHash: body.initial.hash, decision: "accept"
  });
  return { alice, bob, body, request, response };
}
function derive(messages, owner, peer, delivery) {
  return deriveGames(messages, getPublicKey(owner), new Set([getPublicKey(peer)]), dictionary, delivery, DICTIONARY_HASH);
}

test("the pinned dictionary hash matches the game dictionary", async () => {
  assert.equal(await hashDictionary(await readFile(new URL("./data/words.txt", import.meta.url), "utf8")), DICTIONARY_HASH);
});

test("games wait for a valid acceptance and keep separate ids for the same friend", async () => {
  const { alice, bob, request, response } = await setup();
  const delivery = new Map([[request.id, "sent"]]);
  assert.equal((await derive([request], alice, bob, delivery))[0].status, "pending");
  const active = (await derive([response, request], alice, bob, delivery))[0];
  assert.equal(active.status, "active");
  assert.equal(active.head, response.id);
  const another = send(alice, bob, "game-request", await makeGameRequest("Alice", "Bob"));
  const games = await derive([request, response, another], bob, alice, new Map([[response.id, "sent"]]));
  assert.equal(games.length, 2);
  assert.notEqual(games[0].id, games[1].id);
  assert.deepEqual(new Set(games.map(game => game.status)), new Set(["active", "pending"]));
});

test("verified turns advance in order and conflicting valid turns freeze the game", async () => {
  const { alice, bob, body, request, response } = await setup();
  const first = await createTurn(body.initial.state, { fresh: false, action: "pass" }, dictionary);
  const turnBody = { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION,
    dictionary: DICTIONARY_HASH, previousId: response.id, turnNumber: 1, turn: first };
  const turn = send(alice, bob, "turn", turnBody);
  const delivery = new Map([[request.id, "sent"], [turn.id, "sent"]]);
  const active = (await derive([turn, request, response], alice, bob, delivery))[0];
  assert.equal(active.state.turn, 2);
  assert.equal(active.status, "active");
  const fork = send(alice, bob, "turn", turnBody);
  const conflicting = (await derive([request, response, turn, fork], alice, bob, delivery))[0];
  assert.equal(conflicting.status, "conflict");
  assert.equal(conflicting.state.turn, 1);
});

test("missing, altered and undelivered turns are not treated as complete", async () => {
  const { alice, bob, body, request, response } = await setup();
  const first = await createTurn(body.initial.state, { fresh: false, action: "pass" }, dictionary);
  const turnBody = { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION,
    dictionary: DICTIONARY_HASH, previousId: response.id, turnNumber: 1, turn: first };
  const turn = send(alice, bob, "turn", turnBody);
  const delivery = new Map([[request.id, "sent"]]);
  assert.equal((await derive([request, response, turn], alice, bob, delivery))[0].status, "not-sent");
  const altered = structuredClone(turnBody);
  altered.turn.state.players[0].score++;
  const invalid = send(alice, bob, "turn", altered);
  assert.equal((await derive([request, response, invalid], alice, bob, delivery))[0].status, "invalid");
  const second = await createTurn(first.state, { fresh: false, action: "pass" }, dictionary);
  const orphan = send(bob, alice, "turn", { ...turnBody, previousId: turn.id, turnNumber: 2, turn: second });
  assert.equal((await derive([request, response, orphan], alice, bob, delivery))[0].status, "incomplete");
});
