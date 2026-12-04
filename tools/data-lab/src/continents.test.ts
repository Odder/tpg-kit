import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { loadCountryAreas, setOsmMaps } from '@tpg-kit/targets';
import { buildContinentIndex, CONTINENTS, type ContinentIndex } from './continents';

/**
 * Built against the real bundled dataset (the generator's OpenStreetMap
 * countries), not a fixture — the audit's verdict *is* these numbers, so a
 * silent dataset change should fail here loudly. The loader fetches; here we
 * hand it the files off disk instead.
 */
let split: ContinentIndex;
let whole: ContinentIndex;

beforeAll(async () => {
  // The generator's own country list (OpenStreetMap, @tpg-kit/geodata's data/geocoding),
  // served off disk, through the geocoder's maps as the site installs them.
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../node_modules/@tpg-kit/geodata');
  globalThis.fetch = (async (input: string | URL) => {
    const path = new URL(String(input), 'http://localhost/').pathname;
    const body = readFileSync(resolve(root, '.' + decodeURIComponent(path)));
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(body.toString('utf8')),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    };
  }) as unknown as typeof fetch;
  setGeocoderPlatform({ baseUrl: 'http://localhost/data/', fetch: (url) => globalThis.fetch(url) });
  setOsmMaps(osmMaps);

  const countries = await loadCountryAreas();
  split = buildContinentIndex(countries, 'split');
  whole = buildContinentIndex(countries, 'whole');
}, 120000);

describe('land areas', () => {
  it('adds up to a world land total with Antarctica excluded', () => {
    const total = CONTINENTS.reduce((sum, c) => sum + split.areaKm2[c], 0);
    // ~134 M km². Wide bounds — this guards against a unit slip or a dropped
    // continent, not against ordinary dataset revisions.
    expect(total / 1e6).toBeGreaterThan(125);
    expect(total / 1e6).toBeLessThan(145);
  });

  it('conserves total area between the two models', () => {
    const a = CONTINENTS.reduce((sum, c) => sum + split.areaKm2[c], 0);
    const b = CONTINENTS.reduce((sum, c) => sum + whole.areaKm2[c], 0);
    expect(a / b).toBeCloseTo(1, 3);
  });

  it('moves Siberia from Europe to Asia when splitting', () => {
    // The single choice the whole audit hinges on.
    expect(whole.areaKm2.Europe / 1e6).toBeGreaterThan(20);
    expect(split.areaKm2.Europe / 1e6).toBeLessThan(11);
    expect(split.areaKm2.Asia).toBeGreaterThan(whole.areaKm2.Asia);
    const moved = (whole.areaKm2.Europe - split.areaKm2.Europe) / 1e6;
    expect(moved).toBeGreaterThan(11); // Asian Russia is ~13 M km²
  });

  it('ranks the continents the way an atlas does, once split', () => {
    const order = [...CONTINENTS].sort((a, b) => split.areaKm2[b] - split.areaKm2[a]);
    expect(order[0]).toBe('Asia');
    expect(order[1]).toBe('Africa');
    expect(order[order.length - 1]).toBe('Oceania');
  });

  it('produces shares that sum to one under both nulls', () => {
    for (const index of [split, whole]) {
      for (const nullModel of ['area', 'population'] as const) {
        const shares = index.shares(nullModel);
        expect(shares).toHaveLength(CONTINENTS.length);
        expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
        expect(shares.every((s) => s >= 0)).toBe(true);
      }
    }
  });

  it('puts most of the world’s land north and east', () => {
    expect(split.hemispheres.north).toBeGreaterThan(0.6);
    expect(split.hemispheres.north).toBeLessThan(0.75);
    expect(split.hemispheres.east).toBeGreaterThan(0.5);
    expect(split.hemispheres.east).toBeLessThan(0.75);
  });
});

describe('point placement', () => {
  const at = (index: ContinentIndex, lat: number, lng: number) => index.at(lng, lat);

  it('places ordinary inland points', () => {
    expect(at(split, 48.8566, 2.3522)?.continent).toBe('Europe'); // Paris
    expect(at(split, -1.2921, 36.8219)?.continent).toBe('Africa'); // Nairobi
    expect(at(split, 35.6762, 139.6503)?.continent).toBe('Asia'); // Tokyo
    expect(at(split, -33.8688, 151.2093)?.continent).toBe('Oceania'); // Sydney
    expect(at(split, 40.7128, -74.006)?.continent).toBe('North America'); // New York
    expect(at(split, -23.5505, -46.6333)?.continent).toBe('South America'); // São Paulo
  });

  it('names the country it landed in', () => {
    expect(at(split, 48.8566, 2.3522)?.country).toMatch(/France/i);
    expect(at(split, 35.6762, 139.6503)?.country).toMatch(/Japan/i);
  });

  it('splits Russia at the Urals — and only in the split model', () => {
    const moscow = { lat: 55.7558, lng: 37.6173 };
    const novosibirsk = { lat: 55.0084, lng: 82.9357 };
    const vladivostok = { lat: 43.1332, lng: 131.9113 };

    expect(at(split, moscow.lat, moscow.lng)?.continent).toBe('Europe');
    expect(at(split, novosibirsk.lat, novosibirsk.lng)?.continent).toBe('Asia');
    expect(at(split, vladivostok.lat, vladivostok.lng)?.continent).toBe('Asia');

    for (const p of [moscow, novosibirsk, vladivostok]) {
      expect(at(whole, p.lat, p.lng)?.continent).toBe('Europe');
    }
  });

  it('keeps Chukotka in Asia despite its negative longitude', () => {
    // A naive "lng < 60 means Europe" test files these as European.
    expect(at(split, 66.16, 179.5)?.continent).toBe('Asia');
    expect(at(split, 64.73, -173.6)?.continent).toBe('Asia');
  });

  it('splits Turkey at the Bosphorus and Egypt at Suez', () => {
    expect(at(split, 41.0369, 28.9)?.continent).toBe('Europe'); // European Istanbul
    expect(at(split, 39.9334, 32.8597)?.continent).toBe('Asia'); // Ankara
    expect(at(split, 28.5, 33.9)?.continent).toBe('Asia'); // Sinai
    expect(at(split, 30.0444, 31.2357)?.continent).toBe('Africa'); // Cairo
    expect(at(split, 22.5, 35.5)?.continent).toBe('Africa'); // Halayeb triangle
  });

  it('refuses open ocean and Antarctica', () => {
    expect(at(split, 0, -140)).toBeNull(); // mid-Pacific
    expect(at(split, -75, 0)).toBeNull(); // Antarctica
    expect(at(split, 40, -40)).toBeNull(); // mid-Atlantic
  });

  it('claims coastal targets that fall just outside the generalised polygons', () => {
    // Real World TPG targets that strict point-in-polygon dropped on Natural
    // Earth (the OpenStreetMap shapes catch some of them strictly now);
    // losing any would quietly bias the counts.
    const coastal: [number, number, string][] = [
      [-41.42044, 174.77803, 'Oceania'], // Wellington harbour
      [8.36514, 98.64465, 'Asia'], // Phang Nga bay
      [44.12972, 144.12631, 'Asia'], // Hokkaido coast
      [28.03021, -17.18254, 'Europe'], // La Gomera, Canary Islands
      [4.2971, 73.45867, 'Asia'], // Maldives
      [17.58434, -88.08082, 'North America'], // Belize cayes
    ];
    for (const [lat, lng, continent] of coastal) {
      const hit = at(split, lat, lng);
      expect(hit, `${lat},${lng}`).not.toBeNull();
      expect(hit?.continent, `${lat},${lng}`).toBe(continent);
    }
  });

  it('does not let the coastal fallback swallow the open ocean', () => {
    expect(at(split, -20, -32)).toBeNull(); // ~600 km off Brazil
  });
});

describe('continent polygons', () => {
  it('hands back clipped features for every continent', () => {
    for (const continent of CONTINENTS) {
      expect(split.featuresOf(continent).length, continent).toBeGreaterThan(0);
    }
    // Splitting Russia adds pieces to Asia that the whole model never has.
    expect(split.featuresOf('Asia').length).toBeGreaterThan(whole.featuresOf('Asia').length);
  });

  it('never emits empty polygons or degenerate rings', () => {
    // bboxClip keeps a slot per sub-polygon, so clipping Russia's few hundred
    // islands leaves a pile of empty `[]` entries behind. Turf tolerates them;
    // MapLibre's tile worker throws on every one.
    for (const index of [split, whole]) {
      for (const continent of CONTINENTS) {
        for (const feature of index.featuresOf(continent)) {
          const geom = feature.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
          expect(geom, continent).toBeTruthy();
          const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
          expect(polygons.length, `${continent} ${geom.type}`).toBeGreaterThan(0);
          for (const rings of polygons) {
            expect(rings.length, `${continent} empty polygon`).toBeGreaterThan(0);
            for (const ring of rings) {
              expect(ring.length, `${continent} short ring`).toBeGreaterThanOrEqual(4);
            }
          }
        }
      }
    }
  });
});
