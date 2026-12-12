<p align="center"><img src="assets/banner.svg" alt="Capybara TDA: where to cut a connected fuel bed" width="100%"></p>

<p align="center">
<img src="https://img.shields.io/badge/status-working%20code-000000?style=flat-square" alt="Status: working code">
<img src="https://img.shields.io/badge/topology-Python-000000?style=flat-square" alt="Topology stage in Python">
<img src="https://img.shields.io/badge/rasters-Earth%20Engine%20JavaScript-000000?style=flat-square" alt="Raster stage in Earth Engine JavaScript">
<a href="capybara-tda/LICENSE"><img src="https://img.shields.io/badge/license-MIT-000000?style=flat-square" alt="MIT license"></a>
<a href="https://github.com/alejandrofeged/capybara-ews"><img src="https://img.shields.io/badge/operational%20model-capybara--ews-000000?style=flat-square" alt="Operational model: capybara-ews"></a>
</p>

Most wildfire ignitions are human, and the small fires that dominate many landscapes fall below satellite detection, so this pipeline does not try to predict where a fire will start. It maps where the necessary conditions for fire co-occur now, combined by Liebig's law of the minimum, and then reads the shape of the connected fuel bed to rank where an intervention would break that connection. The same code has been run on three contrasting fire regimes: Bogotá, Colorado and Portugal.

This repository is the fuel-bed and intervention analysis of the Capybara Center. The operational early warning model and its scored situation reports live in [capybara-ews](https://github.com/alejandrofeged/capybara-ews).

## Highlights

<table>
<tr>
<td align="center" width="25%"><h3>3</h3><sub>fire regimes run through one identical method: Bogotá, Colorado, Portugal</sub></td>
<td align="center" width="25%"><h3>~16 vs 1</h3><sub>Betti-0 of the fuel body: fuel-limited Colorado against flammability-limited Portugal</sub></td>
<td align="center" width="25%"><h3>~48%</h3><sub>of Portugal's safe area limited by moisture; fuel limits 0%</sub></td>
<td align="center" width="25%"><h3>6%</h3><sub>of one MODIS pixel: the size of a typical Bogotá wildfire (5.8 ha against 100 ha)</sub></td>
</tr>
</table>

- Colorado's Wet Mountains (fuel-limited) read as a fragmented mosaic, Betti-0 about 16. Bogotá's Cerros Orientales (mixed) read as a near-continuous ridge, 2 to 3. Portugal's Serra do Caramulo (flammability-limited) reads as one sheet with no holes.
- Where fuel forms one continuous sheet, as in Portugal, the connectivity lever is gone and only moisture and ignition remain. Where it is already a mosaic, as in Colorado, the landscape does part of the fragmenting itself.
- The pipeline does not predict ignition, and receptivity is a dated snapshot. IDIGER counts 279 wildfires in Bogotá since 2010, a mean of about 5.8 ha each, against a MODIS pixel of 100 ha. That is a resolution mismatch, not a tuning problem; the Sentinel-2 burned-scar layer catches finer burns.
- Connectivity is isotropic (no slope or wind direction), and "fuel" is land-cover probability, not a measured fuel load.

| Region | Regime | Betti-0 | Reading |
|---|---|---|---|
| Colorado, Wet Mountains | fuel-limited | about 16 | fragmented mosaic; the fuel does its own fragmenting |
| Bogotá, Cerros Orientales | mixed | 2 to 3 | near-continuous Andean ridge |
| Portugal, Serra do Caramulo | flammability-limited | 1, with Betti-1 = 0 | one continuous, hole-free sheet; cannot be fragmented |

## What is here

Everything lives in [`capybara-tda/`](capybara-tda/), which has its own [detailed README](capybara-tda/README.md).

| Path | Contents |
|---|---|
| [`capybara_pipeline.py`](capybara-tda/capybara_pipeline.py) | Stage 2: region configs, receptivity, connected fuel body, current flow, distributed intervention points, Mapper, Betti numbers, centralities, KML. Also an optional Stage 1 export through the Python Earth Engine API. |
| [`gee/capybara-v6.0.js`](capybara-tda/gee/capybara-v6.0.js) | The full Capybara wildfire and flood model with a **TDA exports** checkbox that writes the Stage 1 rasters for the current model region |
| [`gee/capybara-tda-bridge.js`](capybara-tda/gee/capybara-tda-bridge.js) | Self-contained Stage 1 exporter for users without the full model: fuel, context with dynamic dryness axes, and susceptibility |
| [`notebooks/capybara_colab.ipynb`](capybara-tda/notebooks/capybara_colab.ipynb) | Zero-install Colab run of Stage 2 (intervention points only) |
| [`requirements.txt`](capybara-tda/requirements.txt) | Stage 2 dependencies |
| [`LICENSE`](capybara-tda/LICENSE) | MIT |

## Reproduce

**Stage 1, Earth Engine.** Two routes produce the rasters. Both pick the local UTM zone and an adaptive export scale so large areas do not time out.

- *Full model.* Open `gee/capybara-v6.0.js` in the [Earth Engine Code Editor](https://code.earthengine.google.com/), tick **TDA exports (topology pipeline)**, pick a region or draw a polygon and select the `custom` AOI mode, run, and launch the export tasks. It exports fuel, context, susceptibility, observed fires (MODIS FIRMS and MCD64A1) and Sentinel-2 dNBR burned scars.
- *Bridge.* Open `gee/capybara-tda-bridge.js`, set `REGION_CHOICE` to `bogota`, `colorado`, `portugal` or `geometry`, run, and launch the three export tasks: `<slug>_fuel_stack`, `<slug>_context` and `<slug>_susceptibility`. The bridge does not export a fire raster, so supply fires as a CSV with a `lon,lat` header.

**Stage 2, Python.**

```bash
git clone https://github.com/alejandrofeged/Capybara.git
cd Capybara/capybara-tda
pip install -r requirements.txt
pip install scikit-learn   # needed by --full (DBSCAN in the Mapper step)

python capybara_pipeline.py bogota_cerros --stage topology --full \
    --fuel    bogota_fuel_stack.tif \
    --context bogota_context.tif \
    --susc    bogota_susceptibility.tif \
    --fires   fires.csv        # or the fire-count .tif exported by capybara-v6.0.js
```

Region keys are `bogota_cerros`, `colorado_wetmts` and `portugal_caramulo`. Outputs go to `./out/`: `<region>_intervenciones.kml` and `<region>_points.json`, plus, with `--full`, `<region>_mapper_atlas.png` and `<region>_topology_metrics.json` (Betti numbers, bridge counts). Map labels are in Spanish. Drop `--full` for the intervention points alone, which is faster. `--susc` is optional; without it, current flow is weighted by receptivity.

**Adding a region.** A region is one `RegionConfig` entry in `REGIONS`: bounding box, local UTM CRS, target window, baseline years, fuel threshold (0.58 by default) and number of sectors. Everything downstream adapts. Add the entry above the command-line block, or the CLI will not see it.

**Monitoring.** The pipeline is deterministic and config-driven. To follow a region over time, re-export Stage 1 on a cadence (the dynamic dryness refreshes with the season), re-run Stage 2, and keep dated `out/` folders. For unattended runs, both stages could be wrapped in a Cloud Run job triggered by Cloud Scheduler; that deployment is not included here.

## Method in brief

```
  STAGE 1  Google Earth Engine                 STAGE 2  Python (local / Colab / cloud)
  ──────────────────────────────               ─────────────────────────────────────
  capybara-v6.0.js  or  the bridge      ───▶   capybara_pipeline.py
   exports per region:                          receptivity (Liebig necessary conditions)
     <slug>_fuel_stack.tif                      connected body + current-flow pinch points
     <slug>_context.tif                         distributed intervention points + KML
     <slug>_susceptibility.tif                  Mapper 1- and 2-skeleton, Betti numbers
     <slug>_fires.tif     (v6.0 only)           PageRank, betweenness
     <slug>_scars_s2.tif  (v6.0 only)           true bridges vs redundant throats
```

Earth Engine does the raster half. Mapper, the Betti numbers and the sparse current-flow solve cannot run in Earth Engine, so they live in Python. The join between the two halves is a small set of GeoTIFFs.

1. **Receptivity.** For each axis (fuel presence, peak NDVI, elevation, slope, and the dryness bands when the context carries them), the values at past fire locations set an envelope: membership rises between their 1st and 5th percentiles, and for elevation and slope also falls between the 95th and 99th. A cell's receptivity is the minimum across axes, so conditions do not compensate for each other. Built-up and water cells are masked, and the limiting axis is recorded per cell.
2. **Connected body.** The largest connected cluster of cells with fuel above the threshold, on a 3× coarsened grid.
3. **Current flow.** A graph Laplacian on the body, with conductance from the susceptibility S(x) or from receptivity, and sources at past fires snapped to the body. High current density marks pinch points.
4. **Intervention points.** Current density times receptivity, split into a two-dimensional grid of 12 to 16 sectors, with the best cell in each sector, so points spread across the body instead of collapsing onto one ridge.
5. **Topology (`--full`).** Mapper on 12,000 sampled body cells: a two-dimensional spatial lens, an 8 × 20 cover with 45% overlap, DBSCAN in each patch, and the nerve up to triangles. GUDHI gives the Betti numbers of that complex; networkx gives PageRank and betweenness. The 30 highest-betweenness edges are split into true bridges, whose removal disconnects the graph, and redundant throats, which have a parallel path.

## Status and limitations

Working research code: no tests, and the runs behind the cross-regime table are not archived in this repository.

- **Receptivity is a snapshot.** Its values are specific to the export date and window (the configured windows end 15 July 2026). Publish any map with a visible date.
- **Susceptibility.** In the full-model route, S(x) is the Bayesian and embedding posterior of the Capybara model. In the bridge it is a geometric-mean fusion of a historical fire prior with fuel load times dryness. The topology rides on it either way.
- **Fuel** is Dynamic World land-cover probability (vegetation presence), not a measured fuel load.
- **The fire record matters.** MODIS FIRMS misses small fires; the Sentinel-2 dNBR scar layer catches finer burns and gives a better receptivity envelope.
- **Connectivity is isotropic.** A slope- and wind-directed version is the next refinement.
- **The current-flow sink is a placeholder.** Body cells on the left and right edges of the analysis window stand in for the wildland-urban interface; the built-up layer is read but not yet used as the sink.
- **Betti numbers belong to the Mapper complex**, built on the largest connected fuel body. They depend on the cover and clustering settings above. A Betti-0 above 1 means that complex splits into pieces at that resolution. On an undirected graph, PageRank largely tracks degree.
- **Treat a new region's first run as a calibration**, not a finished product: re-estimate the fuel threshold where the body first spans the area.

## Citation

```bibtex
@software{fegedrivadeneira2026capybaratda,
  author    = {Feged-Rivadeneira, Alejandro},
  title     = {Capybara TDA: topological wildfire intervention analysis},
  year      = {2026},
  publisher = {Capybara Center},
  url       = {https://github.com/alejandrofeged/Capybara}
}
```

## License

Code under the MIT License, see [`LICENSE`](LICENSE). Intervention-point outputs are released under CC BY 4.0.

<p><img src="https://raw.githubusercontent.com/alejandrofeged/alejandrofeged/main/assets/remolinos-banda.jpg" alt="" width="100%"></p>
<p align="center">Part of <a href="https://github.com/alejandrofeged">github.com/alejandrofeged</a> · <a href="https://alejandrofeged.netlify.app/">alejandrofeged.netlify.app</a></p>
