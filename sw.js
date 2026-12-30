const CACHE = "wordwell-local-v20";
const ASSETS = ["./", "./index.html", "./styles.css", "./boot.js", "./app.js", "./engine.mjs", "./definitions.mjs", "./relay-check.mjs", "./third-party-licenses.txt", "./data/words.txt", "./data/words-v1.txt", "./data/word-list-license.txt", "./data/definitions.json", "./data/definitions-license.txt", "./data/wiktionary-definitions.json", "./data/wiktionary-license.txt", "./manifest.webmanifest", "./brand-logo.png", "./fonts/literata.woff2", "./fonts/figtree.woff2", "./fonts/fonts-license.txt", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("wordwell-local-") && key !== CACHE).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request))
    .then(cached => cached || fetch(event.request)));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clients => {
    const app = clients.find(client => client.url.startsWith(self.registration.scope) && "focus" in client);
    return app ? app.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
