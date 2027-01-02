// fix-47
// Service worker voor Mijn Tuin: maakt de app installeerbaar.
// Netwerk eerst, zodat een nieuwe versie direct zichtbaar is; de cache is alleen de terugval zonder verbinding.
const CACHE = "mijntuin-fix-47";
// fix-46: foto's uit het deelmenu van de telefoon wachten hier heel even tot de app ze ophaalt.
const SHARE_CACHE = "mijntuin-gedeeld";
const SHARE_MAX = 3, SHARE_MAX_BYTES = 30 * 1024 * 1024;
const SHELL = [
  "./",
  "./index.html",
  "./firebase-config.js",
  "./manifest.webmanifest",
  "./planten-bibliotheek.json",
  "./help.html",
  "./privacy.html",
  "./icons/digidave-logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mijntuin-") && k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The share menu posts the photos to ./?gedeeld. They never leave the device: they are put aside in the cache,
// and the app opens, reads them and removes them.
async function receiveShare(req) {
  const home = new URL("./", self.location.href).href;
  try {
    const form = await req.formData();
    const files = form.getAll("foto")
      .filter((f) => f && typeof f !== "string" && /^image\//.test(f.type) && f.size > 0 && f.size <= SHARE_MAX_BYTES)
      .slice(0, SHARE_MAX);
    await caches.delete(SHARE_CACHE);
    const cache = await caches.open(SHARE_CACHE);
    for (let i = 0; i < files.length; i++) {
      await cache.put(home + "gedeeld-" + i, new Response(files[i], {
        headers: { "Content-Type": files[i].type, "X-Naam": encodeURIComponent((files[i].name || "").slice(0, 200)), "X-Tijd": String(Date.now()) },
      }));
    }
    return Response.redirect(home + (files.length ? "?gedeeld=ok" : "?gedeeld=fout"), 303);
  } catch {
    return Response.redirect(home + "?gedeeld=fout", 303);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method === "POST" && req.mode === "navigate") {
    const u = new URL(req.url);
    if (u.origin === self.location.origin && u.searchParams.has("gedeeld")) event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return; // Firebase, fonts en API's gaan rechtstreeks
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      })
  );
});
