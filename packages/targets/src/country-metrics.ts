/**
 * The 21 country metrics baked into the bundled countries map
 * (public/data/countries-10m.geojson, built by scripts/build-countries.mjs).
 *
 * Single source of truth for friendly labels + units, so the generator's
 * "Auto-weight by" dropdown shows "Life expectancy (years)" instead of the raw
 * property key. The `key`s must match the properties emitted by the build script.
 */

export type MetricTheme = 'Economy' | 'Demographics' | 'Health' | 'Environment' | 'Agriculture';

export interface CountryMetric {
  key: string;
  label: string;
  unit: string;
  theme: MetricTheme;
}

export const COUNTRY_METRICS: CountryMetric[] = [
  // Economy
  { key: 'gdp_usd', label: 'GDP', unit: 'US$', theme: 'Economy' },
  { key: 'gdp_per_capita', label: 'GDP per capita', unit: 'US$', theme: 'Economy' },
  { key: 'inflation_pct', label: 'Inflation', unit: '%', theme: 'Economy' },
  { key: 'unemployment_pct', label: 'Unemployment', unit: '%', theme: 'Economy' },
  // Demographics & gender
  { key: 'population', label: 'Population', unit: 'people', theme: 'Demographics' },
  { key: 'pop_density', label: 'Population density', unit: '/km²', theme: 'Demographics' },
  { key: 'urban_pct', label: 'Urban population', unit: '%', theme: 'Demographics' },
  { key: 'fertility_rate', label: 'Fertility rate', unit: 'births/woman', theme: 'Demographics' },
  { key: 'female_pct', label: 'Female population', unit: '%', theme: 'Demographics' },
  { key: 'capital_pop_pct', label: 'Capital city', unit: '% of country', theme: 'Demographics' },
  // Health & longevity
  { key: 'life_expectancy', label: 'Life expectancy', unit: 'years', theme: 'Health' },
  { key: 'infant_mortality', label: 'Infant mortality', unit: '/1,000 births', theme: 'Health' },
  { key: 'health_exp_pct', label: 'Health spending', unit: '% of GDP', theme: 'Health' },
  // Environment & connectivity
  { key: 'co2_per_capita', label: 'CO₂ per capita', unit: 't', theme: 'Environment' },
  { key: 'forest_pct', label: 'Forest area', unit: '% of land', theme: 'Environment' },
  { key: 'internet_pct', label: 'Internet users', unit: '%', theme: 'Environment' },
  { key: 'renewable_elec_pct', label: 'Renewable electricity', unit: '% of output', theme: 'Environment' },
  { key: 'renewable_energy_pct', label: 'Renewable energy use', unit: '% of final energy', theme: 'Environment' },
  // Agriculture & food
  { key: 'agriculture_pct_gdp', label: 'Agriculture', unit: '% of GDP', theme: 'Agriculture' },
  { key: 'agri_land_pct', label: 'Agricultural land', unit: '% of land', theme: 'Agriculture' },
  { key: 'cocoa_production', label: 'Cocoa production', unit: 'tonnes', theme: 'Agriculture' },
];

const BY_KEY = new Map(COUNTRY_METRICS.map((m) => [m.key, m]));

export const metricByKey = (key: string): CountryMetric | undefined => BY_KEY.get(key);

/** "Life expectancy (years)" for a known metric, else the raw key (custom GeoJSON). */
export function metricLabel(key: string): string {
  const m = BY_KEY.get(key);
  return m ? `${m.label} (${m.unit})` : key;
}
