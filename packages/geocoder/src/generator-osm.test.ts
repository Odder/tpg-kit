import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateTargets, samplePointPool, setOsmMaps, type GenerationSettings } from '@tpg-kit/targets';
import { decodeGeoMap } from './geocoder-format';
import { geocoderFromData, indexPolygons, type GeocoderIndex } from './geocoder-index';
import { cellState, landCell, parseLandIndex, tileGrid } from './land';
import { osmMaps } from './osm-maps';
import { setGeocoderPlatform } from './platform';

// The generator on the real OpenStreetMap maps (public/data/geocoding), as the
// host uses it: every target lands where the geocoder says it should — in a
// territory the selected country claims, and on land by the PRECISE coastline.
// fetch is served from disk.

const root = fileURLToPath(new URL('../node_modules/@tpg-kit/geodata/', import.meta.url));
beforeAll(() => {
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
});

const file = (name: string) => new Uint8Array(readFileSync(resolve(root, 'data/geocoding', name)));
const territories = geocoderFromData(indexPolygons(decodeGeoMap(file('territories.bin'))));
const landIndex = parseLandIndex(JSON.parse(readFileSync(resolve(root, 'data/geocoding/land/index.json'), 'utf8')));
const tiles = new Map<number, GeocoderIndex>();
/** On land, by the precise coastline (what isLand answers). */
function onLand(lat: number, lng: number): boolean {
  const cell = landCell(lat, lng);
  const state = cellState(landIndex, cell);
  if (state !== 2) return state === 1;
  const t = landIndex.tileOf[cell];
  if (!tiles.has(t)) {
    const tile = landIndex.tiles[t];
    tiles.set(t, geocoderFromData(indexPolygons(decodeGeoMap(file(`land/${tile.file}`)), tileGrid(tile))));
  }
  return tiles.get(t)!.lookup(lat, lng) >= 0;
}
const claimsAt = (lat: number, lng: number) => {
  const i = territories.lookup(lat, lng);
  return i < 0 ? [] : territories.features[i].claims;
};

function settings(over: Partial<GenerationSettings>): GenerationSettings {
  return {
    area: 'countries',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetCount: 30,
    targetMode: 'point',
    minSeparationKm: 0,
    ...over,
  } as GenerationSettings;
}

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('generator on OpenStreetMap', () => {
  it('draws a country’s targets inside it, on land', async () => {
    const targets = await generateTargets(settings({ countryCodes: ['JP'], targetCount: 60 }));
    expect(targets).toHaveLength(60);
    for (const t of targets) {
      expect(claimsAt(t.coord.lat, t.coord.lng)).toContain('JP');
      expect(onLand(t.coord.lat, t.coord.lng)).toBe(true);
    }
  }, 120_000);

  it('lets a country’s draw land in the disputed areas it claims', async () => {
    // Israel: its own territory plus the Golan Heights (IL/SY) and the no man's land (IL/PS).
    const targets = await generateTargets(settings({ countryCodes: ['IL'], targetCount: 80 }), undefined, { rng: seeded(3) });
    for (const t of targets) expect(claimsAt(t.coord.lat, t.coord.lng)).toContain('IL');
    expect(targets.some((t) => claimsAt(t.coord.lat, t.coord.lng).includes('SY'))).toBe(true);
  }, 120_000);

  it('keeps "all land" on land and "water" at sea, by the precise coastline', async () => {
    const land = await generateTargets(settings({ area: 'land', targetCount: 40 }));
    for (const t of land) expect(onLand(t.coord.lat, t.coord.lng)).toBe(true);
    const water = await generateTargets(settings({ area: 'water', targetCount: 40 }));
    for (const t of water) expect(onLand(t.coord.lat, t.coord.lng)).toBe(false);
  }, 120_000);

  it('weights countries by land area', async () => {
    // Sweden ~450k km², Norway's mainland ~324k km² (Svalbard is its own area, SJ).
    const pool = await samplePointPool(settings({ countryCodes: ['SE', 'NO'] }), 3000, { rng: seeded(5) });
    const se = pool.filter((c) => claimsAt(c.lat, c.lng).includes('SE')).length / pool.length;
    expect(se).toBeGreaterThan(0.53);
    expect(se).toBeLessThan(0.63);
  }, 120_000);

  it('reads selections saved under Natural Earth names', async () => {
    const targets = await generateTargets(settings({ countryCodes: ['Somaliland'], targetCount: 10 }));
    for (const t of targets) expect(claimsAt(t.coord.lat, t.coord.lng)).toContain('SO');
  }, 120_000);
});
