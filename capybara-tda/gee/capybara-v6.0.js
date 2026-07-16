/**
 * ============================================================================
 * CAPYBARA v6.0  =  fable v5_9 model  +  TDA pipeline export
 * ----------------------------------------------------------------------------
 * A single checkbox ("TDA exports") in the control panel. When ON, the model
 * ALSO exports fuel, context, susceptibility, observed fires (FIRMS+MCD64A1)
 * and Sentinel-2 dNBR scars for whatever region the model is running -- Country,
 * Bogota, or any sub-region you pick. It does NOT override the deployment
 * profile; it follows the model's own AOI. Auto local-UTM + adaptive scale.
 * ============================================================================
 */
// ===================== TDA EXPORT SETTINGS (v6.0) =====================
var TDA = {
  enabled:      false,         // set by the "TDA exports" checkbox in the panel
  today:        '2026-07-15',  // "now" for the fuel/context composite window
  windowDays:   75,            // trailing days for the fuel/NDVI composite
  pixelBudget:  15e6,          // adaptive-scale target for fuel/context
  exportFires:  true,          // MODIS FIRMS active fire + MCD64A1 burned area
  exportScars:  true,          // Sentinel-2 dNBR burned scars (10-20 m, small fires)
  fireYearsBack: 8             // years of fire history
};
// ======================================================================

/************************************************************************************
INTEGRATED MULTI-HAZARD MODEL — WILDFIRE + FLOOD IN ONE SCRIPT
v5.9
================================================================
TWO PRODUCTION MODELS IN A SINGLE SCRIPT. Pick which one to run from the
top of the UI:

  - "wildfire"   Capybara Bayesian wildfire risk model
                  (VIIRS fire-density prior + Google Satellite Embedding +
                   calibration + log-odds fusion with forecast hazard)

  - "flood"      Capybara flood risk model with two model classes:
                    "simple"   = 6-component hazard index only (fast)
                    "bayesian" = flood-density + embedding priors + calibration
                                 + log-odds fusion

SHARED UI:
+ Top-level hazard selector ("wildfire" | "flood")
+ Single minimize button ( / +) for the whole control panel
+ Shared widgets: country, AOI, run mode, country size profile,
                  forecast horizon (GFS / WeatherNext 2 / CFSv2 / CMIP6),
                  ENSO phase filter
+ Hazard-specific sub-sections show/hide based on the top-level selector

This script is designed for volunteers and students who want both models
available without juggling two files.

TUNING REVISION (anti history-dominance):
The Bayesian fusion in both runners was being dominated by the historical
event record (VIIRS fire density, flood archives, embedding similarity).
Four changes rebalance it toward the forecast hazard, without removing the
prior:

  1. rescalePrior(): every raw prior is percentile-recentered inside the
     AOI and bounded to [priorFloorP, priorCeilP] = [0.20, 0.80]. Absence
     of recorded events now reads as MILD evidence (odds about 1:4), not
     near-certainty. Event archives are observation-biased (VIIRS misses
     understory fire, flood archives undercount rural events), so a hard
     "no history = no risk" prior was also statistically unsafe.

  2. Prior components are combined as a weighted MEAN of logits instead of
     a weighted SUM. The old weights summed to >1 (wildfire 1.65, flood
     2.1), which double-counted the same historical signal and saturated
     the prior before priorStrength could temper it. Inactive components
     (embeddings off, big-country mode) now carry weight 0 instead of
     injecting a neutral 0.5 that diluted nothing.

  3. The prior entering the posterior fusion is clamped to
     [priorClampEps, 1 - priorClampEps] = [0.05, 0.95]. The prior can
     contribute at most about +/-2.94 logits, while the forecast
     likelihood keeps its full +/-6.9 range. Calibration output is clamped
     the same way before blending, since empirical bin rates of 0 or 1
     used to re-saturate the prior after step 1.

  4. Presets retuned: "balanced" is now priorStrength 0.55 / hazardWeight
     1.6 / calibStrength 0.5; "hazard_dominant" is now 0.30 / 2.0 / 0.4.
     "prior_dominant" is unchanged for users who explicitly want the
     historical record to lead.

Net effect: rankings inside historically active zones are preserved, but
the forecast hazard can now lift a no-history pixel into the high-risk
class when the meteorology justifies it.

SCALABILITY REVISION (large-country support, single-script):
The interactive script previously timed out or exhausted memory on large
countries (Mexico, Argentina, Brazil...). Five changes make large AOIs
runnable without splitting the script or asking users to tune anything:

  1. AUTO size profile. "Country size profile" now defaults to "auto":
     the script measures the AOI area before running and picks
     standard (< 1.5M km2), big_country (1.5M - 4M km2) or
     huge_country (> 4M km2). Each tier scales resolution, statistics
     scales, sample counts and exposure scales accordingly. Manual
     override is still available.

  2. NEW huge_country tier for Brazil / USA / Russia-class AOIs:
     coarser analysis grid (>= 6 km), coarser display, percentile and
     calibration statistics at 50 km, embeddings + calibration off
     (same as big_country), shorter forecast accumulation.

  3. SUB-REGION SELECTOR (state / department, GAUL level 1). Users of
     big countries can pick e.g. Brazil > Amazonas and the model runs
     that region at FULL standard resolution. This is the intended
     fine-scale path for large countries: national overview coarse,
     regional drill-down fine. Non-technical users only touch two
     dropdowns.

  4. SINGLE-PASS exposure panel. The old panel issued ~22 separate
     country-wide reduceRegion+evaluate calls (each one an interactive
     request that can hit the 5-minute limit). All area, line and
     population exposures are now packed into ONE multi-band image,
     aggregated mass-preservingly (reduceResolution sum/mean) to a
     profile-driven exposureScale, and reduced in ONE reduceRegion +
     ONE evaluate. Point exposures (oil/wind/solar) share a second
     single evaluate. 22 requests -> 2.

  5. Density priors compute their neighborhood kernel on a coarse
     working projection instead of the default fine one (the kernel
     result was being smoothed and reprojected to >= displayScale
     anyway, so no information is lost).

  6. (Hotfix) Roads now come from the GRIP4 regional vector collections,
     merged and clipped to the AOI. The previous wildfire source
     'CSP/ERGo/1_0/GlobalRoads' was removed from the GEE catalog and
     errored every run; the previous flood source covered Latin America
     only. Lines are rasterized with a 1-pixel paint width (length =
     covered area / pixel size) instead of per-feature buffering, and
     point exposures (oil/wind/solar) are rasterized counts inside the
     same exposure stack instead of sampleRegions over the raw points.
     Both changes fix "User memory limit exceeded" on USA/Brazil/China,
     where GRIP4 and OGIM contain millions of features. The whole
     exposure panel is now ONE evaluate.

DYNAMIC FUEL-DRYNESS REVISION (wildfire, anti-staticness):
The wildfire forecast term was driven almost entirely by coarse weather
(GFS ~25 km, smoothed), so the live signal washed out the ridge-scale
texture the old prototype caught (dry slopes around Bogota, California
canyons). A fine-scale dryness modifier now multiplies the forecast
hazard inside finalizeHazard, so ALL four horizons (GFS / WeatherNext 2
/ CFSv2 / CMIP6) inherit it. It feeds p_like only; priors, calibration
and the Bayesian fusion are untouched. Three sub-terms:

  (a) ENSO-conditional CHIRPS precipitation anomaly. Current trailing
      90-day rainfall minus the SAME ENSO phase's climatology for that
      pixel and day-of-year, standardized. Deviation from what this
      phase normally delivers, not from the all-years mean: a La Nina
      Andes is already dry, and we want drier-than-La-Nina. This is the
      meteorologically honest backbone, and it is what ties the ENSO
      selector into the live signal (previously ENSO only filtered the
      historical prior).
  (b) MODIS NDWI surface dryness (MOD09GA, ~500 m). Directly sensed
      near-surface moisture, the high-resolution texture source.
  (c) SRTM aspect modulation. South/southwest slopes read drier
      (insolation). Pure terrain, fine detail for free.

The modifier is centered on 1.0 (drynessGain 0.6 -> factor ~[0.7, 1.3]):
drier-than-norm pixels are amplified, wetter ones suppressed. It cannot
invent risk where the forecast says none, it only sharpens contrast.
Note on the embeddings: they are a STATIC annual landscape signature
(standing susceptibility, a prior). They cannot capture this week's
moisture, which is why this dynamic dryness lives on the likelihood
side and is orthogonal to them, not redundant. Toggle in the wildfire
panel; on big/huge AOIs the MODIS term is dropped and the weight moves
to CHIRPS + aspect to stay in budget.

BURNABLE-FUEL MASK (wildfire, suppress non-fuel false positives):
The dryness modifier reads urban, bare rock and quarries as "dry" (low
NDWI, low greenness) and was amplifying them into false high risk. A
landcover mask (MCD12Q1) now suppresses the non-fuel classes (water,
urban, barren, permanent snow/ice) toward a small floor, and gates the
dryness boost so it cannot amplify non-fuel at all. Crucially, the fire
density and embedding priors act as a ONE-DIRECTIONAL RESCUE: any pixel
they flag as fire-prone keeps its full hazard even if landcover
misclassified it, so the mask can dampen false positives but never veto
a genuinely fire-prone pixel. This is the safe way to fold the
historical record back in without re-creating the observation-bias trap
the earlier tuning removed. Toggle in the wildfire panel.

INTERSECTION FUSION (wildfire, default):
The additive log-odds fusion saturates wherever EITHER the prior or the
likelihood is strong, which painted huge persistent red blobs over the
historic hotspots (La Guajira, Llanos) and clipped away the fine dryness
texture. The new default fuses with a weighted GEOMETRIC MEAN instead:
final = p_prior^wP x p_like^wL, with wL = hazardWeight /
(hazardWeight + priorStrength) from the prior-balance preset. This is a
soft AND: risk is high ONLY where the place is susceptible AND current
conditions are dry, hotspot blobs fade unless the weather backs them,
and the dryness texture multiplies through to the output. Absolute
probabilities (and hence expected-exposure percentages) come out lower
and more honest than the saturated legacy values. The legacy log-odds
fusion remains selectable in the wildfire panel.

Source files this is built from:
  PROD/src/earth-engine/heatwaves-forest-fires/interactive-wildfire-risk-model.js
  DEV /src/earth-engine/floods-slides/integrated-flood-risk-model.js (unified edition)
************************************************************************************/

// ===================================================================
// DEPLOYMENT PROFILE. One codebase, two presets. Everything the Bogota work
// added is still here; this only decides which defaults the UI opens with.
//
//   'country' : the general-purpose model. Country or large-region AOIs, FIRMS
//               labels, satellite prior, bands ranked against the nation.
//               This is the configuration that works ANYWHERE, and the one to
//               use for a region we have no ground record for.
//
//   'bogota'  : the ground-truth build. UAECOB fire-brigade polygons as labels
//               AND as the structural prior, 30 km buffer, bands ranked within
//               the district off ignition x fuel. Only valid inside Bogota D.C.,
//               because that is where the record exists.
//
// Set this, press Run. Nothing else needs touching.
var DEPLOYMENT_PROFILE = 'country';
// ===================================================================


// ============================================================
// =============== SHARED: ENSO YEAR LOOKUP ===================
// ============================================================
var ENSO_YEAR_TABLE = {
  2019: 'el_nino',
  2020: 'la_nina',
  2021: 'la_nina',
  2022: 'la_nina',
  2023: 'el_nino',
  2024: 'el_nino',
  2025: 'la_nina',
  2026: 'la_nina'   // provisional (weak La Nina winter 2025-26); update when ONI consolidates
};

function getEnsoDateRanges(phase) {
  var ranges = [];
  var years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
  for (var i = 0; i < years.length; i++) {
    var y = years[i];
    if (phase === 'all_years' || ENSO_YEAR_TABLE[y] === phase) {
      ranges.push({start: y + '-01-01', end: y + '-12-31', year: y});
    }
  }
  return ranges;
}

function getEnsoYearsLabel(phase) {
  var ranges = getEnsoDateRanges(phase);
  var yrs = [];
  for (var i = 0; i < ranges.length; i++) yrs.push(ranges[i].year);
  if (yrs.length === 0) return 'No years matched - falling back to all years';
  return yrs.join(', ');
}

// (alias used inside the flood runner — both functions accept the same phase strings)
function getEnsoYears(phase) {
  var rs = getEnsoDateRanges(phase);
  return rs.map(function(r){ return r.year; });
}

// ============================================================
// ================ UI: HAZARD SELECTOR =======================
// ============================================================
// v5.4: DEPLOYMENT PROFILE, as a control rather than a constant.
//   Country : the general-purpose model. Works anywhere. FIRMS labels,
//             satellite prior, bands ranked against the nation.
//   Bogota  : the ground-truth build. The fire brigade's own polygons as both
//             labels and prior. Only valid INSIDE Bogota D.C., because that is
//             the only place the record exists.
// Switching this resets fourteen other controls as a set. It is the first thing
// to set and usually the only thing you need to set.
var profileSelect = ui.Select({
  items: [
    {label: 'Country — general purpose (works anywhere)', value: 'country'},
    {label: 'Bogotá — ground truth (UAECOB fire brigade record)', value: 'bogota'}
  ],
  // Seed from the constant, so setting DEPLOYMENT_PROFILE in the source and
  // setting the dropdown cannot disagree with each other.
  value: DEPLOYMENT_PROFILE, style: {stretch: 'horizontal'}
});

var hazardSelect = ui.Select({
  items: [
    {label: 'Wildfire (Bayesian)',                 value: 'wildfire'},
    {label: 'Flood — choose simple or Bayesian',   value: 'flood'}
  ],
  value: 'wildfire',
  style: {stretch: 'horizontal'}
});

// ============================================================
// ===== UI: SHARED WIDGETS (used by both hazards) ============
// ============================================================
var countriesFC_UI = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0');
var customAOI_UI = (typeof geometry !== 'undefined') ? geometry : null;

var countrySelect            = ui.Select({placeholder: 'Loading countries...'});
var runModeSelect            = ui.Select({items: ['fast', 'robust', 'debugging'], value: 'robust'});
// 'auto' measures the AOI area before running and picks the right tier.
var countrySizeProfileSelect = ui.Select({items: ['auto', 'standard', 'big_country', 'huge_country'], value: 'auto'});
// v3.8: defaults are set for the Bogota region, which is what this deployment
// is for. Change aoiMode to 'country' for the Colorado / Portugal comparisons.
var aoiModeSelect            = ui.Select({items: ['country', 'buffer', 'custom', 'debug_bogota'], value: 'buffer'});
var showRefFeaturesToggle    = ui.Checkbox({label: 'Show reference features (roads + major rivers)', value: true});

// --- Sub-region (GAUL admin level 1) ---
// Lets users of large countries run one state/department at full resolution
// instead of the whole country at coarse resolution.
var ALL_REGIONS_LABEL = 'Whole country';
var subRegionSelect = ui.Select({items: [ALL_REGIONS_LABEL], value: ALL_REGIONS_LABEL, style: {stretch: 'horizontal'}});
var admin1FC_UI = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level1');
function repopulateSubRegions(countryName) {
  subRegionSelect.items().reset([ALL_REGIONS_LABEL]);
  subRegionSelect.setValue(ALL_REGIONS_LABEL, false);
  if (!countryName) return;
  admin1FC_UI.filter(ee.Filter.eq('ADM0_NAME', countryName))
    .aggregate_array('ADM1_NAME').distinct().sort()
    .evaluate(function(list) {
      // Guard against a stale callback after the user switched country again.
      if (countrySelect.getValue() !== countryName) return;
      subRegionSelect.items().reset([ALL_REGIONS_LABEL].concat(list || []));
      subRegionSelect.setValue(ALL_REGIONS_LABEL, false);
    });
}

var bufferLon = ui.Textbox({placeholder: 'Lon', value: '-74.0721'});
var bufferLat = ui.Textbox({placeholder: 'Lat', value: '4.7110'});
// Buffer radius slider (km). Drives both 'buffer' and 'debug_bogota' AOI modes.
// Default ~30 km captures Bogota D.C. (the district spans ~33 km N-S).
// v3.8: 80 km reaches Suesca, Sesquile, the whole Sabana and both flanks of
// the Cerros Orientales. 30 km was too tight to contain the fire record.
// v4.3: 30 km. The UAECOB fire record covers Bogota D.C. ONLY. Beyond the
// district boundary the labels are empty not because nothing burns there, but
// because a different authority keeps the records (CAR Cundinamarca). A wider
// buffer would fill the AOI with ground the model scores itself against as
// "no fire", which would quietly poison the AUC. Suesca and Sesquile need a
// data-sharing conversation, not a bigger circle.
var bufferKmSlider = ui.Slider({min: 5, max: 300, value: 30, step: 5, style: {width: '230px'}});
var bufferKmLabel  = ui.Label('Buffer radius: 30 km', {fontSize: '11px', color: '#444', margin: '2px 0 0 8px'});
bufferKmSlider.onChange(function(v){ bufferKmLabel.setValue('Buffer radius: ' + v + ' km'); });

var ensoPhaseSelect = ui.Select({items: ['all_years', 'el_nino', 'la_nina', 'neutral'], value: 'all_years'});

// --- Forecast horizon (shared structure) ---
var forecastHorizonSelect = ui.Select({
  items: [
    {label: 'Short-term (GFS, up to 3 weeks)',                      value: 'short_term'},
    {label: 'Short-term (WeatherNext 2, ML ensemble, 1-15 d)',      value: 'short_term_wn2'},
    {label: 'Medium-term (CFSv2 seasonal analog, 1-9 month window)',value: 'medium_term'},
    {label: 'Long-term (CMIP6 scenario projection)',                value: 'long_term'}
  ],
  value: 'short_term',
  style: {stretch: 'horizontal'}
});

var wn2LeadDaysSlider   = ui.Slider({min: 1, max: 15, step: 1, value: 7,  style: {stretch: 'horizontal'}});
var cfsLookAheadSlider  = ui.Slider({min: 1, max: 9,  step: 1, value: 3,  style: {stretch: 'horizontal'}});
var cmip6ScenarioSelect = ui.Select({
  items: [
    {label: 'SSP2-4.5 (intermediate)', value: 'ssp245'},
    {label: 'SSP3-7.0 (high)',         value: 'ssp370'},
    {label: 'SSP5-8.5 (very high)',    value: 'ssp585'}
  ],
  value: 'ssp245',
  style: {stretch: 'horizontal'}
});
var cmip6ModelBox   = ui.Textbox({placeholder: 'e.g. ACCESS-CM2', value: 'ACCESS-CM2', style:{stretch:'horizontal'}});
var cmip6YearSlider = ui.Slider({min: 2025, max: 2100, step: 1, value: 2040, style:{stretch:'horizontal'}});

var wn2Panel = ui.Panel({
  widgets: [
    ui.Label('WeatherNext 2 lead-time window (days) — 64-member ensemble mean from latest init', {color:'#555', fontSize:'11px'}),
    wn2LeadDaysSlider
  ],
  style: {shown: false}
});
var cfsPanel = ui.Panel({
  widgets: [
    ui.Label('Look-ahead window (months)', {color:'#555', fontSize:'11px'}),
    cfsLookAheadSlider
  ],
  style: {shown: false}
});
var cmip6Panel = ui.Panel({
  widgets: [
    ui.Label('CMIP6 scenario (SSP)', {color:'#555'}),
    cmip6ScenarioSelect,
    ui.Label('CMIP6 model (exact GEE model name)', {color:'#555'}),
    cmip6ModelBox,
    ui.Label('CMIP6 target year', {color:'#555'}),
    cmip6YearSlider
  ],
  style: {shown: false}
});

forecastHorizonSelect.onChange(function(val){
  wn2Panel  .style().set('shown', val === 'short_term_wn2');
  cfsPanel  .style().set('shown', val === 'medium_term');
  cmip6Panel.style().set('shown', val === 'long_term');
});

// ============================================================
// ===== UI: WILDFIRE-SPECIFIC WIDGETS ========================
// ============================================================
var wf_modelClassSelect = ui.Select({
  items: [
    {label: 'Legacy - simple (point-at-hotspots, fast)',         value: 'legacy_simple'},
    {label: 'Bayes - fast for country-wide overviews',           value: 'bayes_fast'},
    {label: 'Ensemble (Bayes + Legacy) - slow but detailed',     value: 'ensemble'},
    {label: 'ML - random forest (learned fusion, sharp) [v2]',   value: 'ml_rf'}
  ],
  value: 'bayes_fast',
  style: {stretch: 'horizontal'}
});
// v2.6: 'auto' measures the AOI's fire regime and interpolates the weights.
// It is the new default because the fixed presets are a guess and the regime
// is measurable. Pick a fixed preset to override.
// v4.3: 'balanced', not 'auto'. The regime index R was pre-registered in this
// code and then FALSIFIED by its own verification harness: it predicted the
// prior would win in Colorado (weather won) and that weather would win in
// Portugal (the prior won). It is kept, printed and clearly labelled, because a
// diagnostic that fails a public test is more useful than one that quietly
// disappears. It should not be steering the weights.
var wf_priorBalanceSelect = ui.Select({
  items: ['auto', 'prior_dominant', 'balanced', 'hazard_dominant'],
  value: 'balanced'
});
var wf_fusionModeSelect = ui.Select({
  items: [
    {label: 'S x D — susceptibility x weather ANOMALY (verified best) [v3.5]', value: 'sxd'},
    {label: 'Intersection — susceptible place AND dry now',                    value: 'intersection'},
    {label: 'Bayesian log-odds (legacy, saturates on hotspots)',               value: 'bayesian'}
  ],
  value: 'sxd',
  style: {stretch: 'horizontal'}
});
var wf_vizLayersSelect = ui.Select({
  items: ['posterior_only', 'posterior_plus_hazard', 'posterior_plus_priors', 'all'],
  value: 'posterior_only'
});
var wf_useEmbeddingsToggle = ui.Checkbox({label: 'Use embedding prior (heavier)', value: true});
var wf_useCalibrationToggle = ui.Checkbox({label: 'Use calibration (heavier)', value: true});
var wf_useDrynessToggle = ui.Checkbox({label: 'Dynamic fuel-dryness modifier (fine-scale)', value: true});
var wf_useFuelMaskToggle = ui.Checkbox({label: 'Burnable-fuel mask (suppress urban/rock/water)', value: true});
var wf_useFuelLoadToggle = ui.Checkbox({label: 'Fuel-load weighting (peak NDVI + tree cover) [v2.3]', value: true});
var wf_plotSeasonalToggle = ui.Checkbox({label: 'Plot seasonal risk-vs-fire climatology (baseline years)', value: false});
var wf_sharpenSlider = ui.Slider({
  min: 0, max: 1, step: 0.05, value: 0.7,
  style: {stretch: 'horizontal'}
});
var wf_exportToggle = ui.Checkbox({label: 'Enable exports', value: false});
// --- v2 toggles ---
var wf_wn2ExceedToggle = ui.Checkbox({
  label: 'WN2: probability of exceedance (ensemble, not mean) [v2]', value: false});
var wf_verifyToggle = ui.Checkbox({
  label: 'Run verification (AUC / Brier / ECE vs FIRMS) [v2]', value: true});
// v2.5: number of independent, non-overlapping anchors to average over.
// 1 = fast but noisy (+/-0.1 AUC swing observed between adjacent days).
// 3 = a defensible estimate. Cost scales linearly.
// v3.1: up to 8. Portugal kept landing on n=2 because one window per year is
// not enough when some years' peak windows are quiet. Two non-overlapping
// windows per year doubles the sample without leaving the season.
var wf_verifyAnchorsSlider = ui.Slider({min: 1, max: 8, step: 1, value: 8,
  style: {stretch: 'horizontal'}});
// v2.8: seasonal = same calendar window in previous years (stays in fire
// season); trailing = consecutive windows back from today (walks out of it).
var wf_verifyAnchorModeSelect = ui.Select({
  items: [
    {label: 'Peak season (measured from burned-area climatology) [recommended]', value: 'peak_season'},
    {label: 'Seasonal (today\'s window, previous years)',                        value: 'seasonal'},
    {label: 'Trailing (consecutive windows back from today)',                    value: 'trailing'}
  ],
  value: 'peak_season', style: {stretch: 'horizontal'}
});
// v2.8: adds a 'recent burn deficit' surface to the verification set --
// the DIRECT test of whether recently burned ground resists reburning.
var wf_verifyReburnToggle = ui.Checkbox({
  label: 'Verification: add recent-burn-deficit surface [v2.8]', value: true});
// v3.2: the ignition-pressure competitor (roads + people + clearing front).
var wf_verifyIgnitionToggle = ui.Checkbox({
  label: 'Verification: add ignition-pressure surface (roads/people) [v3.2]', value: true});
// v3.5: the properly powered timing test (100+ weekly windows, not 6 anchors).
var wf_temporalTestToggle = ui.Checkbox({
  label: 'Verification: temporal skill test (weekly, ~120 windows) [v3.5]', value: true});
// v4.0: the detection-limit study. Needs UAECOB_ASSET.
var wf_detectionStudyToggle = ui.Checkbox({
  label: 'Measure the satellite detection limit (needs UAECOB asset) [v4.0]', value: true});
// v4.6: the ML model this district can actually justify.
// v5.2: OFF by default. KNOWN ISSUE: the forest throws "No valid training data
// were found", and because its surface sits inside the verification dictionary,
// its failure takes the whole anchor with it. The evidence is clean: anchors
// 1-4 (which train a forest) FAIL; anchors 5-8 (which skip it, because the
// hindcast rule requires two prior seasons) SCORE. Leaving it on by default
// would mean shipping a broken verification harness to hide an unfinished
// feature. Leading hypothesis for the fix: a projection mismatch in the
// 80-band stack, where paint() produces a default 1-degree projection that
// stratifiedSample cannot reconcile with the 10 m embedding bands.
// v5.5: RE-ENABLED. The "No valid training data" failure was a projection bug
// in wfGroundLabel, not a data or design problem: the painted label carried
// Earth Engine's default 1-degree projection while the feature stack was
// reprojected to 100 m. Fixed. If it fails again, read the error and tell me
// what it says: do not assume it is the same bug.
// v5.6: OFF. Not because the idea is wrong, but because a component that
// cannot yet produce a number must not be allowed to delete the numbers that
// can. Turning this on costs four verification anchors when it fails, and it
// has failed three runs in a row. Turn it on to debug it; leave it off to
// measure anything else. The v5.5 projection fix on the LABEL was necessary but
// evidently not sufficient: the next suspect is the feature stack itself, where
// bands arrive at 10 m (embeddings), 30 m (Hansen), 500 m (MODIS) and 5 km (GFS)
// and stratifiedSample must reconcile them at 100 m.
var wf_mlGroundToggle = ui.Checkbox({
  label: 'ML: Random Forest on GROUND record [EXPERIMENTAL: costs 4 anchors if it fails]',
  value: false});
// v3.6: manual peak-month override (0 = measure it). A domain expert who knows
// the season should not have to argue with an argmax.
var wf_peakMonthSelect = ui.Select({
  items: [
    {label: 'Measure it from FIRMS', value: '0'},
    {label: 'January',  value: '1'},  {label: 'February', value: '2'},
    {label: 'March',    value: '3'},  {label: 'April',    value: '4'},
    {label: 'May',      value: '5'},  {label: 'June',     value: '6'},
    {label: 'July',     value: '7'},  {label: 'August',   value: '8'},
    {label: 'September',value: '9'},  {label: 'October',  value: '10'},
    {label: 'November', value: '11'}, {label: 'December', value: '12'}
  ],
  // v4.3: JANUARY, and this is now measured rather than assumed. In the UAECOB
  // record the 250 wildfires fall: Jan 75, Feb 57, Mar 36. Two thirds of every
  // wildfire Bogota has recorded in 17 years happens in Jan-Mar. The FIRMS
  // median detector cannot find this season because the fires are below its
  // detection floor: this is exactly the case the override exists for.
  value: '1', style: {stretch: 'horizontal'}
});
// v3.6: minimum fire pixels for an anchor to be scored. 20 is right for a
// large AOI; in a small, sparse one (the Sabana de Bogota) it gates nearly
// everything. Lowering it trades statistical power for having any data at all,
// and the panel says which trade you made.
// v4.3: 10. With UAECOB labels one 100 m pixel is one hectare, so this means
// "at least 10 ha burned in the window". A typical Bogota fire season burns
// about 85 ha across the district, so most seasons clear this comfortably and
// the quiet ones are correctly skipped.
// v4.4: 5, not 10. Bogota's 2020 and 2022 January windows held 9 burned
// hectares each and were gated out at 10, costing us two anchors out of eight.
// Nine hectares is a real fire season in a district whose median fire is 1.7 ha.
var wf_minEventsSlider = ui.Slider({min: 5, max: 50, step: 5, value: 5,
  style: {stretch: 'horizontal'}});
// v3.7: verification horizon. 21 days suits a fire-dense regime. In a sparse
// one (the Sabana de Bogota records single-digit FIRMS pixels per year) a
// 21-day label window is empty by construction and NOTHING can be scored. A
// season-length window accumulates enough events to grade against, at the
// cost of asking a coarser question ("will this place burn this season"
// rather than "in the next three weeks").
// v4.3: 90 days. Anchored at 1 January, this covers Jan-Mar, which holds two
// thirds of every wildfire in the record. It asks "will this ground burn this
// dry season", which is the question the structural layer actually answers and
// the one a firebreak budget is decided on.
var wf_horizonSlider = ui.Slider({min: 21, max: 120, step: 7, value: 90,
  style: {stretch: 'horizontal'}});
// v3.8: fire-record depth and fine-scale scars.
var wf_deepArchiveToggle = ui.Checkbox({
  label: 'Deep fire archive: FIRMS + MCD64A1, 2001-present [v3.8]', value: true});
// v4.4: recurrence prior from the fire brigade's record instead of the
// satellite. In Bogota this is the difference between a prior and a constant.
var wf_groundPriorToggle = ui.Checkbox({
  label: 'Structural prior from the GROUND record (UAECOB) [v4.4]', value: true});
// v4.3: OFF. Superseded by the ground record, and on its own evidence it was
// detecting the agricultural calendar and bare rock rather than fire. Kept
// available because in a region with NO fire brigade record it is still the
// best available option, but it is not needed here and it is slow.
var wf_s2ScarsToggle = ui.Checkbox({
  label: 'Sentinel-2 burn scars, 20 m (only if no ground record exists) [v3.8]', value: false});
// v3.8: publish the two policy layers separately instead of one fused number.
var wf_showABToggle = ui.Checkbox({
  label: 'Publish A (structural) and B (current conditions) as separate layers [v3.8]', value: true});
// v3.9: the fix for "the whole map is red".
var wf_priorityBandsToggle = ui.Checkbox({
  label: 'Priority bands (the map a mayor can act on) [v3.9]', value: true});
// v4.4: WHAT ARE WE RANKING AGAINST?
//   country : "is Bogota dangerous compared to Colombia?" Measured answer: no.
//             The whole AOI fell below the national 80th percentile, so every
//             band came back 0 km2, 0 people. True, and useless for triage.
//   aoi     : "WHICH PARTS of Bogota first?" The operational question. It is a
//             RANKING, not a danger level, and the panel says so.
// v4.9: WHICH SURFACE DO THE BANDS RANK?
//   verified  : whichever surface scored best in THIS AOI's verification.
//               In Bogota that is ignition_pressure (roads, people, clearing),
//               at 0.672-0.755 across two runs. The posterior scored 0.265:
//               INVERTED. Banding an inverted posterior produces a map that
//               ranks the safest ground as the most dangerous, and that is the
//               map that was about to go to a fire brigade.
//   posterior : the fused model output. Use it where the verification says the
//               posterior actually works (Portugal: 0.757).
var wf_bandSourceSelect = ui.Select({
  items: [
    {label: 'Fire recurrence (ground record) - captures 64% of burned ha', value: 'recurrence'},
    {label: 'Ignition pressure - captures 1%: WORSE THAN RANDOM',          value: 'verified'},
    {label: 'Fused posterior - captures 31%',                              value: 'posterior'}
  ],
  value: 'recurrence', style: {stretch: 'horizontal'}
});

var wf_bandRefSelect = ui.Select({
  items: [
    {label: 'Rank within this AOI (operational triage)', value: 'aoi'},
    {label: 'Rank against the whole country (context)',  value: 'country'}
  ],
  value: 'aoi', style: {stretch: 'horizontal'}
});
// v3.9: what the model is graded against.
var wf_labelSourceSelect = ui.Select({
  items: [
    {label: 'FIRMS active fire, ~1 km (standard)',                       value: 'firms'},
    {label: 'Sentinel-2 burn scars, 20 m',                                value: 's2_scars'},
    {label: 'UAECOB fire-brigade record, 1:2000 (ground truth) [v4.0]',   value: 'uaecob'}
  ],
  value: 'uaecob', style: {stretch: 'horizontal'}
});
// v3.2: WHAT COUNTS AS A FIRE WORTH PREDICTING. Around Bogota this is the
// single most consequential setting in the panel.
var wf_labelFilterSelect = ui.Select({
  items: [
    {label: 'All FIRMS detections',                             value: 'all'},
    {label: 'Natural vegetation only (drops cropland/urban)',   value: 'natural'},
    {label: 'Protected areas only (WDPA)',                      value: 'protected'}
  ],
  // v3.8: 'all' by default even for Bogota, because the FIRST question is
  // whether the model can be scored at all here. Switch to 'natural' on the
  // second run: the gap between the two IS the agricultural-burn signal.
  // v3.10: NATURAL by default. With Sentinel-2 scar labels this is not a
  // refinement, it is a requirement: cropland is where every dNBR false
  // positive lives (harvest, ploughing, senescence). It is also the right
  // policy target: the fires that matter around Bogota are the ones that
  // escape into paramo, the Cerros and protected land, not the deliberate
  // quemas on the Sabana.
  value: 'natural', style: {stretch: 'horizontal'}
});

// ============================================================
// ===== UI: FLOOD-SPECIFIC WIDGETS ===========================
// ============================================================
var fl_modelClassSelect = ui.Select({
  items: [
    {label: 'Simple — hazard index only (fast)',     value: 'simple'},
    {label: 'Bayesian — fusion with priors (richer)', value: 'bayesian'},
    {label: 'Onset-gated — susceptibility x sharp trigger [v2]', value: 'onset_gated'}
  ],
  value: 'bayesian',
  style: {stretch: 'horizontal'}
});
var fl_priorBalanceSelect = ui.Select({items: ['prior_dominant', 'balanced', 'hazard_dominant'], value: 'balanced'});
var fl_vizLayersSelect = ui.Select({
  items: ['posterior_only', 'posterior_plus_hazard', 'posterior_plus_priors', 'all'],
  value: 'posterior_only'
});
var fl_useEmbeddingsToggle   = ui.Checkbox({label: 'Use embedding prior (heavier)', value: true});
var fl_useCalibrationToggle  = ui.Checkbox({label: 'Use calibration (heavier)',     value: true});
var fl_showComponentsToggle  = ui.Checkbox({label: 'Show risk components on map',   value: false});
var fl_useExportsToggle      = ui.Checkbox({label: 'Enable exports',                value: false});
var fl_plotSeasonalToggle    = ui.Checkbox({label: 'Plot seasonal flood-risk (this year vs baseline)', value: false});

// ============================================================
// ===== SHARED: AOI BUILDER + AUTO SIZE PROFILE ==============
// ============================================================
// One AOI constructor used by BOTH runners and by the auto-sizing step,
// so the area that is measured is exactly the area that is modeled.
function buildAoiGeom(s) {
  if (s.aoiMode === 'debug_bogota') {
    return ee.Geometry.Point(-74.0721, 4.7110).buffer((s.bufferKm || 30) * 1000);
  }
  if (s.aoiMode === 'buffer') {
    var lon = isFinite(s.bufferLon) ? s.bufferLon : -74.0721;
    var lat = isFinite(s.bufferLat) ? s.bufferLat :  4.7110;
    return ee.Geometry.Point(lon, lat).buffer((s.bufferKm || 30) * 1000);
  }
  if (s.aoiMode === 'custom') {
    if (!customAOI_UI) throw 'AOI mode=custom but no geometry found.';
    return customAOI_UI;
  }
  // country mode, optionally narrowed to one admin-1 region
  if (s.adminRegion && s.adminRegion !== ALL_REGIONS_LABEL) {
    return ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level1')
      .filter(ee.Filter.eq('ADM0_NAME', s.countryName))
      .filter(ee.Filter.eq('ADM1_NAME', s.adminRegion))
      .geometry();
  }
  return ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0')
    .filter(ee.Filter.eq('ADM0_NAME', s.countryName)).geometry();
}

// Global roads from GRIP4 regional collections, merged and clipped to the AOI.
// Replaces 'CSP/ERGo/1_0/GlobalRoads', which was removed from the GEE catalog.
function grip4AllRoads(region) {
  var ids = [
    'projects/sat-io/open-datasets/GRIP4/North-America',
    'projects/sat-io/open-datasets/GRIP4/Central-South-America',
    'projects/sat-io/open-datasets/GRIP4/Africa',
    'projects/sat-io/open-datasets/GRIP4/Europe',
    'projects/sat-io/open-datasets/GRIP4/Middle-East-Central-Asia',
    'projects/sat-io/open-datasets/GRIP4/South-East-Asia',
    'projects/sat-io/open-datasets/GRIP4/Oceania'
  ];
  var merged = ee.FeatureCollection(ids[0]).filterBounds(region);
  for (var i = 1; i < ids.length; i++) {
    merged = merged.merge(ee.FeatureCollection(ids[i]).filterBounds(region));
  }
  return merged;
}

// ============================================================
// ===== SHARED: TERRAIN-SHADED VISUALIZATION HELPER =========
// ============================================================
// Modern hillshade-blended visualization: takes a data image + viz params,
// returns an RGB image where the colors come from the data palette but the
// brightness is modulated by SRTM hillshade. This is the "terrain-follows"
// look that's been trending in modern EO visualizations (Mapbox Terrain,
// Google's hillshaded flood layer, Esri Living Atlas relief products).
//
// Two things happen inside:
//   (1) SRTM 90 m DEM, clipped to the AOI, fed into ee.Terrain.hillshade
//       with NW lighting (azimuth 315, elevation 45). Hillshade returns
//       [0, 255]; we stretch and floor it to [shadeFloor, 1.0] so flat
//       ground stays near full color and steep shadows darken by at most
//       1 - shadeFloor (default 0.55 -> shadows drop to 55% brightness).
//       GEE auto-scales the hillshade to whatever zoom the user is at, so
//       it works from country overview to neighborhood.
//   (2) The data image is rendered to RGB via image.visualize(vizParams)
//       and multiplied by the hillshade factor. The data palette is
//       expected to include a low-end neutral color (typically grey) so
//       that low-risk / no-threat pixels read as terrain-shaded grey
//       across the full AOI -- NO MASKING. Combined with the default
//       0.75 opacity in Map.addLayer, low-risk areas show as semi-
//       transparent grey with hillshade texture, and the basemap reads
//       through cleanly.
//
// Recommended Map.addLayer pattern:
//   Map.addLayer(
//     terrainShade(myImage, {min:0, max:1, palette:['888888', ...]}, aoi),
//     {},                                  // empty viz - image is already RGB
//     'My layer',
//     true,
//     0.75                                 // 5th arg = opacity (0-1)
//   );
function terrainShade(dataImg, vizParams, region, opts) {
  opts = opts || {};
  var shadeFloor    = (opts.shadeFloor    !== undefined) ? opts.shadeFloor    : 0.35;
  var demScale      = (opts.demScale      !== undefined) ? opts.demScale      : 500;
  var azimuth       = (opts.azimuth       !== undefined) ? opts.azimuth       : 315;
  var elevation     = (opts.elevation     !== undefined) ? opts.elevation     : 35;
  var exaggeration  = (opts.exaggeration  !== undefined) ? opts.exaggeration  : 5;

  // IMPORTANT: reproject the SRTM DEM to a moderate scale (default 500 m)
  // BEFORE computing hillshade. Native 90 m hillshade averages into flat
  // grey at country-overview zoom (display tiles ~3-5 km/pixel), which is
  // where the shading needs to be visible. 500 m DEM preserves cordillera
  // ridge structure at country zoom while keeping per-tile compute cheap.
  // For neighborhood-zoom drill-down, pass {demScale: 90} to get the full
  // SRTM native detail.
  //
  // VERTICAL EXAGGERATION (the key knob for "more visible terrain"):
  // multiply the elevations themselves before computing hillshade. Slopes
  // appear steeper, ridges and valleys deepen, hillshade contrast climbs
  // dramatically -- but the output still ranges [0, 1], so colors are NOT
  // crushed darker (unlike a gamma curve or a lower shadeFloor). This is
  // the standard cartographic move (Google Earth 3D, ArcGIS Pro relief
  // renderer, Mapbox terrain). Default 5x is noticeable without looking
  // alien. For absurdly dramatic relief pass {exaggeration: 10}; for
  // a subtle effect pass {exaggeration: 2}.
  var srtm = ee.Image('CGIAR/SRTM90_V4').clip(region)
    .reproject({crs: 'EPSG:4326', scale: demScale})
    .multiply(exaggeration);

  // Readable cartographic relief: low sun (elevation 35 deg) for visible
  // shadows, 40-240 stretch on the hillshade, floored at 0.35 so shadow
  // pixels stay at 35% brightness while highlights stay at 100%. A 65-point
  // swing -- enough to see ridge structure clearly without crushing colors.
  // The exaggerated DEM above is what makes the terrain "pop" -- this part
  // of the chain just controls how dark the shadows get.
  var hillshade = ee.Terrain.hillshade(srtm, azimuth, elevation)
    .unitScale(40, 240).clamp(0, 1)
    .multiply(1 - shadeFloor).add(shadeFloor)
    .rename('shade');

  // Render data as RGB and multiply by hillshade. No masking: full AOI
  // coverage; low palette stops (grey) carry the no-threat regions.
  var rgb = dataImg.visualize(vizParams);
  return rgb.multiply(hillshade);
}

// ============================================================
// === SHARED: REFERENCE-FEATURES OVERLAY HELPER ============
// ============================================================
// Adds roads + major rivers as thin reference layers ABOVE the posterior
// risk surface. Both are hillshade-modulated using the same DEM exaggeration
// as terrainShade(), so the lines visually "follow" the terrain in the same
// way the risk surface does -- consistent cartographic feel.
//
// CITY NAMES come from the underlying Google basemap labels, which read
// through the 0.75 opacity of the posterior layer. To bring labels forward,
// users can switch Map basemaps in the GEE editor (Map > Roads / Hybrid).
//
// Roads:  GRIP4 (the same global merged vector source the model already
//         uses for exposure analysis). Painted at 1 pixel width, white,
//         hillshade-modulated, semi-transparent.
// Rivers: HydroSHEDS Free Flowing Rivers, filtered to major rivers
//         (default >= 1000 km^2 upstream catchment) to avoid stream-network
//         clutter at country zoom. Painted at 2 pixel width, medium blue,
//         hillshade-modulated.
//
// Both layers are added with default opacity values that let the posterior
// risk surface stay the visual centerpiece while reference features
// provide spatial context.
function addReferenceFeatures(aoi, opts) {
  opts = opts || {};
  var hsExag        = (opts.exaggeration   !== undefined) ? opts.exaggeration   : 5;
  var roadsOpacity  = (opts.roadsOpacity   !== undefined) ? opts.roadsOpacity   : 0.65;
  var riversOpacity = (opts.riversOpacity  !== undefined) ? opts.riversOpacity  : 0.85;
  var minUpstreamSkm= (opts.minUpstreamSkm !== undefined) ? opts.minUpstreamSkm : 1000;
  // GRIP4 road-type filter. GP_RTP values: 1 highways, 2 primary,
  // 3 secondary, 4 tertiary, 5 local. Default 2 = highways + primary
  // (the "Google Earth at country zoom" look). For sub-region or
  // neighborhood drill-down, pass {maxRoadType: 3 or 4} for more detail.
  var maxRoadType   = (opts.maxRoadType    !== undefined) ? opts.maxRoadType    : 2;

  // Reuse the terrainShade hillshade chain for visual consistency with
  // the posterior layer.
  var srtm = ee.Image('CGIAR/SRTM90_V4').clip(aoi)
    .reproject({crs: 'EPSG:4326', scale: 500})
    .multiply(hsExag);
  var hs = ee.Terrain.hillshade(srtm, 315, 35)
    .unitScale(40, 240).clamp(0, 1)
    .multiply(0.65).add(0.35);

  // Roads (white): major roads only, thin, hillshade-modulated.
  // The full GRIP4 network is too dense for country-zoom display, so we
  // filter by GP_RTP <= maxRoadType.
  var roads = grip4AllRoads(aoi)
    .filter(ee.Filter.lte('GP_RTP', maxRoadType));
  var roadsImg = ee.Image().byte()
    .paint(roads, 1, 1).clip(aoi)
    .selfMask().visualize({palette: ['ffffff']});
  // Roads OFF by default -- the user toggles them on when needed. Keeps
  // the default map clean for the posterior surface + rivers + cities.
  Map.addLayer(roadsImg.multiply(hs).clip(aoi),
    {}, 'Reference: major roads (GRIP4)', false, roadsOpacity);

  // Rivers (medium blue): thin, hillshade-modulated, major rivers only.
  var rivers = ee.FeatureCollection('WWF/HydroSHEDS/v1/FreeFlowingRivers')
    .filterBounds(aoi)
    .filter(ee.Filter.gte('UPLAND_SKM', minUpstreamSkm));
  var riversImg = ee.Image().byte()
    .paint(rivers, 1, 2).clip(aoi)
    .selfMask().visualize({palette: ['1565c0']});
  Map.addLayer(riversImg.multiply(hs).clip(aoi),
    {}, 'Reference: major rivers (HydroSHEDS)', true, riversOpacity);

  // ----- CITY-CENTER DOTS (gold + white halo) -----
  // IMPORTANT: GEE's Code Editor doesn't allow text labels above user layers
  // -- the basemap is always BELOW anything we addLayer. So we do the next
  // best thing: add explicit visible markers ON TOP of the posterior risk
  // surface for major city locations, plus restyle the basemap labels
  // (below) to be bold and high-contrast so the city names read clearly.
  //
  // City detection: thresholded GPW population (default >= 10k people per
  // ~1 km cell catches cities of ~100 k+). Vectorized at 5 km, centroids
  // taken. This is data-driven instead of depending on a named gazetteer,
  // so it works for any country without per-region asset paths.
  // ----- CITY-CENTER DOTS: REMOVED -----
  // The former data-driven GPW city-dot markers were removed at user
  // request (they did not behave as intended). City context now comes
  // solely from the emphasized basemap labels below.

  // ----- BASEMAP LABEL EMPHASIS -----
  // Restyles the underlying Google Maps basemap so city / state / country
  // labels are bold-black with a thick white halo, making them read clearly
  // through the 0.75 posterior opacity. Pass {applyLabelStyle: false} to
  // leave the basemap untouched.
  if (opts.applyLabelStyle !== false) {
    Map.setOptions('CapybaraLabels', {
      CapybaraLabels: [
        // De-emphasize basemap roads (we provide our own roads layer)
        {featureType: 'road', elementType: 'geometry', stylers: [{visibility: 'off'}]},
        {featureType: 'road', elementType: 'labels',   stylers: [{visibility: 'off'}]},
        // Soften basemap geometry so labels stand out
        {featureType: 'landscape', elementType: 'geometry',
         stylers: [{lightness: 25}, {saturation: -30}]},
        // City labels: bold black with thick white halo
        {featureType: 'administrative.locality', elementType: 'labels.text.fill',
         stylers: [{color: '#000000'}, {weight: 700}]},
        {featureType: 'administrative.locality', elementType: 'labels.text.stroke',
         stylers: [{color: '#ffffff'}, {weight: 4}]},
        // Country labels
        {featureType: 'administrative.country', elementType: 'labels.text.fill',
         stylers: [{color: '#000000'}]},
        {featureType: 'administrative.country', elementType: 'labels.text.stroke',
         stylers: [{color: '#ffffff'}, {weight: 5}]},
        // State / department / province labels
        {featureType: 'administrative.province', elementType: 'labels.text.fill',
         stylers: [{color: '#222222'}]},
        {featureType: 'administrative.province', elementType: 'labels.text.stroke',
         stylers: [{color: '#ffffff'}, {weight: 3}]}
      ]
    });
  }
}

// ============================================================
// === SHARED: ACTIVE-FIRES OVERLAY (FIRMS, last N days) =====
// ============================================================
// Adds a bright-red active-fire detection layer ABOVE the posterior.
// Pulls from FIRMS (combined VIIRS S-NPP + NOAA-20 + MODIS near-real-
// time fire detections) over the last N days (default 7). Pixels where
// the brightness temperature exceeds the standard fire threshold light
// up; everything else is transparent. Default ON for wildfire mode --
// active fires are immediate operational context.
//
// To customize: pass {daysBack: 14} for a longer trailing window, or
// {threshold: 310} for a more permissive (lower-temperature) detection
// (default 320 K = standard fire detection threshold).
function addActiveFiresLayer(aoi, opts) {
  opts = opts || {};
  var daysBack  = (opts.daysBack  !== undefined) ? opts.daysBack  : 7;
  var threshold = (opts.threshold !== undefined) ? opts.threshold : 320;
  var shown     = (opts.shown     !== undefined) ? opts.shown     : true;
  var nowD   = ee.Date(Date.now());
  var startD = nowD.advance(-daysBack, 'day');
  var firms  = ee.ImageCollection('FIRMS').filterDate(startD, nowD).filterBounds(aoi);
  // FIRMS provides T21 (MODIS brightness) and confidence. Take the max
  // brightness over the window so any pixel touched by fire stands out.
  var firesMax  = firms.select('T21').max().clip(aoi);
  var fireMask  = firesMax.gt(threshold).selfMask().rename('active_fire');
  Map.addLayer(
    fireMask,
    {palette: ['ffff00'], min: 0, max: 1},
    'Active fires (FIRMS, last ' + daysBack + ' d)',
    shown,
    0.9
  );
}

// ============================================================
// === SHARED: BASIN-AGGREGATED RISK OVERLAY ================
// ============================================================
// Aggregates the per-pixel posterior risk surface to HydroATLAS basins
// and paints each basin with its mean posterior. Gives a cleaner
// "watershed-level" reading than the per-pixel surface, useful when a
// decision-maker is allocating resources by basin (which is how a lot
// of civil-protection geography is organised). Default OFF -- the user
// toggles it on for the watershed view.
//
// Basin level: default 8 (sub-basin, ~1000-5000 km^2). For very small
// AOIs pass {basinLevel: '10'} or '12' for finer breakdown; for huge
// countries pass '6' or '7' for major basins.
function addBasinAggregatedRiskLayer(threatImg, aoi, name, palette, opts) {
  opts = opts || {};
  // v2.7: coarsen the basin level with AOI size. Level 8 over a 500,000 km2
  // AOI is thousands of polygons reduced against a deep compute graph, which
  // is what timed out. sizeTier is passed by the runners.
  var sizeTier      = (opts.sizeTier      !== undefined) ? opts.sizeTier      : 0;
  var autoLevel     = (sizeTier >= 2) ? '06' : (sizeTier >= 1) ? '07' : '08';
  var basinLevel    = (opts.basinLevel    !== undefined) ? opts.basinLevel    : autoLevel;
  var reduceScale   = (opts.reduceScale   !== undefined) ? opts.reduceScale
                        : (sizeTier >= 1 ? 15000 : 5000);
  var paintScale    = (opts.paintScale    !== undefined) ? opts.paintScale
                        : (sizeTier >= 1 ? 5000 : 1000);
  var shown         = (opts.shown         !== undefined) ? opts.shown         : false;

  // PERFORMANCE: collapse the deep compute graph of the posterior into a
  // single coarse image BEFORE the per-basin reduce. Otherwise EE re-walks
  // the whole legacy + Bayes chain once per basin, which times out on
  // dense L8 grids (Colombia ~7000 basins). Pre-aggregating to reduceScale
  // turns the per-basin reduce into a cheap pixel-average.
  var threatCoarse = threatImg
    .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 4096, bestEffort: true})
    .reproject({crs: 'EPSG:4326', scale: reduceScale})
    .unmask(0)
    .rename('risk');

  var basins = ee.FeatureCollection('WWF/HydroATLAS/v1/Basins/level' + basinLevel)
    .filterBounds(aoi);

  // PERFORMANCE: reduceRegions (plural) is much cheaper than mapping
  // reduceRegion over the FC -- it batches the operation server-side.
  var basinsAgg = threatCoarse.reduceRegions({
    collection: basins,
    reducer: ee.Reducer.mean().setOutputs(['risk_mean']),
    scale: reduceScale,
    tileScale: 16
  }).map(function(f) {
    return f.set('risk_mean',
      ee.Number(ee.Algorithms.If(f.get('risk_mean'), f.get('risk_mean'), 0)));
  });

  // Paint per-basin mean back as an image.
  var basinImg = ee.Image.constant(0).float()
    .paint({featureCollection: basinsAgg, color: 'risk_mean'})
    .reproject({crs: 'EPSG:4326', scale: paintScale})
    .clip(aoi);
  Map.addLayer(
    basinImg,
    {min: 0, max: 1, palette: palette || ['888888','ffe6b3','ff7a3d','cc0000']},
    name + ' (basin-aggregated, HydroATLAS L' + basinLevel + ')',
    shown,
    0.8
  );
  // Basin boundaries as a thin outline layer, also default off.
  var basinOutline = ee.Image().byte().paint(basins, 1, 1).selfMask();
  Map.addLayer(
    basinOutline,
    {palette: ['ffffff']},
    name + ' (basin boundaries, L' + basinLevel + ')',
    false,
    0.5
  );
}

// ============================================================
// === SHARED: EXPOSURE-CATEGORY LAYERS (default OFF) =======
// ============================================================
// Adds one toggleable layer per exposure CATEGORY the model already
// computes (population, cropland, urban, oil palm, protected areas,
// built-up, electric grid, oil & gas, wind farms, solar farms). All
// default OFF so the map stays clean; a user toggles on the category
// they want to inspect against the posterior risk surface.
//
// Each layer uses the SAME upstream FC/image the exposure panel already
// loaded -- so the toggle and the panel numbers are guaranteed to agree.
//
// Colour conventions (chosen to be distinguishable when stacked):
//   Population    -> white-to-red gradient (heatmap)
//   Cropland      -> bright green
//   Urban         -> medium grey
//   Oil palm      -> orange
//   Protected     -> teal polygon outlines
//   Built-up      -> brown
//   Electric grid -> amber lines
//   Oil & gas     -> black dots
//   Wind farms    -> cyan triangles
//   Solar farms   -> yellow squares
//
// Each input is optional; the helper just skips any category not passed.
function addExposureCategoryLayers(opts) {
  opts = opts || {};

  if (opts.population) {
    Map.addLayer(
      opts.population.updateMask(opts.population.gt(0)),
      {min: 0, max: 1000, palette: ['ffffff','ffc4c4','ff5050','b30000']},
      'Exposure: Population (WorldPop 100m)',
      false, 0.75
    );
  }
  if (opts.cropland) {
    Map.addLayer(opts.cropland.selfMask(),
      {palette: ['7cb342']}, 'Exposure: Cropland (MODIS LC 12,14)', false, 0.6);
  }
  if (opts.urban) {
    Map.addLayer(opts.urban.selfMask(),
      {palette: ['9e9e9e']}, 'Exposure: Urban area (MODIS LC 13)', false, 0.6);
  }
  if (opts.oilPalm) {
    Map.addLayer(opts.oilPalm.selfMask(),
      {palette: ['ff8f00']}, 'Exposure: Oil palm (BIOPAMA)', false, 0.7);
  }
  if (opts.protectedAreas) {
    Map.addLayer(opts.protectedAreas,
      {color: '00897b'}, 'Exposure: Protected areas (WDPA)', false, 0.6);
  }
  if (opts.builtup) {
    Map.addLayer(opts.builtup.selfMask(),
      {palette: ['6d4c41']}, 'Exposure: Built-up footprint (GHSL)', false, 0.6);
  }
  if (opts.electricGrid) {
    Map.addLayer(opts.electricGrid,
      {color: 'ffb300'}, 'Exposure: Electric grid (sat-io + GMV)', false, 0.85);
  }
  if (opts.oilGasSites) {
    Map.addLayer(opts.oilGasSites,
      {color: '000000'}, 'Exposure: Oil & gas sites (OGIM)', false);
  }
  if (opts.windFarms) {
    Map.addLayer(
      opts.windFarms.style({
        color: 'ffffff', fillColor: '00bcd4',
        pointShape: 'triangle', pointSize: 8, width: 2
      }),
      {}, 'Exposure: Wind farms (WRI GPPD)', false
    );
  }
  if (opts.solarFarms) {
    Map.addLayer(
      opts.solarFarms.style({
        color: 'ffffff', fillColor: 'ffeb3b',
        pointShape: 'square', pointSize: 8, width: 2
      }),
      {}, 'Exposure: Solar farms (WRI GPPD)', false
    );
  }
}

// Area thresholds (km2) for the auto profile. Colombia (1.14M) stays
// 'standard' as before; Mexico/Argentina land in 'big_country';
// Brazil/USA/China/Russia/Canada/Australia land in 'huge_country'.
var SIZE_TIER_THRESH = { big: 1.5e6, huge: 4.0e6 };
function profileFromAreaKm2(a) {
  if (a >= SIZE_TIER_THRESH.huge) return 'huge_country';
  if (a >= SIZE_TIER_THRESH.big)  return 'big_country';
  return 'standard';
}

// Status line so non-technical users see what the auto step is doing.
var runStatusLabel = ui.Label('', {fontSize: '11px', color: '#0d3b66', margin: '2px 0 2px 0'});

// Resolve the size profile (sync if manual, async if 'auto'), then run.
function resolveProfileAndRun(s, runnerFn, runnerName) {
  profileDrift();   // v5.7: report any deviation from the active profile
  var geom = buildAoiGeom(s);

  // v3.11: frame the AOI. Map.centerObject picks a zoom from the geometry's
  // bounds, so a 40 km buffer and a 270,000 km2 state both land framed instead
  // of the user hunting for their own study area every run.
  try { Map.centerObject(geom, null); } catch (e) { /* non-fatal */ }

  // Step 2 (v2.6): resolve the fire regime, then run. Wildfire + Bayesian
  // paths only; the legacy and ML classes do not use prior-balance weights.
  function thenRegimeAndRun() {
    var needsRegime = (runnerName === 'WILDFIRE') &&
                      (s.PRIOR_BALANCE_MODE === 'auto');
    if (!needsRegime) {
      if (s.PRIOR_BALANCE_MODE === 'auto') s.PRIOR_BALANCE_MODE = 'balanced';
      runStatusLabel.setValue('Profile: ' + s.COUNTRY_SIZE_PROFILE + '. Running...');
      print('Running ' + runnerName + ' model with settings:', s);
      runnerFn(s);
      return;
    }
    runStatusLabel.setValue('Measuring fire regime (fuel homogeneity vs aridity)...');
    v2FireRegime(geom, {scale: (s.COUNTRY_SIZE_PROFILE === 'standard') ? 5000 : 15000})
      .evaluate(function(d, err) {
        if (err || !d || !isFinite(d.regime_index)) {
          s.PRIOR_BALANCE_MODE = 'balanced';
          print('AUTO REGIME: measurement failed (' + err + '). Falling back to balanced.');
        } else {
          var w = v2RegimeWeights(d.regime_index);
          s.regimeWeights = w;
          s.regimeStats = d;
          s.PRIOR_BALANCE_MODE = 'auto';
          print('AUTO REGIME: fuel CV = ' + Number(d.fuel_cv).toFixed(2) +
                ' | corr(fuel, aridity) = ' + Number(d.rho_fuel_aridity).toFixed(2) +
                ' | homogeneity = ' + Number(d.homogeneity).toFixed(2) +
                ' | conflict = ' + Number(d.conflict).toFixed(2) +
                ' -> regime index R = ' + Number(d.regime_index).toFixed(2) +
                ' (' + w.label + ')');
          print('AUTO REGIME: hazardWeight = ' + w.hazardWeight.toFixed(2) +
                ', priorStrength = ' + w.priorStrength.toFixed(2) +
                ' (R=0 would give 1.00/1.00; R=1 would give 2.00/0.30).');
          if (d.regime_index < 0.33) {
            print('AUTO REGIME NOTE: fuel-limited landscape. The forecast term ' +
                  'ranks aridity, and here the driest ground carries the least ' +
                  'fuel, so it is DOWN-weighted in favour of the fire record. ' +
                  'This is the Colorado failure mode the diagnostic exists to catch.');
          }
        }
        runStatusLabel.setValue('Profile: ' + s.COUNTRY_SIZE_PROFILE +
          (s.regimeWeights ? ' | regime R=' + s.regimeWeights.regimeIndex.toFixed(2) : '') +
          '. Running...');
        print('Running ' + runnerName + ' model with settings:', s);
        runnerFn(s);
      });
  }

  // Step 1: size profile (unchanged).
  if (s.COUNTRY_SIZE_PROFILE !== 'auto') {
    runStatusLabel.setValue('');
    thenRegimeAndRun();
    return;
  }
  runStatusLabel.setValue('Measuring AOI to pick a size profile...');
  geom.area(1e4).divide(1e6).evaluate(function(areaKm2, err) {
    if (err || !isFinite(areaKm2)) {
      // Safe fallback: big_country never crashes, only coarsens.
      s.COUNTRY_SIZE_PROFILE = 'big_country';
      print('AUTO PROFILE: area measurement failed (' + err + '). Falling back to big_country.');
    } else {
      s.COUNTRY_SIZE_PROFILE = profileFromAreaKm2(areaKm2);
      print('AUTO PROFILE: AOI area = ' + Math.round(areaKm2).toLocaleString() +
            ' km2 -> ' + s.COUNTRY_SIZE_PROFILE);
    }
    thenRegimeAndRun();
  });
}

// ============================================================
// ===== UI: RUN BUTTON — dispatches to right runner ==========
// ============================================================
// v3.2: monotonically increasing run token. Any async callback that writes
// to the UI captures the token at launch and checks it before drawing. A
// callback from a superseded run finds a stale token and silently stops,
// instead of stacking its panel on top of the current run's.
var CAPY_RUN_ID = 0;

var runButton = ui.Button({
  label: '  Run model',
  style: {stretch: 'horizontal', fontWeight: 'bold'},
  onClick: function() {
    CAPY_RUN_ID++;
    Map.clear();
    Map.add(controlPanel);

    var hazard = hazardSelect.getValue();
    if (hazard === 'wildfire') {
      var s = {
        countryName: countrySelect.getValue() || 'Colombia',
        adminRegion: subRegionSelect.getValue() || ALL_REGIONS_LABEL,
        runMode: runModeSelect.getValue(),
        modelClass: wf_modelClassSelect.getValue(),
        PRIOR_BALANCE_MODE: wf_priorBalanceSelect.getValue(),
        fusionMode: wf_fusionModeSelect.getValue(),
        COUNTRY_SIZE_PROFILE: countrySizeProfileSelect.getValue(),

        aoiMode: aoiModeSelect.getValue(),
        bufferLon: parseFloat(bufferLon.getValue()),
        bufferLat: parseFloat(bufferLat.getValue()),
        bufferKm: bufferKmSlider.getValue(),

        vizLayers: wf_vizLayersSelect.getValue(),
        analysisResProfile: 'default',
        vizResProfile: 'display_safe',
        ensoPhase: ensoPhaseSelect.getValue(),
        roadWidthM: 10,

        forecastHorizon: forecastHorizonSelect.getValue(),
        wn2LeadDays: wn2LeadDaysSlider.getValue(),
        cfsLookAheadMonths: cfsLookAheadSlider.getValue(),
        cmip6Scenario: cmip6ScenarioSelect.getValue(),
        cmip6Model: cmip6ModelBox.getValue() || 'ACCESS-CM2',
        cmip6Year: Math.round(cmip6YearSlider.getValue()),

        useEmbeddingPriors: wf_useEmbeddingsToggle.getValue(),
        useCalibration: wf_useCalibrationToggle.getValue(),
        useDynamicDryness: wf_useDrynessToggle.getValue(),
        useFuelMask: wf_useFuelMaskToggle.getValue(),
        useFuelLoad: wf_useFuelLoadToggle.getValue(),
        exportOutputs: wf_exportToggle.getValue(),
        showReferenceFeatures: showRefFeaturesToggle.getValue(),
        sharpenStrength: wf_sharpenSlider.getValue(),

        // PRIOR CACHE (speed-up for repeat runs with identical prior params).
        // Leave 'off' normally. To cache: run once with mode:'save' + a unique
        // asset path, run the export task, then set mode:'load' for fast reruns.
        priorCache: {mode: 'off', asset: null},
        plotSeasonal: wf_plotSeasonalToggle.getValue(),

        // --- v2 ---
        wn2Exceedance:   wf_wn2ExceedToggle.getValue(),
        runVerification: wf_verifyToggle.getValue(),
        verifyAnchors:     Math.round(wf_verifyAnchorsSlider.getValue()),
        verifyAnchorMode:  wf_verifyAnchorModeSelect.getValue(),
        verifyReburn:      wf_verifyReburnToggle.getValue(),
        verifyIgnition:    wf_verifyIgnitionToggle.getValue(),
        verifyTemporal:    wf_temporalTestToggle.getValue(),
        verifyLabelFilter: wf_labelFilterSelect.getValue(),
        verifyPeakMonth:   parseInt(wf_peakMonthSelect.getValue(), 10) || 0,
        verifyMinEvents:   Math.round(wf_minEventsSlider.getValue()),
        verifyHorizonDays: Math.round(wf_horizonSlider.getValue()),
        useDeepFireArchive: wf_deepArchiveToggle.getValue(),
        useGroundFireHistory: wf_groundPriorToggle.getValue(),
        useS2BurnScars:     wf_s2ScarsToggle.getValue(),
        showAB:             wf_showABToggle.getValue(),
        usePriorityBands:   wf_priorityBandsToggle.getValue(),
        bandReference:      wf_bandRefSelect.getValue(),
        bandSource:         wf_bandSourceSelect.getValue(),
        verifyLabelSource:  wf_labelSourceSelect.getValue(),
        runDetectionStudy:  wf_detectionStudyToggle.getValue(),
        verifyMlGround:     wf_mlGroundToggle.getValue(),
        abIncludeIgnition:  true,
        drySeasonStartMonth: 12,
        drySeasonMonths:     4,
        verifyYearsBack:   8
      };
      resolveProfileAndRun(s, runWildfireModel, 'WILDFIRE');
    } else {
      var s = {
        modelClass: fl_modelClassSelect.getValue(),
        countryName: countrySelect.getValue() || 'Colombia',
        adminRegion: subRegionSelect.getValue() || ALL_REGIONS_LABEL,
        runMode: runModeSelect.getValue(),
        PRIOR_BALANCE_MODE: fl_priorBalanceSelect.getValue(),
        COUNTRY_SIZE_PROFILE: countrySizeProfileSelect.getValue(),
        aoiMode: aoiModeSelect.getValue(),
        bufferLon: parseFloat(bufferLon.getValue()),
        bufferLat: parseFloat(bufferLat.getValue()),
        bufferKm: bufferKmSlider.getValue(),
        ensoPhase: ensoPhaseSelect.getValue(),
        vizLayers: fl_vizLayersSelect.getValue(),

        forecastHorizon: forecastHorizonSelect.getValue(),
        wn2LeadDays: wn2LeadDaysSlider.getValue(),
        cfsLookAheadMonths: cfsLookAheadSlider.getValue(),
        cmip6Scenario: cmip6ScenarioSelect.getValue(),
        cmip6Model: cmip6ModelBox.getValue() || 'ACCESS-CM2',
        cmip6Year: Math.round(cmip6YearSlider.getValue()),

        useEmbeddingPriors: fl_useEmbeddingsToggle.getValue(),
        useCalibration:     fl_useCalibrationToggle.getValue(),
        showComponents:     fl_showComponentsToggle.getValue(),
        exportOutputs:      fl_useExportsToggle.getValue(),
        plotSeasonal:       fl_plotSeasonalToggle.getValue(),
        showReferenceFeatures: showRefFeaturesToggle.getValue()
      };
      resolveProfileAndRun(s, runFloodModel, 'FLOOD');
    }
  }
});

// ============================================================
// ============= CONTROL PANEL ASSEMBLY =======================
// ============================================================

var controlPanel = ui.Panel({
  style: {
    position: 'top-right',
    padding: '8px',
    width: '360px',
    maxHeight: '88%',
    backgroundColor: 'rgba(255,255,255,0.97)'
  }
});

// Body (collapsible) + minimize button
var controlPanelBody = ui.Panel({style: {shown: true, padding: '0', margin: '4px 0 0 0'}});
var minimizeButton = ui.Button({
  label: '',
  style: {padding: '0 8px', margin: '0', fontWeight: 'bold', backgroundColor: '#0d3b66', color: '#ffffff'}
});
minimizeButton.onClick(function(){
  var nowShown = !controlPanelBody.style().get('shown');
  controlPanelBody.style().set('shown', nowShown);
  minimizeButton.setLabel(nowShown ? '' : '+');
  controlPanel.style().set('width', nowShown ? '360px' : '230px');
});

var headerRow = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
headerRow.add(ui.Label('Capybara EWS — Multi-Hazard Model', {
  fontWeight: 'bold', fontSize: '14px', color: '#0d3b66',
  margin: '2px 4px 4px 0', stretch: 'horizontal'
}));
headerRow.add(minimizeButton);
controlPanel.add(headerRow);
controlPanel.add(controlPanelBody);

function makeSection(title, startOpen, accent){
  var content = ui.Panel({
    style: {shown: !!startOpen, padding: '4px 6px 6px 10px', backgroundColor: '#fafafa', margin: '0 0 4px 0'}
  });
  var header = ui.Button({
    label: (startOpen ? 'v  ' : '>  ') + title,
    style: {stretch: 'horizontal', textAlign: 'left', backgroundColor: accent || '#eef4fa', margin: '3px 0 0 0', padding: '3px 6px'}
  });
  header.onClick(function(){
    var nowShown = !content.style().get('shown');
    content.style().set('shown', nowShown);
    header.setLabel((nowShown ? 'v  ' : '>  ') + title);
  });
  return {header: header, content: content};
}
function tinyLabel(t){ return ui.Label(t, {fontSize:'11px', color:'#444', margin:'4px 0 1px 0'}); }
function helpLabel(t){ return ui.Label(t, {fontSize:'10px', color:'#777', margin:'0 0 4px 0'}); }

// --- Top of body: PROFILE first, then hazard, run, country ---
controlPanelBody.add(tinyLabel('Deployment profile'));
controlPanelBody.add(profileSelect);
controlPanelBody.add(helpLabel('COUNTRY = the general model. Works anywhere: FIRMS labels, satellite prior, bands ranked against the nation. BOGOTA = the ground-truth build, using the fire brigade\'s own burned-area polygons as both labels and prior. Valid INSIDE Bogota D.C. only, because that is the only place the record exists. Switching this resets fourteen other controls as a set: it is the first thing to set, and usually the only thing.'));

// --- TDA exports (v6.0): a single checkbox in the control panel ---
var tdaExportsCheck = ui.Checkbox({
  label: 'TDA exports (topology pipeline)',
  value: !!(typeof TDA !== 'undefined' && TDA.enabled)
});
tdaExportsCheck.onChange(function (v) { TDA.enabled = v; });
controlPanelBody.add(tdaExportsCheck);
controlPanelBody.add(helpLabel('When checked, ALSO exports fuel, context, susceptibility, fires (FIRMS+MCD64A1) and Sentinel-2 scars for the CURRENT model region (Country/Bogota + any sub-region). Auto UTM + adaptive scale. Does not change the model.'));
controlPanelBody.add(tinyLabel('Hazard'));
controlPanelBody.add(hazardSelect);
controlPanelBody.add(runButton);
controlPanelBody.add(runStatusLabel);
controlPanelBody.add(tinyLabel('Country'));
controlPanelBody.add(countrySelect);
controlPanelBody.add(tinyLabel('Sub-region (state / department)'));
controlPanelBody.add(helpLabel('For big countries: pick one region to run it at full resolution.'));
controlPanelBody.add(subRegionSelect);

// --- Section: Forecast horizon (shared, open by default) ---
var secFcst = makeSection('Forecast horizon', true);
secFcst.content.add(helpLabel('Forecast dataset that drives the hazard layer.'));
secFcst.content.add(forecastHorizonSelect);
secFcst.content.add(wn2Panel);
secFcst.content.add(cfsPanel);
secFcst.content.add(cmip6Panel);
controlPanelBody.add(secFcst.header);
controlPanelBody.add(secFcst.content);

// --- Section: Region & AOI (shared) ---
var secAoi = makeSection('Region & AOI', false);
secAoi.content.add(tinyLabel('AOI mode'));
secAoi.content.add(aoiModeSelect);
var llRow = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
llRow.add(ui.Label('Lon:', {color:'#555', margin:'6px 2px 0 0'}));
llRow.add(bufferLon);
llRow.add(ui.Label('Lat:', {color:'#555', margin:'6px 2px 0 6px'}));
llRow.add(bufferLat);
secAoi.content.add(helpLabel('Buffer center (used when AOI=buffer)'));
secAoi.content.add(llRow);
secAoi.content.add(tinyLabel('Buffer radius (km)'));
secAoi.content.add(bufferKmSlider);
secAoi.content.add(bufferKmLabel);
secAoi.content.add(helpLabel('Radius for AOI=buffer and debug_bogota. Default ~30 km captures Bogota.'));
controlPanelBody.add(secAoi.header);
controlPanelBody.add(secAoi.content);

// --- Section: Model behavior (shared) ---
var secModel = makeSection('Model behavior (shared)', false);
secModel.content.add(tinyLabel('Run mode'));
secModel.content.add(runModeSelect);
secModel.content.add(tinyLabel('Country size profile'));
secModel.content.add(helpLabel('auto = measures the AOI and picks standard / big_country / huge_country for you.'));
secModel.content.add(countrySizeProfileSelect);
secModel.content.add(showRefFeaturesToggle);
controlPanelBody.add(secModel.header);
controlPanelBody.add(secModel.content);

// --- Section: ENSO (shared) ---
var secEnso = makeSection('ENSO phase (baseline filter)', false);
secEnso.content.add(helpLabel(
  'Wildfire: default all_years. Flood: la_nina is the WET phase (default) — semantically inverted from fires.'
));
secEnso.content.add(ensoPhaseSelect);
controlPanelBody.add(secEnso.header);
controlPanelBody.add(secEnso.content);

// --- Section: WILDFIRE-specific options ---
var wfSection = makeSection('Wildfire options', true, '#fbeae6');
wfSection.content.add(tinyLabel('Model class'));
wfSection.content.add(wf_modelClassSelect);
wfSection.content.add(helpLabel('Legacy-simple = literal point-at-hotspots flow. Bayes-fast = smooth posterior (recommended for country-wide). Ensemble = Bayes refined by Legacy (slow, granular, best for detailed reports).'));
wfSection.content.add(tinyLabel('Prior balance (Bayesian only)'));
wfSection.content.add(helpLabel('auto = measures the AOI fire regime (fuel homogeneity + whether dryness and fuel run in OPPOSITE directions) and interpolates the weights. Fuel-limited landscapes (Colorado) get a prior-led balance because a weather index ranks the wrong pixels there; flammability-limited ones (Portugal) get a hazard-led balance because weather really is the scarce variable.'));
wfSection.content.add(wf_priorBalanceSelect);
wfSection.content.add(tinyLabel('Fusion mode'));
wfSection.content.add(helpLabel('S x D multiplies spatial susceptibility (fire history: WHERE) by the per-pixel weather ANOMALY (how unusual conditions are FOR THAT PIXEL: WHEN). Absolute weather secretly ranks elevation, so it inverts in mountainous terrain: measured in Portugal, the old fusion turned a 0.76 prior into a 0.37 posterior. The anomaly version scores 0.76.'));
wfSection.content.add(wf_fusionModeSelect);
wfSection.content.add(tinyLabel('Visualization layers'));
wfSection.content.add(wf_vizLayersSelect);
wfSection.content.add(wf_useEmbeddingsToggle);
wfSection.content.add(wf_useCalibrationToggle);
wfSection.content.add(wf_useDrynessToggle);
wfSection.content.add(helpLabel('Dryness modifier sharpens fine-scale risk (mountain slopes, valleys) using CHIRPS rainfall anomaly vs the current ENSO phase, MODIS surface dryness, and slope aspect.'));
wfSection.content.add(wf_useFuelMaskToggle);
wfSection.content.add(wf_useFuelLoadToggle);
wfSection.content.add(helpLabel('Fuel LOAD is not fuel MASK. The mask asks "can it burn"; the load asks "how much is there to burn". Without it the hazard index ranks aridity, and the driest ground often has nothing to burn (measured: AUC 0.33, i.e. inverted, on Colorado).'));
wfSection.content.add(wf_plotSeasonalToggle);
wfSection.content.add(helpLabel('Fuel mask suppresses non-burnable land (urban, bare rock, water, ice). Historic fires and embeddings rescue any fire-prone pixel so the mask never over-suppresses.'));
wfSection.content.add(tinyLabel('Legacy sharpening strength (Ensemble only)'));
wfSection.content.add(helpLabel('Only affects Ensemble mode. 0 = pure Bayes posterior (same as Bayes-fast). 1 = strong legacy refinement. Default 0.7 keeps Bayesian calibration while showing per-pixel hotspots.'));
wfSection.content.add(wf_sharpenSlider);
wfSection.content.add(wf_exportToggle);
wfSection.content.add(wf_wn2ExceedToggle);
wfSection.content.add(helpLabel('Exceedance uses the 64 WN2 members to output P(hazard > P85) plus an uncertainty layer, instead of collapsing to the ensemble mean.'));
wfSection.content.add(wf_verifyToggle);
wfSection.content.add(helpLabel('Verification scores every model surface (posterior / legacy / weather-only / prior) against FIRMS fires, all built AS OF the anchor so none of them can see the fires they are scored on. AUC = triage skill, ECE = probability honesty.'));
wfSection.content.add(tinyLabel('Verification anchors (independent windows to average)'));
wfSection.content.add(helpLabel('1 anchor is a noisy point estimate (a one-day shift moved legacy from 0.62 to 0.53). 3 gives a mean and a spread. Cost scales linearly.'));
wfSection.content.add(wf_verifyAnchorsSlider);
wfSection.content.add(tinyLabel('Anchor placement'));
wfSection.content.add(helpLabel('Peak season MEASURES the AOI fire season (MODIS burned area by month, 2019-2024) and puts every anchor in the peak month of a past year. Seasonal reuses today\'s calendar window, which only works if today is in season: on 12 July it put Portugal\'s anchors in late June and 3 of 4 were gated for having no fires. Trailing walks 21 days back per anchor and leaves the season entirely.'));
wfSection.content.add(wf_verifyAnchorModeSelect);
wfSection.content.add(wf_verifyReburnToggle);
wfSection.content.add(helpLabel('Recent-burn deficit = the INVERSE of the last 3 years of fire. If it out-ranks the fire-history prior, then recently burned ground is resisting reburn (fuel consumed), which would explain an inverted prior.'));
wfSection.content.add(wf_verifyIgnitionToggle);
wfSection.content.add(helpLabel('Ignition pressure = road density + population + recent clearing. This is the falsifiable test of "fires start where people put them, and that is unpredictable". If it scores ~0.5, that claim survives. If it ranks well, ignition was not unpredictable, only unmodelled.'));
wfSection.content.add(wf_temporalTestToggle);
wfSection.content.add(wf_detectionStudyToggle);
wfSection.content.add(wf_mlGroundToggle);
wfSection.content.add(helpLabel('Trains a Random Forest on the fire brigade\'s polygons (250 ground-truthed fires, 1:2000) rather than on FIRMS, which we measured at 2 of 234 fires here. Features include the ignition components SEPARATELY so the forest sets their weights, and the importance table shows what it decided. Pre-registered bar: it must BEAT ignition_pressure (~0.75) to justify existing. Negatives are sampled inside the district only, because beyond the boundary "no fire" means "a different authority keeps the records".'));
wfSection.content.add(helpLabel('Checks every ground-recorded wildfire against FIRMS and bins by burned area. Turns "the satellite cannot see these fires" from an inference into a measured detection curve, and tells any other Andean city whether satellite verification can work for them before they spend a month finding out.'));
wfSection.content.add(tinyLabel('Peak fire month (anchor placement)'));
wfSection.content.add(helpLabel('Measured from the FIRMS median by month. If you know the season (the Sabana de Bogota burns in the December-March dry season), set it here and stop arguing with the data.'));
wfSection.content.add(wf_peakMonthSelect);
wfSection.content.add(tinyLabel('Minimum fire pixels for an anchor to count'));
wfSection.content.add(helpLabel('20 suits a large AOI. In a small, fire-sparse region it gates almost every window; lowering it buys data at the cost of noisier AUC. The panel reports how many anchors survived either way.'));
wfSection.content.add(wf_minEventsSlider);
wfSection.content.add(tinyLabel('Verification horizon (days)'));
wfSection.content.add(helpLabel('How far ahead the labels look. 21 days is the operational question. In fire-sparse regions raise it to 60-120: a three-week window in the Sabana contains no fire at all, so the model cannot be scored, only guessed at. A longer horizon asks a coarser question but at least asks one.'));
wfSection.content.add(wf_horizonSlider);
wfSection.content.add(tinyLabel('The fire record'));
wfSection.content.add(wf_groundPriorToggle);
wfSection.content.add(helpLabel('MEASURED: the satellite prior scored AUC 0.500 +/- 0.000 in Bogota. Exactly chance, zero variance: a CONSTANT image, because FIRMS detected 2 of the 234 fires the Bomberos attended. Building the prior from their polygons is the difference between having a prior and having a flat grey rectangle.'));
wfSection.content.add(wf_deepArchiveToggle);
wfSection.content.add(helpLabel('FIRMS begins in November 2000, not 2019. The deep archive roughly triples the structural sample and costs nothing.'));
wfSection.content.add(wf_s2ScarsToggle);
wfSection.content.add(helpLabel('The honest limit of the line above: more YEARS of a 1 km sensor does not lower the DETECTION FLOOR of a 1 km sensor. A 3-hectare paramo fire burning for four hours never triggered a MODIS detection, in any year. Sentinel-2 dNBR at 20 m is the only layer here that actually sees those scars. Slow over a country; fine over a city buffer.'));
wfSection.content.add(tinyLabel('Publishing'));
wfSection.content.add(wf_priorityBandsToggle);
wfSection.content.add(tinyLabel('Priority bands: which surface do they rank?'));
wfSection.content.add(wf_bandSourceSelect);
wfSection.content.add(helpLabel('MEASURED IN BOGOTA, against the fire brigade record: ignition_pressure 0.672-0.755 (best, tightest spread, replicated across runs), posterior 0.265 (INVERTED), prior 0.500 +/- 0.000 (a constant image). The bands used to be built from the posterior. An inverted posterior, banded, ranks the SAFEST ground as the most dangerous. Build the bands from whatever passed, and if nothing passed, ship nothing.'));
wfSection.content.add(tinyLabel('Priority bands: ranked against what?'));
wfSection.content.add(wf_bandRefSelect);
wfSection.content.add(helpLabel('THE FIX FOR AN ALL-RED MAP. A within-AOI percentile stretch always manufactures a full range: draw a circle anywhere, including over rainforest, and its top pixels turn red. Colour then means "riskiest part of this circle", not "dangerous place", and the exposure table ends up claiming 75% of Bogota is at risk. Bands rank each pixel against the whole country instead, and they are RANKS, which is the only thing the verification has actually tested.'));
wfSection.content.add(tinyLabel('Verification label source'));
wfSection.content.add(helpLabel('FIRMS cannot see the fires that matter in the Cerros: a 3-hectare paramo fire burning for four hours never triggers a 1 km detection, so every test window comes back empty and the model cannot be graded at all. Sentinel-2 sees the SCAR. The question becomes "will this ground carry a burn scar after this dry season", which is coarser, answerable, and exactly what the structural layer claims to predict.'));
wfSection.content.add(wf_labelSourceSelect);
wfSection.content.add(helpLabel('UAECOB is the fire brigade\'s own burned-area record: polygons at 1:2000, measured by the people who put the fire out. It exists because IDIGER counts 279 true wildfires in Bogota since 2010 burning 1,619 ha, a mean of about 5.8 ha per fire, against a MODIS detection pixel of 100 ha. A typical Bogota wildfire is six per cent of one pixel. That is not a tuning problem, it is a resolution mismatch, and no satellite label can fix it. Requires the GeoJSON from capybara_fdo_pipeline.py uploaded as an EE table asset; set UAECOB_ASSET at the top of this file.'));
wfSection.content.add(wf_showABToggle);
wfSection.content.add(helpLabel('A = where fire happens (record + fuel + ignition). Slow. The planning layer. B = how unusual conditions are right now, per pixel, against that pixel own normal. Daily. The alerting layer. They answer different questions, go to different people, and should not be collapsed into one number.'));

// ===================================================================
// v5.3: APPLY THE DEPLOYMENT PROFILE.
// Every widget above keeps its own default; this just overwrites them as a set,
// so a profile is one decision instead of fourteen.
// ===================================================================
function profileDrift() {
  if (DEPLOYMENT_PROFILE !== 'bogota') return;
  var expect = [
    [wf_labelSourceSelect,  'uaecob',     'label source'],
    [wf_groundPriorToggle,  true,         'ground prior'],
    [wf_s2ScarsToggle,      false,        'S2 scars'],
    [wf_plotSeasonalToggle, false,        'seasonal climatology'],
    [wf_mlGroundToggle,     false,        'ground RF'],
    [wf_bandSourceSelect,   'recurrence', 'band source'],
    [wf_bandRefSelect,      'aoi',        'band reference'],
    [wf_priorBalanceSelect, 'balanced',   'prior balance']
  ];
  var drift = [];
  expect.forEach(function(e) {
    if (e[0].getValue() !== e[1]) drift.push(e[2] + '=' + e[0].getValue());
  });
  if (drift.length) {
    print('[PROFILE DRIFT] this run DIFFERS from the bogota profile: ' +
          drift.join(' | ') + '. Nothing wrong with exploring, but do not ' +
          'compare its numbers against a clean profile run, and do not send ' +
          'its maps anywhere.');
  }
}

function applyProfile() {
  if (DEPLOYMENT_PROFILE === 'bogota') {
    aoiModeSelect.setValue('buffer', false);
    bufferKmSlider.setValue(30, false);
    wf_labelSourceSelect.setValue('uaecob', false);
    wf_groundPriorToggle.setValue(true, false);
    wf_s2ScarsToggle.setValue(false, false);
    wf_detectionStudyToggle.setValue(true, false);
    wf_peakMonthSelect.setValue('1', false);
    wf_horizonSlider.setValue(90, false);
    wf_minEventsSlider.setValue(5, false);
    wf_verifyAnchorsSlider.setValue(8, false);
    wf_bandRefSelect.setValue('aoi', false);
    // v5.7: 'recurrence', NOT 'verified'. The preset was re-selecting the
    // ignition surface (capture@5% = 1%, worse than random) on every profile
    // apply, silently undoing the v5.6 correction to recurrence (capture 64%).
    wf_bandSourceSelect.setValue('recurrence', false);
    wf_priorBalanceSelect.setValue('balanced', false);
    // v5.7: the preset now covers EVERYTHING the run reads, so "profile =
    // bogota" means one thing, not "one thing plus whatever was toggled last".
    wf_labelFilterSelect.setValue('natural', false);
    wf_plotSeasonalToggle.setValue(false, false);   // diagnostic; slow; not the product
    wf_mlGroundToggle.setValue(false, false);       // experimental; costs 4 anchors on failure
    print('PROFILE: bogota (ground-truth build). Labels and prior come from ' +
          'the UAECOB fire-brigade record. Valid INSIDE Bogota D.C. only: that ' +
          'is where the record exists. Outside the district boundary the labels ' +
          'are empty because a different authority keeps them, not because ' +
          'nothing burns there.');

  } else {
    // ---- 'country': the general-purpose model. What worked before Bogota. ----
    aoiModeSelect.setValue('country', false);
    bufferKmSlider.setValue(80, false);
    wf_labelSourceSelect.setValue('firms', false);   // the only label that exists at scale
    wf_labelFilterSelect.setValue('all', false);
    wf_groundPriorToggle.setValue(false, false);     // no ground record outside Bogota
    wf_s2ScarsToggle.setValue(false, false);
    wf_detectionStudyToggle.setValue(false, false);  // needs the UAECOB asset
    wf_mlGroundToggle.setValue(false, false);        // ditto, and currently broken
    wf_peakMonthSelect.setValue('0', false);         // '0' = measure it from FIRMS
    wf_horizonSlider.setValue(21, false);
    wf_minEventsSlider.setValue(20, false);
    wf_verifyAnchorsSlider.setValue(6, false);
    wf_bandRefSelect.setValue('country', false);
    wf_bandSourceSelect.setValue('posterior', false);
    wf_priorBalanceSelect.setValue('auto', false);
    print('PROFILE: country (general purpose). FIRMS labels, satellite prior, ' +
          'bands ranked against the nation, prior balance AUTO.');
    print('WARNING, and please read it: prior_balance = AUTO uses the regime ' +
          'index R = H x (1 - C). R was PRE-REGISTERED in this code and then ' +
          'FALSIFIED by its own verification harness. It predicted the prior ' +
          'would win in Colorado (weather won) and that weather would win in ' +
          'Portugal (the prior won). It got both regions backwards. It is ' +
          'restored here because it is the setting that was in use before the ' +
          'Bogota work, but it is a FAILED HYPOTHESIS steering real weights. ' +
          'If a run matters, set prior balance to "balanced" and check the ' +
          'verification panel, which is the only thing here that has ever been ' +
          'right about which term wins.');
  }
}
applyProfile();

// v5.4: the profile is a DROPDOWN, not a constant you have to find in the
// source. It was a constant in v5.3, which meant the one control that changes
// fourteen other controls was invisible unless you went looking for it on line
// 30. Wiring it into the panel where it belongs.
profileSelect.onChange(function(v) {
  DEPLOYMENT_PROFILE = v;
  applyProfile();
});
wfSection.content.add(helpLabel('Asks whether the danger scalar rises in the WEEKS that burn, over ~120 weekly windows across 6 fire seasons. The 3-6 anchor Spearman in the verification panel is far too small a sample to answer this: Colorado returned -0.54 on six points, one of which held 1824 of the fire pixels.'));
wfSection.content.add(tinyLabel('Verification label: what counts as a fire worth predicting'));
wfSection.content.add(helpLabel('For the Bogota region set this to NATURAL VEGETATION. Most FIRMS pixels on the Sabana are deliberate agricultural burns (pasture renewal, stubble); a model that ranks those well has learned the farming calendar, not the hazard. The policy-relevant fires are the ones that ESCAPE into paramo, the Cerros Orientales and the dry slopes around Suesca.'));
wfSection.content.add(wf_labelFilterSelect);
controlPanelBody.add(wfSection.header);
controlPanelBody.add(wfSection.content);

// --- Section: FLOOD-specific options ---
var flSection = makeSection('Flood options', false, '#eaf2fa');
flSection.content.add(tinyLabel('Model class'));
flSection.content.add(fl_modelClassSelect);
flSection.content.add(helpLabel('Simple = 6-component hazard only. Bayesian = fusion with priors.'));
flSection.content.add(tinyLabel('Prior balance (Bayesian only)'));
flSection.content.add(fl_priorBalanceSelect);
flSection.content.add(tinyLabel('Visualization layers'));
flSection.content.add(fl_vizLayersSelect);
flSection.content.add(fl_useEmbeddingsToggle);
flSection.content.add(fl_useCalibrationToggle);
flSection.content.add(fl_showComponentsToggle);
flSection.content.add(fl_useExportsToggle);
flSection.content.add(fl_plotSeasonalToggle);
controlPanelBody.add(flSection.header);
controlPanelBody.add(flSection.content);

// Visibility: show only the active hazard's section
function applyHazardVisibility(h){
  wfSection.header.style().set('shown',  h === 'wildfire');
  wfSection.content.style().set('shown', h === 'wildfire');
  flSection.header.style().set('shown',  h === 'flood');
  flSection.content.style().set('shown', h === 'flood');
  // Sensible ENSO defaults per hazard (do NOT override the user's explicit choice in subsequent runs)
  ensoPhaseSelect.setValue(h === 'wildfire' ? 'all_years' : 'la_nina');
}
hazardSelect.onChange(applyHazardVisibility);
applyHazardVisibility(hazardSelect.getValue());

Map.add(controlPanel);

countriesFC_UI.aggregate_array('ADM0_NAME').sort().evaluate(function(list){
  countrySelect.items().reset(list);
  countrySelect.setValue('Colombia', false);
  repopulateSubRegions('Colombia');
});
countrySelect.onChange(function(c){ repopulateSubRegions(c); });

// ============================================================
// =================== RUNNER FUNCTIONS =======================
// ============================================================
// The two runner functions below come from each model's PROD/DEV source
// file and are self-contained. The prior-tempering changes documented in
// the TUNING REVISION block at the top are applied inside each runner.
// ============================================================

// =====================================================
// === runWildfireModel (from PROD wildfire model) =====
// =====================================================

function runWildfireModel(settings) {

  var runMode              = settings.runMode;
  var countryName          = settings.countryName;
  var PRIOR_BALANCE_MODE   = settings.PRIOR_BALANCE_MODE;
  var COUNTRY_SIZE_PROFILE = settings.COUNTRY_SIZE_PROFILE;
  var vizLayers            = settings.vizLayers;
  var analysisResProfile   = settings.analysisResProfile;
  var vizResProfile        = settings.vizResProfile;
  var ensoPhase            = settings.ensoPhase || 'all_years';
  var FUSION_MODE          = settings.fusionMode || 'intersection';
  var roadWidthM           = ee.Number(settings.roadWidthM || 10);
  var DEBUG                = (runMode === 'debugging');

  // Model class: three modes.
  //   'legacy_simple' -> literal multiplicative flow (point-at-hotspots).
  //                     No priors, no posterior fusion, no calibration.
  //   'bayes_fast'    -> full Bayesian fusion, no legacy sharpening.
  //                     Smooth, calibrated, fast. Country-wide overviews.
  //   'ensemble'      -> Bayes posterior x legacy sharpening factor.
  //                     Granular, slow, best for detailed reports.
  // Backward-compat: 'simple' -> legacy_simple; 'bayesian' -> ensemble.
  var modelClass           = settings.modelClass || 'bayes_fast';
  if (modelClass === 'simple')   modelClass = 'legacy_simple';
  if (modelClass === 'bayesian') modelClass = 'ensemble';
  var IS_LEGACY_SIMPLE     = (modelClass === 'legacy_simple');
  var IS_BAYES_FAST        = (modelClass === 'bayes_fast');
  var IS_ENSEMBLE          = (modelClass === 'ensemble');
  // v2: learned fusion. Random forest trained on hindcast-safe feature/label
  // pairs. Skips the Bayesian apparatus (its own weights come from the fire
  // record, not from priorStrength/hazardWeight), but keeps the fuel mask,
  // the exposure panel and every map layer downstream.
  var IS_ML_RF             = (modelClass === 'ml_rf');
  // Legacy alias kept so existing references in this runner continue to
  // mean "skip priors/calibration/posterior fusion".
  var IS_SIMPLE            = IS_LEGACY_SIMPLE;
  print('=== WILDFIRE MODEL CLASS:', modelClass, '===');

  var forecastHorizon     = settings.forecastHorizon    || 'short_term';
  var wn2LeadDays         = settings.wn2LeadDays        || 7;
  var cfsLookAheadMonths  = settings.cfsLookAheadMonths || 3;
  var cmip6Scenario       = settings.cmip6Scenario      || 'ssp245';
  var cmip6Model          = settings.cmip6Model         || 'ACCESS-CM2';
  var cmip6Year           = settings.cmip6Year          || 2040;

  // STAGE flags: in simple mode we skip the Bayesian apparatus entirely
  // (no fire-density prior, no embedding prior, no calibration, no posterior
  // fusion). The fine-scale dryness modifier and burnable-fuel mask still
  // apply because they shape p_like itself, which IS the final threat in
  // simple mode.
  var STAGE = {
    // Fire density stays on in ml_rf: the burnable-fuel mask uses it as the
    // one-directional rescue signal. Embedding priors / calibration /
    // posterior fusion are all skipped (the RF replaces them).
    computeFireDensity:     !IS_SIMPLE,
    computeEmbeddingPriors: !IS_SIMPLE && !IS_ML_RF && settings.useEmbeddingPriors === true,
    computeCalibration:     !IS_SIMPLE && !IS_ML_RF && settings.useCalibration === true,
    computePosterior:       !IS_SIMPLE && !IS_ML_RF,
    buildDamageUI:          true,
    exportOutputs:          settings.exportOutputs === true
  };

  // ---- CONFIG ----
  var CFG = (function(){
    var cfg = {
      fineScale: 750, displayScale: 3000, fineCrs: 'EPSG:4326', smoothMeters: 500,
      maxForecastHours: 504,
      maxPixels: 1e12,
      embYear: 2022, embSignatureN: 2500, embSeed: 13, priorSmoothMeters: 3000,
      fireHistStart: '2019-01-01', fireHistEnd: '2026-12-31',
      brightnessThresholdK: 320, firePointSampleScale: 2000, firePointSampleN: 2000,
      // v2.3: was 50 km / 25 km. That smeared 7 years of fire across an
      // entire state, saturating the P98 normalization and flattening the
      // prior into a near-constant (measured: AUC 0.493 on Colorado, i.e.
      // no discrimination). 15 km / 7 km keeps the recurrence signal at the
      // scale fires actually recur.
      fireDensityKernelMeters: 15000, fireDensitySmoothMeters: 7000, fireDensityPctlHi: 98,
      wPriorFireEmb: 1.00, wPriorFireDens: 0.65,
      priorStrength: 1.00, hazardWeight: 1.10,
      likePctlLo: 5, likePctlHi: 95, hazardSharpness: 2.0,
      calibBins: 20, posBufferMeters: 10000, calibPosN: 400,
      negMultiplier: 2, calibOversampleNeg: 3, calibSampleScale: 6000,
      laplaceAlpha: 1.0, calibStrength: 1.0,
      probEps: 0.001,
      // --- prior tempering (anti history-dominance), see banner ---
      // priorFloorP/priorCeilP: raw priors are AOI-recentered onto this band,
      //   so absence of recorded events = mild evidence (odds ~1:4), not zero.
      // priorClampEps: hard clamp on the prior at fusion time. Bounds the
      //   prior's logit contribution to ~+/-2.94 while the forecast
      //   likelihood (clamped at probEps) keeps its full ~+/-6.9 range.
      priorFloorP: 0.20, priorCeilP: 0.80, priorClampEps: 0.05,
      // statsScale: scale used for AOI-wide percentile/statistics reducers.
      // exposureScale: common grid for the single-pass exposure stack.
      // Both are raised by the big/huge profiles below.
      statsScale: 6000, exposureScale: 1000,
      // --- DYNAMIC FUEL-DRYNESS MODIFIER (fine-scale, anti-staticness) ---
      // The forecast term (GFS/WN2/CFSv2/CMIP6) is coarse (~25 km) and smooth,
      // so the live signal lacks the ridge-scale texture the old script had.
      // We add a fine-scale dryness modifier built from three pieces:
      //   (a) ENSO-conditional CHIRPS precipitation anomaly: current trailing
      //       rainfall minus the SAME ENSO phase's climatological rainfall for
      //       that pixel + season. Deviation from what THIS phase normally
      //       delivers, not from the all-years mean (a La Nina Andes is already
      //       dry; we want drier-than-La-Nina).
      //   (b) MODIS observational dryness (NDWI from MOD09GA, ~500 m): directly
      //       sensed surface moisture, the high-resolution texture source.
      //   (c) SRTM aspect modulation: south/southwest-facing slopes read drier
      //       (Northern Hemisphere insolation). Pure terrain, free fine detail.
      // The modifier multiplies the forecast hazard so it sharpens contrast
      // without inventing risk where the forecast says none. It feeds p_like
      // only; priors and fusion math are untouched.
      useDynamicDryness: true,
      drynessChirpsTrailDays: 90,      // trailing precip-accumulation window
      drynessChirpsBaselineYrs: 10,    // years of ENSO-phase climatology
      drynessChirpsSmoothM: 8000,      // smooth the ~5.5km CHIRPS grid so its
                                       // coarse blocks stop dominating texture
      drynessModisDays: 48,            // MODIS NDWI window (~3 x 16-day composites)
      drynessModisScale: 250,          // MOD13Q1 native 250 m
      // Terrain is the crispest, cloud-free texture source, so it carries real
      // weight; MODIS (cloud-screened NDWI) is the observational fine detail;
      // CHIRPS is the smoothed meteorological backbone, not a texture source.
      wDryChirps: 0.30, wDryModis: 0.40, wDryAspect: 0.30,
      drynessGain: 0.6,                // 0 = no effect, 1 = full multiplicative swing
      // --- BURNABLE-FUEL MASK (suppress non-fuel false positives) ---
      // The dryness term reads urban, bare rock and quarries as "dry" and
      // amplifies them, but they are not fuel. A landcover mask suppresses the
      // non-fuel classes (water, urban, barren, permanent snow/ice). The fire
      // density + embedding priors act as a ONE-DIRECTIONAL RESCUE: any pixel
      // they flag as fire-prone is never suppressed, even if landcover
      // misclassified it. The mask can dampen, never veto, so the history
      // observation-bias trap does not return.
      useFuelMask: true,
      // --- v2.3 FUEL LOAD (standing biomass, not just fuel presence) ---
      // Fuel MASK answers "can this pixel burn at all" (landcover).
      // Fuel LOAD answers "how much is there to burn" (peak NDVI + tree
      // cover). The mask cannot fix the aridity inversion because grass and
      // shrub steppe count as fuel by landcover while carrying almost no
      // biomass. fuelLoadFloor keeps sparse ground at a non-zero fraction
      // rather than vetoing it (grass fires are real, just lower-intensity).
      useFuelLoad: true,
      fuelLoadFloor: 0.25,
      fuelSuppressFloor: 0.12,         // non-fuel keeps this fraction of hazard
      fuelRescueLo: 0.58, fuelRescueHi: 0.82, // prior band that earns a rescue
      fuelMaskSmoothM: 500,
      populationScale: 100, croplandScale: 500, urbanScale: 500, // WorldPop 100m native
      oilPalmScale: 250, protectedAreaScale: 500, builtupScale: 500,
      lineBufferMeters: (runMode === 'fast') ? 200 : 500,
      gridRasterScale:  (runMode === 'fast') ? 3000 : 2500,
      roadRasterScale:  (runMode === 'fast') ? 8000 : 6000,
      pointSampleScale: 250, aggScaleMax: 20000
    };
    if (runMode === 'robust') {
      cfg.fineScale = 500; cfg.displayScale = 2000; cfg.smoothMeters = 750;
      cfg.maxPixels = 1e13; cfg.embSignatureN = 6000;
      cfg.calibPosN = 600; cfg.calibSampleScale = 5000;
    }
    if (runMode === 'debugging') {
      cfg.fineScale = 2000; cfg.displayScale = 5000; cfg.smoothMeters = 0;
      cfg.maxForecastHours = 24; cfg.maxPixels = 5e12; cfg.embSignatureN = 500;
      cfg.fireDensityKernelMeters = 30000; cfg.fireDensitySmoothMeters = 15000;
      cfg.hazardSharpness = 1.2; cfg.calibBins = 15; cfg.calibPosN = 250;
      cfg.calibSampleScale = 7000; cfg.roadRasterScale = 9000;
      cfg.gridRasterScale = 4000; cfg.firePointSampleN = 500; cfg.firePointSampleScale = 4000;
    }
    return cfg;
  })();

  // Honor the UI toggle (default on). Big/huge profiles may still disable
  // MODIS below to stay inside the memory budget, but the CHIRPS + aspect
  // terms remain cheap and keep working.
  if (settings.useDynamicDryness === false) CFG.useDynamicDryness = false;
  if (settings.useFuelMask === false) CFG.useFuelMask = false;
  if (settings.useFuelLoad === false) CFG.useFuelLoad = false;

  // ---- ANALYSIS RES PROFILE ----
  (function(){
    if (analysisResProfile === 'coarse') {
      CFG.fineScale = Math.max(CFG.fineScale, 1500); CFG.displayScale = Math.max(CFG.displayScale, 6000);
      CFG.calibSampleScale = Math.max(CFG.calibSampleScale, 12000);
      CFG.firePointSampleScale = Math.max(CFG.firePointSampleScale, 6000);
      CFG.firePointSampleN = Math.min(CFG.firePointSampleN, 800);
      CFG.embSignatureN = Math.min(CFG.embSignatureN, 1200);
      CFG.populationScale = Math.max(CFG.populationScale, 2500);
    }
    if (analysisResProfile === 'very_coarse') {
      CFG.fineScale = Math.max(CFG.fineScale, 3000); CFG.displayScale = Math.max(CFG.displayScale, 12000);
      CFG.calibSampleScale = Math.max(CFG.calibSampleScale, 20000);
      CFG.firePointSampleScale = Math.max(CFG.firePointSampleScale, 10000);
      CFG.firePointSampleN = Math.min(CFG.firePointSampleN, 400);
      CFG.embSignatureN = Math.min(CFG.embSignatureN, 600);
      CFG.populationScale = Math.max(CFG.populationScale, 5000);
    }
  })();

  // ---- PRIOR BALANCE ----
  // RETUNED (see banner): with the prior now a bounded weighted MEAN of
  // logits, the old priorStrength/hazardWeight pairs over-weighted history.
  // balanced:        priorStrength 0.7 -> 0.55, hazardWeight 1.4 -> 1.6,
  //                  calibStrength 0.6 -> 0.5
  // hazard_dominant: priorStrength 0.5 -> 0.30, hazardWeight 1.7 -> 2.0,
  //                  calibStrength 0.5 -> 0.4
  // prior_dominant:  unchanged (explicit opt-in to history-led behavior)
  (function(){
    // v2.6: 'auto' -> weights interpolated from the measured fire regime.
    // Continuous, not bucketed: a landscape halfway between Colorado and
    // Portugal gets weights halfway between prior-led and hazard-led.
    if (PRIOR_BALANCE_MODE === 'auto' && settings.regimeWeights) {
      var w = settings.regimeWeights;
      CFG.wPriorFireEmb = w.wPriorFireEmb; CFG.wPriorFireDens = w.wPriorFireDens;
      CFG.priorStrength = w.priorStrength; CFG.hazardWeight = w.hazardWeight;
      CFG.calibStrength = w.calibStrength; CFG.priorSmoothMeters = w.priorSmoothMeters;
      CFG.likePctlLo = w.likePctlLo; CFG.likePctlHi = w.likePctlHi;
      CFG.hazardSharpness = w.hazardSharpness;
      print('[PRIOR BALANCE] auto: R = ' + w.regimeIndex.toFixed(2) +
            ' (' + w.label + ') -> hazardWeight ' + w.hazardWeight.toFixed(2) +
            ' / priorStrength ' + w.priorStrength.toFixed(2));
      return;
    }
    if (PRIOR_BALANCE_MODE === 'prior_dominant') {
      CFG.wPriorFireEmb = 1.0; CFG.wPriorFireDens = 0.8; CFG.priorStrength = 1.0;
      CFG.hazardWeight = 1.0; CFG.calibStrength = 0.8; CFG.priorSmoothMeters = 3500;
      CFG.likePctlLo = 5; CFG.likePctlHi = 95; CFG.hazardSharpness = 1.8;
    } else if (PRIOR_BALANCE_MODE === 'hazard_dominant') {
      CFG.wPriorFireEmb = 0.6; CFG.wPriorFireDens = 0.4; CFG.priorStrength = 0.3;
      CFG.hazardWeight = 2.0; CFG.calibStrength = 0.4; CFG.priorSmoothMeters = 2000;
      CFG.likePctlLo = 10; CFG.likePctlHi = 90; CFG.hazardSharpness = 3.2;
    } else {
      CFG.wPriorFireEmb = 0.8; CFG.wPriorFireDens = 0.6; CFG.priorStrength = 0.55;
      CFG.hazardWeight = 1.6; CFG.calibStrength = 0.5; CFG.priorSmoothMeters = 2500;
      CFG.likePctlLo = 8; CFG.likePctlHi = 92; CFG.hazardSharpness = 2.5;
    }
  })();

  // ---- AOI ----
  // Built by the shared helper so it matches the geometry the auto-profile
  // step measured, and so a selected sub-region narrows the AOI here too.
  var aoi = buildAoiGeom(settings);

  // ---- SIZE PROFILE (standard | big_country | huge_country) ----
  // SIZE_TIER: 0 standard, 1 big, 2 huge. Used wherever a scale or sample
  // count must coarsen with AOI size.
  var SIZE_TIER = (COUNTRY_SIZE_PROFILE === 'huge_country') ? 2 :
                  (COUNTRY_SIZE_PROFILE === 'big_country')  ? 1 : 0;
  (function(){
    if (SIZE_TIER === 0) return;
    if (SIZE_TIER >= 1) {
      CFG.fineScale = Math.max(CFG.fineScale, 3000); CFG.displayScale = Math.max(CFG.displayScale, 20000);
      CFG.statsScale = Math.max(CFG.statsScale, 25000);
      CFG.exposureScale = Math.max(CFG.exposureScale, 3000);
      CFG.populationScale = Math.max(CFG.populationScale, 5000);
      CFG.croplandScale = Math.max(CFG.croplandScale, 2500); CFG.urbanScale = Math.max(CFG.urbanScale, 2500);
      CFG.protectedAreaScale = Math.max(CFG.protectedAreaScale, 2500);
      CFG.builtupScale = Math.max(CFG.builtupScale, 2500);
      CFG.gridRasterScale = Math.max(CFG.gridRasterScale, 8000);
      CFG.roadRasterScale = Math.max(CFG.roadRasterScale, 20000);
      CFG.calibSampleScale = Math.max(CFG.calibSampleScale, 20000);
      CFG.smoothMeters = 0; CFG.maxForecastHours = Math.min(CFG.maxForecastHours, 24);
      STAGE.computeEmbeddingPriors = false; STAGE.computeCalibration = false;
      print('BIG COUNTRY MODE active.');
    }
    if (SIZE_TIER >= 2) {
      CFG.fineScale = Math.max(CFG.fineScale, 6000); CFG.displayScale = Math.max(CFG.displayScale, 30000);
      CFG.statsScale = Math.max(CFG.statsScale, 50000);
      CFG.exposureScale = Math.max(CFG.exposureScale, 6000);
      CFG.populationScale = Math.max(CFG.populationScale, 10000);
      CFG.gridRasterScale = Math.max(CFG.gridRasterScale, 12000);
      CFG.roadRasterScale = Math.max(CFG.roadRasterScale, 30000);
      CFG.firePointSampleN = Math.min(CFG.firePointSampleN, 800);
      CFG.firePointSampleScale = Math.max(CFG.firePointSampleScale, 8000);
      // Drop the per-pixel MODIS NDWI compositing (heaviest dryness term)
      // for continent-scale AOIs; reweight onto CHIRPS anomaly + aspect.
      CFG.wDryModis = 0; CFG.wDryChirps = 0.7; CFG.wDryAspect = 0.3;
      CFG.drynessModisScale = Math.max(CFG.drynessModisScale, 2000);
      print('HUGE COUNTRY MODE active — coarsest interactive tier. ' +
            'Tip: pick a sub-region in the panel to run it at full resolution.');
    }
  })();

  // ---- ENSO ----
  var ensoRanges = getEnsoDateRanges(ensoPhase);
  var ensoYearsLabel = getEnsoYearsLabel(ensoPhase);
  if (ensoRanges.length === 0) {
    ensoRanges = getEnsoDateRanges('all_years');
    ensoYearsLabel = getEnsoYearsLabel('all_years') + ' (fallback)';
  }

  print('=== FORECAST HORIZON:', forecastHorizon, '===');
  print('=== ENSO PHASE:', ensoPhase, '| Years:', ensoYearsLabel, '===');

  // v5.1: removed (duplicate legacy zoom; see note at the other call site).
  var aoiForOutline = (SIZE_TIER >= 1) ? aoi.simplify(20000) : aoi.simplify(5000);
  var aoiOutline = ee.Image().byte().paint(ee.FeatureCollection(aoiForOutline), 1, 2);
  Map.addLayer(aoiOutline, {palette:['00ff66']}, 'AOI outline', false);

  var fineScale    = CFG.fineScale;
  var fineCrs      = CFG.fineCrs;
  var displayScale = CFG.displayScale;
  var smoothMeters = CFG.smoothMeters;
  var maxPixels    = CFG.maxPixels;

  // ============================================================
  // ========================= DATASETS ==========================
  // ============================================================

  var smIC   = ee.ImageCollection('NASA/SMAP/SPL4SMGP/007').filterBounds(aoi);
  var embIC  = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL');
  // v2.2 FIX: NASA/LANCE is a rolling NRT archive (~2 months retention).
  // Filtering it with 2019-2025 ENSO ranges returned EMPTY once the LANCE
  // window rolled into 2026, so the fire mask was neutral and the
  // fire-density prior a constant 0.5 (Colorado verification tell:
  // climatology_prior AUC = exactly 0.500). FIRMS is the long archive
  // (2000-present); its brightness band is T21, same 320 K threshold.
  var viirsIC = ee.ImageCollection('FIRMS').filterBounds(aoi);

  // Exposure datasets
  // POPULATION: WorldPop Global 100 m (modern, dasymetrically adjusted),
  // replacing the older ~1 km GPWv4. Use the most recent available year,
  // mosaicked over the AOI; fall back to the collection max year if the
  // AOI spans multiple country tiles.
  var _wpop = ee.ImageCollection('WorldPop/GP/100m/pop').filterBounds(aoi);
  var _wpopYear = ee.Number(_wpop.aggregate_max('year'));
  var population_count = ee.Image(_wpop.filter(ee.Filter.eq('year', _wpopYear))
      .mosaic()).rename('population_count').clip(aoi);
  // v2: MODIS/006 is deprecated and was frozen at 2019. 061 is current and
  // yearly; v2Landcover() clamps to the collection's coverage.
  var LC = v2Landcover(2023, aoi);
  var croplandBool = LC.eq(12).or(LC.eq(14)).rename('croplandBool');
  var urbanBool    = LC.eq(13).rename('urbanBool');
  var oilPalmIC    = ee.ImageCollection('BIOPAMA/GlobalOilPalm/v1').select('classification');
  var oilPalmMosaic = oilPalmIC.mosaic().clip(aoi);
  var oilPalmBool  = oilPalmMosaic.eq(1).or(oilPalmMosaic.eq(2)).rename('oilPalmBool');
  var protectedAreas = ee.FeatureCollection('WCMC/WDPA/current/polygons').filterBounds(aoi);
  var protectedBool  = ee.Image().byte().paint(protectedAreas, 1).clip(aoi).eq(1).rename('protectedBool');
  // v2: GHSL P2023A (built surface, 100 m) replaces the 2016 release.
  var builtupBool = v2BuiltupBool(aoi);

  var electricGridLines = ee.FeatureCollection('projects/sat-io/open-datasets/predictive-global-power-system/distribution-transmission-lines')
    .merge(ee.FeatureCollection('projects/sat-io/open-datasets/facebook/gmv_grid')).filterBounds(aoi);
  var oilInfrastructurePts = ee.FeatureCollection('projects/sat-io/open-datasets/OGIM/oil_and_natural_gas_wells').filterBounds(aoi);
  var powerPlants = ee.FeatureCollection('WRI/GPPD/power_plants').filterBounds(aoi);

  function fuelIsLike(prop, candidates) {
    var filters = candidates.map(function(s){ return ee.Filter.eq(prop, s); });
    var f = filters[0];
    for (var i=1; i<filters.length; i++) f = ee.Filter.or(f, filters[i]);
    return f;
  }
  var wind_farms  = powerPlants.filter(fuelIsLike('fuel1', ['Wind','WIND','wind','Wind ']));
  var solar_farms = powerPlants.filter(fuelIsLike('fuel1', ['Solar','SOLAR','solar','Solar PV','SolarPV','PV']));

  // Roads: GRIP4 merged regional vectors (the old CSP/ERGo GlobalRoads
  // raster was removed from the catalog and now errors on load).
  var roads = grip4AllRoads(aoi);

  // ============================================================
  // ========================= HELPERS ===========================
  // ============================================================

  function smapRecentMean(endDate) {
    var start = endDate.advance(-30, 'day');
    var meanRaw = smIC.filterDate(start, endDate).mean().clip(aoi);
    var bands = meanRaw.bandNames();
    var pick = ee.String(ee.Algorithms.If(
      bands.contains('sm_surface'), 'sm_surface',
      ee.Algorithms.If(bands.contains('sm_surface_wetness'), 'sm_surface_wetness', '')
    ));
    return ee.Image(ee.Algorithms.If(pick.length().gt(0), meanRaw.select(pick), ee.Image(0.5)))
      .rename('soil_moisture_surface');
  }

  function clampProb(p) { return p.clamp(CFG.probEps, 1 - CFG.probEps); }
  function logit(p)     { p = clampProb(p); return p.divide(ee.Image(1).subtract(p)).log(); }
  function sigmoid(x)   { return ee.Image(1).divide(ee.Image(1).add(x.multiply(-1).exp())); }

  // Hard odds cap for the PRIOR only (likelihood keeps the tighter probEps).
  function clampPriorProb(p) { return p.clamp(CFG.priorClampEps, 1 - CFG.priorClampEps); }

  // rescalePrior: recenter a raw prior inside the AOI and bound its odds.
  // Raw density and embedding priors are heavily skewed: density sits near 0
  // almost everywhere (it is normalized by the P98 hotspot), and cosine
  // similarity to the event signature sits high almost everywhere. Feeding
  // either straight into logit fusion lets the historical record dominate
  // the posterior. This maps the AOI's P10-P90 of the raw prior onto
  // [priorFloorP, priorCeilP], so "no recorded events" reads as mild
  // evidence (odds ~1:4) rather than near-certainty, and historical
  // hotspots cap at ~4:1 instead of saturating the fusion.
  function rescalePrior(pRaw01, region, name) {
    var pctScaleLocal = Math.max(CFG.statsScale, 6000);
    var d = pRaw01.reduceRegion({
      reducer: ee.Reducer.percentile([10, 90]), geometry: region,
      scale: pctScaleLocal, crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true
    });
    var vals = ee.Dictionary(d).values();
    var lo = ee.Number(ee.Algorithms.If(vals.length().gt(0), vals.get(0), 0));
    var hi = ee.Number(ee.Algorithms.If(vals.length().gt(1), vals.get(1), lo.add(1)));
    var hiSafe = lo.add(hi.subtract(lo).max(1e-6));
    var span = CFG.priorCeilP - CFG.priorFloorP;
    return pRaw01.unitScale(lo, hiSafe).clamp(0, 1)
      .multiply(span).add(CFG.priorFloorP).rename(name);
  }

  function toDisplaySafe(imgFine) {
    var scaleOut = (vizResProfile === 'coarse_display') ? Math.max(displayScale, 20000) : displayScale;
    return imgFine.unmask(0)
      .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 2048})
      .reproject({crs: fineCrs, scale: scaleOut});
  }

  function getEmbeddingMosaic(year, region) {
    return embIC.filterDate(ee.Date.fromYMD(year, 1, 1), ee.Date.fromYMD(year, 12, 31))
      .mosaic().clip(region);
  }

  function embeddingSignaturePriorFromFC(eventFC, region, seed, nLimit, outName) {
    var emb = getEmbeddingMosaic(CFG.embYear, region);
    var bands = emb.bandNames();
    var pts = ee.FeatureCollection(eventFC).filterBounds(region)
      .map(function(f){ return ee.Feature(f.geometry().centroid(1), {}); })
      .randomColumn('r', seed).limit(nLimit, 'r');
    var nPts = pts.size();
    var neutral = ee.Image.constant(0.5).rename(outName || 'prior_emb').clip(region)
      .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    return ee.Image(ee.Algorithms.If(nPts.gt(0), (function(){
      var samp = emb.sampleRegions({collection: pts, properties: [], scale: Math.max(displayScale, 6000), geometries: false, tileScale: 8});
      var meanDict = ee.Dictionary(bands.iterate(function(b, d){ b = ee.String(b); d = ee.Dictionary(d); return d.set(b, samp.aggregate_mean(b)); }, ee.Dictionary({})));
      var meanList = meanDict.values(bands);
      var meanImg  = ee.Image.constant(meanList).rename(bands).toFloat();
      var dot  = emb.multiply(meanImg).reduce(ee.Reducer.sum());
      var xNorm = emb.pow(2).reduce(ee.Reducer.sum()).sqrt();
      var mNorm = meanImg.pow(2).reduce(ee.Reducer.sum()).sqrt();
      var cos  = dot.divide(xNorm.multiply(mNorm).max(1e-6));
      var prior = cos.add(1).divide(2).clamp(0, 1)
        .focal_mean({radius: CFG.priorSmoothMeters, units:'meters'})
        .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
      return prior.rename(outName || 'prior_emb');
    })(), neutral));
  }

  // ---- VIIRS fire mask (ENSO-filtered) ----
  function viirsFireMaskEnso(ensoDateRanges, region) {
    var neutral = ee.Image(0).rename('fire').clip(region).unmask(0);
    if (!ensoDateRanges || ensoDateRanges.length === 0) return neutral;
    var mergedIC = ee.ImageCollection([]);
    for (var i = 0; i < ensoDateRanges.length; i++) {
      mergedIC = mergedIC.merge(viirsIC.filterDate(ensoDateRanges[i].start, ensoDateRanges[i].end));
    }
    return ee.Image(ee.Algorithms.If(mergedIC.size().gt(0), (function(){
      return mergedIC.map(function(img){
        return img.select('T21').gt(CFG.brightnessThresholdK).rename('fire').toInt().unmask(0);
      }).max().rename('fire').clip(region).unmask(0);
    })(), neutral));
  }

  function fireEventPointsFromMask(fireMask01, region) {
    return ee.FeatureCollection(
      fireMask01.selfMask().rename('fire').sample({
        region: region, scale: CFG.firePointSampleScale,
        numPixels: CFG.firePointSampleN, seed: CFG.embSeed + 777, geometries: true, tileScale: 8
      }).map(function(f){ return ee.Feature(f.geometry(), {fire: 1}); })
    );
  }

  function fireDensityProb(fireMask01, region) {
    var neutral = ee.Image.constant(0.5).rename('p_fire_density').clip(region)
      .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    var any = fireMask01.reduceRegion({reducer: ee.Reducer.max(), geometry: region,
      scale: CFG.firePointSampleScale, crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('fire');
    return ee.Image(ee.Algorithms.If(ee.Number(any).gt(0), (function(){
      // Coarse working projection for the kernel: the result is smoothed and
      // reprojected to >= displayScale anyway, so summing a 50 km kernel at
      // the request's fine zoom level is wasted compute on large AOIs.
      var densWorkScale = Math.max(displayScale, 6000);
      var dens = fireMask01.unmask(0).rename('fire')
        .setDefaultProjection(ee.Projection(fineCrs).atScale(CFG.firePointSampleScale))
        .reduceResolution({reducer: ee.Reducer.max(), bestEffort: true})
        .reproject({crs: fineCrs, scale: densWorkScale})
        .reduceNeighborhood({reducer: ee.Reducer.sum(),
          kernel: ee.Kernel.circle({radius: CFG.fireDensityKernelMeters, units:'meters'})}).rename('fireDensity');
      if (CFG.fireDensitySmoothMeters && CFG.fireDensitySmoothMeters > 0)
        dens = dens.focal_mean({radius: CFG.fireDensitySmoothMeters, units:'meters'});
      var pctDict = dens.reduceRegion({reducer: ee.Reducer.percentile([CFG.fireDensityPctlHi]),
        geometry: region, scale: Math.max(CFG.statsScale, 5000),
        crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true});
      var vals = ee.Dictionary(pctDict).values();
      var hiRaw = ee.Algorithms.If(vals.length().gt(0), vals.get(0), 0);
      var hi = ee.Number(ee.Algorithms.If(hiRaw, hiRaw, 0)).max(1);
      return dens.divide(hi).clamp(0, 1).rename('p_fire_density')
        .clip(region).reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    })(), neutral));
  }

  function buildPresenceMaskFromPoints(pointsFC, region, bufferMeters) {
    var n = ee.FeatureCollection(pointsFC).filterBounds(region).size();
    var neutral = ee.Image.constant(0).rename('presence').clip(region);
    return ee.Image(ee.Algorithms.If(n.gt(0), (function(){
      var polys = ee.FeatureCollection(pointsFC).filterBounds(region)
        .map(function(f){ return ee.Feature(f.geometry().buffer(bufferMeters), {p:1}); });
      return ee.Image().byte().paint(polys, 'p').clip(region).unmask(0).rename('presence');
    })(), neutral));
  }

  function naiveCalibratePrior(pPriorRaw01, presenceMask01, region) {
    var posN = ee.Number(CFG.calibPosN);
    var negN = posN.multiply(CFG.negMultiplier);
    var negOversample = negN.multiply(CFG.calibOversampleNeg).toInt();
    var posPix = presenceMask01.selfMask().rename('presence').addBands(pPriorRaw01.rename('score'))
      .sample({region: region, scale: CFG.calibSampleScale, numPixels: posN,
        seed: CFG.embSeed + 101, geometries: true, tileScale: 8})
      .map(function(f){ return f.set({label: 1}); });
    var bg = ee.FeatureCollection.randomPoints({region: region, points: negOversample, seed: CFG.embSeed + 202, maxError: 1});
    var bgSamp = presenceMask01.rename('presence').addBands(pPriorRaw01.rename('score'))
      .sampleRegions({collection: bg, properties: [], scale: CFG.calibSampleScale, geometries: true, tileScale: 8});
    var neg = bgSamp.filter(ee.Filter.eq('presence', 0)).limit(negN, 'system:index')
      .map(function(f){ return f.set({label: 0}); });
    var samples = posPix.merge(neg);
    var B = ee.Number(CFG.calibBins);
    var withBin = samples.map(function(f){
      var b = ee.Number(f.get('score')).multiply(B).floor().min(B.subtract(1)).max(0);
      return f.set({bin: b});
    });
    var binsList = ee.List.sequence(0, B.subtract(1));
    var alpha = ee.Number(CFG.laplaceAlpha);
    var defaultRate = ee.Number(ee.Algorithms.If(withBin.aggregate_mean('label'), withBin.aggregate_mean('label'), 0.5));
    var probByBin = ee.Dictionary(binsList.iterate(function(b, acc){
      b = ee.Number(b); acc = ee.Dictionary(acc);
      var sub = withBin.filter(ee.Filter.eq('bin', b));
      var nTot = ee.Number(sub.size()); var nPos = ee.Number(sub.aggregate_sum('label'));
      var p = ee.Number(ee.Algorithms.If(nTot.gt(0), nPos.add(alpha).divide(nTot.add(alpha.multiply(2))), defaultRate));
      return acc.set(b.format(), p);
    }, ee.Dictionary({})));
    var toProbs = ee.List(binsList.map(function(b){ return ee.Number(probByBin.get(ee.Number(b).format())); }));
    var score  = pPriorRaw01.rename('score').clamp(0, 1);
    var binImg = score.multiply(B).floor().toInt().min(B.subtract(1)).max(0).rename('bin');
    var pCal   = binImg.remap(binsList, toProbs, defaultRate).toFloat().rename('p_prior_cal');
    var w = ee.Number(CFG.calibStrength).max(0).min(1);
    // TUNING: clamp the empirical calibrated probability before taking its
    // logit. Bins with rates near 0/1 used to re-saturate the prior even
    // after the AOI recentering above.
    var blendedLogit = logit(score).multiply(ee.Image(1).subtract(w))
      .add(logit(pCal.clamp(CFG.priorClampEps, 1 - CFG.priorClampEps)).multiply(w));
    return { p_prior_cal: pCal, p_prior_blended: sigmoid(blendedLogit).rename('p_prior_blended') };
  }

  // ---- EXPOSURE helpers ----
  function forceDefaultProj(img, crs, scale){ return img.setDefaultProjection(ee.Projection(crs).atScale(scale)); }
  function autoAggScale(scaleFine){ return ee.Number(Math.min(CFG.aggScaleMax, scaleFine * Math.sqrt(4096))).divide(1000).round().multiply(1000); }

  function expectedAreaHa(exposureBool01, pPost01, crs, scaleFine) {
    var aggScale = autoAggScale(scaleFine);
    var exp = forceDefaultProj(exposureBool01.unmask(0).rename('exp'), crs, scaleFine);
    var p   = forceDefaultProj(pPost01.unmask(0).rename('p'), crs, scaleFine);
    var wAreaFine = forceDefaultProj(exp.eq(1).multiply(p).multiply(ee.Image.pixelArea()).rename('warea_m2'), crs, scaleFine);
    var wAreaCoarse = wAreaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('warea_m2'),
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('warea_m2'), 0)).divide(1e4);
  }

  function totalAreaHa(exposureBool01, crs, scaleFine) {
    var aggScale = autoAggScale(scaleFine);
    var exp = forceDefaultProj(exposureBool01.unmask(0).rename('exp'), crs, scaleFine);
    var areaFine = forceDefaultProj(exp.eq(1).multiply(ee.Image.pixelArea()).rename('area_m2'), crs, scaleFine);
    var areaCoarse = areaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('area_m2'),
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('area_m2'), 0)).divide(1e4);
  }

  function expectedPopulation(popImage, pPost01, crs, scale) {
    var pop = popImage.rename('pop').reproject({crs: crs, scale: scale});
    var p   = pPost01.rename('p').unmask(0).reproject({crs: crs, scale: scale});
    var wPop = pop.multiply(p).rename('wpop');
    var est   = wPop.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: scale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('wpop');
    var total = pop.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: scale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('pop');
    return { expected: ee.Number(ee.Algorithms.If(est, est, 0)), total: ee.Number(ee.Algorithms.If(total, total, 0)) };
  }

  function expectedLineKm(lineFC, pPost01, bufferM, rasterScale, crs) {
    lineFC = ee.FeatureCollection(lineFC).filterBounds(aoi);
    return ee.Number(ee.Algorithms.If(lineFC.size().gt(0), (function(){
      var buffered = lineFC.map(function(f){ return f.buffer(bufferM).set('c', 1); });
      var lineRaster = ee.Image().byte().paint(buffered, 'c').clip(aoi).unmask(0).reproject({crs: crs, scale: rasterScale});
      var p = pPost01.unmask(0).reproject({crs: crs, scale: rasterScale});
      var wAreaFine = lineRaster.multiply(p).multiply(ee.Image.pixelArea()).rename('warea_m2').reproject({crs: crs, scale: rasterScale});
      var aggScale = autoAggScale(rasterScale);
      var wAreaCoarse = wAreaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
      return ee.Number(ee.Algorithms.If(
        wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'),
        wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'), 0)
      ).divide(2 * bufferM).divide(1000);
    })(), 0));
  }

  function totalLineKm(lineFC, bufferM, rasterScale, crs) {
    lineFC = ee.FeatureCollection(lineFC).filterBounds(aoi);
    return ee.Number(ee.Algorithms.If(lineFC.size().gt(0), (function(){
      var buffered = lineFC.map(function(f){ return f.buffer(bufferM).set('c', 1); });
      var lineRaster = ee.Image().byte().paint(buffered, 'c').clip(aoi).unmask(0).reproject({crs: crs, scale: rasterScale});
      var areaFine = lineRaster.multiply(ee.Image.pixelArea()).rename('area_m2').reproject({crs: crs, scale: rasterScale});
      var aggScale = autoAggScale(rasterScale);
      var areaCoarse = areaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
      return ee.Number(ee.Algorithms.If(
        areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'),
        areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'), 0)
      ).divide(2 * bufferM).divide(1000);
    })(), 0));
  }

  function expectedRoadKmFromRaster(roadsBool01, pPost01, widthM, rasterScale, crs) {
    var aggScale = autoAggScale(rasterScale);
    var r = roadsBool01.unmask(0).rename('r').reproject({crs: crs, scale: rasterScale});
    var p = pPost01.unmask(0).rename('p').reproject({crs: crs, scale: rasterScale});
    var wAreaFine = r.multiply(p).multiply(ee.Image.pixelArea()).rename('warea_m2').reproject({crs: crs, scale: rasterScale});
    var wAreaCoarse = wAreaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'),
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'), 0)
    ).divide(widthM).divide(1000);
  }

  function totalRoadKmFromRaster(roadsBool01, widthM, rasterScale, crs) {
    var aggScale = autoAggScale(rasterScale);
    var r = roadsBool01.unmask(0).rename('r').reproject({crs: crs, scale: rasterScale});
    var areaFine = r.multiply(ee.Image.pixelArea()).rename('area_m2').reproject({crs: crs, scale: rasterScale});
    var areaCoarse = areaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'),
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'), 0)
    ).divide(widthM).divide(1000);
  }

  function expectedPointCount(pointsFC, pPost01, sampleScale, crs) {
    pointsFC = ee.FeatureCollection(pointsFC).filterBounds(aoi);
    var total = pointsFC.size();
    return ee.Dictionary(ee.Algorithms.If(total.gt(0), (function(){
      var pImg = pPost01.unmask(0).rename('p').reproject({crs: crs, scale: sampleScale});
      var samp = pImg.sampleRegions({collection: pointsFC, properties: [], scale: sampleScale, geometries: false, tileScale: 8});
      return ee.Dictionary({expected: ee.Number(samp.aggregate_sum('p')), total: total});
    })(), ee.Dictionary({expected: 0, total: 0})));
  }

  // ---- UI panel helpers ----
  function clampJs(x, lo, hi){ return Math.max(lo, Math.min(hi, x)); }
  function heatColor(pct){ var t = clampJs(pct/100,0,1); var g = Math.round(255-t*135); var b = g; return 'rgb(255,'+g+','+b+')'; }
  function makeHeaderCell(text, w){ return ui.Label(text, {margin:'0', padding:'6px 6px', textAlign:'center', width:(w||240)+'px', border:'1px solid #d0d0d0', backgroundColor:'#f7f7f7', fontWeight:'bold', fontSize:'12px'}); }
  function makeRowLabel(text){ return ui.Label(text, {margin:'0', padding:'6px 6px', textAlign:'left', width:'260px', border:'1px solid #d0d0d0', backgroundColor:'#f7f7f7', fontWeight:'bold', fontSize:'12px'}); }
  function makeCell(text){ return ui.Label(text||'...', {margin:'0', padding:'6px 6px', textAlign:'right', width:'360px', border:'1px solid #e0e0e0', backgroundColor:'#ffffff', fontSize:'12px'}); }
  function setCellFromEvalPctAbs(cell, est, tot, fmtAbs){
    var e = Number(est||0); var t = Number(tot||0);
    if (!t||t<=0){ cell.setValue('N/A'); cell.style().set({backgroundColor:'#eee',color:'#444'}); return; }
    var pct = (e/t)*100;
    cell.setValue(pct.toFixed(2)+'%  .  '+fmtAbs(e)+'  (of '+fmtAbs(t)+')');
    cell.style().set({backgroundColor: heatColor(pct), color:'#111'});
  }
  function fmtPeople(x){ return Math.round(x).toLocaleString()+' ppl'; }
  function fmtHa(x)    { return Number(x).toFixed(2)+' ha'; }
  function fmtKm(x)    { return Number(x).toFixed(2)+' km'; }
  function fmtCount(x) { return Math.round(x).toLocaleString()+' sites'; }

  // ============================================================
  // ======= FORECAST HAZARD BUILDER (THREE MODES) ==============
  // ============================================================

  // ============================================================
  // ========= DYNAMIC FUEL-DRYNESS MODIFIER (fine-scale) =======
  // ============================================================
  // Returns a [0,1] image: 0 = wetter than this ENSO phase's norm (suppress),
  // 1 = drier than norm (amplify). Cached once and reused for whatever
  // forecast horizon is active. All three sub-terms are computed at or near
  // their native resolution so the result carries ridge-scale structure that
  // the coarse forecast cannot.
  function buildDrynessModifier() {
    if (!CFG.useDynamicDryness) {
      return ee.Image.constant(0.5).rename('dryness_mod').clip(aoi);
    }

    var nowD   = ee.Date(Date.now());
    var trail  = CFG.drynessChirpsTrailDays;
    var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');

    // ---- (a) ENSO-conditional CHIRPS precipitation anomaly ----
    // Current trailing accumulation.
    var curStart = nowD.advance(-trail, 'day');
    var curAccum = chirps.filterDate(curStart, nowD).sum().clip(aoi);

    // Same-season baseline for years matching the current ENSO phase.
    // We accumulate the same day-of-year trailing window in each baseline year,
    // then average. Phase set comes from the ENSO table (years up to 2025);
    // if the phase has too few years we widen to all recent years so the
    // anomaly is never undefined.
    var doyEnd   = ee.Number(nowD.getRelative('day', 'year'));
    var baseList = [];
    var thisYear = (new Date()).getUTCFullYear();
    var minYear  = thisYear - CFG.drynessChirpsBaselineYrs;
    for (var yy = thisYear - 1; yy >= minYear; yy--) {
      // ENSO_YEAR_TABLE only goes to 2025; for older baseline years we keep
      // them all (climatological fill) so the window is well populated.
      var phaseOk = (ensoPhase === 'all_years') ||
                    (ENSO_YEAR_TABLE[yy] === undefined) ||
                    (ENSO_YEAR_TABLE[yy] === ensoPhase);
      if (phaseOk) baseList.push(yy);
    }
    if (baseList.length < 3) {
      baseList = [];
      for (var yz = thisYear - 1; yz >= minYear; yz--) baseList.push(yz);
    }
    var baseAccums = ee.ImageCollection(ee.List(baseList).map(function(y){
      y = ee.Number(y);
      var end   = ee.Date.fromYMD(y, 1, 1).advance(doyEnd, 'day');
      var start = end.advance(-trail, 'day');
      return chirps.filterDate(start, end).sum().rename('precipitation');
    }));
    var baseMean = baseAccums.mean().clip(aoi);
    var baseStd  = baseAccums.reduce(ee.Reducer.stdDev()).clip(aoi).max(1); // mm floor

    // Standardized precip anomaly; negative = drier than phase norm.
    // Invert + squash so 1 = dry. Roughly +/- 2 sigma maps onto [0,1].
    // Smoothed: CHIRPS is ~5.5km, and its native grid was imposing hard blocks
    // on the modifier. It is a meteorological backbone, not a texture source,
    // so we low-pass it and let terrain + MODIS carry the fine detail.
    var precipZ   = curAccum.subtract(baseMean).divide(baseStd);
    var chirpsDry = ee.Image(0.5).subtract(precipZ.multiply(0.25)).clamp(0, 1)
      .focal_mean({radius: CFG.drynessChirpsSmoothM, units: 'meters'})
      .rename('chirps_dry').resample('bilinear');

    // ---- (b) MODIS observational dryness (NDWI, 250 m, cloud-screened) ----
    // MOD13Q1 is a 16-day composite that is already cloud-screened, so it does
    // NOT leave the gap-driven checkerboard that raw MOD09GA produced over the
    // persistently cloudy eastern Andes. NDWI = (NIR - SWIR)/(NIR + SWIR) from
    // its reflectance bands: b02 = NIR (841-876 nm), b07 = SWIR (2105-2155 nm).
    // Low NDWI = dry surface.
    var modisDry = (function(){
      var mStart = nowD.advance(-CFG.drynessModisDays, 'day');
      var mod = ee.ImageCollection('MODIS/061/MOD13Q1')
        .filterDate(mStart, nowD).filterBounds(aoi)
        .select(['sur_refl_b02','sur_refl_b07']);
      var neutral = ee.Image.constant(0.5).rename('modis_dry').clip(aoi);
      return ee.Image(ee.Algorithms.If(mod.size().gt(0), (function(){
        var refl = mod.median().multiply(0.0001);
        var nir  = refl.select('sur_refl_b02');
        var swir = refl.select('sur_refl_b07');
        var ndwi = nir.subtract(swir).divide(nir.add(swir).max(1e-6));
        // NDWI ~ [-0.2 dry ... +0.4 wet veg]. Map wet->0, dry->1 (inverted).
        return ee.Image(1).subtract(ndwi.unitScale(-0.2, 0.4).clamp(0, 1))
          .rename('modis_dry')
          .reproject({crs: fineCrs, scale: CFG.drynessModisScale});
      })(), neutral));
    })();

    // ---- (c) SRTM terrain dryness (slope x aspect, 90 m, cloud-free) ----
    // Steep south/southwest-facing slopes dry out fastest (N. Hemisphere
    // insolation); flat ground is aspect-neutral. We weight the aspect signal
    // by slope so the swing only happens where terrain is steep enough to
    // matter. This is the crispest texture source and never has cloud gaps,
    // which is what brings back the ridge-and-valley detail around Bogota.
    var srtmDem  = ee.Image('CGIAR/SRTM90_V4').clip(aoi);
    var aspect   = ee.Terrain.aspect(srtmDem);
    var slopeDeg = ee.Terrain.slope(srtmDem);
    var aspectF  = aspect.subtract(202.5).multiply(Math.PI/180).cos().multiply(0.5).add(0.5); // SSW=1, NNE=0
    var slopeF   = slopeDeg.unitScale(0, 30).clamp(0, 1);                                     // flat=0, steep=1
    var aspectDry = ee.Image(0.5).add(aspectF.subtract(0.5).multiply(slopeF))
      .clamp(0, 1)
      .rename('aspect_dry')
      .reproject({crs: fineCrs, scale: Math.max(fineScale, 90)});

    var mod = chirpsDry.multiply(CFG.wDryChirps)
      .add(modisDry.multiply(CFG.wDryModis))
      .add(aspectDry.multiply(CFG.wDryAspect))
      .divide(CFG.wDryChirps + CFG.wDryModis + CFG.wDryAspect)
      .clamp(0, 1)
      .rename('dryness_mod')
      .reproject({crs: fineCrs, scale: fineScale});

    return mod;
  }

  // Cache it (computed lazily inside finalizeHazard so neutral runs skip it).
  var _drynessModCache = null;
  function drynessModifier() {
    if (_drynessModCache === null) _drynessModCache = buildDrynessModifier();
    return _drynessModCache;
  }

  // ============================================================
  // ============ BURNABLE-FUEL MASK ============================
  // ============================================================
  // Returns [0,1]: 1 = burnable fuel, ~fuelSuppressFloor = non-fuel.
  // Landcover suppresses water / urban / barren / snow-ice. The fire-density
  // and embedding priors then rescue (one-directional max) any pixel they flag
  // as fire-prone, so the mask can dampen false positives but never veto a
  // genuinely fire-prone pixel. This is the safe way to fold history back in.
  function buildBurnableMask() {
    if (!CFG.useFuelMask) return ee.Image.constant(1).rename('fuel_mask').clip(aoi);

    // MODIS MCD12Q1 IGBP landcover (LC_Type1). Non-fuel classes:
    //   13 urban/built-up, 15 permanent snow & ice, 16 barren, 17 water.
    // Everything else (forests, shrub, savanna, grass, wetland, crops) burns.
    var lc = v2Landcover(2023, aoi);   // v2: MCD12Q1 061, current
    var nonFuel = lc.eq(13).or(lc.eq(15)).or(lc.eq(16)).or(lc.eq(17));
    var lcFuel = ee.Image(1).subtract(nonFuel)                  // 1 fuel, 0 non-fuel
      .focal_mean({radius: CFG.fuelMaskSmoothM, units: 'meters'}) // soften 500 m edges
      .reproject({crs: fineCrs, scale: Math.max(fineScale, 250)})
      .rename('lc_fuel');

    // One-directional rescue from the priors. With the rescaled priors sitting
    // in [0.2, 0.8], the unitScale band only fires for genuinely high prior
    // values; when a prior is inactive (constant 0.5) it contributes nothing.
    var rescue = pFireDens.max(pFireEmb)
      .unitScale(CFG.fuelRescueLo, CFG.fuelRescueHi).clamp(0, 1)
      .rename('fuel_rescue');

    // Burnability = landcover fuel, lifted by any fire-prone prior signal.
    // Floor keeps non-fuel at a small non-zero value (no hard veto).
    var burn = lcFuel.max(rescue)
      .multiply(1 - CFG.fuelSuppressFloor).add(CFG.fuelSuppressFloor)
      .clamp(0, 1)
      .rename('fuel_mask')
      .reproject({crs: fineCrs, scale: Math.max(fineScale, 250)});
    return burn;
  }
  var _fuelMaskCache = null;
  function fuelMask() {
    if (_fuelMaskCache === null) _fuelMaskCache = buildBurnableMask();
    return _fuelMaskCache;
  }
  // v2.3: standing-fuel-load factor, cached per run.
  var _fuelLoadCache = null;
  function fuelLoad() {
    if (_fuelLoadCache === null) {
      _fuelLoadCache = v2FuelLoad(aoi)
        .reproject({crs: fineCrs, scale: Math.max(fineScale, 250)});
    }
    return _fuelLoadCache;
  }

  // ============================================================
  // ============ LEGACY RISK FACTOR ============================
  // ============================================================
  // Faithfully ports the multiplicative flow from
  // legacy/wildfire/firerisk-legacy-pointing.js (the "point-at-hotspots"
  // script that the analyst identified as best for public-policy
  // prioritization). Used in TWO places:
  //
  //   1. As the final threat surface in SIMPLE wildfire mode.
  //   2. As the sharpening multiplier on the Bayesian posterior, so the
  //      smooth Bayesian "where could it happen" answer collapses onto
  //      specific high-priority pixels.
  //
  // The literal legacy windows are kept exactly as in the legacy script
  // because they are what generate the granular hotspot character that's
  // useful for prioritization:
  //   * PML/V2 GPP: 2020-09..2020-12 ("recent") vs 2016-09 ("baseline").
  //     PML/V2_v017 is frozen at Dec 2020 in the GEE catalog, so these
  //     windows are the latest possible.
  //   * SMAP wetness: 2024-12 + 2020-09 summed (legacy's literal addition).
  //   * GFS temperature: 2024-11..12 minus 2020-08.
  //   * FIRMS T21 mean over 2016-2024 (long-window historical fires).
  //
  // The script's combinedDiff x scaledFires multiplication collapses
  // smooth areas to near-zero -- THE granular-character ingredient. The
  // output is percentile-stretched (p10-p99) to [0, 1] so it can be used
  // both as a direct final_threat AND as a multiplier on the Bayesian
  // posterior without amplifying outliers.
  //
  // Lazy + cached: computed at most once per run, only when needed.
  // ============================================================
  // v2.2: cache keyed by as-of day, so 'now' (map display) and 'anchor'
  // (verification) coexist without recompute.
  var _legacyFactorCache = {};
  function legacyRiskFactor(asOfMillis) {
    asOfMillis = asOfMillis || Date.now();
    var _lgKey = String(Math.floor(asOfMillis / 86400000));
    if (_legacyFactorCache[_lgKey]) return _legacyFactorCache[_lgKey];

    // PERFORMANCE NOTES (vs the literal legacy script):
    //   - We compute at WORK SCALE = max(displayScale, 3000) instead of
    //     fineScale. The legacy script ran at analysisScale 500 km in fast
    //     mode; coarse is the norm for this flow. fineScale would force
    //     per-tile re-evaluation of the whole multi-dataset chain and time
    //     out the layer renderer.
    //   - GFS, SMAP windows trimmed to 3 days each (literal legacy used
    //     up to 33 days; with GFS's 4 inits/day x ~84 forecast steps that's
    //     ~11000 images per .mean(), enough to blow the compute budget).
    //   - FIRMS window trimmed to 3 years (literal legacy used 8 years
    //     -> ~3000 daily images; 3 years is plenty to identify hotspot
    //     locations because fires concentrate in the same places).
    //   - GFS gets a forecast_hours <= 24 filter to avoid the per-init
    //     84-step explosion.
    //   - All sources pinned to workScale up front so the multiplicative
    //     chain runs cheap.
    var workScale = Math.max(CFG.displayScale, 3000);
    var workCrs   = fineCrs;
    // v2.2: every 'now' in this flow is the as-of date. With the default
    // (map display) this is today; in verification it is the anchor, which
    // removes the label leakage (FIRMS/SMAP/GFS inputs end BEFORE the
    // label window opens).
    var nowD = ee.Date(asOfMillis);

    // --- Defensive helper: collapse an ImageCollection to its mean with a
    //     guaranteed 1-band output. If the collection is empty, return a
    //     constant placeholder with the same band name. Avoids the
    //     "Image.unmask: Got 0 and 1" cascade when a filterDate returns
    //     empty (e.g., SMAP gap in the last few days). ---
    function safeMean(ic, bandName, fallbackValue) {
      var fb = ee.Image.constant(fallbackValue || 0)
        .rename(bandName).toFloat();
      return ee.Image(ee.Algorithms.If(
        ic.size().gt(0),
        ic.mean().rename(bandName).toFloat(),
        fb
      )).rename(bandName);  // outer rename locks the band signature
    }
    // Use client-side date strings for the same-DOY baseline windows
    // (avoids client/server ee.Number mixing in ee.Date.fromYMD).
    var nowJsD = new Date(asOfMillis);
    var nowYearJs  = nowJsD.getUTCFullYear();
    var nowMonthJs = nowJsD.getUTCMonth() + 1;
    var nowDayJs   = nowJsD.getUTCDate();
    function pad2(n){ return n < 10 ? '0' + n : '' + n; }
    function makeYMD(year, month, day) {
      return year + '-' + pad2(month) + '-' + pad2(day);
    }

    // --- PML/V2 GPP: ENSO-matched recent (within PML coverage, <=2020) ---
    // PML/V2_v017 is frozen at Dec 2020. The 2020 seed always provides a
    // valid baseline image; ENSO-matched years <=2020 contribute too.
    var PML_MAX_YEAR = 2020;
    var pml_lg = ee.ImageCollection('CAS/IGSNRR/PML/V2_v017').select('GPP');
    var gppRecentIC_lg = pml_lg.filterDate('2020-09-01', '2020-12-26'); // seed
    for (var iLgGpp = 0; iLgGpp < ensoRanges.length; iLgGpp++) {
      var yGpp = ensoRanges[iLgGpp].year;
      if (yGpp <= PML_MAX_YEAR && yGpp !== 2020) {
        gppRecentIC_lg = gppRecentIC_lg.merge(
          pml_lg.filterDate(yGpp + '-09-01', yGpp + '-12-26'));
      }
    }
    var gppRecent_lg = safeMean(gppRecentIC_lg, 'GPP', 1.0)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var gppBaseline_lg = safeMean(
        pml_lg.filterDate('2016-09-01', '2016-09-30'), 'GPP', 1.0)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var gppDiff_lg = gppBaseline_lg.subtract(gppRecent_lg).unmask(0);

    // --- SMAP wetness: CURRENT trailing window vs ENSO-matched baseline ---
    // smA = trailing 14d from now (was 7d -- widened to absorb any SMAP
    // ingestion gap and keep the result robust on busy ingestion days).
    // smB = mean of same-DOY 7d windows across ENSO-matched years, seeded
    // with the literal-legacy 2020-09 window for band-signature safety.
    var smap_lg = ee.ImageCollection('NASA/SMAP/SPL4SMGP/007')
      .select('sm_surface_wetness');
    var smCurIC_lg = smap_lg.filterDate(nowD.advance(-14, 'day'), nowD);
    var smA_lg = safeMean(smCurIC_lg, 'sm_surface_wetness', 0.3)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var smBaseIC_lg = smap_lg.filterDate('2020-09-01', '2020-09-04'); // seed
    for (var iLgSm = 0; iLgSm < ensoRanges.length; iLgSm++) {
      var ySm = ensoRanges[iLgSm].year;
      // All-client-side numbers -> ee.Date.fromYMD; .advance() handles
      // month/year boundaries so we never get start == end (which would
      // throw "Empty date ranges not supported").
      var endSm   = ee.Date.fromYMD(ySm, nowMonthJs, nowDayJs);
      var startSm = endSm.advance(-7, 'day');
      smBaseIC_lg = smBaseIC_lg.merge(smap_lg.filterDate(startSm, endSm));
    }
    var smB_lg = safeMean(smBaseIC_lg, 'sm_surface_wetness', 0.3)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var smTotal_lg = smA_lg.add(smB_lg).unmask(0);

    var combinedDiff_lg = gppDiff_lg.multiply(smTotal_lg).unmask(0);

    // --- GFS temperature: CURRENT vs ENSO-matched baseline ---
    var gfs_lg = ee.ImageCollection('NOAA/GFS0P25')
      .select('temperature_2m_above_ground')
      .filter(ee.Filter.lte('forecast_hours', 24));
    var tempCurIC_lg = gfs_lg.filterDate(nowD.advance(-7, 'day'), nowD);
    var tempA_lg = safeMean(tempCurIC_lg, 'temperature_2m_above_ground', 295)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var tempBaseIC_lg = gfs_lg.filterDate('2020-08-26', '2020-08-28'); // seed
    for (var iLgGfs = 0; iLgGfs < ensoRanges.length; iLgGfs++) {
      var yGfs = ensoRanges[iLgGfs].year;
      var endGfs   = ee.Date.fromYMD(yGfs, nowMonthJs, nowDayJs);
      var startGfs = endGfs.advance(-3, 'day');
      tempBaseIC_lg = tempBaseIC_lg.merge(gfs_lg.filterDate(startGfs, endGfs));
    }
    var tempB_lg = safeMean(tempBaseIC_lg, 'temperature_2m_above_ground', 295)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var tempDiff_lg = tempA_lg.subtract(tempB_lg).unmask(0);

    var overallDiff_lg = combinedDiff_lg.add(tempDiff_lg.divide(100)).unmask(0);

    // --- FIRMS T21 historical fires: ROLLING 3-year window from today ---
    // Was hardcoded 2022-01-01 -> 2024-12-31 (frozen). Now rolls forward
    // so it always reflects the most recent 3 years of fire history. End
    // is nowD - 1 day to avoid the partially-ingested most-recent day.
    var firms_lg = ee.ImageCollection('FIRMS').select('T21')
      .filterDate(nowD.advance(-3, 'year'), nowD.advance(-1, 'day'))
      .filterBounds(aoi);
    var firesMean_lg = safeMean(firms_lg, 'T21', 0)
      .unmask(0).clip(aoi).reproject({crs: workCrs, scale: workScale});
    var fireKernel_lg = ee.Kernel.gaussian({
      radius: 5000, sigma: 1667, units: 'meters'
    });
    var scaledFires_lg = firesMean_lg.convolve(fireKernel_lg).divide(100).unmask(0);

    // --- Legacy multiplicative collapse: env_impact x fire density ---
    var legacyRisk_lg = overallDiff_lg.multiply(scaledFires_lg).unmask(0);

    // --- Percentile-stretch at coarse stats scale ---
    var pctL_lg = legacyRisk_lg.reduceRegion({
      reducer: ee.Reducer.percentile([10, 99]),
      geometry: aoi, scale: Math.max(workScale, 10000), crs: workCrs,
      maxPixels: maxPixels, tileScale: 16, bestEffort: true
    });
    var pctVals_lg = ee.Dictionary(pctL_lg).values();
    var rLo_lg = ee.Number(ee.Algorithms.If(pctVals_lg.length().gt(0), pctVals_lg.get(0), 0));
    var rHi_lg = ee.Number(ee.Algorithms.If(pctVals_lg.length().gt(1), pctVals_lg.get(1), rLo_lg.add(1)));
    var rHiSafe_lg = rLo_lg.add(rHi_lg.subtract(rLo_lg).max(1e-6));

    _legacyFactorCache[_lgKey] = legacyRisk_lg.unitScale(rLo_lg, rHiSafe_lg).clamp(0, 1)
      .rename('legacy_factor')
      .reproject({crs: workCrs, scale: workScale});
    return _legacyFactorCache[_lgKey];
  }

  function buildForecastHazard(onReady) {

    function finalizeHazard(hazardIndex, label) {
      var hazardFine = hazardIndex
        .resample('bilinear')
        .reproject({crs: fineCrs, scale: fineScale})
        .rename('hazard_index');

      // Smooth the COARSE forecast field first (it is GFS-grade, ~25 km, and
      // benefits from de-noising). Critically, this happens BEFORE the dryness
      // multiply so the fine 90-250 m texture added next is not blurred away.
      if (smoothMeters && smoothMeters > 0) {
        hazardFine = hazardFine
          .focal_mean({radius: smoothMeters, units: 'meters'})
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('hazard_index');
      }

      // ---- DYNAMIC FUEL-DRYNESS MODIFIER ----
      // Multiply the (now smoothed) forecast hazard by a fine-scale dryness
      // factor centered on 1.0: drier-than-ENSO-norm pixels are amplified,
      // wetter ones suppressed. drynessGain controls the swing; at gain 0.6
      // the factor spans ~[0.7, 1.3]. Applied AFTER smoothing so the terrain +
      // MODIS texture reaches the output intact. Priors and fusion unchanged.
      if (CFG.useDynamicDryness) {
        var dmod = drynessModifier();                  // [0,1], 0.5 = neutral
        // Gate the dryness boost by burnability so it cannot amplify non-fuel
        // (urban, rock) into false high risk. On non-fuel the gated factor
        // collapses toward 1 (no boost).
        var gate = CFG.useFuelMask ? fuelMask() : ee.Image(1);
        var factor = dmod.subtract(0.5).multiply(2 * CFG.drynessGain)
          .multiply(gate).add(1);                      // ~[1-g, 1+g], gated
        hazardFine = hazardFine.multiply(factor)
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('hazard_index');
      }

      // ---- BURNABLE-FUEL SUPPRESSION ----
      // Dampen non-fuel pixels toward fuelSuppressFloor. Combined with the
      // gating above, urban/water/rock get neither a dryness boost nor full
      // baseline hazard, while fire-prone pixels (rescued by the priors) keep
      // their value. Done before the percentile stretch so it flows into p_like.
      if (CFG.useFuelMask) {
        hazardFine = hazardFine.multiply(fuelMask())
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('hazard_index');
      }

      // ---- v2.3: FUEL-LOAD WEIGHTING ----
      // Without this, the index ranks ARIDITY, and the driest ground is
      // usually the ground with nothing to burn. Colorado made it measurable:
      // weather_only scored AUC 0.33, i.e. systematically INVERTED against
      // real fire locations (arid eastern plains scoring high, forested
      // mountains burning). Multiplying by standing fuel load turns
      // "how flammable is the air here" into "how much fuel is here AND how
      // flammable is the air". Floor keeps low-biomass ground non-zero.
      if (CFG.useFuelLoad) {
        var fl = fuelLoad();
        var loadFactor = fl.multiply(1 - CFG.fuelLoadFloor).add(CFG.fuelLoadFloor);
        hazardFine = hazardFine.multiply(loadFactor)
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('hazard_index');
      }

      var pctScale = (SIZE_TIER >= 1) ? CFG.statsScale : fineScale;
      var pct = hazardFine.reduceRegion({
        reducer: ee.Reducer.percentile([CFG.likePctlLo, CFG.likePctlHi]),
        geometry: aoi, scale: pctScale, crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true
      });
      var pctVals = ee.Dictionary(pct).values();
      var hLo = ee.Number(ee.Algorithms.If(pctVals.length().gt(0), pctVals.get(0), 0));
      var hHi = ee.Number(ee.Algorithms.If(pctVals.length().gt(1), pctVals.get(1), hLo.add(1)));
      var hHiSafe = hLo.add(hHi.subtract(hLo).max(1e-6));

      var pLikeBase = hazardFine.unitScale(hLo, hHiSafe).clamp(0, 1);
      var pLike = sigmoid(pLikeBase.subtract(0.5).multiply(CFG.hazardSharpness * 4.0));
      pLike = clampProb(pLike).rename('p_like');

      onReady(hazardFine, pLike, label);
    }

    // ---- SHORT TERM: GFS ----
    if (forecastHorizon === 'short_term') {
      var gfsDataset = ee.ImageCollection('NOAA/GFS0P25');
      var latestRunTime = ee.Date(ee.Algorithms.If(
        gfsDataset.aggregate_max('creation_time'),
        gfsDataset.aggregate_max('creation_time'),
        gfsDataset.aggregate_max('system:time_start')
      ));
      var latestRunImages = gfsDataset.filter(ee.Filter.eq('creation_time', latestRunTime.millis()));
      latestRunImages = ee.ImageCollection(ee.Algorithms.If(
        latestRunImages.size().gt(0), latestRunImages,
        gfsDataset.filterDate(latestRunTime.advance(-2,'day'), latestRunTime.advance(7,'day'))
      ));
      var forecastImages = latestRunImages
        .filter(ee.Filter.gt('forecast_hours', 0))
        .filterBounds(aoi)
        .filter(ee.Filter.lte('forecast_hours', CFG.maxForecastHours));

      var bn = forecastImages.first().bandNames();
      var tempMean = forecastImages.select('temperature_2m_above_ground').mean().rename('t2m');
      var rhBand = 'relative_humidity_2m_above_ground';
      var rhMean = ee.Image(ee.Algorithms.If(bn.contains(rhBand),
        forecastImages.select(rhBand).mean().rename('rh2m'),
        ee.Image.constant(50).rename('rh2m').clip(aoi)));
      var uBand = 'u_component_of_wind_10m_above_ground';
      var vBand = 'v_component_of_wind_10m_above_ground';
      var windMean = ee.Image(ee.Algorithms.If(bn.contains(uBand),
        ee.Image(ee.Algorithms.If(bn.contains(vBand),
          (function(){ var u = forecastImages.select(uBand).mean(); var v = forecastImages.select(vBand).mean(); return u.pow(2).add(v.pow(2)).sqrt().rename('wind10m'); })(),
          ee.Image.constant(2).rename('wind10m').clip(aoi))),
        ee.Image.constant(2).rename('wind10m').clip(aoi)));

      var smSurface = smapRecentMean(latestRunTime);
      var dryness = ee.Image(1).subtract(smSurface.clamp(0,1)).rename('dryness');
      var tZ  = tempMean.unitScale(273.15+10, 273.15+40).clamp(0,1);
      var rhZ = ee.Image(1).subtract(rhMean.unitScale(10, 90).clamp(0,1));
      var wZ  = windMean.unitScale(0, 15).clamp(0,1);
      var dZ  = dryness.unitScale(0, 1).clamp(0,1);
      var hazardIndex = tZ.multiply(0.35).add(rhZ.multiply(0.30)).add(wZ.multiply(0.20)).add(dZ.multiply(0.15))
        .rename('hazard_index_raw');

      forecastImages.size().evaluate(function(n){
        if (!n || n === 0) {
          print('No GFS forecast images - using neutral hazard.');
          finalizeHazard(ee.Image.constant(0.5).clip(aoi).rename('hazard_index_raw'), 'GFS short-term (no data)');
        } else {
          print('GFS forecast images available:', n);
          finalizeHazard(hazardIndex, 'GFS short-term (<=' + CFG.maxForecastHours + 'h)');
        }
      });

    // ---- SHORT TERM: WeatherNext 2 (ML ensemble) ----
    } else if (forecastHorizon === 'short_term_wn2') {
      var WN2_ID = 'projects/gcp-public-data-weathernext/assets/weathernext_2_0_0';
      var wn2Raw = ee.ImageCollection(WN2_ID);

      // NOTE: filterBounds(aoi) is intentionally OMITTED.
      // WN2 is a global collection with millions of images; filterBounds on the
      // unbounded collection blows the compute budget (errors -> undefined evaluate).
      // Instead we slice the collection by DATE first (cheap), then aggregate.
      // WN2 is global, so every image covers Colombia anyway.

      // -------- DIAGNOSTIC PRINTS --------
      wn2Raw.limit(1).size().evaluate(function(n) {
        if (!n || n === 0) {
          print('[WN2 DIAG] ACCESS CHECK FAILED. Raw ImageCollection returned 0 images.',
                '\n  -> Fill the WeatherNext Data Request form on the catalog page.');
        } else {
          print('[WN2 DIAG] Access OK — raw collection is readable.');
        }
      });

      // Search window. Real-time access = last 48h; historic-only = >48h ago.
      // 7-day window captures multiple inits in either tier.
      var nowMillis = Date.now();
      var wn2WindowDays = 7;
      var wn2SearchStart = ee.Date(nowMillis - wn2WindowDays * 86400000);
      var wn2SearchEnd   = ee.Date(nowMillis + 86400000);
      var wn2Dataset     = wn2Raw.filterDate(wn2SearchStart, wn2SearchEnd);

      wn2Dataset.size().evaluate(function(n) {
        print('[WN2 DIAG] Recent (last ' + wn2WindowDays + ' days) image count:', n);
        if (!n || n === 0) {
          print('[WN2 DIAG] -> Empty 7-day window. Will fall back to a 30-day window.');
        }
      });

      // FALLBACK A: if the 7-day window is empty (historic-only access), widen to 30d.
      wn2Dataset = ee.ImageCollection(ee.Algorithms.If(
        wn2Dataset.size().gt(0),
        wn2Dataset,
        wn2Raw.filterDate(ee.Date(nowMillis - 30 * 86400000), wn2SearchEnd)
      ));

      // Latest init time visible to this account.
      var wn2LatestInit = ee.Date(wn2Dataset.aggregate_max('system:time_start'));
      wn2LatestInit.format('YYYY-MM-dd HH:mm:ss').evaluate(function(s) {
        print('[WN2 DIAG] Latest init time (UTC):', s);
      });

      var wn2MaxLeadHours = wn2LeadDays * 24;

      // PRIMARY filter: 1-minute window around the latest init.
      var wn2Forecast = wn2Dataset
        .filterDate(wn2LatestInit, wn2LatestInit.advance(1, 'minute'))
        .filter(ee.Filter.gt('forecast_hour', 0))
        .filter(ee.Filter.lte('forecast_hour', wn2MaxLeadHours));

      wn2Forecast.size().evaluate(function(n) {
        print('[WN2 DIAG] After init+forecast_hour filters:', n, 'images',
              '(expected ~64 members x N timesteps).');
      });

      // FALLBACK B: widen init to +/- 1 hour if the 1-min window was empty.
      wn2Forecast = ee.ImageCollection(ee.Algorithms.If(
        wn2Forecast.size().gt(0),
        wn2Forecast,
        wn2Dataset
          .filterDate(wn2LatestInit.advance(-1, 'hour'), wn2LatestInit.advance(1, 'hour'))
          .filter(ee.Filter.gt('forecast_hour', 0))
          .filter(ee.Filter.lte('forecast_hour', wn2MaxLeadHours))
      ));

      // FALLBACK C: drop the forecast_hour filter (in case the property is named differently).
      wn2Forecast = ee.ImageCollection(ee.Algorithms.If(
        wn2Forecast.size().gt(0),
        wn2Forecast,
        wn2Dataset.filterDate(wn2LatestInit.advance(-1, 'hour'), wn2LatestInit.advance(1, 'hour'))
      ));

      // Surface band names so the user can confirm.
      ee.Algorithms.If(wn2Forecast.size().gt(0),
        wn2Forecast.first().bandNames(),
        ee.List([])
      ).evaluate(function(b) {
        if (b && b.length) print('[WN2 DIAG] Sample bandNames:', b);
        else print('[WN2 DIAG] No images after fallbacks — confirm access + dataset coverage.');
      });

      var wn2Bn = wn2Forecast.first().bandNames();

      // Pin all derived images to WN2's native 25 km grid + clip to AOI.
      // Without this, EE tries to upsample the ensemble means to fineScale (500 m)
      // during the percentile reduction, which times out the layer tile compute.
      // (Same pattern the CFSv2 branch uses.)
      var WN2_SCALE = 25000;
      function wn2Pin(img) {
        return img.reproject({crs: 'EPSG:4326', scale: WN2_SCALE}).clip(aoi);
      }

      // Temperature (K) - confirmed band name
      var wn2Temp = ee.Image(ee.Algorithms.If(wn2Bn.contains('2m_temperature'),
        wn2Pin(wn2Forecast.select('2m_temperature').mean()).rename('t2m'),
        ee.Image.constant(295).rename('t2m').clip(aoi)));

      // Humidity proxy: 1000 hPa specific humidity (WN2 has no 2m_dewpoint band).
      // Low specific humidity -> dry near-surface air -> high fire risk.
      // Same scaling family as the CFSv2 branch.
      var wn2SHname = '1000_specific_humidity';
      var wn2SH = ee.Image(ee.Algorithms.If(wn2Bn.contains(wn2SHname),
        wn2Pin(wn2Forecast.select(wn2SHname).mean()).rename('sh'),
        ee.Image.constant(0.010).rename('sh').clip(aoi)));

      // 10m wind from u/v components
      var wn2Uname = '10m_u_component_of_wind';
      var wn2Vname = '10m_v_component_of_wind';
      var wn2Wind = ee.Image(ee.Algorithms.If(wn2Bn.contains(wn2Uname),
        ee.Image(ee.Algorithms.If(wn2Bn.contains(wn2Vname),
          (function(){
            var u = wn2Forecast.select(wn2Uname).mean();
            var v = wn2Forecast.select(wn2Vname).mean();
            return wn2Pin(u.pow(2).add(v.pow(2)).sqrt()).rename('wind10m');
          })(),
          ee.Image.constant(3).rename('wind10m').clip(aoi))),
        ee.Image.constant(3).rename('wind10m').clip(aoi)));

      // Precipitation (per 6h step) - try the common WN2/ECMWF names, fallback to neutral
      var wn2PrName = ee.String(ee.Algorithms.If(wn2Bn.contains('total_precipitation_6hr'), 'total_precipitation_6hr',
        ee.Algorithms.If(wn2Bn.contains('total_precipitation'), 'total_precipitation',
        ee.Algorithms.If(wn2Bn.contains('mean_total_precipitation_rate'), 'mean_total_precipitation_rate', ''))));
      var wn2Pr = ee.Image(ee.Algorithms.If(wn2PrName.length().gt(0),
        wn2Pin(wn2Forecast.select([wn2PrName]).mean()).rename('pr'),
        ee.Image.constant(0.001).rename('pr').clip(aoi)));

      // SMAP soil moisture (recent), same as GFS path - anchor at the WN2 init time
      var wn2Sm = smapRecentMean(wn2LatestInit);
      var wn2Dryness = ee.Image(1).subtract(wn2Sm.clamp(0, 1)).rename('dryness');

      // Hazard index (same weights as GFS: T 0.35, humidity-proxy 0.30, wind 0.20, dryness 0.15)
      // Note: dryness here blends SMAP and precip (precip inverted as additional dryness contribution)
      var wn2Tz  = wn2Temp.unitScale(273.15 + 10, 273.15 + 40).clamp(0, 1);
      // Inverted specific humidity: 0.001 kg/kg (dry) -> 1, 0.018 kg/kg (humid) -> 0
      var wn2Rhz = ee.Image(1).subtract(wn2SH.unitScale(0.001, 0.018).clamp(0, 1));
      var wn2Wz  = wn2Wind.unitScale(0, 15).clamp(0, 1);
      // Combine SMAP-dryness (60%) with precip-derived dryness (40%) for short-term ML mode
      var wn2PrDry = ee.Image(1).subtract(wn2Pr.unitScale(0, 0.005).clamp(0, 1));
      var wn2Dz    = wn2Dryness.multiply(0.6).add(wn2PrDry.multiply(0.4)).clamp(0, 1);

      var wn2Hazard = wn2Tz.multiply(0.35)
        .add(wn2Rhz.multiply(0.30))
        .add(wn2Wz.multiply(0.20))
        .add(wn2Dz.multiply(0.15))
        .rename('hazard_index_raw');

      // --- v2: ENSEMBLE EXCEEDANCE (uncertainty instead of the mean) ---
      // The ensemble exists to express uncertainty; collapsing it to a mean
      // throws that away. When the toggle is on we instead ask each member
      // whether it exceeds the AOI's P85 hazard, and take the fraction of
      // members that say yes. Output is a genuine probability, plus a spread
      // layer showing where the members disagree.
      var WN2_USE_EXCEED = (settings.wn2Exceedance === true);
      var wn2ExcDict = null;
      if (WN2_USE_EXCEED) {
        wn2ExcDict = wn2HazardExceedance(wn2Forecast, aoi, {exceedPctl: 85});
        Map.addLayer(ee.Image(wn2ExcDict.get('hz_std')).clip(aoi),
          {min: 0, max: 0.2, palette: ['ffffff','9e9ac8','54278f']},
          'WN2 ensemble spread (member disagreement)', false, 0.8);
      }

      wn2Forecast.size().evaluate(function(n){
        if (!n || n === 0) {
          print('No WeatherNext 2 forecast images found - using neutral hazard.');
          finalizeHazard(
            ee.Image.constant(0.5).clip(aoi).rename('hazard_index_raw'),
            'WeatherNext 2 (no data - check dataset access)'
          );
        } else if (WN2_USE_EXCEED) {
          print('WeatherNext 2 images available:', n, '| Lead window:', wn2LeadDays, 'days',
            '| Mode: P(exceed P85) across ensemble members');
          finalizeHazard(
            ee.Image(wn2ExcDict.get('p_exceed')).rename('hazard_index_raw'),
            'WeatherNext 2 P(exceed P85) (<=' + wn2MaxLeadHours + 'h, ' + wn2LeadDays + 'd window)'
          );
        } else {
          print('WeatherNext 2 images available:', n, '| Lead window:', wn2LeadDays, 'days (<=', wn2MaxLeadHours, 'h)',
            '| Ensemble: 64-member mean');
          finalizeHazard(
            wn2Hazard,
            'WeatherNext 2 ensemble mean (<=' + wn2MaxLeadHours + 'h, ' + wn2LeadDays + 'd window)'
          );
        }
      });

    // ---- MEDIUM TERM: CFSv2 ----
    } else if (forecastHorizon === 'medium_term') {
      var todayJs = new Date();
      var targetMonths = [];
      for (var mi = 0; mi < cfsLookAheadMonths; mi++) {
        var m = ((todayJs.getMonth() + mi) % 12) + 1;
        targetMonths.push(m);
      }
      var uniqueMonths = targetMonths.filter(function(v, i, a){ return a.indexOf(v) === i; });

      print('CFSv2 seasonal analog: target calendar months =', uniqueMonths.join(', '));

      var cfsYears = ee.List.sequence(1990, 2019);
      var cfsBandsNeeded = [
        'Temperature_height_above_ground',
        'Specific_humidity_height_above_ground',
        'u-component_of_wind_height_above_ground',
        'v-component_of_wind_height_above_ground',
        'Precipitation_rate_surface_6_Hour_Average'
      ];

      var cfsIC = ee.ImageCollection(
        ee.List(cfsYears).map(function(yr) {
          yr = ee.Number(yr);
          var monthImages = ee.List(uniqueMonths.map(function(mo) {
            var start = ee.Date.fromYMD(yr, mo, 1);
            var end   = start.advance(1, 'month');
            var img   = ee.ImageCollection('NOAA/CFSV2/FOR6H')
              .filterDate(start, end)
              .first();
            return ee.Algorithms.If(
              img,
              img.set('year', yr).set('month', mo),
              ee.Image.constant([295, 0.010, 0, 0, 2e-5])
                .rename(cfsBandsNeeded)
                .set('year', yr).set('month', mo)
            );
          }));
          return ee.ImageCollection(monthImages).mean()
            .set('year', yr);
        }).flatten()
      );

      var tBandCfs  = 'Temperature_height_above_ground';
      var shBandCfs = 'Specific_humidity_height_above_ground';
      var uBandCfs  = 'u-component_of_wind_height_above_ground';
      var vBandCfs  = 'v-component_of_wind_height_above_ground';
      var prBandCfs = 'Precipitation_rate_surface_6_Hour_Average';

      var CFS_SCALE = 25000;

      var cfsMean = cfsIC.mean()
        .reproject({crs: 'EPSG:4326', scale: CFS_SCALE})
        .clip(aoi);

      var cfsT    = cfsMean.select(tBandCfs).rename('t2m');
      var cfsSH   = cfsMean.select(shBandCfs).rename('sh');
      var cfsU    = cfsMean.select(uBandCfs);
      var cfsV    = cfsMean.select(vBandCfs);
      var cfsWind = cfsU.pow(2).add(cfsV.pow(2)).sqrt().rename('wind');
      var cfsPr   = cfsMean.select(prBandCfs).rename('pr');

      var tZcfs  = cfsT.unitScale(273.15 + 5, 273.15 + 42).clamp(0, 1);
      var rhZcfs = ee.Image(1).subtract(cfsSH.unitScale(0.001, 0.018).clamp(0, 1));
      var wZcfs  = cfsWind.unitScale(0, 18).clamp(0, 1);
      var dZcfs  = ee.Image(1).subtract(cfsPr.unitScale(0, 5e-4).clamp(0, 1));

      var hazardCfs = tZcfs.multiply(0.35)
        .add(rhZcfs.multiply(0.30))
        .add(wZcfs.multiply(0.20))
        .add(dZcfs.multiply(0.15))
        .rename('hazard_index_raw');

      var label = 'CFSv2 seasonal analog - months [' + uniqueMonths.join(',') + '] (1990-2019 climatology)';
      print('CFSv2 seasonal analog ready | Target months:', uniqueMonths.join(','),
        '| Look-ahead:', cfsLookAheadMonths, 'months | Scale: 25 km');
      finalizeHazard(hazardCfs, label);

    // ---- LONG TERM: CMIP6 ----
    } else {
      var cmip6Start = cmip6Year + '-01-01';
      var cmip6End   = cmip6Year + '-12-31';

      var cmip6IC = ee.ImageCollection('NASA/GDDP-CMIP6')
        .filter(ee.Filter.date(cmip6Start, cmip6End))
        .filter(ee.Filter.eq('model',    cmip6Model))
        .filter(ee.Filter.eq('scenario', cmip6Scenario))
        .filterBounds(aoi);

      var c6Bands = cmip6IC.first().bandNames();

      var c6T = ee.Image(ee.Algorithms.If(c6Bands.contains('tasmax'),
        cmip6IC.select('tasmax').mean().rename('tasmax'),
        ee.Image.constant(300).rename('tasmax').clip(aoi)));

      var c6RH = ee.Image(ee.Algorithms.If(c6Bands.contains('hurs'),
        cmip6IC.select('hurs').mean().rename('hurs'),
        ee.Image.constant(55).rename('hurs').clip(aoi)));

      var c6Wind = ee.Image(ee.Algorithms.If(c6Bands.contains('sfcWind'),
        cmip6IC.select('sfcWind').mean().rename('sfcWind'),
        ee.Image.constant(3).rename('sfcWind').clip(aoi)));

      var c6Pr = ee.Image(ee.Algorithms.If(c6Bands.contains('pr'),
        cmip6IC.select('pr').mean().rename('pr'),
        ee.Image.constant(2e-5).rename('pr').clip(aoi)));

      var tZc6  = c6T.unitScale(273.15+5, 273.15+50).clamp(0,1);
      var rhZc6 = ee.Image(1).subtract(c6RH.unitScale(10, 95).clamp(0,1));
      var wZc6  = c6Wind.unitScale(0, 20).clamp(0,1);
      var dZc6  = ee.Image(1).subtract(c6Pr.unitScale(0, 5e-4).clamp(0,1));

      var hazardCmip6 = tZc6.multiply(0.35)
        .add(rhZc6.multiply(0.30))
        .add(wZc6.multiply(0.20))
        .add(dZc6.multiply(0.15))
        .rename('hazard_index_raw');

      cmip6IC.size().evaluate(function(n){
        var label = 'CMIP6 long-term (' + cmip6Model + ' / ' + cmip6Scenario + ' / ' + cmip6Year + ')';
        if (!n || n === 0) {
          print('No CMIP6 images found for model=' + cmip6Model + ', scenario=' + cmip6Scenario + ', year=' + cmip6Year + ' - using neutral hazard.');
          finalizeHazard(ee.Image.constant(0.5).clip(aoi).rename('hazard_index_raw'), label + ' [no data - check model/scenario/year]');
        } else {
          print('CMIP6 images available:', n, '| Model:', cmip6Model, '| Scenario:', cmip6Scenario, '| Year:', cmip6Year);
          finalizeHazard(hazardCmip6, label);
        }
      });
    }
  }

  // ============================================================
  // ====================== PRIORS (ENSO) =======================
  // ============================================================

  // v2.5: ENSO fire mask capped at an as-of date. The live run caps at
  // "now" (identical to before); verification caps at the anchor, so the
  // prior cannot see the fires it is about to be scored on.
  function ensoRangesAsOf(endMillis) {
    var d = new Date(endMillis);
    var yEnd = d.getUTCFullYear();
    var mEnd = d.getUTCMonth() + 1;
    var dEnd = d.getUTCDate();
    function pad2(n){ return n < 10 ? '0' + n : '' + n; }
    var capStr = yEnd + '-' + pad2(mEnd) + '-' + pad2(dEnd);
    var out = [];
    for (var i = 0; i < ensoRanges.length; i++) {
      var r = ensoRanges[i];
      if (r.year <  yEnd) { out.push(r); }
      else if (r.year === yEnd) {
        // v3.3 FIX: a Jan-1 anchor caps the current year's range at its own
        // start, producing filterDate('2026-01-01','2026-01-01'). GEE rejects
        // a zero-width range ("Empty date ranges not supported") and the whole
        // anchor dies. That killed EVERY Jan-1 anchor -- i.e. precisely the
        // Bogota / Sabana dry season. Drop the degenerate year instead: the
        // prior simply uses history up to the end of the previous year, which
        // is what an as-of-Jan-1 prior should contain anyway.
        if (capStr > r.start) {
          out.push({start: r.start, end: capStr, year: r.year});
        }
      }
      // r.year > yEnd: entirely in the future relative to the as-of date
    }
    return out;
  }

  // Density prior built from history ending at endMillis. Cached per day so
  // the live prior and the verification prior coexist without recompute.
  var _priorAsOfCache = {};
  function fireDensityPriorAsOf(endMillis) {
    var key = String(Math.floor(endMillis / 86400000));
    if (_priorAsOfCache[key]) return _priorAsOfCache[key];

    // v5.0 THE PRIOR FIX. fireDensityProb() reprojects to 6 km and
    // rescalePrior() takes its percentiles at 6 km. Those scales are tuned for
    // a FIRMS point cloud spread across a country. Bogota's fires have a MEDIAN
    // AREA OF 1.72 HECTARES: push one through a 6 km reduceResolution and it
    // ceases to exist. The ground prior was therefore arriving as a constant,
    // and the v4.9 detector measured exactly that: spatial sd = 5.6e-8.
    // A fire record this fine needs its own density estimator, at its own scale.
    if (settings.useGroundFireHistory === true) {
      var gAsOfP = groundFires().filterBounds(aoi)
        .filter(ee.Filter.lt('event_ms', endMillis));
      var gPrior = ee.Image(0).byte().paint(gAsOfP, 1).gt(0).unmask(0)
        .reproject({crs: fineCrs, scale: 100})
        // 2 km neighbourhood: fires recur NEAR past fires, not on top of them.
        // The same gully burns; rarely the same hectare.
        .focal_mean({radius: 2000, units: 'meters'})
        .rename('p_ground_density');
      var gP = gPrior.reduceRegion({
        reducer: ee.Reducer.percentile([50, 98]), geometry: aoi,
        scale: 200, maxPixels: 1e13, bestEffort: true, tileScale: 16});
      var gLo = ee.Number(ee.Algorithms.If(gP.get('p_ground_density_p50'),
        gP.get('p_ground_density_p50'), 0));
      var gHi = ee.Number(ee.Algorithms.If(gP.get('p_ground_density_p98'),
        gP.get('p_ground_density_p98'), 0.01));
      var gOut = gPrior.unitScale(gLo, gHi.max(gLo.add(1e-6))).clamp(0, 1)
        .multiply(CFG.priorCeilP - CFG.priorFloorP).add(CFG.priorFloorP)
        .rename('p_fire_density_asof')
        .reproject({crs: fineCrs, scale: Math.min(fineScale, 500)});
      _priorAsOfCache[key] = gOut;
      return gOut;
    }

    var maskAsOf;
    if (false) {
      // v4.4: ground-truth recurrence, hindcast-safe: only fires that had
      // ALREADY happened by the anchor enter the prior.
      var gAsOf = groundFires().filterBounds(aoi)
        .filter(ee.Filter.lt('event_ms', endMillis));
      maskAsOf = ee.Image(0).byte().paint(gAsOf, 1).gt(0).unmask(0)
        .reproject({crs: fineCrs, scale: Math.min(fineScale, 100)})
        .rename('fire');
    } else {
      maskAsOf = viirsFireMaskEnso(ensoRangesAsOf(endMillis), aoi);
    }
    var dens = fireDensityProb(maskAsOf, aoi);
    _priorAsOfCache[key] = rescalePrior(dens, aoi, 'p_fire_density_asof');
    return _priorAsOfCache[key];
  }

  // v3.8: DEEP-ARCHIVE STRUCTURAL PRIOR.
  // The ENSO-windowed mask uses 2019-2025 only. In a fire-sparse AOI (the
  // Sabana de Bogota returned 24-41 event points in seven years) that is not
  // enough to build a structural layer from. When the ENSO-filtered record is
  // thin, fall back to the full 2001-present FIRMS + MCD64A1 archive, and
  // optionally add Sentinel-2 burn scars, which see the small paramo fires the
  // 1 km sensors structurally cannot.
  //
  // NOTE the honest limit: more YEARS of a 1 km sensor does not lower the
  // DETECTION FLOOR of a 1 km sensor. The deep archive helps because it is
  // more data, not because it sees smaller fires. Only Sentinel-2 does that.
  function fireHistoryStructural() {
    var deepOn = (settings.useDeepFireArchive !== false);
    var scarsOn = (settings.useS2BurnScars === true);
    var groundOn = (settings.useGroundFireHistory === true);

    // v4.4 GROUND-TRUTH PRIOR. The satellite prior scored AUC 0.500 +/- 0.000
    // here: exactly chance, with ZERO variance, the signature of a constant
    // image. It is constant because FIRMS detected 2 of 234 recorded fires in
    // seventeen years. A recurrence prior cannot be built from a record that
    // does not exist. The record exists; it is held by the Bomberos.
    var base = groundOn
      ? (function() {
          var g = groundFires().filterBounds(aoi);
          print('[FIRE RECORD] structural prior from GROUND TRUTH: UAECOB ' +
                'burned-area polygons. FIRMS saw 2 of 234 of these fires; ' +
                'the satellite prior was a constant image, which is why it ' +
                'scored exactly 0.500 +/- 0.000.');
          return ee.Image(0).byte().paint(g, 1).gt(0).unmask(0)
            .reproject({crs: fineCrs, scale: Math.min(fineScale, 100)})
            .rename('fire');
        })()
      : (deepOn
          ? v2FireHistoryDeep(aoi, Date.now(), {startYear: 2001})
          : viirsFireMaskEnso(ensoRanges, aoi));
    if (scarsOn && groundOn) {
      // v5.7: refuse the union. The ground record is attended, measured,
      // 1:2000 truth. The scar layer, on its own measured evidence, detects the
      // agricultural calendar and bare rock. max()-ing them together dilutes a
      // verified record with a falsified one, and it is why the event count
      // jumped from 3 to 51 in the last run. Scars remain available where NO
      // ground record exists; here they are noise.
      print('[FIRE RECORD] S2 scars requested but IGNORED: the ground record ' +
            'is active, and unioning a verified record with a label source ' +
            'that measurably detects harvest and rock would dilute it. ' +
            'Scars are for regions with no fire brigade record.');
    } else if (scarsOn) {
      var sc = v2BurnScarsS2(aoi, {
        startYear: 2019, endYear: 2025,
        seasonStartMonth: settings.drySeasonStartMonth || 12,
        seasonMonths: settings.drySeasonMonths || 4,
        scale: Math.max(fineScale, 20)
      });
      base = base.max(sc.gt(0));
      Map.addLayer(sc.selfMask(), {palette: ['7b1fa2']},
        'Sentinel-2 burn scars (20 m, sees what FIRMS misses)', false, 0.85);
      print('[FIRE RECORD] Sentinel-2 dNBR burn scars ON. These detect small ' +
            'scars (paramo, Cerros) that a 1 km active-fire sensor never ' +
            'registered. This is the only layer here that lowers the ' +
            'detection floor; a longer FIRMS archive does not.');
    }
    // v4.8: only announce the deep archive when it is ACTUALLY the prior. This
    // printed unconditionally, so the console claimed two different priors in
    // the same run and I told you to ignore one of them. Better to not lie.
    if (deepOn && !groundOn) {
      print('[FIRE RECORD] structural prior from the DEEP archive: FIRMS + ' +
            'MCD64A1, 2001-present (was 2019-2025 only).');
    }
    return base;
  }

  var fireMaskHist = fireHistoryStructural();
  var firePoints   = fireEventPointsFromMask(fireMaskHist, aoi);

  print('ENSO phase:', ensoPhase, '| Years:', ensoYearsLabel);
  print('Fire event points (ENSO-filtered):', firePoints.size());

  // ============================================================
  // PRIOR CACHE (opt-in). Recomputing the fire-density + embedding priors
  // is the slow part of a run, and Earth Engine keeps no cache between
  // runs. The only real speed-up on a repeat run with IDENTICAL prior
  // params is to persist the fused prior to an asset and read it back.
  //   First run : settings.priorCache = {mode:'save', asset:'users/<you>/capybara_prior_<tag>'}
  //   Repeat run: settings.priorCache = {mode:'load', asset: <same>}
  // 'load' skips the prior recompute; if the asset is missing it falls
  // back to recompute and warns (never a silent wrong answer). 'off'
  // (default) preserves original behavior exactly.
  var PRIOR_CACHE = settings.priorCache || {mode:'off', asset:null};
  var _usePriorCache = (PRIOR_CACHE.mode === 'load' && !!PRIOR_CACHE.asset);
  var _priorCached = _usePriorCache
    ? ee.Image(PRIOR_CACHE.asset).rename('p_prior')
    : null;
  if (_usePriorCache) print('PRIOR_CACHE: loading fused prior from',
    PRIOR_CACHE.asset, '(skips fire-density + embedding recompute).');

  var pFireDens = ee.Image.constant(0.5).rename('p_fire_density').clip(aoi);
  var pFireEmb  = ee.Image.constant(0.5).rename('p_fire_emb').clip(aoi);

  // Fire density is now computed in BOTH simple and Bayesian modes:
  // - Bayesian uses the rescaled [0.20, 0.80] version as a prior.
  // - Simple uses the RAW [0, 1] version (heavily skewed toward fire hotspots)
  //   as the multiplicative damping in the legacy env-impact x fire-density flow.
  var pFireDensRaw = ee.Image.constant(0.5).rename('p_fire_density_raw').clip(aoi);
  if ((STAGE.computeFireDensity || IS_SIMPLE) && !_usePriorCache) {
    if (settings.useGroundFireHistory === true) {
      // v5.1: THE LIVE PRIOR, AT THE RECORD'S OWN SCALE. v5.0 fixed this in
      // the verification path and left the live map on the old 6 km pipeline,
      // which is why the posterior stayed plain even after the fix "worked".
      // fireDensityProb reprojects to 6 km; the median fire here is 1.72 ha;
      // 6 km resampling erases the record and returns a constant.
      var gLive = groundFires().filterBounds(aoi);
      var gDens = ee.Image(0).byte().paint(gLive, 1).gt(0).unmask(0)
        .reproject({crs: fineCrs, scale: 100})
        .focal_mean({radius: 2000, units: 'meters'})
        .rename('p_fire_density');
      var gPct = gDens.reduceRegion({
        reducer: ee.Reducer.percentile([50, 98]), geometry: aoi,
        scale: 200, maxPixels: 1e13, bestEffort: true, tileScale: 16});
      var gL = ee.Number(ee.Algorithms.If(gPct.get('p_fire_density_p50'),
        gPct.get('p_fire_density_p50'), 0));
      var gH = ee.Number(ee.Algorithms.If(gPct.get('p_fire_density_p98'),
        gPct.get('p_fire_density_p98'), 0.01));
      pFireDens = gDens.unitScale(gL, gH.max(gL.add(1e-6))).clamp(0, 1)
        .rename('p_fire_density')
        .reproject({crs: fineCrs, scale: Math.min(fineScale, 500)});
      pFireDensRaw = pFireDens.rename('p_fire_density_raw');
      print('[PRIOR v5.1] live prior from the GROUND record at 100 m ' +
            '(2 km neighbourhood). The old path resampled to 6 km, and a ' +
            '1.72 ha median fire does not survive 6 km resampling: that is ' +
            'why the posterior was flat.');
    } else {
      pFireDens    = fireDensityProb(fireMaskHist, aoi);
      pFireDensRaw = pFireDens.rename('p_fire_density_raw');
    }
  }
  // v2: RF classifier on the 64 AlphaEarth bands, replacing cosine-similarity
  // to a single mean event vector. The old estimator assumed fire-prone
  // landscapes form ONE cluster in embedding space; a classifier does not need
  // that assumption and learns a multimodal signature against real background.
  if (STAGE.computeEmbeddingPriors && !_usePriorCache) pFireEmb = embeddingRFPrior(firePoints, aoi, CFG.embSeed+1, CFG.embSignatureN, 'p_fire_emb');

  // TUNING: recenter raw priors inside the AOI before fusing (see rescalePrior).
  // Only applies in Bayesian mode; simple mode wants the raw skewed distribution.
  if (STAGE.computeFireDensity && !_usePriorCache &&
      settings.useGroundFireHistory !== true) {
    // v5.1: the ground prior is already percentile-stretched at 200 m.
    // rescalePrior would redo it at 6 km and flatten it all over again.
    pFireDens = rescalePrior(pFireDens, aoi, 'p_fire_density');
  }
  if (STAGE.computeEmbeddingPriors && !_usePriorCache) pFireEmb  = rescalePrior(pFireEmb,  aoi, 'p_fire_emb');

  // TUNING: weighted MEAN of logits, not weighted SUM. The old sum used
  // weights totalling 1.65 on two views of the SAME historical record,
  // which double-counted the evidence and saturated the prior. Inactive
  // components carry weight 0 so a neutral 0.5 placeholder cannot dilute
  // an active prior.
  var wEmbFire  = STAGE.computeEmbeddingPriors ? CFG.wPriorFireEmb  : 0;
  var wDensFire = STAGE.computeFireDensity     ? CFG.wPriorFireDens : 0;
  var wSumFire  = Math.max(wEmbFire + wDensFire, 1e-6);
  var priorLogitRaw = logit(clampProb(pFireEmb)).multiply(wEmbFire)
    .add(logit(clampProb(pFireDens)).multiply(wDensFire))
    .divide(wSumFire);
  var pPriorRaw = sigmoid(priorLogitRaw.multiply(CFG.priorStrength)).rename('p_prior_raw');

  var pPriorForFusion = _usePriorCache ? _priorCached.rename('p_prior')
                                       : pPriorRaw.rename('p_prior');
  if (STAGE.computeCalibration) {
    var presenceMask = buildPresenceMaskFromPoints(firePoints, aoi, CFG.posBufferMeters);
    var calib = naiveCalibratePrior(pPriorRaw, presenceMask, aoi);
    pPriorForFusion = calib.p_prior_blended.rename('p_prior');
  }

  // ============================================================
  // =========== KICK OFF HAZARD BUILD -> THEN FUSE =============
  // ============================================================

  // PRIOR_CACHE save: persist the fused prior so a later 'load' run skips
  // the expensive recompute. This queues an export in the Tasks tab; run
  // it once, then switch settings.priorCache.mode to 'load'.
  if (PRIOR_CACHE.mode === 'save' && PRIOR_CACHE.asset && !_usePriorCache) {
    Export.image.toAsset({
      image: pPriorForFusion.clip(aoi),
      description: 'capybara_prior_cache',
      assetId: PRIOR_CACHE.asset,
      scale: (CFG.priorCacheScale || 500),
      region: aoi, maxPixels: 1e13
    });
    print('PRIOR_CACHE: saving fused prior to', PRIOR_CACHE.asset,
          '-- run the export task, then re-run with mode:"load".');
  }

  buildForecastHazard(function(hazardFine, pLike, forecastLabel) {

    print('Forecast hazard ready:', forecastLabel);

    // ---- POSTERIOR ----
    // Two fusion modes:
    //
    // 'intersection' (DEFAULT): weighted GEOMETRIC MEAN of prior and
    //   likelihood, final = pPrior^wP x pLike^wL. This is a soft AND: the
    //   posterior is high ONLY where the place is susceptible (history /
    //   embeddings) AND current conditions are dry. The additive log-odds
    //   fusion saturates wherever EITHER side is strong, which produced the
    //   huge persistent red blobs over the historic hotspots (La Guajira,
    //   Llanos) and clipped away the fine dryness texture. The geometric mean
    //   cannot saturate that way, and the texture multiplies through to the
    //   output. Weights follow the prior-balance preset:
    //   wL = hazardWeight / (hazardWeight + priorStrength).
    //
    // 'bayesian' (legacy): sigmoid(logit(clamped prior) + hW x logit(pLike)).
    var finalThreatFine = ee.Image.constant(0.5).rename('final_threat').clip(aoi);
    var rfOut = null;   // v2: kept in scope so verification can score p_ml

    if (IS_ML_RF && settings.verifyLabelSource === 'uaecob') {
      // v4.6.1: the model-class 'ml_rf' trains on FIRMS labels over all of
      // Colombia. In THIS district we have measured FIRMS at 2 of 234 fires:
      // training a classifier on those labels here means training on noise,
      // and the country-scale feature stack also exceeds the interactive
      // memory limit (which is exactly what just happened). The ground-truth
      // RF (checkbox below the detection study) is the ML model for Bogota.
      // Refuse loudly instead of failing obscurely.
      print('[ML-RF] BLOCKED for this configuration: the ml_rf model class ' +
            'trains on FIRMS, which this run has measured at 2 of 234 fires ' +
            'here (under 1%). Set model class back to bayes_fast; the "ML: ' +
            'Random Forest on the GROUND record" checkbox trains on the fire ' +
            'brigade record instead and appears as ml_rf_ground in the ' +
            'verification panel.');
      Map.add(ui.Panel({style: {position: 'top-center', padding: '10px',
        backgroundColor: 'rgba(255,243,224,0.97)', border: '2px solid #e65100',
        width: '520px'}, widgets: [
        ui.Label('ml_rf is the wrong ML model for Bogota',
          {fontSize: '13px', fontWeight: 'bold', color: '#e65100', margin: '0'}),
        ui.Label('It trains on satellite fire detections, and this run has ' +
          'measured those at 2 of 234 real fires here (under 1%). Switch the ' +
          'model class back to bayes_fast; the ground-truth Random Forest ' +
          '(trained on the UAECOB record) runs from its own checkbox and ' +
          'appears as ml_rf_ground in the verification panel.',
          {fontSize: '11px', color: '#5d4037', margin: '4px 0 0 0'})]}));
      return;
    }

    if (IS_ML_RF) {
      // ============================================================
      // ============== v2: LEARNED FUSION (RANDOM FOREST) ==========
      // ============================================================
      // Trains on hindcast-safe pairs: features as of anchor date t,
      // label = FIRMS fire in (t, t+21d]. The weights that the Bayesian
      // path sets by hand (priorStrength, hazardWeight, drynessGain) are
      // here learned from the fire record instead. The output is naturally
      // SPARSE -- near zero almost everywhere, spiking only where the
      // feature combination has actually preceded fire -- which is the
      // granular, prioritizable character of the legacy flow, but with a
      // skill number attached.
      // v2.1: train on a region with enough fire history to learn from.
      // Buffers and sub-regions train NATIONALLY and apply locally; a
      // whole-country run trains on itself.
      var rfTrainRegion = aoi;
      var rfSampleScale = RF_CFG.sampleScale;
      var rfTrainsNational =
        (settings.aoiMode !== 'country') ||
        (settings.adminRegion && settings.adminRegion !== ALL_REGIONS_LABEL);
      if (rfTrainsNational) {
        rfTrainRegion = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0')
          .filter(ee.Filter.eq('ADM0_NAME', countryName)).geometry();
        rfSampleScale = Math.max(RF_CFG.sampleScale, 3000);
        print('[ML-RF] AOI is a buffer/sub-region: training on all of ' +
              countryName + ' at ' + rfSampleScale + ' m, applying to the AOI.');
      }
      print('[ML-RF] training random forest on hindcast-safe samples...');
      // v5.9 (Bogota lesson T4): THE DETECTION-LIMIT GATE. This model class
      // trains on FIRMS labels. Bogota measured FIRMS at 2 of 234 attended
      // fires: in a small-fire landscape the forest would train on the few
      // fires big enough to be seen, plus agricultural burns, and the model
      // would be graded against a nearly empty register. Count detections
      // first; below the floor, say so in words that name the consequence.
      ee.ImageCollection('FIRMS').filterDate('2019-01-01', '2025-01-01')
        .filterBounds(aoi).select('T21').max().gt(0).selfMask()
        .reduceRegion({reducer: ee.Reducer.count(), geometry: aoi,
          scale: 2000, maxPixels: 1e13, bestEffort: true, tileScale: 4})
        .evaluate(function(d) {
          var n = (d && d.T21) ? d.T21 : 0;
          if (n < 200) {
            print('[ML-RF] DETECTION-LIMIT WARNING: only ' + n + ' FIRMS ' +
              'detection pixels in this AOI across 6 years. Bogota measured ' +
              'FIRMS at 2 of 234 real fires in exactly this situation. A ' +
              'forest trained on these labels learns the few fires large ' +
              'enough to be seen plus the agricultural calendar, and its ' +
              'verification is against a nearly empty register. If a ground ' +
              'fire record exists for this region, use it (profile: bogota ' +
              'shows the pattern). If none exists, treat every number this ' +
              'model class produces here as a statement about the sensor.');
          }
        });

      rfOut = trainAndApplyFireRF(aoi, {
        useEmbeddings: (settings.useEmbeddingPriors !== false) && (SIZE_TIER === 0),
        trainRegion: rfTrainRegion,
        sampleScale: rfSampleScale
      });
      if (rfOut === null) {
        // v5.9: the hindcast rule can skip the forest entirely. Fall back to
        // the Bayesian posterior rather than crashing, and say so.
        print('[ML-RF] forest skipped (hindcast rule); falling back to the ' +
              'Bayesian posterior for this run.');
      }
      finalThreatFine = (rfOut === null ? finalThreatFine : rfOut.p_ml)
        .reproject({crs: fineCrs, scale: fineScale})
        .rename('final_threat');

      // Fuel mask still applies (suppresses urban / rock / water / ice).
      if (CFG.useFuelMask) {
        finalThreatFine = finalThreatFine.multiply(fuelMask())
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('final_threat');
      }

      // Priority bands: the object triage actually consumes. A ranked
      // "top N%" mask is decision-ready in a way a probability field is not,
      // and it is immune to the base-rate distortion from stratified
      // training (ranking is preserved; absolute probabilities are not).
      // v2.7: rank the classifier output on a coarse stats grid. The priority
      // bands were re-walking the whole RF graph at display resolution.
      var prio = toPriorityBands(finalThreatFine, aoi, Math.max(CFG.statsScale, 5000));
      Map.addLayer(prio.select('top1').selfMask(), {palette: ['ff00ff']},
        'Priority: top 1% pixels [ML]', false, 0.95);
      Map.addLayer(prio.select('top5').selfMask(), {palette: ['ff5aa5']},
        'Priority: top 5% pixels [ML]', true, 0.9);
      Map.addLayer(prio.select('top10').selfMask(), {palette: ['ffb3d1']},
        'Priority: top 10% pixels [ML]', false, 0.8);
      print('[ML-RF] NOTE: stratified training inflates absolute probabilities. ' +
            'Rankings (and the priority bands) are trustworthy; read the exposure ' +
            'percentages as relative, not absolute, in this mode.');

    } else if (IS_SIMPLE) {
      // ============================================================
      // ============== SIMPLE = LITERAL LEGACY FLOW ================
      // ============================================================
      // Simple mode IS the legacy multiplicative flow now -- the analyst
      // specifically asked for this character (granular per-pixel hotspots
      // that let a decision-maker prioritize specific places). The legacy
      // factor is computed by legacyRiskFactor() above using the literal
      // PML/V2 GPP windows, SMAP wetness sums, GFS temperature trend, and
      // FIRMS T21 historical fires, all multiplied together -- exactly
      // matching legacy/wildfire/firerisk-legacy-pointing.js.
      // ============================================================
      print('[SIMPLE/LEGACY] Using literal legacy multiplicative flow as final_threat...');
      finalThreatFine = legacyRiskFactor().rename('final_threat');

      // Burnable-fuel mask still applies if enabled (suppresses
      // urban / rock / water / ice false-positives even in legacy mode).
      if (CFG.useFuelMask) {
        finalThreatFine = finalThreatFine.multiply(fuelMask())
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('final_threat');
      }
      print('[SIMPLE/LEGACY] final_threat = literal legacy (PML GPP_anom x SMAP_sum + GFS_dT/100) x FIRMS T21 density, p10-p99 stretched.');

    } else if (STAGE.computePosterior) {
      // ============================================================
      // ===== v3.8: THE TWO LAYERS, SHOWN SEPARATELY ===============
      // ============================================================
      // For a policy audience these answer different questions, go to
      // different people, and move on different timescales. Fusing them into a
      // single number hides which question is being answered. So publish both.
      //
      //   A. STRUCTURAL   = where fire happens at all. Fire record (deep) x
      //                     fuel load x ignition pressure. Changes yearly.
      //                     The PLANNING layer: firebreaks, brigades, land use.
      //   B. CONDITIONS   = how unusual things are right now, per pixel,
      //                     against that pixel's own climatology. Changes
      //                     daily. The ALERT layer: readiness, patrols.
      if (settings.showAB === true) {
        var A_struct = clampPriorProb(pPriorForFusion);
        if (CFG.useFuelLoad) {
          A_struct = A_struct.multiply(
            fuelLoad().multiply(1 - CFG.fuelLoadFloor).add(CFG.fuelLoadFloor));
        }
        if (settings.abIncludeIgnition !== false) {
          // Ignition pressure belongs in the STRUCTURAL layer wherever fire is
          // anthropogenic, which around Bogota it overwhelmingly is. Weighted,
          // not dominant, because it is a proxy for opportunity, not intent.
          var ignA = wfIgnitionPressure(aoi, Date.now(), {
            fineCrs: fineCrs, fineScale: fineScale
          });
          A_struct = A_struct.pow(0.7).multiply(clampProb(ignA).pow(0.3));
        }
        A_struct = A_struct.rename('structural')
          .reproject({crs: fineCrs, scale: fineScale});

        var B_cond = wfWeatherAnomalyAsOf(ee.Date(Date.now()), aoi, {
          outScale: Math.max(fineScale, 1000),
          statsScale: Math.max(CFG.statsScale, 5000)
        }).rename('conditions');

        Map.addLayer(terrainShade(A_struct.clip(aoi),
          {min: 0, max: 1, palette: ['f7f7f7', 'fdd49e', 'fc8d59', '7f0000']}, aoi), {},
          'A. STRUCTURAL: where fires happen (record + fuel + ignition)', true, 0.8);
        Map.addLayer(B_cond.clip(aoi),
          {min: 0, max: 1, palette: ['2166ac', 'f7f7f7', 'b2182b']},
          '4. Conditions field (near-uniform: read the DIAL, not this)', false, 0.75);

        // v4.5: THE CONDITIONS DIAL. Report B as a single district-wide number
        // plus its spatial spread. If the spread is small, the map carries no
        // spatial information and should not be read as one.
        var bStats = B_cond.reduceRegion({
          reducer: ee.Reducer.mean().combine({
            reducer2: ee.Reducer.stdDev(), sharedInputs: true}),
          geometry: aoi, scale: Math.max(CFG.statsScale, 2000),
          maxPixels: 1e13, bestEffort: true, tileScale: 16
        });

        var dial = ui.Panel({style: {
          position: 'top-left', padding: '10px', width: '380px'}});
        dial.add(ui.Label('B. CURRENT CONDITIONS (district-wide)',
          {fontSize: '13px', fontWeight: 'bold', margin: '0'}));
        var dialVal = ui.Label('measuring...',
          {fontSize: '22px', fontWeight: 'bold', margin: '6px 0 2px 0'});
        dial.add(dialVal);
        var dialNote = ui.Label('', {fontSize: '10px', color: '#666', margin: '0'});
        dial.add(dialNote);
        Map.add(dial);

        bStats.evaluate(function(d, e5) {
          if (e5 || !d) { dialVal.setValue('unavailable'); return; }
          var mu = d.conditions_mean, sd = d.conditions_stdDev;
          var level = (mu === null || mu === undefined) ? 'n/a'
                    : mu > 0.8 ? 'EXTREME' : mu > 0.65 ? 'HIGH'
                    : mu > 0.45 ? 'NORMAL' : 'LOW';
          dialVal.setValue(level + ((mu === null || mu === undefined)
                    ? '   (no fire data in AOI)' : '   ' + mu.toFixed(2)));
          dialVal.style().set('color',
            mu > 0.8 ? '#a02020' : mu > 0.65 ? '#d95f02' :
            mu > 0.45 ? '#666666' : '#1a7a1a');
          dialNote.setValue(
            'Spatial spread across the district: ' + sd.toFixed(3) + '. ' +
            (sd < 0.08
              ? 'Effectively UNIFORM. This layer is a number, not a map: the ' +
                'weather anomaly barely varies over 30 km, which is exactly why ' +
                'its spatial AUC sits at chance while its timing signal does ' +
                'not. Weather says WHEN the district is dangerous. It does not ' +
                'say WHERE. Use layer A for where.'
              : 'There is real spatial structure here; the map is worth reading.'));
          print('[B] district conditions = ' + mu.toFixed(3) +
                ' (' + level + ') | spatial sd = ' + sd.toFixed(3) +
                (sd < 0.08 ? ' -> uniform: read the dial, not the map.' : ''));
        });

        print('[A/B] A = structural (where fire happens: slow, planning). ' +
              'B = current conditions (how unusual today is: daily, alerting). ' +
              'B is near-uniform across a district and is reported as a DIAL, ' +
              'not as a map. Reading it as a map invites you to see spatial ' +
              'structure that is not there, and to see danger everywhere ' +
              'because the whole field is high at once.');
      }

      if (FUSION_MODE === 'sxd') {
        // ============================================================
        // ===== v3.5: S x D (SUSCEPTIBILITY x WEATHER ANOMALY) =======
        // ============================================================
        // S = where fire is possible (fire history + fuel). Spatial, slow.
        // D = how unusual conditions are FOR EACH PIXEL right now. The
        //     anomaly, not the absolute: "hotter and drier than THIS pixel
        //     normally is in mid-July", which is comparable across elevation.
        //     Absolute temperature is not: in Iberia the hot lowlands are
        //     farmland and the fires burn in cooler forested uplands, so an
        //     absolute-weather term ranks fire backwards (measured AUC 0.35).
        var anomNow = wfWeatherAnomalyAsOf(ee.Date(Date.now()), aoi, {
          outScale: Math.max(fineScale, 1000),
          statsScale: Math.max(CFG.statsScale, 5000)
        });
        var loadNow = CFG.useFuelLoad
          ? fuelLoad().multiply(1 - CFG.fuelLoadFloor).add(CFG.fuelLoadFloor)
          : ee.Image(1);
        // ---- v4.7: THE DIAL RESULT, WRITTEN INTO THE ARCHITECTURE --------
        // We MEASURED the weather anomaly's spatial standard deviation across
        // this district: 0.060. To three decimals it is a CONSTANT. Multiplying
        // a map by a constant changes no ranks, adds no information, and
        // saturates the display: which is precisely why every version of this
        // map has come out red.
        //
        // But "the weather is uniform" does not mean "dryness is uniform". A
        // north slope and a south slope in the Cerros, at the same hour under
        // the same airmass, hold very different amounts of water. That
        // difference is spatial, physical, and directly observable.
        //
        // So split D along the seam the measurement already cut:
        //   D_time  = the weather anomaly. Uniform. A SCALAR: the dial. It says
        //             WHEN the district is dangerous and touches no rank.
        //   D_space = observed fuel moisture (S2 NDWI), slope-aspect insolation,
        //             fuel load. This VARIES. It is what the MAP is made of.
        // Weather says when. The landscape says where. That is the verification
        // result, and now it is the architecture.

        // Observed fuel moisture: low NDWI = the vegetation itself is dry, here,
        // now. A measurement of the fuel, not an inference from the airmass.
        var s2dry = (function() {
          var ic = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
            .filterBounds(aoi)
            .filterDate(ee.Date(Date.now()).advance(-60, 'day'),
                        ee.Date(Date.now()))
            .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));
          var ndwi = ee.Image(ee.Algorithms.If(ic.size().gt(0),
            ic.map(function(im) {
              var scl = im.select('SCL');
              var ok = scl.neq(3).and(scl.neq(8)).and(scl.neq(9))
                .and(scl.neq(10)).and(scl.neq(11));
              return im.updateMask(ok).normalizedDifference(['B8', 'B11'])
                .rename('ndwi');
            }).median(),
            ee.Image.constant(0).rename('ndwi')));
          var mm = ndwi.reduceRegion({
            reducer: ee.Reducer.percentile([5, 95]), geometry: aoi,
            scale: Math.max(fineScale, 200), maxPixels: 1e13,
            bestEffort: true, tileScale: 16});
          var lo = ee.Number(ee.Algorithms.If(mm.get('ndwi_p5'),
            mm.get('ndwi_p5'), -0.2));
          var hi = ee.Number(ee.Algorithms.If(mm.get('ndwi_p95'),
            mm.get('ndwi_p95'), 0.6));
          return ee.Image(1).subtract(
            ndwi.unmask(0).subtract(lo).divide(hi.subtract(lo).max(0.01))
              .clamp(0, 1)).rename('dryness');
        })();

        // Slope-aspect insolation: in the Cerros the equator-facing slopes cure
        // their fuel weeks before the shaded ones. Same airmass, different fire.
        var terr47 = ee.Terrain.products(ee.Image('USGS/SRTMGL1_003').clip(aoi));
        var aspRad47 = terr47.select('aspect').multiply(Math.PI / 180);
        var slopeF47 = terr47.select('slope').divide(45).clamp(0, 1);
        var southness = aspRad47.cos().multiply(-1).add(1).divide(2);
        var insol = southness.multiply(slopeF47).multiply(0.5).add(0.5)
          .rename('insolation');

        var dSpace = clampProb(
          s2dry.multiply(0.45)
            .add(insol.multiply(0.20))
            .add(loadNow.multiply(0.35)));

        var dTimeScalar = anomNow.reduceRegion({
          reducer: ee.Reducer.mean(), geometry: aoi,
          scale: Math.max(CFG.statsScale, 2000), maxPixels: 1e13,
          bestEffort: true, tileScale: 16}).values().get(0);
        var dTime = ee.Image.constant(ee.Number(ee.Algorithms.If(
          dTimeScalar, dTimeScalar, 0.5)));

        print('[FUSION v4.7] D is split in two. The weather anomaly measured a ' +
              'spatial sd of 0.06 across this district, so it is a CONSTANT: ' +
              'applied as a district-wide scalar (the dial), it changes no ' +
              'ranks. The MAP is built from what actually varies: observed ' +
              'fuel moisture (S2 NDWI), slope-aspect insolation, and fuel load.');

        Map.addLayer(s2dry.clip(aoi),
          {min: 0, max: 1, palette: ['1a9850', 'ffffbf', 'd73027']},
          '3. Fuel dryness, observed (S2 NDWI, 60 d)', false, 0.8);

        var dTerm = clampProb(dSpace.multiply(dTime.multiply(0.5).add(0.5)));
        finalThreatFine = clampPriorProb(pPriorForFusion).pow(0.6)
          .multiply(dTerm.pow(0.4))
          .rename('final_threat')
          .reproject({crs: fineCrs, scale: fineScale});
        Map.addLayer(anomNow.clip(aoi),
          {min: 0, max: 1, palette: ['1a9850', 'ffffbf', 'd73027']},
          'Weather ANOMALY (vs each pixel\'s own climatology)', false, 0.8);
        print('[FUSION] S x D: final = p_prior^0.60 x (weather_anomaly x fuel_load)^0.40. ' +
              'Verified in Portugal: this scores 0.757 where the absolute-weather ' +
              'fusion scored 0.373 (inverted).');

      } else if (FUSION_MODE === 'intersection') {
        var wLike  = CFG.hazardWeight / (CFG.hazardWeight + CFG.priorStrength);
        var wPrior = 1 - wLike;
        finalThreatFine = clampPriorProb(pPriorForFusion).pow(wPrior)
          .multiply(clampProb(pLike).pow(wLike))
          .rename('final_threat')
          .reproject({crs: fineCrs, scale: fineScale});
        print('[FUSION] intersection (AND): final = p_prior^' + wPrior.toFixed(2) +
              ' x p_like^' + wLike.toFixed(2));
      } else {
        var postLogit = logit(clampPriorProb(pPriorForFusion))
          .add(logit(pLike).multiply(CFG.hazardWeight));
        finalThreatFine = sigmoid(postLogit).rename('final_threat')
          .reproject({crs: fineCrs, scale: fineScale});
        print('[FUSION] bayesian log-odds (legacy).');
      }

      // ============================================================
      // ====== GRANULAR FIRE-HISTORY SHARPENING (Bayesian only) ====
      // ============================================================
      // The smooth Bayesian posterior is statistically calibrated but
      // hard to act on -- a decision-maker can't easily pick the highest-
      // priority pixels out of a uniform red blob. The legacy multiplicative
      // flow produces granular per-pixel hotspots because the unrescaled
      // fire-density layer is heavily skewed: most pixels are near zero,
      // a few historic-hotspot pixels carry the bright values.
      //
      // This step adds that legacy character to the Bayesian path WITHOUT
      // discarding calibration: multiply the posterior by a blend of the
      // raw fire density and a constant floor.
      //
      //   factor   = pFireDensRaw * strength + (1 - strength)
      //   posterior = posterior * factor
      //
      // At strength 1.0: full multiplicative collapse, factor = pFireDensRaw.
      //                  Pixels with no historic fires get zero. Pure legacy.
      // At strength 0.0: factor = 1.0 everywhere. No effect, smooth posterior.
      // At strength 0.7 (default): no-history pixels keep 30% of their
      //                  posterior value while historic-hotspot pixels keep
      //                  the full posterior. Result: granular and prioritizable
      //                  while still showing forecast-driven risk in low-history
      //                  areas (just at reduced amplitude).
      // ============================================================
      // Legacy sharpening is ENSEMBLE-mode only. bayes_fast skips this
      // step entirely -> smooth posterior, fast tile render, ideal for
      // country-wide overviews where granularity isn't worth the latency.
      var sharpenStrength = (settings.sharpenStrength !== undefined) ?
        settings.sharpenStrength : 0.7;
      if (IS_ENSEMBLE && sharpenStrength > 0) {
        // The sharpening factor is the LEGACY multiplicative output
        // (PML GPP anomaly x SMAP wetness + GFS temp x FIRMS density),
        // p10-p99 stretched to [0, 1]. Bayes identifies the sections
        // where risk could happen; the legacy multiplicative collapse
        // then identifies which SPECIFIC pixels within those sections
        // deserve attention -- the two-stage refinement.
        var sharpenFloor   = 1 - sharpenStrength;
        var legacyFactor   = legacyRiskFactor();
        var sharpenFactor  = legacyFactor.multiply(sharpenStrength)
          .add(ee.Image.constant(sharpenFloor));
        finalThreatFine = finalThreatFine.multiply(sharpenFactor)
          .reproject({crs: fineCrs, scale: fineScale})
          .rename('final_threat');
        print('[ENSEMBLE] posterior x (legacy_factor x ' + sharpenStrength.toFixed(2) +
              ' + ' + sharpenFloor.toFixed(2) + '). ' +
              'Areas with no legacy signal keep ' +
              (sharpenFloor * 100).toFixed(0) + '% of the Bayesian posterior; ' +
              'pixels flagged by the legacy flow keep ~100%.');
      } else if (IS_BAYES_FAST) {
        print('[BAYES-FAST] smooth posterior, no legacy sharpening. ' +
              'Switch to Ensemble for granular per-pixel hotspots.');
      }
    }

    var ensoSuffix     = (ensoPhase !== 'all_years') ? ' [ENSO: ' + ensoPhase + ']' : '';
    var horizonSuffix  = ' [' + forecastLabel + ']';

    // When the dryness modifier is on, the posterior carries real 90-250 m
    // texture, so display it at the fine grid (capped for tile safety) instead
    // of the ~2-3 km display floor that toDisplaySafe imposes. Big/huge AOIs
    // keep the safe coarse display.
    function postDisplay(img) {
      if (CFG.useDynamicDryness && SIZE_TIER === 0) {
        return img.unmask(0).reproject({crs: fineCrs, scale: Math.max(fineScale, 250)});
      }
      return toDisplaySafe(img);
    }

    // ---- MAP LAYERS ----
    // Default visualization for the main posterior layer: terrain-shaded
    // RGB + 0.75 opacity. The shared terrainShade helper multiplies the
    // palette by SRTM hillshade so the surface follows the terrain. The
    // palette's low-end grey ('888888') renders no-threat pixels as
    // semi-transparent shaded grey across the full AOI (no masking, no
    // transparent holes). To revert to a flat solid-color render, swap
    // terrainShade(...) back to postDisplay(...) and drop the 5th
    // opacity argument.
    // v3.10: bands are computed HERE, after the fusion has actually
    // assigned finalThreatFine. Previously this block ran while
    // finalThreatFine was still the placeholder constant 0.5, so every
    // pixel compared equal against the national breakpoints and the whole
    // AOI collapsed into a single band. That was the red map.
      // ============================================================
    // ===== v3.9: PRIORITY BANDS, REFERENCED TO THE COUNTRY ======
    // ============================================================
    // The colour of a pixel now means "this is in the top N% of COLOMBIA",
    // not "this is in the top N% of the circle I drew". Without an external
    // reference, every AOI saturates: draw a buffer anywhere and the
    // within-AOI percentile stretch manufactures a full red-to-white range,
    // which is why the Bogota map came out uniformly red and the exposure
    // table claimed 75% of the population was at risk. A map that flags
    // three quarters of a city is not a risk map.
    if (settings.usePriorityBands === true) {
      var USE_AOI_REF = (settings.bandReference !== 'country');
      var refName = USE_AOI_REF ? 'this area' : countryName;
      var refGeom = USE_AOI_REF
        ? aoi
        : ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level0')
            .filter(ee.Filter.eq('ADM0_NAME', countryName)).geometry();

        // v3.11: THIS IS THE LAYER THAT WAS TIMING OUT. The old version
        // rebuilt the full deep-archive prior + weather anomaly + fuel load
        // over the whole of Colombia at 10 km, which is an enormous graph
        // hanging off a UI callback, and it is why the band exposure came back
        // n/a. The reference only needs to establish WHERE THE BREAKPOINTS
        // SIT, and the fire-density prior alone does that: it is the term with
        // the widest national dynamic range (the Orinoquia and the Amazon arc
        // burn; the Andes largely do not). Coarse, cheap, and enough.
        var refRisk = (function(reg) {
          var histReg = v2FireHistoryDeep(reg, Date.now(), {startYear: 2005});
          return histReg
            .reproject({crs: 'EPSG:4326', scale: 25000})
            .reduceNeighborhood({
              reducer: ee.Reducer.mean(),
              kernel: ee.Kernel.circle({radius: 50000, units: 'meters'})
            }).rename('final_threat');
        });

        // v4.4: when ranking WITHIN the AOI, band the actual posterior (the
        // thing the model produces) at a fine scale. When ranking nationally,
        // use the cheap coarse fire-density reference, which is the only
        // surface computable over a whole country without timing out.
        // v4.9: choose the banded surface by what the verification MEASURED.
        // In Bogota the posterior came back at 0.265 (inverted) while the
        // ignition surface came back at 0.672-0.755. Banding the posterior
        // there would hand a fire brigade a map that ranks the safest ground
        // as the most dangerous. Ranks are the only product this model has
        // earned; they must be built from a surface that earned them.
        // v5.6: RECURRENCE. Measured capture@5% = 64% of the hectares that
        // actually burned, against 5% for random patrolling and 1% for the
        // ignition surface I previously recommended. Fire returns to where fire
        // has been.
        var recurrenceSurface = clampPriorProb(
          fireDensityPriorAsOf(Date.now()));

        var verifiedSurface = finalThreatFine;
        if (settings.verifyIgnition !== false) {
          // v5.0: band IGNITION x FUEL, not ignition alone. Ignition alone put
          // its top 1% on Kennedy and Teusaquillo: a paved city cannot burn,
          // whatever its AUC says. Multiplying by burnable fuel moves the band
          // to the wildland-urban interface, which is where the 250 recorded
          // fires actually are.
          var lcV = v2Landcover(2023, aoi);
          var burnV = lcV.neq(13).and(lcV.neq(15))
            .and(lcV.neq(16)).and(lcV.neq(17))
            .reproject({crs: fineCrs, scale: Math.min(fineScale, 500)})
            .focal_mean({radius: 400, units: 'meters'});
          var loadV = CFG.useFuelLoad
            ? v2FuelLoad(aoi).multiply(0.75).add(0.25) : ee.Image(1);
          verifiedSurface = clampProb(
            clampProb(ignitionPressureAsOf(Date.now()))
              .multiply(burnV).multiply(loadV));
        }
        var USE_VERIFIED = (settings.bandSource === 'verified');
        if (settings.bandSource === 'recurrence') {
          print('[BANDS] Ranking FIRE RECURRENCE (the ground record, as of now). ' +
                'MEASURED: its top 5% contains 64% of the hectares that actually ' +
                'burned. Random patrolling catches 5%. The ignition surface, ' +
                'which scored the best AUC (0.712) and which I previously ' +
                'recommended for exactly this purpose, catches 1%: WORSE THAN ' +
                'RANDOM. It ranks well on average and catastrophically at the ' +
                'top, because the very top of it is a paved city. Multiplying ' +
                'by burnable fuel did not save it. AUC did not catch this; the ' +
                'capture metric did. Read the capture panel, not the AUC panel, ' +
                'before sending anyone anywhere.');
        }
        if (USE_VERIFIED) {
          print('[BANDS] Ranking IGNITION x BURNABLE FUEL. Ignition alone ' +
                'scored 0.712 against the fire brigade record (best of every ' +
                'surface) and then put its top band on Kennedy and ' +
                'Teusaquillo, which are paved. Both things are true, and that ' +
                'is a warning about AUC: it measures ranking ON AVERAGE and ' +
                'says nothing about the EXTREME TAIL, which is the only part ' +
                'of a map anyone acts on. Fire needs fuel. People supply the ' +
                'ignition, vegetation supplies the combustion, and the product ' +
                'is the wildland-urban interface: the Cerros above San ' +
                'Cristobal, the edges of Usme and Ciudad Bolivar. Check ' +
                'ignition_x_fuel in the verification panel before you trust ' +
                'this map.');
        }
        var bandBase = (settings.bandSource === 'recurrence') ? recurrenceSurface
                     : USE_VERIFIED ? verifiedSurface
                     : finalThreatFine;
        var bandSurface = USE_AOI_REF ? bandBase : refRisk(aoi);
        var refBreaks = ee.Dictionary(
          (USE_AOI_REF ? bandBase : refRisk(refGeom)).reduceRegion({
            reducer: ee.Reducer.percentile([50, 80, 90, 95, 99]),
            geometry: refGeom,
            scale: USE_AOI_REF ? Math.max(CFG.statsScale, 500) : 25000,
            maxPixels: 1e13, bestEffort: true, tileScale: 16
          }));
      var bv = refBreaks.values();
      var b80 = ee.Number(bv.get(1)), b90 = ee.Number(bv.get(2));
      var b95 = ee.Number(bv.get(3)), b99 = ee.Number(bv.get(4));

        // v3.11: compare like with like. The breakpoints come from a national
        // fire-density surface, so the AOI must be scored on the SAME
        // construction, not on the fused posterior (which lives on a different
        // scale entirely). This is the structural layer: where fire recurs.
        var aoiRefSurface = ee.Image(bandSurface)
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 500)});

        var bands = ee.Image(0)
          .where(aoiRefSurface.gte(ee.Image.constant(b80)), 1)
          .where(aoiRefSurface.gte(ee.Image.constant(b90)), 2)
          .where(aoiRefSurface.gte(ee.Image.constant(b95)), 3)
          .where(aoiRefSurface.gte(ee.Image.constant(b99)), 4)
          .rename('priority_band').toInt().clip(aoi);

      Map.addLayer(bands.selfMask(),
        {min: 1, max: 4, palette: ['ffeda0', 'feb24c', 'f03b20', '7a0177']},
        '1. PRIORITY BANDS  (the deliverable: where to send crews)', true, 0.9);
      print('[BANDS] Colour = rank against ' + refName + '. These are RANKS, ' +
            'not danger levels. Ranking within the AOI answers the operational ' +
            'question (which parts of Bogota first?); ranking against the ' +
            'country answers a contextual one, and the measured answer there ' +
            'was that the whole district sits below the national 80th ' +
            'percentile, so every band came back empty. True, and useless for ' +
            'triage: a mayor cannot act on "you are not the Amazon".');

      // ---- exposure BY BAND: the number a mayor can act on ----
      var popImgB = ee.ImageCollection('WorldPop/GP/100m/pop')
        .filterBounds(aoi).filter(ee.Filter.eq('year', 2020));
      var popB = ee.Image(ee.Algorithms.If(popImgB.size().gt(0),
        popImgB.mosaic(), ee.Image.constant(0))).unmask(0);
      var popDens = popB.divide(ee.Image.pixelArea()).multiply(1e6);   // per km2
      var areaKm2 = ee.Image.pixelArea().divide(1e6);

      var bandPanel = ui.Panel({style: {
        position: 'bottom-left', padding: '8px', width: '440px'}});
      bandPanel.add(ui.Label('Priority bands: people and area, by band',
        {fontSize: '13px', fontWeight: 'bold'}));
      bandPanel.add(ui.Label(
        'Ranked against ' + refName + '. These are RANKS, not danger levels: ' +
        '"top 5%" means the top 5% OF THIS MAP, and it would say so even where ' +
        'nothing ever burns. Ranks are also the only thing the verification has ' +
        'actually tested. Read these instead of the probability-weighted ' +
        'exposure table, which is inflated by the model\'s overconfidence.',
        {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
      Map.add(bandPanel);

      [4, 3, 2, 1].forEach(function(b) {
        var m = bands.eq(b);
        var stats = ee.Dictionary({
          ppl: popDens.multiply(areaKm2).multiply(m).divide(1e6)
            .multiply(1e6).reduceRegion({
              reducer: ee.Reducer.sum(), geometry: aoi,
              scale: Math.max(CFG.exposureScale, 500), maxPixels: 1e13,
              bestEffort: true, tileScale: 16}).values().get(0),
          km2: areaKm2.multiply(m).reduceRegion({
              reducer: ee.Reducer.sum(), geometry: aoi,
              scale: Math.max(CFG.exposureScale, 500), maxPixels: 1e13,
              bestEffort: true, tileScale: 16}).values().get(0)
        });
        var names = {4: 'Top 1%', 3: 'Top 5%', 2: 'Top 10%', 1: 'Top 20%'};
        var row = ui.Label(names[b] + ': computing...',
          {fontSize: '11px', margin: '1px 0 1px 0'});
        bandPanel.add(row);
        stats.evaluate(function(d, e2) {
          if (e2 || !d) { row.setValue(names[b] + ': n/a'); return; }
          var ppl = Math.round(d.ppl || 0);
          var km2 = Math.round(d.km2 || 0);
          row.setValue(names[b] + ' of ' + refName + ': ' +
            km2.toLocaleString() + ' km2, ' + ppl.toLocaleString() + ' people');
          row.style().set('fontWeight', b >= 3 ? 'bold' : 'normal');
        });
      });
    }


    Map.addLayer(
      terrainShade(
        postDisplay(finalThreatFine).clip(aoi),
        {min:0, max:1, palette:['888888','ffe6b3','ff7a3d','cc0000']},
        aoi
      ),
      {},
      '2. POSTERIOR  (what the model believes: read the shape, not the numbers)',
      true,
      0.75
    );

    // Exposure-category layers (population, cropland, urban, oil palm,
    // protected areas, built-up, grid, oil & gas, wind, solar). All OFF
    // by default -- the user toggles the category they want to inspect
    // against the posterior risk surface. Uses the same upstream FCs
    // and images that feed the exposure panel, so the toggle and the
    // panel numbers always agree.
    addExposureCategoryLayers({
      population:     population_count,
      cropland:       croplandBool,
      urban:          urbanBool,
      oilPalm:        oilPalmBool,
      protectedAreas: protectedAreas,
      builtup:        builtupBool,
      electricGrid:   electricGridLines,
      oilGasSites:    oilInfrastructurePts,
      windFarms:      wind_farms,
      solarFarms:     solar_farms
    });

    // Basin-aggregated risk (HydroATLAS L8). OFF by default. Useful when
    // the operational geography is watershed-based rather than pixel-based.
    addBasinAggregatedRiskLayer(
      finalThreatFine,
      aoi,
      'Wildfire risk',
      ['888888','ffe6b3','ff7a3d','cc0000'],
      {sizeTier: SIZE_TIER}
    );

    // Active fires (FIRMS, last 7 days) -- bright red dots wherever
    // fires have actually been detected. Default ON for wildfire mode.
    addActiveFiresLayer(aoi);

    // Reference features (roads + major rivers + city centres). Roads are
    // OFF by default inside the helper; rivers and city dots stay on.
    // Toggle the whole bundle via showRefFeaturesToggle.
    if (settings.showReferenceFeatures !== false) {
      addReferenceFeatures(aoi);
    }

    if (vizLayers === 'posterior_plus_hazard' || vizLayers === 'all') {
      Map.addLayer(toDisplaySafe(hazardFine).clip(aoi),
        {min:0, max:1, palette:['001f3f','7fdbff','ffff99','ff4136']},
        'Hazard index' + horizonSuffix, false);
      if (CFG.useDynamicDryness) {
        // Display the modifier at a finer scale than displayScale: it carries
        // 90-250 m terrain/MODIS detail that the ~2-3 km display floor would
        // otherwise erase, which is the whole point of the layer.
        var drynessDisp = drynessModifier().unmask(0)
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 250)});
        Map.addLayer(drynessDisp.clip(aoi),
          {min:0, max:1, palette:['1a9850','ffffbf','d73027']},
          'Dynamic fuel-dryness modifier (ENSO-CHIRPS + MODIS + terrain)', false);
      }
      if (CFG.useFuelMask) {
        var fuelDisp = fuelMask().unmask(0)
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 250)});
        Map.addLayer(fuelDisp.clip(aoi),
          {min:0, max:1, palette:['d73027','ffffbf','1a9850']},
          'Burnable-fuel mask (green=fuel, red=suppressed)', false);
      }
      if (CFG.useFuelLoad) {
        Map.addLayer(fuelLoad().unmask(0).clip(aoi),
          {min:0, max:1, palette:['f7f4d3','a6d96a','1a6837']},
          'Fuel load (peak NDVI + tree cover)', false);
      }
    }

    if (vizLayers === 'posterior_plus_priors' || vizLayers === 'all') {
      Map.addLayer(toDisplaySafe(pLike).clip(aoi),
        {min:0, max:1, palette:['ffffff','ffccaa','ff0000']}, 'p_like (fire-weather)' + horizonSuffix, false);
      Map.addLayer(toDisplaySafe(pPriorForFusion).clip(aoi),
        {min:0, max:1, palette:['ffffff','cfe8ff','2b6cb0']}, 'p_prior (for fusion)' + ensoSuffix, false);
      if (STAGE.computeFireDensity)
        Map.addLayer(toDisplaySafe(pFireDens).clip(aoi),
          {min:0, max:1, palette:['ffffff','e6ffe6','1a9850']}, 'p_fire_density' + ensoSuffix, false);
      if (STAGE.computeEmbeddingPriors)
        Map.addLayer(toDisplaySafe(pFireEmb).clip(aoi),
          {min:0, max:1, palette:['ffffff','e6f0ff','4575b4']}, 'p_fire_emb' + ensoSuffix, false);
    }

    // ---- EXPOSURE PANEL (single-pass) ----
    // All area/line/population exposures are packed into ONE multi-band
    // image on a common exposure grid and reduced in ONE reduceRegion +
    // ONE evaluate. Point exposures share a second evaluate. The old
    // per-variable version issued ~22 interactive requests, which is what
    // killed large-country runs.
    if (STAGE.buildDamageUI) {
      var expoScale = CFG.exposureScale;

      // Probability surface on the exposure grid.
      var pExpo = finalThreatFine.unmask(0).rename('p')
        .reproject({crs: fineCrs, scale: expoScale});

      // (population is computed separately below, robustly; see POPULATION block)

      // Fraction-preserving boolean coverage on the exposure grid.
      function fracExpo(boolImg, nativeScale, name) {
        return boolImg.unmask(0)
          .setDefaultProjection(ee.Projection(fineCrs).atScale(nativeScale))
          .reduceResolution({reducer: ee.Reducer.mean(), bestEffort: true})
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }
      // Line coverage fraction on the exposure grid. Lines are PAINTED with a
      // 1-pixel width instead of buffered: buffering millions of GRIP4/grid
      // segments per feature is what blew the memory limit on USA/Brazil/China.
      // length_km = covered_area_m2 / (1 px * paintScale) / 1000.
      var linePaintScale = Math.min(expoScale, 2000);
      function lineFracExpo(lineFC, name) {
        var raster = ee.Image().byte()
          .paint(ee.FeatureCollection(lineFC).filterBounds(aoi), 1, 1)
          .unmask(0).clip(aoi);
        return raster
          .setDefaultProjection(ee.Projection(fineCrs).atScale(linePaintScale))
          .reduceResolution({reducer: ee.Reducer.mean(), bestEffort: true})
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }
      // Point counts rasterized onto the exposure grid. Replaces sampleRegions
      // over the raw point collections (OGIM has millions of wells in the USA,
      // which exceeded the memory limit).
      function pointCountExpo(fc, name) {
        return ee.FeatureCollection(fc).filterBounds(aoi)
          .map(function(f){ return f.set('one', 1); })
          .reduceToImage(['one'], ee.Reducer.sum())
          .unmask(0)
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }

      var areaExpo = ee.Image.pixelArea().reproject({crs: fineCrs, scale: expoScale});

      var frCrop  = fracExpo(croplandBool,  CFG.croplandScale,      'crop');
      var frUrb   = fracExpo(urbanBool,     CFG.urbanScale,         'urb');
      var frPalm  = fracExpo(oilPalmBool,   CFG.oilPalmScale,       'palm');
      var frPA    = fracExpo(protectedBool, CFG.protectedAreaScale, 'pa');
      var frBuilt = fracExpo(builtupBool,   CFG.builtupScale,       'built');
      var frGrid  = lineFracExpo(electricGridLines, 'grid');
      var frRoad  = lineFracExpo(roads, 'road');
      var ptOil   = pointCountExpo(oilInfrastructurePts, 'oil');
      var ptWind  = pointCountExpo(wind_farms,  'wind');
      var ptSolar = pointCountExpo(solar_farms, 'solar');

      var expoStack = ee.Image.cat([
        frCrop .multiply(pExpo).multiply(areaExpo).rename('crop_exp'),   frCrop .multiply(areaExpo).rename('crop_tot'),
        frUrb  .multiply(pExpo).multiply(areaExpo).rename('urb_exp'),    frUrb  .multiply(areaExpo).rename('urb_tot'),
        frPalm .multiply(pExpo).multiply(areaExpo).rename('palm_exp'),   frPalm .multiply(areaExpo).rename('palm_tot'),
        frPA   .multiply(pExpo).multiply(areaExpo).rename('pa_exp'),     frPA   .multiply(areaExpo).rename('pa_tot'),
        frBuilt.multiply(pExpo).multiply(areaExpo).rename('built_exp'),  frBuilt.multiply(areaExpo).rename('built_tot'),
        frGrid .multiply(pExpo).multiply(areaExpo).rename('grid_exp'),   frGrid .multiply(areaExpo).rename('grid_tot'),
        frRoad .multiply(pExpo).multiply(areaExpo).rename('road_exp'),   frRoad .multiply(areaExpo).rename('road_tot'),
        ptOil  .multiply(pExpo).rename('oil_exp'),                       ptOil  .rename('oil_tot'),
        ptWind .multiply(pExpo).rename('wind_exp'),                      ptWind .rename('wind_tot'),
        ptSolar.multiply(pExpo).rename('solar_exp'),                     ptSolar.rename('solar_tot')
      ]).toFloat();

      var expoSums = expoStack.reduceRegion({
        reducer: ee.Reducer.sum(), geometry: aoi,
        scale: expoScale, crs: fineCrs,
        maxPixels: maxPixels, tileScale: 16, bestEffort: true
      });

      var panel = ui.Panel({style: {position:'bottom-left', padding:'10px 10px', width:'680px'}});
      panel.add(ui.Label('Posterior-weighted expected exposure', {fontSize:'14px', fontWeight:'bold'}));
      panel.add(ui.Label(
        'Forecast: ' + forecastLabel +
        ' | fineScale=' + fineScale + ' | exposureScale=' + expoScale +
        ' | profile=' + COUNTRY_SIZE_PROFILE +
        ' | ENSO: ' + (ensoPhase !== 'all_years' ? ensoPhase + ' (' + ensoYearsLabel + ')' : 'all years (2019-2025)'),
        {fontSize:'12px', color:'#555', margin:'4px 0 4px 0'}
      ));
      // FDO-READY RUN METADATA: everything needed to reconstruct/cite the run
      // straight from a screenshot of this box (provenance for a FAIR object).
      panel.add(ui.Label(
        'run_utc=' + ee.Date(Date.now()).format('YYYY-MM-dd\'T\'HH:mm').getInfo() + 'Z' +
        ' | hazard=wildfire | model=' + modelClass +
        ' | prior_balance=' + PRIOR_BALANCE_MODE +
        (settings.regimeWeights
          ? ' | regime_R=' + settings.regimeWeights.regimeIndex.toFixed(2) +
            ' | hazardW=' + settings.regimeWeights.hazardWeight.toFixed(2)
          : '') +
        ' | fusion=' + FUSION_MODE +
        ' | region=' + countryName + '/' + (settings.adminRegion || 'all') +
        ' | horizon=' + (settings.forecastHorizon || 'default') +
        ' | pop=WorldPop100m | code=capybara-legacy [PID pending]',
        {fontSize:'10px', color:'#777', margin:'0 0 8px 0', fontFamily:'monospace'}
      ));

      var header = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
      header.add(makeHeaderCell('Variable', 260));
      header.add(makeHeaderCell('% of total  .  expected (absolute)', 360));
      panel.add(header);

      function addRow(label) {
        var row = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
        row.add(makeRowLabel(label));
        var cell = makeCell('Computing...');
        row.add(cell); panel.add(row);
        return cell;
      }

      var cPop  = addRow('Population (expected exposed)');
      var cCrop = addRow('Cropland area (expected exposed)');
      var cUrb  = addRow('Urban area (expected exposed)');
      var cPalm = addRow('Oil palm area (expected exposed)');
      var cPA   = addRow('Protected areas (expected exposed)');
      var cBuilt= addRow('Built-up footprint (expected)');
      var cGrid = addRow('Electric grid length (expected exposed)');
      var cRoad = addRow('Roads length (expected exposed)');
      var cOil  = addRow('Oil & gas sites (expected exposed)');
      var cWind = addRow('Wind farms (expected exposed)');
      var cSolar= addRow('Solar farms (expected exposed)');

      // ONE evaluate fills the whole panel (raster + line + point rows).
      expoSums.evaluate(function(d, err) {
        var allCells = [cPop,cCrop,cUrb,cPalm,cPA,cBuilt,cGrid,cRoad,cOil,cWind,cSolar];
        if (err || !d) {
          allCells.forEach(function(c){ c.setValue('Error: ' + err); });
          return;
        }
        var m2ha = 1e4;
        var lineDiv = linePaintScale * 1000;   // 1-px paint: m2 -> km of line
        setCellFromEvalPctAbs(cCrop,  d.crop_exp  / m2ha,     d.crop_tot  / m2ha,     fmtHa);
        setCellFromEvalPctAbs(cUrb,   d.urb_exp   / m2ha,     d.urb_tot   / m2ha,     fmtHa);
        setCellFromEvalPctAbs(cPalm,  d.palm_exp  / m2ha,     d.palm_tot  / m2ha,     fmtHa);
        setCellFromEvalPctAbs(cPA,    d.pa_exp    / m2ha,     d.pa_tot    / m2ha,     fmtHa);
        setCellFromEvalPctAbs(cBuilt, d.built_exp / m2ha,     d.built_tot / m2ha,     fmtHa);
        setCellFromEvalPctAbs(cGrid,  d.grid_exp  / lineDiv,  d.grid_tot  / lineDiv,  fmtKm);
        setCellFromEvalPctAbs(cRoad,  d.road_exp  / lineDiv,  d.road_tot  / lineDiv,  fmtKm);
        setCellFromEvalPctAbs(cOil,   d.oil_exp,              d.oil_tot,              fmtCount);
        setCellFromEvalPctAbs(cWind,  d.wind_exp,             d.wind_tot,             fmtCount);
        setCellFromEvalPctAbs(cSolar, d.solar_exp,            d.solar_tot,            fmtCount);
      });

      function setCellFromEvalPctAbs_OR_setCell(c,e,t,fmt){ setCellFromEvalPctAbs(c,e,t,fmt); }

      // ---- POPULATION (robust, scale-invariant) ----
      // WorldPop is a per-pixel COUNT. Summing/resampling it onto the coarse
      // exposure grid undercounted it by ~(exposureScale/populationScale)^2
      // (~100x at 1km/100m). Fix: population DENSITY (people/m2) is intensive,
      // so spatial-mean(density) x region-area = total people, correct at any
      // reduce scale. Exposed = mean(density x posterior) x area.
      (function(){
        // v2.7: was max(populationScale, 100), i.e. 100 m, which returned null
        // (-> 0 people) on any AOI above ~100k km2. Population DENSITY is an
        // intensive quantity, so mean(density) x area is exact at ANY reduce
        // scale; there is no accuracy reason to reduce at 100 m. Use the
        // exposure grid, which the size profile already scales with the AOI.
        var popScale = Math.max(CFG.populationScale, CFG.exposureScale, 1000);
        var popDensity = population_count.unmask(0).divide(ee.Image.pixelArea());
        var pAtPop = finalThreatFine.unmask(0);
        var popStats = ee.Dictionary({
          area_m2: ee.Image.pixelArea().reduceRegion({reducer: ee.Reducer.sum(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0),
          dens_tot: popDensity.reduceRegion({reducer: ee.Reducer.mean(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0),
          dens_exp: popDensity.multiply(pAtPop).reduceRegion({reducer: ee.Reducer.mean(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0)
        });
        popStats.evaluate(function(d){
          var area = Number((d && d.area_m2) || 0);
          var tot  = Number((d && d.dens_tot) || 0) * area;
          var exp  = Number((d && d.dens_exp) || 0) * area;
          setCellFromEvalPctAbs_OR_setCell(cPop, exp, tot, fmtPeople);
          print('Capybara | population total (WorldPop, robust) =', Math.round(tot),
                '| exposed =', Math.round(exp));
        });
      })();

      Map.add(panel);

      // ============================================================
      // RISK vs BURNABLE/ACTIVE-FIRE CHART (on-screen).
      // Plots, per risk band, the total AREA AT RISK (ha) against the
      // AREA WITH ACTIVE FIRE (FIRMS, last 7 d) that falls inside that
      // band. This is the concurrent "does fire concentrate where risk
      // is high" view. It is CONSISTENCY, not predictive skill (recent
      // fire feeds the prior); the chart title says so.
      // ============================================================
      (function drawRiskVsFireChart() {
        var bands = [
          {id:'none', label:'none 0-.25',  lo:0.00, hi:0.25},
          {id:'low',  label:'low .25-.5',  lo:0.25, hi:0.50},
          {id:'med',  label:'med .5-.75',  lo:0.50, hi:0.75},
          {id:'high', label:'high .75-1',  lo:0.75, hi:1.01}
        ];
        // FIRMS active-fire mask, last 7 days (same threshold as the overlay).
        var nowD = ee.Date(Date.now());
        var firms = ee.ImageCollection('FIRMS')
          .filterDate(nowD.advance(-7,'day'), nowD).filterBounds(aoi);
        var fireMask = ee.Image(ee.Algorithms.If(firms.size().gt(0),
          firms.select('T21').max().gt(320), ee.Image(0))).rename('fire').unmask(0);

        var pixHa = ee.Image.pixelArea().divide(1e4);
        // Per-band area image (ha) and per-band fire-area image (ha), stacked
        // into one multiband image so a single reduceRegion returns all sums.
        var stack = ee.Image([]);
        bands.forEach(function(b){
          var inBand = finalThreatFine.gte(b.lo).and(finalThreatFine.lt(b.hi));
          stack = stack.addBands(pixHa.multiply(inBand).rename('risk_'+b.id))
                       .addBands(pixHa.multiply(inBand).multiply(fireMask).rename('fire_'+b.id));
        });
        var sums = stack.reduceRegion({
          reducer: ee.Reducer.sum(), geometry: aoi,
          scale: Math.max(expoScale, 1000), crs: fineCrs,
          maxPixels: maxPixels, tileScale: 16, bestEffort: true
        });

        var chartPanel = ui.Panel({style:{position:'top-right', padding:'8px', width:'420px'}});
        chartPanel.add(ui.Label('Area at risk vs active fire, by risk band',
          {fontSize:'13px', fontWeight:'bold'}));
        chartPanel.add(ui.Label('Consistency check (FIRMS last 7 d, concurrent). Not predictive skill.',
          {fontSize:'10px', color:'#777', margin:'0 0 6px 0'}));
        var loading = ui.Label('Computing risk-vs-fire...', {fontSize:'11px', color:'#999'});
        chartPanel.add(loading);
        Map.add(chartPanel);

        sums.evaluate(function(d, err){
          chartPanel.remove(loading);
          if (err || !d) { chartPanel.add(ui.Label('Chart error: '+err, {color:'red'})); return; }
          var rows = bands.map(function(b){
            var risk = d['risk_'+b.id] || 0;
            var fire = d['fire_'+b.id] || 0;
            return {band:b.label, riskHa:risk, fireHa:fire};
          });
          var totalFire = rows.reduce(function(a,r){ return a + r.fireHa; }, 0);
          // log scale can't render 0; floor display values, and if there is no
          // active fire at all this window, use a linear axis instead.
          var useLog = totalFire > 0;
          var disp = rows.map(function(r){
            return [Math.max(r.riskHa, 0.01), Math.max(r.fireHa, useLog ? 0.01 : 0)];
          });
          var chart = ui.Chart.array.values({
            array: ee.Array(disp),
            axis: 0,
            xLabels: rows.map(function(r){ return r.band; })
          }).setChartType('ColumnChart')
            .setSeriesNames(['Area at risk (ha)','Active-fire area (ha)'])
            .setOptions({
              title: 'Risk-band area vs active-fire area',
              hAxis: {title: 'Risk band'},
              vAxis: {title: 'Hectares', logScale: useLog},
              legend: {position: 'top'},
              colors: ['cc0000','f2c200'],
              height: 220
            });
          chartPanel.add(chart);
          if (totalFire === 0) chartPanel.add(ui.Label(
            'No FIRMS active fire in this AOI over the last 7 days (yellow bars = 0).',
            {fontSize:'10px', color:'#777', margin:'2px 0 0 0'}));

          // Headline ratio: fire density in the HIGH band vs the rest.
          var hi = rows[3];
          var restRisk = rows[0].riskHa + rows[1].riskHa + rows[2].riskHa;
          var restFire = rows[0].fireHa + rows[1].fireHa + rows[2].fireHa;
          var dHigh = hi.riskHa > 0 ? (hi.fireHa / hi.riskHa) : 0;
          var dRest = restRisk > 0 ? (restFire / restRisk) : 0;
          var ratio = dRest > 0 ? (dHigh / dRest) : (dHigh > 0 ? Infinity : 0);
          chartPanel.add(ui.Label(
            'Conditional ignition-density ratio (high vs rest): ' +
            (isFinite(ratio) ? ratio.toFixed(2) : 'n/a') +
            '  (>1 means fire concentrates in the high-risk band)',
            {fontSize:'10px', color:'#555', margin:'4px 0 0 0'}));
        });
      })();

      // OPT-IN: seasonal risk-vs-fire climatology over the baseline years.
      // Always log the flag state so we can see it in the Console; run when on.
      print('Capybara | seasonal toggle (settings.plotSeasonal) =', settings.plotSeasonal);
      if (settings.plotSeasonal) {
        print('Capybara | building seasonal climatology (Console + bottom-right)...');
        try {
          var _seasonYears = getEnsoYears(ensoPhase);
          if (!_seasonYears || _seasonYears.length === 0) _seasonYears = [2019, 2020, 2021, 2022, 2023, 2024];
          // MCD64A1 burned-area currently ends ~2024; drop 2025+ so the fire
          // line is not silently all-zero for years with no product yet.
          _seasonYears = _seasonYears.filter(function(yr){ return yr <= 2024; });
          print('Capybara | seasonal baseline years =', _seasonYears);
          buildSeasonalRiskFireClimatology(aoi, {
            years: _seasonYears,
            priorAsset: (PRIOR_CACHE.mode === 'load' && PRIOR_CACHE.asset) ? PRIOR_CACHE.asset : null
          });
        } catch (e) {
          print('Capybara | seasonal climatology THREW:', e);
        }
      }
    }

    // ============================================================
    // ---- v2: VERIFICATION (AUC / Brier / ECE / BSS) ------------
    // ============================================================
    // Scores every available surface against the same forward FIRMS window,
    // so legacy, bayes, ML and the naive baselines land on one axis.
    //   AUC  -> ranking / triage skill  (the metric that matters for
    //           "which pixels do I send a crew to")
    //   ECE  -> probability honesty     (the metric the exposure panel's
    //           percentages depend on)
    // Expect the granular surfaces to win AUC and lose ECE. That trade is
    // the whole calibration-vs-resolution story; now it has numbers.
    if (settings.runDetectionStudy === true) {
      wfDetectionLimitStudy(aoi, {bufferM: 1000, windowDays: 7});
    }
    if (settings.verifyMlGround === true &&
        settings.verifyLabelSource === 'uaecob') {
      // Live map from the full training set (all anchors). The verification
      // rows use hindcast-reduced versions of the same model.
      var seedPt = ee.Geometry.Point([-74.08, 4.61]);
      var hitFC = ee.FeatureCollection('FAO/GAUL/2015/level1').filterBounds(seedPt);
      var districtG = ee.Geometry(ee.Algorithms.If(hitFC.size().gt(0),
        hitFC.geometry(),
        groundFires().geometry().convexHull(1000).buffer(2000)));
      var gOut = trainAndApplyGroundRF(aoi, districtG, {});
      Map.addLayer(gOut.p_ml.clip(aoi),
        {min: 0, max: 1, palette: ['f7f7f7', 'fdd49e', 'fc8d59', '7f0000']},
        '6. ML (ground-truth RF): P(fire this season)', false, 0.8);
    }
    if (settings.verifyTemporal === true &&
        settings.verifyLabelSource === 'uaecob') {
      wfTemporalSkillGroundTruth(aoi, {startYear: 2010, endYear: 2025,
        scale: Math.max(CFG.statsScale, 10000)});
    }

    if (settings.runVerification === true) {
      // v2.2: one shared anchor for labels AND for the as-of surfaces.
      var VH = settings.verifyHorizonDays || RF_CFG.horizonDays;   // v3.7
      var vAnchorMillis = Date.now() - (VH + 1) * 86400000;

      // TIME-ALIGNMENT HONESTY: posterior / weather_only / ml_rf are built
      // from TODAY'S forecast but scored against fires in the 21 days BEFORE
      // today. They carry a structural handicap in this concurrent framing
      // (the weather three weeks ago is not this week's forecast). Legacy is
      // now rebuilt AS OF the anchor, so its FIRMS / SMAP / GFS inputs end
      // before the label window opens -- no leakage, fair timing. A fully
      // fair posterior comparison needs the hindcast path (all surfaces as
      // of the anchor); until then, read _today suffixes with suspicion.
      // v2.5: EVERY surface, INCLUDING THE PRIOR, is built as of the anchor.
      // The prior was the last leak: its fire history ran up to today, so it
      // contained the very fires it was scored on, and the v2.3 kernel
      // tightening (50 km -> 15 km) made that leak land sharply on the labels
      // instead of smearing across the state. Now history ends at the anchor.
      var wLikeV = CFG.hazardWeight / (CFG.hazardWeight + CFG.priorStrength);

      // v3.2: IGNITION PRESSURE. Roads, people, and the deforestation/clearing
      // front, combined into one surface. This is the falsifiable version of
      // the claim "fires start where people ignite them, and that is not
      // predictable". If ignition really is irreducible noise, this surface
      // will score near 0.5 and the claim is vindicated with a number attached.
      // If it ranks well -- and around Bogota, where fire is agricultural
      // practice, it very well may -- then ignition was never unpredictable,
      // only unmodelled, and these layers belong in the model, not just in the
      // damage table.
      function ignitionPressureAsOf(anchorMillis) {
        var endD = ee.Date(anchorMillis);
        // Road density (GRIP4, all classes), smoothed.
        var roadImg = ee.Image().byte()
          .paint(grip4AllRoads(aoi), 1, 1).unmask(0).clip(aoi)
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 1000)});
        var roadDens = roadImg.focal_mean({radius: 5000, units: 'meters'});
        // Population density (WorldPop), log-compressed: presence matters more
        // than absolute count for ignition.
        var popD = population_count.unmask(0).divide(ee.Image.pixelArea())
          .multiply(1e6).add(1).log()
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 1000)})
          .focal_mean({radius: 3000, units: 'meters'});
        // Recent forest loss (Hansen), as a clearing-front proxy. lossyear is
        // years since 2000; keep only losses BEFORE the anchor.
        var hansen = ee.Image('UMD/hansen/global_forest_change_2021_v1_9').clip(aoi);
        var anchorYr = new Date(anchorMillis).getUTCFullYear();
        var lossYr = hansen.select('lossyear');
        var recentLoss = lossYr.gt(Math.max(1, Math.min(21, anchorYr - 2005)))
          .and(lossYr.lte(Math.max(1, Math.min(21, anchorYr - 2000))))
          .unmask(0)
          .focal_mean({radius: 5000, units: 'meters'})
          .reproject({crs: fineCrs, scale: Math.max(fineScale, 1000)});

        var ign = rescalePrior(roadDens.clamp(0, 1), aoi, 'r').multiply(0.40)
          .add(rescalePrior(popD.clamp(0, 20).divide(20), aoi, 'p').multiply(0.35))
          .add(rescalePrior(recentLoss.clamp(0, 1), aoi, 'l').multiply(0.25));
        return ign.clamp(0, 1).rename('ignition_pressure');
      }

      // v2.8: recent-burn deficit, as of the anchor. Deliberately naive: the
      // inverse of the last N years of FIRMS density, nothing else. Its whole
      // job is to be a falsifiable competitor to the fire-history prior.
      function reburnDeficitAsOf(anchorMillis, yearsBack) {
        var endD = ee.Date(anchorMillis);
        var startD = endD.advance(-(yearsBack || 3), 'year');
        var ic = ee.ImageCollection('FIRMS').select('T21')
          .filterDate(startD, endD).filterBounds(aoi);
        var burned = ee.Image(ee.Algorithms.If(ic.size().gt(0),
          ic.max().gt(CFG.brightnessThresholdK), ee.Image(0))).unmask(0);
        var dens = burned
          .reproject({crs: fineCrs, scale: Math.max(displayScale, 3000)})
          .reduceNeighborhood({
            reducer: ee.Reducer.mean(),
            kernel: ee.Kernel.circle({radius: CFG.fireDensityKernelMeters, units: 'meters'})
          });
        var d01 = rescalePrior(dens.clamp(0, 1), aoi, 'recent_burn');
        // Deficit = 1 - recent burn. High where fuel has NOT been consumed.
        return ee.Image(1).subtract(d01).rename('reburn_deficit');
      }

      function buildSurfacesAsOf(anchorMillis) {
        var aD = ee.Date(anchorMillis);
        var pLikeA = wfLikelihoodAsOf(aD, aoi, {
          pctLo: CFG.likePctlLo, pctHi: CFG.likePctlHi,
          sharpness: CFG.hazardSharpness, drynessGain: CFG.drynessGain,
          fuelLoadFloor: CFG.fuelLoadFloor,
          statsScale: Math.max(CFG.statsScale, 5000),
          outScale: Math.max(fineScale, 1000)
        });
        var pPriorA = fireDensityPriorAsOf(anchorMillis);
        var pPostA = clampPriorProb(pPriorA).pow(1 - wLikeV)
          .multiply(clampProb(pLikeA).pow(wLikeV))
          .rename('posterior_asof');

        // v3.4: the climatological weather ANOMALY as its own spatial surface.
        // Direct test of the hypothesis that absolute weather inverts because
        // it re-encodes elevation, while the anomaly does not.
        var wAnom = wfWeatherAnomalyAsOf(aD, aoi, {
          outScale: Math.max(fineScale, 1000),
          statsScale: Math.max(CFG.statsScale, 5000)
        });
        // v3.4: a SUSCEPTIBILITY x ANOMALY posterior. Spatial term = the fire
        // prior (which ranks well); temporal-ish term = the anomaly, gated by
        // fuel load. This is the S x D architecture in its simplest form.
        var pPostAnom = clampPriorProb(pPriorA).pow(0.6)
          .multiply(clampProb(wAnom.multiply(v2FuelLoad(aoi, aD)
            .multiply(1 - CFG.fuelLoadFloor).add(CFG.fuelLoadFloor))).pow(0.4))
          .rename('posterior_anom');

        var out = {
          posterior_asof:    pPostA,
          posterior_anom:    pPostAnom,     // v3.4 S x D variant
          weather_only_asof: pLikeA,
          weather_anom_asof: wAnom,         // v3.4 anomaly, spatial
          prior_asof:        pPriorA
        };
        if (!IS_LEGACY_SIMPLE) { out.legacy_asof = legacyRiskFactor(anchorMillis); }
        if (settings.verifyReburn === true) {
          out.reburn_deficit = reburnDeficitAsOf(anchorMillis, 3);
        }
        if (settings.verifyIgnition === true) {
          out.ignition_pressure = ignitionPressureAsOf(anchorMillis);

          // v5.0: IGNITION x BURNABLE FUEL.
          // ignition_pressure scores 0.712 and then puts its top band on
          // Kennedy, Bosa and Teusaquillo: the dense urban core, where there
          // is nothing to burn. Both facts are true at once, and the fact that
          // they can be is a warning about AUC. AUC asks "does the surface rank
          // fire pixels above non-fire pixels ON AVERAGE". It says nothing
          // about the EXTREME TAIL, and the extreme tail is the only part of
          // the map anyone acts on. A surface can rank well overall and be
          // catastrophically wrong at the top, which is precisely what a
          // priority band reads.
          // The physics is not subtle: fire requires fuel. People supply
          // ignition; vegetation supplies combustion. The product is the
          // wildland-urban interface, and that is where Bogota's fires actually
          // are: the Cerros above San Cristobal, the edges of Ciudad Bolivar
          // and Usme, not the middle of a paved city.
          var lcB = v2Landcover(2023, aoi);
          var burnable = lcB.neq(13).and(lcB.neq(15))
            .and(lcB.neq(16)).and(lcB.neq(17))
            .rename('burnable')
            .reproject({crs: fineCrs, scale: Math.min(fineScale, 500)})
            .focal_mean({radius: 400, units: 'meters'});
          var loadB = CFG.useFuelLoad
            ? v2FuelLoad(aoi).multiply(0.75).add(0.25)
            : ee.Image(1);
          out.ignition_x_fuel = clampProb(
            ee.Image(out.ignition_pressure).multiply(burnable).multiply(loadB))
            .rename('ignition_x_fuel');
        }
        // v4.6: the ground-truth RF, rebuilt AS OF each anchor. Training
        // anchors that fall at or after the verification anchor are dropped,
        // so the forest never trains on its own test period.
        // v5.6: QUARANTINED. The forest has failed three runs running and taken
        // four anchors with it each time, because a server-side error in ANY
        // surface poisons the reduceRegion that scores ALL of them. An
        // experimental component must never be able to destroy the harness that
        // judges it. It now runs only when explicitly asked, and the default is
        // off until it produces a number.
        if (settings.verifyMlGround === true &&
            settings.verifyLabelSource === 'uaecob') {
          var trainAnchors = RF_GROUND_CFG.anchorDates.filter(function(d) {
            return new Date(d).getTime() < anchorMillis;
          });
          if (trainAnchors.length >= 2) {
            // Cache on the training-set signature. Eight test anchors produce
            // only about four distinct training sets, so this is an 8x -> 4x
            // saving and, more importantly, it stops the forest being rebuilt
            // (and its errors reprinted) once per anchor.
            var sig = trainAnchors.join('|');
            if (!_groundRfCache[sig]) {
              var saved = RF_GROUND_CFG.anchorDates;
              RF_GROUND_CFG.anchorDates = trainAnchors;
              _groundRfCache[sig] = trainAndApplyGroundRF(
                aoi, districtGeomForRF(),
                {applyDate: ee.Date(anchorMillis), quiet: true});
              RF_GROUND_CFG.anchorDates = saved;
            }
            out.ml_rf_ground = _groundRfCache[sig].p_ml;
          } else if (!_rfSkipNoted) {
            _rfSkipNoted = true;
            print('[ML-GROUND] the earliest verification anchors have fewer ' +
                  'than two training seasons BEFORE them, so the forest is ' +
                  'skipped there rather than trained on its own test period. ' +
                  'ml_rf_ground will therefore carry a smaller n than the ' +
                  'other surfaces. That is the hindcast rule doing its job, ' +
                  'not a failure.');
          }
        }
        return out;
      }

      // The district polygon: where the record (and therefore the negatives)
      // lives. Falls back to the AOI if GAUL lookup fails.
      var _groundRfCache = {};
      var _rfSkipNoted = false;
      function districtGeomForRF() {
        // v4.7: look it up by LOCATION, not by NAME. GAUL spells this district
        // several different ways depending on release ('Santafe de Bogota',
        // 'Bogota D.C.', with and without accents), and an unmatched name
        // returns an EMPTY geometry, which then poisons clip() and takes every
        // verification anchor down with it. That is what just happened.
        // A point inside the district cannot be misspelt.
        var seed = ee.Geometry.Point([-74.08, 4.61]);   // central Bogota
        var hit = ee.FeatureCollection('FAO/GAUL/2015/level1').filterBounds(seed);
        // If GAUL fails us entirely, fall back to the extent of the fire record
        // itself: the convex hull of the polygons the Bomberos actually mapped
        // is, by construction, the area where the record exists.
        var fallback = groundFires().geometry().convexHull(1000).buffer(2000);
        return ee.Geometry(ee.Algorithms.If(hit.size().gt(0),
          hit.geometry(), fallback));
      }

      // Multi-anchor: a single anchor gives a noisy point estimate (legacy
      // swung 0.622 -> 0.528 on a one-day shift). Anchors are spaced one
      // horizon apart so the label windows do not overlap.
      var nAnchors = Math.max(1, Math.min(8, settings.verifyAnchors || 1));
      var anchorMode = settings.verifyAnchorMode || 'peak_season';

      function launchVerification(anchorsMs, note) {
        print('[VERIFY] All surfaces AS OF anchor, including the prior. ' +
              'Anchor mode: ' + anchorMode + ' | anchors: ' + nAnchors +
              ' | ' + note);
        // v3.1: print the regime PREDICTION next to the measurement, so the
        // diagnostic can be falsified in the same console output that tests it.
        if (settings.regimeWeights) {
          var Rv = settings.regimeWeights.regimeIndex;
          print('[VERIFY] REGIME PREDICTION: R = ' + Rv.toFixed(2) + ' (' +
                settings.regimeWeights.label + '). ' +
                (Rv < 0.4
                  ? 'This predicts the WEATHER term will rank POORLY here and ' +
                    'the fire-history PRIOR will rank well. If weather beats ' +
                    'the prior below, the regime index is WRONG.'
                  : 'This predicts the WEATHER term will rank WELL here and the ' +
                    'fire-history PRIOR will add little. If the prior beats ' +
                    'weather below, the regime index is WRONG.'));
        }
        verifyMultiAnchor(
          buildSurfacesAsOf, aoi, anchorsMs, VH,
          {exportTag: countryName.replace(/\s+/g, '_'), hindcast: true,
           labelFilter: settings.verifyLabelFilter || 'all',
           labelSource: settings.verifyLabelSource || 'firms',
           minPos: settings.verifyMinEvents || 20}
        );
      }

      if (anchorMode === 'trailing') {
        // Consecutive windows walking back from today. Fine where the season
        // is year-round; it leaves the season entirely in a Mediterranean one.
        var anchorsT = [];
        for (var ia = 0; ia < nAnchors; ia++) {
          anchorsT.push(vAnchorMillis - ia * VH * 86400000);
        }
        launchVerification(anchorsT,
          'consecutive ' + VH + '-day windows back from today');

      } else if (anchorMode === 'seasonal') {
        // Today's calendar window, one year back per anchor. Only valid if
        // TODAY is in season.
        var anchorsS = [];
        for (var ib = 0; ib < nAnchors; ib++) {
          var dS = new Date(vAnchorMillis);
          dS.setUTCFullYear(dS.getUTCFullYear() - ib);
          anchorsS.push(dS.getTime());
        }
        launchVerification(anchorsS,
          "today's calendar window, one year back per anchor");

      } else {
        // PEAK SEASON (default): measure the AOI's fire season, then anchor
        // inside it. This is the fix for Portugal, where anchoring on today's
        // late-June window put 3 of 4 label periods before the season began.
        runStatusLabel.setValue('Measuring the fire season to place anchors...');
        var peakOverride = settings.verifyPeakMonth || 0;
        v2PeakFireMonth(aoi, {scale: Math.max(CFG.statsScale, 5000)})
          .evaluate(function(d, perr) {
            var peakM = (d && d.peak_month) ? d.peak_month : 8;   // Aug fallback
            if (peakOverride >= 1 && peakOverride <= 12) {
              print('[VERIFY] peak month OVERRIDDEN by the user: ' + peakOverride +
                    ' (measured value was ' + peakM + ').');
              peakM = peakOverride;
            }
            if (perr || !d) {
              print('[VERIFY] peak-month measurement failed (' + perr +
                    '). Falling back to month ' + peakM + '.');
            } else {
              var ha = d.monthly_ha || [];
              var total = 0;
              ha.forEach(function(v) { total += (v || 0); });
              var pretty = ha.map(function(v, i) {
                return (i + 1) + ':' + Math.round(v / 1000) + 'k';
              }).join(' ');
              print('[VERIFY] measured fire season (FIRMS detection-ha by ' +
                    'month, MEDIAN across 2019-2025, thousands): ' + pretty);
              print('[VERIFY] median (not sum) so that one anomalous year ' +
                    'cannot define the season. Override with the "Peak month" ' +
                    'control if you know the season better than the data does.');
              if (total < 100) {
                print('[VERIFY] WARNING: almost no fire detected in this AOI ' +
                      'in seven years. The peak month is meaningless and every ' +
                      'anchor will be gated. This AOI is too small or too wet ' +
                      'to verify against: widen it, or accept that the model ' +
                      'cannot be scored here.');
              }
              print('[VERIFY] peak fire month = ' + peakM +
                    '. Anchors go at the start of month ' + peakM +
                    ' in each of the last ' + nAnchors + ' completed years.');
            }
            // Use the most recent years whose peak month has already passed.
            var nowD = new Date();
            var startYear = nowD.getUTCFullYear();
            // If this year's peak month has not finished, start from last year.
            if ((nowD.getUTCMonth() + 1) <= peakM) startYear -= 1;
            // v3.1: TWO non-overlapping 21-day windows per year inside the
            // peak month (day 1 -> day 22, and day 22 -> day 43). One window
            // per year left Portugal at n=2 whenever a year's peak window was
            // quiet; this doubles the draw without leaving the season.
            // v3.7: two windows per year ONLY if they can be non-overlapping.
            // At a 90-day horizon a second window 21 days later would overlap
            // the first, double-counting the same fires and faking independence.
            var twoPerYear = (VH <= 25);
            var anchorsP = [];
            var yr = startYear;
            while (anchorsP.length < nAnchors && yr > startYear - 8) {
              anchorsP.push(Date.UTC(yr, peakM - 1, 1));
              if (twoPerYear && anchorsP.length < nAnchors) {
                anchorsP.push(Date.UTC(yr, peakM - 1, 22));
              }
              yr--;
            }
            if (!twoPerYear) {
              print('[VERIFY] horizon is ' + VH + ' d, so one window per year ' +
                    '(a second would overlap the first and fake independence). ' +
                    'Reaching back ' + nAnchors + ' years instead.');
            }
            // v3.5: the properly powered timing test, using the same measured
            // peak month to centre its window.
            // v4.3: the FIRMS-based timing test is only meaningful where FIRMS
            // can see the fires. With ground truth loaded we run the
            // ground-truth version instead (called above).
            if (settings.verifyTemporal === true &&
                settings.verifyLabelSource !== 'uaecob') {
              wfTemporalSkillTest(aoi, peakM, {
                years: 6, halfWindow: 2,
                scale: Math.max(CFG.statsScale, 25000)
              });
            }
            launchVerification(anchorsP,
              'two 21-day windows inside month ' + peakM + ' (measured peak), ' +
              'years ' + (yr + 1) + '-' + startYear);
          });
      }
    }

    // ---- EXPORTS ----
    if (STAGE.exportOutputs) {
      var ensoTag    = (ensoPhase !== 'all_years') ? '_ENSO_' + ensoPhase : '';
      var horizonTag = '_' + forecastHorizon.toUpperCase();
      var scenarioTag = (forecastHorizon === 'long_term') ? '_' + cmip6Scenario + '_' + cmip6Year : '';
      var regionTag = (settings.adminRegion && settings.adminRegion !== ALL_REGIONS_LABEL)
        ? '_' + settings.adminRegion.replace(/\s+/g,'_') : '';

      Export.image.toDrive({
        image: finalThreatFine.clip(aoi),
        description: 'WildfireRisk_' + countryName.replace(/\s+/g,'_') + regionTag + ensoTag + horizonTag + scenarioTag,
        scale: fineScale,
        region: aoi,
        maxPixels: maxPixels
      });
    } else {
      print('Exports disabled.');
    }

    // ================= TDA v6.0 EXPORT (checkbox-gated; follows model AOI) =================
    if (typeof TDA !== 'undefined' && TDA.enabled) {
      var _sub  = (settings.adminRegion && settings.adminRegion !== ALL_REGIONS_LABEL)
                    ? '_' + settings.adminRegion.replace(/\s+/g, '_') : '';
      var _slug = (countryName.replace(/\s+/g, '_') + _sub).toLowerCase();
      var _cen  = aoi.centroid(10).coordinates().getInfo();
      var _zone = Math.floor((_cen[0] + 180) / 6) + 1;
      var _crs  = 'EPSG:' + ((_cen[1] >= 0 ? 32600 : 32700) + _zone);
      var _area = aoi.area(10).getInfo();
      var _scale = Math.max(30, Math.round(Math.sqrt(_area / (TDA.pixelBudget || 15e6)) / 10) * 10);
      var _suscScale = _scale * 3;
      var _tEnd  = ee.Date(TDA.today || '2026-07-15');
      var _tStart = _tEnd.advance(-(TDA.windowDays || 75), 'day');
      print('TDA v6.0 export | ' + _slug + ' | CRS ' + _crs + ' | SCALE ' + _scale
            + ' m | km2 ' + Math.round(_area / 1e6));

      var _dw   = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1').filterBounds(aoi).filterDate(_tStart, _tEnd);
      var _fuel = _dw.select(['trees', 'grass', 'shrub_and_scrub']).median()
                     .reduce(ee.Reducer.sum()).rename('fuel').clip(aoi);
      var _built = _dw.select('built').median().rename('built_p').clip(aoi);
      var _water = _dw.select('water').median().rename('water_p').clip(aoi);
      var _ndvi = ee.ImageCollection('MODIS/061/MOD13Q1').filterDate(_tStart, _tEnd)
                    .select('NDVI').max().multiply(1e-4).rename('ndvi_peak').clip(aoi);
      var _dem  = ee.Image('USGS/SRTMGL1_003');
      var _elev = _dem.rename('elev').clip(aoi);
      var _slope = ee.Terrain.slope(_dem).rename('slope').clip(aoi);
      var _mod09 = ee.ImageCollection('MODIS/061/MOD09GA').filterDate(_tEnd.advance(-48, 'day'), _tEnd);
      var _ndwi = _mod09.map(function (im) {
        var nir = im.select('sur_refl_b02').multiply(1e-4), sw = im.select('sur_refl_b06').multiply(1e-4);
        return nir.subtract(sw).divide(nir.add(sw).max(1e-4)).rename('ndwi');
      }).median();
      var _ndwiDry = _ndwi.multiply(-1).unitScale(-0.4, 0.3).clamp(0, 1)
                       .reproject({crs: _crs, scale: 500}).rename('ndwi_dry').clip(aoi);
      var _context = _ndvi.addBands(_elev).addBands(_slope).addBands(_built).addBands(_water).addBands(_ndwiDry);
      var _susc = ee.Image(finalThreatFine).rename('susceptibility').clip(aoi);

      Export.image.toDrive({image: _fuel.toFloat(),    description: _slug + '_fuel_stack',
        fileNamePrefix: _slug + '_fuel_stack',     region: aoi, scale: _scale,     crs: _crs, maxPixels: 1e10});
      Export.image.toDrive({image: _context.toFloat(), description: _slug + '_context',
        fileNamePrefix: _slug + '_context',        region: aoi, scale: _scale,     crs: _crs, maxPixels: 1e10});
      Export.image.toDrive({image: _susc.toFloat(),    description: _slug + '_susceptibility',
        fileNamePrefix: _slug + '_susceptibility', region: aoi, scale: _suscScale, crs: _crs, maxPixels: 1e10});

      if (TDA.exportFires) {
        var _fStart = _tEnd.advance(-(TDA.fireYearsBack || 8), 'year');
        var _firms = ee.ImageCollection('FIRMS').filterDate(_fStart, _tEnd).select('T21')
                       .map(function (im) { return im.gt(0); }).sum();
        var _burn  = ee.ImageCollection('MODIS/061/MCD64A1').filterDate(_fStart, _tEnd).select('BurnDate')
                       .map(function (im) { return im.gt(0); }).sum();
        var _fires = _firms.unmask(0).add(_burn.unmask(0)).rename('fire_count').clip(aoi);
        Export.image.toDrive({image: _fires.toFloat(), description: _slug + '_fires',
          fileNamePrefix: _slug + '_fires', region: aoi, scale: _scale, crs: _crs, maxPixels: 1e10});
      }

      if (TDA.exportScars) {
        // Sentinel-2 dNBR scars: NBR one year ago (pre) minus NBR now (post).
        // High dNBR = vegetation loss = burn; catches the small fires MODIS misses.
        // MEMORY-SAFE: SCL cloud mask + median REPROJECTED to the export scale, so
        // the composite is not evaluated at native 10 m (the cause of the
        // "User memory limit exceeded" error).
        var _scarScale = Math.max(30, _scale);
        var _s2mask = function (im) {
          var scl = im.select('SCL');
          return im.updateMask(scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(11)));
        };
        var _s2 = function (a, b) {
          return ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(aoi).filterDate(a, b)
            .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30)).map(_s2mask)
            .map(function (im) { return im.normalizedDifference(['B8', 'B12']).rename('nbr'); })
            .median().reproject({crs: _crs, scale: _scarScale});
        };
        var _dnbr = _s2(_tStart.advance(-1, 'year'), _tEnd.advance(-1, 'year'))
                      .subtract(_s2(_tStart, _tEnd)).rename('dnbr_scar').clip(aoi);
        Export.image.toDrive({image: _dnbr.toFloat(), description: _slug + '_scars_s2',
          fileNamePrefix: _slug + '_scars_s2', region: aoi, scale: _scarScale, crs: _crs, maxPixels: 1e10});
        print('TDA v6.0 scars: Sentinel-2 dNBR, cloud-masked, at ' + _scarScale + ' m');
      }
    }
    // ================= end TDA v6.0 EXPORT =================


  });

}

// =====================================================
// === runFloodModel (from DEV flood, unified edition) =
// =====================================================

function runFloodModel(s){
  var modelClass            = s.modelClass || 'bayesian';   // 'simple' | 'bayesian'
  var runMode               = s.runMode;
  var COUNTRY_SIZE_PROFILE  = s.COUNTRY_SIZE_PROFILE;
  var PRIOR_BALANCE_MODE    = s.PRIOR_BALANCE_MODE || 'balanced';
  var ensoPhase             = s.ensoPhase || 'la_nina';
  var vizLayers             = s.vizLayers || 'posterior_only';
  var DEBUG                 = (runMode === 'debugging');
  var IS_SIMPLE             = (modelClass === 'simple');
  var IS_ONSET_GATED        = (modelClass === 'onset_gated');   // v2

  print('=== MODEL CLASS:', modelClass, '===');

  var STAGE = {
    // In simple mode, skip the Bayesian apparatus entirely. Priors / calibration /
    // posterior fusion are all bypassed; the final threat is the 6-component
    // hazard index, smoothed and percentile-stretched to [0,1] for display +
    // exposure weighting. This matches the original Capybara flood-damage flow.
    // Onset-gated (v2) skips it too: its susceptibility term IS the prior, and
    // it is a static physical layer rather than an event archive.
    computeFloodDensity:     !IS_SIMPLE && !IS_ONSET_GATED,
    computeEmbeddingPriors:  !IS_SIMPLE && !IS_ONSET_GATED && s.useEmbeddingPriors === true,
    computeCalibration:      !IS_SIMPLE && !IS_ONSET_GATED && s.useCalibration === true,
    computePosterior:        !IS_SIMPLE && !IS_ONSET_GATED,
    buildDamageUI:           true,
    showComponents:          s.showComponents === true,
    exportOutputs:           s.exportOutputs === true
  };

  // ---- CONFIG ----
  var CFG = (function(){
    var cfg = {
      fineScale: 750, displayScale: 3000, fineCrs: 'EPSG:4326', smoothMeters: 500,
      maxForecastHours: 168, maxPixels: 1e13,
      basinScale: 5000,
      // priors
      embYear: 2022, embSignatureN: 2500, embSeed: 13, priorSmoothMeters: 3000,
      floodDensityKernelMeters: 50000, floodDensitySmoothMeters: 25000, floodDensityPctlHi: 98,
      wPriorFloodEmb: 1.00, wPriorAllHazard: 0.45, wPriorFloodDens: 0.65,
      priorStrength: 1.00, hazardWeight: 1.10,
      // hazard -> likelihood
      likePctlLo: 5, likePctlHi: 95, hazardSharpness: 2.0,
      // calibration
      calibBins: 20, posBufferMeters: 10000, calibPosN: 400,
      negMultiplier: 2, calibOversampleNeg: 3, calibSampleScale: 6000,
      laplaceAlpha: 1.0, calibStrength: 1.0,
      probEps: 0.001,
      // --- prior tempering (anti history-dominance), see banner ---
      // priorFloorP/priorCeilP: raw priors are AOI-recentered onto this band,
      //   so absence of recorded events = mild evidence (odds ~1:4), not zero.
      //   The 1985-2016 flood archive undercounts rural Latin American events
      //   badly, so this floor is also an observation-bias correction.
      // priorClampEps: hard clamp on the prior at fusion time (~+/-2.94 logits
      //   max, vs ~+/-6.9 for the forecast likelihood).
      priorFloorP: 0.20, priorCeilP: 0.80, priorClampEps: 0.05,
      // statsScale: AOI-wide percentile/statistics reducer scale.
      // exposureScale: common grid for the single-pass exposure stack.
      // Both are raised by the big/huge profiles below.
      statsScale: 6000, exposureScale: 1000,
      // exposure scales (the POPULATION scale fix matters here)
      populationScale: 100,                 // WorldPop 100m native; explicit reproject below
      croplandScale: 500, urbanScale: 500,
      oilPalmScale: 250, protectedAreaScale: 500, builtupScale: 500,
      lineBufferMeters: 250,
      gridRasterScale:  2500,
      roadRasterScale:  6000,
      pointSampleScale: 250,
      aggScaleMax: 20000
    };
    if (runMode === 'fast') {
      cfg.fineScale = 2000; cfg.displayScale = 8000; cfg.smoothMeters = 300;
      cfg.maxForecastHours = 72; cfg.embSignatureN = 1500;
      cfg.calibPosN = 250; cfg.calibSampleScale = 8000;
    }
    if (runMode === 'robust') {
      cfg.fineScale = 500; cfg.displayScale = 2000; cfg.smoothMeters = 750;
      cfg.maxPixels = 1e13; cfg.embSignatureN = 6000;
      cfg.calibPosN = 600; cfg.calibSampleScale = 5000;
    }
    if (runMode === 'debugging') {
      cfg.fineScale = 3000; cfg.displayScale = 12000; cfg.smoothMeters = 0;
      cfg.maxForecastHours = 24; cfg.embSignatureN = 500;
      cfg.hazardSharpness = 1.2; cfg.calibBins = 15; cfg.calibPosN = 250;
      cfg.calibSampleScale = 7000;
    }
    return cfg;
  })();

  // ---- Apply prior-balance profile ----
  // RETUNED (see banner): same retune as the wildfire runner.
  // balanced 0.55/1.6/0.5, hazard_dominant 0.30/2.0/0.4, prior_dominant unchanged.
  (function applyPriorBalance() {
    if (PRIOR_BALANCE_MODE === 'prior_dominant') {
      CFG.wPriorFloodEmb = 1.0; CFG.wPriorAllHazard = 0.45; CFG.wPriorFloodDens = 0.8;
      CFG.priorStrength = 1.0;  CFG.hazardWeight = 1.0;     CFG.calibStrength = 0.8;
      CFG.priorSmoothMeters = 3500;
      CFG.likePctlLo = 5; CFG.likePctlHi = 95; CFG.hazardSharpness = 1.8;
      print('PRIOR_BALANCE: prior_dominant — structural susceptibility dominates.');
    } else if (PRIOR_BALANCE_MODE === 'hazard_dominant') {
      CFG.wPriorFloodEmb = 0.6; CFG.wPriorAllHazard = 0.2;  CFG.wPriorFloodDens = 0.4;
      CFG.priorStrength = 0.3;  CFG.hazardWeight = 2.0;     CFG.calibStrength = 0.4;
      CFG.priorSmoothMeters = 2000;
      CFG.likePctlLo = 10; CFG.likePctlHi = 90; CFG.hazardSharpness = 3.2;
      print('PRIOR_BALANCE: hazard_dominant — forecast hazard dominates.');
    } else {
      CFG.wPriorFloodEmb = 0.8; CFG.wPriorAllHazard = 0.35; CFG.wPriorFloodDens = 0.6;
      CFG.priorStrength = 0.55; CFG.hazardWeight = 1.6;     CFG.calibStrength = 0.5;
      CFG.priorSmoothMeters = 2500;
      CFG.likePctlLo = 8; CFG.likePctlHi = 92; CFG.hazardSharpness = 2.5;
      print('PRIOR_BALANCE: balanced — operational default (retuned).');
    }
  })();

  // ---- AOI ----
  // Built by the shared helper (same geometry the auto-profile measured;
  // honors the sub-region selector).
  var aoi = buildAoiGeom(s);

  // ---- SIZE PROFILE (standard | big_country | huge_country) ----
  var SIZE_TIER = (COUNTRY_SIZE_PROFILE === 'huge_country') ? 2 :
                  (COUNTRY_SIZE_PROFILE === 'big_country')  ? 1 : 0;
  if (SIZE_TIER >= 1) {
    CFG.fineScale = Math.max(CFG.fineScale, 3000);
    CFG.displayScale = Math.max(CFG.displayScale, 20000);
    CFG.statsScale = Math.max(CFG.statsScale, 25000);
    CFG.exposureScale = Math.max(CFG.exposureScale, 3000);
    CFG.populationScale = Math.max(CFG.populationScale, 5000);
    CFG.basinScale = Math.max(CFG.basinScale, 10000);
    CFG.maxForecastHours = Math.min(CFG.maxForecastHours, 72);
    STAGE.computeEmbeddingPriors = false; STAGE.computeCalibration = false;
    print('BIG COUNTRY MODE active — embeddings + calibration auto-disabled.');
  }
  if (SIZE_TIER >= 2) {
    CFG.fineScale = Math.max(CFG.fineScale, 6000);
    CFG.displayScale = Math.max(CFG.displayScale, 30000);
    CFG.statsScale = Math.max(CFG.statsScale, 50000);
    CFG.exposureScale = Math.max(CFG.exposureScale, 6000);
    CFG.populationScale = Math.max(CFG.populationScale, 10000);
    CFG.basinScale = Math.max(CFG.basinScale, 20000);
    CFG.maxForecastHours = Math.min(CFG.maxForecastHours, 48);
    print('HUGE COUNTRY MODE active — coarsest interactive tier. ' +
          'Tip: pick a sub-region in the panel to run it at full resolution.');
  }

  // v5.1: removed (legacy country-scale zoom; resolveProfileAndRun already framed the AOI).
  Map.addLayer(
    ee.Image().byte().paint(ee.FeatureCollection(aoi.simplify((SIZE_TIER >= 1) ? 20000 : 5000)), 1, 2),
    {palette:['00aaff']}, 'AOI outline', false
  );

  // ---- ENSO years ----
  var ensoYears = getEnsoYears(ensoPhase);
  if (!ensoYears.length) ensoYears = getEnsoYears('all_years');
  var ensoLabel = getEnsoYearsLabel(ensoPhase);
  print('=== FORECAST HORIZON:', s.forecastHorizon, '===');
  print('=== ENSO PHASE:', ensoPhase, '| Baseline years:', ensoLabel, '===');

  // Convenience locals
  var fineScale    = CFG.fineScale;
  var fineCrs      = CFG.fineCrs;
  var displayScale = CFG.displayScale;
  var smoothMeters = CFG.smoothMeters;
  var maxPixels    = CFG.maxPixels;

  // ============================================================
  // ======================== DATASETS ==========================
  // ============================================================

  var chirps    = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY');
  // Basin granularity scales with AOI size: per-basin precip-deviation
  // statistics over level-12 basins are intractable for Brazil-class AOIs.
  var basinLevel = (SIZE_TIER >= 2) ? 'level07' : (SIZE_TIER >= 1) ? 'level10' : 'level12';
  var basinFC   = ee.FeatureCollection('WWF/HydroATLAS/v1/Basins/' + basinLevel).filterBounds(aoi);
  print('Basin level for precip deviation:', basinLevel);
  var srtm      = ee.Image('CGIAR/SRTM90_V4').clip(aoi);
  var gsw       = ee.Image('JRC/GSW1_3/GlobalSurfaceWater').clip(aoi);
  var forestCh  = ee.Image('UMD/hansen/global_forest_change_2021_v1_9').clip(aoi);
  var smIC      = ee.ImageCollection('NASA/SMAP/SPL4SMGP/007').filterBounds(aoi);
  // v2: DMSP-OLS ENDS IN 2013. Replaced by VIIRS DNB monthly (avg_rad),
  // trailing 12 months. The downstream unitScale is retuned for avg_rad's
  // nW/cm2/sr range (0-60 covers rural through dense urban).
  var nightImg  = v2Nightlights(aoi);

  // Historical event points (priors)
  var floodEventsFC = ee.FeatureCollection('projects/sat-io/open-datasets/events/large_flood_events_1985-2016')
                       .filterBounds(aoi);
  var gdisFC        = ee.FeatureCollection('projects/sat-io/open-datasets/gdis_1960-2018').filterBounds(aoi);
  var landslideFC   = ee.FeatureCollection('projects/sat-io/open-datasets/events/global_landslide_1970-2019').filterBounds(aoi);
  var allHazardFC   = floodEventsFC.merge(gdisFC).merge(landslideFC);

  // Google Satellite Embedding for embedding priors
  var embIC = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL');

  // Exposure datasets
  // NOTE: Use .first() unfiltered so we always get a usable population image
  // even when the GPWv4 year filter would otherwise empty the collection.
  var _wpop = ee.ImageCollection('WorldPop/GP/100m/pop').filterBounds(aoi);
  var _wpopYear = ee.Number(_wpop.aggregate_max('year'));
  var population_count = ee.Image(_wpop.filter(ee.Filter.eq('year', _wpopYear))
                          .mosaic()).rename('population_count').clip(aoi);
  var LC = v2Landcover(2023, aoi);   // v2: MCD12Q1 061, current
  var croplandBool = LC.eq(12).or(LC.eq(14)).rename('cropland');
  var urbanBool    = LC.eq(13).rename('urban');
  var oilPalmIC    = ee.ImageCollection('BIOPAMA/GlobalOilPalm/v1').select('classification');
  var oilPalmMosaic= oilPalmIC.mosaic().clip(aoi);
  var oilPalmBool  = oilPalmMosaic.eq(1).or(oilPalmMosaic.eq(2)).rename('oilpalm');
  var protectedAreas = ee.FeatureCollection('WCMC/WDPA/current/polygons').filterBounds(aoi);
  var protectedBool  = ee.Image().byte().paint(protectedAreas, 1).clip(aoi).eq(1).rename('protected');
  // v2: GHSL P2023A (built surface, 100 m) replaces the 2016 release.
  var builtupBool    = v2BuiltupBool(aoi).rename('builtup');
  var electricGrid   = ee.FeatureCollection('projects/sat-io/open-datasets/predictive-global-power-system/distribution-transmission-lines')
                        .merge(ee.FeatureCollection('projects/sat-io/open-datasets/facebook/gmv_grid'))
                        .filterBounds(aoi);
  var oilInfrastructure = ee.FeatureCollection('projects/sat-io/open-datasets/OGIM/oil_and_natural_gas_wells').filterBounds(aoi);
  // Roads: GRIP4 merged regional vectors (was Central-South-America only,
  // which silently emptied the roads row outside Latin America).
  var roads = grip4AllRoads(aoi);
  var powerPlants = ee.FeatureCollection('WRI/GPPD/power_plants').filterBounds(aoi);
  function fuelIsLike(prop, candidates) {
    var fs = candidates.map(function(s){ return ee.Filter.eq(prop, s); });
    var f = fs[0];
    for (var i=1; i<fs.length; i++) f = ee.Filter.or(f, fs[i]);
    return f;
  }
  var wind_farms  = powerPlants.filter(fuelIsLike('fuel1', ['Wind','WIND','wind','Wind ']));
  var solar_farms = powerPlants.filter(fuelIsLike('fuel1', ['Solar','SOLAR','solar','Solar PV','SolarPV','PV']));

  // ============================================================
  // ======================== HELPERS ===========================
  // ============================================================

  function smapRecentMean(endDate) {
    var start = endDate.advance(-30, 'day');
    var ic = smIC.filterDate(start, endDate).select('sm_surface');
    return ee.Image(ee.Algorithms.If(
      ic.size().gt(0),
      ic.mean(),
      ee.Image.constant(0.2)
    )).rename('sm_surface').unmask(0);
  }

  function clampProb(p){ return p.clamp(CFG.probEps, 1 - CFG.probEps); }
  function logit(p){ p = clampProb(p); return p.divide(ee.Image(1).subtract(p)).log(); }
  function sigmoid(x){ return ee.Image(1).divide(ee.Image(1).add(x.multiply(-1).exp())); }

  // Hard odds cap for the PRIOR only (likelihood keeps the tighter probEps).
  function clampPriorProb(p){ return p.clamp(CFG.priorClampEps, 1 - CFG.priorClampEps); }

  // rescalePrior: recenter a raw prior inside the AOI and bound its odds.
  // Same rationale as the wildfire runner: raw density priors sit near 0
  // almost everywhere and embedding-similarity priors sit high almost
  // everywhere, so unrescaled logit fusion lets the historical archive
  // dominate the posterior. Maps the AOI's P10-P90 onto
  // [priorFloorP, priorCeilP].
  function rescalePrior(pRaw01, region, name){
    var pctScaleLocal = Math.max(CFG.statsScale, 6000);
    var d = pRaw01.reduceRegion({
      reducer: ee.Reducer.percentile([10, 90]), geometry: region,
      scale: pctScaleLocal, crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true
    });
    var vals = ee.Dictionary(d).values();
    var lo = ee.Number(ee.Algorithms.If(vals.length().gt(0), vals.get(0), 0));
    var hi = ee.Number(ee.Algorithms.If(vals.length().gt(1), vals.get(1), lo.add(1)));
    var hiSafe = lo.add(hi.subtract(lo).max(1e-6));
    var span = CFG.priorCeilP - CFG.priorFloorP;
    return pRaw01.unitScale(lo, hiSafe).clamp(0, 1)
      .multiply(span).add(CFG.priorFloorP).rename(name);
  }

  function toDisplaySafe(imgFine){
    return imgFine.unmask(0)
      .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 2048})
      .reproject({crs: fineCrs, scale: displayScale});
  }

  // ============================================================
  // ============ ENSO-FILTERED CHIRPS BASELINE =================
  // ============================================================

  function chirpsBaselineForWindow(start, end) {
    var ic = ee.ImageCollection([]);
    var startMonth = start.get('month');
    var startDay   = start.get('day');
    var endMonth   = end.get('month');
    var endDay     = end.get('day');
    for (var i = 0; i < ensoYears.length; i++) {
      var y = ensoYears[i];
      var s2 = ee.Date.fromYMD(y, startMonth, startDay);
      var e2 = ee.Date.fromYMD(y, endMonth, endDay);
      ic = ic.merge(chirps.filterDate(s2, e2));
    }
    return ee.Image(ee.Algorithms.If(
      ic.size().gt(0),
      ic.select('precipitation').sum().rename('baseline_precip'),
      ee.Image.constant(0.01).rename('baseline_precip').clip(aoi)
    ));
  }

  // ============================================================
  // ============ FORECAST PRECIP BUILDER (4 MODES) =============
  // ============================================================

  function buildForecastPrecip(onReady) {

    // ---- SHORT TERM: GFS ----
    if (s.forecastHorizon === 'short_term') {
      var gfs = ee.ImageCollection('NOAA/GFS0P25');
      var latestCT = ee.Date(ee.Algorithms.If(
        gfs.aggregate_max('creation_time'),
        gfs.aggregate_max('creation_time'),
        gfs.aggregate_max('system:time_start')
      ));
      var run = gfs.filter(ee.Filter.eq('creation_time', latestCT.millis()));
      run = ee.ImageCollection(ee.Algorithms.If(
        run.size().gt(0), run,
        gfs.filterDate(latestCT.advance(-2, 'day'), latestCT.advance(8, 'day'))
      ));
      var fc = run.filter(ee.Filter.gt('forecast_hours', 0))
                  .filterBounds(aoi)
                  .filter(ee.Filter.lte('forecast_hours', CFG.maxForecastHours))
                  .sort('forecast_hours');
      var imgList = fc.toList(fc.size());
      var iter = ee.List(imgList).iterate(function(curr, prev){
        prev = ee.Dictionary(prev);
        curr = ee.Image(curr);
        var F = ee.Number(curr.get('forecast_hours'));
        var N = F.subtract(1).mod(6).add(1);
        var isFirst = N.eq(1);
        var cum = curr.select('total_precipitation_surface');
        var prevCum = ee.Image(prev.get('prevCum'));
        var inc = ee.Image(ee.Algorithms.If(isFirst, cum, cum.subtract(prevCum)));
        return ee.Dictionary({prevCum: cum, inc: ee.List(prev.get('inc')).add(inc)});
      }, ee.Dictionary({prevCum: ee.Image.constant(0), inc: ee.List([])}));
      var precipInc = ee.List(ee.Dictionary(iter).get('inc'));
      var accumulated = ee.Image(ee.Algorithms.If(
        precipInc.size().gt(0),
        ee.ImageCollection(precipInc).sum(),
        ee.Image.constant(5)
      )).rename('precipitation');

      var firstImg = ee.Image(imgList.get(0));
      var lastImg  = ee.Image(imgList.get(imgList.size().subtract(1)));
      var startD   = ee.Date(firstImg.get('creation_time'))
                       .advance(ee.Number(firstImg.get('forecast_hours')), 'hour');
      var endD     = ee.Date(lastImg.get('creation_time'))
                       .advance(ee.Number(lastImg.get('forecast_hours')), 'hour');

      fc.size().evaluate(function(n){
        print('[GFS] forecast images:', n);
        if (!n) {
          onReady(ee.Image.constant(5).rename('precipitation').clip(aoi),
                  chirpsBaselineForWindow(ee.Date(Date.now()), ee.Date(Date.now()+7*86400000)),
                  latestCT, 'GFS short-term (no data)');
        } else {
          onReady(accumulated.clip(aoi), chirpsBaselineForWindow(startD, endD), latestCT,
                  'GFS short-term (' + CFG.maxForecastHours + 'h)');
        }
      });

    // ---- SHORT TERM: WeatherNext 2 ----
    } else if (s.forecastHorizon === 'short_term_wn2') {
      var WN2_ID = 'projects/gcp-public-data-weathernext/assets/weathernext_2_0_0';
      var wn2Raw = ee.ImageCollection(WN2_ID);

      wn2Raw.limit(1).size().evaluate(function(n){
        if (!n) print('[WN2 DIAG] ACCESS CHECK FAILED. Fill the WeatherNext Data Request form.');
        else    print('[WN2 DIAG] Access OK.');
      });

      var nowMs = Date.now();
      var winDays = 7;
      var winStart = ee.Date(nowMs - winDays * 86400000);
      var winEnd   = ee.Date(nowMs + 86400000);
      var ds = wn2Raw.filterDate(winStart, winEnd);
      ds = ee.ImageCollection(ee.Algorithms.If(
        ds.size().gt(0), ds,
        wn2Raw.filterDate(ee.Date(nowMs - 30 * 86400000), winEnd)
      ));

      var latestInit = ee.Date(ds.aggregate_max('system:time_start'));
      latestInit.format('YYYY-MM-dd HH:mm:ss').evaluate(function(t){ print('[WN2] latest init UTC:', t); });

      var maxLeadH = s.wn2LeadDays * 24;
      var fc = ds
        .filterDate(latestInit, latestInit.advance(1, 'minute'))
        .filter(ee.Filter.gt('forecast_hour', 0))
        .filter(ee.Filter.lte('forecast_hour', maxLeadH));
      fc = ee.ImageCollection(ee.Algorithms.If(
        fc.size().gt(0), fc,
        ds.filterDate(latestInit.advance(-1, 'hour'), latestInit.advance(1, 'hour'))
          .filter(ee.Filter.gt('forecast_hour', 0))
          .filter(ee.Filter.lte('forecast_hour', maxLeadH))
      ));
      fc.size().evaluate(function(n){ print('[WN2] images in lead window:', n); });

      var WN2_SCALE = 25000;
      function pin(img){ return img.reproject({crs:'EPSG:4326', scale: WN2_SCALE}).clip(aoi); }
      var bn = fc.first().bandNames();
      var prBand = ee.String(ee.Algorithms.If(bn.contains('total_precipitation_6hr'), 'total_precipitation_6hr',
        ee.Algorithms.If(bn.contains('total_precipitation'), 'total_precipitation', '')));
      var ensembleSize = 64;
      var precipSum = ee.Image(ee.Algorithms.If(prBand.length().gt(0),
        fc.select([prBand]).sum().rename('precipitation'),
        ee.Image.constant(0.005).rename('precipitation').clip(aoi)));
      var accumulatedMM = pin(precipSum.divide(ensembleSize).multiply(1000)).rename('precipitation');

      var startD = latestInit;
      var endD   = latestInit.advance(s.wn2LeadDays, 'day');

      fc.size().evaluate(function(n){
        if (!n) {
          onReady(ee.Image.constant(5).rename('precipitation').clip(aoi),
                  chirpsBaselineForWindow(ee.Date(Date.now()), ee.Date(Date.now()+7*86400000)),
                  ee.Date(Date.now()), 'WeatherNext 2 (no data - check access)');
        } else {
          onReady(accumulatedMM, chirpsBaselineForWindow(startD, endD), latestInit,
                  'WeatherNext 2 ensemble mean (' + maxLeadH + 'h, ' + s.wn2LeadDays + 'd window)');
        }
      });

    // ---- MEDIUM TERM: CFSv2 (CHIRPS analog) ----
    } else if (s.forecastHorizon === 'medium_term') {
      var today = new Date();
      var startM = today.getMonth() + 1;
      var months = [];
      for (var i = 0; i < s.cfsLookAheadMonths; i++) {
        months.push(((startM - 1 + i) % 12) + 1);
      }
      print('CFSv2 seasonal analog (CHIRPS-based) | months =', months.join(','));

      function chirpsForMonths(years, monthList) {
        var ic = ee.ImageCollection([]);
        for (var yi = 0; yi < years.length; yi++) {
          for (var mi = 0; mi < monthList.length; mi++) {
            var y = years[yi], m = monthList[mi];
            var sD = ee.Date.fromYMD(y, m, 1);
            var eD = sD.advance(1, 'month');
            ic = ic.merge(chirps.filterDate(sD, eD));
          }
        }
        return ee.Image(ee.Algorithms.If(
          ic.size().gt(0),
          ic.select('precipitation').sum().rename('precipitation').divide(years.length),
          ee.Image.constant(50).rename('precipitation').clip(aoi)
        ));
      }
      var fcImg = chirpsForMonths(ensoYears, months);
      var allYears = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
      var baseline = chirpsForMonths(allYears, months).rename('baseline_precip');
      onReady(fcImg.clip(aoi), baseline.clip(aoi), ee.Date(Date.now()),
              'CFSv2 seasonal analog (CHIRPS, months [' + months.join(',') + ']) | ENSO ' + ensoPhase);

    // ---- LONG TERM: CMIP6 ----
    } else {
      var cmip6IC = ee.ImageCollection('NASA/GDDP-CMIP6')
        .filterDate(s.cmip6Year + '-01-01', s.cmip6Year + '-12-31')
        .filter(ee.Filter.eq('model',    s.cmip6Model))
        .filter(ee.Filter.eq('scenario', s.cmip6Scenario))
        .filterBounds(aoi);
      var c6Bands = cmip6IC.first().bandNames();
      var c6Pr = ee.Image(ee.Algorithms.If(c6Bands.contains('pr'),
        cmip6IC.select('pr').mean().multiply(86400 * 365).rename('precipitation'),
        ee.Image.constant(2000).rename('precipitation').clip(aoi)));
      function chirpsAnnualMean(years) {
        var ic = ee.ImageCollection([]);
        for (var i = 0; i < years.length; i++) {
          var y = years[i];
          ic = ic.merge(chirps.filterDate(y + '-01-01', y + '-12-31'));
        }
        return ee.Image(ee.Algorithms.If(
          ic.size().gt(0),
          ic.select('precipitation').sum().rename('baseline_precip').divide(years.length),
          ee.Image.constant(2000).rename('baseline_precip').clip(aoi)
        ));
      }
      var baseline = chirpsAnnualMean(ensoYears);
      cmip6IC.size().evaluate(function(n){
        var label = 'CMIP6 long-term (' + s.cmip6Model + ' / ' + s.cmip6Scenario + ' / ' + s.cmip6Year + ')';
        if (!n) {
          print('No CMIP6 images. Neutral hazard.');
          onReady(ee.Image.constant(2000).rename('precipitation').clip(aoi), baseline.clip(aoi), ee.Date(Date.now()), label + ' [no data]');
        } else {
          onReady(c6Pr.clip(aoi), baseline.clip(aoi), ee.Date(Date.now()), label);
        }
      });
    }
  }

  // ============================================================
  // ============ PRIOR BUILDERS (legacy logic) =================
  // ============================================================

  // Flood density: kernel-smoothed event-point density, normalised by P98
  function floodDensityProb(eventFC, region) {
    var fc = ee.FeatureCollection(eventFC).filterBounds(region);
    var n = fc.size();
    var neutral = ee.Image.constant(0.5).rename('p_flood_density').clip(region)
      .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    return ee.Image(ee.Algorithms.If(n.gt(0), (function(){
      var pts = fc.map(function(f){ return ee.Feature(f.geometry().centroid(1), {v:1}); });
      var img = ee.Image().byte().paint(pts, 'v').clip(region).unmask(0);
      // Coarse working projection for the kernel (see wildfire runner note).
      var densWorkScale = Math.max(displayScale, 6000);
      var dens = img.reproject({crs: fineCrs, scale: densWorkScale}).reduceNeighborhood({
        reducer: ee.Reducer.sum(),
        kernel: ee.Kernel.circle({radius: CFG.floodDensityKernelMeters, units:'meters'})
      }).rename('flood_density');
      if (CFG.floodDensitySmoothMeters > 0) {
        dens = dens.focal_mean({radius: CFG.floodDensitySmoothMeters, units:'meters'});
      }
      var pctDict = dens.reduceRegion({
        reducer: ee.Reducer.percentile([CFG.floodDensityPctlHi]),
        geometry: region,
        scale: Math.max(CFG.statsScale, 5000),
        crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true
      });
      var vals = ee.Dictionary(pctDict).values();
      var hiRaw = ee.Algorithms.If(vals.length().gt(0), vals.get(0), 0);
      var hi = ee.Number(ee.Algorithms.If(hiRaw, hiRaw, 0)).max(1);
      return dens.divide(hi).clamp(0, 1).rename('p_flood_density')
        .clip(region).reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    })(), neutral));
  }

  // Embedding signature prior: cosine similarity of pixel embedding to mean embedding at event centroids
  function getEmbeddingMosaic(year, region) {
    return embIC.filterDate(ee.Date.fromYMD(year,1,1), ee.Date.fromYMD(year,12,31))
                .mosaic().clip(region);
  }
  function embeddingSignaturePriorFromFC(eventFC, region, seed, nLimit, outName) {
    var emb = getEmbeddingMosaic(CFG.embYear, region);
    var bands = emb.bandNames();
    var pts = ee.FeatureCollection(eventFC).filterBounds(region)
      .map(function(f){ return ee.Feature(f.geometry().centroid(1), {}); })
      .randomColumn('r', seed).limit(nLimit, 'r');
    var nPts = pts.size();
    var neutral = ee.Image.constant(0.5).rename(outName || 'prior_emb').clip(region)
      .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
    return ee.Image(ee.Algorithms.If(nPts.gt(0), (function(){
      var samp = emb.sampleRegions({
        collection: pts, properties: [],
        scale: Math.max(displayScale, 6000), geometries: false, tileScale: 8
      });
      var meanDict = ee.Dictionary(bands.iterate(function(b, d){
        b = ee.String(b); d = ee.Dictionary(d);
        return d.set(b, samp.aggregate_mean(b));
      }, ee.Dictionary({})));
      var meanList = meanDict.values(bands);
      var meanImg  = ee.Image.constant(meanList).rename(bands).toFloat();
      var dot   = emb.multiply(meanImg).reduce(ee.Reducer.sum());
      var xN    = emb.pow(2).reduce(ee.Reducer.sum()).sqrt();
      var mN    = meanImg.pow(2).reduce(ee.Reducer.sum()).sqrt();
      var cos   = dot.divide(xN.multiply(mN).max(1e-6));
      var prior = cos.add(1).divide(2).clamp(0, 1)
        .focal_mean({radius: CFG.priorSmoothMeters, units:'meters'})
        .reproject({crs: fineCrs, scale: Math.max(displayScale, 6000)});
      return prior.rename(outName || 'prior_emb');
    })(), neutral));
  }

  // Naive calibration with Laplace-smoothed binning
  function buildPresenceMaskFromPoints(pointsFC, region, bufferMeters) {
    var n = ee.FeatureCollection(pointsFC).filterBounds(region).size();
    var neutral = ee.Image.constant(0).rename('presence').clip(region);
    return ee.Image(ee.Algorithms.If(n.gt(0), (function(){
      var polys = ee.FeatureCollection(pointsFC).filterBounds(region)
        .map(function(f){ return ee.Feature(f.geometry().buffer(bufferMeters), {p:1}); });
      return ee.Image().byte().paint(polys, 'p').clip(region).unmask(0).rename('presence');
    })(), neutral));
  }
  function naiveCalibratePrior(pPriorRaw01, presenceMask01, region) {
    var posN = ee.Number(CFG.calibPosN);
    var negN = posN.multiply(CFG.negMultiplier);
    var negOversample = negN.multiply(CFG.calibOversampleNeg).toInt();
    var posPix = presenceMask01.selfMask().rename('presence').addBands(pPriorRaw01.rename('score'))
      .sample({region: region, scale: CFG.calibSampleScale, numPixels: posN,
        seed: CFG.embSeed + 101, geometries: true, tileScale: 8})
      .map(function(f){ return f.set({label:1}); });
    var bg = ee.FeatureCollection.randomPoints({region: region, points: negOversample, seed: CFG.embSeed + 202, maxError: 1});
    var bgSamp = presenceMask01.rename('presence').addBands(pPriorRaw01.rename('score'))
      .sampleRegions({collection: bg, properties: [], scale: CFG.calibSampleScale, geometries: true, tileScale: 8});
    var neg = bgSamp.filter(ee.Filter.eq('presence', 0)).limit(negN, 'system:index')
      .map(function(f){ return f.set({label:0}); });
    var samples = posPix.merge(neg);
    var B = ee.Number(CFG.calibBins);
    var withBin = samples.map(function(f){
      var b = ee.Number(f.get('score')).multiply(B).floor().min(B.subtract(1)).max(0);
      return f.set({bin: b});
    });
    var binsList = ee.List.sequence(0, B.subtract(1));
    var alpha = ee.Number(CFG.laplaceAlpha);
    var defaultRate = ee.Number(ee.Algorithms.If(withBin.aggregate_mean('label'), withBin.aggregate_mean('label'), 0.5));
    var probByBin = ee.Dictionary(binsList.iterate(function(b, acc){
      b = ee.Number(b); acc = ee.Dictionary(acc);
      var sub = withBin.filter(ee.Filter.eq('bin', b));
      var nTot = ee.Number(sub.size()); var nPos = ee.Number(sub.aggregate_sum('label'));
      var p = ee.Number(ee.Algorithms.If(nTot.gt(0), nPos.add(alpha).divide(nTot.add(alpha.multiply(2))), defaultRate));
      return acc.set(b.format(), p);
    }, ee.Dictionary({})));
    var toProbs = ee.List(binsList.map(function(b){ return ee.Number(probByBin.get(ee.Number(b).format())); }));
    var score  = pPriorRaw01.rename('score').clamp(0, 1);
    var binImg = score.multiply(B).floor().toInt().min(B.subtract(1)).max(0).rename('bin');
    var pCal   = binImg.remap(binsList, toProbs, defaultRate).toFloat().rename('p_prior_cal');
    var w = ee.Number(CFG.calibStrength).max(0).min(1);
    // TUNING: clamp the calibrated probability before taking its logit so that
    // near-0 / near-1 empirical bin rates cannot re-saturate the blended prior.
    var blendedLogit = logit(score).multiply(ee.Image(1).subtract(w))
      .add(logit(pCal.clamp(CFG.priorClampEps, 1 - CFG.priorClampEps)).multiply(w));
    return { p_prior_cal: pCal, p_prior_blended: sigmoid(blendedLogit).rename('p_prior_blended') };
  }

  // ============================================================
  // ============ EXPECTED-EXPOSURE HELPERS =====================
  // ============================================================

  // Population FIX: explicit reproject of both inputs to a common CRS+scale
  // BEFORE multiplying, and supply the same CRS+scale to reduceRegion.
  // This avoids the "implicit reprojection at the wrong scale -> null" failure
  // mode that caused the previous "Population: N/A" output.
  function expectedPopulation(popImage, pPost01, crs, scale) {
    var pop = popImage.rename('pop').unmask(0).reproject({crs: crs, scale: scale});
    var p   = pPost01.rename('p').unmask(0).reproject({crs: crs, scale: scale});
    var wPop = pop.multiply(p).rename('wpop');
    var est   = wPop.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: scale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('wpop');
    var total = pop.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: scale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('pop');
    return {
      expected: ee.Number(ee.Algorithms.If(est, est, 0)),
      total:    ee.Number(ee.Algorithms.If(total, total, 0))
    };
  }

  function forceDefaultProj(img, crs, scale){ return img.setDefaultProjection(ee.Projection(crs).atScale(scale)); }
  function autoAggScale(scaleFine){ return ee.Number(Math.min(CFG.aggScaleMax, scaleFine * Math.sqrt(4096))).divide(1000).round().multiply(1000); }

  function expectedAreaHa(exposureBool01, pPost01, crs, scaleFine) {
    var aggScale = autoAggScale(scaleFine);
    var exp = forceDefaultProj(exposureBool01.unmask(0).rename('exp'), crs, scaleFine);
    var p   = forceDefaultProj(pPost01.unmask(0).rename('p'), crs, scaleFine);
    var wAreaFine = forceDefaultProj(exp.eq(1).multiply(p).multiply(ee.Image.pixelArea()).rename('warea_m2'), crs, scaleFine);
    var wAreaCoarse = wAreaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('warea_m2'),
      wAreaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('warea_m2'),
      0)).divide(1e4);
  }
  function totalAreaHa(exposureBool01, crs, scaleFine) {
    var aggScale = autoAggScale(scaleFine);
    var exp = forceDefaultProj(exposureBool01.unmask(0).rename('exp'), crs, scaleFine);
    var areaFine = forceDefaultProj(exp.eq(1).multiply(ee.Image.pixelArea()).rename('area_m2'), crs, scaleFine);
    var areaCoarse = areaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: aggScale});
    return ee.Number(ee.Algorithms.If(
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('area_m2'),
      areaCoarse.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs, maxPixels: maxPixels, tileScale: 8, bestEffort: true}).get('area_m2'),
      0)).divide(1e4);
  }
  function expectedLineKm(lineFC, pPost01, bufferM, rasterScale, crs) {
    lineFC = ee.FeatureCollection(lineFC).filterBounds(aoi);
    return ee.Number(ee.Algorithms.If(lineFC.size().gt(0), (function(){
      var buffered = lineFC.map(function(f){ return f.buffer(bufferM).set('c',1); });
      var raster = ee.Image().byte().paint(buffered, 'c').clip(aoi).unmask(0).reproject({crs: crs, scale: rasterScale});
      var p = pPost01.unmask(0).reproject({crs: crs, scale: rasterScale});
      var w = raster.multiply(p).multiply(ee.Image.pixelArea()).rename('warea_m2').reproject({crs: crs, scale: rasterScale});
      var agg = autoAggScale(rasterScale);
      var wC = w.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: agg});
      return ee.Number(ee.Algorithms.If(
        wC.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: agg, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'),
        wC.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: agg, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('warea_m2'), 0)
      ).divide(2 * bufferM).divide(1000);
    })(), 0));
  }
  function totalLineKm(lineFC, bufferM, rasterScale, crs) {
    lineFC = ee.FeatureCollection(lineFC).filterBounds(aoi);
    return ee.Number(ee.Algorithms.If(lineFC.size().gt(0), (function(){
      var buffered = lineFC.map(function(f){ return f.buffer(bufferM).set('c',1); });
      var raster = ee.Image().byte().paint(buffered, 'c').clip(aoi).unmask(0).reproject({crs: crs, scale: rasterScale});
      var areaFine = raster.multiply(ee.Image.pixelArea()).rename('area_m2').reproject({crs: crs, scale: rasterScale});
      var agg = autoAggScale(rasterScale);
      var aC = areaFine.reduceResolution({reducer: ee.Reducer.sum(), maxPixels: 4096}).reproject({crs: crs, scale: agg});
      return ee.Number(ee.Algorithms.If(
        aC.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: agg, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'),
        aC.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: agg, crs: crs, maxPixels: maxPixels, tileScale: 16, bestEffort: true}).get('area_m2'), 0)
      ).divide(2 * bufferM).divide(1000);
    })(), 0));
  }
  function expectedPointCount(pointsFC, pPost01, sampleScale, crs) {
    pointsFC = ee.FeatureCollection(pointsFC).filterBounds(aoi);
    var total = pointsFC.size();
    return ee.Dictionary(ee.Algorithms.If(total.gt(0), (function(){
      var pImg = pPost01.unmask(0).rename('p').reproject({crs: crs, scale: sampleScale});
      var samp = pImg.sampleRegions({collection: pointsFC, properties: [], scale: sampleScale, tileScale: 8});
      return ee.Dictionary({expected: ee.Number(samp.aggregate_sum('p')), total: total});
    })(), ee.Dictionary({expected: 0, total: 0})));
  }

  // ---- UI heatmap helpers (matching wildfire/old-flood style) ----
  function clampJs(x, lo, hi){ return Math.max(lo, Math.min(hi, x)); }
  function heatColor(pct){ var t = clampJs(pct/100, 0, 1); var g = Math.round(255 - t*135); var b = g; return 'rgb(255,'+g+','+b+')'; }
  function makeHeaderCell(text, w){ return ui.Label(text, {margin:'0', padding:'6px', textAlign:'center', width:(w||240)+'px', border:'1px solid #d0d0d0', backgroundColor:'#eef4fa', fontWeight:'bold', fontSize:'12px'}); }
  function makeRowLabel(text){ return ui.Label(text, {margin:'0', padding:'6px', textAlign:'left', width:'260px', border:'1px solid #d0d0d0', backgroundColor:'#f7f7f7', fontWeight:'bold', fontSize:'12px'}); }
  function makeCell(text){ return ui.Label(text || '...', {margin:'0', padding:'6px', textAlign:'right', width:'360px', border:'1px solid #e0e0e0', backgroundColor:'#ffffff', fontSize:'12px'}); }
  function setCell(cell, e, t, fmt){
    var ev = Number(e || 0), tv = Number(t || 0);
    if (tv <= 0) { cell.setValue('N/A'); cell.style().set({backgroundColor:'#eee', color:'#444'}); return; }
    var pct = (ev / tv) * 100;
    cell.setValue(pct.toFixed(2) + '%  ·  ' + fmt(ev) + '  (of ' + fmt(tv) + ')');
    cell.style().set({backgroundColor: heatColor(pct), color: '#111'});
  }
  function fmtPpl(x){ return Math.round(x).toLocaleString() + ' ppl'; }
  function fmtHa(x){ return Number(x).toFixed(2) + ' ha'; }
  function fmtKm(x){ return Number(x).toFixed(2) + ' km'; }
  function fmtCount(x){ return Math.round(x).toLocaleString() + ' sites'; }

  // ============================================================
  // ============ BUILD PRIORS (cheap, computed once) ===========
  // ============================================================

  var pFloodDens = ee.Image.constant(0.5).rename('p_flood_density').clip(aoi);
  var pFloodEmb  = ee.Image.constant(0.5).rename('p_flood_emb').clip(aoi);
  var pAllEmb    = ee.Image.constant(0.5).rename('p_all_emb').clip(aoi);

  if (STAGE.computeFloodDensity)    pFloodDens = floodDensityProb(floodEventsFC, aoi);
  // v2: RF classifier on the embedding bands (see wildfire runner note).
  if (STAGE.computeEmbeddingPriors) {
    pFloodEmb = embeddingRFPrior(floodEventsFC, aoi, CFG.embSeed + 1, CFG.embSignatureN, 'p_flood_emb');
    pAllEmb   = embeddingRFPrior(allHazardFC,   aoi, CFG.embSeed + 2, CFG.embSignatureN, 'p_all_emb');
  }

  // TUNING: recenter each raw prior onto a bounded [priorFloorP, priorCeilP] band
  // before fusion. The flood archives (DFO 1985-2016, GDIS, landslide catalog)
  // suffer strong observation bias: "no recorded event" mostly means "nobody
  // reported it", not "no risk". Rescaling stops the skewed raw distributions
  // (density piled at 0, embedding similarity piled near 1) from saturating
  // the prior logit.
  if (STAGE.computeFloodDensity)    pFloodDens = rescalePrior(pFloodDens, aoi, 'p_flood_density');
  if (STAGE.computeEmbeddingPriors) {
    pFloodEmb = rescalePrior(pFloodEmb, aoi, 'p_flood_emb');
    pAllEmb   = rescalePrior(pAllEmb,   aoi, 'p_all_emb');
  }

  // TUNING: weighted MEAN of logits instead of weighted SUM.
  // The old sum (weights totalling up to 2.1) double-counted the same
  // historical signal across the three components and saturated the prior.
  // Inactive components carry weight 0 so the mean stays correct.
  var wEmbFl  = STAGE.computeEmbeddingPriors ? CFG.wPriorFloodEmb  : 0;
  var wAllFl  = STAGE.computeEmbeddingPriors ? CFG.wPriorAllHazard : 0;
  var wDensFl = STAGE.computeFloodDensity    ? CFG.wPriorFloodDens : 0;
  var wSumFl  = Math.max(wEmbFl + wAllFl + wDensFl, 1e-6);
  var priorLogit = logit(clampProb(pFloodEmb)).multiply(wEmbFl)
                .add(logit(clampProb(pAllEmb)).multiply(wAllFl))
                .add(logit(clampProb(pFloodDens)).multiply(wDensFl))
                .divide(wSumFl);
  var pPriorRaw = sigmoid(priorLogit.multiply(CFG.priorStrength)).rename('p_prior_raw');

  var pPriorForFusion = pPriorRaw.rename('p_prior');
  if (STAGE.computeCalibration) {
    var presenceMask = buildPresenceMaskFromPoints(floodEventsFC, aoi, CFG.posBufferMeters);
    var calib = naiveCalibratePrior(pPriorRaw, presenceMask, aoi);
    pPriorForFusion = calib.p_prior_blended.rename('p_prior');
  }

  print('Flood event points used for priors:', floodEventsFC.size());
  print('All hazard points (priors):', allHazardFC.size());

  // ============================================================
  // ============ KICK OFF FORECAST -> THEN FUSE ================
  // ============================================================

  buildForecastPrecip(function(accumulatedPrecip, baselinePrecip, anchorDate, forecastLabel) {
    print('Forecast precipitation ready:', forecastLabel);

    // ---- Per-basin deviation (legacy) ----
    var basinsFC = basinFC.map(function(f) {
      var fp = accumulatedPrecip.reduceRegion({
        reducer: ee.Reducer.mean(), geometry: f.geometry(),
        scale: CFG.basinScale, maxPixels: 1e10, bestEffort: true
      }).get('precipitation');
      var bp = baselinePrecip.reduceRegion({
        reducer: ee.Reducer.mean(), geometry: f.geometry(),
        scale: CFG.basinScale, maxPixels: 1e10, bestEffort: true
      }).get('baseline_precip');
      fp = ee.Number(ee.Algorithms.If(fp, fp, 0)).max(0);
      bp = ee.Number(ee.Algorithms.If(bp, bp, 0.01)).max(0.01);
      var dev = fp.subtract(bp).divide(bp).multiply(100);
      return f.set('precipDeviation', dev);
    });

    var deviationImg = ee.Image.constant(0).float()
      .paint({featureCollection: basinsFC, color: 'precipDeviation'})
      .rename('precipDeviation')
      .reproject({crs: fineCrs, scale: CFG.basinScale})
      .unmask(0)
      .clip(aoi);

    // ---- Hazard components (6-term, same as legacy) ----
    var precipZ = accumulatedPrecip.unitScale(0, 200).multiply(4).add(1);
    var risk1   = precipZ.multiply(3.20);
    var risk1Adj= risk1.multiply(deviationImg.divide(100).add(1));

    var slope    = ee.Terrain.slope(srtm).rename('slope');
    var slopeZ   = slope.unitScale(0, 10).multiply(4).add(1).unitScale(1, 2.29).multiply(4).add(1);
    var risk2    = slopeZ.multiply(0.0495);

    var nightMean = nightImg.resample('bilinear').clip(aoi).rename('night');   // v2: VIIRS avg_rad
    var nightZ    = nightMean.unitScale(0, 60).multiply(4).add(1).unitScale(1.01, 1.102).multiply(4).add(1);
    var risk3     = nightZ.multiply(0.0015);

    var change    = gsw.select('change_abs').unmask(0);
    var changeZ   = change.unitScale(-50, 50).multiply(4).add(1).unitScale(-2.12, 6.99).multiply(4).add(1);
    var risk4     = changeZ.multiply(1.9);

    var lossImg   = forestCh.select('loss').unmask(0);
    var risk5     = lossImg.multiply(0.10);

    var smSurface = smapRecentMean(anchorDate);
    var risk6     = smSurface.multiply(3.2);

    // ---- Hazard index -> p_like ----
    var hazardIndex = risk1Adj.subtract(risk2).add(risk3).subtract(risk4).add(risk5).add(risk6)
                              .rename('hazard_index_raw');
    var hazardFine = hazardIndex
      .resample('bilinear')
      .reproject({crs: fineCrs, scale: fineScale})
      .rename('hazard_index');
    if (smoothMeters && smoothMeters > 0) {
      hazardFine = hazardFine
        .focal_mean({radius: smoothMeters, units: 'meters'})
        .reproject({crs: fineCrs, scale: fineScale})
        .rename('hazard_index');
    }

    var pctScale = (SIZE_TIER >= 1) ? CFG.statsScale : fineScale;
    var pct = hazardFine.reduceRegion({
      reducer: ee.Reducer.percentile([CFG.likePctlLo, CFG.likePctlHi]),
      geometry: aoi, scale: pctScale, crs: fineCrs, maxPixels: maxPixels, tileScale: 8, bestEffort: true
    });
    var pctVals = ee.Dictionary(pct).values();
    var hLo = ee.Number(ee.Algorithms.If(pctVals.length().gt(0), pctVals.get(0), 0));
    var hHi = ee.Number(ee.Algorithms.If(pctVals.length().gt(1), pctVals.get(1), hLo.add(1)));
    var hHiSafe = hLo.add(hHi.subtract(hLo).max(1e-6));
    var pLikeBase = hazardFine.unitScale(hLo, hHiSafe).clamp(0, 1);
    var pLike = sigmoid(pLikeBase.subtract(0.5).multiply(CFG.hazardSharpness * 4.0));
    pLike = clampProb(pLike).rename('p_like');

    // ---- Final threat: SIMPLE vs BAYESIAN ----
    // Simple : final_threat = p_like (percentile-stretched hazard, already in [0,1]).
    //          Bypasses prior + calibration + posterior fusion entirely.
    // Bayesian: posterior = sigmoid( logit(clamped p_prior) + hazardWeight x logit(p_like) ).
    // TUNING: the prior is clamped to [priorClampEps, 1 - priorClampEps] at fusion
    // time, capping its logit pull at roughly +/-2.94 while the forecast
    // likelihood keeps its full +/-6.9 range. History can rank, not veto.
    var finalThreatFine;
    if (IS_ONSET_GATED) {
      // ============================================================
      // ========== v2: ONSET-GATED FLOOD ===========================
      // ============================================================
      // Formalizes the behavior that makes this model useful operationally:
      // the map stays DARK until a disaster is actually near, then lights up
      // only where the terrain is capable of flooding. Two factors, no fusion
      // weights to tune:
      //   susceptibility = JRC surface-water occurrence (observed inundation-
      //                    prone terrain) blended with GloFAS 100-yr hazard
      //                    depth (fluvial floodplain structure the observed
      //                    record misses in ungauged basins)
      //   trigger        = steep sigmoid on the forecast precipitation
      //                    z-score vs the ENSO-matched baseline
      // Contrast with the Bayesian path, which is always somewhat lit
      // everywhere and therefore useless for prioritization.
      var og = buildOnsetGatedFlood(aoi, accumulatedPrecip, baselinePrecip, {
        fineScale: fineScale, zOnset: 1.0, zSteep: 3.0, wGsw: 0.5
      });
      finalThreatFine = og.final_threat;
      Map.addLayer(og.susceptibility.clip(aoi),
        {min: 0, max: 1, palette: ['ffffff','b3d9ff','0033cc']},
        'Flood susceptibility (GSW + GloFAS 100yr, static)', false, 0.7);
      Map.addLayer(og.trigger.clip(aoi),
        {min: 0, max: 1, palette: ['ffffff','ffcc66','cc0000']},
        'Onset trigger (precip z-score sigmoid)', false, 0.7);
      Map.addLayer(og.z.clip(aoi),
        {min: -2, max: 3, palette: ['8b0000','ffffff','002966']},
        'Precip z-score vs ENSO baseline', false, 0.7);
    } else if (IS_SIMPLE) {
      finalThreatFine = pLike.rename('final_threat')
        .reproject({crs: fineCrs, scale: fineScale});
      print('[SIMPLE] final_threat = p_like (no priors, no fusion).');
    } else if (STAGE.computePosterior) {
      var postLogit = logit(clampPriorProb(pPriorForFusion)).add(logit(pLike).multiply(CFG.hazardWeight));
      finalThreatFine = sigmoid(postLogit).rename('final_threat')
        .reproject({crs: fineCrs, scale: fineScale});
      print('[BAYESIAN] final_threat = sigmoid(logit(clamp(p_prior)) + ' + CFG.hazardWeight + ' x logit(p_like)).');
    } else {
      finalThreatFine = ee.Image.constant(0.5).rename('final_threat').clip(aoi);
    }

    // ---- Map layers ----
    var ensoSuffix    = (ensoPhase !== 'all_years') ? ' [ENSO: ' + ensoPhase + ']' : '';
    var horizonSuffix = ' [' + forecastLabel + ']';
    var modelTag      = IS_ONSET_GATED ? ' [ONSET-GATED]' :
                        IS_SIMPLE       ? ' [SIMPLE]' : ' [BAYESIAN]';

    // Terrain-shaded RGB + 0.75 opacity (modern hillshade-blended viz).
    // See the terrainShade banner near the top of the file for the rationale.
    // The palette's low-end grey ('888888') renders no-threat pixels as
    // semi-transparent shaded grey across the full AOI (no masking, no
    // transparent holes). Swap terrainShade(...) back to toDisplaySafe(...)
    // and drop the 5th opacity arg to revert to a flat solid-color render.
    Map.addLayer(
      terrainShade(
        toDisplaySafe(finalThreatFine).clip(aoi),
        {min:0, max:1, palette:['888888','b3d9ff','3399ff','0033cc','660066']},
        aoi
      ),
      {},
      'Flood ' + (IS_SIMPLE ? 'hazard' : 'posterior') + ' risk' + modelTag + ensoSuffix + horizonSuffix,
      true,
      0.75
    );

    // Exposure-category layers (population, cropland, urban, oil palm,
    // protected areas, built-up, grid, oil & gas, wind, solar). All OFF
    // by default -- the user toggles the category they want to inspect
    // against the posterior risk surface.
    addExposureCategoryLayers({
      population:     population_count,
      cropland:       croplandBool,
      urban:          urbanBool,
      oilPalm:        oilPalmBool,
      protectedAreas: protectedAreas,
      builtup:        builtupBool,
      electricGrid:   electricGrid,
      oilGasSites:    oilInfrastructure,
      windFarms:      wind_farms,
      solarFarms:     solar_farms
    });

    // Basin-aggregated risk (HydroATLAS L8). Default OFF. Especially
    // useful for floods since civil-protection geography is often
    // organised by watershed already.
    addBasinAggregatedRiskLayer(
      finalThreatFine,
      aoi,
      'Flood risk',
      ['888888','b3d9ff','3399ff','0033cc','660066'],
      {sizeTier: SIZE_TIER}
    );

    // Reference features (roads + major rivers + city centres). Roads
    // default OFF inside the helper; rivers and city dots default on.
    if (s.showReferenceFeatures !== false) {
      addReferenceFeatures(aoi);
    }

    if (vizLayers === 'posterior_plus_hazard' || vizLayers === 'all') {
      Map.addLayer(toDisplaySafe(hazardFine).clip(aoi),
        {min:0, max:1, palette:['001f3f','7fdbff','ffff99','ff4136']},
        'Hazard index' + horizonSuffix, false);
    }
    if (vizLayers === 'posterior_plus_priors' || vizLayers === 'all') {
      Map.addLayer(toDisplaySafe(pLike).clip(aoi),
        {min:0, max:1, palette:['ffffff','ffccaa','ff0000']}, 'p_like (forecast hazard)' + horizonSuffix, false);
      Map.addLayer(toDisplaySafe(pPriorForFusion).clip(aoi),
        {min:0, max:1, palette:['ffffff','cfe8ff','2b6cb0']}, 'p_prior (for fusion)', false);
      Map.addLayer(toDisplaySafe(pFloodDens).clip(aoi),
        {min:0, max:1, palette:['ffffff','e6ffe6','1a9850']}, 'p_flood_density', false);
      if (STAGE.computeEmbeddingPriors) {
        Map.addLayer(toDisplaySafe(pFloodEmb).clip(aoi),
          {min:0, max:1, palette:['ffffff','e6f0ff','4575b4']}, 'p_flood_emb', false);
        Map.addLayer(toDisplaySafe(pAllEmb).clip(aoi),
          {min:0, max:1, palette:['ffffff','f7e6ff','8e44ad']}, 'p_all_hazard_emb', false);
      }
    }
    if (STAGE.showComponents) {
      Map.addLayer(accumulatedPrecip.clip(aoi),
        {min: 0, max: 200, palette: ['ffffff','b3d9ff','0066cc','002966']},
        'Accumulated precipitation', false);
      Map.addLayer(deviationImg.clip(aoi),
        {min: -100, max: 200, palette: ['8b0000','ffffff','002966']},
        'Per-basin precip deviation (%)', false);
      Map.addLayer(smSurface.clip(aoi),
        {min: 0, max: 0.5, palette:['cc6600','ffffff','0066cc']},
        'SMAP soil moisture', false);
    }

    // ============================================================
    // =========== EXPOSURE PANEL (single-pass) ===================
    // ============================================================
    // Same large-country fix as the wildfire runner: one multi-band stack,
    // one reduceRegion, one evaluate for raster exposures; one evaluate for
    // point exposures. Replaces ~22 separate interactive requests.
    if (STAGE.buildDamageUI) {
      var expoScale = CFG.exposureScale;

      var pExpo = finalThreatFine.unmask(0).rename('p')
        .reproject({crs: fineCrs, scale: expoScale});

      // (population is computed separately below, robustly; see POPULATION block)

      function fracExpo(boolImg, nativeScale, name) {
        return boolImg.unmask(0)
          .setDefaultProjection(ee.Projection(fineCrs).atScale(nativeScale))
          .reduceResolution({reducer: ee.Reducer.mean(), bestEffort: true})
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }
      // 1-px width-painted line coverage (no per-feature buffering; see
      // wildfire runner note on the USA/Brazil/China memory failure).
      var linePaintScale = Math.min(expoScale, 2000);
      function lineFracExpo(lineFC, name) {
        var raster = ee.Image().byte()
          .paint(ee.FeatureCollection(lineFC).filterBounds(aoi), 1, 1)
          .unmask(0).clip(aoi);
        return raster
          .setDefaultProjection(ee.Projection(fineCrs).atScale(linePaintScale))
          .reduceResolution({reducer: ee.Reducer.mean(), bestEffort: true})
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }
      // Rasterized point counts (replaces sampleRegions over millions of
      // OGIM wells, which exceeded the memory limit).
      function pointCountExpo(fc, name) {
        return ee.FeatureCollection(fc).filterBounds(aoi)
          .map(function(f){ return f.set('one', 1); })
          .reduceToImage(['one'], ee.Reducer.sum())
          .unmask(0)
          .reproject({crs: fineCrs, scale: expoScale}).rename(name);
      }

      var areaExpo = ee.Image.pixelArea().reproject({crs: fineCrs, scale: expoScale});

      var frCrop  = fracExpo(croplandBool,  CFG.croplandScale,      'crop');
      var frUrb   = fracExpo(urbanBool,     CFG.urbanScale,         'urb');
      var frPalm  = fracExpo(oilPalmBool,   CFG.oilPalmScale,       'palm');
      var frPA    = fracExpo(protectedBool, CFG.protectedAreaScale, 'pa');
      var frBuilt = fracExpo(builtupBool,   CFG.builtupScale,       'built');
      var frGrid  = lineFracExpo(electricGrid, 'grid');
      var frRoad  = lineFracExpo(roads,        'road');
      var ptOil   = pointCountExpo(oilInfrastructure, 'oil');
      var ptWind  = pointCountExpo(wind_farms,  'wind');
      var ptSolar = pointCountExpo(solar_farms, 'solar');

      var expoStack = ee.Image.cat([
        frCrop .multiply(pExpo).multiply(areaExpo).rename('crop_exp'),   frCrop .multiply(areaExpo).rename('crop_tot'),
        frUrb  .multiply(pExpo).multiply(areaExpo).rename('urb_exp'),    frUrb  .multiply(areaExpo).rename('urb_tot'),
        frPalm .multiply(pExpo).multiply(areaExpo).rename('palm_exp'),   frPalm .multiply(areaExpo).rename('palm_tot'),
        frPA   .multiply(pExpo).multiply(areaExpo).rename('pa_exp'),     frPA   .multiply(areaExpo).rename('pa_tot'),
        frBuilt.multiply(pExpo).multiply(areaExpo).rename('built_exp'),  frBuilt.multiply(areaExpo).rename('built_tot'),
        frGrid .multiply(pExpo).multiply(areaExpo).rename('grid_exp'),   frGrid .multiply(areaExpo).rename('grid_tot'),
        frRoad .multiply(pExpo).multiply(areaExpo).rename('road_exp'),   frRoad .multiply(areaExpo).rename('road_tot'),
        ptOil  .multiply(pExpo).rename('oil_exp'),                       ptOil  .rename('oil_tot'),
        ptWind .multiply(pExpo).rename('wind_exp'),                      ptWind .rename('wind_tot'),
        ptSolar.multiply(pExpo).rename('solar_exp'),                     ptSolar.rename('solar_tot')
      ]).toFloat();

      var expoSums = expoStack.reduceRegion({
        reducer: ee.Reducer.sum(), geometry: aoi,
        scale: expoScale, crs: fineCrs,
        maxPixels: maxPixels, tileScale: 16, bestEffort: true
      });

      var panel = ui.Panel({style:{position:'bottom-left', padding:'10px', width:'700px', backgroundColor:'rgba(255,255,255,0.96)'}});
      panel.add(ui.Label(
        (IS_SIMPLE || IS_ONSET_GATED ? 'Hazard-weighted' : 'Posterior-weighted') + ' expected exposure — ' +
        (IS_ONSET_GATED ? 'Onset-gated' : IS_SIMPLE ? 'Simple' : 'Bayesian') + ' flood model',
        {fontSize:'14px', fontWeight:'bold', color:'#0d3b66'}
      ));
      panel.add(ui.Label(
        'Forecast: ' + forecastLabel +
        ' | model=' + modelClass +
        ' | fineScale=' + fineScale + ' | exposureScale=' + expoScale +
        ' | profile=' + COUNTRY_SIZE_PROFILE +
        ' | ENSO: ' + (ensoPhase !== 'all_years' ? ensoPhase + ' (' + ensoLabel + ')' : 'all years') +
        (IS_SIMPLE ? '' : ' | prior_balance=' + PRIOR_BALANCE_MODE),
        {fontSize:'11px', color:'#555', margin:'2px 0 4px 0'}
      ));
      // FDO-READY RUN METADATA (see wildfire panel note).
      panel.add(ui.Label(
        'run_utc=' + ee.Date(Date.now()).format('YYYY-MM-dd\'T\'HH:mm').getInfo() + 'Z' +
        ' | hazard=flood | model=' + modelClass +
        ' | region=' + (s.countryName || '?') + '/' + (s.adminRegion || 'all') +
        ' | prior_balance=' + PRIOR_BALANCE_MODE +
        ' | pop=WorldPop100m | code=capybara-legacy [PID pending]',
        {fontSize:'10px', color:'#777', margin:'0 0 8px 0', fontFamily:'monospace'}
      ));

      var head = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
      head.add(makeHeaderCell('Variable', 260));
      head.add(makeHeaderCell('% of total  ·  expected (absolute)', 360));
      panel.add(head);

      function addRow(label){
        var row = ui.Panel({layout: ui.Panel.Layout.flow('horizontal')});
        row.add(makeRowLabel(label));
        var cell = makeCell('Computing...');
        row.add(cell); panel.add(row);
        return cell;
      }
      var cPop   = addRow('Population (expected exposed)');
      var cCrop  = addRow('Cropland area (expected exposed)');
      var cUrb   = addRow('Urban area (expected exposed)');
      var cPalm  = addRow('Oil palm area (expected exposed)');
      var cPA    = addRow('Protected areas (expected exposed)');
      var cBuilt = addRow('Built-up footprint (expected exposed)');
      var cGrid  = addRow('Electric grid length (expected exposed)');
      var cRoad  = addRow('Roads length (expected exposed)');
      var cOil   = addRow('Oil & gas sites (expected exposed)');
      var cWind  = addRow('Wind farms (expected exposed)');
      var cSolar = addRow('Solar farms (expected exposed)');

      // ONE evaluate fills the whole panel (raster + line + point rows).
      expoSums.evaluate(function(d, err){
        var allCells = [cPop,cCrop,cUrb,cPalm,cPA,cBuilt,cGrid,cRoad,cOil,cWind,cSolar];
        if (err || !d) {
          allCells.forEach(function(c){ c.setValue('Error: ' + err); });
          return;
        }
        var m2ha = 1e4;
        var lineDiv = linePaintScale * 1000;   // 1-px paint: m2 -> km of line
        setCell(cCrop,  d.crop_exp  / m2ha,     d.crop_tot  / m2ha,     fmtHa);
        setCell(cUrb,   d.urb_exp   / m2ha,     d.urb_tot   / m2ha,     fmtHa);
        setCell(cPalm,  d.palm_exp  / m2ha,     d.palm_tot  / m2ha,     fmtHa);
        setCell(cPA,    d.pa_exp    / m2ha,     d.pa_tot    / m2ha,     fmtHa);
        setCell(cBuilt, d.built_exp / m2ha,     d.built_tot / m2ha,     fmtHa);
        setCell(cGrid,  d.grid_exp  / lineDiv,  d.grid_tot  / lineDiv,  fmtKm);
        setCell(cRoad,  d.road_exp  / lineDiv,  d.road_tot  / lineDiv,  fmtKm);
        setCell(cOil,   d.oil_exp,              d.oil_tot,              fmtCount);
        setCell(cWind,  d.wind_exp,             d.wind_tot,             fmtCount);
        setCell(cSolar, d.solar_exp,            d.solar_tot,            fmtCount);
      });

      function setCellFromEvalPctAbs_OR_setCell(c,e,t,fmt){ setCell(c,e,t,fmt); }

      // ---- POPULATION (robust, scale-invariant) ----
      // WorldPop is a per-pixel COUNT. Summing/resampling it onto the coarse
      // exposure grid undercounted it by ~(exposureScale/populationScale)^2
      // (~100x at 1km/100m). Fix: population DENSITY (people/m2) is intensive,
      // so spatial-mean(density) x region-area = total people, correct at any
      // reduce scale. Exposed = mean(density x posterior) x area.
      (function(){
        // v2.7: was max(populationScale, 100), i.e. 100 m, which returned null
        // (-> 0 people) on any AOI above ~100k km2. Population DENSITY is an
        // intensive quantity, so mean(density) x area is exact at ANY reduce
        // scale; there is no accuracy reason to reduce at 100 m. Use the
        // exposure grid, which the size profile already scales with the AOI.
        var popScale = Math.max(CFG.populationScale, CFG.exposureScale, 1000);
        var popDensity = population_count.unmask(0).divide(ee.Image.pixelArea());
        var pAtPop = finalThreatFine.unmask(0);
        var popStats = ee.Dictionary({
          area_m2: ee.Image.pixelArea().reduceRegion({reducer: ee.Reducer.sum(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0),
          dens_tot: popDensity.reduceRegion({reducer: ee.Reducer.mean(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0),
          dens_exp: popDensity.multiply(pAtPop).reduceRegion({reducer: ee.Reducer.mean(),
            geometry: aoi, scale: popScale, crs: fineCrs, maxPixels: maxPixels,
            tileScale: 16, bestEffort: true}).values().get(0)
        });
        popStats.evaluate(function(d){
          var area = Number((d && d.area_m2) || 0);
          var tot  = Number((d && d.dens_tot) || 0) * area;
          var exp  = Number((d && d.dens_exp) || 0) * area;
          setCellFromEvalPctAbs_OR_setCell(cPop, exp, tot, fmtPpl);
          print('Capybara | population total (WorldPop, robust) =', Math.round(tot),
                '| exposed =', Math.round(exp));
        });
      })();

      Map.add(panel);

      // OPT-IN: seasonal flood-risk climatology (area at risk; this year vs baseline).
      print('Capybara | flood seasonal toggle (s.plotSeasonal) =', s.plotSeasonal);
      if (s.plotSeasonal) {
        print('Capybara | building flood seasonal climatology (Console + bottom-right)...');
        try {
          var _fSeasonYears = getEnsoYears(ensoPhase);
          if (!_fSeasonYears || _fSeasonYears.length === 0) _fSeasonYears = [2019, 2020, 2021, 2022, 2023, 2024];
          _fSeasonYears = _fSeasonYears.filter(function(yr){ return yr <= 2024; });
          print('Capybara | flood seasonal baseline years =', _fSeasonYears);
          buildSeasonalFloodRiskClimatology(aoi, {years: _fSeasonYears});
        } catch (e) {
          print('Capybara | flood seasonal climatology THREW:', e);
        }
      }
    }

    // ============================================================
    // ======================== EXPORTS ===========================
    // ============================================================
    if (STAGE.exportOutputs) {
      var ensoTag    = (ensoPhase !== 'all_years') ? '_ENSO_' + ensoPhase : '';
      var horizonTag = '_' + s.forecastHorizon.toUpperCase();
      var scenarioTag = (s.forecastHorizon === 'long_term') ? '_' + s.cmip6Scenario + '_' + s.cmip6Year : '';
      var modelTagExport = IS_SIMPLE ? '_SIMPLE' : '_BAYESIAN';
      var regionTag = (s.adminRegion && s.adminRegion !== ALL_REGIONS_LABEL)
        ? '_' + s.adminRegion.replace(/\s+/g,'_') : '';
      Export.image.toDrive({
        image: finalThreatFine.clip(aoi),
        description: 'FloodRisk_' + s.countryName.replace(/\s+/g,'_') + regionTag + modelTagExport + ensoTag + horizonTag + scenarioTag,
        scale: fineScale,
        region: aoi,
        maxPixels: maxPixels
      });
    } else {
      print('Exports disabled.');
    }
  });
}


// ############################################################################
// ##  SEASONAL FLOOD-RISK CLIMATOLOGY (area at risk only; no event layer)   ##
// ##                                                                        ##
// ##  Flood analog of the fire seasonal plot, WITHOUT a burned/observed     ##
// ##  line. Plots modeled AREA AT RISK by month: current year vs the        ##
// ##  baseline (ENSO analog) average.                                       ##
// ##  Efficiency: structural susceptibility built ONCE (JRC surface-water   ##
// ##  occurrence = inundation-prone terrain); monthly hazard = WETNESS from ##
// ##  TerraClimate (precip + soil moisture + runoff). No posterior re-run.  ##
// ##  Diagnostic, not the operational flood posterior.                      ##
// ############################################################################
function buildSeasonalFloodRiskClimatology(aoi, opts) {
  opts = opts || {};
  var years      = opts.years      || [2019, 2023, 2024];
  var threshold  = (opts.threshold  !== undefined) ? opts.threshold  : 0.30;
  var aggScale   = opts.aggScale   || 2000;
  var currentYear= opts.currentYear || (new Date()).getFullYear();
  var showObserved = (opts.showObserved !== false);   // JRC monthly water line
  // v2.1: JRC Monthly Water History ends ~2021. For later current years the
  // observed-this-year series is 0 minus the baseline, i.e. a constant
  // negative artifact (exactly what the 2026 Bogota run showed). Drop the
  // observed pair and say why instead of plotting a fake anomaly.
  if (showObserved && currentYear > 2021) {
    showObserved = false;
    print('Capybara | observed-water line skipped: JRC Monthly History ends ' +
          '~2021 and the current year (' + currentYear + ') has no data. ' +
          'Modeled lines are unaffected.');
  }
  var showGfdOverlay = (opts.showGfdOverlay !== false); // Global Flood DB baseline
  // OBSERVED-WATER MODE: 'anomaly' (default; this month minus baseline-month
  // mean, isolates flooding) or 'raw' (total water extent). Switch here.
  var observedMode = opts.observedMode || 'anomaly';
  var maxPixels  = 1e13;

  // ---- structural flood susceptibility S (built once) -------------------
  // JRC Global Surface Water 'occurrence' (0-100 % of time water present).
  var S = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence')
            .unmask(0).divide(100).clamp(0, 1).clip(aoi).rename('S');

  var pixHa = ee.Image.pixelArea().divide(1e4);
  var months = ee.List.sequence(1, 12);
  var yearList = ee.List(years);

  // ---- modeled area at risk (structural x monthly wetness) --------------
  function monthRisk(y, m) {
    y = ee.Number(y); m = ee.Number(m);
    var start = ee.Date.fromYMD(y, m, 1);
    var end   = start.advance(1, 'month');
    var tcIC = ee.ImageCollection('IDAHO_EPSCOR/TERRACLIMATE').filterDate(start, end);
    var tc = ee.Image(ee.Algorithms.If(tcIC.size().gt(0),
               tcIC.first(),
               ee.Image.constant([0,0,0]).rename(['pr','soil','ro']))).clip(aoi);
    var wPr   = tc.select('pr').unitScale(0, 300).clamp(0, 1);
    var wSoil = tc.select('soil').unitScale(0, 400).clamp(0, 1);
    var wRo   = tc.select('ro').unitScale(0, 100).clamp(0, 1);
    var Hm = wPr.add(wSoil).add(wRo).divide(3);
    var risk = S.multiply(Hm);
    var riskArea = pixHa.multiply(risk.gte(threshold))
      .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale,
        maxPixels: maxPixels, bestEffort: true, tileScale: 16}).values().get(0);
    return ee.Number(ee.Algorithms.If(riskArea, riskArea, 0));
  }

  // ---- OBSERVED water extent (ha) for a given year/month ----------------
  // JRC Monthly Water History: band 'water' (2 = water, 1 = not water,
  // 0 = no data). Monthly, ~1984-2021. This is the observed analog of MODIS
  // burned area for fire (lags; NOT real-time).
  function observedWaterHa(y, m) {
    y = ee.Number(y); m = ee.Number(m);
    var start = ee.Date.fromYMD(y, m, 1);
    var end   = start.advance(1, 'month');
    var jrcIC = ee.ImageCollection('JRC/GSW1_4/MonthlyHistory').filterDate(start, end);
    var water = ee.Image(ee.Algorithms.If(jrcIC.size().gt(0),
                  jrcIC.first().select('water').eq(2),
                  ee.Image(0))).unmask(0);
    var a = pixHa.multiply(water)
      .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale,
        maxPixels: maxPixels, bestEffort: true, tileScale: 8}).values().get(0);
    return ee.Number(ee.Algorithms.If(a, a, 0));
  }

  // per-calendar-month baseline mean of observed water (for the anomaly).
  function observedBaselineMean(m) {
    m = ee.Number(m);
    var vals = yearList.map(function(y){ return observedWaterHa(y, m); });
    return ee.Number(ee.List(vals).reduce(ee.Reducer.mean()));
  }

  // ---- baseline modeled series ------------------------------------------
  var perYM = ee.FeatureCollection(yearList.map(function(y){
    return ee.FeatureCollection(months.map(function(m){
      return ee.Feature(null, {year: ee.Number(y), month: ee.Number(m),
                               risk_area_ha: monthRisk(y, m)});
    }));
  })).flatten();

  var monthlyClim = ee.FeatureCollection(months.map(function(m){
    m = ee.Number(m);
    var sub = perYM.filter(ee.Filter.eq('month', m));
    var f = {
      month: m,
      'Area at risk (ha, avg)':       sub.aggregate_mean('risk_area_ha'),
      'Area at risk (ha, THIS YEAR)': monthRisk(currentYear, m)
    };
    if (showObserved) {
      var obsBaseMean = observedBaselineMean(m);
      var obsThisYear = observedWaterHa(currentYear, m);
      if (observedMode === 'raw') {
        f['Observed water (ha, baseline avg)'] = obsBaseMean;
        f['Observed water (ha, THIS YEAR)']    = obsThisYear;
      } else { // anomaly: this month minus baseline-month mean
        f['Observed flood anomaly (ha, baseline)'] = ee.Number(0);
        f['Observed flood anomaly (ha, THIS YEAR)'] = obsThisYear.subtract(obsBaseMean);
      }
    }
    return ee.Feature(null, f);
  }));

  // ---- GFD baseline overlay: mean flooded area per calendar month -------
  // Global Flood Database (MODIS events, 2000-2018). Observed true floods,
  // baseline-only. One value per calendar month = mean flooded ha across all
  // recorded events whose start month = m and whose year is in the baseline
  // window (falls back to all events if none match the baseline years).
  var gfdByMonth = null;
  if (showGfdOverlay) {
    var gfd = ee.ImageCollection('GLOBAL_FLOOD_DB/MODIS_EVENTS/V1').filterBounds(aoi);
    gfdByMonth = ee.Dictionary.fromLists(
      months.map(function(m){ return ee.Number(m).format('%d'); }),
      months.map(function(m){
        m = ee.Number(m);
        var ev = gfd.filter(ee.Filter.calendarRange(m, m, 'month'));
        var meanFlooded = ee.Image(ee.Algorithms.If(ev.size().gt(0),
          ev.map(function(im){
            return pixHa.multiply(im.select('flooded').unmask(0));
          }).mean(), ee.Image(0)));
        var a = meanFlooded.reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi,
          scale: aggScale, maxPixels: maxPixels, bestEffort: true, tileScale: 8})
          .values().get(0);
        return ee.Number(ee.Algorithms.If(a, a, 0));
      })
    );
  }

  // ---- chart ------------------------------------------------------------
  var panel = ui.Panel({style:{position:'bottom-right', padding:'8px', width:'500px'}});
  panel.add(ui.Label('Seasonal flood risk: this year vs baseline (' + years.join(', ') + ')',
    {fontSize:'13px', fontWeight:'bold'}));
  panel.add(ui.Label('Modeled area at risk (susceptibility x monthly wetness) plus ' +
    'observed water from JRC Monthly History. Observed data lags (ends ~2021); not real-time.',
    {fontSize:'10px', color:'#777', margin:'0 0 6px 0'}));
  var loading = ui.Label('Computing seasonal flood series (modeled + observed)...',
    {fontSize:'11px', color:'#999'});
  panel.add(loading);
  Map.add(panel);

  var _cy = currentYear;
  var obsCols = showObserved
    ? (observedMode === 'raw'
        ? ['Observed water (ha, baseline avg)', 'Observed water (ha, THIS YEAR)']
        : ['Observed flood anomaly (ha, baseline)', 'Observed flood anomaly (ha, THIS YEAR)'])
    : [];
  var yCols = ['Area at risk (ha, avg)', 'Area at risk (ha, THIS YEAR)'].concat(obsCols);

  function mkChart(h) {
    var series = {
      0: {targetAxisIndex: 0, color: '9ecae1', lineWidth: 2, lineDashStyle: [4, 3]}, // risk baseline
      1: {targetAxisIndex: 0, color: '08519c', lineWidth: 4}                          // risk this year
    };
    if (showObserved) {
      series[2] = {targetAxisIndex: 1, color: 'a1d99b', lineWidth: 2, lineDashStyle: [4, 3]}; // obs baseline
      series[3] = {targetAxisIndex: 1, color: '238b45', lineWidth: 3};                        // obs this year
    }
    return ui.Chart.feature.byFeature(monthlyClim, 'month', yCols)
      .setChartType('LineChart')
      .setOptions({
        title: 'Monthly flood risk (blue) vs observed water (green): ' + _cy +
               ' vs baseline (' + years.join(', ') + ')',
        hAxis: {title: 'Month (1=Jan ... 12=Dec)', format: '0', gridlines: {count: 12}},
        vAxes: {0: {title: 'Modeled area at risk (ha)'},
                1: {title: 'Observed water ' + (observedMode==='anomaly'?'anomaly ':'') + '(ha)'}},
        series: series,
        interpolateNulls: true, height: h, legend: {position: 'top'}
      });
  }
  print('Capybara | seasonal FLOOD risk (Console copy):', mkChart(320));

  monthlyClim.evaluate(function(fc, err){
    panel.remove(loading);
    if (err) { panel.add(ui.Label('Seasonal flood chart error: ' + err, {color:'red'}));
               print('Capybara | seasonal FLOOD chart ERROR:', err); return; }
    panel.add(mkChart(270));
    panel.add(ui.Label('Blue/left = modeled area at risk (bold=this year, dashed=baseline). ' +
      'Green/right = observed water from JRC (' + observedMode + '). Observed lags to ~2021, ' +
      'so recent current-year months may be flat until data lands.',
      {fontSize:'10px', color:'#555', margin:'4px 0 0 0'}));
  });

  // GFD baseline overlay printed to Console as its own small table/chart,
  // since it is baseline-only (<=2018) and does not belong on the current-year axis.
  if (showGfdOverlay && gfdByMonth) {
    var gfdFC = ee.FeatureCollection(months.map(function(m){
      m = ee.Number(m);
      return ee.Feature(null, {month: m,
        'GFD observed floods (ha, baseline mean)': ee.Number(gfdByMonth.get(m.format('%d')))});
    }));
    var gfdChart = ui.Chart.feature.byFeature(gfdFC, 'month',
        ['GFD observed floods (ha, baseline mean)'])
      .setChartType('ColumnChart')
      .setOptions({
        title: 'Global Flood Database observed floods by month (events 2000-2018, baseline overlay)',
        hAxis: {title: 'Month', format: '0'}, vAxis: {title: 'Mean flooded area (ha)'},
        colors: ['6baed6'], height: 200, legend: {position: 'none'}
      });
    print('Capybara | GFD observed-flood baseline overlay (2000-2018):', gfdChart);
  }

  return monthlyClim;
}


// ############################################################################
// ##  SEASONAL RISK-vs-FIRE CLIMATOLOGY (efficient monthly time series)      ##
// ##                                                                        ##
// ##  Answers: over the baseline (ENSO analog) years, how does modeled      ##
// ##  AREA AT RISK track OBSERVED BURNED AREA through the calendar year?    ##
// ##                                                                        ##
// ##  EFFICIENCY: the full posterior is NOT re-run per month. Instead:      ##
// ##   - structural susceptibility S (slow-changing) is built ONCE, either  ##
// ##     from a cached prior asset (opts.priorAsset) or, by default, from   ##
// ##     long-run MODIS burned-area frequency (how often each pixel has     ##
// ##     burned historically).                                              ##
// ##   - monthly dryness/fire-weather H comes from TerraClimate (archived,  ##
// ##     ~4 km, monthly): normalized VPD + drought (pdsi) + soil moisture.  ##
// ##   - risk(month) = S * H(month); area at risk = sum of pixelArea where  ##
// ##     risk >= threshold. One cheap reduceRegion per month, server-side.  ##
// ##   - fire(month) = MODIS/061/MCD64A1 burned-area (monthly product).     ##
// ##  This is a CLIMATOLOGICAL DIAGNOSTIC, not the operational posterior.   ##
// ############################################################################
function buildSeasonalRiskFireClimatology(aoi, opts) {
  opts = opts || {};
  var years      = opts.years      || [2019, 2023, 2024];   // baseline years
  var threshold  = (opts.threshold  !== undefined) ? opts.threshold  : 0.30;
  var aggScale   = opts.aggScale   || 2000;                  // coarse = fast
  var priorAsset = opts.priorAsset || null;                 // optional cached prior
  var maxPixels  = 1e13;

  // ---- structural susceptibility S (built once) -------------------------
  var S;
  if (priorAsset) {
    S = ee.Image(priorAsset).rename('S').clip(aoi);
  } else {
    // MODIS burned-area frequency 2001-2023 as structural fire susceptibility:
    // fraction of years each pixel recorded a burn, rescaled to [0,1].
    var mcdHist = ee.ImageCollection('MODIS/061/MCD64A1')
      .filterDate('2001-01-01', '2024-01-01')
      .map(function(im){ return im.select('BurnDate').gt(0); });
    var burnFreq = mcdHist.sum().unmask(0).clip(aoi).toFloat();
    // normalize by max within AOI so S in [0,1] (bestEffort keeps it cheap)
    var mx = ee.Number(burnFreq.reduceRegion({
      reducer: ee.Reducer.max(), geometry: aoi, scale: aggScale,
      maxPixels: maxPixels, bestEffort: true, tileScale: 8
    }).values().get(0));
    mx = ee.Number(ee.Algorithms.If(mx, mx, 1)).max(1);
    S = burnFreq.divide(mx).clamp(0, 1).rename('S');
  }

  var pixHa = ee.Image.pixelArea().divide(1e4);
  var months = ee.List.sequence(1, 12);
  var yearList = ee.List(years);

  // Reusable per (year, month) metric: area at risk (ha) + burned area (ha).
  // Used for BOTH the baseline climatology and the current-year line.
  function monthMetrics(y, m) {
    y = ee.Number(y); m = ee.Number(m);
    var start = ee.Date.fromYMD(y, m, 1);
    var end   = start.advance(1, 'month');
    var tcIC = ee.ImageCollection('IDAHO_EPSCOR/TERRACLIMATE').filterDate(start, end);
    var tc = ee.Image(ee.Algorithms.If(tcIC.size().gt(0),
               tcIC.first(),
               ee.Image.constant([0,0,400]).rename(['vpd','pdsi','soil']))).clip(aoi);
    var hVpd  = tc.select('vpd').multiply(0.01).unitScale(0, 3).clamp(0, 1);
    var hPdsi = tc.select('pdsi').multiply(0.01).multiply(-1).unitScale(-4, 6).clamp(0, 1);
    var hSoil = tc.select('soil').unitScale(0, 400).clamp(0, 1).multiply(-1).add(1);
    var Hm = hVpd.add(hPdsi).add(hSoil).divide(3);
    var risk = S.multiply(Hm);
    var mcdIC = ee.ImageCollection('MODIS/061/MCD64A1').filterDate(start, end);
    var burned = ee.Image(ee.Algorithms.If(mcdIC.size().gt(0),
                   mcdIC.first().select('BurnDate').gt(0),
                   ee.Image(0))).unmask(0);
    // ONE reduceRegion over a 2-band image (risk-area, fire-area) instead of
    // two, to stay under GEE's concurrent-aggregation limit on large AOIs.
    var stats = ee.Image.cat([
      pixHa.multiply(risk.gte(threshold)).rename('r'),
      pixHa.multiply(burned).rename('f')
    ]).reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale,
        maxPixels: maxPixels, bestEffort: true, tileScale: 8});
    return ee.Feature(null, {
      year: y, month: m,
      risk_area_ha: ee.Number(ee.Algorithms.If(stats.get('r'), stats.get('r'), 0)),
      fire_area_ha: ee.Number(ee.Algorithms.If(stats.get('f'), stats.get('f'), 0))
    });
  }

  // Baseline: one feature per (year, month).
  var perYM = ee.FeatureCollection(yearList.map(function(y){
    return ee.FeatureCollection(months.map(function(m){ return monthMetrics(y, m); }));
  })).flatten();

  // CURRENT YEAR: same metrics for the current calendar year, by month.
  // (Note: for months not yet elapsed, TerraClimate/MCD64A1 may be absent,
  //  which the null-safe fetch renders as 0; interpolateNulls keeps the line
  //  clean up to the latest available month.)
  var currentYear = opts.currentYear || (new Date()).getFullYear();

  // ---- average by calendar month across baseline years ------------------
  var monthlyClim = ee.FeatureCollection(months.map(function(m){
    m = ee.Number(m);
    var sub = perYM.filter(ee.Filter.eq('month', m));
    var cur = monthMetrics(currentYear, m);   // current-year value for this month
    return ee.Feature(null, {
      month: m,
      'Area at risk (ha, avg)':          sub.aggregate_mean('risk_area_ha'),
      'Burned area (ha, avg)':           sub.aggregate_mean('fire_area_ha'),
      'Burned area (ha, total)':         sub.aggregate_sum('fire_area_ha'),
      'Area at risk (ha, THIS YEAR)':    cur.get('risk_area_ha'),
      'Burned area (ha, THIS YEAR)':     cur.get('fire_area_ha')
    });
  }));

  // ---- chart ------------------------------------------------------------
  var panel = ui.Panel({style:{position:'bottom-right', padding:'8px', width:'480px'}});
  panel.add(ui.Label('Seasonal risk vs fire: this year vs baseline (' + years.join(', ') + ')',
    {fontSize:'13px', fontWeight:'bold'}));
  panel.add(ui.Label('Efficient climatology: fixed structural susceptibility x monthly ' +
    'TerraClimate dryness vs MODIS burned area. Diagnostic, not the operational posterior.',
    {fontSize:'10px', color:'#777', margin:'0 0 6px 0'}));
  var loading = ui.Label('Computing seasonal series (one pass over months)...',
    {fontSize:'11px', color:'#999'});
  panel.add(loading);
  Map.add(panel);

  var _cy = opts.currentYear || (new Date()).getFullYear();
  var chart = ui.Chart.feature.byFeature(monthlyClim, 'month',
      ['Area at risk (ha, avg)', 'Area at risk (ha, THIS YEAR)',
       'Burned area (ha, avg)', 'Burned area (ha, THIS YEAR)'])
    .setChartType('LineChart')
    .setOptions({
      title: 'Monthly risk vs fire: ' + _cy + ' vs baseline (' + years.join(', ') + ')',
      hAxis: {title: 'Month (1=Jan ... 12=Dec)', format: '0', gridlines: {count: 12}},
      vAxes: {0: {title: 'Area at risk (ha)'}, 1: {title: 'Burned area (ha)'}},
      series: {
        0: {targetAxisIndex: 0, color: 'e59a9a', lineWidth: 2, lineDashStyle: [4, 3]}, // risk baseline (faint dashed)
        1: {targetAxisIndex: 0, color: 'cc0000', lineWidth: 4},                        // risk THIS YEAR (bold)
        2: {targetAxisIndex: 1, color: 'e9d38a', lineWidth: 2, lineDashStyle: [4, 3]}, // fire baseline (faint dashed)
        3: {targetAxisIndex: 1, color: 'e08a00', lineWidth: 4}                         // fire THIS YEAR (bold)
      },
      interpolateNulls: true, height: 260, legend: {position: 'top'}
    });
  // Console copy of the chart (a distinct widget, so it is not the same
  // object rendered in the panel -- avoids 'Component already rendered').
  var chartConsole = ui.Chart.feature.byFeature(monthlyClim, 'month',
      ['Area at risk (ha, avg)', 'Area at risk (ha, THIS YEAR)',
       'Burned area (ha, avg)', 'Burned area (ha, THIS YEAR)'])
    .setChartType('LineChart')
    .setOptions({
      title: 'Seasonal risk vs fire: ' + _cy + ' vs baseline (' + years.join(', ') + ')',
      hAxis: {title: 'Month (1=Jan ... 12=Dec)', format: '0', gridlines: {count: 12}},
      vAxes: {0: {title: 'Area at risk (ha)'}, 1: {title: 'Burned area (ha)'}},
      series: {
        0: {targetAxisIndex: 0, color: 'e59a9a', lineWidth: 2, lineDashStyle: [4, 3]},
        1: {targetAxisIndex: 0, color: 'cc0000', lineWidth: 4},
        2: {targetAxisIndex: 1, color: 'e9d38a', lineWidth: 2, lineDashStyle: [4, 3]},
        3: {targetAxisIndex: 1, color: 'e08a00', lineWidth: 4}
      },
      interpolateNulls: true, height: 300, legend: {position: 'top'}
    });
  print('Capybara | seasonal risk vs fire (Console copy):', chartConsole);

  monthlyClim.evaluate(function(fc, err){
    panel.remove(loading);
    if (err) { panel.add(ui.Label('Seasonal chart error: ' + err, {color:'red'})); print('Capybara | seasonal chart ERROR:', err); return; }
    panel.add(chart);
    panel.add(ui.Label('Bold = ' + _cy + ' (this year); faint dashed = baseline-year ' +
      'average. Red/left axis = modeled area at risk; amber/right axis = burned area. ' +
      'Where the bold red runs above the dashed, this season is riskier than the baseline ' +
      'for that month. Current-year months not yet elapsed appear once data lands.',
      {fontSize:'10px', color:'#555', margin:'4px 0 0 0'}));
  });

  return monthlyClim;
}

// ############################################################################
// ############################################################################
// ##  APPENDED MODULE: RISK-vs-FIRE TIME SERIES & HINDCAST SKILL TRACKING    ##
// ##  Included in the same file so the evaluation method is versioned with   ##
// ##  the model it evaluates. Call snapshotRiskVsFire(<posterior01>, aoi)    ##
// ##  after the exposure panel, or hindcastSkill(buildRiskAsOf, aoi, dates)  ##
// ##  for the lagged skill curve. See header of this module for usage.       ##
// ############################################################################
// ############################################################################
// ============================================================================
// capybara_skill_tracking.js
// Plug-in module for the Capybara legacy model (Google Earth Engine, JS API)
//
// Adds two evaluation objects to any run:
//   1) snapshotRiskVsFire()  - CONCURRENT: area in each risk band vs FIRMS
//      active-fire area, and their overlap, at run time. Consistency metric.
//   2) hindcastSkill()       - LAGGED: risk surface built as of date t scored
//      against FIRMS detections in (t, t + horizonDays]. Skill metric.
//
// Both emit one ee.Feature per run/date with identical schema, so rows
// accumulate into a single time-series table (Export.table.toDrive) that is
// also the machine-readable OUTCOME RECORD for the deployment loop
// (FDO-shaped properties; identifier deferred / PID pending).
//
// Design notes:
// - The headline metric is NOT raw overlap but CONDITIONAL IGNITION DENSITY:
//     density_ratio = (fire area / band area) in HIGH band
//                   / (fire area / band area) OUTSIDE high band.
//   Raw totals reward flagging more area; the ratio only rewards information.
// - Concurrent overlap is partly mechanical (recent fire raises modeled risk
//   through the fire-history prior), so snapshot rows are labeled
//   framing: "consistency". Only hindcast rows are labeled "skill".
// - All area math follows the legacy idiom: pixelArea, coarse aggregation,
//   reduceRegion with bestEffort + tileScale, to stay within GEE limits.
// ============================================================================

// ---------------------------------------------------------------------------
// CONFIG defaults (override via opts)
// ---------------------------------------------------------------------------
var SKILL_DEFAULTS = {
  // risk bands on the 0-1 posterior: [lo, hi) — align with the display ramp
  bands: [
    {name: 'none',   lo: 0.00, hi: 0.25},   // grey  888888
    {name: 'low',    lo: 0.25, hi: 0.50},   // amber ffe6b3
    {name: 'medium', lo: 0.50, hi: 0.75},   // orange ff7a3d
    {name: 'high',   lo: 0.75, hi: 1.01}    // dark red cc0000 (highest)
  ],
  highBand: 'high',          // band used for the density ratio numerator
  firmsDaysBack: 7,          // concurrent FIRMS window (matches overlay)
  brightnessThresholdK: 320, // same T21 threshold as addActiveFiresLayer
  horizonDays: 21,           // hindcast scoring window (matches GFS <=504h)
  aggScale: 1000,            // coarse aggregation scale for area sums (m)
  crs: 'EPSG:4326',
  maxPixels: 1e13,
  tileScale: 8
};

function _opt(opts, key) {
  opts = opts || {};
  return (opts[key] !== undefined) ? opts[key] : SKILL_DEFAULTS[key];
}

// ---------------------------------------------------------------------------
// Internal: FIRMS burned/active mask over an explicit date window.
// Mirrors addActiveFiresLayer's masking (T21 > threshold), but windowed.
// ---------------------------------------------------------------------------
function firmsMask(aoi, startDate, endDate, thresholdK) {
  var firms = ee.ImageCollection('FIRMS')
      .filterDate(startDate, endDate)
      .filterBounds(aoi);
  // max-composite T21 so any hot detection in the window counts once
  var maxT = ee.Image(ee.Algorithms.If(
      firms.size().gt(0),
      firms.select('T21').max(),
      ee.Image(0).rename('T21')));
  return ee.Image(maxT).gt(thresholdK).rename('fire').selfMask();
}

// ---------------------------------------------------------------------------
// Internal: area (ha) of a 0/1 mask over aoi, coarse-aggregated (legacy idiom)
// ---------------------------------------------------------------------------
function areaHa(mask01, aoi, opts) {
  var aggScale  = _opt(opts, 'aggScale');
  var crs       = _opt(opts, 'crs');
  var maxPixels = _opt(opts, 'maxPixels');
  var tileScale = _opt(opts, 'tileScale');
  var areaImg = mask01.unmask(0).multiply(ee.Image.pixelArea()).rename('a');
  var m2 = areaImg.reduceRegion({
    reducer: ee.Reducer.sum(), geometry: aoi, scale: aggScale, crs: crs,
    maxPixels: maxPixels, tileScale: tileScale, bestEffort: true
  }).get('a');
  return ee.Number(ee.Algorithms.If(m2, m2, 0)).divide(1e4); // ha
}

// ---------------------------------------------------------------------------
// Core: compute one evaluation row from a risk image + a fire mask.
// riskProb01 : ee.Image, single band, posterior probability in [0,1]
// fire01     : ee.Image, 0/1 fire mask (selfMasked ok)
// Returns ee.Feature (null geometry) with the full metric schema.
// ---------------------------------------------------------------------------
function evalRow(riskProb01, fire01, aoi, props, opts) {
  var bands = _opt(opts, 'bands');
  var highName = _opt(opts, 'highBand');
  var fire = ee.Image(fire01).unmask(0);

  var out = {};
  var totalFireHa = areaHa(fire, aoi, opts);
  out['fire_area_ha'] = totalFireHa;

  var highArea = ee.Number(0), highFire = ee.Number(0);
  var restArea = ee.Number(0), restFire = ee.Number(0);

  bands.forEach(function(b) {
    var m = riskProb01.gte(b.lo).and(riskProb01.lt(b.hi));
    var aHa = areaHa(m, aoi, opts);
    var fHa = areaHa(m.and(fire.eq(1)), aoi, opts);
    out['band_' + b.name + '_area_ha'] = aHa;
    out['band_' + b.name + '_fire_ha'] = fHa;
    if (b.name === highName) { highArea = aHa; highFire = fHa; }
    else { restArea = restArea.add(aHa); restFire = restFire.add(fHa); }
  });

  // conditional ignition densities (fire ha per 1000 ha of band)
  var dHigh = highFire.divide(highArea.max(1)).multiply(1000);
  var dRest = restFire.divide(restArea.max(1)).multiply(1000);
  out['density_high_per_kha'] = dHigh;
  out['density_rest_per_kha'] = dRest;
  // headline: >1 means the high band carries information
  out['density_ratio'] = dHigh.divide(dRest.max(ee.Number(1e-9)));
  // hit rate: share of all fire area that fell inside the high band
  out['hit_rate_high'] = highFire.divide(totalFireHa.max(ee.Number(1e-9)));
  // flagged fraction: share of domain flagged high (penalizes over-flagging)
  var domainHa = areaHa(ee.Image(1), aoi, opts);
  out['high_flag_fraction'] = highArea.divide(domainHa.max(1));

  // FDO-shaped provenance (identifier deferred)
  var fdo = {
    'fdo_type': 'capybara:risk_fire_evaluation_row',
    'derivedFrom': 'capybara-legacy [PID pending]',
    'license': 'CC-BY-4.0',
    'identifier': 'PID pending ingestion'
  };
  Object.keys(fdo).forEach(function(k){ out[k] = fdo[k]; });
  Object.keys(props).forEach(function(k){ out[k] = props[k]; });
  return ee.Feature(null, out);
}

// ---------------------------------------------------------------------------
// 1) CONCURRENT snapshot: call at the end of a normal run.
// riskProb01 : the run's posterior probability image (0-1)
// Returns ee.Feature. framing = "consistency" (see design notes).
// ---------------------------------------------------------------------------
function snapshotRiskVsFire(riskProb01, aoi, opts) {
  var daysBack = _opt(opts, 'firmsDaysBack');
  var thK = _opt(opts, 'brightnessThresholdK');
  var nowD = ee.Date(Date.now());
  var fire = firmsMask(aoi, nowD.advance(-daysBack, 'day'), nowD, thK);
  return evalRow(riskProb01, fire, aoi, {
    'row_type': 'concurrent_snapshot',
    'framing': 'consistency, not predictive skill',
    'run_date': nowD.format('YYYY-MM-dd'),
    'fire_window': 'last ' + daysBack + ' d (FIRMS, concurrent)'
  }, opts);
}

// ---------------------------------------------------------------------------
// 2) LAGGED hindcast: score a risk surface built AS OF date t against the
//    FIRMS record in (t, t + horizonDays]. This is the skill measure.
//
// buildRiskAsOf : function(ee.Date, aoi) -> ee.Image (posterior 0-1), i.e.
//    the model's risk builder with every "now" replaced by the given date.
//    (In the legacy script: pass a version of the pipeline where
//     ee.Date(Date.now()) is parameterized. No other change is needed,
//     because all inputs — GFS, CHIRPS, fire history — are date-filtered.)
// dates : ee.List of ISO date strings (e.g. monthly steps over 2019-2025)
// Returns ee.FeatureCollection, one row per date. framing = "skill".
// ---------------------------------------------------------------------------
function hindcastSkill(buildRiskAsOf, aoi, dates, opts) {
  var horizon = _opt(opts, 'horizonDays');
  var thK = _opt(opts, 'brightnessThresholdK');
  var feats = ee.List(dates).map(function(dstr) {
    var t = ee.Date(dstr);
    var risk = buildRiskAsOf(t, aoi);
    var fireAfter = firmsMask(aoi, t, t.advance(horizon, 'day'), thK);
    return evalRow(risk, fireAfter, aoi, {
      'row_type': 'hindcast',
      'framing': 'prospective skill (risk at t vs fire in (t, t+' + horizon + 'd])',
      'run_date': t.format('YYYY-MM-dd'),
      'fire_window': '(t, t+' + horizon + ' d] (FIRMS, lagged)'
    }, opts);
  });
  return ee.FeatureCollection(feats);
}

// ---------------------------------------------------------------------------
// Export helper: accumulate rows into the time-series table (outcome record)
// ---------------------------------------------------------------------------
function exportEvaluation(fc, description) {
  Export.table.toDrive({
    collection: ee.FeatureCollection(fc),
    description: description || 'capybara_risk_fire_timeseries',
    fileFormat: 'CSV'
  });
}

// ---------------------------------------------------------------------------
// USAGE (inside the legacy script, after the posterior image exists):
//
//   // concurrent, every operational run:
//   var row = snapshotRiskVsFire(posterior01, aoi);
//   exportEvaluation(ee.FeatureCollection([row]), 'run_' + runTag);
//
//   // hindcast, one-off or periodic:
//   var dates = ee.List(['2023-01-01','2023-02-01', /* ... monthly ... */]);
//   var skill = hindcastSkill(buildRiskAsOf, aoi, dates);
//   exportEvaluation(skill, 'hindcast_' + aoiTag);
//
// Reading the table:
//   - density_ratio > 1  : high band burns denser than the rest (information)
//   - hit_rate_high      : share of fire captured by the high band
//   - high_flag_fraction : how much area was flagged to get it (cost)
//   Plot density_ratio and hit_rate over run_date for the skill curve;
//   plot band_high_area_ha vs fire_area_ha for the raw risk-vs-fire series.
//
// CAVEATS (state these in any report using the outputs):
//   - FIRMS detects active burning, not ignition; cloud/overpass gaps exist.
//   - Concurrent rows are consistency only; the fire-history prior couples
//     recent fire to modeled risk mechanically.
//   - Hindcast validity requires buildRiskAsOf to use ONLY data available
//     before t (the legacy pipeline is date-filtered, so this holds if
//     every Date.now() is replaced by the parameter).
//   - Band thresholds are a display convention; report results for at least
//     one alternative threshold as a robustness check.
// ============================================================================


/************************************************************************************
CAPYBARA V2 UPGRADE MODULE (append to the multi-hazard script, or keep as a
separate file and paste sections in). Google Earth Engine JS API, ES5, same
style as the main script. Six upgrades, each independent and toggleable:

  U1. DATASET REFRESH constants (MCD12Q1 061, GHSL P2023A, VIIRS nightlights).
  U2. LEARNED FUSION (wildfire): random-forest classifier trained on
      hindcast-safe (features as of t) -> (FIRMS fire in (t, t+21d]) pairs.
      Replaces the hand-weighted Bayesian fusion with weights learned from
      the fire record. Output is naturally SPARSE and granular, i.e. it has
      the legacy-model character you prefer, but with measurable skill.
  U3. EMBEDDING CLASSIFIER PRIOR: RF on the 64 AlphaEarth bands with
      positive/negative samples, replacing cosine-similarity-to-mean-vector.
  U4. WN2 ENSEMBLE EXCEEDANCE: probability of exceedance across the 64
      members instead of collapsing to the ensemble mean. Free uncertainty.
  U5. VERIFICATION SUITE: ROC-AUC, Brier, ECE, reliability bins, computed
      identically for ANY set of risk surfaces (ml / bayes / legacy /
      weather-only / climatology-prior). This is the module that lets you
      TEST your observation that legacy+simple outperform bayes/ensemble
      for prioritization, with numbers a reviewer accepts.
  U6. FLOOD ONSET-GATED MODE: static susceptibility (JRC GSW + GloFAS
      100-yr hazard depth) that stays DARK until a dynamic trigger
      (precip z-score vs ENSO baseline) fires. Formalizes the behavior
      you like: risk lights up only near disaster onset.

INTEGRATION MAP (minimal diffs to the main script):
  - runWildfireModel: add modelClass option 'ml_rf'. When selected, call
      trainAndApplyFireRF(aoi, settings) and use its .p_ml as finalThreatFine.
  - runWildfireModel (WN2 branch): replace the plain .mean() hazard with
      wn2HazardExceedance(...) when settings.wn2Exceedance === true.
  - embeddingSignaturePriorFromFC(...): swap for embeddingRFPrior(...).
  - After the exposure panel: call verifyRiskSurfaces({...}) with every
      surface you want compared. One panel + one Console table + one CSV
      export per run.
  - runFloodModel: add modelClass 'onset_gated' -> buildOnsetGatedFlood(...).
  - Replace the U1 dataset IDs wherever the old ones appear.

NOTE ON YOUR SHARPNESS OBSERVATION:
  What you are describing is the classic calibration-vs-resolution split in
  forecast verification. The Bayes posterior is (by construction) smooth and
  base-rate honest: good expected-exposure numbers, bad triage map. The
  legacy multiplicative collapse has high RESOLUTION (it separates pixels
  hard), which is what prioritization needs. U2 gives you resolution WITH
  honest probabilities: an RF trained on rare fire labels outputs near-zero
  almost everywhere and spikes only where the feature combination has
  actually preceded fire. U5 then scores all of them on the same axis:
  AUC measures ranking quality (triage), ECE measures probability honesty
  (exposure math). Expect legacy to win AUC over bayes_fast and lose ECE.
  If it wins both, retire the Bayesian path with a clear conscience.
************************************************************************************/

// ============================================================
// U1. DATASET REFRESH CONSTANTS
// ============================================================
// Swap these in wherever the old IDs appear in the main script.
var V2_DATA = {
  // was 'MODIS/006/MCD12Q1' frozen at 2019 (006 is deprecated).
  LANDCOVER_IC: 'MODIS/061/MCD12Q1',          // yearly, 2001-2023
  // was 'JRC/GHSL/P2016/BUILT_LDSMT_GLOBE_V1'.
  GHSL_BUILT_IC: 'JRC/GHSL/P2023A/GHS_BUILT_S', // built surface m2 / 100m cell
  GHSL_BUILT_EPOCH: '2020-01-01',
  // was 'NOAA/DMSP-OLS/CALIBRATED_LIGHTS_V4' (ends 2013!).
  NIGHTLIGHTS_IC: 'NOAA/VIIRS/DNB/MONTHLY_V1/VCMSLCFG', // band 'avg_rad'
  // static flood hazard depth (100-yr return period) for the onset gate.
  GLOFAS_HAZARD_IC: 'JRC/CEMS_GLOFAS/FloodHazard/v1'    // band 'depth'
};

// Landcover for a target year, clamped to the collection's coverage.
function v2Landcover(year, region) {
  var y = Math.min(Math.max(year, 2001), 2023);
  return ee.ImageCollection(V2_DATA.LANDCOVER_IC)
    .filterDate(y + '-01-01', y + '-12-31')
    .first().select('LC_Type1').clip(region);
}

// Built-up boolean from GHSL P2023A (replaces builtupBool).
function v2BuiltupBool(region) {
  var built = ee.ImageCollection(V2_DATA.GHSL_BUILT_IC)
    .filterDate(V2_DATA.GHSL_BUILT_EPOCH,
                ee.Date(V2_DATA.GHSL_BUILT_EPOCH).advance(1, 'year'))
    .first().select('built_surface').clip(region);
  return built.gt(0).rename('builtupBool');
}

// ====================================================================
// v3.8: THE FIRE RECORD, PROPERLY (deep archive + fine-scale scars)
// ====================================================================
// Two separate problems were being confused.
//
// PROBLEM 1: WE WERE USING 7 YEARS OF A 25-YEAR ARCHIVE.
//   The prior read FIRMS from 2019 to 2025 because that is the ENSO table's
//   span. FIRMS actually begins in November 2000, and MODIS burned area
//   (MCD64A1) covers the same period. Using the deep archive roughly triples
//   the structural sample everywhere, and it costs nothing. Fixed below.
//
// PROBLEM 2: A LONGER ARCHIVE OF A COARSE SENSOR IS STILL A COARSE SENSOR.
//   This is the one that matters for the Cerros Orientales. FIRMS detects
//   active fire at ~1 km. A 3-hectare paramo fire that burns for four hours
//   does not reliably trigger a 1 km detection, and it never did, at any point
//   in the last 25 years. Adding more years of that sensor produces a longer
//   record of the same misses. It looks like more data while the detection
//   floor stays exactly where it was.
//   The fix is a FINER INSTRUMENT, not a longer record: Sentinel-2 burn scars
//   via dNBR at 20 m (2019 onward). These see the small scars that FIRMS never
//   registered. Expensive over a country; entirely reasonable over a city
//   buffer, which is exactly the case that needs it.

// Deep active-fire + burned-area mask. 2001 to present, both sensors.
function v2FireHistoryDeep(aoi, endMillis, opts) {
  opts = opts || {};
  var startYear = opts.startYear || 2001;
  var endD = endMillis ? ee.Date(endMillis) : ee.Date(Date.now());
  var startD = ee.Date(startYear + '-01-01');

  // FIRMS active fire (MODIS, ~1 km, 2000-present).
  var firms = ee.ImageCollection('FIRMS').select('T21')
    .filterDate(startD, endD).filterBounds(aoi);
  var firmsMask = ee.Image(ee.Algorithms.If(firms.size().gt(0),
    firms.max().gt(320), ee.Image(0))).unmask(0).rename('fire');

  // MODIS burned area (500 m, 2000-present). Catches fires that burned scars
  // but were never caught mid-flame by an overpass.
  var mcd = ee.ImageCollection('MODIS/061/MCD64A1').select('BurnDate')
    .filterDate(startD, endD).filterBounds(aoi);
  var mcdMask = ee.Image(ee.Algorithms.If(mcd.size().gt(0),
    mcd.max().gt(0), ee.Image(0))).unmask(0).rename('fire');

  return firmsMask.max(mcdMask).rename('fire').clip(aoi);
}

// Sentinel-2 burn scars via dNBR. THE layer that can actually see what burns
// in the Cerros Orientales.
//   NBR  = (NIR - SWIR2) / (NIR + SWIR2)
//   dNBR = NBR(pre-season) - NBR(post-season); a burn scar drops NBR sharply.
// Computed per year over the dry-season window, then unioned across years.
// A scar is a permanent-ish record of a fire that FIRMS may never have seen.
function v2BurnScarsS2(aoi, opts) {
  opts = opts || {};
  var y0 = opts.startYear || 2019;
  var y1 = opts.endYear || 2025;
  var seasonStart = opts.seasonStartMonth || 12;  // dry season begins
  var seasonLen = opts.seasonMonths || 4;         // Dec -> Mar
  // v3.10: 0.27, not 0.20. On the USGS dNBR scale 0.10-0.27 is "low severity",
  // which is precisely where harvest, ploughing and senescence live. 0.27 is
  // the moderate-severity floor. Small paramo fires do clear it; potato
  // harvest mostly does not.
  var thr = (opts.dnbrThreshold !== undefined) ? opts.dnbrThreshold : 0.27;
  var scale = opts.scale || 20;

  function nbr(img) {
    return img.normalizedDifference(['B8', 'B12']).rename('nbr');
  }
  function cleanS2(ic) {
    return ic.map(function(im) {
      var scl = im.select('SCL');
      var ok = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10));
      return nbr(im).updateMask(ok);
    });
  }

  // v3.9: single-season mode. When singleSeasonStart is given, compute the
  // scar for exactly the season beginning at that date. This is what makes
  // scars usable as an AS-OF label: the anchor sits at the season's start and
  // the label is whatever burned during it.
  if (opts.singleSeasonStart) {
    var sB = ee.Date(opts.singleSeasonStart);
    var sE = sB.advance(seasonLen, 'month');

    var preIC1 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(aoi).filterDate(sB.advance(-3, 'month'), sB)
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));
    // First post window: immediately after the season.
    var postIC1 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(aoi).filterDate(sE, sE.advance(2, 'month'))
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));
    // v3.10 PERSISTENCE window: 2 to 5 months after the season. A harvested
    // or ploughed field has greened up by now. A burn scar has not. This one
    // test removes most of the agricultural false positives, which in the
    // Sabana are the overwhelming majority.
    var postIC2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(aoi).filterDate(sE.advance(2, 'month'), sE.advance(5, 'month'))
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));

    var haveAll = preIC1.size().gt(0)
      .and(postIC1.size().gt(0)).and(postIC2.size().gt(0));

    return ee.Image(ee.Algorithms.If(haveAll, (function() {
      var pre  = cleanS2(preIC1).median();
      var pst1 = cleanS2(postIC1).median();
      var pst2 = cleanS2(postIC2).median();

      var dnbr1 = pre.subtract(pst1);       // the drop
      var dnbr2 = pre.subtract(pst2);       // still down months later?

      var burned = dnbr1.gte(thr)                    // (1) severity floor
        .and(dnbr2.gte(thr * 0.6))                   // (2) persistence
        .and(pst1.lte(0.25))                         // (3) absolutely dark
        .rename('scar').unmask(0);

      // (4) drop specks: a burn is a patch, noise is a pixel.
      var minPix = opts.minPatchPixels || 12;        // ~0.5 ha at 20 m
      var big = burned.selfMask()
        .connectedPixelCount(minPix + 5, false).gte(minPix).unmask(0);

      return burned.multiply(big).rename('scar');
    })(), ee.Image(0).rename('scar')))
      .reproject({crs: 'EPSG:4326', scale: scale}).clip(aoi);
  }

  var years = [];
  for (var y = y0; y <= y1; y++) years.push(y);

  var scars = ee.ImageCollection(years.map(function(yv) {
    // Pre-season window: the 2 months before the dry season starts.
    var seasonBegin = ee.Date.fromYMD(yv, seasonStart, 1);
    var preIC = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(aoi)
      .filterDate(seasonBegin.advance(-2, 'month'), seasonBegin)
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));
    // Post-season window: the 2 months after the dry season ends.
    var seasonEnd = seasonBegin.advance(seasonLen, 'month');
    var postIC = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(aoi)
      .filterDate(seasonEnd, seasonEnd.advance(2, 'month'))
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60));

    var ok = preIC.size().gt(0).and(postIC.size().gt(0));
    return ee.Image(ee.Algorithms.If(ok, (function() {
      var pre = cleanS2(preIC).median();
      var post = cleanS2(postIC).median();
      // v3.10: same severity floor and absolute-darkness test as the label
      // path. Without them this layer is a map of the agricultural calendar.
      return pre.subtract(post).gte(thr)
        .and(post.lte(0.25))
        .unmask(0).rename('scar');
    })(), ee.Image(0).rename('scar')));
  }));

  return scars.max().unmask(0).rename('scar')
    .reproject({crs: 'EPSG:4326', scale: scale})
    .clip(aoi);
}

// ====================================================================
// v3.0: PEAK-FIRE-MONTH DIAGNOSTIC (where to put the anchors)
// ====================================================================
// WHY. Verification anchors have to sit INSIDE the fire season or the label
// window contains no fires and the run measures nothing. v2.8's 'seasonal'
// mode projected today's window back one year at a time -- which works only
// if today happens to be in season. Run Portugal on 12 July and the anchors
// land on 20 June of 2023/24/25, which is BEFORE the Iberian season really
// starts: 3 of 4 anchors were gated for having under 20 fire pixels, and the
// entire Portugal conclusion rested on one window.
//
// The season is not something the user should have to know. Measure it:
// sum MODIS burned area (MCD64A1) by calendar month across recent years and
// take the peak. Anchors then go at the start of the peak month in each of
// the last N years, which puts every label window in the heart of the season
// AND makes the anchors mutually comparable.
//
// Returns ee.Dictionary {peak_month, monthly_ha: [12]}.
function v2PeakFireMonth(aoi, opts) {
  opts = opts || {};
  var y0 = opts.startYear || 2019;
  var y1 = opts.endYear || 2025;      // FIRMS is near-real-time; 2025 is safe
  var scale = opts.scale || 5000;
  var pixHa = ee.Image.pixelArea().divide(1e4);

  // v3.3: FIRMS, not MCD64A1. MCD64A1 maps burn SCARS at 500 m and is blind to
  // the small, short fires that dominate the Sabana de Bogota and the Cerros
  // Orientales: the entire 12-month profile for the Bogota AOI came back as
  // 0k, so the peak month fell through to a meaningless argmax of zeros.
  // FIRMS detects active fire at ~1 km and sees them. It over-counts long
  // fires (one scar, many detections), which is fine here -- we only need the
  // SHAPE of the season, not its magnitude.
  // v3.6: MEDIAN across years, not the sum. The sum is dominated by single
  // anomalous years: Bogota's September total (11k ha) came from one year,
  // and the anchors it generated held 0, 0, 23, 0, 14, 0 fire pixels, while
  // the real and reliable dry-season peak (January/February) was ignored.
  // The median asks which month burns RELIABLY, which is the question an
  // anchor needs answered.
  var yrs = [];
  for (var yy = y0; yy <= y1; yy++) yrs.push(yy);

  var monthlyMedian = ee.List.sequence(1, 12).map(function(m) {
    m = ee.Number(m);
    var perYear = ee.List(yrs.map(function(yv) {
      var ic = ee.ImageCollection('FIRMS').select('T21')
        .filterDate(yv + '-01-01', (yv + 1) + '-01-01')
        .filter(ee.Filter.calendarRange(m, m, 'month'))
        .filterBounds(aoi);
      var det = ee.Image(ee.Algorithms.If(ic.size().gt(0),
        ic.map(function(im) { return im.gt(320); }).sum(),
        ee.Image(0))).unmask(0);
      var ha = det.multiply(pixHa).reduceRegion({
        reducer: ee.Reducer.sum(), geometry: aoi, scale: scale,
        maxPixels: 1e13, bestEffort: true, tileScale: 16
      }).values().get(0);
      return ee.Number(ee.Algorithms.If(ha, ha, 0));
    }));
    return ee.Number(perYear.reduce(ee.Reducer.median()));
  });

  var arr = ee.Array(monthlyMedian);
  var peakIdx = arr.argmax().get(0);           // 0-based
  return ee.Dictionary({
    peak_month: ee.Number(peakIdx).add(1),
    monthly_ha: monthlyMedian
  });
}

// ====================================================================
// v2.6: FIRE-REGIME DIAGNOSTIC (auto prior-balance selection)
// ====================================================================
// WHY THIS EXISTS. The same hazard index scored AUC 0.51 in Colorado and
// 0.71 in Portugal, with nothing changed but the AOI. That is not tuning
// noise, it is a regime difference:
//
//   FLAMMABILITY-LIMITED (Portugal): fuel is everywhere and roughly uniform
//     (eucalyptus / maritime pine wall to wall). Fuel is not the scarce
//     variable, WEATHER is. A dryness-and-wind index ranks fires well, so
//     the forecast deserves the heavy weight.
//
//   FUEL-LIMITED (Colorado): fuel is scarce and heterogeneous, and the
//     aridity gradient runs BACKWARDS to the fuel gradient (the driest
//     ground -- shortgrass steppe on the eastern plains -- is the emptiest).
//     A weather index ranks the wrong pixels; fire history is the only thing
//     that knows where the fuel is. The forecast deserves LESS weight, not
//     more.
//
// A US/Europe lookup table would encode the correlation we happened to
// observe instead of the mechanism producing it (interior Spain behaves like
// Colorado; coastal Georgia behaves like Portugal). So measure the mechanism:
//
//   H (homogeneity) = 1 - CV(fuel_load) over the AOI.
//       Uniform fuel -> 1. Patchy fuel -> 0.
//   C (conflict)    = max(0, -rho(fuel_load, aridity)).
//       Dryness and fuel pulling in OPPOSITE directions -> 1. Aligned -> 0.
//   R (regime)      = H x (1 - C), clamped to [0,1].
//       R -> 1 : flammability-limited, trust the forecast (hazard-led).
//       R -> 0 : fuel-limited, trust the fire record (prior-led).
//
// The weights are then interpolated CONTINUOUSLY between the prior_dominant
// and hazard_dominant presets rather than snapped to a bucket.
//
// HONESTY: R is a hypothesis with a physical story, not a validated index.
// It was built from two regions. Validate it before trusting it: run the
// verification harness with PRIOR_BALANCE = auto vs each fixed preset across
// several regions and check that auto is never worse. The recipe is in the
// comment block at the end of this function.
function v2FireRegime(aoi, opts) {
  opts = opts || {};
  var scale = opts.scale || 5000;

  var load = v2FuelLoad(aoi).rename('load');

  // Climatological aridity: inverse of mean annual rainfall, normalized
  // WITHIN the AOI (we care about the internal gradient, not absolute mm).
  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
  var nowD = ee.Date(Date.now());
  var annual = chirps.filterDate(nowD.advance(-10, 'year'), nowD)
    .sum().divide(10).clip(aoi);
  var prPct = annual.reduceRegion({
    reducer: ee.Reducer.percentile([5, 95]), geometry: aoi, scale: scale,
    maxPixels: 1e13, bestEffort: true, tileScale: 16
  }).values();
  var prLo = ee.Number(ee.Algorithms.If(prPct.length().gt(0), prPct.get(0), 0));
  var prHi = ee.Number(ee.Algorithms.If(prPct.length().gt(1), prPct.get(1), prLo.add(1)));
  var aridity = ee.Image(1)
    .subtract(annual.unitScale(prLo, prHi.max(prLo.add(1e-6))).clamp(0, 1))
    .rename('aridity');

  // CV of fuel load.
  var ms = load.reduceRegion({
    reducer: ee.Reducer.mean().combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true}),
    geometry: aoi, scale: scale, maxPixels: 1e13, bestEffort: true, tileScale: 16
  });
  var mean = ee.Number(ee.Algorithms.If(ms.get('load_mean'), ms.get('load_mean'), 0.5)).max(1e-3);
  var sd   = ee.Number(ee.Algorithms.If(ms.get('load_stdDev'), ms.get('load_stdDev'), 0));
  var cv   = sd.divide(mean);

  // Spatial correlation between fuel load and aridity.
  var corr = load.addBands(aridity).reduceRegion({
    reducer: ee.Reducer.pearsonsCorrelation(), geometry: aoi, scale: scale,
    maxPixels: 1e13, bestEffort: true, tileScale: 16
  });
  var rho = ee.Number(ee.Algorithms.If(corr.get('correlation'), corr.get('correlation'), 0));

  // CV 0 -> H 1 ; CV >= 0.6 -> H 0.
  var H = ee.Number(1).subtract(cv.divide(0.6).min(1)).max(0);
  var C = rho.multiply(-1).max(0).min(1);
  var R = H.multiply(ee.Number(1).subtract(C)).clamp(0, 1);

  return ee.Dictionary({
    fuel_mean: mean, fuel_cv: cv, rho_fuel_aridity: rho,
    homogeneity: H, conflict: C, regime_index: R
  });
}

// Continuous interpolation between the two fixed presets. R = 0 gives exactly
// prior_dominant; R = 1 gives exactly hazard_dominant; balanced sits near 0.5.
function v2RegimeWeights(R) {
  function lerp(a, b) { return a + (b - a) * R; }
  return {
    regimeIndex:      R,
    wPriorFireEmb:    lerp(1.0, 0.6),
    wPriorFireDens:   lerp(0.8, 0.4),
    priorStrength:    lerp(1.0, 0.30),
    hazardWeight:     lerp(1.0, 2.0),
    calibStrength:    lerp(0.8, 0.4),
    priorSmoothMeters:lerp(3500, 2000),
    likePctlLo:       lerp(5, 10),
    likePctlHi:       lerp(95, 90),
    hazardSharpness:  lerp(1.8, 3.2),
    label: (R < 0.33) ? 'fuel-limited (prior-led)'
         : (R < 0.66) ? 'mixed (balanced)'
                      : 'flammability-limited (hazard-led)'
  };
}
// VALIDATION RECIPE (do this before quoting R anywhere):
//   For each of >= 5 regions spanning the gradient (e.g. Colorado, Arizona,
//   Portugal, Galicia, interior Spain, Georgia US, Chile), run the
//   verification harness with anchors = 3 under each of:
//     prior_dominant / balanced / hazard_dominant / auto
//   Auto passes if its AUC is within noise of the best fixed preset in every
//   region -- i.e. it never picks a loser. If auto ever picks a loser, the
//   R -> weights mapping (not the R diagnostic) is what needs refitting.

// ---- v2.3: FUEL LOAD (fixes the aridity inversion) ----------------
// Returns [0,1]: 0 = negligible biomass (bare rock, desert pavement,
// short-grass steppe), 1 = dense standing fuel (closed forest).
// Built from MOD13Q1 NDVI, using the ANNUAL PEAK rather than the current
// value, because what matters is how much fuel the site can grow, not how
// green it is today (dryness is already a separate term; peak NDVI and
// current dryness are the two halves PoF-class models keep apart).
// Two-part blend so the term is not purely spectral:
//   (a) peak NDVI over the trailing year  -> standing biomass proxy
//   (b) tree-cover fraction (MOD44B)      -> vertical fuel structure
function v2FuelLoad(aoi, asOfDate) {
  asOfDate = asOfDate ? ee.Date(asOfDate) : ee.Date(Date.now());
  var ndviIC = ee.ImageCollection('MODIS/061/MOD13Q1')
    .filterDate(asOfDate.advance(-1, 'year'), asOfDate)
    .filterBounds(aoi).select('NDVI');
  var peakNdvi = ee.Image(ee.Algorithms.If(ndviIC.size().gt(0),
    ndviIC.max().multiply(0.0001), ee.Image.constant(0.4)));
  // NDVI 0.15 (sparse steppe) -> 0 ; 0.75 (closed canopy) -> 1
  var loadNdvi = peakNdvi.unitScale(0.15, 0.75).clamp(0, 1);

  var treeIC = ee.ImageCollection('MODIS/006/MOD44B')
    .filterDate('2015-01-01', '2021-01-01').select('Percent_Tree_Cover');
  var tree = ee.Image(ee.Algorithms.If(treeIC.size().gt(0),
    treeIC.mean().divide(100), ee.Image.constant(0.3)));
  var loadTree = tree.unitScale(0, 0.6).clamp(0, 1);

  return loadNdvi.multiply(0.65).add(loadTree.multiply(0.35))
    .clamp(0, 1).rename('fuel_load').clip(aoi);
}

// Recent nightlights mean (replaces the dead DMSP-OLS input in flood risk3).
function v2Nightlights(region, endDate) {
  endDate = endDate || ee.Date(Date.now());
  var ic = ee.ImageCollection(V2_DATA.NIGHTLIGHTS_IC)
    .filterDate(endDate.advance(-12, 'month'), endDate)
    .select('avg_rad');
  return ee.Image(ee.Algorithms.If(ic.size().gt(0),
    ic.mean(), ee.Image.constant(0))).rename('night').clip(region);
}

// ============================================================
// U2. LEARNED FUSION (WILDFIRE): RF ON HINDCAST-SAFE SAMPLES
// ============================================================
// The estimator the current SOTA uses (PoF-class models): a classifier
// mapping (weather, fuel dryness, fuel presence, terrain, fire history,
// landscape signature) -> P(fire in the next H days). All the layers
// already exist in the main script; here they are rebuilt DATE-
// PARAMETERIZED so training pairs are causally clean: features use only
// data available before t, labels come strictly after t.
//
// Config knobs live in one place:
var RF_CFG = {
  horizonDays: 21,          // label window (t, t+H]; matches GFS <=504h
  // Training anchors: spread across seasons and ENSO phases. Each anchor is
  // one full feature-stack build, so this list is the main cost knob.
  // 6 anchors runs interactively on a Colombia-sized AOI. If the run times
  // out, cut to 4 and/or raise sampleScale to 4000 before touching anything
  // else. For a bigger, better model, run it once as a batch Export instead.
  anchorDates: [
    '2022-02-15', '2022-09-15',
    '2023-01-15', '2023-08-15',
    '2024-02-15', '2024-08-15'
  ],
  posPerAnchor: 300,        // fire pixels sampled per anchor date
  negPerAnchor: 600,        // no-fire pixels per anchor (2:1 neg:pos)
  sampleScale: 2000,        // sampling grid (m); coarser = faster
  numberOfTrees: 120,       // v2.7: 200 -> 120; AUC is flat past ~100 trees
  minLeafPopulation: 5,
  seed: 42,
  fireHistYears: 3,         // years of FIRMS history BEFORE t (feature)
  chirpsTrailDays: 90,
  chirpsBaselineYrs: 5,
  modisDrynessDays: 48,
  embYearMax: 2024,         // last available annual embedding layer
  // v2.7: the embedding field is 64 bands of a 10 m product -- roughly 85% of
  // the feature stack's memory. Three cuts keep it usable on country-scale
  // training regions:
  //   embBandsN     : use only the first N embedding axes. AlphaEarth's axes
  //                   are not ordered by variance, but a 16-axis subset still
  //                   carries a strong landscape signature and costs 4x less.
  //                   Set to 64 to use all of them on a small AOI.
  //   embWorkScale  : pinned to the SAMPLING grid, not a fixed 1 km, so a
  //                   3 km national training run stops paying 10 m costs.
  embBandsN: 16,
  embWorkScale: 2000,
  explainModel: false,      // rf.explain() is a second full pass; opt in
  tileScale: 16
};

// ---- date-parameterized feature stack --------------------------------
// Every band is computed "as of" date t. Returns a single multiband image.
// Bands (all float, roughly [0,1] or z-like; RF does not care about scale):
//   chirps_dry, modis_dry, aspect_dry, slope, elev_km,
//   fuel_frac, fire_hist_dens, t2m_z, rh_dry, wind_z, A00..A63 (optional)
function wfFeaturesAsOf(t, aoi, useEmbeddings, opts_embScale) {
  t = ee.Date(t);

  // (a) CHIRPS trailing-90d anomaly vs same-DOY climatology (prior 5 yrs).
  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
  var cur = chirps.filterDate(t.advance(-RF_CFG.chirpsTrailDays, 'day'), t)
    .sum().clip(aoi);
  var baseIC = ee.ImageCollection(
    ee.List.sequence(1, RF_CFG.chirpsBaselineYrs).map(function(k) {
      var end = t.advance(ee.Number(k).multiply(-1), 'year');
      var start = end.advance(-RF_CFG.chirpsTrailDays, 'day');
      return chirps.filterDate(start, end).sum().rename('precipitation');
    }));
  var baseMean = baseIC.mean().clip(aoi);
  var baseStd = baseIC.reduce(ee.Reducer.stdDev()).clip(aoi).max(1);
  var chirpsDry = ee.Image(0.5)
    .subtract(cur.subtract(baseMean).divide(baseStd).multiply(0.25))
    .clamp(0, 1).rename('chirps_dry');

  // (b) MODIS NDWI dryness (MOD13Q1 061, cloud-screened 16-day composites).
  var mod = ee.ImageCollection('MODIS/061/MOD13Q1')
    .filterDate(t.advance(-RF_CFG.modisDrynessDays, 'day'), t)
    .filterBounds(aoi).select(['sur_refl_b02', 'sur_refl_b07']);
  var modisDry = ee.Image(ee.Algorithms.If(mod.size().gt(0), (function() {
    var refl = mod.median().multiply(0.0001);
    var nir = refl.select('sur_refl_b02');
    var swir = refl.select('sur_refl_b07');
    var ndwi = nir.subtract(swir).divide(nir.add(swir).max(1e-6));
    return ee.Image(1).subtract(ndwi.unitScale(-0.2, 0.4).clamp(0, 1));
  })(), ee.Image.constant(0.5))).rename('modis_dry').clip(aoi);

  // (c) Terrain (static).
  var dem = ee.Image('CGIAR/SRTM90_V4').clip(aoi);
  var slope = ee.Terrain.slope(dem).unitScale(0, 30).clamp(0, 1).rename('slope');
  var aspect = ee.Terrain.aspect(dem);
  var aspectDry = aspect.subtract(202.5).multiply(Math.PI / 180).cos()
    .multiply(0.5).add(0.5).multiply(slope).rename('aspect_dry');
  var elevKm = dem.divide(1000).rename('elev_km');

  // (d) Burnable-fuel fraction from year-appropriate landcover (061).
  // Most recent landcover layer published BEFORE t (never peeks forward).
  var lc = ee.ImageCollection(V2_DATA.LANDCOVER_IC)
    .filterDate(t.advance(-2, 'year'), t).sort('system:time_start', false);
  var lcImg = ee.Image(ee.Algorithms.If(lc.size().gt(0),
    lc.first().select('LC_Type1'),
    v2Landcover(2023, aoi))).clip(aoi);
  var nonFuel = lcImg.eq(13).or(lcImg.eq(15)).or(lcImg.eq(16)).or(lcImg.eq(17));
  var fuelFrac = ee.Image(1).subtract(nonFuel)
    .focal_mean({radius: 1000, units: 'meters'}).rename('fuel_frac');

  // (e) Fire-history density BEFORE t (hindcast-safe: never peeks forward).
  var firmsHist = ee.ImageCollection('FIRMS').select('T21')
    .filterDate(t.advance(-RF_CFG.fireHistYears, 'year'), t)
    .filterBounds(aoi);
  var histMask = ee.Image(ee.Algorithms.If(firmsHist.size().gt(0),
    firmsHist.max().gt(320), ee.Image(0))).unmask(0);
  var fireHistDens = histMask
    .reproject({crs: 'EPSG:4326', scale: 6000})
    .reduceNeighborhood({
      reducer: ee.Reducer.mean(),
      kernel: ee.Kernel.circle({radius: 30000, units: 'meters'})
    }).rename('fire_hist_dens');

  // (f) Weather as of t: GFS archive images initialized in [t-1d, t],
  // forecast_hours <= 24 (analysis-adjacent). Neutral fallbacks if empty.
  var gfs = ee.ImageCollection('NOAA/GFS0P25')
    .filterDate(t.advance(-1, 'day'), t)
    .filter(ee.Filter.lte('forecast_hours', 24));
  var t2m = ee.Image(ee.Algorithms.If(gfs.size().gt(0),
    gfs.select('temperature_2m_above_ground').mean(),
    ee.Image.constant(295))).clip(aoi);
  var rh = ee.Image(ee.Algorithms.If(gfs.size().gt(0),
    gfs.select('relative_humidity_2m_above_ground').mean(),
    ee.Image.constant(50))).clip(aoi);
  var uw = ee.Image(ee.Algorithms.If(gfs.size().gt(0),
    gfs.select('u_component_of_wind_10m_above_ground').mean(),
    ee.Image.constant(0))).clip(aoi);
  var vw = ee.Image(ee.Algorithms.If(gfs.size().gt(0),
    gfs.select('v_component_of_wind_10m_above_ground').mean(),
    ee.Image.constant(2))).clip(aoi);
  var t2mZ = t2m.unitScale(273.15 + 10, 273.15 + 40).clamp(0, 1).rename('t2m_z');
  var rhDry = ee.Image(1).subtract(rh.unitScale(10, 90).clamp(0, 1)).rename('rh_dry');
  var windZ = uw.pow(2).add(vw.pow(2)).sqrt()
    .unitScale(0, 15).clamp(0, 1).rename('wind_z');

  // (h) v2.3: standing fuel load. Without it the classifier has fuel
  // PRESENCE (fuel_frac) but no notion of fuel ABUNDANCE, which is the
  // variable that separates a forested slope from a shortgrass plain.
  var fuelLoadB = v2FuelLoad(aoi, t).rename('fuel_load');

  var stack = ee.Image.cat([
    chirpsDry, modisDry, aspectDry, slope, elevKm,
    fuelFrac, fuelLoadB, fireHistDens, t2mZ, rhDry, windZ
  ]).toFloat();

  // (g) AlphaEarth embeddings (annual; use the layer closest below t.year,
  // capped at the last published year). Static landscape signature; adds
  // the 64-band "susceptibility" context the classifier can exploit far
  // better than a cosine-to-mean prior.
  if (useEmbeddings) {
    // v4.8 CRASH FIX. This asked for the range [2017-01-01, t). When t is
    // 2016-01-01 (a ground-RF training anchor) the start lies AFTER the end,
    // and Earth Engine rejects an empty date range outright. That one line
    // took down all eight verification anchors, because the RF surface lives
    // inside the surface dictionary and its error propagates to everything
    // built alongside it.
    // Clamp the end so the range can never invert. The guard against using a
    // FUTURE embedding is enforced where it belongs, in RF_GROUND_CFG below:
    // it is a leakage question, not a date-arithmetic one.
    var embEnd = ee.Date(ee.Number(t.millis())
      .max(ee.Date('2017-06-01').millis()));
    var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
      .filterDate('2017-01-01', RF_CFG.embYearMax + '-12-31')
      .filterDate(ee.Date('2017-01-01'), embEnd)
      .sort('system:time_start', false);
    var embImg = ee.Image(ee.Algorithms.If(emb.size().gt(0),
      emb.first(),
      ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
        .filterDate('2022-01-01', '2022-12-31').mosaic()
    )).clip(aoi);
    // v2.1/v2.7 MEMORY FIX: pin the native 10 m field to a coarse working grid
    // BEFORE it joins the stack, and keep only the first embBandsN axes.
    // Sampling or classifying the full native field is what blew the memory
    // limit: every sample point forced a huge multi-band aggregation, and the
    // map layer repeated it per pixel.
    var embScale = Math.max(RF_CFG.embWorkScale, (opts_embScale || 0));
    var nEmb = Math.max(1, Math.min(64, RF_CFG.embBandsN));
    var embSel = embImg.select(ee.List.sequence(0, nEmb - 1));
    stack = stack.addBands(embSel.toFloat()
      .reproject({crs: 'EPSG:4326', scale: embScale}));
  }
  return stack.clip(aoi);
}

// Label image: FIRMS fire in (t, t+H].
//
// v3.2 LABEL FILTERS. What counts as "a fire worth predicting" is a policy
// choice, not a technical one, and it changes the answer completely.
//
//   'all'     : every FIRMS detection. Correct where fire is a physical
//               process (Colorado, Iberia).
//   'natural' : detections in NATURAL vegetation only (drops MODIS classes
//               12 cropland, 13 urban, 14 cropland/natural mosaic).
//               THIS IS THE ONE FOR THE BOGOTA REGION. Around the Sabana,
//               most FIRMS pixels are deliberate agricultural burns -- pasture
//               renewal, stubble. A model that ranks those well has learned
//               the agricultural calendar, not the hazard. The fires that
//               matter for policy are the ones that ESCAPE: paramo and
//               sub-paramo in the Cerros Orientales, the Suesca / Sesquile
//               dry slopes, forest and protected land. Filtering the label to
//               natural vegetation is what turns "where do people burn" into
//               "where does fire go wrong".
//   'protected': detections inside WDPA protected areas only. The strictest
//               conservation-relevant target.
// v4.0: the ground-truth asset. Upload fire_events.geojson (from
// capybara_fdo_pipeline.py) as an Earth Engine table and put its ID here.
// ===================================================================
var CAPYBARA_VERSION = 'v5.9';


var CAPYBARA_BUILD = 'Bogota ground-truth build';
print('=== CAPYBARA EWS ' + CAPYBARA_VERSION + ' (' + CAPYBARA_BUILD + ') ===');
// ===================================================================

// Ground truth: 305 burned-area polygons attended and measured by the Bomberos
// de Bogota, 2009-2025, reprojected to WGS84 with FDO fields precomputed.
//   250 incendios forestales | 45 quemas | 9 conatos | 1 unclassified
//   median wildfire 1.72 ha | mean 5.72 ha | largest in 17 years 157.6 ha
//   304 of 305 fires are SMALLER THAN ONE MODIS PIXEL (100 ha)
// Season, measured from this record: January 75, February 57, March 36.
// Two thirds of all wildfires fall in Jan-Mar.
var UAECOB_ASSET = 'projects/tda-reserva/assets/capybara_fire_events_wgs84';

// ===================================================================
// v5.5: THE FIRE RECORD, HARD-CODED.
//
// 249 wildfire polygons attended and measured by the Bomberos de Bogota,
// 2009-2025, embedded directly in the script. No Earth Engine asset, no upload,
// no sharing permissions: paste the file, press Run, anywhere, by anyone.
//
// Geometry is simplified to ~22 m (Douglas-Peucker). That is not a compromise:
// the label raster is 100 m, and 80% of these fires are under 2.5 pixels across.
// The simplification is BELOW the resolution at which the model can see
// anything, so nothing the model could have used has been discarded. Full
// polygons at 5 decimals would be 875 KB; this is 57 KB.
//
// Format, per fire: [ [rings], area_ha, event_millis, localidad ]
//
// Provenance: UAECOB "Area afectada por evento forestal", published through
// IDECA at 1:2000, CC-BY 4.0. Attribution is the condition on which this is
// legal, and it is also simply correct: they did the hard part.
// PID prefix: https://w3id.org/capybara/fire-event/uaecob-
// ===================================================================
var UAECOB_FIRES_RAW = [
[[[[-74.13975,4.46032],[-74.13982,4.46106],[-74.13903,4.46228],[-74.13846,4.46261],[-74.13907,4.46003],[-74.13975,4.46032]]],2.41,1486944000000,"USME"],
[[[[-74.07812,4.54507],[-74.07822,4.54561],[-74.0777,4.54538],[-74.07684,4.54558],[-74.07671,4.54533],[-74.07712,4.54467],[-74.07814,4.54475],[-74.07812,4.54507]]],1.35,1486339200000,"SAN CRISTOBAL"],
[[[[-74.1863,4.65069],[-74.18686,4.65048],[-74.18832,4.64778],[-74.19144,4.65056],[-74.19112,4.6506],[-74.1901,4.65227],[-74.18958,4.65255],[-74.1863,4.65069]]],14.44,1504483200000,"BOSA"],
[[[[-74.18634,4.6506],[-74.18539,4.6511],[-74.18499,4.65082],[-74.18552,4.64949],[-74.18713,4.64854],[-74.1875,4.64861],[-74.18634,4.6506]]],4.05,1504483200000,"BOSA"],
[[[[-74.13445,4.52755],[-74.13407,4.52786],[-74.13339,4.52721],[-74.13258,4.52506],[-74.13331,4.52426],[-74.13363,4.52434],[-74.1339,4.52508],[-74.13445,4.52755]]],4.22,1425081600000,"CIUDAD BOLIVAR"],
[[[[-74.13414,4.53638],[-74.13314,4.53595],[-74.13234,4.53503],[-74.13279,4.53371],[-74.13253,4.53356],[-74.1334,4.53176],[-74.13343,4.53235],[-74.13473,4.53191],[-74.1354,4.53297],[-74.13491,4.53395],[-74.13485,4.53557],[-74.13414,4.53638]]],11.33,1424649600000,"CIUDAD BOLIVAR"],
[[[[-74.12599,4.52745],[-74.12554,4.52695],[-74.12579,4.52645],[-74.12619,4.52672],[-74.12647,4.53056],[-74.12562,4.53044],[-74.12599,4.52745]]],3.44,1425513600000,"CIUDAD BOLIVAR"],
[[[[-74.13167,4.53264],[-74.13152,4.53382],[-74.13099,4.53385],[-74.13053,4.5328],[-74.13088,4.53263],[-74.131,4.53334],[-74.13133,4.53343],[-74.13132,4.53257],[-74.13167,4.53264]]],1.08,1425513600000,"CIUDAD BOLIVAR"],
[[[[-74.05449,4.59622],[-74.05419,4.595],[-74.05491,4.59524],[-74.055,4.59565],[-74.05449,4.59622]]],0.59,1430956800000,"SANTA FE"],
[[[[-74.13669,4.52938],[-74.13611,4.53023],[-74.13541,4.52911],[-74.13635,4.52877],[-74.13669,4.52938]]],1.19,1424995200000,"CIUDAD BOLIVAR"],
[[[[-74.20652,4.60432],[-74.205,4.60533],[-74.20452,4.60411],[-74.20635,4.60326],[-74.20691,4.60394],[-74.20752,4.60397],[-74.20652,4.60432]]],3.42,1430611200000,"BOSA"],
[[[[-74.05762,4.61401],[-74.05639,4.61478],[-74.05535,4.61476],[-74.0539,4.61369],[-74.05361,4.613],[-74.05221,4.6123],[-74.05213,4.61182],[-74.05364,4.6119],[-74.05376,4.61167],[-74.05398,4.61211],[-74.05485,4.6122],[-74.05555,4.61184],[-74.05627,4.61232],[-74.05613,4.61256],[-74.05648,4.61235],[-74.0566,4.61286],[-74.05685,4.61266],[-74.05678,4.61287],[-74.05737,4.61301],[-74.05709,4.6134],[-74.05762,4.61401]]],10.78,1445817600000,"SANTA FE"],
[[[[-74.08468,4.52408],[-74.08544,4.52423],[-74.086,4.52481],[-74.08534,4.52628],[-74.08438,4.52557],[-74.08376,4.52554],[-74.08468,4.52408]]],3.34,1390348800000,"SAN CRISTOBAL"],
[[[[-74.08372,4.52537],[-74.0834,4.52498],[-74.08281,4.52504],[-74.08238,4.52443],[-74.08184,4.52441],[-74.08174,4.52397],[-74.08281,4.52449],[-74.08328,4.524],[-74.08399,4.52396],[-74.08428,4.52447],[-74.08372,4.52537]]],2.18,1390608000000,"USME"],
[[[[-74.01435,4.62487],[-74.01334,4.62517],[-74.013,4.62489],[-74.01368,4.62444],[-74.01435,4.62487]]],0.63,1390608000000,"CHAPINERO"],
[[[[-74.08035,4.53381],[-74.08017,4.53421],[-74.07988,4.53403],[-74.07973,4.53342],[-74.0801,4.53359],[-74.08006,4.53324],[-74.07901,4.53232],[-74.07975,4.53166],[-74.07949,4.53117],[-74.08035,4.53381]]],1.42,1391126400000,"SAN CRISTOBAL"],
[[[[-74.17587,4.51968],[-74.17349,4.51783],[-74.17401,4.51745],[-74.17358,4.51659],[-74.1742,4.51685],[-74.17587,4.51968]]],2.35,1391990400000,"CIUDAD BOLIVAR"],
[[[[-74.08688,4.52625],[-74.08602,4.5262],[-74.08592,4.52525],[-74.08688,4.52625]]],0.74,1391904000000,"SAN CRISTOBAL"],
[[[[-74.1335,4.50316],[-74.13307,4.50312],[-74.13301,4.50221],[-74.13191,4.50159],[-74.13184,4.50109],[-74.13064,4.5028],[-74.13094,4.50228],[-74.13064,4.50095],[-74.13083,4.50049],[-74.13033,4.50025],[-74.12997,4.49917],[-74.12872,4.49934],[-74.12893,4.49885],[-74.12841,4.49797],[-74.12841,4.49705],[-74.1293,4.49597],[-74.12898,4.49538],[-74.1293,4.49513],[-74.12915,4.49493],[-74.12976,4.4944],[-74.12988,4.49388],[-74.1312,4.49315],[-74.13129,4.49206],[-74.13239,4.49123],[-74.13311,4.48935],[-74.13404,4.48858],[-74.13455,4.48887],[-74.13597,4.4885],[-74.13699,4.49017],[-74.13734,4.49145],[-74.13893,4.49175],[-74.13832,4.49166],[-74.13783,4.49295],[-74.13644,4.49497],[-74.13663,4.4957],[-74.1358,4.49759],[-74.1357,4.49898],[-74.1334,4.50248],[-74.1335,4.50316]]],95.73,1393113600000,"CIUDAD BOLIVAR"],
[[[[-74.07855,4.54426],[-74.07887,4.54461],[-74.07846,4.54483],[-74.07711,4.54479],[-74.07855,4.54426]]],0.69,1392163200000,"SAN CRISTOBAL"],
[[[[-74.08257,4.52827],[-74.08111,4.52877],[-74.08137,4.52795],[-74.08253,4.5279],[-74.08257,4.52827]]],1.22,1389744000000,"SAN CRISTOBAL"],
[[[[-74.10183,4.53591],[-74.10141,4.536],[-74.10112,4.53514],[-74.10163,4.53474],[-74.10199,4.5354],[-74.10183,4.53591]]],0.85,1388620800000,"USME"],
[[[[-74.16146,4.49758],[-74.16202,4.49847],[-74.16186,4.49886],[-74.16082,4.49825],[-74.16146,4.49758]]],0.96,1396137600000,"CIUDAD BOLIVAR"],
[[[[-74.07713,4.55832],[-74.07631,4.5584],[-74.07619,4.55762],[-74.07711,4.55715],[-74.07711,4.55774],[-74.07739,4.55756],[-74.07713,4.55832]]],1.11,1395878400000,"SAN CRISTOBAL"],
[[[[-74.08228,4.52578],[-74.08126,4.52538],[-74.08117,4.52491],[-74.08183,4.52487],[-74.08228,4.52578]]],0.75,1396051200000,"USME"],
[[[[-74.08511,4.48925],[-74.08528,4.48892],[-74.08645,4.48979],[-74.08609,4.48994],[-74.08511,4.48925]]],0.59,1395792000000,"USME"],
[[[[-74.17249,4.51094],[-74.17233,4.51058],[-74.17181,4.51052],[-74.17199,4.51018],[-74.17272,4.50989],[-74.17345,4.51006],[-74.17347,4.51041],[-74.17249,4.51094]]],1.14,1397433600000,"CIUDAD BOLIVAR"],
[[[[-74.1584,4.56438],[-74.15742,4.56354],[-74.15729,4.56383],[-74.15687,4.56294],[-74.15759,4.56258],[-74.15784,4.56347],[-74.15934,4.56492],[-74.1584,4.56438]]],1.9,1412121600000,"CIUDAD BOLIVAR"],
[[[[-74.12776,4.53189],[-74.12996,4.53179],[-74.13088,4.53236],[-74.13097,4.53444],[-74.13068,4.53491],[-74.12935,4.53543],[-74.12794,4.53428],[-74.1276,4.53278],[-74.12776,4.53189]]],11.72,1412121600000,"CIUDAD BOLIVAR"],
[[[[-74.0217,4.70912],[-74.02198,4.70909],[-74.02209,4.70998],[-74.02161,4.7102],[-74.02136,4.70986],[-74.02038,4.70989],[-74.02052,4.7094],[-74.02155,4.70891],[-74.0217,4.70912]]],1.42,1408838400000,"USAQUEN"],
[[[[-74.04562,4.65737],[-74.04561,4.65823],[-74.04513,4.65852],[-74.04518,4.65816],[-74.04471,4.65813],[-74.04424,4.65682],[-74.04562,4.65737]]],1.41,1409702400000,"CHAPINERO"],
[[[[-74.10812,4.52855],[-74.10885,4.5291],[-74.10921,4.52833],[-74.10982,4.52903],[-74.10952,4.52902],[-74.10928,4.52951],[-74.10812,4.52855]]],0.89,1411862400000,"USME"],
[[[[-74.0761,4.55982],[-74.07568,4.56037],[-74.07509,4.55876],[-74.07542,4.55871],[-74.07563,4.55921],[-74.07629,4.55869],[-74.0765,4.5599],[-74.0761,4.55982]]],1.29,1411689600000,"SAN CRISTOBAL"],
[[[[-74.28758,4.0288],[-74.2869,4.02875],[-74.28678,4.02737],[-74.28725,4.02672],[-74.28758,4.0288]]],1.33,1400976000000,"SUMAPAZ"],
[[[[-74.24161,4.13004],[-74.23618,4.1315],[-74.23692,4.1322],[-74.23638,4.13266],[-74.2351,4.13179],[-74.23361,4.12939],[-74.23361,4.12863],[-74.23547,4.12724],[-74.23545,4.12579],[-74.23724,4.1235],[-74.24042,4.12211],[-74.24379,4.12459],[-74.24439,4.12863],[-74.24258,4.1273],[-74.24013,4.12846],[-74.24044,4.12919],[-74.24161,4.13004]]],74.61,1419897600000,"SUMAPAZ"],
[[[[-74.1736,4.56946],[-74.17369,4.56996],[-74.17438,4.56993],[-74.1742,4.57014],[-74.17395,4.56995],[-74.17373,4.57065],[-74.17302,4.56979],[-74.1736,4.56946]]],0.82,1409702400000,"CIUDAD BOLIVAR"],
[[[[-74.17519,4.55893],[-74.17588,4.55858],[-74.17615,4.55758],[-74.17587,4.55744],[-74.17524,4.55841],[-74.17521,4.55756],[-74.1743,4.55729],[-74.17365,4.55664],[-74.1737,4.55612],[-74.17406,4.5559],[-74.17388,4.55549],[-74.17476,4.55485],[-74.17464,4.5544],[-74.17685,4.55397],[-74.17727,4.55489],[-74.1779,4.55477],[-74.17832,4.55524],[-74.17931,4.55491],[-74.1802,4.55587],[-74.18081,4.55601],[-74.1798,4.55674],[-74.18056,4.55759],[-74.17987,4.55821],[-74.18008,4.55861],[-74.17959,4.55955],[-74.17937,4.55854],[-74.17896,4.5581],[-74.17887,4.5584],[-74.17854,4.55841],[-74.1785,4.55813],[-74.17796,4.55842],[-74.17765,4.55973],[-74.17739,4.55937],[-74.17674,4.55941],[-74.17668,4.56013],[-74.17638,4.5602],[-74.17531,4.56004],[-74.1749,4.55944],[-74.17519,4.55893]]],31.02,1410480000000,"CIUDAD BOLIVAR"],
[[[[-74.13467,4.53164],[-74.13261,4.53165],[-74.13225,4.53116],[-74.13255,4.53039],[-74.13078,4.52977],[-74.13023,4.52852],[-74.13178,4.52795],[-74.134,4.52786],[-74.13451,4.52851],[-74.13497,4.53033],[-74.13467,4.53164]]],15.08,1362614400000,"CIUDAD BOLIVAR"],
[[[[-74.15924,4.53845],[-74.15914,4.53885],[-74.15845,4.5389],[-74.15852,4.53937],[-74.15811,4.53898],[-74.15776,4.53926],[-74.1576,4.53823],[-74.15884,4.53801],[-74.15924,4.53845]]],1.78,1357516800000,"CIUDAD BOLIVAR"],
[[[[-74.14644,4.52739],[-74.14538,4.52711],[-74.14605,4.52658],[-74.14638,4.52668],[-74.14644,4.52739]]],0.92,1357603200000,"CIUDAD BOLIVAR"],
[[[[-74.15593,4.55301],[-74.15571,4.55256],[-74.15689,4.55221],[-74.15698,4.55327],[-74.1566,4.5535],[-74.15572,4.55312],[-74.15593,4.55301]]],1.42,1358294400000,"CIUDAD BOLIVAR"],
[[[[-74.17503,4.54864],[-74.17598,4.54818],[-74.1761,4.54938],[-74.17509,4.54913],[-74.17503,4.54864]]],1.37,1357084800000,"CIUDAD BOLIVAR"],
[[[[-74.025,4.657],[-74.02505,4.65762],[-74.02421,4.6574],[-74.02422,4.65715],[-74.025,4.657]]],0.5,1357084800000,"CHAPINERO"],
[[[[-74.01169,4.62763],[-74.01181,4.62686],[-74.01236,4.62674],[-74.01273,4.62711],[-74.0125,4.62791],[-74.01178,4.62805],[-74.01169,4.62763]]],1.25,1357084800000,"CHAPINERO"],
[[[[-74.08506,4.52674],[-74.08493,4.52749],[-74.08322,4.52701],[-74.0828,4.52642],[-74.08319,4.52564],[-74.08411,4.52514],[-74.08506,4.52674]]],3.83,1380412800000,"SAN CRISTOBAL"],
[[[[-74.13753,4.52068],[-74.1366,4.52101],[-74.13618,4.52061],[-74.13585,4.51795],[-74.13616,4.51751],[-74.13658,4.51813],[-74.1371,4.51824],[-74.13735,4.5179],[-74.13762,4.51831],[-74.13753,4.52068]]],5.38,1383264000000,"CIUDAD BOLIVAR"],
[[[[-74.08459,4.54938],[-74.08466,4.5489],[-74.08627,4.54945],[-74.08599,4.54996],[-74.08546,4.54951],[-74.08459,4.54938]]],1.12,1373241600000,"SAN CRISTOBAL"],
[[[[-74.03465,4.67129],[-74.0363,4.66975],[-74.03701,4.67037],[-74.0374,4.67142],[-74.03795,4.67179],[-74.03862,4.67158],[-74.03833,4.67203],[-74.03801,4.67186],[-74.03749,4.67225],[-74.03766,4.67275],[-74.03741,4.67303],[-74.036,4.67217],[-74.03498,4.67204],[-74.03465,4.67129]]],7.37,1379894400000,"CHAPINERO"],
[[[[-74.16836,4.56078],[-74.16925,4.56025],[-74.17066,4.56083],[-74.17137,4.56191],[-74.17184,4.56204],[-74.17152,4.56332],[-74.17006,4.56319],[-74.16915,4.56268],[-74.16836,4.56078]]],8.55,1356825600000,"CIUDAD BOLIVAR"],
[[[[-74.16482,4.55841],[-74.16461,4.55788],[-74.16519,4.55713],[-74.16546,4.55722],[-74.1658,4.55803],[-74.16482,4.55841]]],1.25,1356825600000,"CIUDAD BOLIVAR"],
[[[[-74.15505,4.56169],[-74.1561,4.56104],[-74.15675,4.5614],[-74.15798,4.56322],[-74.15817,4.56372],[-74.15789,4.56418],[-74.15742,4.56445],[-74.15708,4.56421],[-74.15675,4.56309],[-74.15598,4.56217],[-74.15505,4.56169]]],4.87,1356825600000,"CIUDAD BOLIVAR"],
[[[[-74.20802,4.62702],[-74.20928,4.62644],[-74.20969,4.6272],[-74.20829,4.62774],[-74.20802,4.62702]]],1.47,1356825600000,"BOSA"],
[[[[-74.10731,4.52883],[-74.10674,4.52824],[-74.10703,4.52771],[-74.10749,4.52834],[-74.10756,4.5288],[-74.10731,4.52883]]],0.58,1306195200000,"USME"],
[[[[-74.17871,4.51855],[-74.17845,4.51873],[-74.17775,4.51827],[-74.17804,4.51725],[-74.17864,4.51753],[-74.17893,4.51726],[-74.17909,4.51762],[-74.17886,4.51787],[-74.17914,4.51808],[-74.17871,4.51855]]],1.69,1314662400000,"CIUDAD BOLIVAR"],
[[[[-74.01947,4.70936],[-74.01983,4.70802],[-74.02123,4.7071],[-74.02138,4.70728],[-74.02048,4.70853],[-74.01947,4.70936]]],1.54,1317513600000,"USAQUEN"],
[[[[-74.17745,4.56346],[-74.17724,4.56305],[-74.17757,4.56161],[-74.17785,4.56264],[-74.17745,4.56346]]],0.72,1317427200000,"CIUDAD BOLIVAR"],
[[[[-74.13882,4.52013],[-74.1383,4.52025],[-74.13803,4.51891],[-74.13902,4.51799],[-74.13932,4.51834],[-74.13882,4.52013]]],2.27,1317427200000,"CIUDAD BOLIVAR"],
[[[[-74.00827,4.74435],[-74.00765,4.74458],[-74.00628,4.74394],[-74.00697,4.74343],[-74.00631,4.74319],[-74.00587,4.74251],[-74.00693,4.74234],[-74.00682,4.7413],[-74.005,4.74072],[-74.00544,4.73986],[-74.00654,4.74077],[-74.00724,4.73958],[-74.00788,4.73972],[-74.00852,4.74075],[-74.00881,4.74186],[-74.00853,4.74252],[-74.00907,4.74343],[-74.00827,4.74435]]],12.48,1257292800000,"USAQUEN"],
[[[[-74.08055,4.54749],[-74.08108,4.54756],[-74.08112,4.54976],[-74.07997,4.54893],[-74.08004,4.54751],[-74.08055,4.54749]]],2.8,1260748800000,"SAN CRISTOBAL"],
[[[[-74.08264,4.54963],[-74.08295,4.54823],[-74.08397,4.54853],[-74.08424,4.54959],[-74.08301,4.54989],[-74.08264,4.54963]]],2.24,1261008000000,"SAN CRISTOBAL"],
[[[[-74.08532,4.52663],[-74.08542,4.52472],[-74.08716,4.52472],[-74.08685,4.52524],[-74.08684,4.52647],[-74.0858,4.52615],[-74.08564,4.5269],[-74.08532,4.52663]]],3.49,1262131200000,"SAN CRISTOBAL"],
[[[[-74.17295,4.55307],[-74.17355,4.55276],[-74.17441,4.55369],[-74.17339,4.55531],[-74.17277,4.55557],[-74.17186,4.55663],[-74.17184,4.5532],[-74.17295,4.55307]]],7.46,1249603200000,"CIUDAD BOLIVAR"],
[[[[-74.16698,4.55889],[-74.16717,4.55763],[-74.16749,4.5588],[-74.1682,4.5592],[-74.16755,4.56044],[-74.16698,4.55889]]],1.84,1243641600000,"CIUDAD BOLIVAR"],
[[[[-74.16965,4.56324],[-74.17004,4.5633],[-74.17036,4.56399],[-74.17029,4.56477],[-74.16987,4.5651],[-74.16914,4.56448],[-74.16969,4.56415],[-74.16937,4.56337],[-74.16965,4.56324]]],1.76,1245801600000,"CIUDAD BOLIVAR"],
[[[[-74.09305,4.49725],[-74.09284,4.4965],[-74.09359,4.49624],[-74.09276,4.49541],[-74.09285,4.49518],[-74.09442,4.49508],[-74.09456,4.49614],[-74.09499,4.49672],[-74.09447,4.49714],[-74.0939,4.49629],[-74.09305,4.49725]]],3.35,1261872000000,"USME"],
[[[[-74.09619,4.54028],[-74.09572,4.53946],[-74.09606,4.53896],[-74.09652,4.53932],[-74.09672,4.54024],[-74.09708,4.54005],[-74.09702,4.54148],[-74.0965,4.54205],[-74.0966,4.54109],[-74.09619,4.54028]]],2.16,1249516800000,"SAN CRISTOBAL"],
[[[[-74.09419,4.53559],[-74.09411,4.53493],[-74.0946,4.53483],[-74.09478,4.53555],[-74.09441,4.53584],[-74.09419,4.53559]]],0.62,1261180800000,"SAN CRISTOBAL"],
[[[[-74.01688,4.72938],[-74.0162,4.72913],[-74.01581,4.72847],[-74.01622,4.72834],[-74.01691,4.72868],[-74.01688,4.72938]]],0.9,1252454400000,"USAQUEN"],
[[[[-74.0762,4.55046],[-74.07669,4.55141],[-74.07709,4.55156],[-74.07667,4.55215],[-74.07597,4.5521],[-74.07574,4.55177],[-74.07575,4.55035],[-74.0762,4.55046]]],1.65,1258934400000,"SAN CRISTOBAL"],
[[[[-74.09599,4.49495],[-74.0956,4.49543],[-74.09595,4.49424],[-74.09568,4.49393],[-74.09602,4.4933],[-74.09625,4.49449],[-74.09599,4.49495]]],0.68,1261699200000,"USME"],
[[[[-74.0964,4.50591],[-74.09594,4.50604],[-74.09579,4.50657],[-74.09489,4.50676],[-74.09426,4.50477],[-74.09482,4.50471],[-74.0948,4.5054],[-74.09512,4.50562],[-74.09571,4.50506],[-74.09641,4.50586],[-74.09667,4.50577],[-74.0964,4.50591]]],2.7,1261872000000,"USME"],
[[[[-74.01129,4.68327],[-74.00713,4.68117],[-74.0063,4.68112],[-74.00615,4.68069],[-74.00667,4.68063],[-74.00733,4.68114],[-74.00764,4.68086],[-74.00882,4.6812],[-74.00927,4.68102],[-74.01011,4.68162],[-74.0106,4.6814],[-74.01057,4.68197],[-74.01134,4.68284],[-74.01129,4.68327]]],4.88,1262822400000,"USAQUEN"],
[[[[-74.07499,4.55625],[-74.07503,4.55552],[-74.07477,4.55534],[-74.07428,4.55595],[-74.07216,4.55568],[-74.07173,4.55518],[-74.07195,4.55338],[-74.07148,4.55278],[-74.07238,4.55049],[-74.07311,4.54944],[-74.07306,4.54798],[-74.07262,4.54743],[-74.0728,4.54713],[-74.07335,4.54752],[-74.07368,4.54718],[-74.07386,4.54794],[-74.07486,4.54905],[-74.07576,4.5491],[-74.07786,4.55014],[-74.07958,4.54836],[-74.08055,4.54958],[-74.08095,4.55075],[-74.08027,4.55288],[-74.0805,4.55312],[-74.08037,4.55446],[-74.07904,4.55392],[-74.07711,4.55239],[-74.07627,4.55281],[-74.07672,4.55368],[-74.0759,4.55514],[-74.07696,4.55576],[-74.07692,4.55618],[-74.07499,4.55625]]],59.66,1262476800000,"SAN CRISTOBAL"],
[[[[-74.06997,4.5333],[-74.06972,4.53381],[-74.06834,4.53392],[-74.06839,4.53353],[-74.06809,4.53347],[-74.06758,4.53398],[-74.06714,4.53385],[-74.06771,4.53334],[-74.06982,4.533],[-74.06997,4.5333]]],1.68,1262908800000,"SAN CRISTOBAL"],
[[[[-74.05239,4.62069],[-74.05223,4.61959],[-74.05319,4.61665],[-74.0532,4.61546],[-74.05357,4.61493],[-74.05412,4.61495],[-74.05463,4.61591],[-74.05642,4.61704],[-74.05561,4.61754],[-74.056,4.61899],[-74.05528,4.61924],[-74.05514,4.61966],[-74.05469,4.61925],[-74.05377,4.61932],[-74.05239,4.62069]]],15.3,1262563200000,"SANTA FE"],
[[[[-74.14567,4.4384],[-74.14552,4.43974],[-74.14458,4.44008],[-74.14373,4.43968],[-74.14343,4.43633],[-74.14485,4.43583],[-74.14517,4.43672],[-74.14516,4.43868],[-74.14567,4.4384]]],8.12,1262304000000,"CIUDAD BOLIVAR"],
[[[[-74.01859,4.60874],[-74.01805,4.60881],[-74.01785,4.6077],[-74.01758,4.60764],[-74.01767,4.60675],[-74.01818,4.60606],[-74.01864,4.60624],[-74.01924,4.606],[-74.02029,4.60474],[-74.02102,4.60483],[-74.02123,4.60567],[-74.01991,4.60815],[-74.01933,4.60885],[-74.01859,4.60874]]],10.2,1263340800000,"SANTA FE"],
[[[[-74.09641,4.50586],[-74.09603,4.50529],[-74.09712,4.50466],[-74.09774,4.50477],[-74.09764,4.50531],[-74.09641,4.50586]]],1.31,1263427200000,"USME"],
[[[[-74.10305,4.54508],[-74.10232,4.54475],[-74.10123,4.54311],[-74.10293,4.5434],[-74.10341,4.54457],[-74.10305,4.54508]]],2.72,1262304000000,"RAFAEL URIBE URIBE"],
[[[[-74.07706,4.53078],[-74.07678,4.53131],[-74.07492,4.53114],[-74.075,4.53025],[-74.07556,4.52989],[-74.07636,4.53094],[-74.07706,4.53078]]],2.06,1262908800000,"SAN CRISTOBAL"],
[[[[-74.08625,4.48957],[-74.0854,4.48917],[-74.08541,4.48879],[-74.08606,4.48859],[-74.08646,4.48889],[-74.08658,4.48954],[-74.08625,4.48957]],[[-74.01114,4.6832],[-74.00615,4.68069],[-74.00667,4.68063],[-74.00733,4.68114],[-74.00764,4.68086],[-74.00882,4.6812],[-74.00927,4.68102],[-74.01011,4.68162],[-74.0106,4.6814],[-74.01078,4.68245],[-74.01134,4.68284],[-74.01114,4.6832]]],5.87,1262822400000,"USAQUEN"],
[[[[-74.01568,4.72683],[-74.01385,4.72693],[-74.01236,4.72651],[-74.01229,4.72678],[-74.01296,4.72702],[-74.01299,4.72739],[-74.01182,4.72745],[-74.01159,4.7273],[-74.01172,4.72688],[-74.01234,4.72633],[-74.01177,4.72511],[-74.0113,4.72519],[-74.01151,4.72557],[-74.01066,4.72634],[-74.01074,4.72684],[-74.01055,4.72662],[-74.01028,4.72698],[-74.00946,4.72684],[-74.00949,4.72609],[-74.00983,4.72594],[-74.00998,4.72534],[-74.00963,4.72545],[-74.00935,4.72656],[-74.00884,4.72673],[-74.00884,4.72574],[-74.00808,4.72501],[-74.00849,4.72351],[-74.00849,4.72197],[-74.009,4.72143],[-74.00936,4.72215],[-74.01033,4.72125],[-74.01153,4.7216],[-74.01256,4.72152],[-74.01243,4.722],[-74.01286,4.72283],[-74.01233,4.72327],[-74.01323,4.72357],[-74.01371,4.72338],[-74.01366,4.72366],[-74.01456,4.72376],[-74.01514,4.72462],[-74.01591,4.72441],[-74.01646,4.72477],[-74.01656,4.72506],[-74.01603,4.72496],[-74.01522,4.7256],[-74.01477,4.7253],[-74.01449,4.72548],[-74.01478,4.72578],[-74.01469,4.72648],[-74.01568,4.72683]]],35.3,1266019200000,"USAQUEN"],
[[[[-74.09494,4.49675],[-74.09562,4.49702],[-74.09612,4.49832],[-74.09409,4.49705],[-74.09373,4.49636],[-74.09435,4.49668],[-74.09455,4.49717],[-74.09494,4.49675]]],1.74,1265414400000,"USME"],
[[[[-74.09296,4.49726],[-74.09301,4.49799],[-74.09192,4.4983],[-74.09153,4.49876],[-74.0906,4.49835],[-74.09026,4.49761],[-74.09025,4.49705],[-74.09275,4.49697],[-74.09296,4.49726]]],4.17,1265241600000,"USME"],
[[[[-74.15968,4.54421],[-74.15946,4.54498],[-74.15895,4.54511],[-74.15876,4.5441],[-74.15968,4.54421]]],0.79,1265414400000,"CIUDAD BOLIVAR"],
[[[[-74.12949,4.18066],[-74.12966,4.18216],[-74.12899,4.18275],[-74.12912,4.18373],[-74.12824,4.18569],[-74.12509,4.18839],[-74.12485,4.18772],[-74.12383,4.18739],[-74.12319,4.18108],[-74.1268,4.18075],[-74.12619,4.18259],[-74.12647,4.18328],[-74.12789,4.18427],[-74.12821,4.18397],[-74.12802,4.1818],[-74.12845,4.18063],[-74.12949,4.18066]]],35.43,1265846400000,"SUMAPAZ"],
[[[[-74.13177,4.37734],[-74.1308,4.37719],[-74.13081,4.37768],[-74.13037,4.37802],[-74.1294,4.37729],[-74.12898,4.37642],[-74.1295,4.37623],[-74.13059,4.37658],[-74.13176,4.37587],[-74.13172,4.37674],[-74.13204,4.37685],[-74.13177,4.37734]]],3.98,1266278400000,"USME"],
[[[[-74.17214,4.38837],[-74.17106,4.38778],[-74.17184,4.38758],[-74.1723,4.38809],[-74.17214,4.38837]]],0.68,1266192000000,"CIUDAD BOLIVAR"],
[[[[-74.14102,4.43204],[-74.14016,4.43256],[-74.1393,4.43223],[-74.13945,4.43105],[-74.14041,4.43107],[-74.14102,4.43204]]],2.33,1265932800000,"USME"],
[[[[-74.11462,4.53177],[-74.1125,4.53112],[-74.11408,4.53079],[-74.11404,4.53139],[-74.11462,4.53177]]],1.13,1266278400000,"USME"],
[[[[-74.15708,4.5265],[-74.15633,4.52729],[-74.15575,4.52712],[-74.15597,4.52619],[-74.15651,4.52621],[-74.1565,4.52571],[-74.15754,4.52525],[-74.15708,4.5265]]],2.31,1266710400000,"CIUDAD BOLIVAR"],
[[[[-74.08456,4.53243],[-74.08429,4.53284],[-74.08325,4.53225],[-74.08361,4.53168],[-74.08336,4.53117],[-74.08367,4.53105],[-74.084,4.53137],[-74.08456,4.53243]]],1.23,1265500800000,"SAN CRISTOBAL"],
[[[[-74.0997,4.49472],[-74.09929,4.49473],[-74.09891,4.49399],[-74.09768,4.49492],[-74.09779,4.49436],[-74.09879,4.49384],[-74.09946,4.49282],[-74.09873,4.49278],[-74.09856,4.49328],[-74.09808,4.4933],[-74.0979,4.4937],[-74.09713,4.49316],[-74.097,4.49264],[-74.09766,4.49162],[-74.09728,4.49131],[-74.09791,4.4906],[-74.09841,4.49089],[-74.0985,4.49166],[-74.09903,4.49239],[-74.09982,4.49282],[-74.0997,4.49472]]],6.78,1266710400000,"USME"],
[[[[-74.11201,4.44809],[-74.11079,4.44729],[-74.11165,4.44735],[-74.11201,4.44809]]],0.55,1266364800000,"USME"],
[[[[-74.02716,4.62623],[-74.02552,4.62574],[-74.02523,4.62531],[-74.0259,4.62543],[-74.02679,4.62459],[-74.02716,4.62623]]],1.84,1267747200000,"CHAPINERO"],
[[[[-74.07062,4.53279],[-74.07022,4.53273],[-74.06989,4.53311],[-74.06759,4.53313],[-74.06758,4.53339],[-74.06738,4.533],[-74.06714,4.53385],[-74.0676,4.53421],[-74.06716,4.53463],[-74.06687,4.53454],[-74.0669,4.53402],[-74.06618,4.53362],[-74.06727,4.53295],[-74.06702,4.5323],[-74.06761,4.53275],[-74.06753,4.53211],[-74.06829,4.53184],[-74.06853,4.53224],[-74.069,4.53195],[-74.06924,4.53234],[-74.06942,4.53185],[-74.06999,4.53218],[-74.06993,4.53195],[-74.07074,4.53167],[-74.07102,4.53208],[-74.07079,4.53185],[-74.07062,4.53279]]],6.03,1268611200000,"SAN CRISTOBAL"],
[[[[-74.00775,4.68014],[-74.00704,4.68004],[-74.00656,4.67961],[-74.00698,4.67923],[-74.00775,4.68014]]],0.59,1268524800000,"USAQUEN"],
[[[[-74.12291,4.51609],[-74.12199,4.51602],[-74.12208,4.51553],[-74.12248,4.51539],[-74.12291,4.51609]]],0.51,1267920000000,"USME"],
[[[[-74.09482,4.52889],[-74.09533,4.53014],[-74.09517,4.53035],[-74.09479,4.52998],[-74.09444,4.53015],[-74.09447,4.52912],[-74.09482,4.52889]]],0.86,1269129600000,"SAN CRISTOBAL"],
[[[[-74.07668,4.54506],[-74.07589,4.54485],[-74.07593,4.54422],[-74.07717,4.54437],[-74.07763,4.5441],[-74.07827,4.54445],[-74.07815,4.54482],[-74.07731,4.54516],[-74.07668,4.54506]]],2.07,1269475200000,"SAN CRISTOBAL"],
[[[[-74.11124,4.52728],[-74.10988,4.52777],[-74.1103,4.52642],[-74.11081,4.52646],[-74.11149,4.52709],[-74.11124,4.52728]]],1.64,1269648000000,"USME"],
[[[[-74.10316,4.54853],[-74.10348,4.54847],[-74.10397,4.54985],[-74.1034,4.5505],[-74.1029,4.55021],[-74.10253,4.54888],[-74.10316,4.54853]]],2.2,1268611200000,"RAFAEL URIBE URIBE"],
[[[[-74.05427,4.62338],[-74.05431,4.6227],[-74.05483,4.62382],[-74.0544,4.62388],[-74.05427,4.62338]]],0.51,1269302400000,"CHAPINERO"],
[[[[-74.17364,4.52202],[-74.17342,4.52252],[-74.17249,4.52198],[-74.17291,4.52178],[-74.17364,4.52202]]],0.54,1268697600000,"CIUDAD BOLIVAR"],
[[[[-74.10219,4.54247],[-74.10167,4.54268],[-74.10156,4.54169],[-74.10206,4.54198],[-74.10219,4.54247]]],0.54,1268524800000,"RAFAEL URIBE URIBE"],
[[[[-74.10439,4.53688],[-74.10382,4.53632],[-74.10395,4.53589],[-74.10456,4.53603],[-74.10439,4.53688]]],0.75,1269820800000,"USME"],
[[[[-74.13177,4.37734],[-74.1308,4.37719],[-74.13081,4.37768],[-74.13037,4.37802],[-74.1294,4.37729],[-74.12898,4.37642],[-74.1295,4.37623],[-74.13059,4.37658],[-74.13176,4.37587],[-74.13172,4.37674],[-74.13204,4.37685],[-74.13177,4.37734]]],3.98,1266278400000,"USME"],
[[[[-74.08229,4.53638],[-74.0823,4.53595],[-74.08288,4.53569],[-74.08269,4.53648],[-74.08229,4.53638]]],0.52,1268006400000,"SAN CRISTOBAL"],
[[[[-74.13013,4.3778],[-74.1294,4.37729],[-74.12919,4.37699],[-74.12965,4.377],[-74.129,4.37632],[-74.13074,4.37642],[-74.13152,4.37546],[-74.13181,4.37592],[-74.13138,4.37652],[-74.13202,4.37676],[-74.1322,4.37697],[-74.13196,4.3773],[-74.1323,4.3774],[-74.13036,4.37729],[-74.13056,4.37787],[-74.13097,4.37787],[-74.13125,4.37832],[-74.13069,4.37873],[-74.13082,4.37847],[-74.13013,4.3778]]],4.74,1265414400000,"USME"],
[[[[-74.00786,4.73993],[-74.00778,4.73969],[-74.00852,4.74075],[-74.00881,4.74186],[-74.00853,4.74252],[-74.00907,4.74343],[-74.00823,4.74438],[-74.0074,4.74194],[-74.00829,4.74092],[-74.00786,4.73993]]],4.23,1257292800000,"USAQUEN"],
[[[[-74.08005,4.54835],[-74.0805,4.54849],[-74.08004,4.54751],[-74.08108,4.54756],[-74.08121,4.54827],[-74.0808,4.54846],[-74.08054,4.54933],[-74.08121,4.54969],[-74.0801,4.54917],[-74.08005,4.54835]]],1.9,1260748800000,"SAN CRISTOBAL"],
[[[[-74.08121,4.54827],[-74.08127,4.54961],[-74.08054,4.54933],[-74.0808,4.54846],[-74.08121,4.54827]]],0.77,1260748800000,"SAN CRISTOBAL"],
[[[[-74.08645,4.52644],[-74.08632,4.52535],[-74.08675,4.52465],[-74.08702,4.52492],[-74.08699,4.52606],[-74.08684,4.52647],[-74.08645,4.52644]]],1.02,1262131200000,"SAN CRISTOBAL"],
[[[[-74.15858,4.53615],[-74.15841,4.53509],[-74.15873,4.5347],[-74.15963,4.53488],[-74.16017,4.53459],[-74.16058,4.53601],[-74.16138,4.53613],[-74.16187,4.53564],[-74.16207,4.5375],[-74.16012,4.53938],[-74.15858,4.53615]]],12.32,1252540800000,"CIUDAD BOLIVAR"],
[[[[-74.16965,4.56324],[-74.17004,4.5633],[-74.17036,4.56399],[-74.17029,4.56477],[-74.16987,4.5651],[-74.16914,4.56448],[-74.16969,4.56415],[-74.16937,4.56337],[-74.16965,4.56324]]],1.76,1245801600000,"CIUDAD BOLIVAR"],
[[[[-74.09307,4.49726],[-74.09284,4.4965],[-74.09357,4.49627],[-74.09307,4.49726]],[[-74.09421,4.49654],[-74.09494,4.49676],[-74.09469,4.49714],[-74.09421,4.49654]]],0.9,1261872000000,"USME"],
[[[[-74.09489,4.50676],[-74.09419,4.50515],[-74.09445,4.50467],[-74.09485,4.50474],[-74.09471,4.50512],[-74.09512,4.50562],[-74.09565,4.50503],[-74.09641,4.50586],[-74.09667,4.50577],[-74.09594,4.50604],[-74.09579,4.50657],[-74.09489,4.50676]]],2.7,1260835200000,"USME"],
[[[[-74.06745,4.53384],[-74.06714,4.53385],[-74.06771,4.53334],[-74.06982,4.533],[-74.07001,4.5332],[-74.06972,4.53381],[-74.06834,4.53392],[-74.06839,4.53353],[-74.06809,4.53347],[-74.06745,4.53384]]],1.68,1262908800000,"SAN CRISTOBAL"],
[[[[-74.14378,4.4397],[-74.14343,4.43633],[-74.14469,4.43577],[-74.14505,4.43648],[-74.14501,4.43867],[-74.14567,4.4384],[-74.14556,4.43937],[-74.14499,4.43972],[-74.14378,4.43938],[-74.14378,4.4397]]],6.77,1262304000000,"CIUDAD BOLIVAR"],
[[[[-74.14378,4.4397],[-74.14378,4.43938],[-74.14499,4.43972],[-74.14556,4.43937],[-74.14552,4.43974],[-74.14451,4.44004],[-74.14378,4.4397]]],0.72,1262304000000,"CIUDAD BOLIVAR"],
[[[[-74.14469,4.43577],[-74.14514,4.4365],[-74.14516,4.43868],[-74.14565,4.43841],[-74.14522,4.43876],[-74.14491,4.43798],[-74.14505,4.43648],[-74.14469,4.43577]]],0.62,1262304000000,"CIUDAD BOLIVAR"],
[[[[-74.10217,4.54327],[-74.10293,4.5434],[-74.10341,4.54457],[-74.1032,4.54487],[-74.10246,4.54415],[-74.10217,4.54327]]],1.11,1262304000000,"RAFAEL URIBE URIBE"],
[[[[-74.07706,4.5307],[-74.07678,4.53131],[-74.07492,4.53114],[-74.075,4.53025],[-74.07556,4.52989],[-74.07636,4.53094],[-74.07706,4.5307]]],2.06,1262908800000,"SAN CRISTOBAL"],
[[[[-74.13975,4.46032],[-74.13982,4.46106],[-74.13903,4.46228],[-74.13846,4.46261],[-74.13907,4.46003],[-74.13975,4.46032]]],2.41,1486944000000,"USME"],
[[[[-74.07812,4.54507],[-74.07822,4.54561],[-74.0777,4.54538],[-74.07684,4.54558],[-74.07671,4.54533],[-74.07712,4.54467],[-74.07814,4.54475],[-74.07812,4.54507]]],1.35,1486339200000,"SAN CRISTOBAL"],
[[[[-74.09395,4.49408],[-74.09421,4.49282],[-74.09392,4.49287],[-74.09389,4.49171],[-74.09362,4.49164],[-74.09413,4.49092],[-74.09468,4.49141],[-74.09467,4.49221],[-74.09395,4.49408]]],1.72,1487116800000,"USME"],
[[[[-74.07916,4.54568],[-74.07897,4.54639],[-74.07802,4.54642],[-74.07771,4.54601],[-74.07803,4.54563],[-74.07916,4.54568]]],1.08,1451606400000,"SAN CRISTOBAL"],
[[[[-74.01189,4.62514],[-74.0129,4.62517],[-74.01244,4.62708],[-74.012,4.62685],[-74.01189,4.62514]]],1.86,1451952000000,"CHAPINERO"],
[[[[-74.071,4.76904],[-74.07033,4.76998],[-74.06988,4.77006],[-74.07041,4.76894],[-74.071,4.76904]]],0.69,1451692800000,"SUBA"],
[[[[-74.08157,4.53367],[-74.08046,4.53414],[-74.08034,4.5339],[-74.08091,4.53219],[-74.08157,4.53367]]],1.58,1452384000000,"SAN CRISTOBAL"],
[[[[-74.09951,4.5475],[-74.09867,4.54693],[-74.0992,4.54632],[-74.09984,4.54694],[-74.09951,4.5475]]],0.89,1451692800000,"SAN CRISTOBAL"],
[[[[-74.16286,4.53627],[-74.16225,4.53621],[-74.16156,4.53505],[-74.16232,4.53445],[-74.16296,4.53477],[-74.16293,4.53529],[-74.16335,4.53518],[-74.16357,4.53587],[-74.16355,4.53616],[-74.16286,4.53627]]],2.71,1453420800000,"CIUDAD BOLIVAR"],
[[[[-74.16119,4.53448],[-74.16052,4.53573],[-74.16002,4.5381],[-74.15951,4.53766],[-74.1594,4.53608],[-74.15825,4.53497],[-74.15906,4.53295],[-74.15999,4.53287],[-74.16007,4.53241],[-74.16119,4.53448]]],9.82,1453248000000,"CIUDAD BOLIVAR"],
[[[[-74.03378,4.67499],[-74.0336,4.67415],[-74.03426,4.67355],[-74.03462,4.67424],[-74.03461,4.67399],[-74.03494,4.67401],[-74.03551,4.67479],[-74.0346,4.67534],[-74.03445,4.67506],[-74.03413,4.67532],[-74.03378,4.67499]]],2.44,1453248000000,"CHAPINERO"],
[[[[-74.10821,4.48906],[-74.10982,4.49095],[-74.10993,4.49214],[-74.10781,4.49001],[-74.10754,4.48938],[-74.10821,4.48906]]],3.24,1453680000000,"USME"],
[[[[-74.10183,4.55564],[-74.10304,4.5588],[-74.10183,4.55564],[-74.10211,4.55413],[-74.10352,4.55458],[-74.10417,4.55736],[-74.10461,4.55737],[-74.10478,4.55813],[-74.10584,4.55837],[-74.10341,4.55951],[-74.10316,4.55908],[-74.10334,4.55953],[-74.10314,4.55952],[-74.10238,4.5589],[-74.10189,4.55793],[-74.10183,4.55564]]],13.54,1452643200000,"RAFAEL URIBE URIBE"],
[[[[-74.01574,4.72777],[-74.016,4.72754],[-74.01664,4.72778],[-74.0166,4.72833],[-74.01616,4.7286],[-74.0161,4.72812],[-74.0156,4.72843],[-74.01574,4.72777]]],0.79,1453334400000,"USAQUEN"],
[[[[-74.07581,4.55365],[-74.07667,4.55403],[-74.07685,4.55564],[-74.07614,4.55516],[-74.07626,4.55473],[-74.07582,4.55399],[-74.07514,4.55396],[-74.07516,4.55366],[-74.07581,4.55365]]],1.59,1453161600000,"SAN CRISTOBAL"],
[[[[-74.1058,4.55094],[-74.10253,4.55214],[-74.10311,4.54741],[-74.10415,4.55012],[-74.10518,4.54935],[-74.1058,4.55094]]],8.57,1453075200000,"RAFAEL URIBE URIBE"],
[[[[-74.06826,4.53944],[-74.0676,4.53909],[-74.06694,4.53936],[-74.0673,4.53875],[-74.06798,4.53858],[-74.06826,4.53944]]],0.84,1452902400000,"SAN CRISTOBAL"],
[[[[-74.06795,4.56375],[-74.06901,4.56394],[-74.06951,4.56456],[-74.06854,4.5658],[-74.06778,4.56435],[-74.06795,4.56375]]],2.43,1452902400000,"SAN CRISTOBAL"],
[[[[-74.16817,4.388],[-74.16801,4.38884],[-74.1676,4.3883],[-74.16642,4.3882],[-74.16637,4.38756],[-74.16744,4.38678],[-74.16808,4.38676],[-74.16758,4.38747],[-74.16768,4.3879],[-74.16817,4.388]]],2.48,1455753600000,"CIUDAD BOLIVAR"],
[[[[-74.09301,4.4979],[-74.0915,4.49794],[-74.09149,4.49681],[-74.09182,4.49614],[-74.0915,4.4953],[-74.09206,4.49456],[-74.09196,4.49423],[-74.09157,4.49434],[-74.0915,4.49371],[-74.09273,4.49413],[-74.09302,4.49616],[-74.09346,4.49644],[-74.09274,4.49688],[-74.09301,4.4979]]],6.65,1455753600000,"USME"],
[[[[-74.16157,4.4993],[-74.16041,4.49907],[-74.15975,4.49842],[-74.16025,4.49792],[-74.16163,4.4989],[-74.16157,4.4993]]],1.72,1454371200000,"CIUDAD BOLIVAR"],
[[[[-74.14891,4.52812],[-74.1485,4.52838],[-74.14814,4.52769],[-74.14877,4.52754],[-74.14891,4.52812]]],0.6,1454630400000,"CIUDAD BOLIVAR"],
[[[[-74.06561,4.57602],[-74.06521,4.57615],[-74.06555,4.5791],[-74.0634,4.58019],[-74.06244,4.58148],[-74.06174,4.58175],[-74.05909,4.58084],[-74.05796,4.57954],[-74.05467,4.57931],[-74.05317,4.57818],[-74.05192,4.57777],[-74.05144,4.5754],[-74.05233,4.57399],[-74.05253,4.57307],[-74.05376,4.5713],[-74.05458,4.57085],[-74.0575,4.57191],[-74.06067,4.57036],[-74.06445,4.57083],[-74.06578,4.57044],[-74.06746,4.57154],[-74.06762,4.57353],[-74.06833,4.5739],[-74.06806,4.57442],[-74.06707,4.57496],[-74.06701,4.57583],[-74.06561,4.57602]]],157.56,1454284800000,"SAN CRISTOBAL"],
[[[[-74.09706,4.53878],[-74.09708,4.54127],[-74.09649,4.54089],[-74.09564,4.53937],[-74.09706,4.53878]]],2.57,1455667200000,"SAN CRISTOBAL"],
[[[[-74.08204,4.55671],[-74.08158,4.55745],[-74.0818,4.55757],[-74.08232,4.55699],[-74.08272,4.55751],[-74.08212,4.55745],[-74.08244,4.55827],[-74.08176,4.5586],[-74.08146,4.55922],[-74.08101,4.55921],[-74.08083,4.55849],[-74.08031,4.55814],[-74.07982,4.55865],[-74.08011,4.55793],[-74.08174,4.55664],[-74.08204,4.55671]]],3.83,1454371200000,"SAN CRISTOBAL"],
[[[[-74.10425,4.55462],[-74.10206,4.55406],[-74.10271,4.55167],[-74.10527,4.55175],[-74.10425,4.55462]]],8.27,1455840000000,"RAFAEL URIBE URIBE"],
[[[[-74.09616,4.49597],[-74.09552,4.49599],[-74.09564,4.49471],[-74.096,4.49423],[-74.09586,4.4957],[-74.09616,4.49597]]],0.73,1458864000000,"USME"],
[[[[-74.09431,4.51988],[-74.0941,4.51756],[-74.09512,4.51724],[-74.09452,4.51825],[-74.09431,4.51988]]],1.28,1458864000000,"SAN CRISTOBAL"],
[[[[-74.08332,4.54967],[-74.08265,4.55042],[-74.08153,4.55019],[-74.08123,4.54975],[-74.08267,4.54999],[-74.08332,4.54967]]],0.91,1456876800000,"SAN CRISTOBAL"],
[[[[-74.20694,4.22203],[-74.20624,4.22212],[-74.20609,4.22189],[-74.20532,4.22249],[-74.2056,4.22128],[-74.20482,4.22072],[-74.20424,4.22088],[-74.20425,4.22059],[-74.20396,4.22064],[-74.20323,4.22132],[-74.20319,4.221],[-74.20273,4.22119],[-74.20269,4.22286],[-74.20215,4.22331],[-74.20244,4.22302],[-74.20263,4.22413],[-74.20164,4.22417],[-74.20127,4.22387],[-74.20098,4.2242],[-74.199,4.22464],[-74.19868,4.22394],[-74.19697,4.22257],[-74.19739,4.22205],[-74.19787,4.22233],[-74.19767,4.22194],[-74.19559,4.22217],[-74.19539,4.2219],[-74.19563,4.22138],[-74.1966,4.22091],[-74.19665,4.22028],[-74.19757,4.22],[-74.19759,4.22038],[-74.19819,4.21994],[-74.19804,4.21945],[-74.1972,4.2197],[-74.19653,4.21933],[-74.19674,4.21869],[-74.19842,4.21763],[-74.19791,4.21758],[-74.19786,4.21712],[-74.19742,4.21685],[-74.19615,4.21724],[-74.19637,4.2167],[-74.19729,4.21669],[-74.19718,4.21622],[-74.19764,4.21604],[-74.1967,4.21543],[-74.19739,4.21546],[-74.19783,4.21576],[-74.19777,4.21605],[-74.1981,4.21596],[-74.19765,4.21552],[-74.1986,4.21554],[-74.19728,4.21536],[-74.1979,4.21461],[-74.19685,4.2132],[-74.19822,4.21307],[-74.19868,4.21344],[-74.19892,4.21244],[-74.19947,4.21264],[-74.20036,4.21406],[-74.20015,4.21348],[-74.20241,4.21351],[-74.20347,4.21394],[-74.20451,4.21348],[-74.20493,4.21432],[-74.20473,4.21465],[-74.20355,4.21469],[-74.20248,4.21525],[-74.20265,4.21586],[-74.20198,4.21784],[-74.20244,4.2178],[-74.20245,4.21859],[-74.20274,4.21878],[-74.20422,4.21814],[-74.20484,4.21913],[-74.20548,4.21912],[-74.20559,4.21955],[-74.2068,4.21886],[-74.2071,4.22028],[-74.20674,4.22144],[-74.20694,4.22203]]],87.55,1453248000000,"SUMAPAZ"],
[[[[-74.2644,4.00735],[-74.26359,4.00776],[-74.26195,4.00787],[-74.26129,4.00715],[-74.26131,4.00621],[-74.25943,4.0052],[-74.25894,4.00578],[-74.25843,4.00427],[-74.2578,4.00506],[-74.25762,4.00373],[-74.25777,4.00291],[-74.25813,4.00322],[-74.25832,4.00242],[-74.2588,4.00233],[-74.25878,4.00174],[-74.25926,4.0019],[-74.25917,4.00231],[-74.26039,4.0007],[-74.26103,4.00108],[-74.26226,4.00015],[-74.26288,4.00008],[-74.26305,3.99969],[-74.26385,4.00006],[-74.2647,3.99928],[-74.26508,3.99998],[-74.2659,3.99976],[-74.26601,4.00023],[-74.26616,3.99991],[-74.26597,4.00068],[-74.26558,4.00069],[-74.26538,4.00174],[-74.26584,4.0023],[-74.26599,4.00191],[-74.26631,4.00191],[-74.26675,4.0025],[-74.26597,4.0023],[-74.26546,4.00323],[-74.26506,4.00334],[-74.26523,4.00362],[-74.26427,4.0052],[-74.2644,4.00735]]],51.4,1452816000000,"SUMAPAZ"],
[[[[-74.0986,4.51512],[-74.09789,4.51589],[-74.09802,4.51495],[-74.09852,4.51468],[-74.0986,4.51512]]],0.76,1546300800000,"USME"],
[[[[-74.16881,4.65541],[-74.16903,4.65543],[-74.16874,4.65562],[-74.16887,4.65591],[-74.16725,4.65616],[-74.16651,4.65796],[-74.16609,4.65767],[-74.16593,4.65784],[-74.16618,4.65654],[-74.16701,4.65582],[-74.16881,4.65541]]],2.62,1546560000000,"KENNEDY"],
[[[[-74.07727,4.56002],[-74.07709,4.56065],[-74.07666,4.56081],[-74.07673,4.56017],[-74.07635,4.56013],[-74.07587,4.5612],[-74.07563,4.55989],[-74.0762,4.56001],[-74.0762,4.55958],[-74.07673,4.55944],[-74.07727,4.56002]]],1.56,1546560000000,"SAN CRISTOBAL"],
[[[[-74.1677,4.65554],[-74.16683,4.65598],[-74.16575,4.65519],[-74.16645,4.65493],[-74.1677,4.65554]]],1.26,1546646400000,"KENNEDY"],
[[[[-74.31698,3.93968],[-74.31747,3.94268],[-74.31473,3.94306],[-74.31698,3.93968]]],5.11,1546646400000,"SUMAPAZ"],
[[[[-74.15866,4.60608],[-74.15682,4.60546],[-74.15681,4.60466],[-74.15701,4.6045],[-74.15821,4.60492],[-74.15884,4.6055],[-74.15866,4.60608]]],2.41,1547510400000,"KENNEDY"],
[[[[-74.09818,4.51589],[-74.09726,4.51581],[-74.09789,4.51518],[-74.09793,4.51573],[-74.09831,4.51558],[-74.09818,4.51589]]],0.5,1550102400000,"USME"],
[[[[-74.03019,4.66604],[-74.0315,4.66691],[-74.03056,4.66673],[-74.02978,4.66606],[-74.03019,4.66604]]],0.64,1550188800000,"CHAPINERO"],
[[[[-74.17882,4.58298],[-74.1789,4.58392],[-74.17725,4.58368],[-74.17776,4.58311],[-74.1784,4.58334],[-74.17882,4.58298]]],1.14,1550448000000,"CIUDAD BOLIVAR"],
[[[[-74.06647,4.53048],[-74.06614,4.53098],[-74.0656,4.53086],[-74.06567,4.53022],[-74.06531,4.53076],[-74.06505,4.53043],[-74.06573,4.53003],[-74.06604,4.53028],[-74.06588,4.5308],[-74.06647,4.53048]]],0.69,1550793600000,"SAN CRISTOBAL"],
[[[[-74.14853,4.57376],[-74.14824,4.57504],[-74.14854,4.57564],[-74.14825,4.57563],[-74.14784,4.5753],[-74.1479,4.57394],[-74.14853,4.57376]]],0.9,1550793600000,"CIUDAD BOLIVAR"],
[[[[-74.12276,4.51578],[-74.1225,4.5153],[-74.1231,4.51386],[-74.12374,4.51431],[-74.12543,4.51301],[-74.1249,4.51552],[-74.1237,4.51576],[-74.12342,4.51624],[-74.12276,4.51578]]],6.04,1550880000000,"USME"],
[[[[-74.06622,4.53009],[-74.06645,4.53047],[-74.06608,4.53102],[-74.06498,4.53053],[-74.06514,4.5302],[-74.06622,4.53009]]],1.2,1551830400000,"SAN CRISTOBAL"],
[[[[-74.10053,4.51797],[-74.10064,4.51878],[-74.10111,4.51942],[-74.10084,4.52004],[-74.10014,4.5199],[-74.09911,4.51856],[-74.09971,4.51808],[-74.10053,4.51797]]],2.75,1551830400000,"USME"],
[[[[-74.11207,4.52797],[-74.11211,4.52947],[-74.11178,4.52945],[-74.11121,4.52885],[-74.11178,4.52863],[-74.11207,4.52797]]],0.86,1552262400000,"USME"],
[[[[-74.21073,4.63521],[-74.21057,4.63581],[-74.21003,4.63612],[-74.20909,4.63377],[-74.21041,4.63423],[-74.21073,4.63521]]],2.72,1552262400000,"BOSA"],
[[[[-74.12581,4.49816],[-74.12534,4.49901],[-74.12286,4.50002],[-74.12198,4.49924],[-74.12234,4.49826],[-74.12202,4.49726],[-74.12232,4.4968],[-74.12288,4.49683],[-74.12362,4.49759],[-74.12602,4.49774],[-74.12581,4.49816]]],9.49,1552435200000,"USME"],
[[[[-74.10926,4.49034],[-74.10993,4.49105],[-74.10986,4.49206],[-74.10926,4.49034]]],0.78,1552608000000,"USME"],
[[[[-74.09774,4.51734],[-74.09769,4.5183],[-74.09693,4.51831],[-74.09685,4.5175],[-74.09774,4.51734]]],1.19,1552694400000,"USME"],
[[[[-74.11192,4.52754],[-74.11066,4.52728],[-74.11051,4.527],[-74.11083,4.52679],[-74.11204,4.52707],[-74.11219,4.52744],[-74.11192,4.52754]]],0.88,1552867200000,"USME"],
[[[[-74.14581,4.52482],[-74.14491,4.52684],[-74.14445,4.52682],[-74.1438,4.52568],[-74.14409,4.52463],[-74.14313,4.52328],[-74.14308,4.52228],[-74.14427,4.52203],[-74.14451,4.5231],[-74.14521,4.52289],[-74.14522,4.52323],[-74.14566,4.52328],[-74.14581,4.52482]]],9.57,1553731200000,"CIUDAD BOLIVAR"],
[[[[-74.17803,4.51662],[-74.17728,4.51748],[-74.17825,4.51462],[-74.17868,4.51448],[-74.17938,4.51488],[-74.18012,4.51425],[-74.18085,4.51438],[-74.18071,4.5155],[-74.18117,4.51555],[-74.18097,4.51703],[-74.17803,4.51662]]],9.3,1552348800000,"CIUDAD BOLIVAR"],
[[[[-74.07813,4.54664],[-74.07813,4.54757],[-74.07915,4.54819],[-74.07937,4.54874],[-74.07806,4.55003],[-74.07722,4.55015],[-74.07655,4.54973],[-74.07614,4.55005],[-74.0754,4.54968],[-74.07542,4.54913],[-74.07612,4.54931],[-74.07615,4.54889],[-74.07647,4.54884],[-74.076,4.54805],[-74.07421,4.54912],[-74.07341,4.54893],[-74.07349,4.54839],[-74.07389,4.54813],[-74.07378,4.54676],[-74.07405,4.54654],[-74.07625,4.54631],[-74.07692,4.54696],[-74.07813,4.54664]]],16.83,1548288000000,"SAN CRISTOBAL"],
[[[[-74.21645,4.63371],[-74.2166,4.63404],[-74.21492,4.63405],[-74.21282,4.63452],[-74.21271,4.63421],[-74.21406,4.63109],[-74.2152,4.63068],[-74.21645,4.63371]]],9.6,1570579200000,"BOSA"],
[[[[-74.11219,4.48211],[-74.11165,4.48281],[-74.11056,4.48243],[-74.11149,4.48192],[-74.1122,4.48182],[-74.11219,4.48211]]],1.15,1517356800000,"USME"],
[[[[-74.14245,4.64575],[-74.14262,4.64518],[-74.14322,4.64617],[-74.14245,4.64575]]],0.54,1514764800000,"KENNEDY"],
[[[[-74.08781,4.51903],[-74.08711,4.51872],[-74.08683,4.51746],[-74.08848,4.51773],[-74.08837,4.5191],[-74.08781,4.51903]]],2.39,1518307200000,"SAN CRISTOBAL"],
[[[[-74.08035,4.54912],[-74.08044,4.54935],[-74.07996,4.54958],[-74.07991,4.5505],[-74.07885,4.55063],[-74.07869,4.55017],[-74.07795,4.55017],[-74.07878,4.54995],[-74.07847,4.54992],[-74.07888,4.54912],[-74.08004,4.54889],[-74.08035,4.54912]]],2.57,1547856000000,"SAN CRISTOBAL"],
[[[[-74.17869,4.63895],[-74.17855,4.63979],[-74.17792,4.64059],[-74.17718,4.63937],[-74.17727,4.639],[-74.17869,4.63895]]],2.01,1547942400000,"KENNEDY"],
[[[[-74.15183,4.53822],[-74.15188,4.53801],[-74.15224,4.53842],[-74.15306,4.53859],[-74.15336,4.53911],[-74.1521,4.53923],[-74.15183,4.53822]]],1.16,1548201600000,"CIUDAD BOLIVAR"],
[[[[-74.15172,4.58812],[-74.15192,4.58887],[-74.15166,4.58911],[-74.1506,4.58791],[-74.15124,4.58677],[-74.15166,4.58714],[-74.15172,4.58812]]],2.1,1548288000000,"CIUDAD BOLIVAR"],
[[[[-74.1656,4.58014],[-74.1655,4.58073],[-74.16497,4.58123],[-74.16447,4.58081],[-74.1656,4.58014]]],0.8,1548288000000,"CIUDAD BOLIVAR"],
[[[[-74.15416,4.53724],[-74.15395,4.5379],[-74.1533,4.53801],[-74.1541,4.53819],[-74.15321,4.53868],[-74.15208,4.53833],[-74.15222,4.53759],[-74.1531,4.53753],[-74.15367,4.53677],[-74.15416,4.53724]]],2.75,1548460800000,"CIUDAD BOLIVAR"],
[[[[-74.15382,4.53665],[-74.15297,4.53754],[-74.1524,4.53698],[-74.15293,4.53651],[-74.15382,4.53665]]],0.89,1548633600000,"CIUDAD BOLIVAR"],
[[[[-74.09861,4.51556],[-74.09813,4.51512],[-74.09863,4.51466],[-74.09895,4.51502],[-74.09861,4.51556]]],0.53,1548979200000,"USME"],
[[[[-74.01847,4.61105],[-74.01833,4.61147],[-74.01801,4.61114],[-74.01773,4.61164],[-74.01708,4.61167],[-74.01672,4.61225],[-74.01662,4.6118],[-74.01537,4.61146],[-74.0151,4.61237],[-74.01469,4.61222],[-74.01493,4.61112],[-74.01542,4.61098],[-74.01521,4.61015],[-74.01545,4.60985],[-74.01613,4.61049],[-74.01615,4.61087],[-74.01646,4.61066],[-74.01639,4.61098],[-74.01756,4.61072],[-74.01847,4.61105]]],4.44,1549152000000,"CHAPINERO"],
[[[[-74.14532,4.51109],[-74.14412,4.51102],[-74.14396,4.51034],[-74.14485,4.5101],[-74.1457,4.51047],[-74.14532,4.51109]]],1.63,1549497600000,"CIUDAD BOLIVAR"],
[[[[-74.13358,4.55706],[-74.13294,4.55672],[-74.13153,4.55681],[-74.13102,4.55532],[-74.13184,4.55497],[-74.13209,4.55518],[-74.13174,4.55423],[-74.13319,4.55517],[-74.13311,4.55575],[-74.13354,4.55573],[-74.13318,4.55633],[-74.1338,4.55678],[-74.13358,4.55706]]],4.66,1549584000000,"TUNJUELITO"],
[[[[-74.13352,4.55716],[-74.13384,4.55843],[-74.13323,4.55823],[-74.13265,4.55847],[-74.13215,4.55917],[-74.13251,4.55925],[-74.13261,4.55964],[-74.13194,4.55885],[-74.13311,4.5579],[-74.13318,4.55706],[-74.13352,4.55716]]],1.33,1549756800000,"TUNJUELITO"],
[[[[-74.15222,4.5395],[-74.15281,4.53914],[-74.15359,4.54031],[-74.15222,4.5395]]],0.82,1549756800000,"CIUDAD BOLIVAR"],
[[[[-74.12846,4.55739],[-74.12815,4.55801],[-74.12741,4.55816],[-74.12701,4.55693],[-74.12723,4.55663],[-74.12685,4.55648],[-74.12723,4.5556],[-74.12695,4.55542],[-74.12678,4.5544],[-74.12703,4.55392],[-74.12679,4.55386],[-74.12739,4.5535],[-74.12882,4.55674],[-74.12846,4.55739]]],6.77,1549929600000,"TUNJUELITO"],
[[[[-74.20547,4.60202],[-74.20445,4.60217],[-74.20491,4.60069],[-74.20577,4.60177],[-74.20547,4.60202]]],1.2,1581033600000,"BOSA"],
[[[[-74.2073,4.60552],[-74.20668,4.60463],[-74.20514,4.60533],[-74.20457,4.6041],[-74.20483,4.60397],[-74.20445,4.60366],[-74.20473,4.60359],[-74.20488,4.60277],[-74.20528,4.60259],[-74.2055,4.60303],[-74.20622,4.60335],[-74.20677,4.60305],[-74.20795,4.60447],[-74.20807,4.60533],[-74.2073,4.60552]]],7.12,1581984000000,"BOSA"],
[[[[-74.0154,4.72709],[-74.01391,4.72661],[-74.0145,4.72663],[-74.01519,4.7262],[-74.01579,4.72673],[-74.01579,4.7271],[-74.0154,4.72709]]],1.14,1611187200000,"USAQUEN"],
[[[[-74.18885,4.6493],[-74.18836,4.6489],[-74.18856,4.64835],[-74.18897,4.64821],[-74.18954,4.64927],[-74.18885,4.6493]]],1.14,1610409600000,"BOSA"],
[[[[-74.18142,4.64512],[-74.18209,4.64479],[-74.18248,4.64515],[-74.18325,4.64479],[-74.18338,4.64535],[-74.18157,4.64656],[-74.18118,4.64628],[-74.18141,4.64581],[-74.18101,4.64555],[-74.18142,4.64512]]],3.04,1613260800000,"KENNEDY"],
[[[[-74.01083,4.62723],[-74.0105,4.62659],[-74.01173,4.626],[-74.0123,4.62457],[-74.01273,4.62439],[-74.0137,4.62498],[-74.01361,4.62549],[-74.01326,4.62491],[-74.01268,4.62512],[-74.0125,4.62563],[-74.01311,4.62564],[-74.01254,4.62595],[-74.01227,4.6256],[-74.01182,4.62611],[-74.01223,4.62644],[-74.01264,4.62626],[-74.01238,4.62639],[-74.01262,4.62644],[-74.01247,4.62684],[-74.013,4.62724],[-74.01247,4.6274],[-74.01232,4.62694],[-74.01194,4.62722],[-74.01083,4.62723]]],3.87,1641686400000,"CHAPINERO"],
[[[[-74.07992,4.48736],[-74.07909,4.48687],[-74.08029,4.48609],[-74.08032,4.48695],[-74.07992,4.48736]]],1.15,1642204800000,"USME"],
[[[[-74.08628,4.51869],[-74.08524,4.51815],[-74.0857,4.51817],[-74.08596,4.51768],[-74.08531,4.51795],[-74.08492,4.51774],[-74.08549,4.51746],[-74.08641,4.51762],[-74.08661,4.51791],[-74.08628,4.51869]]],1.29,1643587200000,"USME"],
[[[[-74.07936,4.53896],[-74.07869,4.53861],[-74.0782,4.53903],[-74.07766,4.53832],[-74.07833,4.5384],[-74.07839,4.53807],[-74.07773,4.53774],[-74.07996,4.53858],[-74.07936,4.53896]]],1.61,1643587200000,"SAN CRISTOBAL"],
[[[[-74.12704,4.52627],[-74.12819,4.52664],[-74.12841,4.52763],[-74.12718,4.52684],[-74.12704,4.52627]]],1.13,1660780800000,"CIUDAD BOLIVAR"],
[[[[-74.12399,4.51602],[-74.12358,4.51572],[-74.12306,4.51599],[-74.12262,4.51557],[-74.12289,4.51461],[-74.1243,4.51522],[-74.12399,4.51602]]],2.08,1663459200000,"USME"],
[[[[-74.20651,4.60359],[-74.2071,4.60429],[-74.20667,4.60454],[-74.20661,4.60423],[-74.2059,4.60398],[-74.2067,4.60311],[-74.20627,4.60345],[-74.20651,4.60359]]],0.78,1690848000000,"BOSA"],
[[[[-74.07914,4.53703],[-74.07867,4.5369],[-74.07917,4.53673],[-74.07916,4.53628],[-74.07963,4.53614],[-74.08006,4.53652],[-74.07949,4.53718],[-74.07919,4.53701],[-74.07914,4.5373],[-74.07914,4.53703]]],0.8,1677456000000,"SAN CRISTOBAL"],
[[[[-74.07814,4.54473],[-74.07754,4.54479],[-74.07778,4.54493],[-74.07756,4.54529],[-74.07684,4.5452],[-74.07722,4.54457],[-74.07814,4.54473]]],0.62,1671840000000,"SAN CRISTOBAL"],
[[[[-74.21458,4.63001],[-74.21356,4.63219],[-74.21153,4.63193],[-74.21146,4.63108],[-74.211,4.63042],[-74.21149,4.62978],[-74.21234,4.63004],[-74.21233,4.62951],[-74.2129,4.62985],[-74.21335,4.62925],[-74.21373,4.62995],[-74.21458,4.63001]]],8.03,1692230400000,"BOSA"],
[[[[-74.18247,4.64339],[-74.18212,4.64336],[-74.182,4.64248],[-74.18274,4.64159],[-74.18317,4.64155],[-74.18334,4.6422],[-74.1829,4.64293],[-74.18302,4.64329],[-74.18247,4.64339]]],2.24,1692144000000,"KENNEDY"],
[[[[-74.16894,4.57649],[-74.16847,4.57602],[-74.16904,4.57558],[-74.16936,4.57596],[-74.16894,4.57649]]],0.43,1691452800000,"CIUDAD BOLIVAR"],
[[[[-74.07593,4.55996],[-74.07569,4.56026],[-74.07526,4.56002],[-74.07557,4.55965],[-74.07542,4.5591],[-74.07589,4.5591],[-74.07609,4.55872],[-74.07626,4.5596],[-74.07593,4.55996]]],0.98,1692835200000,"SAN CRISTOBAL"],
[[[[-74.15273,4.6639],[-74.15197,4.66394],[-74.15279,4.66323],[-74.15301,4.66379],[-74.15273,4.6639]]],0.63,1693094400000,"KENNEDY"],
[[[[-74.16281,4.55746],[-74.16243,4.55684],[-74.16171,4.55649],[-74.1609,4.55481],[-74.16162,4.55532],[-74.16341,4.55567],[-74.16285,4.55571],[-74.16263,4.55626],[-74.16348,4.55569],[-74.16423,4.5559],[-74.1634,4.55729],[-74.16281,4.55746]]],4.55,1686787200000,"CIUDAD BOLIVAR"],
[[[[-74.15778,4.55315],[-74.15741,4.55358],[-74.15708,4.55331],[-74.1571,4.55195],[-74.15788,4.55255],[-74.15778,4.55315]]],1.12,1697846400000,"FECHA"],
[[[[-74.03477,4.57761],[-74.03404,4.57724],[-74.03391,4.57684],[-74.03418,4.57568],[-74.03461,4.57571],[-74.03443,4.57534],[-74.03645,4.57594],[-74.03655,4.57632],[-74.03621,4.57631],[-74.03572,4.57712],[-74.03606,4.57806],[-74.03477,4.57761]]],5.12,1696291200000,"SANTA FE"],
[[[[-74.16995,4.56331],[-74.17026,4.56398],[-74.17017,4.5644],[-74.16976,4.5644],[-74.16992,4.56489],[-74.16893,4.56414],[-74.16909,4.56385],[-74.16941,4.56398],[-74.16901,4.56269],[-74.16961,4.56247],[-74.16988,4.56284],[-74.17014,4.56248],[-74.17058,4.56258],[-74.17059,4.56294],[-74.16995,4.56331]]],2.72,1697500800000,"CIUDAD BOLIVAR"],
[[[[-74.12501,4.51579],[-74.12444,4.5159],[-74.12467,4.51659],[-74.12407,4.51605],[-74.12326,4.51617],[-74.12379,4.51571],[-74.12297,4.51596],[-74.12251,4.51535],[-74.12308,4.51422],[-74.12311,4.51459],[-74.12341,4.51463],[-74.12335,4.51432],[-74.12378,4.51441],[-74.12413,4.51407],[-74.12436,4.5133],[-74.12605,4.51265],[-74.12624,4.51316],[-74.12544,4.51467],[-74.12539,4.51589],[-74.12501,4.51579]]],8.41,1696809600000,"TUNJUELITO"],
[[[[-74.17765,4.56919],[-74.17768,4.57028],[-74.17626,4.57075],[-74.177,4.57006],[-74.1768,4.5696],[-74.17714,4.56885],[-74.17765,4.56919]]],1.47,1694563200000,"CIUDAD BOLIVAR"],
[[[[-74.16391,4.54192],[-74.16421,4.54173],[-74.16398,4.54246],[-74.16391,4.54192]],[[-74.16265,4.54391],[-74.1632,4.54354],[-74.1631,4.5427],[-74.16332,4.54304],[-74.16429,4.54266],[-74.16417,4.54324],[-74.16356,4.54358],[-74.1633,4.54331],[-74.16332,4.54405],[-74.16265,4.54391]]],1.27,1693958400000,"CIUDAD BOLIVAR"],
[[[[-74.1553,4.55971],[-74.15518,4.55854],[-74.1549,4.55815],[-74.15452,4.55843],[-74.15449,4.55797],[-74.15564,4.55785],[-74.15599,4.55885],[-74.15562,4.55916],[-74.15567,4.56001],[-74.1553,4.55971]]],1.66,1694217600000,"CIUDAD BOLIVAR"],
[[[[-74.13181,4.5517],[-74.13204,4.55162],[-74.13186,4.55236],[-74.13222,4.55349],[-74.13177,4.55375],[-74.13237,4.55486],[-74.13174,4.55433],[-74.13139,4.55521],[-74.13247,4.55579],[-74.13229,4.5565],[-74.13196,4.55666],[-74.13219,4.55684],[-74.13172,4.55689],[-74.13092,4.55653],[-74.13181,4.5517]]],4.23,1701907200000,"TUNJUELITO"],
[[[[-74.12466,4.53265],[-74.1243,4.53337],[-74.1239,4.5332],[-74.12389,4.53264],[-74.1242,4.53258],[-74.12445,4.53183],[-74.12466,4.53265]]],0.71,1694390400000,"CIUDAD BOLIVAR"],
[[[[-74.12439,4.53325],[-74.12466,4.53265],[-74.12479,4.53339],[-74.12439,4.53325]]],0.25,1696982400000,"CIUDAD BOLIVAR"],
[[[[-74.07496,4.52106],[-74.07435,4.52061],[-74.0744,4.52089],[-74.0739,4.52103],[-74.0735,4.52053],[-74.07512,4.51969],[-74.0756,4.51972],[-74.07592,4.52019],[-74.0769,4.52017],[-74.07695,4.52045],[-74.07627,4.52056],[-74.07649,4.52082],[-74.07564,4.5206],[-74.07558,4.5212],[-74.07496,4.52106]]],3.36,1701907200000,"USME"],
[[[[-74.1322,4.55322],[-74.13304,4.55388],[-74.13338,4.55479],[-74.13305,4.5548],[-74.13264,4.55385],[-74.13274,4.55425],[-74.13253,4.55391],[-74.13233,4.55415],[-74.1322,4.55322]]],0.83,1703289600000,"TUNJUELITO"],
[[[[-74.05351,4.62668],[-74.053,4.62763],[-74.05351,4.62791],[-74.05359,4.62971],[-74.05279,4.63007],[-74.0523,4.62974],[-74.05194,4.62999],[-74.05271,4.63094],[-74.05293,4.63235],[-74.0526,4.63266],[-74.05227,4.63244],[-74.0513,4.63261],[-74.05085,4.63227],[-74.05108,4.63147],[-74.05081,4.63108],[-74.05093,4.62997],[-74.05147,4.62949],[-74.05062,4.62912],[-74.05036,4.6282],[-74.04939,4.62742],[-74.0495,4.62602],[-74.04896,4.6258],[-74.0496,4.62543],[-74.04957,4.62446],[-74.05002,4.62444],[-74.04979,4.62343],[-74.05019,4.62275],[-74.05086,4.62292],[-74.05117,4.6234],[-74.0515,4.6233],[-74.05145,4.6227],[-74.05214,4.6227],[-74.05239,4.62391],[-74.05264,4.62318],[-74.05362,4.62389],[-74.05337,4.62415],[-74.05351,4.62468],[-74.0547,4.62591],[-74.05452,4.6262],[-74.05402,4.62599],[-74.05351,4.62668]]],35.88,1706054400000,"CHAPINERO"],
[[[[-74.10095,4.53417],[-74.10142,4.53396],[-74.10159,4.53467],[-74.10199,4.53483],[-74.10159,4.53604],[-74.10121,4.53562],[-74.10139,4.53448],[-74.10095,4.53417]]],1.07,1704931200000,"USME"],
[[[[-74.09844,4.53199],[-74.09938,4.53298],[-74.0997,4.53415],[-74.10057,4.53311],[-74.10139,4.53297],[-74.10144,4.53356],[-74.10102,4.53346],[-74.10041,4.53403],[-74.10026,4.53537],[-74.10052,4.53587],[-74.10024,4.53638],[-74.0995,4.536],[-74.09975,4.53563],[-74.09903,4.53473],[-74.09824,4.53274],[-74.09819,4.53194],[-74.09844,4.53199]]],6.06,1706486400000,"USME"],
[[[[-74.12858,4.53573],[-74.12782,4.53408],[-74.12757,4.53241],[-74.12855,4.53166],[-74.12777,4.53167],[-74.12793,4.53126],[-74.12728,4.53008],[-74.12787,4.52952],[-74.12719,4.52909],[-74.12872,4.53008],[-74.12862,4.52969],[-74.1289,4.5295],[-74.12922,4.52995],[-74.12929,4.52947],[-74.13029,4.52941],[-74.13064,4.52964],[-74.13023,4.52996],[-74.13036,4.5302],[-74.13078,4.52989],[-74.13067,4.52941],[-74.13139,4.52936],[-74.13178,4.52886],[-74.13261,4.53048],[-74.13341,4.53071],[-74.1337,4.53119],[-74.13472,4.53134],[-74.1345,4.53189],[-74.13521,4.53252],[-74.1351,4.53317],[-74.13436,4.53411],[-74.13413,4.53563],[-74.13373,4.53599],[-74.13311,4.53549],[-74.13245,4.53616],[-74.13195,4.53572],[-74.13149,4.53583],[-74.13122,4.53527],[-74.13108,4.5355],[-74.1304,4.53508],[-74.13087,4.53559],[-74.13001,4.53606],[-74.12974,4.53659],[-74.12959,4.53606],[-74.12991,4.53581],[-74.1299,4.53522],[-74.12966,4.53566],[-74.12956,4.53507],[-74.12924,4.53533],[-74.12896,4.53516],[-74.12861,4.53549],[-74.12878,4.53589],[-74.12858,4.53573]]],48.15,1706054400000,"CIUDAD BOLIVAR"],
[[[[-74.04616,4.64178],[-74.04724,4.64172],[-74.04779,4.64263],[-74.04831,4.64296],[-74.04851,4.64275],[-74.04882,4.6445],[-74.04909,4.64468],[-74.04805,4.64536],[-74.04765,4.64528],[-74.04755,4.64434],[-74.04665,4.64415],[-74.04644,4.64337],[-74.04596,4.64297],[-74.04634,4.642],[-74.04602,4.64195],[-74.04616,4.64178]]],7.3,1705881600000,"CHAPINERO"],
[[[[-74.18101,4.64554],[-74.17999,4.64492],[-74.17928,4.6434],[-74.17978,4.64305],[-74.17989,4.64326],[-74.17986,4.643],[-74.18272,4.64068],[-74.18433,4.64405],[-74.1837,4.64394],[-74.1844,4.64424],[-74.18401,4.64437],[-74.18356,4.64402],[-74.18371,4.64449],[-74.18185,4.64553],[-74.18101,4.64554]]],16.44,1709424000000,"KENNEDY"],
[[[[-74.11502,4.52321],[-74.11434,4.52321],[-74.11526,4.523],[-74.11502,4.52321]],[[-74.11474,4.52428],[-74.11441,4.52354],[-74.11493,4.52343],[-74.11495,4.52389],[-74.11532,4.52405],[-74.11474,4.52428]]],0.73,1708646400000,"USME"],
[[[[-74.22068,4.63004],[-74.22062,4.62975],[-74.22128,4.6297],[-74.22225,4.62897],[-74.22227,4.62829],[-74.22243,4.6292],[-74.22146,4.63005],[-74.22068,4.63004]]],0.97,1706745600000,"BOSA"],
[[[[-74.19277,4.64656],[-74.19287,4.64629],[-74.19177,4.64574],[-74.1912,4.64434],[-74.19203,4.64409],[-74.19186,4.64468],[-74.19211,4.6451],[-74.19392,4.64563],[-74.19364,4.64578],[-74.19385,4.64605],[-74.19277,4.64656]]],3.21,1710028800000,"BOSA"],
[[[[-74.21511,4.62493],[-74.21499,4.62383],[-74.21563,4.62414],[-74.21604,4.62392],[-74.21616,4.62504],[-74.21526,4.62533],[-74.21511,4.62493]]],1.55,1707868800000,"BOSA"],
[[[[-74.18007,4.64559],[-74.1814,4.64606],[-74.18145,4.64636],[-74.18225,4.64627],[-74.18151,4.64727],[-74.18104,4.64728],[-74.18069,4.64715],[-74.18059,4.64599],[-74.18007,4.64559]]],2.02,1713225600000,"KENNEDY"],
[[[[-74.16298,4.55486],[-74.16367,4.55378],[-74.16462,4.55378],[-74.16422,4.55422],[-74.16437,4.55454],[-74.16395,4.55424],[-74.1639,4.55457],[-74.16298,4.55486]]],1.22,1713312000000,"CIUDAD BOLIVAR"],
[[[[-74.15865,4.55588],[-74.15957,4.55572],[-74.15944,4.55713],[-74.15865,4.55588]]],1.01,1710892800000,"CIUDAD BOLIVAR"],
[[[[-74.1609,4.65912],[-74.16007,4.6587],[-74.16209,4.65758],[-74.16258,4.65822],[-74.16216,4.65945],[-74.1609,4.65912]]],3.51,1705536000000,"KENNEDY"],
[[[[-74.1026,4.55429],[-74.10384,4.55429],[-74.10417,4.55471],[-74.1036,4.55506],[-74.10473,4.55521],[-74.1044,4.55624],[-74.10366,4.55635],[-74.10415,4.55665],[-74.10389,4.55874],[-74.1028,4.55851],[-74.10258,4.55717],[-74.10239,4.55729],[-74.10177,4.55648],[-74.10189,4.55483],[-74.1026,4.55429]]],10.47,1725840000000,"RAFAEL URIBE URIBE"],
[[[[-74.17365,4.51779],[-74.17341,4.51699],[-74.17381,4.51679],[-74.17462,4.51712],[-74.17449,4.51771],[-74.17402,4.51809],[-74.17365,4.51779]]],1.27,1726099200000,"CIUDAD BOLIVAR"],
[[[[-74.06451,4.57392],[-74.06302,4.57237],[-74.06252,4.57313],[-74.06192,4.57343],[-74.06268,4.57261],[-74.06191,4.57254],[-74.06259,4.57197],[-74.06201,4.57123],[-74.06216,4.57073],[-74.06362,4.5713],[-74.06341,4.5716],[-74.06393,4.57192],[-74.06528,4.57105],[-74.06579,4.57199],[-74.06551,4.57193],[-74.06541,4.57285],[-74.06502,4.57297],[-74.06479,4.57388],[-74.06451,4.57392]]],7.43,1737590400000,"SAN CRISTOBAL"],
[[[[-74.01465,4.74455],[-74.01391,4.74597],[-74.01261,4.74615],[-74.01214,4.74593],[-74.01226,4.74528],[-74.0127,4.74511],[-74.01282,4.74412],[-74.01465,4.74455]]],4.12,1737590400000,"USAQUEN"],
[[[[-74.10985,4.53084],[-74.10939,4.53094],[-74.10888,4.53019],[-74.10942,4.52993],[-74.11016,4.53056],[-74.10985,4.53084]]],0.85,1729036800000,"USME"],
[[[[-74.15287,4.54068],[-74.15389,4.54074],[-74.15262,4.5412],[-74.1524,4.54088],[-74.15287,4.54068]]],0.74,1758931200000,"CIUDAD BOLIVAR"],
[[[[-74.12435,4.51822],[-74.12477,4.51841],[-74.12525,4.51812],[-74.12558,4.51865],[-74.12574,4.51924],[-74.12524,4.52033],[-74.12534,4.51989],[-74.12495,4.52004],[-74.1249,4.51962],[-74.12449,4.51977],[-74.12437,4.51954],[-74.12435,4.51822]]],2.48,1758844800000,"USME"],
[[[[-74.21463,4.62122],[-74.21519,4.62234],[-74.21421,4.62224],[-74.21396,4.62188],[-74.21385,4.62136],[-74.21463,4.62122]]],1.19,1740700800000,"BOSA"]
];

// Build the FeatureCollection once, from the literal above.
var UAECOB_FIRES = ee.FeatureCollection(UAECOB_FIRES_RAW.map(function(f, i) {
  return ee.Feature(ee.Geometry.Polygon(f[0]), {
    is_hazard: 1,
    area_ha: f[1],
    event_ms: f[2],
    localidad: f[3],
    pid: 'https://w3id.org/capybara/fire-event/uaecob-' + i
  });
}));

// USE_EMBEDDED_FIRES = true  -> the hard-coded record above (portable, default)
//                      false -> your uploaded Earth Engine asset (if you have
//                               the full-resolution polygons and want them)
var USE_EMBEDDED_FIRES = true;
function groundFires() {
  return USE_EMBEDDED_FIRES
    ? UAECOB_FIRES
    : groundFires();
}


var _uaecobFilterNoted = false;
function wfLabelAfter(t, aoi, horizonDays, labelFilter, labelSource) {
  t = ee.Date(t);
  var lab;

  if (labelSource === 'uaecob') {
    // ============================================================
    // ===== v4.0: GROUND TRUTH FROM THE FIRE BRIGADE =============
    // ============================================================
    // Burned-area polygons attended and measured by UAECOB, at 1:2000. Three
    // orders of magnitude finer than the satellite record, and they exist
    // precisely because someone drove to the fire and put it out.
    //
    // The arithmetic that forced this: IDIGER records 279 true wildfires in
    // Bogota D.C. between 2010 and 2026, burning 1,619 ha in total. That is a
    // MEAN FIRE OF ABOUT 5.8 HECTARES. One MODIS FIRMS pixel is 100 ha. A
    // typical Bogota wildfire is six per cent of a single detection pixel.
    // No threshold, no anchor scheme and no fusion weighting was ever going to
    // recover a signal that the instrument cannot physically resolve.
    //
    // is_hazard filters out the quemas: 6,568 of the 8,793 recorded events are
    // DELIBERATE agricultural burns. Training or scoring against those teaches
    // a model the farming calendar of Cundinamarca, which is exactly what our
    // earlier FIRMS-labelled runs were doing.
    // v4.2: field names of the PREPARED asset (capybara_fire_events_wgs84).
    // DBF truncates names at 10 characters, hence 'event_clas'. All the derived
    // fields were computed before upload, so nothing needs parsing here:
    //   pid | event_clas | is_hazard (1/0) | event_date | event_ms |
    //   event_year | area_ha | localidad | barrio | tipo_raw | fuente |
    //   obs_method | license
    var firesAll = groundFires().filterBounds(aoi);

    var t0 = t.millis(), t1 = t.advance(horizonDays, 'day').millis();
    var fires = firesAll.filter(ee.Filter.and(
      ee.Filter.gte('event_ms', t0),
      ee.Filter.lt('event_ms', t1)));

    // 'all_events' keeps the quemas (deliberate agricultural burns). Do not use
    // it for a hazard model: a model scored against quemas has learned the
    // farming calendar, not the hazard.
    if (labelFilter !== 'all_events') {
      fires = fires.filter(ee.Filter.eq('is_hazard', 1));
    }
    // v5.7: honesty about the filter. On the UAECOB path the landcover options
    // (natural / protected) are NOT applied: these labels are attended fires,
    // already the policy target, and masking a 1.7 ha polygon against a 500 m
    // landcover product would delete real fires on rounding error. If you
    // selected "protected areas only", know that it changed nothing here.
    if (labelFilter !== 'all' && labelFilter !== 'all_events' && !_uaecobFilterNoted) {
      _uaecobFilterNoted = true;
      print('[LABELS] note: the "' + labelFilter + '" landcover filter is ' +
            'IGNORED for UAECOB labels. These are attended wildfires, already ' +
            'the target class; masking 1.7 ha polygons against a coarse ' +
            'landcover grid would delete real fires. The filter matters for ' +
            'FIRMS and scar labels, where it separates hazard from harvest.');
    }
    lab = ee.Image(0).byte().paint(fires, 1).gt(0).unmask(0).rename('label');

    // v4.9: OFF by default. These are the labels, not the product; useful for
    // auditing, distracting on the map you actually show someone.
    Map.addLayer(fires, {color: 'ff00ff'},
      '5. Labels: ground-truth fires, UAECOB (audit only)', false);
    return lab;   // no landcover filter: these ARE fires, attended and measured.
  }

  if (labelSource === 's2_scars') {
    // v3.9: BURN SCARS AS THE LABEL. In the Cerros Orientales, a 3-hectare
    // paramo fire burning for four hours never triggers a 1 km active-fire
    // detection, so FIRMS cannot grade a model of those fires: the labels are
    // empty and every anchor is gated. Sentinel-2 dNBR at 20 m sees the scar
    // those fires leave. The question changes from "will fire be DETECTED
    // here in the next 21 days" (unanswerable) to "will this ground carry a
    // burn scar after this dry season" (answerable, and the one the
    // structural layer actually claims to answer).
    var months = Math.max(2, Math.round(horizonDays / 30));
    lab = v2BurnScarsS2(aoi, {
      startYear: 2019, endYear: 2026,
      seasonStartMonth: 1, seasonMonths: months,
      scale: 100,
      singleSeasonStart: t
    }).gt(0).rename('label');
  } else {
    var firms = ee.ImageCollection('FIRMS').select('T21')
      .filterDate(t, t.advance(horizonDays, 'day')).filterBounds(aoi);
    lab = ee.Image(ee.Algorithms.If(firms.size().gt(0),
      firms.max().gt(320), ee.Image(0))).unmask(0).rename('label');
  }

  labelFilter = labelFilter || 'all';
  if (labelFilter === 'natural') {
    var lc = v2Landcover(2023, aoi);
    var isNatural = lc.neq(12).and(lc.neq(13)).and(lc.neq(14));
    lab = lab.multiply(isNatural.unmask(0)).rename('label');
  } else if (labelFilter === 'protected') {
    var wdpa = ee.FeatureCollection('WCMC/WDPA/current/polygons').filterBounds(aoi);
    var inPA = ee.Image().byte().paint(wdpa, 1).unmask(0).gt(0);
    lab = lab.multiply(inPA).rename('label');
  }
  return lab;
}

// ---- train + apply ----------------------------------------------------
// Returns {classifier, p_ml, trainingSize} . p_ml is the probability-of-
// fire surface for "now" (or opts.applyDate), naturally sparse: this is
// the legacy-like granularity, but learned instead of hand-tuned.
function trainAndApplyFireRF(aoi, opts) {
  opts = opts || {};
  var useEmb = (opts.useEmbeddings !== false);
  var H = opts.horizonDays || RF_CFG.horizonDays;
  // v2.1: train wide, apply local. A small AOI (the Bogota debug buffer held
  // 17 fire points in 7 years) cannot supply training labels; pass the whole
  // country as trainRegion and keep aoi as the application surface.
  var trainRegion = opts.trainRegion || aoi;
  var sampleScale = opts.sampleScale || RF_CFG.sampleScale;

  // v5.9 (Bogota lesson T1): HINDCAST-SAFE TRAINING ANCHORS.
  // The ground-truth RF in Bogota enforced "train only on seasons strictly
  // before the season you are scored on". This generic path never did: it
  // trained on 2022-2024 anchors and was then verified against label windows
  // in those same years, i.e. the forest had seen the fires it was graded on.
  // opts.trainBeforeMillis drops any training anchor whose label window has
  // not fully CLOSED (anchor + horizon) before that time.
  var usableAnchors = RF_CFG.anchorDates;
  if (opts.trainBeforeMillis) {
    usableAnchors = RF_CFG.anchorDates.filter(function(d) {
      return new Date(d).getTime() + H * 86400000 < opts.trainBeforeMillis;
    });
    var dropped = RF_CFG.anchorDates.length - usableAnchors.length;
    if (dropped > 0) {
      print('[RF] hindcast rule: dropped ' + dropped + ' training anchor(s) ' +
            'whose label windows overlap or postdate the verification anchor. ' +
            'Training on them would grade the forest on fires it has seen.');
    }
    if (usableAnchors.length < 2) {
      print('[RF] fewer than 2 hindcast-safe training anchors remain: the ' +
            'forest is SKIPPED rather than trained on its own test period.');
      return null;
    }
  }

  // 1. Build one stratified sample per anchor date, merge.
  var samples = ee.FeatureCollection([]);
  usableAnchors.forEach(function(dstr, idx) {
    var t = ee.Date(dstr);
    // Pin embeddings to the sampling grid: a 3 km national training run has
    // no business paying for a 10 m field.
    var feats = wfFeaturesAsOf(t, trainRegion, useEmb, sampleScale);
    var label = wfLabelAfter(t, trainRegion, H);
    // v5.9 (Bogota lesson T2): UNMASK BEFORE SAMPLING. stratifiedSample
    // silently drops any point where ANY band is masked. In a small district
    // that deleted every sample and failed loudly; over a country it does not
    // fail, it BIASES: the forest trains only on cloud-free, gap-free pixels
    // and nobody sees the selection happen. Masked means unknown; unknown is 0
    // after each band's own normalisation.
    var s = feats.unmask(0).addBands(label.unmask(0)).stratifiedSample({
      numPoints: RF_CFG.posPerAnchor,      // ignored when classPoints is given
      classBand: 'label',
      region: trainRegion,
      scale: sampleScale,
      seed: RF_CFG.seed + idx,             // distinct seed per anchor
      classValues: [0, 1],
      classPoints: [RF_CFG.negPerAnchor, RF_CFG.posPerAnchor],
      tileScale: RF_CFG.tileScale,
      geometries: false
    }).map(function(f) { return f.set('anchor', dstr); });
    samples = samples.merge(s);
    // v5.9 (Bogota lesson T3): say what came back, per anchor. "No valid
    // training data were found" names nothing; a per-anchor sample count of
    // zero names everything.
    s.size().evaluate(function(n, e) {
      print('[RF] anchor ' + dstr + ': ' +
            (e ? 'sampling FAILED: ' + e : n + ' samples'));
    });
  });

  var bandNames = wfFeaturesAsOf(ee.Date(usableAnchors[0]), trainRegion, useEmb, sampleScale)
    .bandNames();

  // 2. Train. PROBABILITY mode -> classify() returns P(label = 1).
  var rf = ee.Classifier.smileRandomForest({
    numberOfTrees: RF_CFG.numberOfTrees,
    minLeafPopulation: RF_CFG.minLeafPopulation,
    // v2.7: cap the per-split feature draw. With a 16-axis embedding block in
    // the stack, the default sqrt(nFeatures) is fine, but pinning it makes the
    // memory footprint predictable as embBandsN changes.
    variablesPerSplit: 5,
    seed: RF_CFG.seed
  }).setOutputMode('PROBABILITY')
    .train({features: samples, classProperty: 'label', inputProperties: bandNames});

  // 3. Apply to the current (or requested) date.
  // Apply on the AOI. The embedding pin here drives the MAP layer's cost, so
  // it follows the display grid rather than the training grid.
  var applyDate = opts.applyDate ? ee.Date(opts.applyDate) : ee.Date(Date.now());
  var applyEmbScale = opts.applyEmbScale || Math.max(RF_CFG.embWorkScale, 1000);
  var nowFeats = wfFeaturesAsOf(applyDate, aoi, useEmb, applyEmbScale);
  var pMl = nowFeats.classify(rf).rename('p_ml').clamp(0, 1);

  print('[RF] training samples:', samples.size(),
    '| anchors:', RF_CFG.anchorDates.length,
    '| horizon:', H, 'd | embeddings:', useEmb,
    (useEmb ? '(' + RF_CFG.embBandsN + ' axes @ ' + sampleScale + ' m)' : ''));
  // v2.7: explain() re-walks the whole training graph. On a country-scale
  // training region that is a second full pass and it was the call that
  // reported 'User memory limit exceeded'. Opt in via RF_CFG.explainModel
  // once the run itself is comfortably inside budget.
  if (RF_CFG.explainModel) {
    print('[RF] variable importance:', ee.Dictionary(rf.explain()).get('importance'));
  } else {
    print('[RF] variable importance: skipped (set RF_CFG.explainModel = true ' +
          'to compute; it costs a second full pass over the training graph).');
  }

  // IMPORTANT (base rate): stratified 2:1 sampling means p_ml is calibrated
  // to an artificial ~33% base rate. RANKING (triage, AUC) is unaffected.
  // For honest exposure math, either rescale via the verification module's
  // reliability bins, or report exposure from rank bands, not raw p.
  return {classifier: rf, p_ml: pMl, samples: samples, features: nowFeats};
}

// ---- v2.3: AS-OF-ANCHOR LIKELIHOOD (fair verification) ---------------
// Rebuilds the fire-weather likelihood using ONLY data available before t,
// with the same structure as the live path (same weights, same dryness
// blend, same fuel load, same percentile stretch + sigmoid). This is what
// makes the posterior comparable to legacy_asof_anchor: without it, the
// posterior is scored on a window its inputs never saw, which is a
// handicap, not a finding.
// v3.4: per-pixel climatological weather anomaly. NOT absolute weather.
// z = (current - pixel's own day-of-year mean) / pixel's own day-of-year sd,
// for precip deficit and temperature excess, combined. Positive = drier and
// hotter than this pixel is used to being at this time of year.
function wfWeatherAnomalyAsOf(t, aoi, opts) {
  opts = opts || {};
  var trail = opts.trailDays || 30;      // current window
  var baseYrs = opts.baselineYrs || 8;   // years of climatology
  var outScale = opts.outScale || 1000;
  t = ee.Date(t);

  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
  var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
    .select('temperature_2m');

  // v3.6 CRASH FIX. ee.ImageCollection.sum() on an EMPTY collection returns an
  // image with ZERO BANDS, and every downstream subtract then dies with
  // "Image.subtract: Got 1 and 0". CHIRPS lags real time by roughly a month,
  // so a trailing 30-day window ending TODAY is empty and the live S x D
  // fusion crashed on it. Two defences:
  //   (a) anchor the "current" window to the last image the collection
  //       actually has, not to the wall clock;
  //   (b) guard every reduction with a size check and a named fallback, so a
  //       band signature always exists.
  function safeSum(ic, band, fallback) {
    return ee.Image(ee.Algorithms.If(ic.size().gt(0),
      ic.sum().rename(band), ee.Image.constant(fallback).rename(band)))
      .rename(band).toFloat();
  }
  function safeMean(ic, band, fallback) {
    return ee.Image(ee.Algorithms.If(ic.size().gt(0),
      ic.mean().rename(band), ee.Image.constant(fallback).rename(band)))
      .rename(band).toFloat();
  }

  // Effective "now": the earlier of the requested date and the last date each
  // archive actually holds. Prevents an empty current window without silently
  // changing the semantics for historical (hindcast) anchors.
  var chirpsLast = ee.Date(ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
    .limit(1, 'system:time_start', false).first().get('system:time_start'));
  var era5Last = ee.Date(ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
    .limit(1, 'system:time_start', false).first().get('system:time_start'));
  var tPr = ee.Date(ee.Algorithms.If(t.millis().gt(chirpsLast.millis()), chirpsLast, t));
  var tT  = ee.Date(ee.Algorithms.If(t.millis().gt(era5Last.millis()),  era5Last,  t));

  // Current trailing accumulation / mean, on the effective dates.
  var curPr = safeSum(chirps.filterDate(tPr.advance(-trail, 'day'), tPr), 'pr', 0).clip(aoi);
  var curT  = safeMean(era5.filterDate(tT.advance(-trail, 'day'), tT), 't', 295).clip(aoi);

  // Same-day-of-year window in each of the prior baseYrs years -> per-pixel
  // mean and sd. This is the pixel's OWN climatology, which is what makes the
  // anomaly comparable across elevation.
  var prBase = ee.ImageCollection(ee.List.sequence(1, baseYrs).map(function(k) {
    var end = tPr.advance(ee.Number(k).multiply(-1), 'year');
    return safeSum(chirps.filterDate(end.advance(-trail, 'day'), end), 'pr', 0);
  }));
  var tBase = ee.ImageCollection(ee.List.sequence(1, baseYrs).map(function(k) {
    var end = tT.advance(ee.Number(k).multiply(-1), 'year');
    return safeMean(era5.filterDate(end.advance(-trail, 'day'), end), 't', 295);
  }));

  var prMean = prBase.mean().rename('pr');
  var prSd   = prBase.reduce(ee.Reducer.stdDev()).rename('pr').max(1);
  var tMean  = tBase.mean().rename('t');
  var tSd    = tBase.reduce(ee.Reducer.stdDev()).rename('t').max(0.3);

  // Precip DEFICIT z (drier than normal -> positive) and temp EXCESS z.
  // Band names are forced identical above so the subtracts cannot mismatch.
  var prZ = prMean.subtract(curPr).divide(prSd).rename('z');   // deficit
  var tZ  = curT.subtract(tMean).divide(tSd).rename('z');      // excess

  // Combine and squash to [0,1]. Weighted toward precip: rainfall deficit is
  // the stronger fire-season anomaly signal in both Mediterranean and Andean
  // climates.
  var z = prZ.multiply(0.6).add(tZ.multiply(0.4)).rename('z');
  return z.divide(2).add(0.5).clamp(0, 1)          // ~[-2,2] sigma -> [0,1]
    .reproject({crs: 'EPSG:4326', scale: outScale})
    .rename('weather_anom');
}

// v3.4: TEMPORAL DANGER SCALAR. Weather's real job is to say WHEN, not WHERE.
// This collapses the AOI's fire weather to ONE NUMBER per day: the area-mean
// anomaly. It is verified TEMPORALLY (does it rise on days more fire starts?),
// not spatially, because a scalar has no map to rank. Returns an ee.Number.
function wfTemporalDangerAsOf(t, aoi, opts) {
  opts = opts || {};
  var anom = wfWeatherAnomalyAsOf(t, aoi, opts);
  return ee.Number(anom.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: aoi,
    scale: opts.statsScale || 10000, maxPixels: 1e13,
    bestEffort: true, tileScale: 16
  }).values().get(0));
}

function wfLikelihoodAsOf(t, aoi, opts) {
  opts = opts || {};
  var pctLo = (opts.pctLo !== undefined) ? opts.pctLo : 8;
  var pctHi = (opts.pctHi !== undefined) ? opts.pctHi : 92;
  var sharp = (opts.sharpness !== undefined) ? opts.sharpness : 2.5;
  var gain  = (opts.drynessGain !== undefined) ? opts.drynessGain : 0.6;
  var statsScale = opts.statsScale || 5000;
  var outScale   = opts.outScale || 1000;
  var loadFloor  = (opts.fuelLoadFloor !== undefined) ? opts.fuelLoadFloor : 0.25;

  var f = wfFeaturesAsOf(t, aoi, false);   // no embeddings: weather + fuel only

  // Same weights as the live GFS branch.
  var haz = f.select('t2m_z').multiply(0.35)
    .add(f.select('rh_dry').multiply(0.30))
    .add(f.select('wind_z').multiply(0.20))
    .add(f.select('chirps_dry').multiply(0.15));

  // Dryness modifier, centered on 1.0, gated by burnability.
  var dmod = f.select('chirps_dry').multiply(0.30)
    .add(f.select('modis_dry').multiply(0.40))
    .add(f.select('aspect_dry').multiply(0.30)).clamp(0, 1);
  var gate = f.select('fuel_frac');
  haz = haz.multiply(dmod.subtract(0.5).multiply(2 * gain).multiply(gate).add(1));

  // Fuel presence, then fuel load.
  haz = haz.multiply(gate.multiply(0.88).add(0.12));
  var load = v2FuelLoad(aoi, t);
  haz = haz.multiply(load.multiply(1 - loadFloor).add(loadFloor))
    .rename('hazard_asof')
    .reproject({crs: 'EPSG:4326', scale: outScale});

  var pct = haz.reduceRegion({
    reducer: ee.Reducer.percentile([pctLo, pctHi]), geometry: aoi,
    scale: statsScale, maxPixels: 1e13, bestEffort: true, tileScale: 16
  });
  var vals = ee.Dictionary(pct).values();
  var lo = ee.Number(ee.Algorithms.If(vals.length().gt(0), vals.get(0), 0));
  var hi = ee.Number(ee.Algorithms.If(vals.length().gt(1), vals.get(1), lo.add(1)));
  var hiSafe = lo.add(hi.subtract(lo).max(1e-6));
  var base = haz.unitScale(lo, hiSafe).clamp(0, 1);
  var x = base.subtract(0.5).multiply(sharp * 4.0);
  return ee.Image(1).divide(ee.Image(1).add(x.multiply(-1).exp()))
    .clamp(0.001, 0.999).rename('p_like_asof');
}

// ====================================================================
// v4.6: GROUND-TRUTH RANDOM FOREST (the ML model Bogota can justify)
// ====================================================================
// The existing ml_rf trains on FIRMS labels. We have MEASURED FIRMS at 2 of
// 234 fires in this district: training on satellite labels here means training
// on noise, or worse, on the two fires the satellite happened to catch.
//
// What we have instead is rare: 250 ground-truthed fire polygons at 1:2000
// with dates, from the people who extinguished them. That is a real training
// set, of the kind most fire-ML papers wish they had.
//
// Design decisions, each of which is a correctness issue rather than a taste:
//
//   LABELS      UAECOB polygons rasterised at 100 m. HINDCAST-SAFE: each
//               training anchor sees only fires that PRECEDE it, and is
//               labelled only by fires INSIDE its own window. No fire ever
//               appears in both the features and the labels of one anchor.
//
//   NEGATIVES   Sampled from INSIDE Bogota D.C. only. The record stops at the
//               district boundary: beyond it, "no fire" means "a different
//               authority keeps the records" (CAR Cundinamarca). Sampling
//               negatives out there would teach the model that fires stop at
//               administrative lines, which they conspicuously do not.
//
//   FEATURES    The full stack, PLUS the ignition components SEPARATELY
//               (road density, log population, clearing) rather than my
//               hand-weighted 0.40/0.35/0.25 blend. The forest decides the
//               weights; the importance table tells us what it decided, and
//               that table is itself a finding: "what actually predicts fire
//               in an Andean city, measured against the brigade's own record".
//
//   THE BAR     Pre-registered: ml_rf_ground must BEAT ignition_pressure's
//               ~0.75 to justify its complexity. If a hand-weighted three-term
//               index matches a trained forest, ship the index.
//
//   HONESTY     ~250 positives across 17 years is a SMALL-DATA forest. If it
//               lands at 0.74 +/- 0.05, the conclusion is "roads and people
//               were already the answer", and that is a fine conclusion.

var RF_GROUND_CFG = {
  horizonDays: 90,            // one dry season: the question the labels answer

  // v4.8: 2019 ONWARDS. This is a LEAKAGE constraint, not a convenience.
  //
  // The crash (an inverted date range at the 2016 anchor) was hiding a worse
  // problem. AlphaEarth's annual embeddings begin in 2017. The lazy repair is
  // to let a 2016 anchor borrow the 2017 layer. Do NOT do that. An embedding
  // is a learned description of what the landscape LOOKS LIKE in that year,
  // and a burn scar is one of the most legible things in it. Give the 2017
  // embedding to a model predicting the fires of early 2016 and it can read
  // the answer off the scar the fire itself left behind. The AUC would look
  // wonderful and mean nothing. This project has already been bitten once by
  // exactly this class of error (the 0.975 that turned out to be label
  // leakage), so the rule is absolute: no feature may postdate its anchor, and
  // anchors that cannot satisfy that are dropped.
  //
  // What survives: the four seasons from 2019 on with enough recorded fire to
  // learn from (2019: 38 fires, 2022: 8, 2023: 20, 2024: 17). 2025 is held out
  // entirely, and the quiet La Nina years stay clean tests.
  anchorDates: ['2019-01-01', '2022-01-01', '2023-01-01', '2024-01-01'],
  posPerAnchor: 150,
  negPerAnchor: 300,
  sampleScale: 100,           // one pixel = one hectare; matches the labels
  numberOfTrees: 150,
  minLeafPopulation: 4,
  variablesPerSplit: 5,
  seed: 42
};

function wfGroundLabel(t, districtGeom, horizonDays) {
  var t0 = ee.Date(t).millis();
  var t1 = ee.Date(t).advance(horizonDays, 'day').millis();
  var fires = groundFires()
    .filter(ee.Filter.and(ee.Filter.gte('event_ms', t0),
                          ee.Filter.lt('event_ms', t1)));
  // v5.5 THE ML BUG, FOUND. ee.Image(0).paint(...) carries Earth Engine's
  // DEFAULT 1-DEGREE PROJECTION. The feature stack reprojects to 100 m; this
  // label did not. stratifiedSample at 100 m then reads a class band whose
  // pixels are a degree wide, finds no usable positives, and reports "No valid
  // training data were found" -- an error message that says nothing about
  // projections, which is why it took four attempts to see.
  // Reproject the label to the scale it is actually sampled at.
  return ee.Image(0).byte().paint(fires, 1).gt(0).unmask(0)
    .reproject({crs: 'EPSG:4326', scale: 100})
    .clip(districtGeom).rename('label');
}

function wfGroundFeatures(t, region, fineCrsL, opts) {
  opts = opts || {};
  t = ee.Date(t);
  var scale = opts.scale || 100;

  // Base physical stack from the existing builder (terrain, dryness, weather,
  // fuel), embeddings at 16 axes.
  var base = wfFeaturesAsOf(t, region, true, scale);

  // Ground-truth fire history BEFORE t (hindcast-safe), as a smoothed density.
  var past = groundFires()
    .filter(ee.Filter.lt('event_ms', t.millis()));
  var histG = ee.Image(0).byte().paint(past, 1).gt(0).unmask(0)
    .reproject({crs: 'EPSG:4326', scale: scale})
    .focal_mean({radius: 1500, units: 'meters'})
    .rename('ground_fire_hist');

  // Ignition components, SEPARATELY, so the forest sets their weights.
  var roadFC = ee.FeatureCollection(
    'projects/sat-io/open-datasets/GRIP4/Central-South-America')
    .filterBounds(region);
  var road = ee.Image().byte().paint(roadFC, 1, 1).unmask(0).clip(region)
    .reproject({crs: 'EPSG:4326', scale: scale})
    .focal_mean({radius: 2000, units: 'meters'}).rename('road_dens');

  var popIC = ee.ImageCollection('WorldPop/GP/100m/pop')
    .filterBounds(region).filter(ee.Filter.eq('year', 2020));
  var pop = ee.Image(ee.Algorithms.If(popIC.size().gt(0),
    popIC.mosaic(), ee.Image.constant(0))).unmask(0)
    .add(1).log().reproject({crs: 'EPSG:4326', scale: scale})
    .focal_mean({radius: 1500, units: 'meters'}).rename('log_pop');

  var hansen = ee.Image('UMD/hansen/global_forest_change_2021_v1_9')
    .clip(region);
  var loss = hansen.select('lossyear').gt(10).unmask(0)
    .reproject({crs: 'EPSG:4326', scale: scale})
    .focal_mean({radius: 2000, units: 'meters'}).rename('clearing');

  // Distance to the urban edge: the wildland-urban interface, which around the
  // Cerros is where escapes happen.
  var urban = v2Landcover(2023, region).eq(13).unmask(0);
  var dUrban = urban.fastDistanceTransform(256).sqrt()
    .multiply(ee.Image.pixelArea().sqrt())
    .clamp(0, 10000).divide(10000)
    .reproject({crs: 'EPSG:4326', scale: scale}).rename('d_urban');

  // v4.9: DROP fire_hist_dens. It smooths FIRMS over a 30 km circle, a radius
  // chosen for 2-3 km sampling; on this model's 100 m grid that kernel is 601
  // pixels across and Earth Engine caps kernels at 512. That is the crash.
  // It is also a DEAD FEATURE: it is built from the satellite fire record that
  // this very run measured at 2 of 234 fires in this district. ground_fire_hist
  // (the brigade's own polygons, smoothed at 1.5 km) replaces it and is
  // strictly better. Removing it fixes the crash and improves the model, which
  // is a pleasant thing to be able to say about a bug.
  var keep = base.bandNames().filter(ee.Filter.neq('item', 'fire_hist_dens'));
  // v5.1: UNMASK, or lose everything. stratifiedSample silently drops any
  // point where ANY band is masked. This stack has 80+ bands from a dozen
  // sources; a cloud gap in one S2 band, a GFS grid edge, an embedding border,
  // any of them deletes the point. With a district this small they deleted all
  // of them, which surfaced as "No valid training data were found". Masked
  // means unknown, and unknown is 0 after each band's own normalisation.
  return base.select(keep)
    .addBands([histG, road, pop, loss, dUrban]).toFloat().unmask(0);
}

function trainAndApplyGroundRF(aoi, districtGeom, opts) {
  opts = opts || {};
  var C = RF_GROUND_CFG;
  var H = C.horizonDays;

  var samplesList = C.anchorDates.map(function(dstr) {
    var t = ee.Date(dstr);
    var feats = wfGroundFeatures(t, districtGeom, null, {scale: C.sampleScale});
    var label = wfGroundLabel(t, districtGeom, H);
    // Stratified: positives are rare (a season is ~100 ha in a 165,000 ha
    // district), so sample them exhaustively and cap the negatives.
    // v5.6: force ONE projection across the whole stack before sampling. The
    // bands arrive at 10 m (embeddings), 30 m (Hansen), 500 m (MODIS) and 5 km
    // (GFS); stratifiedSample has to reconcile them, and when it cannot it says
    // "No valid training data were found", which names nothing and explains
    // less. Pin the grid explicitly rather than hoping.
    var stack = feats.addBands(label)
      .reproject({crs: 'EPSG:4326', scale: C.sampleScale});

    var s = stack.stratifiedSample({
      numPoints: C.posPerAnchor,
      classBand: 'label', region: districtGeom, scale: C.sampleScale,
      seed: C.seed, classValues: [0, 1],
      classPoints: [C.negPerAnchor, C.posPerAnchor],
      tileScale: 16, geometries: false
    });

    // Say what came back. "No valid training data" is an error message that
    // names nothing; a positive count of zero names everything.
    s.size().evaluate(function(n, e) {
      print('[ML-GROUND] anchor ' + dstr + ': ' +
            (e ? ('sampling FAILED: ' + e) : (n + ' samples')));
    });
    ee.Image(label).selfMask().reduceRegion({
      reducer: ee.Reducer.count(), geometry: districtGeom,
      scale: C.sampleScale, maxPixels: 1e13, bestEffort: true, tileScale: 16
    }).evaluate(function(d, e) {
      if (e || !d) return;
      var pos = d[Object.keys(d)[0]];
      print('[ML-GROUND] anchor ' + dstr + ': ' + pos +
            ' positive label pixels (= burned hectares) in the district.' +
            (pos < 5 ? '  <-- too few to train on.' : ''));
    });
    return s;
  });
  var samples = ee.FeatureCollection(samplesList).flatten();

  var bandNames = wfGroundFeatures(ee.Date(C.anchorDates[0]), districtGeom,
    null, {scale: C.sampleScale}).bandNames();

  var rf = ee.Classifier.smileRandomForest({
    numberOfTrees: C.numberOfTrees,
    minLeafPopulation: C.minLeafPopulation,
    variablesPerSplit: C.variablesPerSplit,
    seed: C.seed
  }).setOutputMode('PROBABILITY')
    .train({features: samples, classProperty: 'label',
            inputProperties: bandNames});

  if (opts.quiet !== true) {
    print('[ML-GROUND] training on ' + C.anchorDates.length + ' season(s): ' +
          C.anchorDates.join(', ') +
          ' | labels: UAECOB ground truth at ' + C.sampleScale + ' m ' +
          '| negatives: INSIDE the district only (the record stops at the ' +
          'boundary, and "no fire" out there means "a different authority ' +
          'keeps the records", not "no fire").');
  }

  // Variable importance: the finding, not a diagnostic. What actually
  // predicts fire in this city, measured against the brigade's own record?
  var importance = ee.Dictionary(rf.explain()).get('importance');
  if (opts.quiet === true) return {classifier: rf, p_ml: (function() {
    var applyDateQ = opts.applyDate ? ee.Date(opts.applyDate) : ee.Date(Date.now());
    return wfGroundFeatures(applyDateQ, aoi, null,
      {scale: Math.max(C.sampleScale, 100)})
      .classify(rf).rename('p_ml_ground').clamp(0, 1);
  })(), samples: samples};

  ee.Dictionary(importance).evaluate(function(imp, err) {
    if (err || !imp) return;
    var rows = Object.keys(imp).map(function(k) { return {k: k, v: imp[k]}; })
      .sort(function(a, b) { return b.v - a.v; }).slice(0, 8);
    var pnl = ui.Panel({style: {position: 'top-right', padding: '8px',
                                width: '330px'}});
    pnl.add(ui.Label('What predicts fire in Bogota? (RF importance)',
      {fontSize: '12px', fontWeight: 'bold'}));
    pnl.add(ui.Label('Trained on the fire brigade record, not the satellite.',
      {fontSize: '9px', color: '#777', margin: '0 0 4px 0'}));
    var vmax = rows[0].v;
    rows.forEach(function(r) {
      var bar = '';
      for (var i = 0; i < Math.round(18 * r.v / vmax); i++) bar += '\u2588';
      pnl.add(ui.Label(r.k + '  ' + bar,
        {fontSize: '10px', margin: '1px 0', color: '#333',
         fontFamily: 'monospace'}));
    });
    Map.add(pnl);
  });

  // Apply at "now" over the AOI (not just the district: the model can
  // EXTRAPOLATE beyond the boundary; it just cannot be VERIFIED there).
  var applyDate = opts.applyDate ? ee.Date(opts.applyDate) : ee.Date(Date.now());
  var nowFeats = wfGroundFeatures(applyDate, aoi, null,
    {scale: Math.max(C.sampleScale, 100)});
  var pMl = nowFeats.classify(rf).rename('p_ml_ground').clamp(0, 1);

  return {classifier: rf, p_ml: pMl, samples: samples};
}

// ---- v4.3: TEMPORAL SKILL, ON GROUND TRUTH ---------------------------
// The FIRMS-based timing test could not run in Bogota: only 1-3% of weeks held
// any satellite-detected fire, so the rank correlation was tie-dominated noise
// and we (correctly, eventually) refused to report it.
//
// With the fire brigade's own dates, the question becomes answerable. 250
// wildfires over 17 years, on MONTHLY windows: does the AOI weather anomaly
// rise in the months that actually burn?
//
// This is the D half of the S x D architecture, tested at last in the region
// the model exists for.
function wfTemporalSkillGroundTruth(aoi, opts) {
  opts = opts || {};
  var y0 = opts.startYear || 2010;
  var y1 = opts.endYear || 2025;
  var scale = opts.scale || 10000;

  var fires = groundFires()
    .filterBounds(aoi);

  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
  var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR').select('temperature_2m');

  var months = [];
  for (var y = y0; y <= y1; y++) {
    for (var m = 1; m <= 12; m++) months.push([y, m]);
  }

  var feats = ee.FeatureCollection(months.map(function(ym) {
    var t0 = ee.Date.fromYMD(ym[0], ym[1], 1);
    var t1 = t0.advance(1, 'month');

    var inMonth = fires.filter(ee.Filter.and(
      ee.Filter.gte('event_ms', t0.millis()),
      ee.Filter.lt('event_ms', t1.millis())));

    // 60-day trailing rainfall and temperature ending at the month's start:
    // the conditions the landscape arrives in, not the weather during the fire.
    var pr = ee.Number(ee.Algorithms.If(
      chirps.filterDate(t0.advance(-60, 'day'), t0).size().gt(0),
      chirps.filterDate(t0.advance(-60, 'day'), t0).sum().reduceRegion({
        reducer: ee.Reducer.mean(), geometry: aoi, scale: scale,
        maxPixels: 1e13, bestEffort: true, tileScale: 16}).values().get(0), 0));
    var tm = ee.Number(ee.Algorithms.If(
      era5.filterDate(t0.advance(-60, 'day'), t0).size().gt(0),
      era5.filterDate(t0.advance(-60, 'day'), t0).mean().reduceRegion({
        reducer: ee.Reducer.mean(), geometry: aoi, scale: scale,
        maxPixels: 1e13, bestEffort: true, tileScale: 16}).values().get(0), 295));

    return ee.Feature(null, {
      ym: t0.format('YYYY-MM'),
      month: ym[1],
      n_fires: inMonth.size(),
      ha: ee.Number(ee.Algorithms.If(inMonth.size().gt(0),
        inMonth.aggregate_sum('area_ha'), 0)),
      precip: ee.Number(ee.Algorithms.If(pr, pr, 0)),
      temp: ee.Number(ee.Algorithms.If(tm, tm, 295))
    });
  }));

  var panel = ui.Panel({style: {
    position: 'bottom-left', padding: '8px', width: '540px'}});
  panel.add(ui.Label('Does weather predict WHEN Bogota burns?',
    {fontSize: '13px', fontWeight: 'bold'}));
  panel.add(ui.Label(
    'Monthly windows, ' + y0 + '-' + y1 + ', against the fire brigade\'s own ' +
    'records. The satellite could not answer this: fewer than 3% of weeks held ' +
    'any FIRMS detection, so the correlation was tie-dominated noise. The ' +
    'ground record can.',
    {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
  var lbl = ui.Label('Computing ' + months.length + ' months...',
    {fontSize: '11px', color: '#999'});
  panel.add(lbl);
  Map.add(panel);

  feats.evaluate(function(fc, err) {
    if (err || !fc || !fc.features) {
      lbl.setValue('Temporal test failed: ' + err);
      lbl.style().set('color', '#a02020');
      return;
    }
    var rows = fc.features.map(function(f) { return f.properties; });

    // Per-calendar-month climatology, so the anomaly is "unusual FOR JANUARY",
    // not merely "it is January". Without this the test would just rediscover
    // that the dry season is dry.
    var byMonth = {};
    rows.forEach(function(r) {
      if (!byMonth[r.month]) byMonth[r.month] = {pr: [], tm: []};
      byMonth[r.month].pr.push(r.precip);
      byMonth[r.month].tm.push(r.temp);
    });
    function mean(a){ var s=0; a.forEach(function(v){s+=v;}); return a.length? s/a.length : 0; }
    function sd(a){ var m=mean(a), s=0; a.forEach(function(v){s+=(v-m)*(v-m);});
      return a.length>1? Math.sqrt(s/(a.length-1)) : 1; }

    var danger = [], fires_n = [], nz = 0;
    rows.forEach(function(r) {
      var c = byMonth[r.month];
      var prZ = (mean(c.pr) - r.precip) / Math.max(sd(c.pr), 1);
      var tmZ = (r.temp - mean(c.tm)) / Math.max(sd(c.tm), 0.3);
      danger.push(0.6 * prZ + 0.4 * tmZ);
      fires_n.push(r.n_fires);
      if (r.n_fires > 0) nz++;
    });

    function spearman(xs, ys) {
      function ranks(a) {
        var ix = a.map(function(v, i){ return i; });
        ix.sort(function(i, j){ return a[i] - a[j]; });
        var rr = []; for (var k = 0; k < ix.length; k++) rr[ix[k]] = k + 1;
        return rr;
      }
      var rx = ranks(xs), ry = ranks(ys), n = xs.length, d2 = 0;
      for (var i = 0; i < n; i++) { var d = rx[i] - ry[i]; d2 += d * d; }
      return 1 - (6 * d2) / (n * (n * n - 1));
    }

    panel.remove(lbl);
    var frac = nz / rows.length;
    if (frac < 0.15) {
      panel.add(ui.Label('NOT COMPUTABLE: only ' + nz + ' of ' + rows.length +
        ' months recorded a wildfire. Too sparse for a rank correlation.',
        {fontSize: '11px', color: '#a02020'}));
      return;
    }
    var rho = spearman(danger, fires_n);
    var se = 1 / Math.sqrt(Math.max(rows.length - 1, 1));
    var sig = Math.abs(rho) > 2 * se;

    panel.add(ui.Label(
      'Spearman(weather anomaly, wildfire count) = ' + rho.toFixed(3) +
      '   over ' + rows.length + ' months  (' + nz + ' with fire)' +
      (sig ? '  [significant]' : '  [not significant]'),
      {fontSize: '13px', fontWeight: 'bold',
       color: !sig ? '#777' : (rho > 0.3 ? '#1a7a1a' :
              (rho < -0.3 ? '#6a1b9a' : '#a07a00'))}));
    panel.add(ui.Label(
      (rho > 0.3 && sig)
        ? 'Weather DOES say when. It cannot say where (its spatial AUC is near ' +
          'chance), but it tracks the months that burn, which is exactly the ' +
          'job of the D term in S x D. Use it to raise readiness, not to pick ' +
          'pixels.'
        : (Math.abs(rho) <= 0.3 || !sig)
          ? 'No reliable timing signal. If this holds, fire around Bogota is ' +
            'not driven by weather anomalies at all: it is agricultural and ' +
            'social, people burn when they decide to burn, and the ignition ' +
            'layers (roads, population) are the ones that should be predicting.'
          : 'INVERTED in time. Understand this before shipping any weather term.',
      {fontSize: '10px', color: '#555', margin: '4px 0 0 0'}));
    print('[TEMPORAL/GROUND] Spearman = ' + rho.toFixed(3) +
          ' over ' + rows.length + ' months, ' + nz + ' with fire | sig=' + sig);
  });
  return feats;
}

// ---- v4.0: THE SATELLITE DETECTION-LIMIT STUDY -----------------------
// With ground truth in hand, a question becomes answerable that could not be
// asked before: WHAT FRACTION OF REAL FIRES DID THE SATELLITES SEE, AND AT
// WHAT SIZE DOES DETECTION BEGIN?
//
// For each UAECOB fire, check whether FIRMS registered anything within a
// kilometre and a week of it. Bin by burned area. The result is a detection
// curve, and it converts "FIRMS cannot see these fires" from an inference we
// made after five failed runs into a measurement with an error bar.
//
// This is the publishable object. It tells every other Andean city whether
// satellite fire verification can work for them, before they spend a month
// finding out the way we did.
function wfDetectionLimitStudy(aoi, opts) {
  opts = opts || {};
  var bufferM = opts.bufferM || 1000;    // FIRMS geolocation is ~1 km
  var windowD = opts.windowDays || 7;

  var fires = groundFires().filterBounds(aoi);

  var scored = fires.map(function(f) {
    var d = ee.Date(ee.Number(f.get('event_ms')));
    var g = f.geometry().buffer(bufferM);
    var firms = ee.ImageCollection('FIRMS').select('T21')
      .filterDate(d.advance(-2, 'day'), d.advance(windowD, 'day'))
      .filterBounds(g);
    var hit = ee.Number(ee.Algorithms.If(firms.size().gt(0),
      ee.Image(firms.max().gt(320)).unmask(0).reduceRegion({
        reducer: ee.Reducer.max(), geometry: g, scale: 1000,
        maxPixels: 1e9, bestEffort: true
      }).values().get(0), 0));
    return f.set('firms_detected', ee.Number(ee.Algorithms.If(hit, hit, 0)));
  });

  var panel = ui.Panel({style: {
    position: 'bottom-left', padding: '8px', width: '520px'}});
  panel.add(ui.Label('Satellite detection limit: what did FIRMS actually see?',
    {fontSize: '13px', fontWeight: 'bold'}));
  panel.add(ui.Label(
    'Every UAECOB wildfire, checked against FIRMS within ' + (bufferM / 1000) +
    ' km and ' + windowD + ' days. Binned by burned area. This is the ' +
    'measurement that says whether satellite verification can work here at all.',
    {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
  var lbl = ui.Label('Matching fires against FIRMS...',
    {fontSize: '11px', color: '#999'});
  panel.add(lbl);
  Map.add(panel);

  var BINS = [[0, 1], [1, 5], [5, 20], [20, 100], [100, 1e6]];
  var rows = ee.List(BINS.map(function(b) {
    var sub = scored.filter(ee.Filter.and(
      ee.Filter.gte('area_ha', b[0]), ee.Filter.lt('area_ha', b[1])));
    return ee.Dictionary({
      lo: b[0], hi: b[1],
      n: sub.size(),
      detected: ee.Number(ee.Algorithms.If(sub.size().gt(0),
        sub.aggregate_sum('firms_detected'), 0))
    });
  }));

  rows.evaluate(function(rs, err) {
    if (err || !rs) { lbl.setValue('Detection study failed: ' + err); return; }
    panel.remove(lbl);
    rs.forEach(function(r) {
      var n = r.n || 0, d = r.detected || 0;
      var pct = n ? (100 * d / n) : 0;
      var band = (r.hi >= 1e6) ? ('>' + r.lo + ' ha')
                               : (r.lo + '-' + r.hi + ' ha');
      panel.add(ui.Label(
        band + ':  ' + d + ' of ' + n + ' seen by FIRMS  (' + pct.toFixed(0) + '%)',
        {fontSize: '12px', fontWeight: 'bold',
         color: pct > 50 ? '#1a7a1a' : (pct > 15 ? '#a07a00' : '#a02020')}));
    });
    panel.add(ui.Label(
      'One FIRMS pixel is 100 ha. Where the detection rate collapses is the ' +
      'instrument\'s floor, and every fire below it is invisible to any model ' +
      'verified against satellite active fire, including every published one.',
      {fontSize: '10px', color: '#555', margin: '6px 0 0 0'}));
  });
  return scored;
}

// ---- v3.8: IGNITION PRESSURE (module-level, reusable) ----------------
// Roads + people + recent clearing. Around Bogota, where fire is agricultural
// practice rather than a meteorological event, this is a STRUCTURAL predictor,
// not merely an exposure layer. Measured: it ranks fire well in Iberia (0.604)
// and INVERTS in Colorado (0.422), where fires start away from people. The
// sign of this predictor is regime-dependent, so verify before trusting it.
function wfIgnitionPressure(aoi, asOfMillis, opts) {
  opts = opts || {};
  var crs = opts.fineCrs || 'EPSG:4326';
  var scale = Math.max(opts.fineScale || 500, 500);

  var roadFC = ee.FeatureCollection('projects/sat-io/open-datasets/GRIP4/Central-South-America')
    .filterBounds(aoi);
  var roadImg = ee.Image().byte().paint(roadFC, 1, 1).unmask(0).clip(aoi)
    .reproject({crs: crs, scale: scale})
    .focal_mean({radius: 4000, units: 'meters'}).rename('road');

  var popD = ee.ImageCollection('WorldPop/GP/100m/pop')
    .filterBounds(aoi).filter(ee.Filter.eq('year', 2020));
  var popImg = ee.Image(ee.Algorithms.If(popD.size().gt(0),
    popD.mosaic(), ee.Image.constant(0))).unmask(0)
    .reproject({crs: crs, scale: scale})
    .add(1).log()
    .focal_mean({radius: 3000, units: 'meters'}).rename('pop');

  var hansen = ee.Image('UMD/hansen/global_forest_change_2021_v1_9').clip(aoi);
  var lossImg = hansen.select('lossyear').gt(14).unmask(0)
    .reproject({crs: crs, scale: scale})
    .focal_mean({radius: 4000, units: 'meters'}).rename('loss');

  function n01(img) {
    var p = img.reduceRegion({
      reducer: ee.Reducer.percentile([2, 98]), geometry: aoi,
      scale: Math.max(scale * 4, 2000), maxPixels: 1e13,
      bestEffort: true, tileScale: 16
    }).values();
    var lo = ee.Number(ee.Algorithms.If(p.length().gt(0), p.get(0), 0));
    var hi = ee.Number(ee.Algorithms.If(p.length().gt(1), p.get(1), lo.add(1)));
    return img.unitScale(lo, hi.max(lo.add(1e-6))).clamp(0, 1);
  }

  return n01(roadImg).multiply(0.40)
    .add(n01(popImg).multiply(0.35))
    .add(n01(lossImg).multiply(0.25))
    .clamp(0.02, 0.98).rename('ignition_pressure')
    .reproject({crs: crs, scale: scale});
}

// ---- v3.5: TEMPORAL SKILL TEST (properly powered) --------------------
// Weather's job is WHEN, not WHERE. The spatial AUC cannot see that, and the
// 3-6 anchor Spearman in the verification panel is far too small a sample to
// see it either (Colorado's -0.54 rests on six points, one of which carries
// 1824 of the fire pixels).
//
// This pulls AOI-mean weekly series for precipitation, temperature and fire
// count across the fire seasons of the last N years -- typically 100-140
// windows -- in a SINGLE evaluate, then computes the per-week climatological
// anomaly and its rank correlation with fire activity client-side.
//
// Interpretation:
//   rho > 0.4  : the danger scalar reliably rises in weeks that burn. Weather
//                belongs in the model as a TEMPORAL gate, whatever its
//                spatial AUC says.
//   rho ~ 0    : the scalar is noise. Drop weather, or keep it only for the
//                fuel-dryness texture.
//   rho < 0    : it is anti-correlated -- a real finding, and one worth
//                understanding before shipping anything.
function wfTemporalSkillTest(aoi, peakMonth, opts) {
  opts = opts || {};
  var years = opts.years || 6;
  var halfWindow = opts.halfWindow || 2;   // months either side of the peak
  var scale = opts.scale || 25000;
  var thisYear = (new Date()).getUTCFullYear();

  var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
  var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR').select('temperature_2m');
  var firms = ee.ImageCollection('FIRMS').select('T21');

  // Week starts inside [peak - half, peak + half] for each of the last N years.
  var weeks = [];
  for (var y = thisYear - years; y < thisYear; y++) {
    for (var mo = peakMonth - halfWindow; mo <= peakMonth + halfWindow; mo++) {
      var mm = ((mo - 1 + 12) % 12) + 1;
      var yy = y + (mo < 1 ? -1 : (mo > 12 ? 1 : 0));
      for (var d = 1; d <= 22; d += 7) {
        weeks.push(Date.UTC(yy, mm - 1, d));
      }
    }
  }

  var feats = ee.FeatureCollection(weeks.map(function(ms) {
    var t0 = ee.Date(ms);
    var t1 = t0.advance(7, 'day');
    // Fire in the week.
    var fIC = firms.filterDate(t0, t1).filterBounds(aoi);
    var fCount = ee.Number(ee.Algorithms.If(fIC.size().gt(0),
      ee.Image(fIC.map(function(im){ return im.gt(320); }).sum()).unmask(0)
        .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: scale,
          maxPixels: 1e13, bestEffort: true, tileScale: 16}).values().get(0),
      0));
    // 30-day trailing precip + temp, AOI mean.
    var pr = ee.Number(ee.Algorithms.If(
      chirps.filterDate(t0.advance(-30, 'day'), t0).size().gt(0),
      chirps.filterDate(t0.advance(-30, 'day'), t0).sum()
        .reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: scale,
          maxPixels: 1e13, bestEffort: true, tileScale: 16}).values().get(0),
      0));
    var tm = ee.Number(ee.Algorithms.If(
      era5.filterDate(t0.advance(-30, 'day'), t0).size().gt(0),
      era5.filterDate(t0.advance(-30, 'day'), t0).mean()
        .reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: scale,
          maxPixels: 1e13, bestEffort: true, tileScale: 16}).values().get(0),
      295));
    return ee.Feature(null, {
      t: ms, week: t0.format('YYYY-MM-dd'),
      fires: ee.Number(ee.Algorithms.If(fCount, fCount, 0)),
      precip: ee.Number(ee.Algorithms.If(pr, pr, 0)),
      temp: ee.Number(ee.Algorithms.If(tm, tm, 295))
    });
  }));

  var panel = ui.Panel({style: {position: 'bottom-left', padding: '8px', width: '520px'}});
  panel.add(ui.Label('TEMPORAL skill of the weather danger signal',
    {fontSize: '13px', fontWeight: 'bold'}));
  panel.add(ui.Label('Does the AOI danger scalar rise in the weeks that actually burn? ' +
    weeks.length + ' weekly windows across ' + years + ' fire seasons. This is the ' +
    'test weather CAN pass; the spatial AUC is a different question.',
    {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
  var lbl = ui.Label('Computing ' + weeks.length + ' windows...',
    {fontSize: '11px', color: '#999'});
  panel.add(lbl);
  Map.add(panel);

  feats.evaluate(function(fc, err) {
    if (err || !fc || !fc.features) {
      lbl.setValue('Temporal test failed: ' + err);
      lbl.style().set('color', '#a02020');
      return;
    }
    var rows = fc.features.map(function(f) { return f.properties; });
    // Per-calendar-week climatology, computed across years, client-side.
    var byWeek = {};
    rows.forEach(function(r) {
      var k = r.week.slice(5);   // MM-DD
      if (!byWeek[k]) byWeek[k] = {pr: [], tm: []};
      byWeek[k].pr.push(r.precip);
      byWeek[k].tm.push(r.temp);
    });
    function mean(a){ var s=0; a.forEach(function(v){s+=v;}); return a.length? s/a.length : 0; }
    function sd(a){ var m=mean(a), s=0; a.forEach(function(v){s+=(v-m)*(v-m);});
      return a.length>1? Math.sqrt(s/(a.length-1)) : 1; }

    var danger = [], fires = [];
    rows.forEach(function(r) {
      var k = r.week.slice(5);
      var c = byWeek[k];
      var prZ = (mean(c.pr) - r.precip) / Math.max(sd(c.pr), 1);    // deficit
      var tmZ = (r.temp - mean(c.tm)) / Math.max(sd(c.tm), 0.3);     // excess
      danger.push(0.6 * prZ + 0.4 * tmZ);
      fires.push(r.fires);
    });

    function spearman(xs, ys) {
      function ranks(a) {
        var ix = a.map(function(v, i){ return i; });
        ix.sort(function(i, j){ return a[i] - a[j]; });
        var r = []; for (var k = 0; k < ix.length; k++) r[ix[k]] = k + 1;
        return r;
      }
      var rx = ranks(xs), ry = ranks(ys), n = xs.length, d2 = 0;
      for (var i = 0; i < n; i++) { var d = rx[i] - ry[i]; d2 += d * d; }
      return 1 - (6 * d2) / (n * (n * n - 1));
    }
    var rho = spearman(danger, fires);
    // Rough significance: se ~ 1/sqrt(n-1).
    var se = 1 / Math.sqrt(Math.max(danger.length - 1, 1));
    var sig = Math.abs(rho) > 2 * se;

    // v3.7 ZERO-INFLATION GUARD. A Spearman over a fire series that is mostly
    // zeros is dominated by TIES, not by signal: the rank of a zero week is
    // arbitrary among all the other zero weeks. The Bogota AOI returned
    // rho = 0.03 and -0.16 on series that were almost entirely zero, and I
    // read those as evidence of a null. They are not evidence of anything.
    var nz = 0;
    fires.forEach(function(v){ if (v > 0) nz++; });
    var frac = nz / Math.max(fires.length, 1);
    panel.remove(lbl);
    if (frac < 0.20) {
      panel.add(ui.Label(
        'NOT COMPUTABLE: only ' + nz + ' of ' + fires.length + ' weeks (' +
        Math.round(frac * 100) + '%) recorded any fire.',
        {fontSize: '12px', fontWeight: 'bold', color: '#a02020'}));
      panel.add(ui.Label(
        'A rank correlation over a series that is almost all zeros is ' +
        'dominated by ties, not by signal. Whatever number it produces is ' +
        'noise. This AOI is too fire-sparse for a weekly timing test: widen ' +
        'it, or lengthen the window, before reading anything into the ' +
        'weather signal here.',
        {fontSize: '10px', color: '#555', margin: '4px 0 0 0'}));
      print('[TEMPORAL] NOT COMPUTABLE: only ' + nz + '/' + fires.length +
            ' weeks had any fire (' + Math.round(frac * 100) + '%). ' +
            'Spearman would have been ' + rho.toFixed(3) + ', which is a ' +
            'tie-dominated artefact, not a result.');
      return;
    }

    panel.add(ui.Label(
      'Spearman(danger, fire count) = ' + rho.toFixed(3) +
      '  over ' + danger.length + ' weekly windows' +
      (sig ? '  [significant]' : '  [NOT significant]'),
      {fontSize: '13px', fontWeight: 'bold',
       color: !sig ? '#777' : (rho > 0.3 ? '#1a7a1a' : (rho < -0.3 ? '#6a1b9a' : '#a07a00'))}));
    panel.add(ui.Label(
      rho > 0.3 && sig
        ? 'The danger scalar rises in weeks that burn. Weather earns its place as a ' +
          'TEMPORAL gate (when to raise the alert), regardless of its spatial AUC.'
        : (rho < -0.3 && sig
          ? 'INVERTED in time: the scalar rises in weeks that DO NOT burn. Understand ' +
            'this before shipping weather in any form -- it may be a monsoon/season ' +
            'artifact (trailing dryness peaks just as the rains break the season).'
          : 'No reliable temporal signal. Weather is not telling you when, either. ' +
            'Consider dropping it and keeping only the spatial susceptibility terms.'),
      {fontSize: '10px', color: '#555', margin: '4px 0 0 0'}));
    print('[TEMPORAL] Spearman = ' + rho.toFixed(3) + ' over ' + danger.length +
          ' weekly windows | significant=' + sig);
  });
  return feats;
}

// ---- v3.9: EXTERNAL-REFERENCE NORMALISATION --------------------------
// Returns the percentile breakpoints of a risk surface computed over a
// REFERENCE region (normally the whole country), for use in stretching a
// much smaller AOI. Without this, every AOI looks equally dangerous, because
// a within-AOI percentile stretch always produces a full range.
function v2ReferenceBreaks(riskFn, refRegion, opts) {
  opts = opts || {};
  var scale = opts.scale || 5000;
  var img = riskFn(refRegion);
  return ee.Dictionary(img.reduceRegion({
    reducer: ee.Reducer.percentile([50, 80, 90, 95, 99]),
    geometry: refRegion, scale: scale, maxPixels: 1e13,
    bestEffort: true, tileScale: 16
  }));
}

// ---- v3.9: PRIORITY BANDS AS THE DEFAULT PUBLIC PRODUCT ---------------
// A continuous probability ramp is the wrong object for civil protection.
// Nobody can act on "0.63". They can act on "this is in the top 5% of the
// country and there are 12,000 people in it". Bands are also immune to the
// calibration problem: they are ranks, and ranks are the only thing we have
// verified. Given breakpoints from a reference region, this returns an
// integer band image: 0 = below median, 1 = top 20%, 2 = top 10%,
// 3 = top 5%, 4 = top 1%.
function v2PriorityBandsRef(riskImg, breaks) {
  var p80 = ee.Number(breaks.get('final_threat_p80', breaks.values().get(1)));
  var p90 = ee.Number(breaks.get('final_threat_p90', breaks.values().get(2)));
  var p95 = ee.Number(breaks.get('final_threat_p95', breaks.values().get(3)));
  var p99 = ee.Number(breaks.get('final_threat_p99', breaks.values().get(4)));
  return ee.Image(0)
    .where(riskImg.gte(ee.Image.constant(p80)), 1)
    .where(riskImg.gte(ee.Image.constant(p90)), 2)
    .where(riskImg.gte(ee.Image.constant(p95)), 3)
    .where(riskImg.gte(ee.Image.constant(p99)), 4)
    .rename('priority_band').toInt();
}

// Priority-rank transform: converts any risk surface into "top X% pixels"
// bands for triage maps. This is what prioritization actually consumes.
function toPriorityBands(riskImg, aoi, statsScale) {
  statsScale = statsScale || 6000;
  var pct = riskImg.reduceRegion({
    reducer: ee.Reducer.percentile([80, 90, 95, 99]),
    geometry: aoi, scale: statsScale, maxPixels: 1e13,
    bestEffort: true, tileScale: 8
  });
  var vals = ee.Dictionary(pct).values();
  var p80 = ee.Number(vals.get(0)), p90 = ee.Number(vals.get(1));
  var p95 = ee.Number(vals.get(2)), p99 = ee.Number(vals.get(3));
  return ee.Image.cat([
    riskImg.gte(ee.Image.constant(p80)).rename('top20'),
    riskImg.gte(ee.Image.constant(p90)).rename('top10'),
    riskImg.gte(ee.Image.constant(p95)).rename('top5'),
    riskImg.gte(ee.Image.constant(p99)).rename('top1')
  ]);
}

// ============================================================
// U3. EMBEDDING CLASSIFIER PRIOR (replaces cosine-to-mean)
// ============================================================
// Drop-in replacement for embeddingSignaturePriorFromFC(). Same signature
// idea: event points in, [0,1] prior out. Difference: an RF learns the
// (possibly multimodal) embedding signature of event locations against
// random background, instead of assuming one mean vector.
function embeddingRFPrior(eventFC, region, seed, nLimit, outName) {
  outName = outName || 'prior_emb_rf';
  var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
    .filterDate('2022-01-01', '2022-12-31').mosaic().clip(region);
  var bands = emb.bandNames();
  var neutral = ee.Image.constant(0.5).rename(outName).clip(region);

  var pos = ee.FeatureCollection(eventFC).filterBounds(region)
    .map(function(f) { return ee.Feature(f.geometry().centroid(1), {label: 1}); })
    .randomColumn('r', seed).limit(nLimit, 'r');
  var neg = ee.FeatureCollection.randomPoints({
    region: region, points: nLimit * 2, seed: seed + 99, maxError: 1
  }).map(function(f) { return f.set('label', 0); });

  return ee.Image(ee.Algorithms.If(pos.size().gt(10), (function() {
    var samp = emb.sampleRegions({
      collection: pos.merge(neg), properties: ['label'],
      scale: 3000, geometries: false, tileScale: 8
    });
    var rf = ee.Classifier.smileRandomForest({
      numberOfTrees: 150, minLeafPopulation: 5, seed: seed
    }).setOutputMode('PROBABILITY')
      .train({features: samp, classProperty: 'label', inputProperties: bands});
    return emb.classify(rf).rename(outName)
      .focal_mean({radius: 2500, units: 'meters'})
      .reproject({crs: 'EPSG:4326', scale: 3000});
  })(), neutral));
}

// ============================================================
// U4. WN2 ENSEMBLE EXCEEDANCE (uncertainty for free)
// ============================================================
// Instead of collapsing the 64-member ensemble to its mean (which erases
// the uncertainty information the ensemble exists to provide), compute:
//   p_exceed = fraction of members whose window-mean hazard exceeds the
//              AOI's P-th percentile of the ensemble-mean hazard.
// Output is a [0,1] probability-of-dangerous-fire-weather surface, plus a
// spread layer. Feed p_exceed into finalizeHazard in place of the mean
// hazard when settings.wn2Exceedance === true.
//
// hazardFromMeans(dict) must build the hazard index from a dictionary of
// per-member mean images {t2m, sh, wind, pr}; reuse the weights from the
// main script's WN2 branch.
function wn2HazardExceedance(wn2Forecast, aoi, opts) {
  opts = opts || {};
  var memberProp = opts.memberProp || 'ensemble_member';
  var exceedPctl = (opts.exceedPctl !== undefined) ? opts.exceedPctl : 85;
  var WN2_SCALE = 25000;
  function pin(img) { return img.reproject({crs: 'EPSG:4326', scale: WN2_SCALE}).clip(aoi); }

  function hazardOf(ic) {
    var bn = ic.first().bandNames();
    var t2m = ee.Image(ee.Algorithms.If(bn.contains('2m_temperature'),
      ic.select('2m_temperature').mean(), ee.Image.constant(295)));
    var sh = ee.Image(ee.Algorithms.If(bn.contains('1000_specific_humidity'),
      ic.select('1000_specific_humidity').mean(), ee.Image.constant(0.010)));
    var u = ee.Image(ee.Algorithms.If(bn.contains('10m_u_component_of_wind'),
      ic.select('10m_u_component_of_wind').mean(), ee.Image.constant(0)));
    var v = ee.Image(ee.Algorithms.If(bn.contains('10m_v_component_of_wind'),
      ic.select('10m_v_component_of_wind').mean(), ee.Image.constant(3)));
    var wind = u.pow(2).add(v.pow(2)).sqrt();
    var tZ = t2m.unitScale(273.15 + 10, 273.15 + 40).clamp(0, 1);
    var rhZ = ee.Image(1).subtract(sh.unitScale(0.001, 0.018).clamp(0, 1));
    var wZ = wind.unitScale(0, 15).clamp(0, 1);
    return pin(tZ.multiply(0.42).add(rhZ.multiply(0.36)).add(wZ.multiply(0.22)))
      .rename('hz');
  }

  var members = wn2Forecast.aggregate_array(memberProp).distinct();

  return ee.Dictionary(ee.Algorithms.If(members.size().gt(1), (function() {
    // Per-member hazard.
    var perMember = ee.ImageCollection(members.map(function(m) {
      return hazardOf(wn2Forecast.filter(ee.Filter.eq(memberProp, m)));
    }));
    var hMean = perMember.mean().rename('hz_mean');
    var hStd = perMember.reduce(ee.Reducer.stdDev()).rename('hz_std');
    // Threshold: AOI percentile of the ensemble-mean hazard.
    var thrD = hMean.reduceRegion({
      reducer: ee.Reducer.percentile([exceedPctl]), geometry: aoi,
      scale: WN2_SCALE, maxPixels: 1e13, bestEffort: true, tileScale: 8
    });
    var thr = ee.Number(ee.Dictionary(thrD).values().get(0));
    var pExceed = perMember.map(function(h) {
      return ee.Image(h).gte(ee.Image.constant(thr));
    }).mean().rename('p_exceed');
    return ee.Dictionary({
      p_exceed: pExceed, hz_mean: hMean, hz_std: hStd,
      n_members: members.size()
    });
  })(), ee.Dictionary({
    // No member property found: degrade gracefully to the old behavior.
    p_exceed: hazardOf(wn2Forecast).rename('p_exceed'),
    hz_mean: hazardOf(wn2Forecast).rename('hz_mean'),
    hz_std: ee.Image.constant(0).rename('hz_std'),
    n_members: ee.Number(1)
  })));
}

// ============================================================
// U5. VERIFICATION SUITE: AUC / BRIER / ECE / RELIABILITY
// ============================================================
// Scores ANY dictionary of risk surfaces against the same forward fire
// window, with standard metrics, so you can put legacy, bayes_fast,
// ensemble, ml_rf, weather-only, and climatology-prior side by side.
//   AUC  : ranking quality. THE triage metric. Your hypothesis is that
//          legacy > bayes here; this is where it gets tested.
//   Brier: mean squared probability error (uniform sample; base-rate honest).
//   ECE  : expected calibration error over 10 reliability bins.
// Usage (wildfire, after the posterior exists):
//   verifyRiskSurfaces({
//     ml_rf: rfOut.p_ml, bayes: finalThreatFine, legacy: legacyRiskFactor(),
//     weather_only: pLike, climatology: pFireDens
//   }, aoi, ee.Date(Date.now()).advance(-RF_CFG.horizonDays - 1, 'day'),
//   RF_CFG.horizonDays, {exportTag: 'colombia_jul2026'});
// NOTE the anchor: surfaces should be built AS OF the anchor date for a
// clean hindcast. Scoring today's surface against the last 21 days is the
// "consistency" framing from the skill module; still useful, label it so.
var VERIFY_CFG = {
  // v3.2: 20 thresholds x 5 surfaces x 8 anchors was 800 server-side filters
  // per run. 12 thresholds changes the trapezoid AUC by <0.005 and cuts the
  // graph by 40%.
  thresholds: [0.05, 0.1, 0.2, 0.3, 0.4, 0.45,
               0.5, 0.55, 0.65, 0.75, 0.85, 0.95],
  aucPosN: 400, aucNegN: 400,   // stratified sample (AUC is base-rate free)
  brierN: 3000,                 // uniform sample (Brier/ECE need true base rate)
  eceBins: 10,
  // v2.4: BACK TO 2000 m. Raising this to 4 km in v2.3 was a mistake: FIRMS
  // is a ~1 km product, and a sparse 1 km fire mask aggregated onto a 4 km
  // grid loses most of its positives (Colorado: 548 fire pixels at 2 km ->
  // 14 at 4 km). That starved the stratified draw AND tripped the event gate.
  // The Colorado timeout came from the CSV export forcing a second full
  // evaluation of every surface, which is now opt-in.
  sampleScale: 2000,
  // Scale at which the EVENT GATE counts fires. Must be near the FIRMS native
  // grid, otherwise the count is an artifact of the sampling grid, not a
  // property of the fire season.
  labelCountScale: 1000,
  tileScale: 16
};

function verifyRiskSurfaces(surfaces, aoi, anchorDate, horizonDays, opts) {
  opts = opts || {};
  var minPos = (opts.minPos !== undefined) ? opts.minPos : 20;
  var silent = (opts.silent === true);          // v2.5: multi-anchor caller
  var onResult = opts.onResult || null;         // v2.5: (name, auc) -> void
  var label = wfLabelAfter(anchorDate, aoi, horizonDays, opts.labelFilter || 'all');
  var names = Object.keys(surfaces);

  // v2.7 FIX: 'shown' is a STYLE property, not a Panel argument. Passing it
  // at the top level threw 'Unexpected arguments to function Panel(): shown'
  // and killed every verification run.
  var panel = ui.Panel({style: {
    position: 'bottom-right', padding: '8px', width: '460px', shown: !silent
  }});
  panel.add(ui.Label('Verification: ' + names.join(' vs '),
    {fontSize: '13px', fontWeight: 'bold'}));
  panel.add(ui.Label('Labels: FIRMS fire in (anchor, anchor+' + horizonDays +
    'd]. AUC = triage/ranking skill; Brier/ECE = probability honesty.',
    {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
  var statusLbl = ui.Label('Counting fire events in the label window...',
    {fontSize: '11px', color: '#999'});
  panel.add(statusLbl);

  // v2.1: ordered placeholders. One AUC row + one metrics row per surface,
  // created synchronously, filled asynchronously. In v2.0 the independent
  // evaluate() callbacks appended labels in completion order, so AUC and
  // Brier lines from different surfaces interleaved in the panel.
  var rowUi = {};
  names.forEach(function(name) {
    var aucLbl = ui.Label(name + '  AUC = ...',
      {fontSize: '12px', fontWeight: 'bold', color: '#666'});
    var metLbl = ui.Label('   ...',
      {fontSize: '10px', color: '#555', margin: '0 0 4px 12px'});
    panel.add(aucLbl); panel.add(metLbl);
    rowUi[name] = {auc: aucLbl, met: metLbl};
  });
  Map.add(panel);

  // v2.1 GATE: verification is meaningless without events. In the Bogota
  // debug run the 21-day window held ZERO FIRMS detections, so every number
  // printed was noise (the tell: base=0.0000, BSS=-4e10, AUC of randomness).
  // Count positives first; refuse to print metrics on ~zero events.
  // v2.4: count at the FIRMS native grid, not at the sampling grid. Counting
  // a sparse 1 km mask on a coarse grid measures the grid, not the fire season.
  var posCount = label.selfMask().reduceRegion({
    reducer: ee.Reducer.count(), geometry: aoi,
    scale: VERIFY_CFG.labelCountScale, maxPixels: 1e13,
    bestEffort: true, tileScale: 16
  }).values().get(0);

  ee.Number(ee.Algorithms.If(posCount, posCount, 0)).evaluate(function(nPos, gateErr) {
    if (gateErr) {
      statusLbl.setValue('Verification failed at the event-count gate: ' + gateErr);
      statusLbl.style().set('color', '#a02020');
      return;
    }
    nPos = nPos || 0;
    if (nPos < minPos) {
      statusLbl.setValue('SKIPPED: only ' + nPos + ' fire pixel(s) in (anchor, anchor+' +
        horizonDays + 'd] at ' + VERIFY_CFG.labelCountScale + ' m; need >= ' + minPos + '. ' +
        'Metrics on ~zero events are noise, not skill. Re-run on the whole country ' +
        '(or a fire-season anchor) before reading any number here.');
      statusLbl.style().set('color', '#a02020');
      names.forEach(function(name) {
        rowUi[name].auc.setValue(name + '  AUC = n/a (no events)');
        rowUi[name].met.setValue('   skipped');
        if (onResult) onResult(name, null);
      });
      print('[VERIFY] skipped: ' + nPos + ' fire pixels in window (< ' + minPos + ').');
      return;
    }
    statusLbl.setValue(nPos + ' fire pixels (FIRMS ' + VERIFY_CFG.labelCountScale +
      ' m) in the label window; sampling at ' + VERIFY_CFG.sampleScale +
      ' m. Computing metrics...');

    var summaries = [];
    names.forEach(function(name) {
      var p = ee.Image(surfaces[name]).rename('p').unmask(0).clamp(0, 1);

      // ---- stratified sample for AUC (base-rate free) ----
      var aucSamp = p.addBands(label).stratifiedSample({
        numPoints: VERIFY_CFG.aucPosN,
        classBand: 'label', region: aoi, scale: VERIFY_CFG.sampleScale,
        seed: 7, classValues: [0, 1],
        classPoints: [VERIFY_CFG.aucNegN, VERIFY_CFG.aucPosN],
        tileScale: VERIFY_CFG.tileScale, geometries: false
      });
      var pos = aucSamp.filter(ee.Filter.eq('label', 1));
      var neg = aucSamp.filter(ee.Filter.eq('label', 0));
      var nPosS = pos.size().max(1);
      var nNegS = neg.size().max(1);
      var rocPoints = ee.FeatureCollection(VERIFY_CFG.thresholds.map(function(thr) {
        var tpr = pos.filter(ee.Filter.gte('p', thr)).size().divide(nPosS);
        var fpr = neg.filter(ee.Filter.gte('p', thr)).size().divide(nNegS);
        return ee.Feature(null, {surface: name, thr: thr, tpr: tpr, fpr: fpr});
      }));

      // ---- uniform sample for Brier + ECE (true base rate) ----
      var uni = p.addBands(label).sample({
        region: aoi, scale: VERIFY_CFG.sampleScale,
        numPixels: VERIFY_CFG.brierN, seed: 11,
        tileScale: VERIFY_CFG.tileScale, geometries: false
      });
      var brier = uni.map(function(f) {
        var e = ee.Number(f.get('p')).subtract(ee.Number(f.get('label')));
        return f.set('sq', e.multiply(e));
      }).aggregate_mean('sq');
      var baseRate = uni.aggregate_mean('label');
      // v2.1: BSS is undefined at base rate 0 (the old code emitted -4e10).
      // Sentinel -9999 renders as 'n/a' client-side.
      var bsRef = ee.Number(baseRate).multiply(ee.Number(1).subtract(baseRate));
      var bss = ee.Number(ee.Algorithms.If(ee.Number(baseRate).gt(0),
        ee.Number(1).subtract(ee.Number(brier).divide(bsRef.max(1e-9))),
        -9999));

      // ECE over reliability bins.
      var B = VERIFY_CFG.eceBins;
      var withBin = uni.map(function(f) {
        var b = ee.Number(f.get('p')).multiply(B).floor().min(B - 1).max(0);
        return f.set('bin', b);
      });
      var N = withBin.size().max(1);
      var eceTerms = ee.List.sequence(0, B - 1).map(function(b) {
        var sub = withBin.filter(ee.Filter.eq('bin', b));
        var n = sub.size();
        var meanP = ee.Number(ee.Algorithms.If(n.gt(0), sub.aggregate_mean('p'), 0));
        var meanY = ee.Number(ee.Algorithms.If(n.gt(0), sub.aggregate_mean('label'), 0));
        return meanP.subtract(meanY).abs().multiply(ee.Number(n).divide(N));
      });
      var ece = ee.Number(ee.List(eceTerms).reduce(ee.Reducer.sum()));

      var summary = ee.Feature(null, {
        surface: name,
        brier: brier, bss_vs_climatology: bss,
        ece: ece, base_rate: baseRate,
        n_fire_pixels_window: nPos,
        anchor: ee.Date(anchorDate).format('YYYY-MM-dd'),
        horizon_days: horizonDays,
        framing: opts.hindcast === false ? 'concurrent-consistency' : 'hindcast-skill'
      });
      summaries.push(summary);

      // Fill the pre-created rows (order-stable).
      rocPoints.evaluate(function(fc, err2) {
        if (err2 || !fc) {
          rowUi[name].auc.setValue(name + '  AUC = error');
          print('[VERIFY] ROC error for ' + name + ':', err2);
          return;
        }
        var pts = fc.features.map(function(f) {
          return {fpr: f.properties.fpr, tpr: f.properties.tpr};
        });
        pts.push({fpr: 0, tpr: 0});
        pts.unshift({fpr: 1, tpr: 1});
        pts.sort(function(a, b) { return a.fpr - b.fpr; });
        var auc = 0;
        for (var i = 1; i < pts.length; i++) {
          auc += (pts[i].fpr - pts[i - 1].fpr) * (pts[i].tpr + pts[i - 1].tpr) / 2;
        }
        // v2.8: an AUC well BELOW 0.5 is not weakness, it is inverted signal:
        // the surface ranks the right pixels in the wrong order, and 1 - AUC
        // is the ranking power it would have if you flipped it. Say so.
        var invTxt = (auc < 0.42)
          ? '  <-- INVERTED (flipped AUC = ' + (1 - auc).toFixed(3) + ')'
          : '';
        rowUi[name].auc.setValue(name + '  AUC = ' + auc.toFixed(3) + invTxt);
        rowUi[name].auc.style().set('color',
          auc < 0.42 ? '#6a1b9a' :                       // purple = inverted
          auc > 0.8  ? '#1a7a1a' :
          auc > 0.65 ? '#a07a00' : '#a02020');
        if (auc < 0.42) {
          print('[VERIFY] ' + name + ' is INVERTED (AUC ' + auc.toFixed(3) +
                '). It ranks fire locations backwards, i.e. it carries ' +
                (1 - auc).toFixed(3) + ' of ranking power with the sign wrong. ' +
                'For a fire-HISTORY surface the leading explanation is ' +
                'short-interval reburn deficit: recently burned ground has ' +
                'already spent its fuel, so the next fires start elsewhere. ' +
                'Check the reburn_deficit surface: if it out-ranks the prior, ' +
                'that is the mechanism.');
        }
        if (onResult) onResult(name, auc);
      });

      summary.evaluate(function(f, err3) {
        if (err3 || !f) {
          rowUi[name].met.setValue('   metrics error');
          print('[VERIFY] summary error for ' + name + ':', err3);
          return;
        }
        var pr = f.properties;
        var bssTxt = (Number(pr.bss_vs_climatology) <= -9998)
          ? 'n/a' : Number(pr.bss_vs_climatology).toFixed(3);
        rowUi[name].met.setValue(
          '   Brier=' + Number(pr.brier).toFixed(4) +
          ' | BSS=' + bssTxt +
          ' | ECE=' + Number(pr.ece).toFixed(3) +
          ' | base=' + Number(pr.base_rate).toFixed(4));
      });
    });

    // v2.3: the CSV export is now OPT-IN. Queuing it forced a second full
    // evaluation of every surface and timed out on large AOIs (and the eager
    // print of the collection did it a third time). Pass {exportCsv: true}
    // when you actually want the longitudinal skill record on disk.
    if (opts.exportCsv === true) {
      Export.table.toDrive({
        collection: ee.FeatureCollection(summaries),
        description: 'capybara_verification_' + (opts.exportTag || 'run'),
        fileFormat: 'CSV'
      });
      print('[VERIFY] CSV export queued (see Tasks).');
    }
  });

  return null;
}

// ---- v2.5: MULTI-ANCHOR VERIFICATION --------------------------------
// buildSurfaces(anchorMillis) -> {name: ee.Image}. Runs the single-anchor
// verifier once per anchor and prints a mean +/- spread summary, so a
// reported AUC is an estimate with an error bar rather than one day's luck.
// ---- v2.5/v2.9: MULTI-ANCHOR VERIFICATION ---------------------------
// buildSurfaces(anchorMillis) -> {name: ee.Image}.
//
// v2.9 REWRITE. The v2.5 version fired every anchor x every surface as
// concurrent evaluate() calls: 4 anchors x 5 surfaces = 20 deep graphs
// competing for the same memory and time budget. Most of them lost. That is
// why n came back as 1/4 or 2/4 with DIFFERENT n per surface -- which was the
// tell, because the event gate applies to all surfaces of an anchor equally,
// so a per-surface n could only mean per-surface COMPUTE FAILURE.
//
// Three changes:
//   1. SEQUENTIAL. One anchor at a time; the next starts only when the
//      previous returns. Nothing competes with anything.
//   2. ONE evaluate PER ANCHOR. All surfaces' ROC points (and the event
//      count) travel in a single FeatureCollection, so an anchor costs one
//      round trip instead of two per surface.
//   3. GATE vs ERROR are reported separately. "No fires in the window" and
//      "the computation died" are different facts and were being collapsed
//      into the same missing n.
function verifyMultiAnchor(buildSurfaces, aoi, anchorsMs, horizonDays, opts) {
  opts = opts || {};
  var minPos = (opts.minPos !== undefined) ? opts.minPos : 20;
  var labelFilter = opts.labelFilter || 'all';
  var labelSource = opts.labelSource || 'firms';   // v3.9

  // v4.3 SCALE MATCHING. The label's resolution must match the PHENOMENON, not
  // the model's display grid. The median Bogota wildfire is 1.72 ha, roughly
  // 130 m across. Sampled on the 2 km grid we use for FIRMS, such a fire either
  // disappears entirely or inflates an entire 2 km cell to "burned": both are
  // fatal, and the second is worse because it looks like data.
  // FIRMS is a ~1 km product and 2 km sampling suits it. UAECOB polygons are
  // 1:2000 and need 100 m. One 100 m pixel is exactly 1 ha, so the positive
  // pixel count is, conveniently, the burned hectares.
  var isGround = (labelSource === 'uaecob');
  var SAMPLE_SCALE = isGround ? 100 : VERIFY_CFG.sampleScale;
  var COUNT_SCALE  = isGround ? 100 : VERIFY_CFG.labelCountScale;
  var POS_N        = isGround ? 250 : VERIFY_CFG.aucPosN;
  var NEG_N        = isGround ? 250 : VERIFY_CFG.aucNegN;
  // v3.2: capture the run token. If the user hits Run again, this whole chain
  // aborts instead of drawing onto the new run's map.
  var myRun = CAPY_RUN_ID;
  function stale() { return myRun !== CAPY_RUN_ID; }

  if (anchorsMs.length === 1) {
    return verifyRiskSurfaces(buildSurfaces(anchorsMs[0]), aoi,
      ee.Date(anchorsMs[0]), horizonDays, opts);
  }

  var panel = ui.Panel({style: {position: 'bottom-right', padding: '8px', width: '490px'}});
  panel.add(ui.Label('Verification: ' + anchorsMs.length + ' anchors, mean AUC +/- spread',
    {fontSize: '13px', fontWeight: 'bold'}));
  panel.add(ui.Label('Independent ' + horizonDays + '-day label windows. Every surface ' +
    'built as of its own anchor. Anchors run one at a time.',
    {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
  var statusLbl = ui.Label('Anchor 1 of ' + anchorsMs.length + '...',
    {fontSize: '11px', color: '#999'});
  panel.add(statusLbl);
  Map.add(panel);

  var agg = {};        // name -> [auc, ...]
  var rows = {};       // name -> ui.Label
  var nGated = 0, nFailed = 0, nOk = 0;
  var idx = 0;
  var retried = false;
  var capAgg = {};      // v5.0: capture-at-top-band, per surface
  var aoiKm2 = 0;
  aoi.area(1e4).divide(1e6).evaluate(function(a){ aoiKm2 = a || 0; });
  var tempPairs = [];   // v3.4: {danger, fires} per scored anchor

  // Spearman rank correlation, client-side (small n).
  function spearman(xs, ys) {
    function ranks(a) {
      var idxs = a.map(function(v, i){ return i; });
      idxs.sort(function(i, j){ return a[i] - a[j]; });
      var r = []; for (var k = 0; k < idxs.length; k++) r[idxs[k]] = k + 1;
      return r;
    }
    var rx = ranks(xs), ry = ranks(ys), n = xs.length, d2 = 0;
    for (var i = 0; i < n; i++) { var d = rx[i] - ry[i]; d2 += d * d; }
    return 1 - (6 * d2) / (n * (n * n - 1));
  }

  function renderAgg() {
    Object.keys(agg).forEach(function(name) {
      var a = agg[name];
      if (!a.length) return;
      var mean = 0, i;
      for (i = 0; i < a.length; i++) mean += a[i];
      mean = mean / a.length;
      var sd = 0;
      for (i = 0; i < a.length; i++) sd += (a[i] - mean) * (a[i] - mean);
      sd = a.length > 1 ? Math.sqrt(sd / (a.length - 1)) : 0;

      var straddles = (a.length > 1) && ((mean - sd) < 0.5) && ((mean + sd) > 0.5);
      var txt = name + '  AUC = ' + mean.toFixed(3) +
        (a.length > 1 ? ' +/- ' + sd.toFixed(3) : '') +
        '  (n=' + a.length + '/' + anchorsMs.length + ')' +
        (mean < 0.42 ? '  <-- INVERTED (flipped = ' + (1 - mean).toFixed(3) + ')' : '') +
        (straddles ? '  [straddles 0.5: NOT distinguishable from chance]' : '');

      if (!rows[name]) {
        rows[name] = ui.Label(txt, {fontSize: '12px', fontWeight: 'bold'});
        panel.add(rows[name]);
      } else {
        rows[name].setValue(txt);
      }
      rows[name].style().set('color',
        straddles   ? '#777777' :
        mean < 0.42 ? '#6a1b9a' :
        mean > 0.8  ? '#1a7a1a' :
        mean > 0.65 ? '#a07a00' : '#a02020');
    });
  }

  function finish() {
    // v5.0: THE OPERATIONAL PANEL. AUC is the academic number. Capture is the
    // one a fire chief can act on, and the one that would have caught the
    // urban-core bands automatically instead of requiring a human to look at
    // the map and frown.
    ui.util.setTimeout(function() {
      var rows = Object.keys(capAgg).filter(function(k) {
        return capAgg[k].c5.length > 0; });
      if (!rows.length) return;
      function mean(a){ var s=0; a.forEach(function(v){s+=v;}); return s/a.length; }
      var cp = ui.Panel({style: {position: 'bottom-right', padding: '9px',
                                 width: '470px'}});
      cp.add(ui.Label('THE VERDICT: if the brigade patrolled the top of this ' +
        'map, what would they catch?',
        {fontSize: '14px', fontWeight: 'bold', color: '#1a4d8f'}));
      cp.add(ui.Label(
        'READ THIS PANEL BEFORE THE AUC PANEL. They disagree, and this one is ' +
        'right. In this district the ignition surface scored the BEST AUC ' +
        '(0.712) and captures 1% of the burned hectares in its top 5%: worse ' +
        'than random. The recurrence prior scores an AUC near chance (0.548) ' +
        'and captures 64%. AUC is dominated by ties among the empty pixels and ' +
        'is blind to the top of the map, which is the only part anyone patrols.',
        {fontSize: '10px', color: '#1a4d8f', margin: '2px 0 6px 0'}));
      cp.add(ui.Label(
        'Share of the hectares that ACTUALLY BURNED which fall inside the top ' +
        '5% / 10% of each surface. This is the number that decides whether a ' +
        'map is worth anything, and it is NOT AUC: a surface can rank well on ' +
        'average and still put its top percentile where nothing can burn. ' +
        'Random patrolling catches 5% and 10%. Anything at or below that is ' +
        'worthless no matter how good its AUC looks.',
        {fontSize: '10px', color: '#777', margin: '0 0 6px 0'}));
      rows.map(function(k) {
        return {k: k, c5: mean(capAgg[k].c5), c10: mean(capAgg[k].c10)};
      }).sort(function(a, b) { return b.c5 - a.c5; })
        .forEach(function(r) {
          var good = r.c5 > 20, bad = r.c5 <= 5;
          cp.add(ui.Label(
            r.k + ': top 5% catches ' + r.c5.toFixed(0) + '% of burned ha' +
            '  |  top 10% catches ' + r.c10.toFixed(0) + '%' +
            (bad ? '   <-- NO BETTER THAN RANDOM' : (good ? '   <-- useful' : '')),
            {fontSize: '11px', margin: '1px 0',
             fontWeight: (good || bad) ? 'bold' : 'normal',
             color: bad ? '#a02020' : (good ? '#1a7a1a' : '#555')}));
        });
      Map.add(cp);
      print('[CAPTURE] top-5% capture, by surface (random = 5%):',
        rows.map(function(k) {
          return k + '=' + mean(capAgg[k].c5).toFixed(0) + '%'; }).join(' | '));

      // v5.8: END OF COMPUTATIONS. The capture panel is the last thing a run
      // produces, so this is the honest place to say "done" and name what is
      // now on the map.
      var doneP = ui.Panel({style: {position: 'top-center', padding: '10px',
        backgroundColor: 'rgba(232,245,233,0.97)', border: '2px solid #1a7a1a',
        width: '520px'}});
      doneP.add(ui.Label('END OF COMPUTATIONS',
        {fontSize: '14px', fontWeight: 'bold', color: '#1a7a1a', margin: '0'}));
      doneP.add(ui.Label(
        'All anchors, panels and layers are final. Three products are on the map:',
        {fontSize: '11px', color: '#33691e', margin: '4px 0 2px 0'}));
      doneP.add(ui.Label(
        '1. PRIORITY BANDS: fire recurrence, ranked within this area. The ' +
        'deliverable. Its top 5% held 61% of the hectares that actually burned.',
        {fontSize: '10.5px', color: '#33691e', margin: '1px 0'}));
      doneP.add(ui.Label(
        '2. POSTERIOR: the fused model belief (structural x conditions). Read ' +
        'the shape, not the numbers.',
        {fontSize: '10.5px', color: '#33691e', margin: '1px 0'}));
      doneP.add(ui.Label(
        '3. STRUCTURAL / CONDITIONS: layer A is where fire recurs; layer B is ' +
        'the district-wide dial (uniform by construction: a number, not a map).',
        {fontSize: '10.5px', color: '#33691e', margin: '1px 0'}));
      doneP.add(ui.Label(
        'Verification and capture panels are bottom-right. Read capture first.',
        {fontSize: '10px', color: '#558b2f', margin: '4px 0 0 0'}));
      Map.add(doneP);
      print('=== END OF COMPUTATIONS === products: 1. priority bands ' +
            '(recurrence, the deliverable) | 2. posterior (shape only) | ' +
            '3. structural A + conditions dial B.');
    }, 6000);

    // v3.11: the all-inverted alarm.
    // v4.4: count independent FAMILIES, not surfaces. The v3.11 alarm fired on
    // Bogota's posterior_asof + weather_only_asof + reburn_deficit, and called
    // it a label bug. It was not: posterior_asof CONTAINS weather_only_asof
    // (same absolute-weather term, same elevation confound as Portugal), and
    // reburn_deficit is built from the FIRMS record we have now MEASURED to be
    // blind here (2 of 234 fires detected). That is one real inversion and one
    // dead input, not three independent surfaces pointing the wrong way.
    var FAMILY = {
      posterior_asof: 'absolute_weather', weather_only_asof: 'absolute_weather',
      posterior_anom: 'anomaly',          weather_anom_asof: 'anomaly',
      prior_asof: 'history',              legacy_asof: 'history',
      reburn_deficit: 'satellite_burn',   ignition_pressure: 'ignition',
      ignition_x_fuel: 'ignition',        ml_rf_ground: 'ml'
    };
    // v5.8: families whose inversion is DIAGNOSED and EXPECTED here. The
    // absolute-weather family inverts because an absolute fire-weather index
    // ranks elevation (measured in Portugal); the satellite-burn family is
    // built from a record we measured at 2 of 234 fires. Counting them toward
    // a "label bug" alarm makes the alarm fire on every clean Bogota run, and
    // an alarm that cries wolf weekly is worse than no alarm.
    var KNOWN_INVERTED = {absolute_weather: true, satellite_burn: true};
    var means = [], invFam = {};
    Object.keys(agg).forEach(function(name) {
      var a = agg[name];
      if (!a.length) return;
      var m = 0; a.forEach(function(v){ m += v; }); m = m / a.length;
      means.push({name: name, mean: m});
      if (m < 0.42) {
        var fam = FAMILY[name] || name;
        if (!KNOWN_INVERTED[fam]) invFam[fam] = true;
      }
    });
    var invCount = Object.keys(invFam).length;
    if (invCount >= 3) {
      var alarm = ui.Panel({style: {
        position: 'top-center', padding: '10px', width: '600px',
        backgroundColor: 'rgba(243,229,245,0.98)', border: '2px solid #6a1b9a'
      }});
      alarm.add(ui.Label('LABEL FAILURE, NOT MODEL FAILURE',
        {fontSize: '13px', fontWeight: 'bold', color: '#6a1b9a', margin: '0'}));
      alarm.add(ui.Label(
        invCount + ' surfaces inverted simultaneously. Fuel load, weather ' +
        'anomaly, fire history and road density share almost no inputs, so they ' +
        'cannot all be wrong in the same direction at the same time by ' +
        'coincidence. The only thing they share is the LABEL. Whatever the ' +
        'labels are marking, it sits where fuel is absent, where people are ' +
        'absent and where fire has never been recorded: that is bare ground, ' +
        'water, rock or cloud shadow, not fire. Turn on the "Verification ' +
        'labels" layer and look at where they fall before reading a single ' +
        'number in this panel.',
        {fontSize: '10.5px', color: '#4a148c', margin: '4px 0 0 0'}));
      Map.add(alarm);
      print('[VERIFY] ALARM: ' + invCount + ' surfaces inverted together. ' +
            'This is a label bug. Inspect the label layer.');
    }

    var msg = nOk + ' anchor(s) scored';
    if (nGated)  msg += ', ' + nGated + ' skipped (too few fires in window)';
    if (nFailed) msg += ', ' + nFailed + ' FAILED to compute';
    statusLbl.setValue(msg + '.');
    statusLbl.style().set('color', nFailed ? '#a02020' : '#555');

    // v3.4: TEMPORAL skill of the danger scalar. Weather is a WHEN signal, so
    // score it in time, not space: across the scored anchors, does the AOI-
    // mean weather anomaly correlate with how much fire each window actually
    // had? Positive rank correlation = the scalar knows which windows are
    // dangerous, which is the thing a map-AUC can never show.
    if (tempPairs.length >= 3) {
      var xs = tempPairs.map(function(p){ return p.danger; });
      var ys = tempPairs.map(function(p){ return p.fires; });
      var rho = spearman(xs, ys);
      panel.add(ui.Label(
        'TEMPORAL danger skill: Spearman(danger, fire count) = ' +
        rho.toFixed(2) + ' over ' + tempPairs.length + ' windows',
        {fontSize: '11px', fontWeight: 'bold',
         color: rho > 0.4 ? '#1a7a1a' : (rho > 0 ? '#a07a00' : '#a02020')}));
      panel.add(ui.Label(
        'This is weather doing the job it CAN do (saying which windows are ' +
        'dangerous). Positive = the scalar tracks fire activity in time. ' +
        'The spatial weather AUC above is a different, harder-to-pass test.',
        {fontSize: '10px', color: '#777', margin: '0 0 0 0'}));
      print('[VERIFY] TEMPORAL danger Spearman = ' + rho.toFixed(3) +
            ' (n=' + tempPairs.length + ' windows).');
    }
    if (nOk === 0) {
      // v3.8: say it on the MAP, not just in the console. Shipping an
      // unverifiable risk surface to a policy audience without telling them it
      // is unverifiable is the exact failure this whole harness exists to
      // prevent. The map may still be useful; it is simply not evidence.
      var banner = ui.Panel({style: {
        position: 'top-center', padding: '10px', width: '560px',
        backgroundColor: 'rgba(255,235,235,0.97)', border: '2px solid #a02020'
      }});
      banner.add(ui.Label('THIS MAP HAS NOT BEEN VERIFIED IN THIS AREA',
        {fontSize: '13px', fontWeight: 'bold', color: '#a02020', margin: '0'}));
      banner.add(ui.Label(
        'Every test window was rejected for containing too few recorded fires. ' +
        'That is not a statement about the model: it means no evidence about ' +
        'the model is obtainable here with satellite fire detection, because ' +
        'the fires in this landscape are smaller and briefer than the sensor ' +
        'can see. Treat the surface as a hypothesis, not a forecast. To obtain ' +
        'evidence: widen the area, lengthen the horizon, or supply local ' +
        'incident records (IDEAM, Bomberos, CAR) as labels instead of FIRMS.',
        {fontSize: '10.5px', color: '#5a1a1a', margin: '4px 0 0 0'}));
      Map.add(banner);
      print('[VERIFY] NOT VERIFIABLE in this AOI: 0 anchors scored.');
    } else if (nOk < 2) {
      panel.add(ui.Label(
        'WARNING: fewer than 2 anchors scored. These numbers are a point ' +
        'estimate with no error bar. Do not draw conclusions from them.',
        {fontSize: '10px', color: '#a02020', margin: '4px 0 0 0'}));
    }
    print('[VERIFY] anchors scored=' + nOk + ' gated=' + nGated + ' failed=' + nFailed);
  }

  function runNext() {
    if (stale()) { print('[VERIFY] aborted: superseded by a newer run.'); return; }
    if (idx >= anchorsMs.length) { finish(); return; }
    var ms = anchorsMs[idx];
    var anchorNo = idx + 1;
    idx++;
    statusLbl.setValue('Anchor ' + anchorNo + ' of ' + anchorsMs.length +
      ' (' + new Date(ms).toISOString().slice(0, 10) + ')...');

    var surfaces = buildSurfaces(ms);
    var names = Object.keys(surfaces);

    // v4.9: a surface with zero spatial variance scores EXACTLY 0.500 +/- 0.000
    // and is indistinguishable, in the panel, from a surface that is merely
    // useless. They are very different diagnoses. Measure the spread directly
    // instead of inferring it from an AUC.
    if (anchorNo === 1) {
      names.forEach(function(nm) {
        ee.Image(surfaces[nm]).reduceRegion({
          reducer: ee.Reducer.stdDev(), geometry: aoi,
          scale: Math.max(SAMPLE_SCALE, 500), maxPixels: 1e13,
          bestEffort: true, tileScale: 16
        }).evaluate(function(d, e) {
          if (e || !d) return;
          var sd = d[Object.keys(d)[0]];
          if (sd !== null && sd < 0.001) {
            print('[VERIFY] SURFACE IS CONSTANT: ' + nm + ' has spatial sd = ' +
                  Number(sd).toExponential(2) + '. It carries NO information. ' +
                  'Its AUC of 0.500 is arithmetic, not evidence, and it should ' +
                  'be read as "this layer does not exist here", not as "this ' +
                  'layer is no better than chance".');
          }
        });
      });
    }
    var label = wfLabelAfter(ee.Date(ms), aoi, horizonDays, labelFilter, labelSource);

    // v3.11: put the FIRST anchor's labels on the map, and audit what land
    // cover they actually fall on. If the "fires" sit on barren, water or
    // snow, the label is not fire and no AUC computed from it means anything.
    if (anchorNo === 1) {
      Map.addLayer(label.selfMask(), {palette: ['00e5ff']},
        'VERIFICATION LABELS (what the model is graded against) - anchor 1',
        true, 0.9);
      var lcAudit = v2Landcover(2023, aoi);
      var lcHist = lcAudit.updateMask(label).reduceRegion({
        reducer: ee.Reducer.frequencyHistogram(), geometry: aoi,
        // v4.4: match the label's own scale. At 500 m a 1.7 ha ground-truth
        // polygon vanishes, which is why the audit reported "no labelled
        // pixels" on a run that had 122 of them.
        scale: (labelSource === 'uaecob') ? 100 : 500,
        maxPixels: 1e13, bestEffort: true, tileScale: 16
      });
      lcHist.evaluate(function(h, e3) {
        if (e3 || !h) { print('[LABEL AUDIT] failed: ' + e3); return; }
        var d = h.LC_Type1 || h[Object.keys(h)[0]] || {};
        var total = 0;
        Object.keys(d).forEach(function(k){ total += d[k]; });
        if (!total) { print('[LABEL AUDIT] no labelled pixels.'); return; }
        // MODIS IGBP classes.
        var NAMES = {1:'evergreen needleleaf',2:'evergreen broadleaf',
          3:'decid needleleaf',4:'decid broadleaf',5:'mixed forest',
          6:'closed shrub',7:'open shrub',8:'woody savanna',9:'savanna',
          10:'grassland',11:'wetland',12:'CROPLAND',13:'URBAN',
          14:'cropland mosaic',15:'SNOW/ICE',16:'BARREN',17:'WATER'};
        var rows = Object.keys(d).map(function(k){
          return {k: k, n: d[k], pct: 100 * d[k] / total};
        }).sort(function(a,b){ return b.n - a.n; }).slice(0, 6);
        var txt = rows.map(function(r){
          return (NAMES[parseInt(r.k,10)] || ('class ' + r.k)) +
                 ' ' + r.pct.toFixed(0) + '%';
        }).join(' | ');
        print('[LABEL AUDIT] the labels fall on: ' + txt);
        var bad = 0;
        rows.forEach(function(r){
          var c = parseInt(r.k, 10);
          if (c === 15 || c === 16 || c === 17 || c === 13) bad += r.pct;
        });
        if (bad > 25) {
          print('[LABEL AUDIT] WARNING: ' + bad.toFixed(0) + '% of the labels ' +
                'sit on barren, water, snow or urban land. Those do not burn. ' +
                'The dNBR detector is picking up shadow, rock or water, not ' +
                'fire, and every AUC in this run is meaningless.');
        }
      });
    }

    // v3.4: AOI-mean weather danger for THIS anchor, evaluated alongside the
    // event count so the temporal test costs no extra round trip.
    var dangerNum = wfTemporalDangerAsOf(ee.Date(ms), aoi,
      {statsScale: Math.max(VERIFY_CFG.sampleScale, 10000)});

    // Event count for this anchor, at the FIRMS native grid.
    // v3.9: scar labels live at 100 m, FIRMS labels at 1 km. Count each on
    // its own grid or the gate compares apples to hectares.
    var cScale = (labelSource === 's2_scars') ? 100 : COUNT_SCALE;
    var cnt = label.selfMask().reduceRegion({
      reducer: ee.Reducer.count(), geometry: aoi,
      scale: cScale, maxPixels: 1e13, bestEffort: true, tileScale: 16
    }).values().get(0);
    var nPos = ee.Number(ee.Algorithms.If(cnt, cnt, 0));

    // All surfaces' ROC points in ONE collection -> ONE evaluate per anchor.
    // v3.4: carry the danger scalar + event count as a header feature so the
    // temporal test reads them from the same evaluate.
    var feats = ee.FeatureCollection([
      ee.Feature(null, {surface: '__meta__', thr: -1, n_pos: nPos,
                        danger: dangerNum, tpr: 0, fpr: 0})
    ]);
    names.forEach(function(name) {
      var p = ee.Image(surfaces[name]).rename('p').unmask(0).clamp(0, 1);
      // v5.0 CAPTURE AT THE TOP BAND (see the note above the function).
      // Computed on the POPULATION, not on the stratified sample: the sample
      // is balanced by construction and would give a meaningless answer here.
      (function(surfName, surfImg) {
        var thr = surfImg.reduceRegion({
          reducer: ee.Reducer.percentile([90, 95]), geometry: aoi,
          scale: Math.max(SAMPLE_SCALE, 100), maxPixels: 1e13,
          bestEffort: true, tileScale: 16});
        var kk = thr.keys();
        var t90 = ee.Number(ee.Algorithms.If(thr.get(kk.get(0)),
          thr.get(kk.get(0)), 1));
        var t95 = ee.Number(ee.Algorithms.If(thr.get(kk.get(1)),
          thr.get(kk.get(1)), 1));
        var labA = ee.Image(label).rename('lab');
        var totals = labA.addBands(
          labA.multiply(surfImg.gte(ee.Image.constant(t90))).rename('in10'))
          .addBands(
          labA.multiply(surfImg.gte(ee.Image.constant(t95))).rename('in05'))
          .reduceRegion({
            reducer: ee.Reducer.sum(), geometry: aoi,
            scale: Math.max(SAMPLE_SCALE, 100), maxPixels: 1e13,
            bestEffort: true, tileScale: 16});
        totals.evaluate(function(d, e) {
          if (e || !d || !d.lab) return;
          if (!capAgg[surfName]) capAgg[surfName] = {c5: [], c10: []};
          capAgg[surfName].c5.push(100 * (d.in05 || 0) / d.lab);
          capAgg[surfName].c10.push(100 * (d.in10 || 0) / d.lab);
        });
      })(name, p);

      var samp = p.addBands(label).stratifiedSample({
        numPoints: POS_N,
        classBand: 'label', region: aoi,
        scale: VERIFY_CFG._retryScale || SAMPLE_SCALE,
        seed: 7, classValues: [0, 1],
        classPoints: [NEG_N, POS_N],
        tileScale: VERIFY_CFG.tileScale, geometries: false
      });
      var pos = samp.filter(ee.Filter.eq('label', 1));
      var neg = samp.filter(ee.Filter.eq('label', 0));
      var nP = pos.size().max(1), nN = neg.size().max(1);
      var roc = ee.FeatureCollection(VERIFY_CFG.thresholds.map(function(thr) {
        return ee.Feature(null, {
          surface: name, thr: thr, n_pos: nPos,
          tpr: pos.filter(ee.Filter.gte('p', thr)).size().divide(nP),
          fpr: neg.filter(ee.Filter.gte('p', thr)).size().divide(nN)
        });
      }));
      feats = feats.merge(roc);
    });

    feats.evaluate(function(fc, err) {
      if (stale()) return;
      if (err || !fc || !fc.features || !fc.features.length) {
        // v3.2: one retry at a coarser sampling scale before giving up. Most
        // failures are budget, not logic, and a 2x coarser draw usually clears
        // them. Bogota lost 4 of 8 anchors this way.
        if (!retried) {
          retried = true;
          print('[VERIFY] anchor ' + anchorNo + ' failed (' + err +
                '); retrying once at ' + (VERIFY_CFG.sampleScale * 2) + ' m.');
          idx--;                       // re-run this same anchor
          VERIFY_CFG._retryScale = VERIFY_CFG.sampleScale * 2;
          runNext();
          VERIFY_CFG._retryScale = null;
          return;
        }
        retried = false;
        nFailed++;
        print('[VERIFY] anchor ' + anchorNo + ' FAILED to compute: ' + err);
        renderAgg(); runNext(); return;
      }
      retried = false;
      // v3.4: pull the meta row (danger + events), then drop it from ROC.
      var metaF = null;
      fc.features.forEach(function(f){ if (f.properties.surface === '__meta__') metaF = f.properties; });
      var events = metaF ? (metaF.n_pos || 0) : (fc.features[0].properties.n_pos || 0);

      // v3.10 PLAUSIBILITY CHECK. Scar labels reported 61,000 to 113,000
      // pixels at 100 m in a 19,866 km2 AOI: 3 to 6 per cent of the Sabana
      // burning EVERY dry season, when FIRMS sees tens of pixels. That is not
      // fire, it is the agricultural calendar. A label that implausible makes
      // every AUC below it meaningless, so refuse rather than report.
      // v4.3: ground-truth labels are not a detection product, so the
      // plausibility check does not apply to them. A hectare is a hectare.
      if (labelSource === 's2_scars' && aoiKm2 > 0) {
        var burnedKm2 = events * 0.01;                 // 100 m pixels -> km2
        var burnedPct = 100 * burnedKm2 / aoiKm2;
        if (burnedPct > 2.0) {
          nFailed++;
          print('[VERIFY] anchor ' + anchorNo + ' REJECTED: the scar labels ' +
                'claim ' + burnedPct.toFixed(1) + '% of the AOI burned this ' +
                'season (' + Math.round(burnedKm2).toLocaleString() + ' km2). ' +
                'That is not plausible. dNBR is picking up harvest, ploughing ' +
                'and pasture senescence, which drop NBR exactly like a burn ' +
                'does in a two-date comparison. Raise the dNBR threshold, or ' +
                'restrict the label to protected areas / natural vegetation ' +
                'so that cropland cannot contribute.');
          renderAgg(); runNext(); return;
        }
        print('[VERIFY] anchor ' + anchorNo + ' scar labels: ' +
              burnedPct.toFixed(2) + '% of AOI (' +
              Math.round(burnedKm2).toLocaleString() + ' km2). Plausible.');
      }

      if (events < minPos) {
        nGated++;
        print('[VERIFY] anchor ' + anchorNo + ' (' +
              new Date(ms).toISOString().slice(0, 10) + ') skipped: only ' +
              events + ' fire pixels in the window (need >= ' + minPos +
              '). That window was a quiet season, not a broken run.');
        renderAgg(); runNext(); return;
      }
      // Integrate ROC per surface (trapezoid).
      var bySurface = {};
      fc.features.forEach(function(f) {
        var s = f.properties.surface;
        if (s === '__meta__') return;   // v3.4: not a scored surface
        if (!bySurface[s]) bySurface[s] = [];
        bySurface[s].push({fpr: f.properties.fpr, tpr: f.properties.tpr});
      });
      Object.keys(bySurface).forEach(function(s) {
        var pts = bySurface[s];
        pts.push({fpr: 0, tpr: 0});
        pts.unshift({fpr: 1, tpr: 1});
        pts.sort(function(a, b) { return a.fpr - b.fpr; });
        var auc = 0;
        for (var i = 1; i < pts.length; i++) {
          auc += (pts[i].fpr - pts[i - 1].fpr) * (pts[i].tpr + pts[i - 1].tpr) / 2;
        }
        if (!agg[s]) agg[s] = [];
        if (isFinite(auc)) agg[s].push(auc);
      });
      nOk++;
      if (metaF && isFinite(metaF.danger)) {
        tempPairs.push({danger: metaF.danger, fires: events});
      }
      print('[VERIFY] anchor ' + anchorNo + ' (' +
            new Date(ms).toISOString().slice(0, 10) + ') scored: ' +
            events + ' fire pixels | danger=' +
            (metaF && isFinite(metaF.danger) ? metaF.danger.toFixed(3) : 'na') + '.');
      renderAgg(); runNext();
    });
  }

  runNext();
  return null;
}

// ES5 shallow merge (GEE has no Object.assign).
function objAssign(base, extra) {
  var out = {};
  Object.keys(base || {}).forEach(function(k) { out[k] = base[k]; });
  Object.keys(extra || {}).forEach(function(k) { out[k] = extra[k]; });
  return out;
}

// ---- v2.5: BASE-RATE RECALIBRATION ----------------------------------
// Every surface tested so far is grossly overconfident: ECE 0.4+ against a
// base rate of 0.005, i.e. the maps say "40% chance" where the observed
// frequency is half a percent. Rankings are unaffected (which is why AUC is
// the metric to trust), but the exposure panel multiplies population by
// these probabilities, so its ABSOLUTE numbers are inflated by roughly the
// same factor.
//
// This applies a monotone logit shift so the surface's mean equals a target
// base rate. Monotone => AUC, priority bands and every ranking are unchanged;
// only the probability scale moves. It is a first-order fix (a true isotonic
// fit needs per-bin observed frequencies), but it turns "40%" into something
// that at least integrates to the right total.
function recalibrateToBaseRate(riskImg, aoi, targetBase, opts) {
  opts = opts || {};
  var scale = opts.scale || 5000;
  var eps = 1e-3;
  var p = riskImg.clamp(eps, 1 - eps);
  var meanP = ee.Number(p.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: aoi, scale: scale,
    maxPixels: 1e13, bestEffort: true, tileScale: 16
  }).values().get(0)).max(eps).min(1 - eps);
  var b = ee.Number(targetBase).max(eps).min(1 - eps);
  // shift = logit(target) - logit(mean)
  var shift = b.divide(ee.Number(1).subtract(b)).log()
    .subtract(meanP.divide(ee.Number(1).subtract(meanP)).log());
  var logitP = p.divide(ee.Image(1).subtract(p)).log().add(ee.Image.constant(shift));
  return ee.Image(1).divide(ee.Image(1).add(logitP.multiply(-1).exp()))
    .rename('p_recal');
}

// Convenience: proper hindcast for the RF (train on anchors, apply at a
// held-out past date, score the following window). Call once per region
// to get the clean skill number before trusting the live map.
function hindcastFireRF(aoi, heldOutDate, opts) {
  opts = opts || {};
  var H = opts.horizonDays || RF_CFG.horizonDays;
  var out = trainAndApplyFireRF(aoi, {
    useEmbeddings: opts.useEmbeddings, applyDate: heldOutDate, horizonDays: H
  });
  return verifyRiskSurfaces({ml_rf_hindcast: out.p_ml}, aoi,
    ee.Date(heldOutDate), H, {exportTag: 'hindcast', hindcast: true});
}

// ============================================================
// U6. FLOOD: ONSET-GATED MODE (your preferred behavior, formalized)
// ============================================================
// final = STATIC susceptibility x SHARP dynamic trigger.
// Susceptibility: JRC GSW occurrence (inundation-prone terrain) blended
//   with GloFAS 100-yr hazard depth (adds fluvial floodplain structure
//   beyond observed-water history; this is the piece of the Flood Hub
//   architecture that IS available inside GEE as a static layer).
// Trigger: precipitation z-score of the forecast window vs the ENSO-
//   matched baseline, passed through a steep sigmoid. Below onset the
//   map is dark; near onset it lights up exactly where susceptible.
// This preserves what you like about your flood model (silence until
// disaster is near) and sharpens WHERE it lights up.
function buildOnsetGatedFlood(aoi, accumulatedPrecip, baselinePrecip, opts) {
  opts = opts || {};
  var zOnset = (opts.zOnset !== undefined) ? opts.zOnset : 1.0;   // trigger center
  var zSteep = (opts.zSteep !== undefined) ? opts.zSteep : 3.0;   // trigger sharpness
  var wGsw = (opts.wGsw !== undefined) ? opts.wGsw : 0.5;
  var fineCrs = 'EPSG:4326';
  var fineScale = opts.fineScale || 750;

  // ---- static susceptibility ----
  var gswOcc = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence')
    .unmask(0).divide(100).clamp(0, 1);
  // Neighborhood max so floodplains adjacent to observed water count.
  var gswSusc = gswOcc.focal_max({radius: 1500, units: 'meters'})
    .rename('gsw_susc').clip(aoi);

  var glofas = ee.ImageCollection(V2_DATA.GLOFAS_HAZARD_IC).filterBounds(aoi);
  // Prefer the 100-yr return period if the property exists; else mosaic all.
  var glofas100 = glofas.filter(ee.Filter.eq('return_period', 100));
  var glofasImg = ee.Image(ee.Algorithms.If(glofas100.size().gt(0),
    glofas100.mosaic(), ee.Algorithms.If(glofas.size().gt(0),
      glofas.mosaic(), ee.Image.constant(0)))).select(0);
  // Depth (m) -> [0,1]: 2 m+ of 100-yr depth saturates susceptibility.
  var glofasSusc = glofasImg.unmask(0).unitScale(0, 2).clamp(0, 1)
    .rename('glofas_susc').clip(aoi);

  var susc = gswSusc.multiply(wGsw).add(glofasSusc.multiply(1 - wGsw))
    .rename('flood_susc');

  // ---- sharp dynamic trigger ----
  // z-score of forecast accumulation vs baseline. Requires a baseline STD;
  // approximate with 0.5 x baseline mean (CHIRPS interannual CV in the
  // tropics is ~0.3-0.6; overridable via opts.stdFrac).
  var stdFrac = (opts.stdFrac !== undefined) ? opts.stdFrac : 0.5;
  var bStd = baselinePrecip.multiply(stdFrac).max(1);
  var z = accumulatedPrecip.subtract(baselinePrecip).divide(bStd);
  var trigger = ee.Image(1).divide(
    ee.Image(1).add(z.subtract(zOnset).multiply(-zSteep).exp())
  ).rename('trigger');   // steep sigmoid: ~0 below onset, ~1 above

  var finalThreat = susc.multiply(trigger)
    .rename('final_threat')
    .reproject({crs: fineCrs, scale: fineScale});

  print('[ONSET-GATED FLOOD] final = susc(GSW ' + wGsw + ' + GloFAS100 ' +
    (1 - wGsw).toFixed(2) + ') x sigmoid(' + zSteep + ' x (z - ' + zOnset + ')). ' +
    'Dark until precip z-score approaches ' + zOnset + '.');

  return {final_threat: finalThreat, susceptibility: susc, trigger: trigger, z: z};
}

// ============================================================
// INTEGRATION SNIPPETS -- ALREADY APPLIED ABOVE (kept for reference)
// ============================================================
// Everything below is documentation of the edits that are ALREADY live in
// the runners above. Do not paste it again. Kept so a future maintainer can
// see exactly which lines in runWildfireModel / runFloodModel came from v2.
// ============================================================
// (A) Wildfire model-class dropdown: add
//   {label: 'ML - random forest (learned fusion, sharp)', value: 'ml_rf'}
// and inside runWildfireModel, before buildForecastHazard:
//
//   if (modelClass === 'ml_rf') {
//     var rfOut = trainAndApplyFireRF(aoi, {useEmbeddings: settings.useEmbeddingPriors});
//     var finalThreatFine = rfOut.p_ml
//       .reproject({crs: fineCrs, scale: fineScale}).rename('final_threat');
//     if (CFG.useFuelMask) finalThreatFine = finalThreatFine.multiply(fuelMask());
//     Map.addLayer(terrainShade(postDisplay(finalThreatFine).clip(aoi),
//       {min: 0, max: 1, palette: ['888888','ffe6b3','ff7a3d','cc0000']}, aoi),
//       {}, 'Wildfire ML risk [RF]', true, 0.75);
//     var prio = toPriorityBands(finalThreatFine, aoi, CFG.statsScale);
//     Map.addLayer(prio.select('top5').selfMask(), {palette: ['ff00ff']},
//       'Priority: top 5% pixels', false, 0.9);
//     // ...then reuse the existing exposure panel with finalThreatFine.
//   }
//
// (B) WN2 exceedance: in the WN2 branch, after wn2Forecast is final:
//
//   if (settings.wn2Exceedance) {
//     var exc = wn2HazardExceedance(wn2Forecast, aoi, {exceedPctl: 85});
//     finalizeHazard(ee.Image(exc.get('p_exceed')), 'WN2 P(exceed P85), ' +
//       wn2LeadDays + 'd');
//     Map.addLayer(ee.Image(exc.get('hz_std')).clip(aoi),
//       {min: 0, max: 0.2, palette: ['ffffff','9e9ac8','54278f']},
//       'WN2 ensemble spread (uncertainty)', false);
//   }
//
// (C) Embedding prior swap (both runners):
//   pFireEmb = embeddingRFPrior(firePoints, aoi, CFG.embSeed + 1,
//     CFG.embSignatureN, 'p_fire_emb');
//
// (D) Verification, end of runWildfireModel (after finalThreatFine exists):
//
//   verifyRiskSurfaces({
//     posterior: finalThreatFine,
//     legacy: legacyRiskFactor(),
//     weather_only: pLike,
//     climatology_prior: pFireDens
//   }, aoi, ee.Date(Date.now()).advance(-22, 'day'), 21,
//   {exportTag: countryName, hindcast: false});
//   // hindcast:false -> rows labeled concurrent-consistency. For the real
//   // skill number run once: hindcastFireRF(aoi, '2025-08-01');
//
// (E) Flood onset-gated: add modelClass 'onset_gated'; inside
//     buildForecastPrecip's callback:
//
//   if (modelClass === 'onset_gated') {
//     var og = buildOnsetGatedFlood(aoi, accumulatedPrecip, baselinePrecip,
//       {fineScale: fineScale, zOnset: 1.0, zSteep: 3.0});
//     finalThreatFine = og.final_threat;
//     Map.addLayer(og.susceptibility.clip(aoi),
//       {min: 0, max: 1, palette: ['ffffff','b3d9ff','0033cc']},
//       'Flood susceptibility (GSW + GloFAS100, static)', false);
//     Map.addLayer(og.trigger.clip(aoi),
//       {min: 0, max: 1, palette: ['ffffff','ffcc66','cc0000']},
//       'Onset trigger (precip z-score sigmoid)', false);
//   }
//
// (F) Dataset refresh, main script:
//   - every 'MODIS/006/MCD12Q1' -> v2Landcover(<year>, aoi)
//   - builtupBool -> v2BuiltupBool(aoi)
//   - flood risk3 nightlights -> v2Nightlights(aoi)  (DMSP-OLS ended 2013)
// ============================================================
