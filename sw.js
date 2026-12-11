const prefix = "sokan-gym:" + self.registration.scope + ":";
const cacheName = prefix + "3c0f3dc33185e381a0710293ce7a956d6f95e25a5f08904720a62d2b370a73a3";
const paths = ["./", "./index.html", "./app.js", "./coach.js", "./style.css", "./program.js", "./body.js", "./manifest.webmanifest", "./icon.png"];
const urls = new Set(paths.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    paths.map(path => new Request(new URL(path, self.registration.scope), {cache: "reload"}))
  )));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const asset = url.origin + url.pathname;
  if (event.request.method !== "GET" || !urls.has(asset)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const hit = await cache.match(asset);
    return hit || fetch(event.request);
  })());
});
self.addEventListener("message", event => {
  if (event.data === "skipWaiting") self.skipWaiting();
});
