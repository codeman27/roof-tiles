import { canonicalJson } from "./turns.mjs";

const KEY = /^[0-9a-f]{64}$/;
const GAME_ID = /^[0-9a-f]{32}$/;

export function summarizeGame(game, owner) {
  if (!game || game.status !== "finished" || !game.state?.over || !GAME_ID.test(game.id)
    || !Array.isArray(game.players) || game.players.length < 2 || game.players.length > 4 || !game.players.every(key => KEY.test(key))
    || !game.players.includes(owner) || !Array.isArray(game.turns)) {
    throw new Error("Only complete, verified games can be counted.");
  }
  const index = game.players.indexOf(owner);
  const words = [];
  let bestPlay = null;
  let sevenLetterPlays = 0;
  for (const message of game.turns) {
    if (message.author !== owner || message.body.turn.transcript.action !== "play") continue;
    const play = message.body.turn.state.players[index].lastPlay;
    if (!play || !Array.isArray(play.words) || !Number.isSafeInteger(play.score)) {
      throw new Error("The completed game has an invalid play.");
    }
    words.push(...play.words);
    if (!bestPlay || play.score > bestPlay.score) bestPlay = { score: play.score, words: [...play.words] };
    if (message.body.turn.transcript.placements.length === 7) sevenLetterPlays++;
  }
  const summary = {
    gameId: game.id,
    peer: game.players.find(key => key !== owner),
    score: game.state.players[index].score,
    opponentScore: Math.max(...game.state.players.filter((_, playerIndex) => playerIndex !== index)
      .map(player => player.score)),
    words, bestPlay, sevenLetterPlays
  };
  if (game.players.length > 2) {
    summary.opponents = game.players.map((peer, playerIndex) => ({ peer, score: game.state.players[playerIndex].score }))
      .filter(opponent => opponent.peer !== owner);
    summary.peer = summary.opponents.find(opponent => opponent.score === summary.opponentScore).peer;
  }
  if (game.resignation) {
    const self = game.resignation.players.includes(owner);
    summary.resigned = game.resignation.players.length > 1 ? "both" : self ? "self" : "opponent";
  }
  return summary;
}

const RESIGNED = new Set(["self", "opponent", "both"]);

function validSummary(summary) {
  return summary && GAME_ID.test(summary.gameId) && KEY.test(summary.peer)
    && (summary.resigned === undefined || RESIGNED.has(summary.resigned))
    && Number.isSafeInteger(summary.score) && Number.isSafeInteger(summary.opponentScore)
    && Array.isArray(summary.words) && summary.words.length <= 10000
    && summary.words.every(word => typeof word === "string" && /^[A-Z]{2,15}$/.test(word))
    && Number.isSafeInteger(summary.sevenLetterPlays) && summary.sevenLetterPlays >= 0
    && (summary.opponents === undefined || (Array.isArray(summary.opponents) && summary.opponents.length >= 2
      && summary.opponents.length <= 3
      && summary.opponents.every(opponent => opponent && KEY.test(opponent.peer) && Number.isSafeInteger(opponent.score))
      && new Set(summary.opponents.map(opponent => opponent.peer)).size === summary.opponents.length
      && summary.opponents.some(opponent => opponent.peer === summary.peer && opponent.score === summary.opponentScore)
      && Math.max(...summary.opponents.map(opponent => opponent.score)) === summary.opponentScore))
    && (summary.bestPlay === null || (summary.bestPlay && Number.isSafeInteger(summary.bestPlay.score)
      && summary.bestPlay.score >= 0 && Array.isArray(summary.bestPlay.words)
      && summary.bestPlay.words.length > 0 && summary.bestPlay.words.length <= 8
      && summary.bestPlay.words.every(word => typeof word === "string" && /^[A-Z]{2,15}$/.test(word))));
}

export function mergeSummaries(...groups) {
  const games = new Map();
  for (const group of groups) {
    if (!Array.isArray(group)) throw new Error("Invalid game statistics.");
    for (const summary of group) {
      if (!validSummary(summary)) throw new Error("Invalid completed-game statistics.");
      const previous = games.get(summary.gameId);
      if (previous && canonicalJson(previous) !== canonicalJson(summary)) {
        throw new Error("Conflicting statistics for the same game need attention.");
      }
      games.set(summary.gameId, summary);
    }
  }
  return [...games.values()];
}

export function aggregateStats(summaries) {
  const games = mergeSummaries(summaries);
  const overall = record();
  const friends = new Map();
  let bestGame = null;
  let bestPlay = null;
  let longestWord = null;
  const uniqueWords = new Set();
  let wordCount = 0;
  let sevenLetterPlays = 0;
  let totalPoints = 0;
  for (const game of games) {
    addRecord(overall, game);
    const opponents = game.opponents ?? [{ peer: game.peer, score: game.opponentScore }];
    for (const opponent of opponents) {
      if (!friends.has(opponent.peer)) friends.set(opponent.peer, record());
      addRecord(friends.get(opponent.peer), { ...game, opponentScore: opponent.score });
    }
    totalPoints += game.score;
    sevenLetterPlays += game.sevenLetterPlays;
    if (!bestGame || game.score > bestGame.score) bestGame = { gameId: game.gameId, peer: game.peer, score: game.score, opponentScore: game.opponentScore };
    if (game.bestPlay && (!bestPlay || game.bestPlay.score > bestPlay.score)) bestPlay = { gameId: game.gameId, ...game.bestPlay };
    for (const word of game.words) {
      wordCount++;
      uniqueWords.add(word.toUpperCase());
      if (!longestWord || word.length > longestWord.word.length) longestWord = { gameId: game.gameId, word };
    }
  }
  return {
    overall: finishRecord(overall),
    friends: [...friends].map(([peer, value]) => ({ peer, ...finishRecord(value) })),
    bestGame, bestPlay, longestWord, sevenLetterPlays, wordsPlayed: wordCount,
    uniqueWords: uniqueWords.size, totalPoints, averageScore: games.length ? totalPoints / games.length : null
  };
}

export function statsForGames(summaries, games, owner) {
  const saved = mergeSummaries(summaries);
  if (!Array.isArray(games) || !KEY.test(owner)) throw new Error("Invalid game history for statistics.");
  const histories = new Map(games.map(game => [game.id, game]));
  const included = [];
  let excluded = 0;
  let unavailable = 0;
  for (const summary of saved) {
    const game = histories.get(summary.gameId);
    if (!game) {
      unavailable++;
      included.push(summary);
    } else if (game.status !== "finished"
      || canonicalJson(summarizeGame(game, owner)) !== canonicalJson(summary)) {
      excluded++;
    } else {
      included.push(summary);
    }
  }
  return { stats: aggregateStats(included), excluded, unavailable };
}

function record() {
  return { wins: 0, losses: 0, ties: 0 };
}

function addRecord(record, game) {
  if (game.resigned === "self") record.losses++;
  else if (game.resigned === "opponent") record.wins++;
  else if (game.resigned === "both") record.ties++;
  else if (game.score > game.opponentScore) record.wins++;
  else if (game.score < game.opponentScore) record.losses++;
  else record.ties++;
}

function finishRecord(record) {
  const played = record.wins + record.losses + record.ties;
  return {
    ...record, played,
    winPercentage: played ? 100 * record.wins / played : null,
    winLossRatio: record.losses ? `${record.wins}:${record.losses}` : null
  };
}
