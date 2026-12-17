import assert from "node:assert/strict";
import test from "node:test";
import { getPublicKey } from "nostr-tools/pure";
import { registerProfile } from "./identity.mjs";
import { FriendService } from "./friend-service.mjs";
import { createMessage, privateKeyBytes } from "./messaging.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
const locks = { request: async (name, options, action) => (action ?? options)({ name }) };

class FakeSession {
  static sessions = [];
  constructor(url, pubkey, { onEvent, onStatus }) {
    Object.assign(this, { url, pubkey, onEvent, onStatus, online: true });
    FakeSession.sessions.push(this);
  }
  start() { this.onStatus({ state: "ready" }); }
  stop() {}
  async publish(event) {
    if (!this.online) throw new Error("offline");
    const recipient = event.tags.find(tag => tag[0] === "p")[1];
    for (const session of FakeSession.sessions) {
      if (session.url === this.url && session.pubkey === recipient) await session.onEvent(event, { live: true });
    }
    return true;
  }
}

async function player(name, suffix, onMessage) {
  const storage = memoryStorage();
  const profile = await registerProfile(name, {
    storage, locks, suffix: () => suffix, query: async () => false, publish: async () => true
  });
  const service = new FriendService(profile, { storage, locks, Session: FakeSession, onChange: () => {}, onMessage });
  service.start();
  return { profile, service, pubkey: profile.event.pubkey, name, code: profile.code };
}

test("only new live messages are sent to the notification callback", async () => {
  FakeSession.sessions = [];
  const received = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678", message => received.push(message.id));
  const historical = createMessage(privateKeyBytes(alice.profile.secret), bob.pubkey, "friend-request", {}).wrappers.recipient;
  await [...bob.service.sessions.values()][0].onEvent(historical, { live: false });
  assert.deepEqual(received, []);
  await alice.service.requestFriend(bob);
  assert.equal(received.length, 1);
});

test("friend requests and acceptances survive reload and deduplicate relay copies", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.service.requestFriend(bob);
  assert.equal(alice.service.state().requests[0].delivery, "sent");
  const incoming = bob.service.state().requests[0];
  assert.equal(incoming.outgoing, false);
  assert.equal(incoming.person.name, "Alice");
  await bob.service.respond(incoming.id, "accept");
  assert.equal(alice.service.state().friends[0].pubkey, bob.pubkey);
  assert.equal(bob.service.state().friends[0].pubkey, alice.pubkey);
  assert.equal(alice.service.state().friends.length, 1);
  await assert.rejects(alice.service.requestFriend(bob), /already friends/);
  const reloaded = new FriendService(bob.profile, {
    storage: bob.service.storage, locks, Session: FakeSession, onChange: () => {}
  });
  assert.equal(reloaded.state().friends[0].pubkey, alice.pubkey);
});

test("failed sends stay visibly unsent and a retry does not create another request", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  for (const session of alice.service.sessions.values()) session.online = false;
  const result = await alice.service.requestFriend(bob);
  assert.equal(result.errors.length, 4);
  assert.equal(alice.service.state().requests[0].delivery, "not-sent");
  assert.equal(bob.service.state().requests.length, 0);
  for (const session of alice.service.sessions.values()) session.online = true;
  await alice.service.retry(result.item.id);
  assert.equal(alice.service.state().requests[0].delivery, "sent");
  assert.equal(bob.service.state().requests.length, 1);
});

test("acceptance is not applied locally before both recovery and recipient acceptance", async () => {
  FakeSession.sessions = [];
  const alice = await player("Alice", "1234");
  const bob = await player("Bob", "5678");
  await alice.service.requestFriend(bob);
  const incoming = bob.service.state().requests[0];
  for (const session of bob.service.sessions.values()) {
    const publish = session.publish.bind(session);
    session.publish = event => {
      if (event.tags.some(tag => tag[0] === "p" && tag[1] === bob.pubkey)) throw new Error("recovery offline");
      return publish(event);
    };
  }
  const result = await bob.service.respond(incoming.id, "accept");
  assert.equal(result.errors.length, 2);
  assert.equal(bob.service.state().friends.length, 0);
  assert.equal(bob.service.state().requests[0].responsePending, true);
  assert.equal(alice.service.state().friends[0].pubkey, bob.pubkey);
});
