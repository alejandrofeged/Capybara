# Capybara TDA — topological wildfire intervention analysis

Where should we intervene to reduce wildfire risk, when fire **occurrence** is
not reliably predictable? This pipeline stops trying to predict where fire will
start and instead (1) detects where the **necessary conditions** for fire
co-occur today, and (2) uses **topological data analysis** of the fuel bed to
prioritise interventions. It has been run across three contrasting fire regimes
(Bogotá, Colorado, Portugal) through one identical method.

## Why this approach

Predicting occurrence fails for structural reasons: ~95% of ignitions are human
(a social process, not a physical one), and the small fires that dominate many
landscapes fall below satellite detection limits. Rather than predict *where and
when* a fire starts, we detect *where the conditions that produced past fires are
met now*, combining them by **Liebig's law of the minimum** (a cell is receptive
only if its weakest necessary condition is met — conditions do not compensate).
Then topology tells us the shape of the connected fuel and where to cut it.

## Architecture (two stages)

```
  STAGE 1  Google Earth Engine            STAGE 2  Python (local / Colab / cloud)
  ─────────────────────────────           ─────────────────────────────────────
  capybara-v6.0.js (or the bridge)   ───▶  capybara_pipeline.py
   exports per region:                      receptivity  (Liebig necessary conditions)
     {region}_fuel_stack.tif                connected body + current-flow pinch points
     {region}_context.tif                   persistent homology (Betti numbers)
     {region}_susceptibility.tif            Mapper 1+2 skeleton, PageRank, betweenness
     {region}_fires.tif                     true bridges vs redundant throats
     {region}_scars_s2.tif                  multiscale bottleneck density
                                            distributed intervention points + KML
```

Earth Engine does the raster half (it scales globally). Persistent homology,
Mapper, and the sparse current-flow solve **cannot** run in Earth Engine and
live in Python. The join between the two halves is a small set of GeoTIFFs.

## Install (Stage 2)

```bash
pip install -r requirements.txt
```

## Usage

**Stage 1 — export the rasters (Earth Engine).** Open `gee/capybara-v6.0.js` in
the Earth Engine Code Editor, tick **TDA exports** in the control panel, pick a
region (or draw a polygon and select the `custom` AOI mode), run, and launch the
export tasks. It auto-selects the local UTM zone and an adaptive scale so large
AOIs do not time out. If you don't have the full model, `gee/capybara-tda-bridge.js`
is a self-contained exporter with the same outputs.

**Stage 2 — run the topology.**

```bash
python capybara_pipeline.py bogota_cerros --stage topology --full \
    --fuel   bogota_cerros_fuel_stack.tif \
    --context bogota_cerros_context.tif \
    --susc   bogota_cerros_susceptibility.tif \
    --fires  bogota_cerros_fires.tif        # a fire raster OR a lon,lat CSV
```

Writes to `./out/`: the distributed intervention KML and points JSON, the Mapper
atlas, and a topology metrics JSON (Betti numbers, bridge counts). Drop `--full`
for just the intervention points (faster). Zero-install alternative:
`notebooks/capybara_colab.ipynb`.

## Adding a region

A region is one `RegionConfig` in `capybara_pipeline.py`: bounding box, local UTM
CRS, fire-season window, fuel threshold. Everything downstream adapts.

## Cross-regime results

The same method reads three different fire environments correctly. The clearest
signal is Betti-0 (the number of connected fuel components):

| Region | Regime | Betti-0 | Reading |
|---|---|---|---|
| Colorado (Wet Mts) | fuel-limited | ~16 | fragmented mosaic; fuel does its own fragmenting |
| Bogotá (Cerros) | mixed | 2–3 | near-continuous Andean ridge |
| Portugal (Caramulo) | flammability-limited | 1 (b1=0) | one continuous, hole-free sheet; cannot be fragmented |

In Portugal, fuel limits 0% of the safe area and moisture limits ~48%, the
textbook flammability-limited signature. The practical corollary: where the fuel
is one solid sheet (Portugal), the connectivity lever is gone and only moisture
and ignition matter; where it is a mosaic (Colorado), the landscape is already
partly fragmented.

## Monitoring

The pipeline is deterministic and config-driven, so it re-runs cleanly on a
schedule. To monitor a region over time, re-export Stage 1 on a cadence (the
dynamic dryness refreshes with the season) and re-run Stage 2; keep the dated
`out/` folders to track how receptivity and topology evolve. For unattended
operation, wrap both stages in a Cloud Run job triggered by Cloud Scheduler and
export to a bucket.

## Method notes and honest limitations

- **Receptivity is a snapshot.** Its numbers are specific to the export date and
  window; publish with a visible date.
- **Susceptibility** is the Bayesian + embedding posterior from the Capybara
  model; the topology rides on it. **Fuel** is a Dynamic World land-cover
  probability (vegetation presence), not a measured fuel load.
- **The fire record matters.** MODIS FIRMS misses small fires; the Sentinel-2
  dNBR scar layer catches finer burns and makes a better receptivity envelope.
- **Connectivity analysis is isotropic.** A slope/wind-directed version is the
  next refinement.
- Treat a new region's first run as a **calibration**, not a finished product
  (re-estimate the fuel threshold where the body first spans).

## License

MIT (see `LICENSE`). The intervention-point outputs are published as FAIR Digital
Objects (CC-BY-4.0) with checksums and provenance.
