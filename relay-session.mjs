import { verifyEvent } from "nostr-tools/pure";
import { PROFILE_RELAYS } from "./identity.mjs";

const PAGE_SIZE = 200;
const MAX_PAGES = 50;
const MAX_MESSAGE = 262144;
const INBOX = "roof-tiles-inbox";

export class RelaySession {
  constructor(url, pubkey, { onEvent, onStatus, WebSocketImpl = globalThis.WebSocket, timeoutMs = 12000 } = {}) {
    if (!PROFILE_RELAYS.includes(url) || !/^[0-9a-f]{64}$/.test(pubkey)) throw new Error("Invalid relay or account.");
    if (typeof onEvent !== "function" || typeof onStatus !== "function") throw new Error("Relay callbacks are required.");
    this.url = url;
    this.pubkey = pubkey;
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.WebSocketImpl = WebSocketImpl;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.opening = null;
    this.stopped = true;
    this.retryTimer = null;
    this.attempts = 0;
    this.pending = new Map();
    this.verifications = new Map();
    this.seen = new Set();
    this.pageTimer = null;
    this.processing = Promise.resolve();
    this.backfill = null;
  }

  start() {
    this.stopped = false;
    this.connect().catch(error => this.onStatus({ state: "error", message: error.message }));
  }

  connect() {
    if (this.stopped) return Promise.reject(new Error("Connection is stopped."));
    if (this.socket?.readyState === 1) return Promise.resolve();
    if (this.opening) return this.opening;
    this.onStatus({ state: "connecting" });
    const opening = new Promise((resolve, reject) => {
      let socket;
      try {
        socket = new this.WebSocketImpl(this.url);
      } catch (error) {
        this.scheduleReconnect();
        reject(new Error("Couldn’t open the connection.", { cause: error }));
        return;
      }
      this.socket = socket;
      let opened = false;
      const timer = setTimeout(() => {
        if (!opened) {
          reject(new Error("Connection timed out."));
          socket.close();
        }
      }, this.timeoutMs);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        if (this.stopped || socket !== this.socket) return socket.close();
        opened = true;
        this.attempts = 0;
        this.seen = new Set();
        this.processing = Promise.resolve();
        this.backfill = { page: 0, count: 0, oldest: Infinity, newEvents: 0, complete: false };
        this.onStatus({ state: "checking" });
        try {
          socket.send(JSON.stringify(["REQ", INBOX, { kinds: [1059], "#p": [this.pubkey], limit: PAGE_SIZE }]));
          this.startPageTimer();
          resolve();
        } catch (error) {
          reject(new Error("Couldn’t start checking messages.", { cause: error }));
          socket.close();
        }
      });
      socket.addEventListener("message", event => {
        if (socket !== this.socket || this.stopped) return;
        try {
          this.handleMessage(event.data);
        } catch (error) {
          this.onStatus({ state: "error", message: `Couldn’t process the service response: ${error.message}` });
          socket.close();
        }
      });
      socket.addEventListener("error", () => {
        if (!opened) {
          reject(new Error("Couldn’t connect."));
          socket.close();
        }
      });
      socket.addEventListener("close", () => {
        clearTimeout(timer);
        clearTimeout(this.pageTimer);
        if (!opened) reject(new Error("Connection closed before it opened."));
        if (socket !== this.socket) return;
        this.socket = null;
        for (const pending of this.pending.values()) {
          clearTimeout(pending.timer);
          pending.reject(new Error("Connection closed before the service responded."));
        }
        this.pending.clear();
        this.verifications.clear();
        if (!this.stopped) {
          this.onStatus({ state: "offline", message: "Connection lost. Reconnecting…" });
          this.scheduleReconnect();
        }
      });
    });
    const tracked = opening.finally(() => {
      if (this.opening === tracked) this.opening = null;
    });
    this.opening = tracked;
    return tracked;
  }

  scheduleReconnect() {
    if (this.stopped || this.retryTimer) return;
    const jitter = new Uint32Array(1);
    crypto.getRandomValues(jitter);
    const delay = Math.min(30000, 1000 * 2 ** Math.min(this.attempts++, 5)) + jitter[0] % 500;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect().catch(error => this.onStatus({ state: "error", message: error.message }));
    }, delay);
  }

  startPageTimer() {
    clearTimeout(this.pageTimer);
    this.pageTimer = setTimeout(() => {
      this.onStatus({ state: "incomplete", message: "The service didn’t finish checking messages. Reconnecting…" });
      this.socket?.close();
    }, this.timeoutMs);
  }

  handleMessage(raw) {
    let message;
    try {
      if (typeof raw !== "string" || raw.length > MAX_MESSAGE) throw new Error("Invalid service response.");
      message = JSON.parse(raw);
      if (!Array.isArray(message)) throw new Error("Invalid service response.");
    } catch (error) {
      this.onStatus({ state: "error", message: error.message });
      this.socket?.close();
      return;
    }
    if (message[0] === "OK") {
      const pending = this.pending.get(message[1]);
      if (!pending) return;
      if (message[2] === true) this.finishPublish(message[1]);
      else if (typeof message[3] === "string" && message[3].startsWith("duplicate:")) {
        const sub = `verify-${message[1]}`;
        this.verifications.set(sub, { id: message[1], found: false });
        this.socket.send(JSON.stringify(["REQ", sub, { ids: [message[1]], kinds: [pending.event.kind] }]));
      } else this.finishPublish(message[1], new Error(`Service rejected the message: ${message[3] || "no reason provided"}`));
      return;
    }
    const sub = message[1];
    if (this.verifications.has(sub)) {
      const verification = this.verifications.get(sub);
      if (message[0] === "EVENT" && message[2]?.id === verification.id && verifyEvent(message[2])) verification.found = true;
      if (message[0] === "EOSE" || message[0] === "CLOSED") {
        this.socket.send(JSON.stringify(["CLOSE", sub]));
        this.verifications.delete(sub);
        this.finishPublish(verification.id, verification.found && message[0] === "EOSE"
          ? null : new Error("The service could not confirm the existing message."));
      }
      return;
    }
    if (sub !== INBOX && sub !== `${INBOX}-page`) return;
    if (message[0] === "EVENT") {
      const event = message[2];
      const currentPage = this.backfill && !this.backfill.complete && ((this.backfill.page === 0 && sub === INBOX)
        || (this.backfill.page > 0 && sub === `${INBOX}-page`));
      if (currentPage) {
        this.backfill.count++;
        if (Number.isSafeInteger(event?.created_at) && event.created_at >= 0) {
          this.backfill.oldest = Math.min(this.backfill.oldest, event.created_at);
        }
      }
      if (!event || event.kind !== 1059 || !Number.isSafeInteger(event.created_at)
        || !Array.isArray(event.tags) || !event.tags.some(tag => Array.isArray(tag) && tag[0] === "p" && tag[1] === this.pubkey)
        || !verifyEvent(event)) return;
      if (currentPage && !this.seen.has(event.id)) this.backfill.newEvents++;
      if (!this.seen.has(event.id)) {
        if (this.seen.size >= PAGE_SIZE * MAX_PAGES) {
          this.onStatus({ state: "incomplete", message: "Too many messages to check safely." });
          this.socket.close();
          return;
        }
        this.seen.add(event.id);
        const live = Boolean(this.backfill?.complete && sub === INBOX);
        this.processing = this.processing.then(() => this.onEvent(event, { live }));
        this.processing.catch(error => this.onStatus({ state: "error", message: `Couldn’t save an incoming message: ${error.message}` }));
      }
    } else if (message[0] === "CLOSED") {
      clearTimeout(this.pageTimer);
      if (this.backfill) this.backfill.complete = true;
      this.onStatus({ state: "error", message: `Inbox subscription closed: ${message[2] || "no reason provided"}` });
    } else if (message[0] === "EOSE" && this.backfill && !this.backfill.complete
      && ((this.backfill.page === 0 && sub === INBOX) || (this.backfill.page > 0 && sub === `${INBOX}-page`))) {
      clearTimeout(this.pageTimer);
      if (sub !== INBOX) this.socket.send(JSON.stringify(["CLOSE", sub]));
      if (this.backfill.count < PAGE_SIZE) {
        this.backfill.complete = true;
        const socket = this.socket;
        this.processing.then(() => {
          if (!this.stopped && this.socket === socket) this.onStatus({ state: "ready" });
        },
          error => this.onStatus({ state: "error", message: `Couldn’t save an incoming message: ${error.message}` }));
      } else if (this.backfill.page >= MAX_PAGES || this.backfill.newEvents === 0 || !Number.isFinite(this.backfill.oldest)) {
        this.backfill.complete = true;
        this.onStatus({ state: "incomplete", message: "Some message history could not be checked. Try again later." });
      } else {
        const until = this.backfill.oldest;
        this.backfill = { page: this.backfill.page + 1, count: 0, oldest: Infinity, newEvents: 0, complete: false };
        this.socket.send(JSON.stringify(["REQ", `${INBOX}-page`, {
          kinds: [1059], "#p": [this.pubkey], limit: PAGE_SIZE, until
        }]));
        this.startPageTimer();
      }
    }
  }

  finishPublish(id, error = null) {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    if (error) pending.reject(error);
    else pending.resolve(true);
  }

  async publish(event) {
    if (!event || !verifyEvent(event)) throw new Error("Invalid message to send.");
    await this.connect();
    if (this.pending.has(event.id)) return this.pending.get(event.id).promise;
    let resolve;
    let reject;
    const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
    const timer = setTimeout(() => this.finishPublish(event.id, new Error("Message delivery timed out.")), this.timeoutMs);
    this.pending.set(event.id, { event, promise, resolve, reject, timer });
    try {
      this.socket.send(JSON.stringify(["EVENT", event]));
    } catch (error) {
      this.finishPublish(event.id, new Error("Couldn’t send the message.", { cause: error }));
    }
    return promise;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.pageTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    this.opening = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Connection stopped before the service responded."));
    }
    this.pending.clear();
    this.verifications.clear();
    socket?.close();
  }
}
