// Where the film is streamed from (Cloudflare R2, public bucket).
const SOURCES = { "1080": "https://pub-480f357db4af49cb9f458bd46eb9219b.r2.dev/film/break-the-silence-v5-1080p.mp4", "720": "https://pub-480f357db4af49cb9f458bd46eb9219b.r2.dev/film/break-the-silence-v5-720p.mp4" };
const OFFLINE_KEY = "/offline/film.mp4"; // same-origin path the service worker serves from the saved copy
const CACHE = "film-v5"; // bump when the film changes so old offline copies are dropped

const film = document.getElementById("film");
const saveBtn = document.getElementById("save");
const removeBtn = document.getElementById("remove");
const statusEl = document.getElementById("status");
const bar = document.getElementById("bar");
const fill = bar.querySelector("i");
const qButtons = [...document.querySelectorAll(".quality button")];

const fmt = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.round(b / 1e6) + " MB");
const supported = "serviceWorker" in navigator && "caches" in window && window.ReadableStream;
const sizes = {};
let saved = false;
let savedQ = localStorage.getItem("savedQuality") || "";

// Default quality: 720p on phones, data-saver or slow connections; 1080p otherwise
function defaultQuality() {
  const stored = localStorage.getItem("quality");
  if (stored && SOURCES[stored]) return stored;
  const c = navigator.connection || {};
  if (c.saveData || /(^|-)(2g|3g)$/.test(c.effectiveType || "") || matchMedia("(max-width: 700px)").matches) return "720";
  return "1080";
}
let quality = defaultQuality();

const canPlayOffline = () => saved && navigator.serviceWorker && navigator.serviceWorker.controller;
const sourceFor = (q) => (canPlayOffline() && savedQ === q ? OFFLINE_KEY : SOURCES[q]);

function idleText() { return ""; }

function setSource(src) {
  if (film.getAttribute("src") === src) return;
  const t = film.currentTime, playing = !film.paused;
  film.src = src;
  if (t) film.addEventListener("loadedmetadata", () => { film.currentTime = t; if (playing) film.play(); }, { once: true });
}

function render() {
  qButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.q === quality)));
  setSource(sourceFor(quality));
  if (saved) {
    saveBtn.textContent = `Saved for offline · ${savedQ}p`;
    saveBtn.classList.add("done");
    saveBtn.disabled = true;
    bar.hidden = true;
    removeBtn.hidden = false;
    statusEl.textContent = savedQ === quality
      ? "This film plays on this device even with no signal."
      : `Streaming ${quality}p. Your offline copy is ${savedQ}p.`;
  } else if (!saveBtn.textContent.startsWith("Saving")) {
    saveBtn.textContent = "Save for offline";
    saveBtn.classList.remove("done");
    saveBtn.disabled = !supported;
    removeBtn.hidden = true;
    statusEl.textContent = !supported ? "Offline saving isn't supported in this browser."
      : !navigator.onLine ? "You're offline. Connect once to watch or save the film."
      : idleText();
  }
}

qButtons.forEach((b) => b.addEventListener("click", () => {
  if (saveBtn.textContent.startsWith("Saving")) return; // don't switch mid-download
  quality = b.dataset.q;
  localStorage.setItem("quality", quality);
  render();
}));

async function init() {
  if (supported) {
    try { await navigator.serviceWorker.register("/sw.js"); } catch (e) {}
    // Drop offline copies of older versions of the film
    for (const k of await caches.keys()) if (k.startsWith("film-") && k !== CACHE) await caches.delete(k);
    const c = await caches.open(CACHE);
    saved = !!(await c.match(OFFLINE_KEY));
    if (!saved) { savedQ = ""; localStorage.removeItem("savedQuality"); }
    if (saved && !savedQ) savedQ = quality;
  }
  render();
  // Real file sizes for the status line
  if (navigator.onLine) {
    await Promise.all(Object.entries(SOURCES).map(async ([q, url]) => {
      try { const h = await fetch(url, { method: "HEAD" }); const n = +h.headers.get("content-length"); if (n) sizes[q] = n; } catch (e) {}
    }));
    render();
  }
}

saveBtn.addEventListener("click", async () => {
  if (!navigator.onLine) { statusEl.textContent = "Connect to the internet to save the film."; return; }
  const q = quality;
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";
  bar.hidden = false;
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    const res = await fetch(SOURCES[q], { cache: "no-store" });
    if (!res.ok || !res.body) throw new Error("download failed");
    const total = +res.headers.get("content-length") || 0;

    if (total && navigator.storage && navigator.storage.estimate) {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (quota && quota - usage < total * 1.05) {
        throw new Error(`Not enough space on this device (needs ${fmt(total)}). Try 720p.`);
      }
    }

    let got = 0;
    const reader = res.body.getReader();
    const counted = new ReadableStream({
      async pull(ctrl) {
        const { done, value } = await reader.read();
        if (done) { ctrl.close(); return; }
        got += value.byteLength;
        if (total) {
          const p = got / total;
          fill.style.width = (p * 100).toFixed(1) + "%";
          statusEl.textContent = `Saving ${q}p… ${Math.floor(p * 100)}%  (${fmt(got)} of ${fmt(total)})`;
        } else statusEl.textContent = `Saving ${q}p… ${fmt(got)}`;
        ctrl.enqueue(value);
      },
      cancel(r) { reader.cancel(r); }
    });
    const headers = { "Content-Type": "video/mp4" };
    if (total) headers["Content-Length"] = String(total);
    const c = await caches.open(CACHE);
    await c.put(OFFLINE_KEY, new Response(counted, { headers }));
    saved = true; savedQ = q;
    localStorage.setItem("savedQuality", q);
    saveBtn.textContent = "";
    render();
  } catch (e) {
    const c = await caches.open(CACHE); await c.delete(OFFLINE_KEY);
    saved = false;
    saveBtn.textContent = "Save for offline";
    saveBtn.disabled = false;
    bar.hidden = true;
    statusEl.textContent = (e && e.message && !/fetch|download/i.test(e.message)) ? e.message
      : "Saving stopped. Check your connection and try again.";
    setTimeout(() => { if (!saveBtn.disabled) statusEl.textContent = idleText(); }, 6000);
  }
});

removeBtn.addEventListener("click", async () => {
  const c = await caches.open(CACHE);
  await c.delete(OFFLINE_KEY);
  saved = false; savedQ = "";
  localStorage.removeItem("savedQuality");
  fill.style.width = "0";
  render();
  statusEl.textContent = "Offline copy removed.";
  setTimeout(() => { if (!saved) statusEl.textContent = ""; }, 4000);
});

init();
