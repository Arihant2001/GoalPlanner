const CACHE_NAME = "goalplanner-v3";
const ASSETS_TO_CACHE = [
  "/static/css/components.css",
  "/static/css/style.css",
  "/static/js/core/app.js",
  "/static/js/grid/matrix.js",
  "/static/js/checklist/checklist.js",
  "/static/js/profile/heatmap.js",
  "/manifest.json"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(ASSETS_TO_CACHE).catch(err => console.log("SW precache error:", err));
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  // Never cache API calls; network first with cache fallback for static assets
  if (event.request.method === "GET") {
    const url = new URL(event.request.url);
    if (url.pathname.startsWith("/api/")) {
      return;
    }
    event.respondWith(
      fetch(event.request)
        .then(response => {
          const resClone = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, resClone);
          });
          return response;
        })
        .catch(() => caches.match(event.request))
    );
  }
});
