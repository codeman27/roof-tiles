import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import {
  PAIRING_KIND, createPairingOffer, createPairingJoin,
  pairingTranscript, createPairingApproval, openPairingApproval
} from "./pairing.mjs";

test("pairing offer, join, approval and import bind one short-lived session", async () => {
  const original = generateSecretKey();
  const { offer, state: originalState } = await createPairingOffer(original);
  assert.equal(offer.originalPubkey, getPublicKey(original));

  const { join, state: targetState } = createPairingJoin(offer);
  const originalConfirmation = await pairingTranscript(offer, join);
  const targetConfirmation = await pairingTranscript(targetState.offer, join);
  assert.equal(originalConfirmation.matchingCode, targetConfirmation.matchingCode);
  assert.equal(originalConfirmation.matchingCode.length, 6);

  const snapshot = { secret: Buffer.from(original).toString("hex"), profile: { name: "Alice" } };
  const { approval } = await createPairingApproval(original, originalState, join, snapshot);
  assert.equal(approval.kind, PAIRING_KIND);
  assert.equal(approval.pubkey, getPublicKey(original));

  const consumed = new Set();
  const imported = await openPairingApproval(approval, targetState, join, consumed);
  assert.deepEqual(imported.account, snapshot);
  assert.equal(imported.confirmation.matchingCode, originalConfirmation.matchingCode);
  await assert.rejects(openPairingApproval(approval, targetState, join, consumed), /already used/);
});

test("pairing rejects expiry, role mismatch, altered joins and wrong account keys", async () => {
  const original = generateSecretKey();
  const now = Date.now();
  const { offer, state: originalState } = await createPairingOffer(original, { now });
  const { join, state: targetState } = createPairingJoin(offer, { now });

  await assert.rejects(pairingTranscript(offer, join, { now: offer.expiresAt + 1 }), /expired/);

  const altered = JSON.parse(JSON.stringify(join));
  altered.content = altered.content.replace(/"phase":"join"/, '"phase":"wrong"');
  await assert.rejects(pairingTranscript(offer, altered), /Invalid pairing response/);

  await assert.rejects(createPairingApproval(original, { offer, originalEphemeralSecret: generateSecretKey() },
    join, { secret: "00".repeat(32) }), /account|pairing/i);

  const another = generateSecretKey();
  const snapshot = { secret: Buffer.from(another).toString("hex") };
  await assert.rejects(createPairingApproval(original, originalState, join, snapshot),
    /account/i);

  const { approval } = await createPairingApproval(original, originalState, join,
    { secret: Buffer.from(original).toString("hex") });
  const wrongTarget = createPairingJoin({ ...offer, sessionId: "1".repeat(32) });
  await assert.rejects(openPairingApproval(approval, { ...targetState, targetEphemeralSecret: generateSecretKey() },
    wrongTarget.join), /does not match|expired|invalid/i);
});
