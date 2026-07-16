#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
capybara_pipeline.py
====================================================================
A config-driven pipeline to run the receptivity + topology fire analysis on
ANY region. It has two stages that split along the one hard boundary in this
work:

  STAGE 1  (Earth Engine, Python `ee` API):  build and export a standardized
           raster stack for a region. Everything Earth Engine is good at.
  STAGE 2  (local / Colab / Cloud Run):      run the topology on the exported
           stack. Persistent homology, Mapper, current-flow, receptivity,
           distributed intervention points, KML. None of this can run in GEE.

Add a new fire region = write a RegionConfig. Nothing else changes.

Requires (stage 1): earthengine-api, an authenticated EE account.
Requires (stage 2): numpy, scipy, scikit-image, rasterio, gudhi, networkx,
                    matplotlib.  (pip install ...)
====================================================================
"""
from __future__ import annotations
from dataclasses import dataclass, field
from typing import Optional
import json, math


# ============================================================
#  REGION CONFIG  -- one per fire region
# ============================================================
@dataclass
class RegionConfig:
    name: str                         # "bogota_cerros"
    bbox: tuple                       # (west, south, east, north) in EPSG:4326
    crs: str = "EPSG:32618"           # projected CRS for area/metric work (pick the local UTM)
    scale_m: int = 30                 # export resolution
    target_start: str = "2024-01-01"  # window whose conditions you want scored
    target_end: str = "2024-03-01"
    baseline_years: tuple = (2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023)
    win_doy: tuple = (1, 60)          # same calendar window each year for climatology
    fuel_threshold: float = 0.58      # burnable / percolation threshold on the fuel field
    fires_asset: Optional[str] = None # ee.FeatureCollection id of the fire record (points or polygons)
    n_sectors: int = 12               # spatial sectors to distribute interventions across
    out_dir: str = "./out"

    @property
    def slug(self): return self.name.lower().replace(" ", "_")


# example registry -- adding a region is adding a dict entry
REGIONS = {
    "bogota_cerros": RegionConfig(
        name="bogota_cerros",
        bbox=(-74.30, 4.35, -73.95, 4.85),
        crs="EPSG:32618",
        target_start="2026-05-01", target_end="2026-07-15",   # current window
        win_doy=(121, 196),                                    # May 1 to Jul 15
        fires_asset=None, n_sectors=16,  # e.g. "users/you/uaecob_fires"
    ),
    # Colorado: Wet Mountains near Beulah (Aspen Acres fire, Jul 2026). Fuel-
    # limited, drought-driven ponderosa / pinyon-juniper. Expect dryness + fuel
    # to be the dominant limiting conditions.
    "colorado_wetmts": RegionConfig(
        name="colorado_wetmts",
        bbox=(-105.25, 37.85, -104.75, 38.30),
        crs="EPSG:32613",                      # UTM 13N
        target_start="2026-06-15", target_end="2026-07-15",
        baseline_years=(2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025),
        win_doy=(166, 196),                    # mid-Jun to mid-Jul
        fuel_threshold=0.58,
        fires_asset=None,                      # MTBS perimeters or FIRMS (see guide)
        n_sectors=12),
    # Portugal: Serra do Caramulo, Vouzela (Viseu district) fire, Jul 2026.
    # Flammability-limited eucalyptus/pine; fuel is abundant, so expect moisture
    # (not fuel) to carve the receptive area.
    "portugal_caramulo": RegionConfig(
        name="portugal_caramulo",
        bbox=(-8.30, 40.55, -7.95, 40.85),
        crs="EPSG:32629",                      # UTM 29N
        target_start="2026-07-01", target_end="2026-07-15",
        baseline_years=(2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025),
        win_doy=(182, 213),                    # July
        fuel_threshold=0.58,
        fires_asset=None,                      # ICNF burned areas or FIRMS (see guide)
        n_sectors=12),
}


# ============================================================
#  STAGE 1 -- EARTH ENGINE EXPORT  (runs the `ee` Python API)
# ============================================================
def ee_export(cfg: RegionConfig, to="drive"):
    """
    Build the standardized stack for `cfg` and start export tasks.
    Exports three assets, all clipped to bbox at scale_m, in cfg.crs:
        {slug}_fuel_stack   : Dynamic World fuel prob per year (for the body + history)
        {slug}_context      : ndvi_peak, elevation, slope, built_p, water_p
        {slug}_zscore       : z(LST), -z(SM), -z(NDVI), z(fire prior)   [the v6 index]
    `to` in {"drive","gcs"}.  For GCS set bucket below.
    """
    import ee
    ee.Initialize()
    W, S, E, N = cfg.bbox
    region = ee.Geometry.Rectangle([W, S, E, N])
    yrs = list(cfg.baseline_years)
    d0, d1 = cfg.win_doy

    # ---- fuel field: Dynamic World trees+grass+shrub, median over target ----
    dw = (ee.ImageCollection("GOOGLE/DYNAMICWORLD/V1")
          .filterDate(cfg.target_start, cfg.target_end).filterBounds(region))
    fuel = (dw.select(["trees", "grass", "shrub_and_scrub"]).median()
            .reduce(ee.Reducer.sum()).rename("fuel").clip(region))

    # ---- context ----
    ndvi_peak = (ee.ImageCollection("MODIS/061/MOD13Q1")
                 .filterDate(cfg.target_start, cfg.target_end)
                 .select("NDVI").max().multiply(1e-4).rename("ndvi_peak"))
    dem = ee.Image("USGS/SRTMGL1_003")
    elev = dem.rename("elev")
    slope = ee.Terrain.slope(dem).rename("slope")
    built = dw.select("built").median().rename("built_p")
    water = dw.select("water").median().rename("water_p")
    context = (ndvi_peak.addBands(elev).addBands(slope)
               .addBands(built).addBands(water).clip(region))

    # ---- z-score helper: target-window mean vs same-window multi-year climatology ----
    def seasonal(ic, band):
        def one(y):
            s = ee.Date.fromYMD(y, 1, 1).advance(d0 - 1, "day")
            e = ee.Date.fromYMD(y, 1, 1).advance(d1 - 1, "day")
            return ic.filterDate(s, e).select(band)
        merged = ee.ImageCollection(ee.List(yrs).iterate(
            lambda y, acc: ee.ImageCollection(acc).merge(one(ee.Number(y))),
            ee.ImageCollection([])))
        return merged

    def zscore(ic, band, invert=False):
        tgt = ic.filterDate(cfg.target_start, cfg.target_end).select(band).mean()
        base = seasonal(ic, band)
        mu, sd = base.mean(), base.reduce(ee.Reducer.stdDev()).max(1e-6)
        z = tgt.subtract(mu).divide(sd)
        return z.multiply(-1 if invert else 1).clip(region)

    era5 = ee.ImageCollection("ECMWF/ERA5_LAND/DAILY_AGGR")
    lst = (ee.ImageCollection("MODIS/061/MOD11A2")
           .map(lambda i: i.select("LST_Day_1km").multiply(0.02)
                .rename("LST_Day_1km").copyProperties(i, ["system:time_start"])))
    ndvi = (ee.ImageCollection("MODIS/061/MOD13Q1")
            .map(lambda i: i.select("NDVI").multiply(1e-4)
                 .rename("NDVI").copyProperties(i, ["system:time_start"])))

    zLST = zscore(lst, "LST_Day_1km")                                 # hot = danger
    zSM = zscore(era5, "volumetric_soil_water_layer_1", invert=True)  # dry = danger
    zNDVI = zscore(ndvi, "NDVI", invert=True)                         # curing = danger

    # fire prior
    if cfg.fires_asset:
        fc = ee.FeatureCollection(cfg.fires_asset).map(lambda f: f.set("w", 1))
        prior = fc.reduceToImage(["w"], ee.Reducer.count()).unmask(0)
    else:
        prior = (ee.ImageCollection("MODIS/061/MCD64A1")
                 .filterDate("2015-01-01", cfg.target_start)
                 .select("BurnDate").map(lambda i: i.gt(0)).sum().unmask(0))
    prior = prior.convolve(ee.Kernel.gaussian(1500, 700, "meters"))
    zstack = (zLST.rename("zLST").addBands(zSM.rename("zSM_inv"))
              .addBands(zNDVI.rename("zNDVI_inv")).addBands(prior.rename("fire_prior"))
              .clip(region))

    # ---- export tasks ----
    def _exp(img, suffix):
        args = dict(image=img.toFloat(), description=f"{cfg.slug}_{suffix}",
                    region=region, scale=cfg.scale_m, crs=cfg.crs, maxPixels=1e10)
        if to == "gcs":
            ee.batch.Export.image.toCloudStorage(bucket="YOUR_BUCKET",
                fileNamePrefix=f"{cfg.slug}/{cfg.slug}_{suffix}", **args).start()
        else:
            ee.batch.Export.image.toDrive(fileNamePrefix=f"{cfg.slug}_{suffix}", **args).start()

    _exp(fuel, "fuel_stack")
    _exp(context, "context")
    _exp(zstack, "zscore")
    print(f"[EE] export tasks started for {cfg.slug}. Check the Tasks tab / GCS bucket.")


# ============================================================
#  STAGE 2 -- PYTHON TOPOLOGY  (runs after the export lands)
# ============================================================
def sample_fires_from_raster(fire_path, max_pts=400, min_sep=12, seed=0):
    """Sample fire points (lon,lat) from a fire-count raster (the v6.0
    {region}_fires.tif = MODIS FIRMS + MCD64A1). Cells with detections become
    candidate fires, weighted by count, spatially thinned."""
    import numpy as np, rasterio
    from rasterio.warp import transform as wtr
    with rasterio.open(fire_path) as s:
        fc = np.nan_to_num(s.read(1), nan=0.0); TF, CRS = s.transform, s.crs
    rr, cc = np.nonzero(fc > 0)
    if len(rr) == 0:
        raise ValueError("fire raster has no detections (>0). Widen fireYearsBack or check the region.")
    w = fc[rr, cc]
    rng = np.random.default_rng(seed)
    order = rng.permutation(len(rr))
    order = order[np.argsort(-w[order], kind="stable")]  # prefer higher-count cells
    occ = np.zeros(fc.shape, bool); chosen = []
    for k in order:
        r, c = rr[k], cc[k]
        if not occ[max(0, r-min_sep):r+min_sep, max(0, c-min_sep):c+min_sep].any():
            chosen.append((r, c)); occ[r, c] = True
        if len(chosen) >= max_pts:
            break
    xs = [TF.c + (c + 0.5) * TF.a for _, c in chosen]
    ys = [TF.f + (r + 0.5) * TF.e for r, _ in chosen]
    lon, lat = wtr(CRS, "EPSG:4326", xs, ys)
    return np.column_stack([lon, lat])


def load_stack(cfg: RegionConfig, fuel_path, context_path, fires_lonlat, susc_path=None):
    """Load exported rasters + fire coordinates. fires_lonlat: Nx2 array of (lon,lat).
    If susc_path is given (the Capybara S(x) from capybara-tda-bridge.js) it is
    loaded as the current-flow weight. Any dynamic dryness bands present in the
    context (dryness, chirps_dry, ndwi_dry) are loaded as extra receptivity axes."""
    import numpy as np, rasterio
    from rasterio.warp import transform as wtr
    with rasterio.open(fuel_path) as s:
        fuel = np.nan_to_num(s.read(1), nan=0.0); TF, CRS = s.transform, s.crs
    with rasterio.open(context_path) as s:
        ctx = s.read(); names = list(s.descriptions)
    def g(n, default=None):
        if n in names:
            return np.nan_to_num(ctx[names.index(n)], nan=0.0)
        return default
    # fires -> pixel coords
    xs, ys = wtr("EPSG:4326", CRS, list(fires_lonlat[:, 0]), list(fires_lonlat[:, 1]))
    fr = ((np.array(ys) - TF.f) / TF.e).astype(int)
    fc = ((np.array(xs) - TF.c) / TF.a).astype(int)
    out = dict(fuel=fuel, ndvi=g("ndvi_peak"), elev=g("elev"), slope=g("slope"),
               built=g("built_p"), water=g("water_p"), TF=TF, CRS=CRS,
               fr=np.clip(fr, 0, fuel.shape[0]-1), fc=np.clip(fc, 0, fuel.shape[1]-1))
    # optional dynamic dryness axes (from the Capybara bridge)
    for band in ("dryness", "chirps_dry", "ndwi_dry"):
        v = g(band)
        if v is not None:
            out[band] = v
    # optional Capybara susceptibility S(x); resample to the fuel grid if the
    # export was done at a coarser scale (the bridge exports it at 90 m).
    if susc_path:
        import numpy as np
        from scipy import ndimage as _ndi
        with rasterio.open(susc_path) as s:
            sx = np.nan_to_num(s.read(1), nan=0.0)
        if sx.shape != fuel.shape:
            zoom = (fuel.shape[0] / sx.shape[0], fuel.shape[1] / sx.shape[1])
            sx = _ndi.zoom(sx, zoom, order=1)
            sx = sx[:fuel.shape[0], :fuel.shape[1]]
        out["susc"] = sx
    return out


def receptivity(S, cfg: RegionConfig):
    """Necessary-condition envelope from the fires, combined by Liebig-minimum.
    Static axes: fuel, ndvi, elevation, slope. If the Capybara dynamic dryness
    bands are present (dryness/chirps_dry/ndwi_dry), they are added as dynamic
    necessary axes, so receptivity refreshes with the season."""
    import numpy as np
    from scipy import ndimage
    land = (S["built"] <= 0.3) & (S["water"] <= 0.3)
    conds = {"fuel": (S["fuel"], "lo"), "ndvi": (S["ndvi"], "lo"),
             "elev": (S["elev"], "band"), "slope": (S["slope"], "band")}
    # dynamic axes from the Capybara bridge (drier = more receptive -> lower bound)
    for band in ("dryness", "chirps_dry", "ndwi_dry"):
        if band in S and S[band] is not None:
            conds[band] = (S[band], "lo")
    def smoothstep(x, a, b):
        t = np.clip((x - a) / (b - a + 1e-9), 0, 1); return t*t*(3 - 2*t)
    mem = []
    for name, (arr, side) in conds.items():
        v = arr[S["fr"], S["fc"]]
        p1, p5, p95, p99 = np.percentile(v, [1, 5, 95, 99])
        if side == "lo":
            m = smoothstep(arr, p1, p5)
        else:
            m = np.minimum(smoothstep(arr, p1, p5), 1 - smoothstep(arr, p95, p99))
        mem.append(np.clip(m, 0, 1))
    M = np.stack(mem, 0)
    recept = M.min(0) * land                    # Liebig minimum
    limiting = np.argmin(M, 0)
    return recept, limiting, list(conds.keys())


def connected_body(fuel, land, thr, ds=3):
    """Largest 4-connected burnable component at a coarsened resolution (ds x)."""
    import numpy as np
    from scipy import ndimage
    ST4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], bool)
    H, W = fuel.shape; h, w = H // ds, W // ds
    occ = (((fuel >= thr) & land)[:h*ds, :w*ds]
           .reshape(h, ds, w, ds).mean((1, 3)) >= 0.5)
    lab, _ = ndimage.label(occ, ST4); sz = np.bincount(lab.ravel()); sz[0] = 0
    return (lab == int(sz.argmax())), ds


def current_flow_priority(G, recept_ds, S, ds):
    """Receptivity-weighted current flow: source=fires, sink=wildland-urban interface."""
    import numpy as np
    from scipy import ndimage, sparse
    from scipy.sparse.linalg import spsolve
    H, W = G.shape
    rows, cols = np.nonzero(G); nid = -np.ones((H, W), np.int64)
    nid[rows, cols] = np.arange(len(rows)); NP = len(rows)
    Rc = np.clip(recept_ds, 0.05, 1.0)
    I, J, V = [], [], []; wdeg = np.zeros(NP); NB = [(-1,0),(1,0),(0,-1),(0,1)]
    for k in range(NP):
        r, c = rows[k], cols[k]
        for dr, dc in NB:
            rr, cc = r+dr, c+dc
            if 0 <= rr < H and 0 <= cc < W and nid[rr, cc] >= 0:
                wv = np.sqrt(Rc[r, c]*Rc[rr, cc])
                I.append(k); J.append(nid[rr, cc]); V.append(-wv); wdeg[k] += wv
    for k in range(NP): I.append(k); J.append(k); V.append(wdeg[k])
    L = sparse.csr_matrix((V, (I, J)), shape=(NP, NP))
    # source = fires snapped to body, sink = built-up interface
    built_ds = S["built"][:H*ds:ds, :W*ds:ds][:H, :W] if False else None  # (recompute upstream)
    b = np.zeros(NP)
    _, ind = ndimage.distance_transform_edt(~G, return_indices=True)
    for r, c in zip(S["fr"]//ds, S["fc"]//ds):
        r = min(max(r, 0), H-1); c = min(max(c, 0), W-1)
        rr, cc = ind[0][r, c], ind[1][r, c]
        if nid[rr, cc] >= 0: b[nid[rr, cc]] += 1
    b /= max(b.sum(), 1)
    # sink: any body cell near the domain edge as a generic WUI proxy if no built layer passed
    wui = np.zeros((H, W), bool); wui[:, :2] = wui[:, -2:] = True; wui &= G
    sink = [int(nid[r, c]) for r, c in zip(*np.nonzero(wui))] or [0]
    for sn in sink: b[sn] -= 1.0/len(sink)
    idx = np.array([k for k in range(NP) if k != sink[0]])
    v = np.zeros(NP); v[idx] = spsolve(L[idx][:, idx].tocsc(), b[idx])
    curr = np.zeros(NP)
    for k in range(NP):
        r, c = rows[k], cols[k]; s2 = 0.0
        for dr, dc in NB:
            rr, cc = r+dr, c+dc
            if 0 <= rr < H and 0 <= cc < W and nid[rr, cc] >= 0:
                s2 += np.sqrt(Rc[r, c]*Rc[rr, cc])*abs(v[k]-v[nid[rr, cc]])
        curr[k] = 0.5*s2
    CD = np.zeros((H, W)); CD[rows, cols] = curr
    return CD


def distribute_points(score, recept_ds, G, cfg, TF, CRS, ds):
    """Split the receptive body into a 2-D GRID of sectors (not just latitudinal
    bands) and take the best point in each, so the south and western borders get
    representation instead of everything collapsing onto the eastern ridge."""
    import numpy as np, math
    from scipy import ndimage
    from rasterio.warp import transform as wtr
    H, W = score.shape
    body = G & (recept_ds >= 0.5)
    sc = ndimage.gaussian_filter(np.where(body, score, 0), 1.2)
    rr, cc = np.nonzero(body)
    if len(rr) == 0:
        return []
    rmin, rmax, cmin, cmax = rr.min(), rr.max(), cc.min(), cc.max()
    ar = max((cmax - cmin + 1) / (rmax - rmin + 1), 1e-3)     # body aspect ratio
    ncols = max(1, int(round(math.sqrt(cfg.n_sectors * ar))))
    nrows = max(1, int(math.ceil(cfg.n_sectors / ncols)))
    redges = np.linspace(rmin, rmax + 1, nrows + 1)
    cedges = np.linspace(cmin, cmax + 1, ncols + 1)
    picks = []
    for ri in range(nrows):
        for ci in range(ncols):
            cell = np.zeros((H, W), bool)
            cell[int(redges[ri]):int(redges[ri+1]), int(cedges[ci]):int(cedges[ci+1])] = True
            reg = body & cell
            if reg.sum() < 20:
                continue
            s = np.where(reg, sc, 0)
            r, c = np.unravel_index(int(np.argmax(s)), s.shape)
            if s[r, c] <= 0:
                continue
            x, y = TF * ((c + 0.5) * ds, (r + 0.5) * ds)
            lo, la = wtr(CRS, "EPSG:4326", [x], [y])
            picks.append(dict(lon=float(lo[0]), lat=float(la[0]),
                              score=float(sc[r, c]), sector=ri * ncols + ci + 1))
    picks.sort(key=lambda p: -p["score"])
    for i, p in enumerate(picks):
        p["rank"] = i + 1
    return picks


def export_kml(picks, path):
    from xml.sax.saxutils import escape
    marks = "\n".join(
        f'<Placemark><name>{p["rank"]}</name>'
        f'<description><![CDATA[sector {p["sector"]}, prioridad {p["score"]:.3f}]]></description>'
        f'<Point><coordinates>{p["lon"]:.6f},{p["lat"]:.6f},0</coordinates></Point></Placemark>'
        for p in picks)
    open(path, "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">'
        f'<Document><name>Intervenciones</name>\n{marks}\n</Document></kml>')


# ============================================================
#  TOPOLOGY: Mapper (1+2 skeleton), PH, centralities, criticality, overlays
# ============================================================
def build_mapper(S, cfg, n_points=12000, n_bins=(8, 20), overlap=0.45,
                 eps_m=700, min_samples=7, seed=7):
    """Mapper on the fuel body. 2-D spatial lens, DBSCAN per cover patch, nerve
    computed by hand up to 2-simplices. Returns nodes, edges, triangles, node
    centroids (pixel + world) and per-node features (fuel, elev, fire, susc)."""
    import numpy as np
    from scipy import ndimage
    from scipy.spatial import cKDTree
    from sklearn.cluster import DBSCAN
    from itertools import combinations
    rng = np.random.default_rng(seed)
    fuel, TF = S["fuel"], S["TF"]
    land = (S["built"] <= 0.3) & (S["water"] <= 0.3)
    occ = (fuel >= cfg.fuel_threshold) & land
    lab, _ = ndimage.label(occ, np.ones((3, 3), bool)); sz = np.bincount(lab.ravel()); sz[0] = 0
    G = (lab == int(sz.argmax()))
    rr, cc = np.nonzero(G)
    sel = rng.choice(len(rr), size=min(n_points, len(rr)), replace=False)
    rr, cc = rr[sel], cc[sel]
    x = cc * TF.a + TF.c; y = rr * TF.e + TF.f
    XY = np.column_stack([x, y])
    # adaptive clustering radius: scale to the sampled-point spacing so it works
    # on a 40 km ridge and a 600 km state alike (fixed 700 m collapses at scale).
    span = max((XY[:, 0].max() - XY[:, 0].min()) * (XY[:, 1].max() - XY[:, 1].min()), 1.0)
    spacing = np.sqrt(span / max(len(XY), 1))
    eps_m = max(eps_m, 2.5 * spacing)
    elev = S["elev"][rr, cc]; fv = fuel[rr, cc]
    susc = S["susc"][rr, cc] if "susc" in S else np.zeros(len(rr))
    fx = S["fc"] * TF.a + TF.c; fy = S["fr"] * TF.e + TF.f
    firecount = cKDTree(np.column_stack([fx, fy])).query_ball_point(XY, r=600, return_length=True).astype(float)

    lens = XY
    mins, maxs = lens.min(0), lens.max(0)
    def intervals(lo, hi, nb):
        step = (hi - lo) / nb; pad = step * overlap / 2
        return [(lo + i * step - pad, lo + (i + 1) * step + pad) for i in range(nb)]
    per = [intervals(mins[0], maxs[0], n_bins[0]), intervals(mins[1], maxs[1], n_bins[1])]
    nodes, cents, feats = [], [], []
    for a in per[0]:
        for b in per[1]:
            m = (lens[:, 0] >= a[0]) & (lens[:, 0] <= a[1]) & (lens[:, 1] >= b[0]) & (lens[:, 1] <= b[1])
            idx = np.nonzero(m)[0]
            if len(idx) < min_samples: continue
            db = DBSCAN(eps=eps_m, min_samples=min_samples).fit(XY[idx])
            for lb in set(db.labels_):
                if lb == -1: continue
                mem = idx[db.labels_ == lb]
                if len(mem) < min_samples: continue
                nodes.append(mem); cents.append(XY[mem].mean(0))
                feats.append(dict(fuel=float(fv[mem].mean()), elev=float(elev[mem].mean()),
                                  fire=float(firecount[mem].mean()), susc=float(susc[mem].mean()),
                                  size=int(len(mem))))
    cents = np.array(cents)
    if cents.ndim != 2 or len(cents) < 3:
        return None                      # too few clusters (AOI too sparse/small)
    sets = [set(m.tolist()) for m in nodes]
    E = [(i, j) for i, j in combinations(range(len(nodes)), 2) if sets[i] & sets[j]]
    Eset = set(E)
    TRI = [(i, j, k) for i, j, k in combinations(range(len(nodes)), 3)
           if (i, j) in Eset and (i, k) in Eset and (j, k) in Eset and sets[i] & sets[j] & sets[k]]
    # centroid pixel coords
    px = np.column_stack([(cents[:, 0] - TF.c) / TF.a, (cents[:, 1] - TF.f) / TF.e])
    return dict(nodes=nodes, cents=cents, px=px, edges=E, tris=TRI, feats=feats, G=G)


def mapper_homology(mapper):
    """Betti numbers of the Mapper complex (1+2 skeleton) via GUDHI. b1 = real
    holes after the 2-simplices fill the cover-induced cycles."""
    import gudhi, numpy as np
    st = gudhi.SimplexTree()
    for i in range(len(mapper["cents"])): st.insert([i])
    for e in mapper["edges"]: st.insert(list(e))
    for t in mapper["tris"]: st.insert(list(t))
    st.compute_persistence(persistence_dim_max=True)
    b = st.betti_numbers()
    raw_cycles = len(mapper["edges"]) - len(mapper["cents"])  # + components, approx
    return dict(b0=int(b[0]), b1=int(b[1] if len(b) > 1 else 0),
                raw_1skeleton_cycles=int(max(raw_cycles, 0)),
                n_triangles=len(mapper["tris"]))


def mapper_centralities(mapper):
    """PageRank + betweenness on the 1-skeleton; triangle support + bridges from
    the 2-skeleton (true cuts vs redundant throats)."""
    import networkx as nx, numpy as np
    from collections import defaultdict
    nV = len(mapper["cents"])
    Gm = nx.Graph(); Gm.add_nodes_from(range(nV)); Gm.add_edges_from(mapper["edges"])
    pr = nx.pagerank(Gm, alpha=0.85)
    nbt = nx.betweenness_centrality(Gm, normalized=True)
    ebt = nx.edge_betweenness_centrality(Gm, normalized=True)
    bridges = set(frozenset(b) for b in nx.bridges(Gm))
    tri_sup = defaultdict(int)
    for (a, b, c) in mapper["tris"]:
        for e in [(a, b), (a, c), (b, c)]: tri_sup[frozenset(e)] += 1
    pr = np.array([pr[i] for i in range(nV)])
    nbt = np.array([nbt[i] for i in range(nV)])
    # true bridge edges ranked by betweenness
    edge_rec = []
    for (i, j) in mapper["edges"]:
        b = ebt.get((i, j), ebt.get((j, i), 0.0))
        edge_rec.append(dict(i=i, j=j, betw=float(b), tri=tri_sup[frozenset((i, j))],
                             bridge=frozenset((i, j)) in bridges))
    edge_rec.sort(key=lambda r: -r["betw"])
    hi = edge_rec[:30]
    n_bridges = sum(1 for r in hi if r["bridge"])
    return dict(pagerank=pr, node_betw=nbt, edges=edge_rec,
                bridges_in_top30=int(n_bridges), redundant_in_top30=int(30 - n_bridges))


def make_overlays(S, mapper, cent, recept, cfg, out_png):
    """The Mapper atlas: the same graph over six meaningful backgrounds."""
    import numpy as np
    from scipy import ndimage
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.collections import LineCollection, PolyCollection
    from matplotlib.colors import LightSource, LinearSegmentedColormap
    elev = S["elev"]; H, W = elev.shape
    P = mapper["px"]; cents = mapper["cents"]
    pad = 55
    c0, c1 = max(0, int(P[:, 0].min() - pad)), min(W, int(P[:, 0].max() + pad))
    r0, r1 = max(0, int(P[:, 1].min() - pad)), min(H, int(P[:, 1].max() + pad))
    ls = LightSource(azdeg=315, altdeg=45)
    hs = ls.hillshade(ndimage.gaussian_filter(elev[r0:r1, c0:c1], 1), vert_exag=8.5, dx=30, dy=30)
    Px, Py = P[:, 0] - c0, P[:, 1] - r0; Pc = np.column_stack([Px, Py])
    f = mapper["feats"]
    fuelc = LinearSegmentedColormap.from_list("f", ["#f4e4c1", "#a8c256", "#4a7c1f", "#173a08"])
    terr = LinearSegmentedColormap.from_list("t", ["#2c7a2c", "#a6c66a", "#e6d59a", "#b98a56", "#7a5230"])
    firec = LinearSegmentedColormap.from_list("fi", ["#e8efe0", "#ffd24d", "#ff7a1a", "#8B1A1A"])
    prc = LinearSegmentedColormap.from_list("pr", ["#08306b", "#4292c6", "#a1dab4", "#fed976", "#e31a1c"])
    recc = LinearSegmentedColormap.from_list("rc", ["#2c7fb8", "#7fcdbb", "#fee08b", "#fc8d59", "#b30000"])
    nsz = lambda a: 16 + 150 * (np.array(a) / max(np.array(a).max(), 1))
    def base(ax): ax.imshow(hs, cmap="gray", vmin=.18, vmax=1, interpolation="bilinear"); ax.set_xlim(0, c1-c0); ax.set_ylim(r1-r0, 0); ax.set_xticks([]); ax.set_yticks([])
    def edges(ax, lw=.5, al=.45): ax.add_collection(LineCollection([[Pc[i], Pc[j]] for i, j in mapper["edges"]], colors="#1a1a1a", lw=lw, alpha=al, zorder=3))
    fig, axs = plt.subplots(2, 3, figsize=(16.5, 14)); fig.patch.set_facecolor("white")
    sz = nsz([d["size"] for d in f])
    # 1 fuel
    ax = axs[0, 0]; base(ax); edges(ax)
    sc = ax.scatter(Px, Py, c=[d["fuel"] for d in f], cmap=fuelc, s=sz, ec="k", lw=.3, zorder=4)
    plt.colorbar(sc, ax=ax, fraction=.045, pad=.02).set_label("combustible", fontsize=8); ax.set_title("1-esqueleto sobre relieve, por combustible", fontsize=10, weight="bold")
    # 2 elevation + 2-skeleton
    ax = axs[0, 1]; base(ax)
    ax.add_collection(PolyCollection([Pc[list(t)] for t in mapper["tris"]], facecolors="#8B1A1A", alpha=.14, ec="none", zorder=2)); edges(ax, .45, .4)
    sc = ax.scatter(Px, Py, c=[d["elev"] for d in f], cmap=terr, s=sz, ec="k", lw=.3, zorder=4)
    plt.colorbar(sc, ax=ax, fraction=.045, pad=.02).set_label("elevaci\u00f3n (m)", fontsize=8); ax.set_title("2-esqueleto (2-skeleton), con 2-s\u00edmplices", fontsize=10, weight="bold")
    # 3 fire
    ax = axs[0, 2]; base(ax); edges(ax)
    ax.scatter(S["fc"] - c0, S["fr"] - r0, s=9, c="#00e5ff", marker="x", lw=.8, alpha=.8, zorder=5)
    sc = ax.scatter(Px, Py, c=[d["fire"] for d in f], cmap=firec, s=sz, ec="k", lw=.3, zorder=4)
    plt.colorbar(sc, ax=ax, fraction=.045, pad=.02).set_label("incendios cercanos", fontsize=8); ax.set_title("1-esqueleto por densidad de incendios", fontsize=10, weight="bold")
    # 4 pagerank
    ax = axs[1, 0]; base(ax); edges(ax)
    prn = cent["pagerank"] / cent["pagerank"].max()
    sc = ax.scatter(Px, Py, c=prn, cmap=prc, s=16 + 200 * prn, ec="k", lw=.3, zorder=4)
    plt.colorbar(sc, ax=ax, fraction=.045, pad=.02).set_label("PageRank", fontsize=8); ax.set_title("1-esqueleto por PageRank del nodo", fontsize=10, weight="bold")
    # 5 betweenness
    ax = axs[1, 1]; base(ax); edges(ax)
    bt = cent["node_betw"] / max(cent["node_betw"].max(), 1e-9)
    sc = ax.scatter(Px, Py, c=bt, cmap="magma", s=16 + 200 * bt, ec="k", lw=.3, zorder=4)
    plt.colorbar(sc, ax=ax, fraction=.045, pad=.02).set_label("betweenness", fontsize=8); ax.set_title("1-esqueleto por betweenness (gargantas)", fontsize=10, weight="bold")
    # 6 susceptibility or receptivity background + bridges
    ax = axs[1, 2]; base(ax)
    bg = S["susc"] if "susc" in S else recept
    m = np.ma.masked_where(mapper["G"][r0:r1, c0:c1] == 0, bg[r0:r1, c0:c1])
    ax.imshow(m, cmap=recc, vmin=0, vmax=max(bg.max(), 1e-6), alpha=.6, interpolation="bilinear"); edges(ax, .5, .4)
    for r in cent["edges"][:40]:
        if r["bridge"]:
            i, j = r["i"], r["j"]; ax.plot([Px[i], Px[j]], [Py[i], Py[j]], "-", c="#00e5ff", lw=2.4, zorder=5)
    ax.set_title("S(x) Capybara + puentes reales (2-esqueleto)", fontsize=10, weight="bold")
    fig.suptitle("Atlas Mapper sobre la salida real de Capybara", fontsize=14, weight="bold", y=.995)
    import matplotlib.pyplot as _p; _p.tight_layout(rect=[0, 0, 1, .985])
    fig.savefig(out_png, dpi=120, bbox_inches="tight", facecolor="white"); plt.close(fig)


def run_topology(cfg: RegionConfig, fuel_path, context_path, fires_lonlat, susc_path=None, full=False):
    """Stage 2 orchestrator: returns the distributed intervention points.
    If susc_path (Capybara S(x)) is given, the current-flow conductance is
    weighted by S(x) instead of by receptivity alone.
    If full=True, also runs Mapper (1+2 skeleton), persistent homology,
    PageRank + betweenness, the fused bridge criticality, and writes the atlas
    overlay PNG plus a topology metrics JSON."""
    import numpy as np, os, json as _json
    os.makedirs(cfg.out_dir, exist_ok=True)
    S = load_stack(cfg, fuel_path, context_path, fires_lonlat, susc_path=susc_path)
    recept, limiting, names = receptivity(S, cfg)
    land = (S["built"] <= 0.3) & (S["water"] <= 0.3)
    G, ds = connected_body(S["fuel"], land, cfg.fuel_threshold)
    H, W = S["fuel"].shape; h, w = G.shape
    recept_ds = recept[:h*ds, :w*ds].reshape(h, ds, w, ds).mean((1, 3))
    if "susc" in S:
        sx = S["susc"] / (S["susc"].max() + 1e-9)
        weight_ds = sx[:h*ds, :w*ds].reshape(h, ds, w, ds).mean((1, 3))
        weight_ds = np.where(weight_ds > 0, weight_ds, recept_ds)
    else:
        weight_ds = recept_ds
    CD = current_flow_priority(G, weight_ds, S, ds)
    score = (CD / (CD.max()+1e-9)) * recept_ds
    picks = distribute_points(score, recept_ds, G, cfg, S["TF"], S["CRS"], ds)
    export_kml(picks, os.path.join(cfg.out_dir, f"{cfg.slug}_intervenciones.kml"))
    _json.dump(picks, open(os.path.join(cfg.out_dir, f"{cfg.slug}_points.json"), "w"))
    src = "Capybara S(x)" if "susc" in S else "receptivity"
    print(f"[topology] {cfg.slug}: {picks and len(picks)} points across {cfg.n_sectors} "
          f"sectors | conductance weighted by {src} | axes={names} -> {cfg.out_dir}")

    if full:
        print("[topology] running Mapper + persistent homology + centralities ...")
        mapper = build_mapper(S, cfg)
        if mapper is None:
            print("[topology] Mapper skipped: AOI too sparse/small for clustering.")
            return picks
        homo = mapper_homology(mapper)
        cent = mapper_centralities(mapper)
        overlay = os.path.join(cfg.out_dir, f"{cfg.slug}_mapper_atlas.png")
        make_overlays(S, mapper, cent, recept, cfg, overlay)
        metrics = dict(
            mapper_nodes=len(mapper["cents"]), mapper_edges=len(mapper["edges"]),
            mapper_triangles=len(mapper["tris"]),
            betti0=homo["b0"], betti1=homo["b1"],
            raw_1skeleton_cycles=homo["raw_1skeleton_cycles"],
            pagerank_vs_degree_note="undirected: PageRank tracks degree",
            true_bridges_in_top30_betweenness=cent["bridges_in_top30"],
            redundant_throats_in_top30=cent["redundant_in_top30"])
        _json.dump(metrics, open(os.path.join(cfg.out_dir, f"{cfg.slug}_topology_metrics.json"), "w"), indent=1)
        print(f"[topology] Mapper: {metrics['mapper_nodes']} nodes, {metrics['mapper_edges']} edges, "
              f"{metrics['mapper_triangles']} triangles | Betti b0={homo['b0']} b1={homo['b1']} "
              f"(1-skeleton had {homo['raw_1skeleton_cycles']} cycles) | "
              f"top-30 betweenness edges: {cent['bridges_in_top30']} true bridges, "
              f"{cent['redundant_in_top30']} redundant | atlas -> {overlay}")
        return picks, metrics
    return picks


# ============================================================
#  CLI
# ============================================================
if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Capybara fire-topology pipeline")
    ap.add_argument("region", choices=list(REGIONS), help="region key from REGIONS")
    ap.add_argument("--stage", choices=["export", "topology"], required=True)
    ap.add_argument("--fuel"); ap.add_argument("--context")
    ap.add_argument("--susc", help="Capybara susceptibility raster (optional; from the bridge)")
    ap.add_argument("--fires", help="fire points: a CSV with lon,lat columns, OR a "
                    "fire-count .tif (the v6.0 {region}_fires.tif)")
    ap.add_argument("--full", action="store_true",
                    help="also run Mapper + PH + centralities + atlas overlay")
    ap.add_argument("--to", default="drive")
    a = ap.parse_args()
    cfg = REGIONS[a.region]
    if a.stage == "export":
        ee_export(cfg, to=a.to)
    else:
        import numpy as np
        if a.fires and (a.fires.endswith(".tif") or a.fires.endswith(".tiff")):
            ll = sample_fires_from_raster(a.fires)
            print(f"[fires] sampled {len(ll)} points from raster {a.fires}")
        else:
            fires = np.genfromtxt(a.fires, delimiter=",", names=True)
            ll = np.column_stack([fires["lon"], fires["lat"]])
        run_topology(cfg, a.fuel, a.context, ll, susc_path=a.susc, full=a.full)

# ad-hoc Colorado crop config (UTM13N, Wet Mountains)
REGIONS["colorado_crop"] = RegionConfig(name="colorado_crop",
    bbox=(-105.35,37.80,-104.65,38.40), crs="EPSG:32613",
    target_start="2026-06-15", target_end="2026-07-15",
    fuel_threshold=0.58, n_sectors=14)
