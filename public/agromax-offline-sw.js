const cacheName = "agromax-offline-shell-v8";
const offlinePage = "/agromax-offline.html";
const offlineScript = "/agromax-offline.js";
const operationScript = "/agromax-operation-offline.js";
const scout = ["/agromax-scout.html", "/agromax-scout.js", "/agromax-scout-store.js", "/agromax-scout.css"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName)
    .then((cache) => cache.addAll([offlinePage, offlineScript, operationScript,...scout]))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.delete("agromax-offline-shell-v1"),
    caches.delete("agromax-offline-shell-v2"),
    caches.delete("agromax-offline-shell-v3"),
    caches.delete("agromax-offline-shell-v4"),
    caches.delete("agromax-offline-shell-v5"),
    caches.delete("agromax-offline-shell-v6"),
    caches.delete("agromax-offline-shell-v7"),
  ]).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  if (url.pathname === offlinePage || url.pathname === offlineScript || url.pathname === operationScript || scout.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async (cache) =>
      await cache.match(url.pathname) || fetch(event.request)));
  } else if (event.request.mode === "navigate" && url.pathname === "/") {
    event.respondWith((async () => {
      const delays=url.searchParams.get("resume")==="offline" ? [0,300,700] : [0];
      for (const delay of delays) {
        if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
        try { return await fetch(event.request); } catch {}
      }
      return await (await caches.open(cacheName)).match(offlinePage) || Response.error();
    })());
  }
});
