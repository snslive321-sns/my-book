const CACHE_NAME = "taysir-audiobook-v2";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/reader-extra.css",
  "./assets/reader-app.js",
  "./assets/study-data.js",
  "./assets/search-index.js",
  "./taysir_al_mustalah_part1_p1_38.html",
  "./taysir_al_mustalah_part2_p39_70.html",
  "./taysir_al_mustalah_part3_p71_100.html",
  "./taysir_al_mustalah_part4_p101_130.html",
  "./taysir_al_mustalah_part5_p131_158.html",
  "./taysir_al_mustalah_part6_p159_183.html"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        if (resp && resp.status === 200 && event.request.url.startsWith(self.location.origin)) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return resp;
      });
    })
  );
});
