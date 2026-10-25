const CACHE = "gr01-offline-v1";
const TILES = "sm-tiles-v1";
const MAX_TILES = 3500;
const TOPO = "sm-topo-v1";
const PHOTOS = "sm-photos-v1";
const MAX_PHOTOS = 400;
const BASE = new URL("./", self.location).pathname;
const PAGES = [BASE, BASE + "map/", BASE + "weather/"];
const LEAFLET_FILES = ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet-rotate@0.2.8/dist/leaflet-rotate.js"];
const LEAFLET = /^https:\/\/unpkg\.com\/(leaflet@1\.9\.4|leaflet-rotate@0\.2\.8)\/dist\//;
const TIMEOUT = 6e3;
const keep = (r) => r && r.ok && !r.headers.get("x-trip-gate");
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all([
      ...PAGES.map(async (u) => {
        try {
          const r = await fetch(u, { credentials: "same-origin" });
          if (keep(r)) await c.put(u, r);
        } catch {
        }
      }),
      ...LEAFLET_FILES.map(async (u) => {
        try {
          const r = await fetch(u, { mode: "cors" });
          if (r.ok) await c.put(u, r);
        } catch {
        }
      })
    ]);
  })());
});
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if ((k.startsWith("sm-") || k.startsWith("gr01-")) && ![CACHE, TILES, TOPO, PHOTOS].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));
function networkFirst(e) {
  const req = e.request;
  let saving = Promise.resolve(), decide;
  const decided = new Promise((resolve) => {
    decide = resolve;
  });
  const net = fetch(req).then(async (r) => {
    if (r.type === "opaqueredirect" || r.status === 0 || r.status >= 300 && r.status < 400) return r;
    const res = new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers });
    if (keep(res)) {
      const copy = res.clone();
      saving = caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {
      });
    }
    return res;
  });
  e.waitUntil(Promise.all([net, decided]).then(async ([res, usedCopy]) => {
    await saving;
    if (usedCopy && keep(res) && req.mode === "navigate") {
      const c = await self.clients.get(e.resultingClientId || e.clientId);
      if (c) c.postMessage({ type: "sm-updated" });
    }
  }, () => {
  }));
  return (async () => {
    const slow = new Promise((resolve) => setTimeout(resolve, TIMEOUT, "slow"));
    try {
      const r = await Promise.race([net, slow]);
      if (r !== "slow") {
        decide(false);
        return r;
      }
    } catch {
    }
    const hit = await caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true })).catch(() => null);
    if (hit) {
      decide(true);
      return hit;
    }
    decide(false);
    try {
      return await net;
    } catch {
      return new Response(
        `<!doctype html><meta name="viewport" content="width=device-width"><div style="font:16px/1.5 system-ui;padding:1rem"><p>This page couldn't load: there's no signal just now, and it isn't saved on this phone yet.</p><p>Try again when you have signal. Once you've opened any of the Santa Maria pages with signal, all of them are saved for next time.</p><p><button onclick="location.reload()" style="font:600 16px system-ui;padding:.5rem 1rem">Try again</button> <a href="\${BASE}">The guide</a></p></div>`,
        { status: 503, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    }
  })();
}
async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) c.put(req, r.clone()).catch(() => {
  });
  return r;
}
let puts = 0;
function tile(e, name = TILES, max = MAX_TILES) {
  const req = e.request;
  let saving = Promise.resolve();
  const net = fetch(req).then((r) => {
    if (r.ok) {
      const copy = r.clone();
      saving = (async () => {
        try {
          const c = await caches.open(name);
          await c.put(req, copy);
          if (++puts % 50 === 0) {
            const keys = await c.keys();
            for (const k of keys.slice(0, Math.max(0, keys.length - max))) await c.delete(k);
          }
        } catch {
        }
      })();
    }
    return r;
  });
  e.waitUntil(net.then(() => saving, () => {
  }));
  return (async () => {
    const hit = await caches.open(name).then((c) => c.match(req)).catch(() => null);
    return hit || net;
  })();
}
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin === location.origin && u.pathname.startsWith(BASE)) {
    if (u.pathname.endsWith("/sw.js") || u.pathname.endsWith("/weather/data.json") || u.pathname.endsWith("/checkins.json") || u.pathname.endsWith("/version.json")) return;
    if (req.mode === "navigate" && !u.pathname.endsWith("/") && !/\.[a-z0-9]+$/i.test(u.pathname)) {
      e.respondWith(Response.redirect(`${u.origin}${u.pathname}/${u.search}`, 301));
      return;
    }
    e.respondWith(networkFirst(e));
  } else if (LEAFLET.test(req.url)) e.respondWith(cacheFirst(req));
  else if (u.hostname === "tile.openstreetmap.org") e.respondWith(tile(e));
  else if (/^[abc]\.tile\.opentopomap\.org$/.test(u.hostname) && req.mode === "cors") e.respondWith(tile(e, TOPO, 3e3));
  else if ((u.hostname === "upload.wikimedia.org" || u.hostname === "thumb.wikimedia.org") && req.mode === "cors") e.respondWith(tile(e, PHOTOS, MAX_PHOTOS));
});
