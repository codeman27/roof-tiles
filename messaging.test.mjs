import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { createRumor, createSeal, createWrap } from "nostr-tools/nip59";
import { createMessage, openMessage, privateKeyBytes } from "./messaging.mjs";

test("recipient and sender recovery copies contain the same authenticated logical message", () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const message = createMessage(alice, getPublicKey(bob), "friend-request", { name: "Alice" });
  const received = openMessage(JSON.parse(JSON.stringify(message.wrappers.recipient)), bob);
  const recovered = openMessage(JSON.parse(JSON.stringify(message.wrappers.sender)), alice);
  assert.deepEqual(received, recovered);
  assert.equal(received.id, message.id);
  assert.equal(received.author, getPublicKey(alice));
  assert.equal(received.recipient, getPublicKey(bob));
  assert.notEqual(message.wrappers.recipient.id, message.wrappers.sender.id);
  assert.throws(() => openMessage(message.wrappers.recipient, alice), /Invalid encrypted message/);
});

test("group messages keep one logical ID while giving each player a private wrapper", () => {
  const alice = generateSecretKey();
  const players = [generateSecretKey(), generateSecretKey(), generateSecretKey()];
  const recipients = players.map(getPublicKey);
  const message = createMessage(alice, recipients, "turn", { gameId: "game" });
  assert.equal(new Set(message.wrappers.recipientEvents.map(event => event.id)).size, recipients.length);
  for (const [index, secret] of players.entries()) {
    const received = openMessage(message.wrappers.recipientEvents[index], secret);
    assert.equal(received.id, message.id);
    assert.deepEqual(received.recipients, recipients);
  }
  assert.throws(() => createMessage(alice, recipients, "chat", { text: "hi" }), /one to three/);
});

test("rejects forged wrappers, forged rumor ids and invalid recipients", () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const message = createMessage(alice, getPublicKey(bob), "friend-request", { name: "Alice" });
  const modified = JSON.parse(JSON.stringify(message.wrappers.recipient));
  modified.content = modified.content.slice(0, -1) + (modified.content.endsWith("A") ? "B" : "A");
  assert.throws(() => openMessage(modified, bob), /Invalid encrypted message/);
  const rumor = createRumor({
    kind: 14, tags: [["p", getPublicKey(bob)], ["t", "roof-tiles-message-v1"]],
    content: JSON.stringify({ app: "roof-tiles-message-v1", version: 1, type: "friend-request",
      recipient: getPublicKey(bob), nonce: "0".repeat(32), body: {} })
  }, alice);
  rumor.id = "0".repeat(64);
  assert.throws(() => openMessage(createWrap(createSeal(rumor, alice, getPublicKey(bob)), getPublicKey(bob)), bob),
    /Invalid message contents/);
  assert.throws(() => createMessage(alice, getPublicKey(alice), "friend-request", {}), /different player/);
  const wrongTag = finalizeEvent({ kind: 1059, created_at: 1, tags: [], content: "x" }, alice);
  assert.throws(() => openMessage(wrongTag, bob), /Invalid encrypted message/);
});

test("validates account keys and limits message types and size", () => {
  assert.equal(privateKeyBytes("01".repeat(32)).length, 32);
  assert.throws(() => privateKeyBytes("bad"), /Invalid account key/);
  const alice = generateSecretKey();
  const recipient = getPublicKey(generateSecretKey());
  assert.throws(() => createMessage(alice, recipient, "unknown", {}), /Invalid message/);
  assert.throws(() => createMessage(alice, recipient, "turn", { data: "x".repeat(65536) }), /too large/);
});
