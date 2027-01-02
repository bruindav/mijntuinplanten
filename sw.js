// fix-48
// Service worker voor Mijn Tuin: maakt de app installeerbaar.
// Netwerk eerst, zodat een nieuwe versie direct zichtbaar is; de cache is alleen de terugval zonder verbinding.
const CACHE = "mijntuin-fix-48";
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

// fix-48: some apps share a photo without saying that it is one, so the first bytes decide.
async function imageType(file) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const txt = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (txt.startsWith("\x89PNG")) return "image/png";
  if (txt.startsWith("GIF8")) return "image/gif";
  if (txt.startsWith("RIFF") && txt.slice(8, 12) === "WEBP") return "image/webp";
  if (txt.slice(4, 8) === "ftyp") {
    const brand = txt.slice(8, 12);
    if (brand === "avif") return "image/avif";
    if (/^(hei|hev|mif1|msf1)/.test(brand)) return "image/heic";
  }
  return "";
}

// The share menu posts the photos to ./?gedeeld. They never leave the device: they are put aside in the cache,
// and the app opens, reads them and removes them. Android can deliver one share twice, the second time without the
// photo; so an empty or failed delivery never touches photos that are already waiting (fix-48).
async function receiveShare(req) {
  const home = new URL("./", self.location.href).href;
  const back = (q) => Response.redirect(home + "?gedeeld=" + q, 303);
  let reason = "leeg";
  try {
    let form;
    try { form = await req.formData(); } catch { reason = "ophalen"; throw new Error(reason); }
    const good = [];
    for (const [, f] of form) {
      if (!f || typeof f === "string") continue;
      if (!f.size) { reason = "leeg"; continue; }
      if (f.size > SHARE_MAX_BYTES) { reason = "groot"; continue; }
      let type = "";
      try { type = await imageType(f); } catch { reason = "ophalen"; continue; }
      if (!type) { reason = "soort"; continue; }
      good.push({ type, name: f.name || "", data: await f.arrayBuffer() });
      if (good.length === SHARE_MAX) break;
    }
    if (good.length) {
      reason = "opslag";
      await caches.delete(SHARE_CACHE);
      const cache = await caches.open(SHARE_CACHE);
      for (let i = 0; i < good.length; i++) {
        let name = "";
        try { name = encodeURIComponent(good[i].name.slice(0, 200)); } catch {}
        await cache.put(home + "gedeeld-" + i, new Response(good[i].data, {
          headers: { "Content-Type": good[i].type, "X-Naam": name, "X-Tijd": String(Date.now()) },
        }));
      }
      return back("ok");
    }
  } catch {}
  return back("fout&reden=" + reason);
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
