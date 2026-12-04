/**
 * The host generator's country list, from OpenStreetMap (the same maps the
 * geocoder uses — scripts/build-geocoding.py): one area per country code, made
 * of its own territory and every disputed area it claims. The generator samples
 * inside the territories (exact borders, osm-sampling.ts) and checks land
 * against the coastline; each area's GeoJSON feature is its land, light (a few
 * km, no islets under 50 km²: the map draws all of them at once), for the host
 * map, the line rules and land areas, with the 21 metrics as properties. The
 * shapes never decide where a target lands.
 *
 * Kept apart from areas.ts: Fair Draw's offline verifier bundles that one, and
 * must not pull in the map loaders (workers) this needs.
 */

import { getCountryName, countryCodeToFlag } from '@tpg-kit/geo';
import { osmMaps, type MapIndex } from './osm-maps';
import { CONTINENT_NAMES, continentForCountry } from '@tpg-kit/geo';
import { registerCountryAreas, type CountryArea } from './areas';

let countriesCache: CountryArea[] | null = null;
let loadPromise: Promise<CountryArea[]> | null = null;

interface CountriesInfo {
  shapes: string;
  /** Each feature's land area, km² (by feature, as in the shapes file). */
  landKm2?: number[];
  metrics: Record<string, Record<string, number>>;
}

/**
 * The OpenStreetMap country list (sorted by name): one area per country code,
 * made of its own territory and every disputed area it claims, plus land no
 * one claims under its own name (Bir Tawil). Each carries its light land shape
 * as a GeoJSON feature with the 21 metrics as properties.
 */
export function loadCountryAreas(): Promise<CountryArea[]> {
  if (countriesCache) return Promise.resolve(countriesCache);
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const maps = osmMaps();
    const info = (await maps.countriesInfo()) as CountriesInfo;
    const [shapes, terr] = await Promise.all([maps.map(info.shapes), maps.territories()]);
    countriesCache = buildCountryAreas(info, shapes, terr);
    registerCountryAreas(countriesCache);
    return countriesCache;
  })();
  loadPromise.catch(() => {
    loadPromise = null;
  });

  return loadPromise;
}

/** The country list from its parts (exported for tests, which read the files off disk). */
export function buildCountryAreas(info: CountriesInfo, shapes: MapIndex, terr: MapIndex): CountryArea[] {
  // The shapes are the territories' features cut to land: pair them by claims + name.
  const terrOf = new Map(terr.features.map((f, i) => [`${f.claims.join('/')}|${f.name}`, i]));
  const sd = shapes.data;
  const polysOf: number[][][][][] = shapes.features.map(() => []);
  for (let p = 0; p < sd.polyFeature.length; p++) {
    const rings: number[][][] = [];
    for (let r = sd.polyRings[p]; r < sd.polyRings[p + 1]; r++) {
      const ring: number[][] = [];
      for (let v = sd.ringStart[r]; v < sd.ringStart[r + 1]; v++) ring.push([sd.X[v] / sd.scale, sd.Y[v] / sd.scale]);
      rings.push(ring);
    }
    polysOf[sd.polyFeature[p]].push(rings);
  }
  // Each territory feature's box, from its polygons: the sampling extent (it
  // includes islands too small for the shape).
  const td = terr.data;
  const terrBox = terr.features.map(() => [Infinity, Infinity, -Infinity, -Infinity]);
  for (let p = 0; p < td.polyFeature.length; p++) {
    const b = terrBox[td.polyFeature[p]];
    b[0] = Math.min(b[0], td.bbox[p * 4] / td.scale);
    b[1] = Math.min(b[1], td.bbox[p * 4 + 1] / td.scale);
    b[2] = Math.max(b[2], td.bbox[p * 4 + 2] / td.scale);
    b[3] = Math.max(b[3], td.bbox[p * 4 + 3] / td.scale);
  }

  const byKey = new Map<string, { code: string | null; own: string; polys: number[][][][]; territories: number[]; km2: number }>();
  shapes.features.forEach((f, i) => {
    const t = terrOf.get(`${f.claims.join('/')}|${f.name}`);
    if (t === undefined) return;
    for (const key of f.claims.length ? f.claims : [f.name]) {
      let e = byKey.get(key);
      if (!e) byKey.set(key, (e = { code: f.claims.length ? key : null, own: '', polys: [], territories: [], km2: 0 }));
      if (f.claims.length <= 1) e.own = f.name;
      e.polys.push(...polysOf[i]);
      e.territories.push(t);
      e.km2 += info.landKm2?.[i] ?? 0;
    }
  });

  const areas: CountryArea[] = [];
  for (const [key, e] of byKey) {
    const ours = e.code ? getCountryName(e.code) : '';
    const name = (ours && ours !== e.code ? ours : e.own) || key;
    const box = e.territories.reduce<number[]>(
      (a, t) => [Math.min(a[0], terrBox[t][0]), Math.min(a[1], terrBox[t][1]), Math.max(a[2], terrBox[t][2]), Math.max(a[3], terrBox[t][3])],
      [Infinity, Infinity, -Infinity, -Infinity],
    );
    if (!Number.isFinite(box[0])) continue;
    const continent = e.code ? continentForCountry(e.code) : null;
    areas.push({
      key,
      code: e.code,
      name,
      flag: e.code ? countryCodeToFlag(e.code) : '🌍',
      feature: {
        type: 'Feature',
        properties: {
          ...(e.code ? info.metrics[e.code] : {}),
          name,
          iso_a2: e.code ?? '',
          continent: continent ? CONTINENT_NAMES[continent] : null,
        },
        geometry: { type: 'MultiPolygon', coordinates: e.polys },
      },
      bbox: box as [number, number, number, number],
      territories: e.territories,
      ...(info.landKm2 ? { landKm2: e.km2 } : {}),
    });
  }
  areas.sort((a, b) => a.name.localeCompare(b.name));
  return areas;
}
