const CACHE = "bujo-habits-v22";
const ASSETS = [
  "./", "./index.html", "./manifest.json", "./icon.svg",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png",
  "./art/bg-journal.jpg", "./art/hero.jpg", "./art/spiritual.jpg",
  "./art/fitness.jpg", "./art/mindfulness.jpg", "./art/wellness.jpg",
  "./art/creative.jpg", "./art/nature.jpg", "./art/focus.jpg", "./art/home.jpg", "./art/cal-winter.jpg", "./art/cal-spring.jpg", "./art/cal-summer.jpg", "./art/cal-autumn.jpg",
  "./config.js", "./google-sync.js"
];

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
  const url = event.request.url;
  if (url.includes("googleapis.com") || url.includes("accounts.google.com")) return;

  // Network-first so phones always get the latest deployed version immediately
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && event.request.method === "GET") {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
