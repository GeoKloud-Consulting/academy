"use strict";

// The portal is online-first. Only this public reconnect screen and its logo
// are stored in CacheStorage. Never cache account pages, API calls, tokens,
// chat or course payloads, or signed storage links.
const CACHE_PREFIX = "gk-academy-portal-offline-";
const CACHE_NAME = CACHE_PREFIX + "v1";
const OFFLINE_PAGE = "/portal/offline.html";
const OFFLINE_ICON = "/portal/icons/app-192.png";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache =>
    cache.addAll([OFFLINE_PAGE, OFFLINE_ICON])
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Only the exact, public offline icon is served from the tiny static cache.
  if (url.pathname === OFFLINE_ICON && url.search === "" && request.destination === "image") {
    event.respondWith(caches.open(CACHE_NAME).then(cache => cache.match(OFFLINE_ICON))
      .then(response => response || fetch(request)));
    return;
  }
  // Network-first navigations; the worker deliberately does not intercept
  // JavaScript/API requests or cache any successful navigation response.
  if (request.mode !== "navigate" ||
      !(url.pathname === "/portal" || url.pathname.startsWith("/portal/"))) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    const offline = await cache.match(OFFLINE_PAGE);
    return offline || new Response("GeoKloud Academy is offline. Reconnect and try again.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }));
});
