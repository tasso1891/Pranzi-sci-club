// Service worker Pranzi: l'app si apre anche senza Internet.
// Rete prima (così gli aggiornamenti arrivano subito), ma con un limite di attesa:
// se la rete non risponde in pochi secondi si usa la copia salvata nel telefono.
const C = "pranzi-v3";
const FB = "https://www.gstatic.com/firebasejs/13.1.0/";
const SHELL = ["./", "index.html", "dare-avere.js", "registro-modifiche.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png",
  FB + "firebase-app.js", FB + "firebase-auth.js", FB + "firebase-firestore.js"];
const ATTESA = 4000;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(C).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => clients.claim()));
});

function dalCache(r){
  return caches.match(r, { ignoreSearch: true }).then(m => m || (r.mode === "navigate" ? (caches.match("index.html", { ignoreSearch: true }).then(x => x || caches.match("./", { ignoreSearch: true }))) : null));
}

self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin !== location.origin && u.hostname !== "www.gstatic.com") return;
  e.respondWith(new Promise(resolve => {
    let fatto = false;
    const usaCache = () => dalCache(r).then(m => { if(!fatto && m){ fatto = true; resolve(m); } });
    const t = setTimeout(usaCache, ATTESA);
    fetch(r).then(res => {
      clearTimeout(t);
      if(res.ok){ const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)); }
      if(!fatto){ fatto = true; resolve(res); }
    }).catch(() => {
      clearTimeout(t);
      dalCache(r).then(m => { if(!fatto){ fatto = true; resolve(m || Response.error()); } });
    });
  }));
});
