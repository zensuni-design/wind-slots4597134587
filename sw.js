// Wind Slots ! – service worker
// - L'appli (page, icônes, polices) est mise en cache : elle s'ouvre même sans réseau.
// - Les prévisions sont demandées au réseau en priorité ; sans réseau, on renvoie la dernière réponse enregistrée.
// Changer VERSION à chaque mise en ligne d'une nouvelle version pour forcer la mise à jour.
const VERSION = "ws-v167";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png",
  "./icon-maskable-512.png", "./apple-touch-icon.png", "./favicon-32.png"];
const DATA_HOSTS = ["api.open-meteo.com", "marine-api.open-meteo.com", "geocoding-api.open-meteo.com", "api.pioupiou.fr"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== "ws-data").map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Prévisions et balises : réseau d'abord, cache en secours
  if (DATA_HOSTS.includes(url.hostname)) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open("ws-data").then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || Response.error())));
    return;
  }

  // Itinéraires et adresses IGN : toujours le réseau (l'appli garde elle-même les trajets réussis)
  if (url.hostname === "data.geopf.fr" && /\/(navigation|geocodage)\//.test(url.pathname)) return;

  // Polices, bibliothèque de cartes et tuiles : cache d'abord, puis réseau.
  // Une copie « opaque » (chargée par la page sans CORS) ne peut pas servir à une demande CORS
  // (ex. l'image de partage qui lit la feuille de polices) : dans ce cas on repasse par le réseau.
  // On ne garde jamais une réponse en erreur.
  if (/fonts\.(googleapis|gstatic)\.com$|data\.geopf\.fr$|cdnjs\.cloudflare\.com$|cdn\.jsdelivr\.net$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(hit => (hit && !(hit.type === "opaque" && req.mode === "cors")) ? hit : fetch(req).then(res => {
      if (res.ok || res.type === "opaque") { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  // Prévisions pré-calculées par le site (data/) : réseau d'abord, dernière version enregistrée sans réseau
  if (url.origin === self.location.origin && url.pathname.includes("/data/")) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open("ws-data").then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, {ignoreSearch: true}).then(r => r || Response.error())));
    return;
  }

  // Fichiers de l'appli : réseau d'abord pour avoir la dernière version, cache sans réseau
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    }).catch(() => caches.match(req).then(r => r || caches.match("./index.html"))));
  }
});
