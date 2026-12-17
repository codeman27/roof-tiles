import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./sw.js", import.meta.url), "utf8");

function worker({ failInstall = false } = {}) {
  const handlers = {};
  const calls = { skipped: 0, claimed: 0, deleted: [], opened: [], focused: 0 };
  const cache = {
    async addAll(requests) {
      assert.ok(requests.length > 10);
      assert.ok(requests.every(request => request.cache === "reload"));
      for (const asset of ["./boot.js", "./definitions.mjs", "./relay-check.mjs", "./third-party-licenses.txt", "./data/definitions.json", "./data/definitions-license.txt", "./data/wiktionary-definitions.json", "./data/wiktionary-license.txt"]) {
        assert.ok(requests.some(request => request.url === asset), `${asset} must be available offline`);
      }
      if (failInstall) throw new Error("Offline shell could not download.");
      calls.precached = true;
    },
    async match() { return "current build"; }
  };
  vm.runInNewContext(source, {
    self: {
      location: { origin: "https://example.test" },
      registration: { scope: "https://example.test/app/" },
      addEventListener(type, handler) { handlers[type] = handler; },
      async skipWaiting() {
        assert.equal(calls.precached, true);
        calls.skipped++;
      },
      clients: {
        async claim() { calls.claimed++; },
        async matchAll() { return calls.windows ?? []; },
        async openWindow(url) { calls.newWindow = url; }
      }
    },
    caches: {
      async open(name) { calls.opened.push(name); return cache; },
      async keys() { return [calls.opened[0], "wordwell-local-v12", "another-app"]; },
      async delete(name) { calls.deleted.push(name); }
    },
    Request: class {
      constructor(url, options) { this.url = url; this.cache = options.cache; }
    },
    fetch() { throw new Error("Unexpected network fallback."); },
    URL
  });
  return {
    calls,
    dispatch(type, request) {
      let result;
      handlers[type]({
        request, notification: { close() { calls.closed = true; } },
        waitUntil(promise) { result = promise; },
        respondWith(promise) { result = promise; }
      });

      return result;
    }
  };
}

test("notification clicks focus the app or open it if needed", async () => {
  const sw = worker();
  sw.calls.windows = [{ url: "https://example.test/app/", focus() { sw.calls.focused++; } }];
  await sw.dispatch("notificationclick");
  assert.equal(sw.calls.closed, true);
  assert.equal(sw.calls.focused, 1);
  sw.calls.windows = [];
  await sw.dispatch("notificationclick");
  assert.equal(sw.calls.newWindow, "https://example.test/app/");
});

test("updates activate after precaching without waiting for old tabs", async () => {
  const sw = worker();
  await sw.dispatch("install");
  assert.equal(sw.calls.skipped, 1);
  await sw.dispatch("activate");
  assert.deepEqual(sw.calls.deleted, ["wordwell-local-v12"]);
  assert.equal(sw.calls.claimed, 1);
});

test("a failed offline download does not activate the update", async () => {
  const sw = worker({ failInstall: true });
  await assert.rejects(sw.dispatch("install"), /could not download/);
  assert.equal(sw.calls.skipped, 0);
});

test("fetch uses the current build cache, not caches left by another worker", async () => {
  const sw = worker();
  const result = await sw.dispatch("fetch", { method: "GET", url: "https://example.test/app.js" });
  assert.equal(result, "current build");
  assert.match(sw.calls.opened[0], /^wordwell-local-/);
  assert.equal(sw.dispatch("fetch", { method: "POST", url: "https://example.test/" }), undefined);
  assert.equal(sw.dispatch("fetch", { method: "GET", url: "https://other.test/" }), undefined);
});
