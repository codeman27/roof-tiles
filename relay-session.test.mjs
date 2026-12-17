import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { PROFILE_RELAYS } from "./identity.mjs";
import { createMessage } from "./messaging.mjs";
import { RelaySession } from "./relay-session.mjs";

class FakeSocket {
  static latest;
  readyState = 0;
  handlers = new Map();
  sent = [];
  constructor() { FakeSocket.latest = this; }
  addEventListener(type, handler) { this.handlers.set(type, handler); }
  emit(type, value = {}) { this.handlers.get(type)?.(value); }
  open() { this.readyState = 1; this.emit("open"); }
  message(value) { this.emit("message", { data: JSON.stringify(value) }); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.emit("close"); }
}

test("inbox reports ready only after EOSE and incoming data is saved", async () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const wrapped = createMessage(alice, getPublicKey(bob), "friend-request", {}).wrappers.recipient;
  const statuses = [];
  let release;
  const received = [];
  const session = new RelaySession(PROFILE_RELAYS[0], getPublicKey(bob), {
    WebSocketImpl: FakeSocket,
    onStatus: status => statuses.push(status.state),
    onEvent: async event => { received.push(event.id); await new Promise(resolve => { release = resolve; }); }
  });
  session.start();
  const socket = FakeSocket.latest;
  socket.open();
  try {
    assert.deepEqual(socket.sent[0], ["REQ", "roof-tiles-inbox", { kinds: [1059], "#p": [getPublicKey(bob)], limit: 200 }]);
    socket.message(["EVENT", "roof-tiles-inbox", wrapped]);
    socket.message(["EVENT", "roof-tiles-inbox", wrapped]);
    socket.message(["EOSE", "roof-tiles-inbox"]);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(received, [wrapped.id]);
    assert.equal(statuses.includes("ready"), false);
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(statuses.at(-1), "ready");
  } finally {
    session.stop();
  }
});

test("distinguishes historical messages from new live messages", async () => {
  const alice = generateSecretKey();
  const bob = getPublicKey(generateSecretKey());
  const historical = createMessage(alice, bob, "friend-request", {}).wrappers.recipient;
  const live = createMessage(alice, bob, "friend-request", {}).wrappers.recipient;
  const received = [];
  const session = new RelaySession(PROFILE_RELAYS[0], bob, {
    WebSocketImpl: FakeSocket, onStatus: () => {},
    onEvent: async (event, metadata) => received.push([event.id, metadata.live])
  });
  session.start();
  const socket = FakeSocket.latest;
  socket.open();
  try {
    socket.message(["EVENT", "roof-tiles-inbox", historical]);
    socket.message(["EOSE", "roof-tiles-inbox"]);
    socket.message(["EVENT", "roof-tiles-inbox", live]);
    await session.processing;
    assert.deepEqual(received, [[historical.id, false], [live.id, true]]);
  } finally {
    session.stop();
  }
});

test("publishes on the same connection and confirms duplicate acknowledgements", async () => {
  const alice = generateSecretKey();
  const bob = getPublicKey(generateSecretKey());
  const event = createMessage(alice, bob, "friend-request", {}).wrappers.recipient;
  const session = new RelaySession(PROFILE_RELAYS[0], bob, {
    WebSocketImpl: FakeSocket, onStatus: () => {}, onEvent: async () => {}
  });
  session.start();
  const socket = FakeSocket.latest;
  socket.open();
  try {
    const sent = session.publish(event);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(socket.sent.at(-1)[0], "EVENT");
    assert.equal(socket.sent.at(-1)[1].id, event.id);
    socket.message(["OK", event.id, false, "duplicate: already stored"]);
    assert.deepEqual(socket.sent.at(-1), ["REQ", `verify-${event.id}`, { ids: [event.id], kinds: [1059] }]);
    socket.message(["EVENT", `verify-${event.id}`, event]);
    socket.message(["EOSE", `verify-${event.id}`]);
    assert.equal(await sent, true);

    const rejected = session.publish(event);
    await new Promise(resolve => setTimeout(resolve, 0));
    socket.message(["OK", event.id, false, "blocked: denied"]);
    await assert.rejects(rejected, /denied/);
  } finally {
    session.stop();
  }
});

test("incomplete or rejected subscriptions never report ready", async () => {
  const statuses = [];
  const session = new RelaySession(PROFILE_RELAYS[0], getPublicKey(generateSecretKey()), {
    WebSocketImpl: FakeSocket, timeoutMs: 20,
    onStatus: status => statuses.push(status.state), onEvent: async () => {}
  });
  session.start();
  const socket = FakeSocket.latest;
  socket.open();
  try {
    socket.message(["CLOSED", "roof-tiles-inbox", "restricted"]);
    socket.message(["EOSE", "roof-tiles-inbox"]);
    assert.equal(statuses.includes("ready"), false);
    assert.equal(statuses.at(-1), "error");
  } finally {
    session.stop();
  }
});
