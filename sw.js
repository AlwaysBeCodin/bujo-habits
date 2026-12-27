const CACHE = "bujo-habits-v2";
const ASSETS = ["./", "./index.html", "./manifest.json", "./icon.svg", "./config.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // Always let Google API / OAuth traffic go straight to the network
  const url = event.request.url;
  if (url.includes("googleapis.com") || url.includes("accounts.google.com")) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
