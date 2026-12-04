/**
 * Build the bundled "countries map": Natural Earth 10m geometry (all island
 * nations) enriched with 21 country metrics, joined by ISO code. Most come from
 * the World Bank; cocoa-bean production comes from Our World in Data (FAO), and
 * capital-city population (for the "% of country" metric) from Wikidata.
 *
 * Run once (output is committed):  node scripts/build-countries.mjs
 * Writes:  public/data/countries-10m.geojson
 *
 * The output is intentionally clean — geometry + { name, iso_a2, continent }
 * plus exactly the 21 metric keys — so the generator's auto-weight dropdown
 * lists precisely those metrics and nothing junky.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, '../data/countries-10m.geojson');
// Auto-generated cache-bust token consumed by src/lib/host/areas.ts.
const VERSION_OUT = resolve(__dirname, '../../targets/src/countries-version.ts');

const NE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson';

// key = property name in the output. World Bank metrics carry a `code` (+ optional
// `fallback` alt code); non-WB metrics carry `source: 'owid'` and a CSV `url`.
const METRICS = [
  { key: 'population', code: 'SP.POP.TOTL' },
  { key: 'gdp_usd', code: 'NY.GDP.MKTP.CD' },
  { key: 'gdp_per_capita', code: 'NY.GDP.PCAP.CD' },
  { key: 'inflation_pct', code: 'FP.CPI.TOTL.ZG' },
  { key: 'unemployment_pct', code: 'SL.UEM.TOTL.ZS' },
  { key: 'pop_density', code: 'EN.POP.DNST' },
  { key: 'urban_pct', code: 'SP.URB.TOTL.IN.ZS' },
  { key: 'fertility_rate', code: 'SP.DYN.TFRT.IN' },
  { key: 'female_pct', code: 'SP.POP.TOTL.FE.ZS' },
  { key: 'life_expectancy', code: 'SP.DYN.LE00.IN' },
  { key: 'infant_mortality', code: 'SP.DYN.IMRT.IN' },
  { key: 'health_exp_pct', code: 'SH.XPD.CHEX.GD.ZS' },
  { key: 'co2_per_capita', code: 'EN.ATM.CO2E.PC', fallback: 'EN.GHG.CO2.PC.CE.AR5' },
  { key: 'forest_pct', code: 'AG.LND.FRST.ZS' },
  { key: 'internet_pct', code: 'IT.NET.USER.ZS' },
  { key: 'renewable_elec_pct', code: 'EG.ELC.RNEW.ZS' }, // renewable electricity output, % of total
  { key: 'renewable_energy_pct', code: 'EG.FEC.RNEW.ZS' }, // renewable energy consumption, % of final energy
  { key: 'agriculture_pct_gdp', code: 'NV.AGR.TOTL.ZS' }, // agriculture, forestry & fishing, % of GDP
  { key: 'agri_land_pct', code: 'AG.LND.AGRI.ZS' }, // agricultural land, % of land area
  // Chocolate: cocoa-bean production (tonnes). No World Bank indicator exists, so
  // we pull Our World in Data's FAO-derived grapher CSV, joined by ISO3 code.
  { key: 'cocoa_production', source: 'owid', url: 'https://ourworldindata.org/grapher/cocoa-bean-production.csv' },
];

// NE ADM0_A3 codes that differ from the World Bank ISO3.
const ISO3_OVERRIDE = { KOS: 'XKX', SDS: 'SSD' };

const validA2 = (s) => typeof s === 'string' && /^[A-Z]{2}$/.test(s);
const validA3 = (s) => typeof s === 'string' && /^[A-Z]{3}$/.test(s) && s !== '-99';

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'tpg-tools-build' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

/**
 * World Bank: each country's most-recent non-null value → Map(iso3 → number).
 * `mrv=8` pulls the last 8 years so laggy reporters (health, internet) still
 * resolve — `mrv=1` would only return the single latest year, which is sparse.
 */
async function fetchIndicator(code) {
  const url = `https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&per_page=20000&mrv=8`;
  const body = await fetchJson(url);
  const rows = Array.isArray(body) ? body[1] : null;
  const map = new Map();
  const year = new Map();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const iso3 = row.countryiso3code;
      if (!validA3(iso3) || row.value == null || !Number.isFinite(Number(row.value))) continue;
      const date = Number(row.date) || 0;
      if (!year.has(iso3) || date > year.get(iso3)) {
        year.set(iso3, date);
        map.set(iso3, Number(row.value));
      }
    }
  }
  return map;
}

/**
 * Our World in Data grapher CSV → Map(iso3 → most-recent value). Columns are
 * Entity,Code,Year,<value>; Code is the ISO3 for countries and OWID_* (filtered
 * out by validA3) for continent/income aggregates.
 */
async function fetchOwidCsv(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'tpg-tools-build' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const text = await r.text();
  const map = new Map();
  const year = new Map();
  for (const line of text.trim().split('\n').slice(1)) {
    const [, code, date, value] = line.split(',');
    if (!validA3(code) || value == null || value === '' || !Number.isFinite(Number(value))) continue;
    const y = Number(date) || 0;
    if (!year.has(code) || y > year.get(code)) {
      year.set(code, y);
      map.set(code, Number(value));
    }
  }
  return map;
}

/**
 * Wikidata → Map(iso3 → capital-city population). For each country (P298 = ISO3)
 * we take its capital (P36) and the largest reported population (P1082) — picking
 * the biggest figure when a city has several statements (years/metro vs proper).
 * Divided by total population later, this gives the "% of country" the way
 * en.wikipedia.org/wiki/List_of_national_capitals_by_population does.
 */
async function fetchCapitalPop() {
  const q = `SELECT ?iso3 (MAX(?pop) AS ?cap_pop) WHERE {
    ?c wdt:P298 ?iso3 . ?c wdt:P36 ?cap . ?cap wdt:P1082 ?pop .
  } GROUP BY ?iso3`;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`;
  const body = await fetchJson(url);
  const map = new Map();
  for (const row of body.results?.bindings ?? []) {
    const iso3 = row.iso3?.value;
    const pop = Number(row.cap_pop?.value);
    if (validA3(iso3) && Number.isFinite(pop) && pop > 0) map.set(iso3, pop);
  }
  return map;
}

/** Round a number to n significant-ish decimals to keep the file lean. */
const round = (v, d) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/** Recursively round coordinate arrays to 5 decimals (~1 m — visually lossless). */
function roundCoords(c) {
  if (typeof c[0] === 'number') return [round(c[0], 5), round(c[1], 5)];
  return c.map(roundCoords);
}

async function main() {
  console.log('Fetching Natural Earth 10m…');
  const ne = await fetchJson(NE_URL);
  console.log(`  ${ne.features.length} features`);

  console.log(`Fetching ${METRICS.length} country metrics…`);
  const maps = {};
  for (const m of METRICS) {
    let map;
    if (m.source === 'owid') {
      map = await fetchOwidCsv(m.url);
    } else {
      map = await fetchIndicator(m.code);
      if (map.size < 100 && m.fallback) {
        console.log(`  ${m.key}: ${m.code} thin (${map.size}), trying ${m.fallback}`);
        const alt = await fetchIndicator(m.fallback);
        if (alt.size > map.size) map = alt;
      }
    }
    maps[m.key] = map;
    console.log(`  ${m.key.padEnd(20)} ${map.size} countries`);
  }

  console.log('Fetching capital-city populations (Wikidata)…');
  const capitalPop = await fetchCapitalPop();
  console.log(`  ${'capital_pop_pct'.padEnd(20)} ${capitalPop.size} countries`);

  const unmatched = [];
  // capital_pop_pct is derived (capital pop ÷ total pop), not a fetched map.
  const coverage = Object.fromEntries([...METRICS.map((m) => m.key), 'capital_pop_pct'].map((k) => [k, 0]));

  const features = ne.features.map((f) => {
    const p = f.properties ?? {};
    const a2 = [p.ISO_A2_EH, p.ISO_A2].find(validA2) ?? '';
    const rawA3 = [p.ISO_A3_EH, p.ISO_A3, p.ADM0_A3].find(validA3) ?? '';
    const iso3 = ISO3_OVERRIDE[rawA3] ?? rawA3;

    const props = {
      name: p.NAME_LONG || p.NAME || p.ADMIN || 'Unknown',
      iso_a2: a2,
      continent: p.CONTINENT || '',
    };
    let hit = false;
    for (const m of METRICS) {
      const v = maps[m.key].get(iso3);
      if (v != null) {
        // Population/GDP/cocoa are large ints; rates get 3 decimals.
        const isInt = m.key === 'population' || m.key === 'gdp_usd' || m.key === 'cocoa_production';
        props[m.key] = isInt ? Math.round(v) : round(v, 3);
        coverage[m.key]++;
        hit = true;
      }
    }
    // Capital as % of country: capital-city population (Wikidata) ÷ total
    // population (World Bank). Clamp to 100 so metro figures or city-states
    // (capital ≈ whole country) can't overshoot.
    const cpop = capitalPop.get(iso3);
    const totalPop = maps.population.get(iso3);
    if (cpop != null && totalPop) {
      props.capital_pop_pct = round(Math.min((cpop / totalPop) * 100, 100), 3);
      coverage.capital_pop_pct++;
      hit = true;
    }
    if (!hit && iso3) unmatched.push(`${props.name} (${iso3})`);

    return { type: 'Feature', properties: props, geometry: { ...f.geometry, coordinates: roundCoords(f.geometry.coordinates) } };
  });

  const fc = { type: 'FeatureCollection', features };
  await mkdir(dirname(OUT), { recursive: true });
  const json = JSON.stringify(fc);
  await writeFile(OUT, json);

  // Cache-bust: emit a short content hash so the app fetches the file as
  // countries-10m.geojson?v=<hash>. A data rebuild changes the hash → a new
  // URL → the service worker's CacheFirst /data/ route fetches fresh instead
  // of serving a months-old cached copy.
  const hash = createHash('sha1').update(json).digest('hex').slice(0, 8);
  await writeFile(
    VERSION_OUT,
    `// AUTO-GENERATED by scripts/build-countries.mjs — do not edit by hand.\n` +
      `// Short content hash of public/data/countries-10m.geojson, appended as a\n` +
      `// ?v= query so a dataset rebuild busts the service worker's cached copy.\n` +
      `export const COUNTRIES_VERSION = '${hash}';\n`,
  );

  console.log('\nCoverage (of', features.length, 'features):');
  for (const k of Object.keys(coverage)) console.log(`  ${k.padEnd(20)} ${coverage[k]}`);
  console.log(`\nNo-metric features (${unmatched.length}):`, unmatched.slice(0, 25).join(', '));
  console.log(`\nWrote ${OUT} — ${(json.length / 1e6).toFixed(1)} MB (v=${hash})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
