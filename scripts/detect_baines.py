#!/usr/bin/env python3
"""
Ride Slots ! - détection des pics de surf et des baïnes autour de chaque spot.

Source d'images : Copernicus Sentinel-2 L2A (10 m), via le catalogue public
Earth Search (AWS Open Data). Utilisation commerciale autorisée, avec la
mention « Contient des données Copernicus Sentinel modifiées [année] ».

Principe, pour chaque spot :
  1. on cherche l'image la plus récente où la zone (spot ± 2 km) n'est pas nuageuse ;
  2. pixel par pixel : eau / écume (déferlantes) / terre ;
  3. pour chaque ligne de 10 m le long de la côte : position du rivage et
     quantité d'écume dans les 300 premiers mètres ;
  4. les « trous » dans l'écume (et les creux du rivage) = chenaux de baïne ;
  5. les bords des bancs qui déferlent à côté d'un chenal = pics probables.

Hypothèse : côte à peu près nord-sud, océan à l'ouest (vrai de Lacanau à Hourtins).

Les spots analysés sont ceux de la liste SURF_DB de index.html situés sur la
côte sableuse rectiligne Landes-Gironde (océan à l'ouest).

Usage : python scripts/detect_baines.py [dossier_de_sortie]   (défaut : baines/)
"""
import json
import math
import os
import re
import sys
import unicodedata
import datetime as dt

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "baines")
INDEX_HTML = os.path.join(ROOT, "index.html")
RADIUS_KM = 2.0

# Zone où la méthode est valable (côte sableuse nord-sud, océan à l'ouest)
LAT_MIN, LAT_MAX = 43.60, 45.45
FACE_MIN, FACE_MAX = 255, 295

STAC_URL = "https://earth-search.aws.element84.com/v1/search"
COLLECTIONS = ["sentinel-2-c1-l2a", "sentinel-2-l2a"]
DAYS_BACK = 45          # on remonte jusqu'à 45 jours pour trouver une image claire
MAX_ZONE_CLOUD = 0.15   # 15 % max de nuages / ombres dans la zone du spot
PIX = 10.0              # taille d'un pixel (m)

# Seuils de classification (réflectance 0-1)
FOAM_BRIGHT = 0.09      # écume : très claire dans le visible
WATER_NDWI = 0.0        # eau ou écume : vert > proche infrarouge

INNER_M, OUTER_M = 300, 800   # zone de déferlement interne / barre externe


# ----------------------------------------------------------------------------
# Analyse (numpy pur, testable sans connexion)
# ----------------------------------------------------------------------------

def smooth(v, sigma):
    """Lissage gaussien 1D qui ignore les NaN."""
    n = int(3 * sigma) + 1
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    ok = np.isfinite(v)
    a = np.convolve(np.where(ok, v, 0.0), k, mode="same")
    w = np.convolve(ok.astype(float), k, mode="same")
    out = a / np.maximum(w, 1e-9)
    out[w < 0.3 * k.sum()] = np.nan
    return out


def local_extrema(v, mode, min_sep, min_prom):
    """Indices des minima ('min') ou maxima ('max') locaux assez marqués."""
    x = -v if mode == "min" else v.copy()
    x = np.where(np.isfinite(x), x, -np.inf)
    idx = []
    for i in range(1, len(x) - 1):
        if not np.isfinite(x[i]) or x[i] < x[i - 1] or x[i] < x[i + 1]:
            continue
        lo, hi = max(0, i - min_sep), min(len(x), i + min_sep + 1)
        if x[i] < x[lo:hi].max():
            continue
        # proéminence : écart avec le plus bas des deux côtés dans la fenêtre
        left, right = x[lo:i], x[i + 1:hi]
        left, right = left[np.isfinite(left)], right[np.isfinite(right)]
        if len(left) == 0 or len(right) == 0:
            continue
        prom = x[i] - max(left.min(), right.min())
        if prom >= min_prom:
            idx.append((i, float(prom)))
    return idx


def analyse(blue, green, red, nir, cloud, spot_rc, radius_m=2000):
    """
    Bandes 2D (réflectance 0-1), nord en haut, ouest à gauche.
    spot_rc = (ligne, colonne) du spot dans la fenêtre.
    Retourne un dict avec rivage, écume, baïnes et pics (en coordonnées pixel).
    """
    H, W = green.shape
    bright = (blue + green + red) / 3.0
    ndwi = (green - nir) / (green + nir + 1e-6)
    wet = ndwi > WATER_NDWI
    foam = wet & (bright > FOAM_BRIGHT)

    k = 3                                  # 30 m d'eau continue pour valider le rivage
    n_in, n_out = int(INNER_M / PIX), int(OUTER_M / PIX)
    shore = np.full(H, np.nan)
    f_in = np.full(H, np.nan)
    f_out = np.full(H, np.nan)
    foam_col = np.full(H, np.nan)

    for r in range(H):
        if cloud[r].mean() > 0.3:
            continue
        w = wet[r]
        if w[:10].mean() < 0.8:            # le bord ouest doit être la mer
            continue
        s = None
        for c in range(10, W - k):         # de la mer (ouest) vers la terre (est)
            if not w[c:c + k + 1].any():   # 40 m de terre continue = rivage
                s = c - 1
                break
        if s is None or s < n_out:
            continue
        shore[r] = s
        inner = slice(s - n_in, s + 1)
        fb = np.where(foam[r, inner], bright[r, inner], 0.0)
        f_in[r] = fb.mean()
        f_out[r] = np.where(foam[r, s - n_out:s - n_in], 1.0, 0.0).mean()
        if fb.max() > 0:
            foam_col[r] = s - n_in + int(np.argmax(fb))

    valid = np.isfinite(shore)
    if valid.mean() < 0.5:
        return {"quality": "nuageux", "peaks": [], "baines": []}

    sig = 3.0                                          # ~30 m
    F = smooth(f_in, sig)
    S = smooth(shore, 6.0)                             # rivage lissé
    S_trend = smooth(shore, 40.0)                      # tendance générale
    embay = S - S_trend                                # >0 : rivage en retrait (creux)

    foam_level = np.nanmean(F)
    if foam_level < 0.012:
        quality = "peu d'écume"                         # mer plate le jour de l'image
    else:
        quality = "ok"

    # Signal « chenal » (valeurs absolues, pour ne pas inventer de baïnes) :
    #  - manque d'écume relatif à la plage voisine (0 = normal, 1 = aucune écume)
    #  - rivage en retrait (1 = 50 m de creux)
    F_trend = smooth(f_in, 40.0)
    deficit = np.clip((F_trend - F) / np.maximum(F_trend, 1e-3), 0, 1)
    emb = np.clip(embay / 5.0, 0, 1)
    w_foam = 1.0 if quality == "ok" else 0.3
    chan = smooth(w_foam * deficit + 0.5 * emb, 2.0)

    min_sep = int(150 / PIX)                            # baïnes espacées d'au moins 150 m
    chans = [(i, p) for (i, p) in local_extrema(chan, "max", min_sep, 0.2)
             if chan[i] >= 0.35]

    baines, peaks = [], []
    r0 = spot_rc[0]
    rad = radius_m / PIX
    for (rc, prom) in chans:
        if abs(rc - r0) > rad + 30:
            continue
        col_c = shore[rc] if np.isfinite(shore[rc]) else np.nanmean(shore)
        baines.append({"row": rc, "col": float(col_c - 8), "strength": round(min(prom, 1.0), 2)})
        f_ch = F[rc]
        for side in (-1, 1):                             # -1 = nord, +1 = sud
            seg = range(rc + side, rc + side * int(400 / PIX), side)
            best, best_r = -1, None
            for r in seg:
                if 0 <= r < H and np.isfinite(F[r]) and F[r] > best:
                    best, best_r = F[r], r
            if best_r is None or best <= f_ch:
                continue
            # pic = là où l'écume remonte à mi-chemin entre chenal et banc
            mid = f_ch + 0.5 * (best - f_ch)
            pr = best_r
            for r in seg:
                if 0 <= r < H and np.isfinite(F[r]) and F[r] >= mid:
                    pr = r
                    break
            if abs(pr - r0) > rad:
                continue
            contrast = (best - f_ch) / (best + 1e-3)
            score = 100 * contrast * min(1.0, best / 0.04)
            if quality != "ok":
                score *= 0.5
            if np.isfinite(f_out[pr]) and f_out[pr] > 0.15:
                score += 5                               # barre externe qui casse aussi
            pc = foam_col[pr] if np.isfinite(foam_col[pr]) else shore[pr] - 10
            peaks.append({"row": pr, "col": float(pc), "score": int(round(min(score, 100))),
                          "side": "nord" if side < 0 else "sud", "baine_row": rc})

    # dédoublonnage (pics à moins de 120 m)
    peaks.sort(key=lambda p: -p["score"])
    kept = []
    for p in peaks:
        if all(abs(p["row"] - q["row"]) * PIX >= 120 for q in kept):
            kept.append(p)
    kept = [p for p in kept if p["score"] >= 15]
    return {"quality": quality, "peaks": kept, "baines": baines,
            "foam_level": round(float(foam_level), 4)}


def rgb_image(blue, green, red, path):
    from PIL import Image
    rgb = np.dstack([red, green, blue])
    rgb = np.clip(rgb / 0.28, 0, 1) ** (1 / 1.7)
    Image.fromarray((rgb * 255).astype(np.uint8)).save(path, quality=82, optimize=True)


def slug(name):
    """Même identifiant que la fonction slug() de index.html."""
    s = unicodedata.normalize("NFD", name)
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def load_spots():
    """Lit SURF_DB dans index.html et garde les spots de la côte Landes-Gironde."""
    html = open(INDEX_HTML, encoding="utf-8").read()
    block = re.search(r"const SURF_DB = \[(.*?)\n\];", html, re.S).group(1)
    spots = []
    for m in re.finditer(r'\["([^"]*)","([^"]*)",([-\d.]+),([-\d.]+),(\d+)', block):
        region, name, lat, lon, face = m.group(1), m.group(2), float(m.group(3)), float(m.group(4)), int(m.group(5))
        if LAT_MIN <= lat <= LAT_MAX and FACE_MIN <= face <= FACE_MAX and lon < -1.1:
            spots.append({"id": slug(name), "name": name, "lat": lat, "lon": lon, "radius_km": RADIUS_KM})
    return spots


# ----------------------------------------------------------------------------
# Accès aux images (GitHub Actions)
# ----------------------------------------------------------------------------

def stac_search(bbox, collection):
    import requests
    end = dt.datetime.now(dt.timezone.utc)
    start = end - dt.timedelta(days=DAYS_BACK)
    body = {
        "collections": [collection],
        "bbox": bbox,
        "datetime": f"{start:%Y-%m-%dT%H:%M:%SZ}/{end:%Y-%m-%dT%H:%M:%SZ}",
        "limit": 50,
        "query": {"eo:cloud_cover": {"lt": 85}},
        "sortby": [{"field": "properties.datetime", "direction": "desc"}],
    }
    r = requests.post(STAC_URL, json=body, timeout=60)
    r.raise_for_status()
    feats = r.json().get("features", [])
    feats.sort(key=lambda f: f["properties"]["datetime"], reverse=True)
    return feats


def item_epsg(item):
    p = item["properties"]
    if "proj:epsg" in p and p["proj:epsg"]:
        return int(p["proj:epsg"])
    code = p.get("proj:code") or item["assets"]["green"].get("proj:code", "")
    return int(str(code).split(":")[-1])


def read_band(item, key, bounds, shape):
    import rasterio
    from rasterio.windows import from_bounds
    from rasterio.enums import Resampling
    asset = item["assets"][key]
    with rasterio.open(asset["href"]) as src:
        win = from_bounds(*bounds, transform=src.transform)
        arr = src.read(1, window=win, out_shape=shape, boundless=True, fill_value=0,
                       resampling=Resampling.nearest).astype("float32")
    if key == "scl":
        return arr
    rb = (asset.get("raster:bands") or [{}])[0]
    scale, offset = rb.get("scale", 0.0001), rb.get("offset", 0.0)
    if "raster:bands" not in asset and item["properties"].get("earthsearch:boa_offset_applied") is False:
        offset = -0.1 if item["properties"].get("s2:processing_baseline", "0") >= "04.00" else 0.0
    out = arr * scale + offset
    out[arr == 0] = np.nan
    return out


def process_spot(spot, items_cache):
    from pyproj import Transformer
    lat, lon = spot["lat"], spot["lon"]
    radius = spot.get("radius_km", 2.0) * 1000
    margin = 500
    d_lat = (radius + margin) / 111000
    d_lon = 3000 / (111000 * math.cos(math.radians(lat)))
    bbox = [lon - d_lon, lat - d_lat, lon + d_lon, lat + d_lat]

    items = None
    for coll in COLLECTIONS:
        try:
            items = stac_search(bbox, coll)
            if items:
                break
        except Exception as e:  # collection absente, panne...
            print(f"  ! recherche {coll} : {e}", file=sys.stderr)
    if not items:
        return {"quality": "aucune image"}

    for item in items:
        epsg = item_epsg(item)
        fwd = Transformer.from_crs(4326, epsg, always_xy=True)
        inv = Transformer.from_crs(epsg, 4326, always_xy=True)
        x0, y0 = fwd.transform(lon, lat)
        x0, y0 = round(x0 / PIX) * PIX, round(y0 / PIX) * PIX
        west, east = x0 - 2500, x0 + 1500
        south, north = y0 - radius - margin, y0 + radius + margin
        bounds = (west, south, east, north)
        H, W = int((north - south) / PIX), int((east - west) / PIX)
        try:
            scl = read_band(item, "scl", bounds, (H, W))
            cloud = np.isin(scl, [0, 3, 8, 9, 10])
            zone_cloud = float(cloud.mean())
            if zone_cloud > MAX_ZONE_CLOUD:
                print(f"  - {item['id']} : {zone_cloud:.0%} nuages, image suivante")
                continue
            b = {k: read_band(item, k, bounds, (H, W)) for k in ("blue", "green", "red", "nir")}
        except Exception as e:
            print(f"  ! lecture {item['id']} : {e}", file=sys.stderr)
            continue
        for k in b:
            b[k] = np.nan_to_num(b[k], nan=0.0)

        spot_rc = (int((north - y0) / PIX), int((x0 - west) / PIX))
        res = analyse(b["blue"], b["green"], b["red"], b["nir"], cloud, spot_rc, radius)
        if res["quality"] == "nuageux":
            continue

        def to_ll(row, col):
            x = west + (col + 0.5) * PIX
            y = north - (row + 0.5) * PIX
            lo, la = inv.transform(x, y)
            return round(la, 5), round(lo, 5)

        def pack(e, extra):
            la, lo = to_ll(e["row"], e["col"])
            d = {"lat": la, "lon": lo,
                 "dist_km": round((spot_rc[0] - e["row"]) * PIX / 1000, 2),
                 "x": round((e["col"] + 0.5) / W, 4), "y": round((e["row"] + 0.5) / H, 4)}
            d.update({k: e[k] for k in extra})
            return d

        img_name = f"{spot['id']}.jpg"
        rgb_image(b["blue"], b["green"], b["red"], os.path.join(OUT_DIR, img_name))
        when = item["properties"]["datetime"]
        return {
            "quality": res["quality"],
            "image": img_name,
            "image_date": when,
            "image_id": item["id"],
            "zone_cloud": round(zone_cloud, 3),
            "spot_xy": [round((spot_rc[1] + 0.5) / W, 4), round((spot_rc[0] + 0.5) / H, 4)],
            "size_m": [W * PIX, H * PIX],
            "peaks": [pack(p, ["score", "side"]) for p in res["peaks"]],
            "baines": [pack(bn, ["strength"]) for bn in res["baines"]],
        }
    return {"quality": "nuageux"}


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    spots = load_spots()
    print(f"{len(spots)} spots à analyser")
    out = {"generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "source": "Copernicus Sentinel-2 L2A (Earth Search / AWS Open Data)",
           "attribution": f"Contient des données Copernicus Sentinel modifiées [{dt.date.today().year}]",
           "zones": {}}
    for s in spots:
        print(f"* {s['name']}")
        try:
            z = process_spot(s, {})
        except Exception as e:             # un spot en panne ne bloque pas les autres
            print(f"  ! {e}", file=sys.stderr)
            z = {"quality": "erreur"}
        z.update({"name": s["name"], "lat": s["lat"], "lon": s["lon"],
                  "radius_km": s.get("radius_km", 2.0)})
        out["zones"][s["id"]] = z
        print(f"  -> {z['quality']}, {len(z.get('peaks', []))} pic(s), "
              f"{len(z.get('baines', []))} baïne(s), image {z.get('image_date', '-')}")
    with open(os.path.join(OUT_DIR, "spots.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
