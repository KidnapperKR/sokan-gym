const prefix = "sokan-gym:" + self.registration.scope + ":";
const cacheName = prefix + "79dfc755668e4c6282b36b491efc60f79eb4bc062222b6e7a3930485423f468a";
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
