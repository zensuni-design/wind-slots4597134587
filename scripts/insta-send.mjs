// Surf Window – publication Instagram, étape 2 (après la mise en ligne du site) :
// attend que l'image récap soit accessible sur surfwindow.fr, puis prévient Make
// (webhook dans le secret MAKE_WEBHOOK_URL), qui publie l'image récap sur @surfwindow33.
//   node scripts/insta-send.mjs _site
// Données envoyées : caption, image_url (1re image), count, et media = [{media_type: "IMAGE", image_url, url, …}, …]
// (media : prêt pour un éventuel carrousel plus tard ; le module photo de Make utilise image_url)
import fs from "node:fs";
import path from "node:path";

const site = process.argv[2] || "_site";
const HOOK = process.env.MAKE_WEBHOOK_URL;
const f = path.join(site, "insta", "pending.json");
if (!fs.existsSync(f)) { console.log("Instagram : rien à envoyer."); process.exit(0); }
const {publish, caption, images = [], keys = []} = JSON.parse(fs.readFileSync(f, "utf8"));
if (!publish || !images.length) { console.log(`Instagram : ${images.length ? "aperçu seulement, rien n'est publié" : "aucune session, rien n'est publié"}.`); process.exit(0); }
if (!HOOK) { console.log("::error::Secret MAKE_WEBHOOK_URL manquant : rien n'est publié."); process.exit(1); }

const sleep = ms => new Promise(ok => setTimeout(ok, ms));
// GitHub Pages met parfois une ou deux minutes à servir les nouveaux fichiers
for (const u of images) {
  let ok = false;
  for (let t = 0; t < 30 && !ok; t++) {
    try { const r = await fetch(u + "?v=" + Date.now(), {method: "HEAD"}); ok = r.ok && /jpeg/.test(r.headers.get("content-type") || ""); } catch(e) {}
    if (!ok) await sleep(10000);
  }
  if (!ok) { console.log(`::error::Image introuvable en ligne : ${u} — rien n'est publié.`); process.exit(1); }
}
const body = {caption, image_url: images[0], count: images.length, media: images.map(u => ({media_type: "IMAGE", type: "IMAGE", image_url: u, url: u, media_url: u})), keys};
const r = await fetch(HOOK, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)});
console.log(`Instagram : image récap → Make ${r.status} ${r.ok ? "OK" : await r.text()}`);
process.exit(r.ok ? 0 : 1);
