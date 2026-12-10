// Surf Window – publication Instagram, étape 2 (après la mise en ligne du site) :
// pour chaque créneau préparé, attend que l'image soit accessible sur surfwindow.fr, puis prévient Make
// (webhook dans le secret MAKE_WEBHOOK_URL), qui publie sur @surfwindow33.
//   node scripts/insta-send.mjs _site
import fs from "node:fs";
import path from "node:path";

const site = process.argv[2] || "_site";
const HOOK = process.env.MAKE_WEBHOOK_URL;
const f = path.join(site, "insta", "pending.json");
if (!fs.existsSync(f)) { console.log("Instagram : rien à envoyer."); process.exit(0); }
const {publish, items} = JSON.parse(fs.readFileSync(f, "utf8"));
if (!publish || !items.length) { console.log(`Instagram : ${items.length ? "aperçu seulement, rien n'est publié" : "aucun créneau"}.`); process.exit(0); }
if (!HOOK) { console.log("::error::Secret MAKE_WEBHOOK_URL manquant : rien n'est publié."); process.exit(1); }

const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let fail = 0;
for (const [i, it] of items.entries()) {
  // GitHub Pages met parfois une ou deux minutes à servir les nouveaux fichiers
  let ok = false;
  for (let t = 0; t < 30 && !ok; t++) {
    try { const r = await fetch(it.image_url + "?v=" + Date.now(), {method: "HEAD"}); ok = r.ok && /jpeg/.test(r.headers.get("content-type") || ""); } catch(e) {}
    if (!ok) await sleep(10000);
  }
  if (!ok) { console.log(`::error::Image introuvable en ligne : ${it.image_url}`); fail++; continue; }
  const r = await fetch(HOOK, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({image_url: it.image_url, caption: it.caption, key: it.key})});
  console.log(`Instagram : ${it.key} → Make ${r.status} ${r.ok ? "OK" : await r.text()}`);
  if (!r.ok) fail++;
  if (i < items.length - 1) await sleep(90000);   // un peu d'écart entre les deux posts
}
process.exit(fail ? 1 : 0);
