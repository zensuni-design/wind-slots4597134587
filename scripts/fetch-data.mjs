// Ride Slots ! – pré-calcul des prévisions
// Lancé plusieurs fois par jour par GitHub Actions (voir .github/workflows/previsions.yml).
// Interroge Open-Meteo pour tous les spots de la liste et écrit des fichiers JSON que l'appli lit
// au lieu d'appeler Open-Meteo à chaque visite.
//
// Usage : node scripts/fetch-data.mjs <dossier du site>   (écrit <dossier>/data/...)
// Variable facultative : SITE_URL (adresse du site en ligne) pour réutiliser les données
// précédentes d'un spot si Open-Meteo ne répond pas.

import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";

const OUT = process.argv[2] || ".";
const SITE_URL = (process.env.SITE_URL || "").replace(/\/?$/, "/");
const DAYS = 8;          // l'appli propose jusqu'à 7 jours ; +1 pour couvrir le passage à minuit
const BATCH = 10;        // spots par requête (Open-Meteo accepte plusieurs points à la fois)
const KEEP_OLD = 12 * 3600e3; // données précédentes réutilisables si elles ont moins de 12 h
const TZ = "Europe/Paris";
const RETRY_ROUNDS = [60e3, 120e3, 240e3]; // nouvelles tentatives pour les spots manquants

// ---------- Listes de spots : lues directement dans index.html (une seule source) ----------
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const grab = re => { const m = html.match(re); if (!m) throw new Error("introuvable dans index.html : " + re); return m[1]; };
const SPOT_DB = new Function("return " + grab(/const SPOT_DB = (\[[\s\S]*?\n\]);/))();
const SURF_DB = new Function("return " + grab(/const SURF_DB = (\[[\s\S]*?\n\]);/))();
const DEF_CUSTOM = new Function("return " + grab(/const DEF_CUSTOM = (\[[\s\S]*?\n\]);/))();
const slug = new Function("return " + grab(/const slug = (s => .*);\n/))();
const isSeaName = name => !/^(Lacs?|Étangs?|Base de loisirs)(\s|$)/i.test(name);

const wind = [...SPOT_DB.map(([, name, lat, lon]) => ({id: slug(name), name, lat, lon})), ...DEF_CUSTOM];
const surf = SURF_DB.map(([, name, lat, lon]) => ({id: slug(name), name, lat, lon}));

// ---------- Requêtes (mêmes paramètres que dans l'appli) ----------
const MODELS = "meteofrance_seamless,ecmwf_ifs025,icon_seamless,ukmo_seamless";
const PARTS = {
  f: {host: "https://api.open-meteo.com/v1/forecast", p: {
    hourly: "wind_speed_10m,wind_gusts_10m,wind_direction_10m,temperature_2m,weather_code,apparent_temperature,cape",
    daily: "sunrise,sunset", models: "meteofrance_seamless,best_match", wind_speed_unit: "kn"}},
  m: {host: "https://api.open-meteo.com/v1/forecast", p: {
    hourly: "wind_speed_10m,wind_direction_10m", models: MODELS, wind_speed_unit: "kn"}},
  mw: {host: "https://marine-api.open-meteo.com/v1/marine", p: {
    hourly: "wave_height,wave_period,wave_direction,sea_surface_temperature,sea_level_height_msl", cell_selection: "sea"}},
  ms: {host: "https://marine-api.open-meteo.com/v1/marine", p: {
    hourly: "swell_wave_height,swell_wave_period,swell_wave_direction,wave_height,wave_period,wave_direction,sea_level_height_msl,sea_surface_temperature",
    cell_selection: "sea"}}
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
let calls = 0;
async function get(url){
  for (let k = 0; k < 6; k++) {
    let r = null;
    try { r = await fetch(url); } catch(e) {}
    if (r && r.ok) { calls++; return r.json(); }
    if (r && r.status !== 429 && r.status < 500) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200));
    const wait = Number(r?.headers.get("Retry-After")) * 1000 || 2000 * 2 ** k;
    console.log(`  … ${r ? "HTTP " + r.status : "réseau"}, nouvel essai dans ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
  throw new Error("Open-Meteo ne répond pas");
}
// Une partie (f, m, mw, ms) pour une liste de spots, par lots ; renvoie {id: réponse} (absent si échec)
async function fetchPart(part, spots){
  const {host, p} = PARTS[part], out = {};
  for (let i = 0; i < spots.length; i += BATCH) {
    const b = spots.slice(i, i + BATCH);
    const u = host + "?" + new URLSearchParams({...p, latitude: b.map(s => s.lat).join(","), longitude: b.map(s => s.lon).join(","),
      timezone: TZ, forecast_days: DAYS});
    try {
      let j = await get(u); if (!Array.isArray(j)) j = [j];
      b.forEach((s, k) => { if (j[k]) out[s.id] = j[k]; });
    } catch(e) { console.log(`  ✗ ${part} ${b.map(s => s.id).join(", ")} : ${e.message}`); }
    await sleep(1500);   // ~230 spots : on reste sous la limite d'Open-Meteo par minute
  }
  return out;
}
async function previous(kind, id){
  if (!SITE_URL.startsWith("http")) return null;
  try {
    const r = await fetch(`${SITE_URL}data/${kind}/${id}.json`);
    if (!r.ok) return null;
    const j = await r.json();
    return Date.now() - Date.parse(j.t) < KEEP_OLD ? j : null;
  } catch(e) { return null; }
}

async function build(kind, spots, parts){
  const t = new Date().toISOString(), res = {};
  for (const part of parts) {
    const list = part === "mw" ? spots.filter(s => isSeaName(s.name)) : spots;
    console.log(`${kind}/${part} : ${list.length} spots`);
    res[part] = await fetchPart(part, list);
  }
  // Open-Meteo saturé : on ne laisse pas tomber, on réessaie les spots manquants
  // après 1 min, puis 2 min, puis 4 min (en plus des essais rapprochés faits à chaque requête)
  for (const wait of RETRY_ROUNDS) {
    const todo = parts.map(part => [part, (part === "mw" ? spots.filter(s => isSeaName(s.name)) : spots).filter(s => !res[part][s.id])])
      .filter(([, l]) => l.length);
    if (!todo.length) break;
    console.log(`${kind} : ${todo.reduce((n, [, l]) => n + l.length, 0)} réponses manquantes, nouvel essai dans ${wait / 60e3} min`);
    await sleep(wait);
    for (const [part, l] of todo) Object.assign(res[part], await fetchPart(part, l));
  }
  mkdirSync(join(OUT, "data", kind), {recursive: true});
  const ok = [];
  let reused = 0, partial = 0;
  for (const s of spots) {
    const file = {t};
    let missing = false;
    for (const part of parts) {
      if (part === "mw" && !isSeaName(s.name)) { file.mw = null; continue; } // lac : pas de mer
      if (res[part][s.id]) file[part] = res[part][s.id]; else missing = true;
    }
    let data = file;
    if (missing) {
      const old = await previous(kind, s.id);
      if (old) { data = old; reused++; } else partial++;
    }
    if (!data.f) continue; // sans prévision de vent, l'appli interrogera Open-Meteo directement
    writeFileSync(join(OUT, "data", kind, s.id + ".json"), JSON.stringify(data));
    ok.push(s.id);
  }
  console.log(`${kind} : ${ok.length}/${spots.length} spots écrits (${reused} repris de la version précédente, ${partial} incomplets)`);
  return ok;
}

// Appli Surf uniquement : les spots Wind ne sont plus récupérés (mettre WITH_WIND=1 pour les réactiver)
const w = process.env.WITH_WIND ? await build("w", wind, ["f", "m", "mw"]) : [];
const s = await build("s", surf, ["f", "ms"]);
writeFileSync(join(OUT, "data", "index.json"), JSON.stringify({t: new Date().toISOString(), w, s}));
// Prix moyens nationaux des carburants (flux public prix-carburants.gouv.fr, via data.economie.gouv.fr).
// Sert à pré-remplir le coût du trajet ; en cas d'échec, on garde le fichier déjà en ligne.
async function fuel(){
  const F = ["gazole", "sp95", "sp98", "e10", "e85", "gplc"];
  try {
    const q = new URLSearchParams({select: F.map(k => `avg(${k}_prix) as ${k}`).join(","), limit: "1"});
    const r = await fetch("https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?" + q);
    const row = (await r.json()).results?.[0] || {};
    const out = {t: new Date().toISOString(), src: "prix-carburants.gouv.fr (moyenne nationale)"};
    for (const k of F) { let v = +row[k]; if (v > 50) v /= 1000; if (v > 0.3 && v < 5) out[k] = Math.round(v * 1000) / 1000; }
    if (Object.keys(out).length > 3) { writeFileSync(join(OUT, "data", "carburants.json"), JSON.stringify(out)); console.log("Carburants :", JSON.stringify(out)); return; }
    throw new Error("réponse vide");
  } catch(e) {
    console.log("Carburants : prix indisponibles (" + e.message + ")");
    if (!SITE_URL.startsWith("http")) return;
    try { const r = await fetch(`${SITE_URL}data/carburants.json`); if (r.ok) writeFileSync(join(OUT, "data", "carburants.json"), await r.text()); } catch(err) {}
  }
}
await fuel();
console.log(`Terminé : ${calls} requêtes Open-Meteo.`);
if (!s.length) process.exit(1);
