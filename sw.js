// Offline support. Network first (so updates show straight away),
// falling back to the cached copy when there is no connection.
// App files only: user data lives in IndexedDB and is never touched here.
const CACHE = "csm-v5";
// The cut-out tool (~45 MB) is fetched on first use and kept in its own cache,
// so app updates don't download it again. Change this only when a file in
// vendor/ changes.
const AI_CACHE = "csm-ai-1";
const AI_PATH = "/vendor/";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "js/main.js",
  "js/crop.js",
  "js/sizing.js",
  "js/resample.js",
  "js/quantize.js",
  "js/color.js",
  "js/dmc.js",
  "js/palette.js",
  "js/mono.js",
  "js/symbols.js",
  "js/chart.js",
  "js/export.js",
  "js/pdf.js",
  "js/store.js",
  "js/mask.js",
  "js/clean.js",
  "js/segment.js",
  "js/segment-worker.js",
  "js/backstitch.js",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      // Remove only our own out-of-date caches.
      .then((keys) => Promise.all(keys
        .filter((k) => (k.startsWith("csm-v") && k !== CACHE) || (k.startsWith("csm-ai-") && k !== AI_CACHE))
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes(AI_PATH)) {
    // Cache first: these files are large and never change under the same name.
    e.respondWith(
      caches.open(AI_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok && res.status === 200) c.put(req, res.clone());
        return res;
      })))
    );
    return;
  }
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
