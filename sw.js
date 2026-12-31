const CACHE = "bujo-habits-v29";
const ASSETS = [
  "./", "./index.html", "./manifest.json", "./icon.svg",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png",
  "./art/bg-journal.jpg", "./art/hero.jpg", "./art/spiritual.jpg",
  "./art/fitness.jpg", "./art/mindfulness.jpg", "./art/wellness.jpg",
  "./art/creative.jpg", "./art/nature.jpg", "./art/focus.jpg", "./art/home.jpg",
  "./art/cal-winter.jpg", "./art/cal-spring.jpg", "./art/cal-summer.jpg", "./art/cal-autumn.jpg",
  "./doodles/01.jpg", "./doodles/02.jpg", "./doodles/03.jpg", "./doodles/04.jpg",
  "./doodles/05.jpg", "./doodles/06.jpg", "./doodles/07.jpg", "./doodles/08.jpg",
  "./doodles/09.jpg", "./doodles/10.jpg", "./doodles/11.jpg", "./doodles/12.jpg",
  "./config.js", "./google-sync.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  let reqUrl;
  try {
    reqUrl = new URL(event.request.url);
  } catch {
    return;
  }
  if (reqUrl.origin !== self.location.origin) return;

  // Network-first so phones always get the latest deployed version immediately
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, clone));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(event.request, { ignoreSearch: true });
        if (cached) return cached;
        if (event.request.mode === "navigate") {
          const shell = await caches.match("./index.html");
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
