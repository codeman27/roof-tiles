import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createGame, evaluateMove } from "./engine.mjs";
import { findDefinitions, findWiktionaryDefinitions } from "./definitions.mjs";

const words = (await readFile(new URL("./data/words.txt", import.meta.url), "utf8")).trim().split("\n");
const dictionary = new Set(words.map(word => word.toUpperCase()));
const definitions = JSON.parse(await readFile(new URL("./data/definitions.json", import.meta.url), "utf8"));
const wiktionary = JSON.parse(await readFile(new URL("./data/wiktionary-definitions.json", import.meta.url), "utf8"));

test("bundled definitions contain usable entries for playable words", () => {
  assert.ok(definitions.cat.some(([part, definition]) => part === "noun" && /feline|domestic/i.test(definition)));
  assert.ok(Object.keys(definitions).every(word => dictionary.has(word.toUpperCase())));
  assert.ok(Object.values(definitions).every(entries => entries.length && entries.every(([part, text]) =>
    typeof part === "string" && typeof text === "string" && text.length)));
});

test("definition lookup prefers exact matches and labels possible inflections", () => {
  const entries = { cat: [["noun", "a feline"], ["verb", "raise an anchor"]], cats: [["noun", "an exact match"]] };
  assert.deepEqual(findDefinitions(entries, "CATS"), [{ word: "cats", entries: entries.cats }]);
  delete entries.cats;
  assert.deepEqual(findDefinitions(entries, "CATS"), [{ word: "cat", entries: entries.cat }]);
  assert.deepEqual(findDefinitions(entries, "UNKNOWN"), []);
});
test("the bundled dictionary accepts newly supported and existing game words", () => {
  for (const word of ["ZEN", "EW", "SELFIE", "BITCOIN", "CAT", "QI", "ZA", "QAT", "QOPH", "ZAX", "ZO"]) {
    const state = createGame();
    state.players[0].rack = [...word];
    const start = Math.floor(state.board.length / 2) - Math.floor(word.length / 2);
    const placements = [...word].map((letter, rackIndex) => ({ index: start + rackIndex, rackIndex, letter }));
    assert.equal(evaluateMove(state, placements, dictionary).valid, true, word);
  }
});

test("offline Wiktionary includes missing words and resolves related forms", () => {
  const nurr = findWiktionaryDefinitions(wiktionary, "NURR");
  assert.ok(nurr.some(match => match.word === "knur" && match.entries.some(([, text]) => /wooden ball/i.test(text))));
  const selfie = findWiktionaryDefinitions(wiktionary, "SELFIE");
  assert.ok(selfie.some(match => match.word === "selfie" && match.entries.some(([, text]) => /photograph/i.test(text))));
  const debel = findWiktionaryDefinitions(wiktionary, "DEBEL");
  assert.ok(debel.some(match => match.word === "debel" && match.entries.some(([, text]) => /conquer/i.test(text))));
  const debelled = findWiktionaryDefinitions(wiktionary, "DEBELLED");
  assert.ok(debelled.some(match => match.word === "debel" && match.entries.some(([, text]) => /conquer/i.test(text))));
  const suffixFallback = findWiktionaryDefinitions({ entries: { widget: [["noun", "a small gadget"]] }, forms: {} }, "WIDGETS");
  assert.deepEqual(suffixFallback, [{ word: "widget", entries: [["noun", "a small gadget"]] }]);
  assert.deepEqual(findWiktionaryDefinitions(wiktionary, "QZXQZX"), []);
  const covered = words.filter(word => Object.hasOwn(definitions, word)
    || Object.hasOwn(wiktionary.entries, word) || Object.hasOwn(wiktionary.forms, word));
  assert.ok(covered.length > 255000, "The offline definition supplement is incomplete.");
  assert.ok(Object.values(wiktionary.forms).every(lemmas =>
    lemmas.length && lemmas.every(lemma => Object.hasOwn(wiktionary.entries, lemma))));
});

test("the merged list stays game-shaped and does not manufacture words from names or punctuation", () => {
  assert.ok(words.length > 275000, "A source dictionary may be missing.");
  assert.equal(new Set(words).size, words.length);
  assert.ok(words.every(word => /^[a-z]{2,15}$/.test(word)));
  for (const word of ["LONDON", "NASA", "CAN'T", "HELLO-WORLD", "QZXQZX"]) {
    assert.equal(dictionary.has(word), false, word);
  }
});
