import { getPublicKey } from "nostr-tools/pure";
import { PROFILE_RELAYS, normalizeFriendCode, normalizeName } from "./identity.mjs";
import { privateKeyBytes } from "./messaging.mjs";
import { readMessages, receiveMessage } from "./inbox.mjs";
import { messageSent, queueMessage, readOutbox, retryMessage } from "./outbox.mjs";
import { RelaySession } from "./relay-session.mjs";
import { deriveFriendships } from "./social.mjs";
import { makeChatBody } from "./chat.mjs";

export class FriendService {
  constructor(profile, { storage = globalThis.localStorage, locks = globalThis.navigator?.locks,
    onChange, onMessage, Session = RelaySession } = {}) {
    if (!profile || profile.status !== "ready" || typeof onChange !== "function" || !locks) {
      throw new Error("A saved name and supported browser are required.");
    }
    this.secret = privateKeyBytes(profile.secret);
    this.owner = getPublicKey(this.secret);
    if (profile.event?.pubkey !== this.owner) throw new Error("The saved name does not match this account.");
    this.profile = { name: normalizeName(profile.name), code: normalizeFriendCode(profile.code) };
    if (this.profile.code !== `${this.profile.name}-${this.profile.code.slice(-4)}`) throw new Error("Invalid saved name.");
    this.storage = storage;
    this.locks = locks;
    this.onChange = onChange;
    this.statuses = new Map(PROFILE_RELAYS.map(url => [url, { state: "offline" }]));
    this.retrying = new Map();
    this.sessions = new Map(PROFILE_RELAYS.map(url => [url, new Session(url, this.owner, {
      onEvent: async (event, { live = false } = {}) => {
        const result = await this.locks.request(`roof-tiles-game-action:${this.owner}`, async () =>
          receiveMessage(this.secret, event, { storage: this.storage, locks: this.locks }));
        if (result.accepted && !result.duplicate) {
          this.onChange();
          if (live && onMessage) await onMessage(result.message);
        }
      },
      onStatus: status => {
        this.statuses.set(url, status);
        this.onChange();
        if (status.state === "ready") this.retryPending();
      }
    })]));
  }

  start() {
    for (const session of this.sessions.values()) session.start();
  }

  stop() {
    for (const session of this.sessions.values()) session.stop();
  }

  state() {
    const outbox = readOutbox(this.secret, this.storage);
    const own = new Map(outbox.map(item => [item.id, item]));
    const all = readMessages(this.secret, this.storage);
    const uncertain = all.filter(message => message.author === this.owner
      && message.type === "friend-response" && (!own.has(message.id) || !messageSent(own.get(message.id))));
    const eligible = all.filter(message => !uncertain.includes(message));
    const social = deriveFriendships(eligible, this.owner);
    return {
      ...social,
      requests: social.requests.map(request => {
        const response = uncertain.find(message => message.body.requestId === request.id);
        return {
          ...request,
          delivery: request.outgoing ? (own.has(request.id) ? (messageSent(own.get(request.id)) ? "sent" : "not-sent") : "unknown") : null,
          responsePending: Boolean(response),
          responsePendingId: response && own.has(response.id) ? response.id : null
        };
      }),
      incomplete: social.missing.length > 0 || uncertain.some(message => !own.has(message.id)),
      statuses: [...this.statuses.entries()].map(([url, status]) => ({ url, ...status }))
    };
  }

  async requestFriend(friend) {
    if (!friend || !/^[0-9a-f]{64}$/.test(friend.pubkey) || friend.pubkey === this.owner
      || normalizeName(friend.name) !== friend.name || normalizeFriendCode(friend.code) !== friend.code
      || friend.code !== `${friend.name}-${friend.code.slice(-4)}`) throw new Error("Choose a valid, different player.");
    const item = await this.locks.request(`roof-tiles-friend-action:${this.owner}`, async () => {
      const state = this.state();
      if (state.friends.some(item => item.pubkey === friend.pubkey)) throw new Error("You’re already friends.");
      if (state.requests.some(item => item.pubkey === friend.pubkey && ["pending", "conflict"].includes(item.status))) {
        throw new Error("A friend request is already pending for this player.");
      }
      return queueMessage(this.secret, friend.pubkey, "friend-request", {
        ...this.profile, target: { name: friend.name, code: friend.code }
      }, { storage: this.storage, locks: this.locks });
    });
    this.onChange();
    return this.retry(item.id);
  }

  async respond(requestId, decision) {
    if (!["accept", "decline"].includes(decision)) throw new Error("Choose accept or decline.");
    const item = await this.locks.request(`roof-tiles-friend-action:${this.owner}`, async () => {
      const request = this.state().requests.find(item => item.id === requestId);
      if (!request || request.outgoing || request.status !== "pending" || request.responsePending) {
        throw new Error("That request can’t be answered right now.");
      }
      return queueMessage(this.secret, request.pubkey, "friend-response", {
        ...this.profile, requestId, decision
      }, { storage: this.storage, locks: this.locks });
    });
    this.onChange();
    return this.retry(item.id);
  }

  async sendChat(recipient, text, { gameId = null } = {}) {
    if (typeof recipient !== "string" || !/^[0-9a-f]{64}$/.test(recipient) || recipient === this.owner) {
      throw new Error("Choose an accepted friend.");
    }
    const body = makeChatBody(text, { gameId });
    const item = await this.locks.request(`roof-tiles-chat-action:${this.owner}`, async () => {
      const friend = this.state().friends.find(entry => entry.pubkey === recipient);
      if (!friend) throw new Error("Choose an accepted friend.");
      return queueMessage(this.secret, recipient, "chat", body, {
        storage: this.storage, locks: this.locks
      });
    });
    this.onChange();
    return this.retry(item.id);
  }

  retry(id) {
    if (this.retrying.has(id)) return this.retrying.get(id);
    const promise = (async () => {
      try {
        return await retryMessage(this.secret, id, {
          storage: this.storage, locks: this.locks,
          publish: (url, event) => this.sessions.get(url).publish(event)
        });
      } finally {
        this.retrying.delete(id);
        this.onChange();
      }
    })();
    this.retrying.set(id, promise);
    this.onChange();
    return promise;
  }

  retryPending() {
    let items;
    try {
      items = readOutbox(this.secret, this.storage);
    } catch (error) {
      this.statuses.set("storage", { state: "error", message: error.message });
      this.onChange();
      return;
    }
    for (const item of items) {
      if (this.retrying.has(item.id)
        || (item.accepted.recipient.length === PROFILE_RELAYS.length && item.accepted.sender.length === PROFILE_RELAYS.length)) continue;
      this.retry(item.id).catch(error => {
        this.statuses.set("outbox", { state: "error", message: error.message });
        this.onChange();
      });
    }
  }
}
