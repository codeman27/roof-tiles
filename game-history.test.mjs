import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMessage, openMessage } from "./messaging.mjs";
import { createInitialGame, createTurn, RULES_VERSION, stateHash } from "./turns.mjs";
import { deriveGames, DICTIONARY_FILES, DICTIONARY_HASH, hashDictionary, makeGameRequest } from "./game-history.mjs";

const dictionary = new Set(["AT", "CAT"]);
const ORIGINAL_DICTIONARY = "f92fa576bcaeee0368fe7212d05e1998543ee898999db200f68d0bd12f43b025";
async function playableStart(letters) {
  while (true) {
    const initial = await createInitialGame(["Alice", "Bob"]);
    if ([...letters].every(letter => initial.state.players[0].rack.includes(letter))) return initial;
  }
}
function send(secret, recipient, type, body) {
  const message = createMessage(secret, getPublicKey(recipient), type, body);
  return openMessage(message.wrappers.recipient, recipient);
}
async function setup() {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const body = await makeGameRequest(["Alice", "Bob"]);
  const request = send(alice, bob, "game-request", body);
  const response = send(bob, alice, "game-response", {
    gameId: body.gameId, requestId: request.id, initialHash: body.initial.hash, decision: "accept"
  });
  return { alice, bob, body, request, response };
}
function derive(messages, owner, peer, delivery, dictionaries = new Map([[DICTIONARY_HASH, dictionary]])) {
  return deriveGames(messages, getPublicKey(owner), new Set([getPublicKey(peer)]), dictionaries, delivery);
}

test("every released word list is still bundled unchanged", async () => {
  assert.equal(DICTIONARY_FILES.get(DICTIONARY_HASH), "data/words.txt");
  assert.ok(DICTIONARY_FILES.has(ORIGINAL_DICTIONARY));
  const worker = await readFile(new URL("./sw.js", import.meta.url), "utf8");
  for (const [hash, file] of DICTIONARY_FILES) {
    assert.equal(await hashDictionary(await readFile(new URL(file, import.meta.url), "utf8")), hash, file);
    assert.ok(worker.includes(`"./${file}"`), `${file} must be available offline`);
  }
});

test("a game keeps the word list it started with", async () => {
  const { alice, bob, body } = await setup();
  assert.equal(body.dictionary, DICTIONARY_HASH);
  const original = new Set(["KM"]);
  const dictionaries = new Map([[ORIGINAL_DICTIONARY, original], [DICTIONARY_HASH, dictionary]]);
  const initial = await playableStart("KM");
  const { state } = initial;
  const placements = [..."KM"].map((letter, offset) => ({
    index: 112 + offset, rackIndex: state.players[0].rack.indexOf(letter), letter
  }));
  const turn = await createTurn(state, { fresh: false, action: "play", placements }, original);
  const play = async (list, turnList = list) => {
    const request = send(alice, bob, "game-request", { ...body, initial, dictionary: list });
    const response = send(bob, alice, "game-response", {
      gameId: body.gameId, requestId: request.id, initialHash: initial.hash, decision: "accept"
    });
    const move = send(alice, bob, "turn", { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION,
      dictionary: turnList, previousId: response.id, turnNumber: 1, turn });
    return (await derive([request, response, move], bob, alice, new Map([[response.id, "sent"]]), dictionaries))[0];
  };
  const old = await play(ORIGINAL_DICTIONARY);
  assert.deepEqual([old.status, old.issue, old.dictionary, old.state.turn], ["active", "", ORIGINAL_DICTIONARY, 2]);
  const current = await play(DICTIONARY_HASH);
  assert.equal(current.status, "invalid");
  assert.match(current.issue, /KM/);
  assert.equal((await play(ORIGINAL_DICTIONARY, DICTIONARY_HASH)).state.turn, 1);
  assert.equal((await play("0".repeat(64))).status, "incompatible");
});

test("game requests include the required wordplay and support four players", async () => {
  const request = await makeGameRequest(["Alice", "Bob", "Cara", "Dev"]);
  assert.deepEqual(request.initial.names, ["Alice", "Bob", "Cara", "Dev"]);
  assert.ok(request.sayings.length >= 1 && request.sayings.length <= 4);
  assert.ok(request.sayings.includes("Alice would like to have a word with you"));
  await assert.rejects(makeGameRequest(["Alice", "Bob", "Cara", "Dev", "Eve"]), /one to three friends/);
});

test("games wait for a valid acceptance and keep separate ids for the same friend", async () => {
  const { alice, bob, request, response } = await setup();
  const delivery = new Map([[request.id, "sent"]]);
  assert.equal((await derive([request], alice, bob, delivery))[0].status, "pending");
  const active = (await derive([response, request], alice, bob, delivery))[0];
  assert.equal(active.status, "active");
  assert.equal(active.head, response.id);
  const another = send(alice, bob, "game-request", await makeGameRequest(["Alice", "Bob"]));
  const games = await derive([request, response, another], bob, alice, new Map([[response.id, "sent"]]));
  assert.equal(games.length, 2);
  assert.notEqual(games[0].id, games[1].id);
  assert.deepEqual(new Set(games.map(game => game.status)), new Set(["active", "pending"]));
});

test("games started under the previous rules stay playable with their original scoring", async () => {
  const rules = "roof-tiles-rules-v1";
  const { alice, bob, body } = await setup();
  const { rules: _, ...state } = body.initial.state;
  const initial = { ...body.initial, state, hash: await stateHash(state) };
  const request = send(alice, bob, "game-request", { ...body, rules, initial });
  const response = send(bob, alice, "game-response", {
    gameId: body.gameId, requestId: request.id, initialHash: initial.hash, decision: "accept"
  });
  const turn = send(alice, bob, "turn", { gameId: body.gameId, requestId: request.id, rules, dictionary: DICTIONARY_HASH,
    previousId: response.id, turnNumber: 1, turn: await createTurn(state, { fresh: false, action: "pass" }, dictionary) });
  const delivery = new Map([[request.id, "sent"], [turn.id, "sent"]]);
  const game = (await derive([request, response, turn], alice, bob, delivery))[0];
  assert.deepEqual([game.status, game.rules, game.state.turn, game.state.rules], ["active", rules, 2, undefined]);
  const relabeled = send(alice, bob, "game-request", { ...body, initial });
  assert.equal((await derive([relabeled], alice, bob, new Map([[relabeled.id, "sent"]])))[0].status, "invalid");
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

test("a resignation ends the game for either player, ahead of a turn sent at the same time", async () => {
  const { alice, bob, body, request, response } = await setup();
  const first = await createTurn(body.initial.state, { fresh: false, action: "pass" }, dictionary);
  const base = { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION, dictionary: DICTIONARY_HASH };
  const turn = send(alice, bob, "turn", { ...base, previousId: response.id, turnNumber: 1, turn: first });
  const resign = send(alice, bob, "resign", { ...base, previousId: turn.id, turnNumber: 2 });
  const second = await createTurn(first.state, { fresh: false, action: "pass" }, dictionary);
  const concurrent = send(bob, alice, "turn", { ...base, previousId: turn.id, turnNumber: 2, turn: second });
  const messages = [request, response, turn, resign, concurrent];

  const forBob = (await derive(messages, bob, alice, new Map([[response.id, "sent"], [concurrent.id, "sent"]])))[0];
  assert.equal(forBob.status, "finished");
  assert.deepEqual(forBob.resignation.players, [getPublicKey(alice)]);
  assert.equal(forBob.state.over, true);
  assert.equal(forBob.state.turn, 2);
  assert.equal(forBob.head, resign.id);

  const sent = new Map([[request.id, "sent"], [turn.id, "sent"], [resign.id, "sent"]]);
  assert.equal((await derive(messages, alice, bob, sent))[0].status, "finished");
  const unsent = (await derive(messages, alice, bob, new Map([[request.id, "sent"], [turn.id, "sent"]])))[0];
  assert.equal(unsent.status, "not-sent");
  assert.ok(unsent.resignation);

  const orphan = send(alice, bob, "resign", { ...base, previousId: "f".repeat(64), turnNumber: 5 });
  assert.equal((await derive([request, response, orphan], bob, alice, new Map([[response.id, "sent"]])))[0].status, "incomplete");
  const wrongTurn = send(bob, alice, "resign", { ...base, previousId: response.id, turnNumber: 3 });
  assert.equal((await derive([request, response, wrongTurn], bob, alice, new Map([[response.id, "sent"], [wrongTurn.id, "sent"]])))[0].status, "active");
});

test("a late or stale resignation never rewrites a game", async () => {
  const { alice, bob, body, request, response } = await setup();
  const base = { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION, dictionary: DICTIONARY_HASH };
  const messages = [request, response];
  let previousId = response.id;
  let state = body.initial.state;
  const heads = [];
  for (let turnNumber = 1; turnNumber <= 6; turnNumber++) {
    const turn = await createTurn(state, { fresh: false, action: "pass" }, dictionary);
    heads.push({ previousId, turnNumber });
    const message = send(turnNumber % 2 ? alice : bob, turnNumber % 2 ? bob : alice, "turn",
      { ...base, previousId, turnNumber, turn });
    messages.push(message);
    previousId = message.id;
    state = turn.state;
  }
  const sent = new Map(messages.map(message => [message.id, "sent"]));
  const finished = (await derive(messages, bob, alice, sent))[0];
  assert.equal(finished.status, "finished");
  assert.equal(finished.resignation, undefined);

  const raceFinalTurn = send(alice, bob, "resign", { ...base, ...heads[5] });
  const lateAfterPlaying = send(alice, bob, "resign", { ...base, ...heads[1] });
  const afterEnd = send(alice, bob, "resign", { ...base, previousId, turnNumber: 7 });
  for (const resign of [raceFinalTurn, lateAfterPlaying, afterEnd]) {
    const game = (await derive([...messages, resign], bob, alice, sent))[0];
    assert.equal(game.status, "finished");
    assert.equal(game.resignation, undefined);
    assert.equal(game.turns.length, 6);
  }
});

test("the earliest resignation is final even if play continues afterward", async () => {
  const { alice, bob, body, request, response } = await setup();
  const base = { gameId: body.gameId, requestId: request.id, rules: RULES_VERSION, dictionary: DICTIONARY_HASH };
  const first = await createTurn(body.initial.state, { fresh: false, action: "pass" }, dictionary);
  const turn = send(alice, bob, "turn", { ...base, previousId: response.id, turnNumber: 1, turn: first });
  const bobResigns = send(bob, alice, "resign", { ...base, previousId: response.id, turnNumber: 1 });
  const second = await createTurn(first.state, { fresh: false, action: "pass" }, dictionary);
  const retraction = send(bob, alice, "turn", { ...base, previousId: turn.id, turnNumber: 2, turn: second });
  const aliceResigns = send(alice, bob, "resign", { ...base, previousId: retraction.id, turnNumber: 3 });
  const messages = [request, response, turn, bobResigns, retraction, aliceResigns];
  for (const [owner, peer] of [[alice, bob], [bob, alice]]) {
    const game = (await derive(messages, owner, peer, new Map(messages.map(message => [message.id, "sent"]))))[0];
    assert.equal(game.status, "finished");
    assert.deepEqual(game.resignation.players, [getPublicKey(bob)]);
    assert.equal(game.turns.length, 0);
    assert.equal(game.state.turn, 1);
  }
});
