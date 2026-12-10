// Surf Window – publication Instagram (@surfwindow33), étape 1 : préparer les images et les légendes.
//
// Usage dans le workflow :
//   node scripts/insta.mjs check _site    → écrit run=true|false dans GITHUB_OUTPUT (faut-il préparer quelque chose ?)
//   node scripts/insta.mjs prepare _site  → ouvre le site (déjà construit dans _site) dans un navigateur sans écran,
//                                           choisit les meilleurs créneaux de Lacanau, fabrique les images JPEG
//                                           1080 × 1350 dans _site/insta/ et la liste à envoyer (pending.json).
//
// Mode (variable INSTA_MODE, choisie au lancement manuel du workflow) :
//   auto    → passage programmé : publication le LUNDI et le VENDREDI, le matin (7 h – 9 h 59, heure de Paris)
//   apercu  → prépare les images et une page de contrôle surfwindow.fr/insta/apercu.html, SANS publier
//   publier → prépare et publie tout de suite (sert pour le premier vrai test)
//   off     → rien
//
// Chaque publication = une image récap (toutes les sessions de la période, une ligne par session) et sa légende.
// Période couverte : du jour de publication jusqu'à la veille de la suivante (lundi → jeudi, vendredi → dimanche).
// Mémoire : insta/posted.json, recopié à chaque passage depuis le site en ligne (une seule publication par jour).

import fs from "node:fs";
import path from "node:path";
import http from "node:http";

const [cmd = "check", site = "_site"] = process.argv.slice(2);
const MODE = (process.env.INSTA_MODE || "auto").trim();
const SPOT = process.env.INSTA_SPOT || "lacanau-ocean";
// Réglages de la recherche (mêmes clés que les réglages du site) — fixés ici pour l'instant
const RULES = {hmin: 0.4, hmax: 2.0, pmin: 8, pmax: 20, bft: 4, offs: "off,side", dmin: 3};
const RULES_TXT = "Houle 0,4 à 2 m · période ≥ 8 s · vent ≤ 4 Bft, offshore ou sideshore · 3 h minimum";
const PUB_DAYS = [1, 5];   // lundi, vendredi (0 = dimanche)
const SITE_URL = (process.env.SITE_URL || "https://surfwindow.fr").replace(/\/$/, "");
const DIR = path.join(site, "insta");
const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };

const paris = new Date(new Date().toLocaleString("en-US", {timeZone: "Europe/Paris"}));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = ymd(paris);
// prochaine publication après aujourd'hui → fin de la période couverte
let ahead = 1; while (!PUB_DAYS.includes((paris.getDay() + ahead) % 7)) ahead++;
const end = new Date(paris); end.setDate(end.getDate() + ahead);
const last = new Date(end); last.setDate(last.getDate() - 1);
const short = d => d.toLocaleDateString("fr-FR", {weekday: "short", day: "numeric", month: "short"});
const TITLE = last.getDay() === 0 && ahead <= 3 ? "Les sessions du week-end" : "Les sessions de la semaine";
const SUB = ahead === 1 ? short(paris) : `${short(paris)} → ${short(last)}`;

async function loadPosted(){
  try {
    const r = await fetch(`${SITE_URL}/insta/posted.json?t=${Date.now()}`, {headers: {"cache-control": "no-cache"}});
    if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.keys)) return j; }
  } catch(e) {}
  return {keys: [], days: {}};
}

fs.mkdirSync(DIR, {recursive: true});
const posted = await loadPosted();
// on garde la mémoire en ligne à chaque passage, même quand on ne publie rien
fs.writeFileSync(path.join(DIR, "posted.json"), JSON.stringify(posted, null, 1));

if (cmd === "check") {
  let run = false;
  if (MODE === "apercu" || MODE === "publier") run = true;
  else if (MODE === "auto") run = PUB_DAYS.includes(paris.getDay()) && paris.getHours() >= 7 && paris.getHours() < 10 && !posted.days[today];
  out("run", run);
  process.exit(0);
}

// ——— prepare ———
const {chromium} = await import("playwright");
const MIME = {".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css",
  ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json"};
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname), root = path.resolve(site);
  const f = path.resolve(root, "." + (u.endsWith("/") ? u + "index.html" : u));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, {"content-type": MIME[path.extname(f)] || "application/octet-stream"}); res.end(b); });
}).listen(0);
const port = server.address().port;

// même encodage que les liens de partage du site : recherche partagée sur le seul spot, réglages par défaut
const b64e = o => Buffer.from(JSON.stringify(o), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const url = `http://localhost:${port}/index.html?r=${b64e({v: 1, s: {...RULES, days: Math.min(7, ahead)}, f: [SPOT]})}`;

const browser = await chromium.launch();
const ctx = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 1, serviceWorkers: "block", locale: "fr-FR", timezoneId: "Europe/Paris"});
const page = await ctx.newPage();
page.on("pageerror", e => console.log("[page] erreur :", e.message));
await page.goto(url, {waitUntil: "load"});
await page.waitForFunction(() => document.querySelector("#results .slot, #results figure.vide, #results .empty"), null, {timeout: 90000});
await page.waitForTimeout(2500);   // bandeau animé et polices

const R = await page.evaluate(o => window.SW_INSTA(o), {spot: SPOT, to: ymd(end) + "T00:00", title: TITLE, sub: SUB, rules: RULES_TXT});
await browser.close(); server.close();

const images = R.images.map((b64, i) => {
  const file = `${today}-${i}.jpg`;   // 0 = image récap
  fs.writeFileSync(path.join(DIR, file), Buffer.from(b64, "base64"));
  return `${SITE_URL}/insta/${file}`;
});
const publish = MODE === "auto" || MODE === "publier";
fs.writeFileSync(path.join(DIR, "pending.json"), JSON.stringify({publish, caption: R.caption, images, keys: R.keys}, null, 1));
if (publish && images.length) {
  posted.keys = [...posted.keys, ...R.keys].slice(-200);
  posted.days[today] = images.length;
  for (const d of Object.keys(posted.days).sort().slice(0, -60)) delete posted.days[d];
  fs.writeFileSync(path.join(DIR, "posted.json"), JSON.stringify(posted, null, 1));
}
// page de contrôle : l'image et la légende tels qu'ils partiront
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
fs.writeFileSync(path.join(DIR, "apercu.html"), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Aperçu Instagram – ${today}</title><body style="font:16px system-ui;background:#14123A;color:#fff;max-width:560px;margin:auto;padding:16px">
<h1 style="font-size:20px">Aperçu Instagram du ${today} (${publish ? "publié" : "non publié"}) · ${esc(TITLE)}, ${esc(SUB)}</h1>
${images.length ? images.map((u, i) => `<img src="${esc(u.replace(SITE_URL + "/insta/", ""))}" style="width:100%;border-radius:8px">`).join("") : "<p>Aucune session dans les critères : rien ne sera publié.</p>"}
<h2 style="font-size:18px;margin-top:28px">Légende</h2><pre style="white-space:pre-wrap;background:#fff;color:#111;padding:12px;border-radius:8px;font:15px system-ui">${esc(R.caption)}</pre>`);
console.log(`Instagram : ${R.keys.length} session(s), ${images.length} image(s), mode ${MODE}${publish ? " (publication après la mise en ligne)" : " (aperçu seulement)"} — ${TITLE}, ${SUB}`);
for (const u of images) console.log(" -", u);
