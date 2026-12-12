import assert from "node:assert/strict";
import test from "node:test";
import { canonicalJson, createFreshDraft, createInitialGame, createTurn, createTurnFromDraft,
  stateHash, verifyFreshDraft, verifyInitialGame, verifyTurn } from "./turns.mjs";

const dictionary = new Set(["AT", "CAT"]);

test("canonical hashing is stable and has a known SHA-256 vector", async () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), '{"a":1,"b":2}');
  assert.equal(await stateHash({ b: 2, a: 1 }), "43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777");
  assert.throws(() => canonicalJson({ bad: undefined }), /Cannot encode/);
});

test("initial game transcripts replay and reject a changed draw", async () => {
  const initial = await createInitialGame(["Alice", "Bob"]);
  assert.deepEqual(await verifyInitialGame(initial), initial.state);
  const changed = structuredClone(initial);
  changed.state.players[0].rack.reverse();
  if (canonicalJson(changed.state) === canonicalJson(initial.state)) changed.hash = "0".repeat(64);
  await assert.rejects(verifyInitialGame(changed), /does not match/);
});

test("fresh tiles and exchange replay exactly and reject changed randomness or state", async () => {
  const initial = await createInitialGame(["Alice", "Bob"]);
  const turn = await createTurn(initial.state, { fresh: true, action: "exchange", rackIndices: [0, 1] }, dictionary);
  assert.deepEqual(await verifyTurn(initial.state, turn, dictionary), turn.state);
  const changed = structuredClone(turn);
  changed.state.players[0].score++;
  await assert.rejects(verifyTurn(initial.state, changed, dictionary), /does not match/);
  const incomplete = structuredClone(turn);
  incomplete.transcript.random.pop();
  await assert.rejects(verifyTurn(initial.state, incomplete, dictionary), /shuffle transcript/);
  const extra = structuredClone(turn);
  extra.transcript.random.push(0);
  await assert.rejects(verifyTurn(initial.state, extra, dictionary), /shuffle transcript/);
});

test("passes and legal plays are validated against the previous state", async () => {
  const initial = await createInitialGame(["Alice", "Bob"]);
  const pass = await createTurn(initial.state, { fresh: false, action: "pass" }, dictionary);
  assert.deepEqual(await verifyTurn(initial.state, pass, dictionary), pass.state);
  await assert.rejects(createTurn(initial.state, {
    fresh: false, action: "play", placements: [{ index: 0, rackIndex: 0, letter: "A" }]
  }, dictionary));
});

test("a saved fresh-tiles draft is reused exactly when the turn is committed", async () => {
  const initial = await createInitialGame(["Alice", "Bob"]);
  const draft = await createFreshDraft(initial.state);
  const restored = JSON.parse(JSON.stringify(draft));
  assert.deepEqual(await verifyFreshDraft(initial.state, restored), draft.state);
  const turn = await createTurnFromDraft(initial.state, restored, { action: "pass" }, dictionary);
  assert.deepEqual(await verifyTurn(initial.state, turn, dictionary), turn.state);
  assert.deepEqual(turn.state.players[0].rack, draft.state.players[0].rack);
  const damaged = structuredClone(restored);
  damaged.hash = "0".repeat(64);
  await assert.rejects(verifyFreshDraft(initial.state, damaged), /does not match/);
});
