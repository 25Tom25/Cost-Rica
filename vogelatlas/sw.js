// Offline-Betrieb für den Vogelatlas.
// - App-Dateien: sofort aus dem Cache, im Hintergrund aktualisiert.
// - Fotos (Wikimedia) und Kartenkacheln (OSM): einmal geladen, bleiben sie offline verfügbar.
// - Wikipedia-/Commons-Abfragen: Netz zuerst, sonst letzter Stand.
const APP = "vogelatlas-app-v1";
const MEDIA = "vogelatlas-media-v1";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "data.js", "manifest.webmanifest",
  "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css",
  "vendor/leaflet/images/layers.png", "vendor/leaflet/images/layers-2x.png",
  "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png",
];
const MEDIA_HOSTS = ["upload.wikimedia.org", "tile.openstreetmap.org"];
const API_HOSTS = ["en.wikipedia.org", "commons.wikimedia.org"];
const MEDIA_MAX = 1200;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== APP && k !== MEDIA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MEDIA_MAX) await Promise.all(keys.slice(0, keys.length - MEDIA_MAX).map((k) => cache.delete(k)));
}
const cacheable = (res) => res && res.ok && res.type === "cors";

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(APP).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || (req.mode === "navigate" ? c.match("index.html") : Response.error());
    }));
    return;
  }

  if (MEDIA_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(MEDIA).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (cacheable(res)) { c.put(req, res.clone()); e.waitUntil(trim(c)); }
        return res;
      } catch { return Response.error(); }
    }));
    return;
  }

  if (API_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(MEDIA).then(async (c) => {
      try {
        const res = await fetch(req);
        if (cacheable(res)) c.put(req, res.clone());
        return res;
      } catch { return (await c.match(req)) || Response.error(); }
    }));
  }
});
