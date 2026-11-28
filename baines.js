/*
 * Ride Slots ! - fenêtre « Pics autour du spot »
 * Ajoute data-baines="lacanau-ocean" (id du spot = slug du nom dans SURF_DB)
 * sur n'importe quel élément : un clic ouvre la fenêtre.
 * Ou en JS : RideBaines.open('lacanau-ocean')
 * Aucune dépendance. Données : baines/spots.json (mis à jour par GitHub Actions).
 */
(function () {
  var BASE = (window.RIDE_BAINES_BASE || 'baines/');  // dossier publié par la tâche GitHub
  var data = null, loading = null;

  var css = '' +
  '.rb-back{position:fixed;inset:0;background:rgba(10,8,40,.72);z-index:9999;display:flex;align-items:flex-end;justify-content:center}' +
  '@media(min-width:700px){.rb-back{align-items:center}}' +
  '.rb-sheet{background:var(--card,#221F5C);color:var(--ink,#fff);width:100%;max-width:540px;max-height:92vh;overflow:auto;border:3px solid #000;border-bottom:0;border-radius:20px 20px 0 0;font:15px/1.45 Nunito,system-ui,sans-serif;box-shadow:0 -5px 0 var(--cyan,#00E5FF)}' +
  '@media(min-width:700px){.rb-sheet{border-bottom:3px solid #000;border-radius:20px;box-shadow:6px 6px 0 var(--cyan,#00E5FF)}}' +
  '.rb-head{position:sticky;top:0;background:inherit;padding:14px 16px 10px;display:flex;gap:10px;align-items:flex-start;z-index:4}' +
  '.rb-head h3{margin:0;flex:1;font:400 24px/1.1 "Lilita One",sans-serif;color:var(--mag,#FF4FD8);text-shadow:-1.5px -1.5px 0 #000,1.5px -1.5px 0 #000,-1.5px 1.5px 0 #000,1.5px 1.5px 0 #000,2px 2px 0 var(--cyan,#00E5FF)}' +
  '.rb-x{border:2px solid #000;background:var(--bg,#14123A);color:#fff;width:40px;height:40px;min-height:0;padding:0;margin:0;border-radius:50%;font-size:20px;cursor:pointer;flex:none;box-shadow:2px 2px 0 #000}' +
  '.rb-sub{color:var(--muted,#B9B4FF);font:700 13px Nunito,sans-serif;margin-top:5px;text-shadow:none}' +
  '.rb-map{position:relative;margin:0 16px;border:3px solid #000;border-radius:14px;overflow:hidden;background:#0a2a3a}' +
  '.rb-map img{display:block;width:100%;height:100%;object-fit:fill}' +
  '.rb-m{position:absolute;transform:translate(-50%,-50%);border-radius:50%;display:flex;align-items:center;justify-content:center;font:800 11px/1 Nunito,sans-serif;pointer-events:none}' +
  '.rb-pk{width:22px;height:22px;background:var(--cyan,#00E5FF);color:#000;border:2px solid #000}' +
  '.rb-pk.on{width:30px;height:30px;background:var(--yel,#FFE14D);font-size:13px;z-index:3}' +
  '.rb-pk.n{transform:translate(-50%,-100%)}.rb-pk.s{transform:translate(-50%,0)}' +
  '.rb-bl{position:absolute;height:5px;width:12%;transform:translateY(-50%);background:var(--pink,#FF3D7F);border-radius:3px;box-shadow:0 0 0 1.5px #000;pointer-events:none}' +
  '.rb-spot{width:14px;height:14px;background:#fff;border:3px solid #000}' +
  '.rb-band{position:absolute;left:0;right:0;border-top:1px dashed rgba(255,255,255,.6);pointer-events:none}' +
  '.rb-leg{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 16px 0;font-size:12.5px;font-weight:700;color:var(--muted,#B9B4FF)}' +
  '.rb-leg span{display:inline-flex;align-items:center;gap:5px}' +
  '.rb-dot{width:12px;height:12px;border-radius:50%;display:inline-block;border:2px solid #000}' +
  '.rb-list{list-style:none;margin:10px 0 0;padding:0 16px}' +
  '.rb-li{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:2px solid rgba(255,255,255,.1);cursor:pointer}' +
  '.rb-n{flex:none;width:30px;height:30px;border-radius:50%;background:var(--cyan,#00E5FF);color:#000;border:2px solid #000;font-weight:800;display:flex;align-items:center;justify-content:center}' +
  '.rb-li b{display:block;font-size:16px;font-weight:800}' +
  '.rb-li small{display:block;font-size:13px;color:var(--muted,#B9B4FF)}' +
  '.rb-go{margin-left:auto;flex:none;font-size:13px;font-weight:800;color:var(--cyan,#00E5FF);padding:10px 4px}' +
  '.rb-note{color:var(--muted,#B9B4FF);font-size:12.5px;padding:10px 16px 18px;margin:0}' +
  '.rb-warn{margin:12px 16px 0;padding:9px 12px;border:2px solid #000;border-radius:12px;background:var(--pink,#FF3D7F);color:#fff;font-weight:700;font-size:13px}' +
  '.rb-info{margin:10px 16px 0;padding:9px 12px;border:2px solid #000;border-radius:12px;background:var(--yel,#FFE14D);color:#000;font-weight:700;font-size:13px}';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
    });
  }
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function km(v) { return Math.abs(v).toFixed(1).replace('.', ','); }

  function where(d) {
    if (Math.abs(d) < 0.15) return 'au niveau du spot';
    return km(d) + ' km au ' + (d > 0 ? 'nord' : 'sud');
  }
  function label(score) {
    return score >= 70 ? 'Très net' : score >= 45 ? 'Net' : 'Possible';
  }
  function age(iso) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return { txt: '', days: 99 };
    var days = Math.floor((Date.now() - t) / 864e5);
    var date = new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
    var rel = days <= 0 ? "aujourd'hui" : days === 1 ? 'hier' : 'il y a ' + days + ' jours';
    return { txt: date + ' (' + rel + ')', days: days };
  }

  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) {
      loading = fetch(BASE + 'spots.json', { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (j) { data = j; return j; })
        .catch(function (e) { loading = null; throw e; });
    }
    return loading;
  }

  function close() {
    var b = document.querySelector('.rb-back');
    if (b) b.remove();
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  function shell(title, inner) {
    close();
    var back = document.createElement('div');
    back.className = 'rb-back';
    back.innerHTML = '<div class="rb-sheet" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' + inner + '</div>';
    back.addEventListener('click', function (e) {
      if (e.target === back || e.target.closest('.rb-x')) close();
    });
    document.body.appendChild(back);
    document.addEventListener('keydown', onKey);
    var x = back.querySelector('.rb-x'); if (x) x.focus();
    return back;
  }
  function head(title, sub) {
    return '<div class="rb-head"><h3>' + esc(title) + (sub ? '<div class="rb-sub">' + sub + '</div>' : '') +
      '</h3><button class="rb-x" aria-label="Fermer">×</button></div>';
  }

  function render(id, j) {
    var z = j.zones && j.zones[id];
    if (!z) return shell('Pics autour du spot', head('Pics autour du spot', '± 2 km') + '<p class="rb-note">Ce spot n\'a pas encore été analysé. L\'analyse satellite est refaite 2 fois par jour : réessaie un peu plus tard.</p>');
    var title = 'Pics autour de ' + z.name;
    var radius = num(z.radius_km) || 2;
    if (!z.image) {
      var why = z.quality === 'nuageux' ? 'Pas d\'image sans nuages sur ce spot ces 45 derniers jours.' : 'Aucune image disponible pour l\'instant.';
      return shell(title, head(title, '± ' + km(radius) + ' km') + '<p class="rb-note">' + esc(why) + '</p>');
    }
    var a = age(z.image_date);
    var peaks = (z.peaks || []).filter(function (p) { return Math.abs(num(p.dist_km)) <= radius + 0.05; })
      .sort(function (p, q) { return num(q.score) - num(p.score); });
    var baines = z.baines || [];
    var W = num(z.size_m && z.size_m[0]) || 4000, H = num(z.size_m && z.size_m[1]) || 5000;
    var sy = num(z.spot_xy && z.spot_xy[1]) * 100, sx = num(z.spot_xy && z.spot_xy[0]) * 100;
    var band = radius * 1000 / H * 100;

    var marks = '<div class="rb-band" style="top:' + (sy - band) + '%"></div><div class="rb-band" style="top:' + (sy + band) + '%"></div>';
    marks += '<div class="rb-m rb-spot" style="left:' + sx + '%;top:' + sy + '%"></div>';
    baines.forEach(function (b) {
      marks += '<div class="rb-bl" style="left:' + (num(b.x) * 100 - 8) + '%;top:' + num(b.y) * 100 + '%"></div>';
    });
    peaks.forEach(function (p, i) {
      marks += '<div class="rb-m rb-pk ' + (p.side === 'nord' ? 'n' : 's') + '" data-i="' + i + '" style="left:' + num(p.x) * 100 + '%;top:' + num(p.y) * 100 + '%">' + (i + 1) + '</div>';
    });

    var list = peaks.map(function (p, i) {
      var dest = 'https://www.google.com/maps/search/?api=1&query=' + num(p.lat) + ',' + num(p.lon);
      return '<li class="rb-li" data-i="' + i + '"><span class="rb-n">' + (i + 1) + '</span><span><b>' +
        esc(where(num(p.dist_km))) + '</b><small>' + esc(label(num(p.score))) + ' · banc qui casse au ' +
        esc(p.side === 'nord' ? 'nord' : 'sud') + ' d\'une baïne</small></span>' +
        '<a class="rb-go" href="' + esc(dest) + '" target="_blank" rel="noopener">Carte</a></li>';
    }).join('');

    var info = '';
    if (j.sample) info += '<div class="rb-info">Données d\'exemple : les vraies apparaîtront après le premier passage de la tâche automatique.</div>';
    if (a.days > 10) info += '<div class="rb-info">Image de plus de 10 jours : les bancs ont pu bouger depuis.</div>';
    if (z.quality === "peu d'écume") info += '<div class="rb-info">Mer calme le jour de l\'image : baïnes repérées surtout par la forme du rivage, pics moins sûrs.</div>';
    if (!peaks.length) list = '<li class="rb-li" style="cursor:default"><span>Aucun pic net repéré dans la zone sur cette image.</span></li>';

    var html = head(title, '± ' + km(radius) + ' km · image satellite du ' + esc(a.txt)) +
      '<div class="rb-map" style="aspect-ratio:' + W + '/' + H + '">' +
      '<img alt="Image satellite de la zone" src="' + esc(BASE + z.image) + '?v=' + encodeURIComponent(z.image_date) + '">' + marks + '</div>' +
      '<div class="rb-leg"><span><i class="rb-dot" style="background:var(--cyan,#00E5FF)"></i>Pic probable</span>' +
      '<span><i class="rb-dot" style="background:var(--pink,#FF3D7F);border-radius:3px;height:7px;width:18px;border-width:1.5px"></i>Baïne (courant)</span>' +
      '<span><i class="rb-dot" style="background:#fff;border-width:3px"></i>Spot</span>' +
      '<span>Nord en haut, océan à gauche</span></div>' + info +
      '<ul class="rb-list">' + list + '</ul>' +
      '<div class="rb-warn">Baïnes : courants forts vers le large, surtout à marée montante. Ne pas s\'y baigner.</div>' +
      '<p class="rb-note">Détection automatique à partir de l\'écume visible sur l\'image : à confirmer sur place. ' + esc(j.attribution || 'Contient des données Copernicus Sentinel modifiées') + '.</p>';

    var back = shell(title, html);
    back.querySelectorAll('.rb-li[data-i]').forEach(function (li) {
      li.addEventListener('click', function (e) {
        if (e.target.closest('a')) return;
        back.querySelectorAll('.rb-pk').forEach(function (m) {
          m.classList.toggle('on', m.getAttribute('data-i') === li.getAttribute('data-i'));
        });
      });
    });
  }

  function open(id) {
    shell('Chargement', head('Pics autour du spot', 'Chargement…'));
    load().then(function (j) { render(id, j); }).catch(function () {
      shell('Erreur', head('Pics autour du spot') + '<p class="rb-note">Analyse satellite pas encore disponible. Elle est mise à jour automatiquement 2 fois par jour : réessaie un peu plus tard.</p>');
    });
  }

  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-baines]');
    if (t) { e.preventDefault(); open(t.getAttribute('data-baines')); }
  });
  window.RideBaines = { open: open, close: close };
})();
