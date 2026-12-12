import assert from "node:assert/strict";
import test from "node:test";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import {
  PROFILE_KEY, PROFILE_KIND, PROFILE_RELAYS, normalizeName, profileTag, readProfile,
  registerProfile, queryProfileRelay, publishProfileRelay, findFriend, normalizeFriendCode,
  publicKeyCode, verifyFriendKey
} from "./identity.mjs";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  };
}
const locks = { request: async (name, options, action) => action({ name }) };

function options(extra = {}) {
  return {
    storage: memoryStorage(), locks, suffix: () => "0042",
    query: async () => false, publish: async () => true,
    ...extra
  };
}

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

test("creates a signed profile and retains its exact identity after reload", async () => {
  const config = options();
  const profile = await registerProfile("  Robin  ", config);
  assert.equal(profile.name, "Robin");
  assert.equal(profile.code, "Robin-0042");
  assert.equal(profile.status, "ready");
  assert.deepEqual(profile.publishedTo, PROFILE_RELAYS);
  assert.equal(JSON.stringify(readProfile(config.storage)), JSON.stringify(profile));
});

test("normalizes names and rejects invalid input before connecting", async () => {
  assert.equal(normalizeName("  José   Rose  "), "José Rose");
  assert.throws(() => normalizeName(" "), /Choose a name/);
  assert.throws(() => normalizeName("a".repeat(25)), /Choose a name/);
  const config = options({ query: () => { throw new Error("unexpected lookup"); } });
  await assert.rejects(registerProfile("<script>", config), /Choose a name/);
});

test("tries a new suffix when either relay finds a matching code", async () => {
  const suffixes = ["0042", "0043"];
  const config = options({
    suffix: () => suffixes.shift(),
    query: async (url, code) => url === PROFILE_RELAYS[1] && code.endsWith("-0042")
  });
  assert.equal((await registerProfile("Robin", config)).code, "Robin-0043");
});

test("requires a completed lookup and saves before publishing", async () => {
  const offline = options({ query: async () => { throw new Error("offline"); } });
  await assert.rejects(registerProfile("Robin", offline), /Couldn’t check/);
  assert.equal(offline.storage.getItem(PROFILE_KEY), null);
  let published = false;
  const noStorage = options({
    storage: { getItem: () => null, setItem: () => { throw new Error("full"); } },
    publish: async () => { published = true; return true; }
  });
  await assert.rejects(registerProfile("Robin", noStorage), /could not be saved/);
  assert.equal(published, false);
});

test("retries the same saved event after failed or partial publication", async () => {
  const storage = memoryStorage();
  const first = options({ storage, publish: async () => { throw new Error("offline"); } });
  await assert.rejects(registerProfile("Robin", first), /saved on this device/);
  const pending = readProfile(storage);
  assert.equal(pending.status, "pending");
  const published = [];
  const retry = options({
    storage,
    query: async () => { throw new Error("must not recheck"); },
    publish: async (url, event) => {
      published.push([url, event.id]);
      if (url === PROFILE_RELAYS[1]) throw new Error("offline");
      return true;
    }
  });
  const ready = await registerProfile("Different name", retry);
  assert.equal(ready.code, pending.code);
  assert.equal(ready.event.id, pending.event.id);
  assert.deepEqual(ready.publishedTo, [PROFILE_RELAYS[0]]);
  const final = await registerProfile("", options({ storage, publish: async (url, event) => {
    assert.equal(url, PROFILE_RELAYS[1]);
    assert.equal(event.id, pending.event.id);
    return true;
  } }));
  assert.deepEqual(final.publishedTo, PROFILE_RELAYS);
  assert.equal(published.length, 2);
});

test("does not overwrite damaged profiles or create profiles in concurrent tabs", async () => {
  const storage = memoryStorage();
  storage.setItem(PROFILE_KEY, "{bad json");
  await assert.rejects(registerProfile("Robin", options({ storage })), /has not been replaced/);
  assert.equal(storage.getItem(PROFILE_KEY), "{bad json");
  const busyLocks = { request: async (name, options, action) => action(null) };
  await assert.rejects(registerProfile("Robin", options({ locks: busyLocks })), /another tab/);
});

test("lookup only counts correctly signed matching profiles", async () => {
  const code = "Robin-0042";
  const event = finalizeEvent({
    kind: PROFILE_KIND, created_at: 1700000000,
    tags: [["d", "roof-tiles-profile-v1"], ["t", profileTag(code)]], content: "{}"
  }, generateSecretKey());
  const lookup = queryProfileRelay("wss://example.test", code, { WebSocketImpl: FakeSocket });
  const socket = FakeSocket.latest;
  socket.open();
  assert.deepEqual(socket.sent[0], ["REQ", "roof-tiles-profile", {
    kinds: [PROFILE_KIND], "#t": [profileTag(code)]
  }]);
  socket.message(["EVENT", "roof-tiles-profile", { ...event, content: "tampered" }]);
  socket.message(["EVENT", "roof-tiles-profile", event]);
  socket.message(["EOSE", "roof-tiles-profile"]);
  assert.equal(await lookup, true);

  const invalid = queryProfileRelay("wss://example.test", code, { WebSocketImpl: FakeSocket });
  FakeSocket.latest.open();
  FakeSocket.latest.message(["EVENT", "roof-tiles-profile", { ...event, content: "tampered" }]);
  FakeSocket.latest.message(["EOSE", "roof-tiles-profile"]);
  assert.equal(await invalid, false);
});

test("lookup rejects an oversized relay response", async () => {
  const lookup = queryProfileRelay("wss://example.test", "Robin-0042", { WebSocketImpl: FakeSocket });
  FakeSocket.latest.open();
  FakeSocket.latest.message(["NOTICE", "x".repeat(65536)]);
  await assert.rejects(lookup, /invalid response/);
});

test("friend search validates complete codes and deduplicates results from both relays", async () => {
  const profile = await registerProfile("José Rose", options());
  assert.equal(normalizeFriendCode("  José   Rose-0042  "), profile.code);
  const queries = [];
  const matches = await findFriend("  JOSÉ   ROSE-0042 ", { query: async (url, code) => {
    queries.push([url, code]);
    return [JSON.parse(JSON.stringify(profile.event))];
  } });
  assert.equal(queries.length, 2);
  assert.deepEqual(matches.map(match => [match.name, match.code, match.pubkey]),
    [[profile.name, profile.code, profile.event.pubkey]]);
  await assert.rejects(findFriend("Rose-42", { query: () => { throw new Error("unexpected lookup"); } }), /complete friend code/);
});

test("friend search ignores forged and malformed profiles and requires both relays", async () => {
  const profile = await registerProfile("Robin", options());
  const forged = JSON.parse(JSON.stringify(profile.event));
  forged.content = '{"version":1,"name":"Robin","code":"Robin-0042","relays":["wss://evil.test"]}';
  const malformed = finalizeEvent({
    kind: PROFILE_KIND, created_at: 1700000000,
    tags: [["d", "roof-tiles-profile-v1"], ["t", profileTag(profile.code)]], content: "{}"
  }, generateSecretKey());
  assert.deepEqual(await findFriend(profile.code, { query: async () => [forged, malformed] }), []);
  await assert.rejects(findFriend(profile.code, { query: async url => {
    if (url === PROFILE_RELAYS[1]) throw new Error("offline");
    return [profile.event];
  } }), /both services/);
});

test("colliding codes remain separate and require the matching verification key", async () => {
  const first = await registerProfile("Robin", options());
  const second = await registerProfile("Robin", options());
  const matches = await findFriend(first.code, { query: async url =>
    url === PROFILE_RELAYS[0] ? [first.event, second.event] : [first.event]
  });
  assert.equal(matches.length, 2);
  assert.equal(verifyFriendKey(publicKeyCode(second.event.pubkey), matches).pubkey, second.event.pubkey);
  assert.equal(verifyFriendKey(publicKeyCode((await registerProfile("Other", options())).event.pubkey), matches), null);
  assert.throws(() => verifyFriendKey("not-a-key", matches), /verification key/);
});

test("duplicate publication succeeds only if the existing event is confirmed", async () => {
  const profile = await registerProfile("Robin", options());
  const promise = publishProfileRelay("wss://example.test", profile.event, { WebSocketImpl: FakeSocket });
  const socket = FakeSocket.latest;
  socket.open();
  socket.message(["OK", profile.event.id, false, "duplicate: already have it"]);
  assert.deepEqual(socket.sent[1], ["REQ", "roof-tiles-profile", { ids: [profile.event.id], kinds: [PROFILE_KIND] }]);
  socket.message(["EVENT", "roof-tiles-profile", profile.event]);
  socket.message(["EOSE", "roof-tiles-profile"]);
  assert.equal(await promise, true);

  const missing = publishProfileRelay("wss://example.test", profile.event, { WebSocketImpl: FakeSocket });
  FakeSocket.latest.open();
  FakeSocket.latest.message(["OK", profile.event.id, false, "duplicate: already have it"]);
  FakeSocket.latest.message(["EOSE", "roof-tiles-profile"]);
  await assert.rejects(missing, /could not confirm/);
});
