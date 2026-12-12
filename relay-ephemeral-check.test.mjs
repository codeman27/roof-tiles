import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_RELAYS } from "./identity.mjs";
import { checkEphemeralRelay } from "./relay-ephemeral-check.mjs";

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

function start() {
  const result = checkEphemeralRelay(PROFILE_RELAYS[0], { WebSocketImpl: FakeSocket, timeoutMs: 100 });
  const socket = FakeSocket.latest;
  socket.open();
  assert.equal(socket.sent[0][2].kinds[0], 21059);
  socket.message(["EOSE", "live"]);
  const event = socket.sent[1][1];
  return { result, socket, event };
}

test("requires acceptance, live delivery and no immediately retained event", async () => {
  const { result, socket, event } = start();
  socket.message(["EOSE", "live"]);
  assert.equal(socket.sent.length, 2);
  socket.message(["EVENT", "live", event]);
  assert.equal(socket.sent.length, 2);
  socket.message(["OK", event.id, true, ""]);
  assert.deepEqual(socket.sent.at(-1), ["REQ", "retention", { ids: [event.id], kinds: [21059] }]);
  socket.message(["EOSE", "retention"]);
  await result;
  assert.equal(socket.readyState, 3);
});

test("rejects retained and rejected ephemeral events", async () => {
  const retained = start();
  retained.socket.message(["OK", retained.event.id, true, ""]);
  retained.socket.message(["EVENT", "live", retained.event]);
  retained.socket.message(["EVENT", "retention", retained.event]);
  retained.socket.message(["EOSE", "retention"]);
  await assert.rejects(retained.result, /retained/);

  const rejected = start();
  rejected.socket.message(["OK", rejected.event.id, false, "blocked"]);
  await assert.rejects(rejected.result, /blocked/);
});

test("does not mistake an acknowledgement without delivery for success", async () => {
  const { result, socket, event } = start();
  socket.message(["OK", event.id, true, ""]);
  await assert.rejects(result, /timed out/);
  assert.equal(socket.readyState, 3);
});
