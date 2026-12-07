const SHELL_CACHE = "shell-v2";
const FILM_CACHE = "film-v4";
const OFFLINE_KEY = "/offline/film.mp4";
const SHELL = ["/", "/index.html", "/style.css", "/app.js", "/poster.jpg", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== FILM_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return; // streaming goes straight to the network

  if (url.pathname === OFFLINE_KEY) { e.respondWith(serveFilm(e.request)); return; }

  // Page files: try the network, fall back to the saved copy when offline
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.status === 200) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("/index.html")))
  );
});

// Serve the saved film with byte-range support so seeking works offline
async function serveFilm(req) {
  const cache = await caches.open(FILM_CACHE);
  const saved = await cache.match(OFFLINE_KEY);
  if (!saved) return new Response("Not saved", { status: 404 });
  const blob = await saved.blob();
  const size = blob.size;
  const range = req.headers.get("range");
  if (!range) {
    return new Response(blob, { status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": String(size), "Accept-Ranges": "bytes" } });
  }
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
  if (m && !m[1] && m[2]) { start = size - parseInt(m[2], 10); end = size - 1; } // suffix range
  end = Math.min(end, size - 1);
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}
