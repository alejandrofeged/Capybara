# Capybara TDA: where to cut a connected fuel bed

When fire occurrence cannot be predicted reliably (most ignitions are human, and small fires fall below satellite detection), this pipeline stops trying to predict where fire will start. It detects where the **necessary conditions** for fire co-occur today, combined by Liebig's law of the minimum, and then uses **topological data analysis** of the fuel bed to decide where an intervention breaks connectivity.

One method, three contrasting fire regimes:

| Region | Regime | Connected fuel components (Betti-0) | Reading |
|---|---|---|---|
| Colorado, Wet Mountains | fuel-limited | about 16 | a fragmented mosaic that does its own fragmenting |
| Bogotá, Cerros Orientales | mixed | 2 to 3 | a near-continuous Andean ridge |
| Portugal, Caramulo | flammability-limited | 1, with no holes | one continuous sheet; only moisture and ignition remain as levers |

## Contents

Everything lives in [`capybara-tda/`](capybara-tda/), with its own [detailed README](capybara-tda/README.md):

- **Stage 1, Google Earth Engine** ([`gee/`](capybara-tda/gee/)): exports the fuel, context, susceptibility and fire rasters for a region.
- **Stage 2, Python** ([`capybara_pipeline.py`](capybara-tda/capybara_pipeline.py)): receptivity, connected body and current-flow pinch points, persistent homology, Mapper, true bridges versus redundant throats, and distributed intervention points exported as KML. A Colab notebook is included.

The upstream risk model and its reporting protocol are in [capybara-ews](https://github.com/alejandrofeged/capybara-ews).

## License

MIT. Intervention-point outputs are published as FAIR Digital Objects under CC BY 4.0.
