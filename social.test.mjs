import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMessage, openMessage } from "./messaging.mjs";
import { deriveFriendships } from "./social.mjs";

function send(secret, recipient, type, body) {
  const message = createMessage(secret, getPublicKey(recipient), type, body);
  return openMessage(message.wrappers.recipient, recipient);
}

test("friend responses are matched by identity and request even when delivered out of order", () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const request = send(alice, bob, "friend-request", { name: "Alice", code: "Alice-1234" });
  const response = send(bob, alice, "friend-response", {
    requestId: request.id, decision: "accept", name: "Bob", code: "Bob-1234"
  });
  const first = deriveFriendships([response], getPublicKey(alice));
  assert.deepEqual(first.missing, [request.id]);
  const result = deriveFriendships([response, request, request, response], getPublicKey(alice));
  assert.deepEqual(result.friends, [{ pubkey: getPublicKey(bob), name: "Bob", code: "Bob-1234" }]);
  assert.equal(result.requests[0].status, "accepted");
  assert.deepEqual(result.missing, []);
});

test("simultaneous requests never duplicate a friendship and forged responses do not accept it", () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const mallory = generateSecretKey();
  const a = send(alice, bob, "friend-request", { name: "Alice", code: "Alice-1234" });
  const b = send(bob, alice, "friend-request", { name: "Bob", code: "Bob-5678" });
  const acceptA = send(bob, alice, "friend-response", { requestId: a.id, decision: "accept", name: "Bob", code: "Bob-5678" });
  const acceptB = send(alice, bob, "friend-response", { requestId: b.id, decision: "accept", name: "Alice", code: "Alice-1234" });
  const forged = send(mallory, alice, "friend-response", { requestId: a.id, decision: "accept", name: "Mallory", code: "Mallory-0000" });
  const before = deriveFriendships([a, forged], getPublicKey(alice));
  assert.equal(before.requests[0].status, "pending");
  assert.equal(before.friends.length, 0);
  const after = deriveFriendships([a, b, acceptA, acceptB, forged], getPublicKey(alice));
  assert.equal(after.friends.length, 1);
  assert.equal(after.friends[0].pubkey, getPublicKey(bob));
});

test("declines and conflicting responses do not establish friendship", () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const request = send(alice, bob, "friend-request", { name: "Alice", code: "Alice-1234" });
  const response = decision => send(bob, alice, "friend-response", {
    requestId: request.id, decision, name: "Bob", code: "Bob-1234"
  });
  const declined = response("decline");
  assert.equal(deriveFriendships([request, declined], getPublicKey(alice)).requests[0].status, "declined");
  const conflicting = deriveFriendships([request, declined, response("accept")], getPublicKey(alice));
  assert.equal(conflicting.requests[0].status, "conflict");
  assert.equal(conflicting.friends.length, 0);
});
