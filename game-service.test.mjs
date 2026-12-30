import assert from "node:assert/strict";
import test from "node:test";
import { registerProfile } from "./identity.mjs";
import { FriendService } from "./friend-service.mjs";
import { GameService } from "./game-service.mjs";
import { DICTIONARY_FILES, DICTIONARY_HASH, makeGameRequest } from "./game-history.mjs";
import { queueMessage } from "./outbox.mjs";
import { aggregateStats, summarizeGame } from "./stats.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
const locks = { request: async (name, options, action) => (action ?? options)({ name }) };
class FakeSession {
  static sessions = [];
  constructor(url, pubkey, { onEvent, onStatus }) {
    Object.assign(this, { url, pubkey, onEvent, onStatus });
    FakeSession.sessions.push(this);
  }
  start() { this.onStatus({ state: "ready" }); }
  stop() {}
  async publish(event) {
    const recipient = event.tags.find(tag => tag[0] === "p")[1];
    for (const session of FakeSession.sessions) {
      if (session.url === this.url && session.pubkey === recipient) await session.onEvent(event);
    }
    return true;
  }
}
const allLists = words => new Map([...DICTIONARY_FILES.keys()].map(hash => [hash, words]));
async function player(name, suffix) {
  const storage = memoryStorage();
  const profile = await registerProfile(name, {
    storage, locks, suffix: () => suffix, query: async () => false, publish: async () => true
  });
  const friends = new FriendService(profile, { storage, locks, Session: FakeSession, onChange: () => {} });
  friends.start();
  const games = new GameService(friends, { dictionaries: allLists(new Set(["AT"])), onChange: () => {} });
  return { friends, games, pubkey: profile.event.pubkey, name, code: profile.code };
}

test("accepted friends can start multiple games and play only after acceptance", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  await alice.games.requestGame(bob.pubkey);
  const requests = (await bob.games.games()).games;
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0].id, requests[1].id);
  await assert.rejects(alice.games.commitTurn(requests[0].id, { fresh: false, action: "pass" }), /not ready/);
  await bob.games.respondGame(requests[0].id, "accept");
  await bob.games.respondGame(requests[1].id, "decline");
  const before = (await alice.games.games()).games;
  assert.deepEqual(new Set(before.map(game => game.status)), new Set(["active", "declined"]));
  await alice.games.commitTurn(requests[0].id, { fresh: false, action: "pass" });
  const after = (await bob.games.games()).games.find(game => game.id === requests[0].id);
  assert.equal(after.state.turn, 2);
  assert.equal(after.state.currentPlayer, 1);
  await assert.rejects(alice.games.commitTurn(requests[0].id, { fresh: false, action: "pass" }), /not ready/);
});

test("four-player invitations wait for every acceptance and share a broadcast turn history", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  const cara = await player("Cara", "9012");
  const dee = await player("Dee", "3456");
  for (const [from, to] of [[alice, bob], [alice, cara], [alice, dee]]) {
    await from.friends.requestFriend(to);
    await to.friends.respond(to.friends.state().requests[0].id, "accept");
  }

  await alice.games.requestGame([bob.pubkey, cara.pubkey, dee.pubkey]);
  const invitation = (await bob.games.games()).games[0];
  assert.deepEqual(invitation.players, [alice.pubkey, bob.pubkey, cara.pubkey, dee.pubkey]);
  assert.equal(invitation.sayings[0], "Alice would like to have a word with you");
  assert.equal(invitation.canRespond, true);
  await bob.games.respondGame(invitation.id, "accept");
  assert.equal((await alice.games.games()).games[0].status, "pending");
  const caraInvitation = (await cara.games.games()).games[0];
  assert.equal(caraInvitation.status, "pending");
  assert.equal(caraInvitation.canRespond, true);
  await cara.games.respondGame(invitation.id, "accept");
  assert.equal((await alice.games.games()).games[0].status, "pending");
  await dee.games.respondGame(invitation.id, "accept");

  const activeGames = await Promise.all([alice, bob, cara, dee].map(async person =>
    (await person.games.games()).games[0]));
  assert.ok(activeGames.every(game => game.status === "active"));
  assert.equal(new Set(activeGames.map(game => game.head)).size, 1);
  assert.deepEqual(activeGames[0].state.players.map(item => item.name), ["Alice", "Bob", "Cara", "Dee"]);

  const firstHead = activeGames[0].head;
  await alice.games.commitTurn(invitation.id, { fresh: false, action: "pass" }, { expectedHead: firstHead });
  const afterAlice = await Promise.all([alice, bob, cara, dee].map(async person =>
    (await person.games.games()).games[0]));
  assert.equal(new Set(afterAlice.map(game => game.head)).size, 1);
  assert.ok(afterAlice.every(game => game.state.currentPlayer === 1));
  await bob.games.commitTurn(invitation.id, { fresh: false, action: "pass" });
  await cara.games.commitTurn(invitation.id, { fresh: false, action: "pass" });
  await dee.games.commitTurn(invitation.id, { fresh: false, action: "pass" });
  const afterRound = (await alice.games.games()).games[0];
  assert.equal(afterRound.state.currentPlayer, 0);
  assert.equal(afterRound.state.turn, 5);
});

test("a turn cannot be committed without a completed catch-up", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  const game = (await bob.games.games()).games[0];
  await bob.games.respondGame(game.id, "accept");
  for (const url of alice.friends.statuses.keys()) alice.friends.statuses.set(url, { state: "offline" });
  await assert.rejects(alice.games.commitTurn(game.id, { fresh: false, action: "pass" }), /Check for game updates/);
  await assert.rejects(alice.games.freshTiles(game.id), /Check for game updates/);
});

test("a stale board cannot commit or consume fresh tiles against a newer turn", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  const invitation = (await bob.games.games()).games[0];
  await bob.games.respondGame(invitation.id, "accept");
  const first = (await alice.games.games()).games[0];
  await alice.games.commitTurn(first.id, { fresh: false, action: "pass" }, { expectedHead: first.head });
  await bob.games.commitTurn(first.id, { fresh: false, action: "pass" });
  await assert.rejects(alice.games.commitTurn(first.id, { fresh: false, action: "pass" },
    { expectedHead: first.head }), /game changed/);
  await assert.rejects(alice.games.freshTiles(first.id, { expectedHead: first.head }), /game changed/);
  assert.equal(await alice.games.currentDraft((await alice.games.games()).games[0]), null);
});

test("turns and resignations stay on the word list of an older game", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  const older = [...DICTIONARY_FILES.keys()].find(hash => hash !== DICTIONARY_HASH);
  const body = { ...await makeGameRequest(["Alice", "Bob"]), dictionary: older };
  const item = await queueMessage(alice.friends.secret, [bob.pubkey], "game-request", body,
    { storage: alice.friends.storage, locks });
  await alice.friends.retry(item.id);
  await bob.games.respondGame(body.gameId, "accept");
  await alice.games.commitTurn(body.gameId, { fresh: false, action: "pass" });
  const moved = (await bob.games.games()).games[0];
  assert.deepEqual([moved.status, moved.dictionary, moved.state.turn], ["active", older, 2]);
  await bob.games.resign(body.gameId);
  assert.equal((await alice.games.games()).games[0].status, "finished");
});

test("fresh tiles persist locally before publication and are reused by the committed turn", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  const game = (await bob.games.games()).games[0];
  await bob.games.respondGame(game.id, "accept");
  const before = (await bob.games.games()).games[0].state;
  const draft = await alice.games.freshTiles(game.id);
  assert.deepEqual((await bob.games.games()).games[0].state, before);
  const reloaded = new GameService(alice.friends, {
    dictionaries: allLists(new Set(["AT"])), onChange: () => {}
  });
  assert.deepEqual((await reloaded.currentDraft((await reloaded.games()).games[0])).draft, draft.draft);
  await assert.rejects(reloaded.commitTurn(game.id, { fresh: false, action: "pass" },
    { expectedDraftHash: null }), /changed in another tab/);
  await assert.rejects(reloaded.commitTurn(game.id, { fresh: true, action: "pass" }), /finish appearing/);
  await assert.rejects(reloaded.updateDrawProgress(game.id, 0, { expectedHead: "0".repeat(64) }), /changed in another tab/);
  await reloaded.updateDrawProgress(game.id, 0, { expectedHead: draft.parentId });
  await reloaded.commitTurn(game.id, { fresh: true, action: "pass" }, { expectedDraftHash: draft.draft.hash });
  const remote = (await bob.games.games()).games[0].state;
  assert.deepEqual(remote.players[0].rack, draft.draft.state.players[0].rack);
  assert.equal(remote.freshTilesRemaining[0], 2);
  assert.equal(await reloaded.currentDraft((await reloaded.games()).games[0]), null);
});

test("completed validated histories produce per-player statistics once", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  const everyPair = new Set();
  for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") everyPair.add(a + b);
  alice.games.dictionaries = allLists(everyPair);
  bob.games.dictionaries = allLists(everyPair);
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  const game = (await bob.games.games()).games[0];
  await bob.games.respondGame(game.id, "accept");
  const start = (await alice.games.games()).games[0].state;
  const indices = start.players[0].rack.map((tile, index) => tile === "?" ? -1 : index).filter(index => index >= 0);
  const placements = indices.slice(0, 2).map((rackIndex, offset) => ({
    index: 112 + offset, rackIndex, letter: start.players[0].rack[rackIndex]
  }));
  await alice.games.commitTurn(game.id, { fresh: false, action: "play", placements });
  for (let turn = 0; turn < 6; turn++) {
    await (turn % 2 ? alice : bob).games.commitTurn(game.id, { fresh: false, action: "pass" });
  }
  const completed = (await alice.games.games()).games[0];
  assert.equal(completed.status, "finished");
  const record = summarizeGame(completed, alice.pubkey);
  assert.equal(record.words.length, 1);
  assert.equal(record.words[0], placements.map(tile => tile.letter).join(""));
  assert.ok(record.bestPlay.score > 0);
  assert.equal(aggregateStats([record, record]).overall.played, 1);
});

test("a player can resign while waiting and the friend is told they won", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey);
  const game = (await bob.games.games()).games[0];
  await bob.games.respondGame(game.id, "accept");
  await assert.rejects(bob.games.resign(game.id, { expectedHead: "0".repeat(64) }), /changed/);
  await bob.games.resign(game.id);
  const won = (await alice.games.games()).games[0];
  assert.equal(won.status, "finished");
  assert.deepEqual(won.resignation.players, [bob.pubkey]);
  assert.equal(summarizeGame(won, alice.pubkey).resigned, "opponent");
  assert.equal(summarizeGame((await bob.games.games()).games[0], bob.pubkey).resigned, "self");
  await assert.rejects(alice.games.commitTurn(game.id, { fresh: false, action: "pass" }), /not ready/);
  await assert.rejects(alice.games.resign(game.id), /in progress/);
});

test("a Hardcore invitation carries the mode to every player and shares a skipped turn", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.friends.requestFriend(bob);
  await bob.friends.respond(bob.friends.state().requests[0].id, "accept");
  await alice.games.requestGame(bob.pubkey, { hardcore: true });
  await alice.games.requestGame(bob.pubkey);
  const invitations = (await bob.games.games()).games;
  assert.deepEqual(new Set(invitations.map(game => game.state.hardcore)), new Set([true, undefined]));
  for (const invitation of invitations) await bob.games.respondGame(invitation.id, "accept");
  const hardcore = invitations.find(game => game.state.hardcore);
  const normal = invitations.find(game => !game.state.hardcore);
  await assert.rejects(alice.games.commitTurn(normal.id, { fresh: false, action: "miss" }), /Hardcore/);
  await alice.games.commitTurn(hardcore.id, { fresh: false, action: "miss" });
  const after = (await bob.games.games()).games.find(game => game.id === hardcore.id);
  assert.deepEqual([after.status, after.state.currentPlayer, after.state.hardcore], ["active", 1, true]);
});
