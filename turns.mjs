import { createGame, CURRENT_RULES, exchangeTiles, isValidState, missTurn, passTurn, playMove, redrawTiles } from "./engine.mjs";

export const RULES_VERSION = "roof-tiles-rules-v2";
// A separate version stops older apps from joining a Hardcore game as if it were a normal one.
export const HARDCORE_RULES_VERSION = "roof-tiles-rules-v2-hardcore";
const ENGINE_RULES = new Map([
  ["roof-tiles-rules-v1", { rules: 1, hardcore: false }],
  [RULES_VERSION, { rules: CURRENT_RULES, hardcore: false }],
  [HARDCORE_RULES_VERSION, { rules: CURRENT_RULES, hardcore: true }]
]);
export const supportsRules = version => ENGINE_RULES.has(version);

function canonicalValue(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${Array.from(value, canonicalValue).join(",")}]`;
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalValue(value[key])}`).join(",")}}`;
  }
  throw new Error("Cannot encode this game state.");
}

export function canonicalJson(value) {
  return canonicalValue(value);
}

export async function stateHash(state) {
  const bytes = new TextEncoder().encode(canonicalJson(state));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function recordingRandom(values) {
  return () => {
    const sample = new Uint32Array(1);
    crypto.getRandomValues(sample);
    values.push(sample[0]);
    return sample[0] / 4294967296;
  };
}

function replayRandom(values) {
  if (!Array.isArray(values) || values.length > 200
    || values.some(value => !Number.isInteger(value) || value < 0 || value > 4294967295)) {
    throw new Error("Invalid shuffle transcript.");
  }
  let index = 0;
  return {
    random() {
      if (index >= values.length) throw new Error("Incomplete shuffle transcript.");
      return values[index++] / 4294967296;
    },
    finish() {
      if (index !== values.length) throw new Error("Unexpected shuffle transcript.");
    }
  };
}

function createGameFor(rulesVersion, names, random) {
  const { rules, hardcore } = ENGINE_RULES.get(rulesVersion);
  return createGame(names, random, rules, hardcore);
}

export async function createInitialGame(names, rulesVersion = RULES_VERSION) {
  const random = [];
  const state = createGameFor(rulesVersion, names, recordingRandom(random));
  return { names: [...names], random, state, hash: await stateHash(state) };
}

export async function verifyInitialGame(initial, rulesVersion = RULES_VERSION) {
  if (!initial || !Array.isArray(initial.names) || typeof initial.hash !== "string") throw new Error("Invalid initial game.");
  const random = replayRandom(initial.random);
  const expected = createGameFor(rulesVersion, initial.names, random.random);
  random.finish();
  if (!isValidState(initial.state) || canonicalJson(expected) !== canonicalJson(initial.state)
    || await stateHash(expected) !== initial.hash) throw new Error("The initial game does not match its transcript.");
  return expected;
}

function applyAction(state, transcript, dictionary, random) {
  if (!transcript || typeof transcript.fresh !== "boolean" || typeof transcript.action !== "string") {
    throw new Error("Invalid turn transcript.");
  }
  const working = transcript.fresh ? redrawTiles(state, random) : state;
  if (transcript.action === "play") return playMove(working, transcript.placements, dictionary);
  if (transcript.action === "pass") return passTurn(working);
  if (transcript.action === "miss") return missTurn(working);
  if (transcript.action === "exchange") return exchangeTiles(working, transcript.rackIndices, random);
  throw new Error("Unsupported turn action.");
}

export async function createTurn(previous, action, dictionary) {
  if (!isValidState(previous) || previous.over) throw new Error("Invalid previous game state.");
  const random = [];
  const transcript = { ...action, random };
  const state = applyAction(previous, transcript, dictionary, recordingRandom(random));
  return { transcript, state, hash: await stateHash(state) };
}

export async function createFreshDraft(previous) {
  if (!isValidState(previous) || previous.over) throw new Error("Invalid previous game state.");
  const random = [];
  const state = redrawTiles(previous, recordingRandom(random));
  return { random, state, hash: await stateHash(state) };
}

export async function verifyFreshDraft(previous, draft) {
  if (!isValidState(previous) || previous.over || !draft || typeof draft.hash !== "string") {
    throw new Error("Invalid fresh-tiles draft.");
  }
  const random = replayRandom(draft.random);
  const expected = redrawTiles(previous, random.random);
  random.finish();
  if (!isValidState(draft.state) || canonicalJson(expected) !== canonicalJson(draft.state)
    || await stateHash(expected) !== draft.hash) throw new Error("The fresh-tiles draft does not match.");
  return expected;
}

export async function createTurnFromDraft(previous, draft, action, dictionary) {
  const working = await verifyFreshDraft(previous, draft);
  const laterRandom = [];
  const transcript = { ...action, fresh: true, random: [] };
  const state = applyAction(working, { ...transcript, fresh: false }, dictionary, recordingRandom(laterRandom));
  transcript.random = [...draft.random, ...laterRandom];
  const turn = { transcript, state, hash: await stateHash(state) };
  await verifyTurn(previous, turn, dictionary);
  return turn;
}

export async function verifyTurn(previous, turn, dictionary) {
  if (!isValidState(previous) || previous.over || !turn || typeof turn.hash !== "string") {
    throw new Error("Invalid turn.");
  }
  const random = replayRandom(turn.transcript?.random);
  const expected = applyAction(previous, turn.transcript, dictionary, random.random);
  random.finish();
  if (!isValidState(turn.state) || canonicalJson(expected) !== canonicalJson(turn.state)
    || await stateHash(expected) !== turn.hash) throw new Error("The turn does not match its transcript.");
  return expected;
}
