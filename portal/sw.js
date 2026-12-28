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

// Push messages carry only a kind and opaque job identifier; no sender,
// cohort, message content or destination URL is exposed on a lock screen.
self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let payload = {};
    try { payload = event.data?.json() || {}; } catch (_) {}
    const valid = typeof payload.job === "string" && /^[a-f0-9]{32}$/.test(payload.job);
    const body = payload.kind === "group"
      ? "You have new group chat messages. Open the portal to read them."
      : "You have a new chat message. Open the portal to read it.";
    await self.registration.showNotification("GeoKloud Academy", {
      body, icon: OFFLINE_ICON,
      tag: valid ? "gk-push-" + payload.job : "gk-push-chat",
      renotify: false
    });
  })());
});

self.addEventListener("notificationclick", event => {
  if (!event.notification.tag.startsWith("gk-push-")) return;
  event.notification.close();
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const existing = tabs.find(tab => {
      const url = new URL(tab.url);
      return url.origin === self.location.origin &&
        (url.pathname === "/portal" || url.pathname.startsWith("/portal/"));
    });
    if (existing && "focus" in existing) return existing.focus();
    return self.clients.openWindow("/portal/");
  })());
});
