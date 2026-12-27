import assert from "node:assert/strict";
import test from "node:test";
import { aggregateStats, mergeSummaries, statsForGames, summarizeGame } from "./stats.mjs";

const peer = "a".repeat(64);
function summary(id, score, opponentScore, words = [], bestPlay = null, sevenLetterPlays = 0) {
  return { gameId: id.repeat(32), peer, score, opponentScore, words, bestPlay, sevenLetterPlays };
}

test("records include ties in win percentage and deduplicate completed games", () => {
  const win = summary("1", 100, 80, ["CAT", "AT"], { words: ["CAT", "AT"], score: 18 }, 1);
  const loss = summary("2", 60, 90, ["CAT", "ROOF"], { words: ["ROOF"], score: 12 });
  const tie = summary("3", 75, 75);
  const stats = aggregateStats([win, loss, tie, win]);
  assert.deepEqual(stats.overall, { wins: 1, losses: 1, ties: 1, played: 3, winPercentage: 100 / 3, winLossRatio: "1:1" });
  assert.equal(stats.friends[0].peer, peer);
  assert.equal(stats.wordsPlayed, 4);
  assert.equal(stats.uniqueWords, 3);
  assert.equal(stats.sevenLetterPlays, 1);
  assert.equal(stats.longestWord.word, "ROOF");
  assert.equal(stats.bestPlay.score, 18);
  assert.equal(stats.bestGame.score, 100);
  assert.equal(stats.totalPoints, 235);
  assert.equal(stats.averageScore, 235 / 3);
});

test("empty, unfinished and conflicting statistics are not presented as completed records", () => {
  assert.equal(aggregateStats([]).overall.winPercentage, null);
  assert.equal(aggregateStats([summary("1", 10, 5)]).overall.winLossRatio, null);
  assert.throws(() => summarizeGame({ status: "active" }, "b".repeat(64)), /Only complete/);
  assert.throws(() => mergeSummaries([summary("1", 1, 0)], [summary("1", 2, 0)]), /Conflicting/);
});

test("known incomplete or conflicting histories are excluded without discarding saved records", () => {
  const owner = "b".repeat(64);
  const kept = summary("1", 10, 5);
  const incomplete = summary("2", 7, 4);
  const conflict = summary("3", 9, 3);
  const unavailable = summary("4", 2, 1);
  const finished = (record, score = record.score) => ({
    id: record.gameId, status: "finished", players: [owner, peer], turns: [],
    state: { over: true, players: [{ score }, { score: record.opponentScore }] }
  });
  const result = statsForGames([kept, incomplete, conflict, unavailable], [
    finished(kept), { id: incomplete.gameId, status: "incomplete" }, finished(conflict, 11)
  ], owner);
  assert.equal(result.stats.overall.played, 2);
  assert.equal(result.stats.totalPoints, 12);
  assert.equal(result.excluded, 2);
  assert.equal(result.unavailable, 1);
});

test("resignations decide the record regardless of the score", () => {
  const resignedWhileAhead = { ...summary("1", 90, 10), resigned: "self" };
  const opponentResigned = { ...summary("2", 5, 80), resigned: "opponent" };
  const bothResigned = { ...summary("3", 40, 20), resigned: "both" };
  const stats = aggregateStats([resignedWhileAhead, opponentResigned, bothResigned]);
  assert.deepEqual([stats.overall.wins, stats.overall.losses, stats.overall.ties], [1, 1, 1]);
  assert.throws(() => mergeSummaries([{ ...summary("4", 1, 0), resigned: "maybe" }]), /Invalid/);
});

test("multiplayer stats compare each opponent separately and rank against the top score", () => {
  const owner = "b".repeat(64);
  const lastPeer = "c".repeat(64);
  const game = {
    id: "5".repeat(32), status: "finished", players: [owner, peer, lastPeer], turns: [],
    state: { over: true, players: [{ score: 70 }, { score: 65 }, { score: 80 }] }
  };
  const record = summarizeGame(game, owner);
  assert.equal(record.peer, lastPeer);
  assert.equal(record.opponentScore, 80);
  assert.deepEqual(record.opponents, [{ peer, score: 65 }, { peer: lastPeer, score: 80 }]);
  const stats = aggregateStats([record]);
  assert.deepEqual([stats.overall.wins, stats.overall.losses, stats.overall.ties], [0, 1, 0]);
  assert.deepEqual(stats.friends.map(item => item.overall ?? [item.wins, item.losses]), [[1, 0], [0, 1]]);
});
