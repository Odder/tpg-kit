import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeGeoMap, type GeoPolygons } from './geocoder-format';
import {
  buildGeocoderData,
  buildGeocoderIndex,
  geocoderFromData,
  geocoderTransferables,
  indexPolygons,
  polygonsToGeoJSON,
  type GeocoderIndex,
} from './geocoder-index';
import { cellState, landCell, parseLandIndex, tileGrid } from './land';
import { continentForCountry } from '@tpg-kit/geo';

// The geocoder on the real maps: the OpenStreetMap territories and coastline
// tiles (scripts/build-geocoding.py), and the lightweight Delusional map. The
// index must answer exactly what walking every edge answers, and the maps must
// say at known places what OpenStreetMap says. The places were measured on the
// raw, unsimplified OpenStreetMap data (distances in the comments), at least
// 20 m from any border or coast, past the maps' 10 m tolerance.

const file = (name: string) => readFileSync(new URL(`../node_modules/@tpg-kit/geodata/data/${name}`, import.meta.url));
const territories = decodeGeoMap(file('geocoding/territories.bin'));
const terrIndex = geocoderFromData(indexPolygons(territories));
const delusional = JSON.parse(file('geocoding.geojson').toString('utf8')) as GeoJSON.FeatureCollection;

const claimsAt = (index: GeocoderIndex, lat: number, lng: number) => {
  const i = index.lookup(lat, lng);
  return i < 0 ? null : index.features[i].claims;
};

// Land, as land.ts answers it, from the files on disk.
const landIndex = parseLandIndex(JSON.parse(file('geocoding/land/index.json').toString('utf8')));
const tiles = new Map<number, GeocoderIndex>();
const coarse = geocoderFromData(indexPolygons(decodeGeoMap(file(`geocoding/land/${landIndex.coarse}`))));
/** The coarse coastline's answer (what the app gives while a tile loads, or offline). */
function onLandCoarse(lat: number, lng: number): boolean {
  const state = cellState(landIndex, landCell(lat, lng));
  return state === 2 ? coarse.lookup(lat, lng) >= 0 : state === 1;
}
function onLand(lat: number, lng: number): boolean {
  const cell = landCell(lat, lng);
  const state = cellState(landIndex, cell);
  if (state !== 2) return state === 1;
  const t = landIndex.tileOf[cell];
  if (!tiles.has(t)) {
    const tile = landIndex.tiles[t];
    tiles.set(t, geocoderFromData(indexPolygons(decodeGeoMap(file(`geocoding/land/${tile.file}`)), tileGrid(tile))));
  }
  return tiles.get(t)!.lookup(lat, lng) >= 0;
}

/**
 * The reference: every polygon whose box holds the point, every edge of it,
 * even-odd. No grid, no bands.
 */
function bruteForce(fc: GeoJSON.FeatureCollection) {
  const polys: { f: number; rings: number[][][]; box: [number, number, number, number] }[] = [];
  fc.features.forEach((feature, f) => {
    const g = feature.geometry;
    const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const rings of list) {
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const ring of rings)
        for (const [x, y] of ring) {
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
        }
      polys.push({ f, rings, box });
    }
  });
  return (lat: number, lng: number): number => {
    for (const { f, rings, box } of polys) {
      if (lng < box[0] || lng > box[2] || lat < box[1] || lat > box[3]) continue;
      let odd = false;
      for (const ring of rings) {
        if (ring.length < 3) continue;
        for (let a = 0; a < ring.length; a++) {
          const [xi, yi] = ring[a];
          const [xj, yj] = ring[(a + 1) % ring.length];
          if (yi > lat !== yj > lat && lng < xi + ((lat - yi) * (xj - xi)) / (yj - yi)) odd = !odd;
        }
      }
      if (odd) return f;
    }
    return -1;
  };
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random points: half anywhere (in the box), half within ~200 m of a random vertex. */
function samples(g: GeoPolygons, n: number, seed: number, box = [-180, -85, 180, 85]): [number, number][] {
  const r = rng(seed);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0) {
      out.push([box[1] + r() * (box[3] - box[1]), box[0] + r() * (box[2] - box[0])]);
    } else {
      const v = Math.floor(r() * g.X.length);
      out.push([g.Y[v] / g.scale + (r() - 0.5) * 0.004, g.X[v] / g.scale + (r() - 0.5) * 0.004]);
    }
  }
  return out;
}

describe('geocoder index', () => {
  it('answers exactly what walking every edge answers (territories)', () => {
    const reference = bruteForce(polygonsToGeoJSON(territories));
    const wrong = samples(territories, 4000, 1).filter(([lat, lng]) => terrIndex.lookup(lat, lng) !== reference(lat, lng));
    expect(wrong).toEqual([]);
  }, 120_000);

  it('answers exactly what walking every edge answers (a coastline tile, on its own grid)', () => {
    // The busiest tile: the most vertices to get wrong.
    const sizes = landIndex.tiles.map((t) => file(`geocoding/land/${t.file}`).length);
    const tile = landIndex.tiles[sizes.indexOf(Math.max(...sizes))];
    const g = decodeGeoMap(file(`geocoding/land/${tile.file}`));
    const grid = tileGrid(tile);
    const index = geocoderFromData(indexPolygons(g, grid));
    const reference = bruteForce(polygonsToGeoJSON(g));
    const box = [grid.x0, grid.y0, grid.x0 + grid.nx, grid.y0 + grid.ny];
    const wrong = samples(g, 3000, 4, box).filter(([lat, lng]) => index.lookup(lat, lng) !== reference(lat, lng));
    expect(wrong).toEqual([]);
  }, 120_000);

  it('answers exactly what walking every edge answers (Delusional)', () => {
    const index = buildGeocoderIndex(delusional);
    const reference = bruteForce(delusional);
    const data = buildGeocoderData(delusional);
    const wrong = samples(data as unknown as GeoPolygons, 4000, 2).filter(([lat, lng]) => index.lookup(lat, lng) !== reference(lat, lng));
    expect(wrong).toEqual([]);
  }, 120_000);

  it('survives the hop from the worker (structured clone, buffers transferred)', () => {
    const data = buildGeocoderData(delusional);
    const local = geocoderFromData(data);
    const pts = samples(data as unknown as GeoPolygons, 2000, 3);
    const before = pts.map(([lat, lng]) => local.lookup(lat, lng));
    const moved = geocoderFromData(structuredClone(data, { transfer: geocoderTransferables(data) }));
    expect(data.X.byteLength).toBe(0); // transferred, not copied
    expect(pts.map(([lat, lng]) => moved.lookup(lat, lng))).toEqual(before);
    expect(moved.features).toEqual(local.features);
  });

  it('puts places in their country, to the enclave', () => {
    expect(claimsAt(terrIndex, 48.8566, 2.3522)).toEqual(['FR']); // Paris
    expect(claimsAt(terrIndex, 42.6629, 21.1655)).toEqual(['XK']); // Pristina
    expect(claimsAt(terrIndex, 35.335, 33.317)).toEqual(['CY']); // Kyrenia, N. Cyprus
    expect(claimsAt(terrIndex, 9.56, 44.065)).toEqual(['SO']); // Hargeisa, Somaliland
    expect(claimsAt(terrIndex, 31.5, 34.45)).toEqual(['PS']); // Gaza City
    expect(claimsAt(terrIndex, 17.63, -63.24)).toEqual(['BQ']); // Saba
    // Baarle-Hertog: a Belgian enclave in the Netherlands (60 m from its
    // border) and a Dutch enclave inside a Belgian one (42 m).
    expect(claimsAt(terrIndex, 51.450006, 4.944744)).toEqual(['BE']);
    expect(claimsAt(terrIndex, 51.439578, 4.922833)).toEqual(['NL']);
  });

  it('gives the sea near a coast to its country, and open sea to no one', () => {
    expect(claimsAt(terrIndex, 43.65, 7.27)).toEqual(['FR']); // 5 km off Nice
    expect(claimsAt(terrIndex, -22.972289, -43.182514)).toEqual(['BR']); // Copacabana, in the water
    expect(claimsAt(terrIndex, 30, -40)).toBe(null); // mid-Atlantic
  });

  it('names every country claiming a disputed area', () => {
    expect(claimsAt(terrIndex, -49.5, -73.3)).toEqual(['AR', 'CL']); // Southern Patagonian Ice Field
    expect(claimsAt(terrIndex, 45.831636, 6.866422)).toEqual(['FR', 'IT']); // Mont Blanc (153 m inside the overlap)
    expect(claimsAt(terrIndex, 32.99, 35.69)).toEqual(['IL', 'SY']); // Katzrin, Golan Heights
    expect(claimsAt(terrIndex, 44.03, 145.86)).toEqual(['RU', 'JP']); // Yuzhno-Kurilsk, Kunashir
    expect(claimsAt(terrIndex, 10.377, 114.365)).toEqual(['TW', 'CN', 'VN', 'PH', 'MY', 'BN']); // Itu Aba, Spratlys
    const birTawil = terrIndex.lookup(21.87, 33.75);
    expect(terrIndex.features[birTawil]).toMatchObject({ code: '', claims: [], name: 'Bir Tawil' }); // no one's
  });

  it('knows land from sea at the beach (OpenStreetMap coastline)', () => {
    expect(onLand(-22.971908, -43.182928)).toBe(true); // Copacabana beach, 32 m from the water
    expect(onLand(-22.972289, -43.182514)).toBe(false); // 28 m out
    expect(onLand(-22.972544, -43.182237)).toBe(false); // 68 m out
    expect(onLand(43.69464, 7.265)).toBe(true); // Nice, 23 m from the water
    expect(onLand(43.694101, 7.265)).toBe(false); // 37 m out
    expect(onLand(46.45, 6.55)).toBe(true); // Lake Geneva: lakes are land, only the sea is water
    expect(onLand(23, 12)).toBe(true); // the Sahara: a cell all land, no tile
    expect(onLand(30, -40)).toBe(false); // mid-Atlantic: a cell all sea, no tile
  });

  it('falls back to the coarse coastline away from the shore', () => {
    // Well over 500 m from any coast: the coarse map must agree.
    expect(onLandCoarse(43.72, 7.275)).toBe(true); // Nice, Cimiez hill
    expect(onLandCoarse(43.66, 7.27)).toBe(false); // 3 km off Nice
    expect(onLandCoarse(-22.95, -43.28)).toBe(true); // Rio, Tijuca forest
    expect(onLandCoarse(-23.02, -43.17)).toBe(false); // 4 km off Copacabana
    for (const [lat, lng] of [
      [43.72, 7.275],
      [43.66, 7.27],
      [-22.95, -43.28],
      [-23.02, -43.17],
    ]) {
      expect(onLandCoarse(lat, lng)).toBe(onLand(lat, lng));
    }
  });

  it('names every country it can answer, and knows its continent (community stats)', () => {
    const codes = [...new Set(territories.features.flatMap((f) => f.claims))];
    expect(codes.filter((c) => !continentForCountry(c))).toEqual([]);
    // A single-country area carries a real name, never just its code.
    const unnamed = territories.features.filter((f) => f.claims.length === 1 && (!f.name || f.name === f.claims[0]));
    expect(unnamed.map((f) => f.claims[0])).toEqual([]);
  });

  it('wraps longitudes and refuses nonsense', () => {
    expect(claimsAt(terrIndex, 48.8566, 2.3522 + 360)).toEqual(['FR']);
    expect(claimsAt(terrIndex, 48.8566, 2.3522 - 720)).toEqual(['FR']);
    expect(terrIndex.lookup(NaN, 0)).toBe(-1);
    expect(terrIndex.lookup(0, Infinity)).toBe(-1);
  });

  it('reads codes and names off GeoJSON maps', () => {
    const index = buildGeocoderIndex({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { c: 'fr', n: 'France' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { iso_a2: '-99', name: 'Somewhere' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [2, 0],
                [3, 0],
                [3, 1],
                [2, 0],
              ],
            ],
          },
        },
      ],
    });
    expect(index.features).toEqual([
      { code: 'FR', claims: ['FR'], name: 'France' },
      { code: '', claims: [], name: 'Somewhere' },
    ]);
  });

  it('sees holes as holes', () => {
    const index = buildGeocoderIndex({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { c: 'XX' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [10, 0],
                [10, 10],
                [0, 10],
                [0, 0],
              ],
              [
                [4, 4],
                [6, 4],
                [6, 6],
                [4, 6],
                [4, 4],
              ],
            ],
          },
        },
      ],
    });
    expect(index.lookup(2, 2)).toBe(0);
    expect(index.lookup(5, 5)).toBe(-1);
  });
});
