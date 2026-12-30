import { readMessages } from "./inbox.mjs";
import { messageSent, queueMessage, readOutbox } from "./outbox.mjs";
import { deriveGames, DICTIONARY_FILES, makeGameRequest } from "./game-history.mjs";
import { createFreshDraft, createTurn, createTurnFromDraft, verifyFreshDraft } from "./turns.mjs";
import { readDraft, writeDraft } from "./draft-store.mjs";
import { makeChatBody } from "./chat.mjs";

export class GameService {
  constructor(friends, { dictionaries, onChange } = {}) {
    if (!friends || !(dictionaries instanceof Map)
      || [...DICTIONARY_FILES.keys()].some(hash => typeof dictionaries.get(hash)?.has !== "function")
      || typeof onChange !== "function") throw new Error("The verified game dictionary is not ready.");
    this.friends = friends;
    this.dictionaries = dictionaries;
    this.onChange = onChange;
  }

  async games() {
    const friends = this.friends.state();
    const messages = readMessages(this.friends.secret, this.friends.storage);
    const delivery = new Map(readOutbox(this.friends.secret, this.friends.storage)
      .map(item => [item.id, messageSent(item) ? "sent" : "not-sent"]));
    const games = await deriveGames(messages, this.friends.owner, new Set(friends.friends.map(friend => friend.pubkey)),
      this.dictionaries, delivery);
    return { games, incomplete: friends.incomplete, statuses: friends.statuses };
  }

  async requestGame(pubkeys, { hardcore = false } = {}) {
    const item = await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const selected = Array.isArray(pubkeys) ? pubkeys : [pubkeys];
      if (selected.length < 1 || selected.length > 3 || new Set(selected).size !== selected.length) {
        throw new Error("Choose one to three different friends.");
      }
      const friends = this.friends.state().friends;
      const players = selected.map(pubkey => friends.find(player => player.pubkey === pubkey));
      if (players.some(player => !player)) throw new Error("Choose accepted friends.");
      const body = await makeGameRequest([this.friends.profile.name, ...players.map(player => player.name)], { hardcore });
      return queueMessage(this.friends.secret, selected, "game-request", body, {
        storage: this.friends.storage, locks: this.friends.locks
      });
    });
    this.onChange();
    return this.friends.retry(item.id);
  }

  async respondGame(id, decision) {
    if (!["accept", "decline"].includes(decision)) throw new Error("Choose accept or decline.");
    const item = await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const { games } = await this.games();
      const game = games.find(entry => entry.id === id);
      if (!game || game.status !== "pending" || !game.canRespond) {
        throw new Error("That game invitation can’t be answered right now.");
      }
      const request = readMessages(this.friends.secret, this.friends.storage).find(message => message.id === game.requestId);
      return queueMessage(this.friends.secret, game.players.filter(key => key !== this.friends.owner), "game-response", {
        gameId: game.id, requestId: game.requestId, initialHash: request.body.initial.hash, decision
      }, { storage: this.friends.storage, locks: this.friends.locks });
    });
    this.onChange();
    return this.friends.retry(item.id);
  }

  async commitTurn(id, action, { expectedHead, expectedDraftHash } = {}) {
    if (!action || typeof action !== "object") throw new Error("Choose a turn action.");
    const item = await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const { games, incomplete, statuses } = await this.games();
      const game = games.find(entry => entry.id === id);
      if (!game || game.status !== "active" || game.players[game.state.currentPlayer] !== this.friends.owner) {
        throw new Error("This game is not ready for your turn.");
      }
      if (expectedHead !== undefined && game.head !== expectedHead) {
        throw new Error("The game changed since you opened this turn. Review the updated board.");
      }
      if (incomplete || !statuses.some(status => status.state === "ready")) {
        throw new Error("Check for game updates before sending a turn.");
      }
      const saved = await this.currentDraft(game);
      if (expectedDraftHash !== undefined && (saved?.draft.hash ?? null) !== expectedDraftHash) {
        throw new Error("Your saved fresh tiles changed in another tab. Open the turn again.");
      }
      if (saved && saved.pendingDraws) throw new Error("Wait for the new letters to finish appearing.");
      if (!saved && action.fresh) throw new Error("Save fresh tiles before ending the turn.");
      const dictionary = this.dictionaries.get(game.dictionary);
      const turn = saved
        ? await createTurnFromDraft(game.state, saved.draft, action, dictionary)
        : await createTurn(game.state, action, dictionary);
      return queueMessage(this.friends.secret, game.players.filter(key => key !== this.friends.owner), "turn", {
        gameId: game.id, requestId: game.requestId, rules: game.rules, dictionary: game.dictionary,
        previousId: game.head, turnNumber: game.state.turn, turn
      }, { storage: this.friends.storage, locks: this.friends.locks });
    });
    this.onChange();
    return this.friends.retry(item.id);
  }

  async resign(id, { expectedHead } = {}) {
    const item = await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const { games, incomplete, statuses } = await this.games();
      const game = games.find(entry => entry.id === id);
      if (!game || game.status !== "active") throw new Error("Only games in progress can be resigned.");
      if (expectedHead !== undefined && game.head !== expectedHead) {
        throw new Error("The game changed since you chose to resign. Review it and try again.");
      }
      if (incomplete || !statuses.some(status => status.state === "ready")) {
        throw new Error("Check for game updates before resigning.");
      }
      return queueMessage(this.friends.secret, game.players.filter(key => key !== this.friends.owner), "resign", {
        gameId: game.id, requestId: game.requestId, rules: game.rules, dictionary: game.dictionary,
        previousId: game.head, turnNumber: game.state.turn
      }, { storage: this.friends.storage, locks: this.friends.locks });
    });
    this.onChange();
    return this.friends.retry(item.id);
  }

  async sendGameChat(id, text) {
    const { games } = await this.games();
    const game = games.find(entry => entry.id === id);
    if (!game || !game.state || !game.head) {
      throw new Error("Messages are available once a game has been accepted.");
    }
    const item = await queueMessage(this.friends.secret, game.players.filter(key => key !== this.friends.owner),
      "chat", makeChatBody(text, { gameId: game.id }), {
        storage: this.friends.storage, locks: this.friends.locks
      });
    this.onChange();
    return this.friends.retry(item.id);
  }

  async currentDraft(game) {
    const saved = readDraft(this.friends.secret, game.id, this.friends.storage);
    if (!saved) return null;
    if (saved.parentId === game.head) {
      await verifyFreshDraft(game.state, saved.draft);
      return saved;
    }
    const previous = saved.parentId === game.acceptanceId ? game.initialState
      : game.turns.find(message => message.id === saved.parentId)?.body.turn.state;
    if (!previous) throw new Error("Your saved fresh tiles need missing game history. They have not been discarded.");
    await verifyFreshDraft(previous, saved.draft);
    const committed = game.turns.find(message => message.author === this.friends.owner
      && message.body.previousId === saved.parentId && message.body.turn.transcript.fresh
      && saved.draft.random.every((value, index) => message.body.turn.transcript.random[index] === value));
    if (committed) return null;
    throw new Error("Your saved fresh tiles conflict with newer game history. They have not been discarded.");
  }

  async freshTiles(id, { expectedHead } = {}) {
    const saved = await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const { games, incomplete, statuses } = await this.games();
      const game = games.find(entry => entry.id === id);
      if (!game || game.status !== "active" || game.players[game.state.currentPlayer] !== this.friends.owner) {
        throw new Error("This game is not ready for fresh tiles.");
      }
      if (expectedHead !== undefined && game.head !== expectedHead) {
        throw new Error("The game changed since you opened this turn. Review the updated board.");
      }
      if (incomplete || !statuses.some(status => status.state === "ready")) {
        throw new Error("Check for game updates before drawing fresh tiles.");
      }
      if (await this.currentDraft(game)) throw new Error("Fresh tiles have already been used this turn.");
      const draft = await createFreshDraft(game.state);
      const value = { version: 1, owner: this.friends.owner, gameId: id, parentId: game.head, draft, pendingDraws: 7 };
      writeDraft(this.friends.secret, value, this.friends.storage);
      return value;
    });
    this.onChange();
    return saved;
  }

  async updateDrawProgress(id, count, { expectedHead } = {}) {
    await this.friends.locks.request(`roof-tiles-game-action:${this.friends.owner}`, async () => {
      const saved = readDraft(this.friends.secret, id, this.friends.storage);
      if (!saved || !Number.isInteger(count) || count < 0 || count > saved.pendingDraws) {
        throw new Error("Invalid fresh-tiles draw progress.");
      }
      if (expectedHead !== undefined && saved.parentId !== expectedHead) {
        throw new Error("The saved turn changed in another tab. Open it again.");
      }
      writeDraft(this.friends.secret, { ...saved, pendingDraws: count }, this.friends.storage);
    });
    this.onChange();
  }
}
