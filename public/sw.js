// HSSE Fittings service worker – lets the app open and work with no signal.
// Bump VERSION when you change this file.
const VERSION = "ms-v7";
const CORE = ["/", "/index.html", "/manifest.webmanifest", "/company-logo.jpg", "/header-logo.png", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The page sends the files it already loaded so they are cached straight away.
self.addEventListener("message", (e) => {
  if (e.data?.type === "CACHE_URLS") {
    caches.open(VERSION).then((c) =>
      Promise.all(e.data.urls.map((u) => c.match(u).then((hit) => hit || c.add(new Request(u, { mode: u.startsWith(self.location.origin) ? "same-origin" : "no-cors" })).catch(() => {}))))
    );
  }
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/.netlify/")) return; // never cache the sync API

  // Live parts list: always try the network first, fall back to the last copy
  if (url.pathname === "/catalog.json") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          if (res.ok) caches.open(VERSION).then((c) => c.put("/catalog.json", copy));
          return res;
        })
        .catch(() => caches.match("/catalog.json"))
    );
    return;
  }

  // Pages: network first (get updates), fall back to cached app shell when offline
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  // Build files, images, Google Fonts: cache first, then network (and remember it)
  const cacheable = url.origin === self.location.origin || url.hostname.endsWith("fonts.googleapis.com") || url.hostname.endsWith("fonts.gstatic.com");
  if (!cacheable) return;
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === "opaque") {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
