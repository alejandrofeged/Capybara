/**
 * capybara-tda-bridge.js
 * ============================================================================
 * BRIDGE between the legacy Capybara susceptibility model (fable v5_9) and the
 * Python topology pipeline (capybara_pipeline.py).
 *
 * It reproduces the parts of v5_9 that the topology needs and nothing else:
 *
 *   - Dynamic fuel-dryness modifier  (anti-staticness, v5_9):
 *        (a) ENSO-conditional CHIRPS precipitation anomaly
 *        (b) MODIS NDWI surface dryness  (MOD09GA)
 *        (c) SRTM aspect modulation
 *   - Burnable-fuel mask             (MCD12Q1, one-directional suppression)
 *   - Fuel load                      (peak NDVI, floored)
 *   - Historic-fire prior            (density KDE, percentile-recentered)
 *   - Geometric-mean fusion          (soft AND: susceptible AND currently dry)
 *
 * and EXPORTS three rasters named/banded exactly as the pipeline's
 * load_stack() and receptivity() expect:
 *
 *   {slug}_fuel_stack   band: fuel                      (connectivity body + fuel axis)
 *   {slug}_context      bands: ndvi_peak, elev, slope,  (the receptivity axes the
 *                              built_p, water_p,          pipeline already reads) PLUS
 *                              dryness, chirps_dry,       (the dynamic axes to add:
 *                              ndwi_dry, aspect_dry        the SMPT signal you asked for)
 *   {slug}_susceptibility  band: susceptibility         (S(x): current-flow conductance
 *                                                         + source weighting)
 *
 * The join between the two halves is a single raster, S(x). Set CONFIG, Run,
 * then run the three Export tasks. Feed the GeoTIFFs to capybara_pipeline.py.
 * Parameters mirror v5_9 defaults; comments cite the source lines.
 * ============================================================================
 */

// ============================ REGION SELECTOR ===============================
// Pick a region. 'geometry' lets you DRAW a rectangle in the Code Editor (use
// the rectangle tool; it imports automatically as `geometry`) and analyze it.
var REGION_CHOICE = 'bogota';        // 'bogota' | 'colorado' | 'portugal' | 'geometry'

// Presets: rectangle [W,S,E,N], ENSO phase, and the target window.
var PRESETS = {
  bogota:   {rect: [-74.30,  4.35, -73.95,  4.85], enso: 'el_nino',   start: '2026-05-01', end: '2026-07-15'},
  colorado: {rect: [-105.35, 37.80, -104.65, 38.40], enso: 'all_years', start: '2026-06-15', end: '2026-07-15'},
  portugal: {rect: [-8.30,  40.55, -7.95,  40.85], enso: 'all_years', start: '2026-07-01', end: '2026-07-15'}
};
var TODAY = '2026-07-15';            // "now" for the dynamic dryness terms

// --- resolve the AOI, dates and ENSO from the choice ---
var REGION, ENSO_PHASE, TARGET_START, TARGET_END, SLUG;
if (REGION_CHOICE === 'geometry') {
  // DRAW a rectangle first. Falls back to Bogota if nothing is drawn.
  REGION = (typeof geometry !== 'undefined') ? geometry
                                             : ee.Geometry.Rectangle([-74.30, 4.35, -73.95, 4.85]);
  ENSO_PHASE = 'all_years'; TARGET_START = '2026-06-15'; TARGET_END = '2026-07-15'; SLUG = 'geometry_aoi';
} else {
  var P = PRESETS[REGION_CHOICE];
  REGION = ee.Geometry.Rectangle(P.rect);
  ENSO_PHASE = P.enso; TARGET_START = P.start; TARGET_END = P.end; SLUG = REGION_CHOICE;
}

// --- auto-select the local UTM zone from the AOI centroid (fixes wrong-zone
//     exports automatically: Bogota->18N, Colorado->13N, Portugal->29N) ---
var cen  = REGION.centroid(10).coordinates().getInfo();
var lon0 = cen[0], lat0 = cen[1];
var zone = Math.floor((lon0 + 180) / 6) + 1;
var CRS  = 'EPSG:' + ((lat0 >= 0 ? 32600 : 32700) + zone);

// --- adaptive export scale so a large AOI does not time out ---
// fuel/context aim for a fixed pixel budget; susceptibility is 3x coarser
// (the pipeline downsamples it anyway).
var areaM2 = REGION.area(10).getInfo();
var PIX_BUDGET = 15e6;                                    // target max pixels for fuel/context
var SCALE = Math.max(30, Math.round(Math.sqrt(areaM2 / PIX_BUDGET) / 10) * 10);
var SUSC_SCALE = SCALE * 3;

print('Region:', REGION_CHOICE, '| AOI km2:', Math.round(areaM2 / 1e6),
      '| CRS:', CRS, '| SCALE:', SCALE + ' m', '| SUSC_SCALE:', SUSC_SCALE + ' m',
      '| ENSO:', ENSO_PHASE);

// Optional fire record (points/polygons). If null, uses FIRMS VIIRS density.
var FIRES_FC = null;                 // e.g. ee.FeatureCollection('users/you/uaecob_fires')

// --- v5_9 dryness params (fable lines 1748-1758) ---
var DRY = {
  chirpsTrailDays: 90, chirpsBaselineYrs: 10, chirpsSmoothM: 8000,
  modisDays: 48,
  wChirps: 0.30, wModis: 0.40, wAspect: 0.30,   // v5_9: terrain+MODIS carry texture
  gain: 0.6                                      // factor ~[0.7, 1.3]
};
// Dryness signals are inherently coarse (CHIRPS ~5.5 km, MODIS ~500 m). Compute
// them on a coarse grid so the CHIRPS climatology chain is not re-evaluated at
// every fine pixel (the cause of the context-export timeout). Export resamples
// them up; they are smooth, so nothing is lost.
var DRY_SCALE = 500;
// --- v5_9 fuel params (fable lines 1770-1779) ---
var FUEL = { loadFloor: 0.25, suppressFloor: 0.12, threshold: 0.58 };
// --- fusion balance (v5_9 "balanced" preset) ---
var FUSE = { wPrior: 0.55, wLike: 1.0 };


// ============================================================
//  ENSO YEAR LOOKUP  (verbatim from fable v5_9, lines 200-210)
// ============================================================
var ENSO_YEAR_TABLE = {
  2015:'el_nino', 2016:'el_nino', 2017:'la_nina', 2018:'la_nina',
  2019:'el_nino', 2020:'la_nina', 2021:'la_nina', 2022:'la_nina',
  2023:'el_nino', 2024:'el_nino', 2025:'la_nina', 2026:'la_nina'
};
function ensoYears(phase) {
  var ys = [];
  for (var y = 2015; y <= 2024; y++)
    if (phase === 'all_years' || ENSO_YEAR_TABLE[y] === phase) ys.push(y);
  return ys;
}

function unit(img, lo, hi) { return img.subtract(lo).divide(hi - lo).clamp(0, 1); }

// ============================================================
//  (a) ENSO-CONDITIONAL CHIRPS PRECIPITATION ANOMALY  (v5_9 dryness term a)
//  Current trailing 90-day rainfall vs the SAME ENSO phase's climatology for
//  the same calendar window. Positive = drier than this phase normally is.
// ============================================================
var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/PENTAD');   // 5-day totals: ~18 images
                                                            // over 90 d vs ~90 daily
var today = ee.Date(TODAY);
var curPrecip = chirps.filterDate(today.advance(-DRY.chirpsTrailDays, 'day'), today)
                      .select('precipitation').sum();
var doy = today.getRelative('day', 'year');
var climYears = ensoYears(ENSO_PHASE);
var climImgs = ee.ImageCollection(ee.List(climYears).map(function (y) {
  var end = ee.Date.fromYMD(y, 1, 1).advance(doy, 'day');
  return chirps.filterDate(end.advance(-DRY.chirpsTrailDays, 'day'), end)
               .select('precipitation').sum().set('y', y);
}));
var climMean = climImgs.mean();
// deficit fraction: how much drier than the phase-normal (bounded).
// NOTE: CHIRPS is a coarse (~5.5 km) product, so we pin it to a coarse grid
// with reproject instead of a large focal kernel. An 8 km focal_mean at 30 m
// would be a 535 px kernel and exceeds Earth Engine's 512 px limit.
var chirpsDry = climMean.subtract(curPrecip).divide(climMean.max(1))
                 .clamp(-1, 1).unitScale(-1, 1)
                 .reproject({crs: CRS, scale: 2500}).resample('bilinear')
                 .rename('chirps_dry').clip(REGION);

// ============================================================
//  (b) MODIS NDWI SURFACE DRYNESS  (v5_9 dryness term b; MOD09GA)
//  NDWI = (NIR - SWIR)/(NIR + SWIR); dry = low NDWI.
// ============================================================
var mod09 = ee.ImageCollection('MODIS/061/MOD09GA')
  .filterDate(today.advance(-DRY.modisDays, 'day'), today);
function ndwi(img) {
  var nir  = img.select('sur_refl_b02').multiply(1e-4);
  var swir = img.select('sur_refl_b06').multiply(1e-4);
  return nir.subtract(swir).divide(nir.add(swir).max(1e-4)).rename('ndwi');
}
var ndwiMed = mod09.map(ndwi).median();
var ndwiDry = unit(ndwiMed.multiply(-1), -0.3, 0.4)     // invert: low NDWI = dry
              .rename('ndwi_dry').clip(REGION);

// ============================================================
//  (c) SRTM ASPECT MODULATION  (v5_9 dryness term c)
//  South/southwest-facing slopes read drier (N. hemisphere insolation),
//  scaled by slope so flats have no aspect effect.
// ============================================================
var dem    = ee.Image('USGS/SRTMGL1_003');
var slope  = ee.Terrain.slope(dem);
var aspect = ee.Terrain.aspect(dem);
var swAffinity = aspect.subtract(225).multiply(Math.PI / 180).cos().add(1).divide(2); // 1 at SW
var aspectDry = swAffinity.multiply(slope.divide(30).clamp(0, 1))
                 .unitScale(0, 1).rename('aspect_dry').clip(REGION);

// ---- combine the three into the dryness modifier (centered on 1.0) ----
// pin the whole combination to the coarse grid so the CHIRPS/MODIS chains
// evaluate once at DRY_SCALE, not per 30 m pixel.
var dry01 = chirpsDry.multiply(DRY.wChirps)
             .add(ndwiDry.multiply(DRY.wModis))
             .add(aspectDry.multiply(DRY.wAspect))
             .divide(DRY.wChirps + DRY.wModis + DRY.wAspect)            // [0,1], higher = drier
             .reproject({crs: CRS, scale: DRY_SCALE});
var drynessModifier = dry01.subtract(0.5).multiply(DRY.gain).add(1)     // ~[0.7,1.3]
                       .rename('dryness').clip(REGION);
// also coarsen the individual exported dryness bands
chirpsDry = chirpsDry.reproject({crs: CRS, scale: DRY_SCALE});
ndwiDry   = ndwiDry.reproject({crs: CRS, scale: DRY_SCALE});
aspectDry = aspectDry.reproject({crs: CRS, scale: DRY_SCALE});

// ============================================================
//  FUEL: presence (Dynamic World) + load (peak NDVI) + burnable mask
// ============================================================
var dw = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1')
  .filterDate(TARGET_START, TARGET_END).filterBounds(REGION);
var fuel = dw.select(['trees','grass','shrub_and_scrub']).median()
             .reduce(ee.Reducer.sum()).rename('fuel').clip(REGION);   // fuel PRESENCE
var built = dw.select('built').median().rename('built_p').clip(REGION);
var water = dw.select('water').median().rename('water_p').clip(REGION);

var ndviPeak = ee.ImageCollection('MODIS/061/MOD13Q1')
  .filterDate(TARGET_START, TARGET_END).select('NDVI').max().multiply(1e-4)
  .rename('ndvi_peak').clip(REGION);
var fuelLoad = ee.Image(FUEL.loadFloor)
  .add(unit(ndviPeak, 0.2, 0.8).multiply(1 - FUEL.loadFloor))
  .rename('fuel_load').clip(REGION);                                    // v5_9 fuelLoadFloor 0.25

// burnable mask: MCD12Q1 non-fuel classes suppressed, never vetoed (v5_9 useFuelMask)
var lc = ee.ImageCollection('MODIS/061/MCD12Q1').filterDate('2022-01-01','2023-01-01')
          .first().select('LC_Type1');
var nonFuel = lc.eq(0).or(lc.eq(13)).or(lc.eq(15)).or(lc.eq(16));       // water, urban, snow, barren
var burnable = nonFuel.multiply(FUEL.suppressFloor)
                .add(nonFuel.not()).rename('burnable').clip(REGION);    // 0.12 on non-fuel, else 1

// ============================================================
//  HISTORIC-FIRE PRIOR  (density KDE, percentile-recentered a la rescalePrior)
// ============================================================
var firePts;
if (FIRES_FC) {
  firePts = ee.FeatureCollection(FIRES_FC).map(function (f) { return f.set('w', 1); })
             .reduceToImage(['w'], ee.Reducer.count()).unmask(0);
} else {
  firePts = ee.ImageCollection('FIRMS').filterDate('2015-01-01', TODAY)
             .select('T21').max().gt(0).unmask(0);
}
// smooth on a COARSE grid so the kernel is small and fast (avoids timeouts).
var priorRaw = firePts.reproject({crs: CRS, scale: 1000})
               .focal_mean(2, 'circle', 'pixels')      // 2 px at 1 km = ~2 km smooth
               .reproject({crs: CRS, scale: 1000})
               .rename('pr');                            // fixed band name for the keys below
// percentile-recenter to [0.20, 0.80] (v5_9 rescalePrior floor/ceil), computed
// at a coarse scale with bestEffort so the reduceRegion does not time out.
var pP = priorRaw.reduceRegion({reducer: ee.Reducer.percentile([5, 95]),
          geometry: REGION, scale: 500, maxPixels: 1e9, bestEffort: true});
var pLo = ee.Number(pP.get('pr_p5'));
var pHi = ee.Number(pP.get('pr_p95'));
// guard the degenerate case (FIRMS is nearly empty over Bogota): fall back to
// a flat floor prior so unitScale does not divide by zero.
pHi = ee.Number(ee.Algorithms.If(pHi.subtract(pLo).lt(1e-6), pLo.add(1), pHi));
var prior = priorRaw.unitScale(pLo, pHi).clamp(0, 1)
             .multiply(0.6).add(0.20).rename('prior').clip(REGION);     // -> [0.20, 0.80]

// ============================================================
//  SUSCEPTIBILITY S(x)  =  geometric-mean soft AND  (v5_9 intersection fusion)
//  susceptible (prior)  AND  currently combustible (fuel load x dryness), gated.
// ============================================================
var pPrior = prior.clamp(0.05, 0.95);
var pLike  = fuelLoad.multiply(drynessModifier).multiply(burnable).clamp(0.02, 1.0);
var wSum   = FUSE.wPrior + FUSE.wLike;
var S = pPrior.pow(FUSE.wPrior / wSum)
         .multiply(pLike.pow(FUSE.wLike / wSum))
         .rename('susceptibility').clip(REGION);

// ============================================================
//  DISPLAY
// ============================================================
Map.centerObject(REGION, 11);
var ramp = ['#08306b','#4292c6','#a1dab4','#fed976','#e31a1c'];
Map.addLayer(fuel,           {min:0, max:1.5, palette:['#f7f7f7','#238443']}, 'fuel presence', false);
Map.addLayer(drynessModifier,{min:0.7, max:1.3, palette:ramp}, 'dryness modifier', false);
Map.addLayer(prior,          {min:0.2, max:0.8, palette:ramp}, 'fire prior', false);
Map.addLayer(S,              {min:0, max:0.8, palette:ramp}, 'susceptibility S(x)', true);

// ============================================================
//  EXPORTS  (named/banded exactly for capybara_pipeline.py)
// ============================================================
function exp(img, suffix, scale) {
  Export.image.toDrive({
    image: img.toFloat(), description: SLUG + '_' + suffix,
    fileNamePrefix: SLUG + '_' + suffix,
    region: REGION, scale: scale || SCALE, crs: CRS, maxPixels: 1e10
  });
}
// 1) fuel presence -> the connectivity body + fuel receptivity axis
exp(fuel, 'fuel_stack');
// 2) context: the axes the pipeline reads + the DYNAMIC dryness axes to add
exp(ndviPeak.addBands(dem.rename('elev')).addBands(slope.rename('slope'))
      .addBands(built).addBands(water)
      .addBands(drynessModifier).addBands(chirpsDry)
      .addBands(ndwiDry).addBands(aspectDry),
    'context');
// 3) S(x): the join. current-flow conductance + source weighting. Coarse: the
//    pipeline resamples it to the fuel grid and downsamples to 90 m anyway.
exp(S, 'susceptibility', SUSC_SCALE);

print('Bridge ready. ENSO phase:', ENSO_PHASE, '| climatology years:', ensoYears(ENSO_PHASE));
print('Run the 3 Export tasks, then feed the GeoTIFFs to capybara_pipeline.py.');
print('In the pipeline, pass the susceptibility raster as the current-flow weight, '
    + 'and add dryness/chirps_dry/ndwi_dry as receptivity axes.');
