import assert from "node:assert/strict";
import test from "node:test";
import { checkRelay } from "./relay-check.mjs";

class FakeSocket {
  static latest;
  readyState = 0;
  handlers = new Map();
  sent = [];
  closed = false;

  constructor(url) {
    this.url = url;
    FakeSocket.latest = this;
  }

  addEventListener(type, handler) {
    this.handlers.set(type, handler);
  }

  emit(type, value = {}) {
    this.handlers.get(type)?.(value);
  }

  open() {
    this.readyState = 1;
    this.emit("open");
  }

  message(value) {
    this.emit("message", { data: JSON.stringify(value) });
  }

  send(value) {
    this.sent.push(JSON.parse(value));
  }

  close() {
    this.closed = true;
    this.readyState = 3;
    this.emit("close");
  }
}

test("a relay check sends a read-only query and succeeds on its EOSE", async () => {
  const result = checkRelay("wss://example.test", { WebSocketImpl: FakeSocket });
  const socket = FakeSocket.latest;
  socket.open();
  assert.deepEqual(socket.sent, [["REQ", "roof-tiles-check", {
    ids: ["0".repeat(64)], kinds: [1059], limit: 0
  }]]);
  socket.message(["EOSE", "another-subscription"]);
  assert.equal(socket.closed, false);
  socket.message(["EOSE", "roof-tiles-check"]);
  await result;
  assert.equal(socket.closed, true);
});

test("a rejected subscription reports the reason", async () => {
  const result = checkRelay("wss://example.test", { WebSocketImpl: FakeSocket });
  const socket = FakeSocket.latest;
  socket.open();
  socket.message(["CLOSED", "roof-tiles-check", "restricted: unavailable"]);
  await assert.rejects(result, /restricted: unavailable/);
  assert.equal(socket.closed, true);
});

test("a connection failure or unexpected close is not reported as success", async () => {
  for (const type of ["error", "close"]) {
    const result = checkRelay("wss://example.test", { WebSocketImpl: FakeSocket });
    FakeSocket.latest.emit(type);
    await assert.rejects(result, /connect|closed/);
  }
});

test("an invalid response and a timeout are reported as failures", async () => {
  const invalid = checkRelay("wss://example.test", { WebSocketImpl: FakeSocket });
  FakeSocket.latest.emit("message", { data: "not JSON" });
  await assert.rejects(invalid, /invalid response/);
  const timeout = checkRelay("wss://example.test", { WebSocketImpl: FakeSocket, timeoutMs: 5 });
  const socket = FakeSocket.latest;
  await assert.rejects(timeout, /timed out/);
  socket.open();
  assert.deepEqual(socket.sent, []);
});
