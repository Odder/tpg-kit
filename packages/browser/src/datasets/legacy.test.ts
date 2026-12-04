import { beforeEach, describe, expect, it } from 'vitest';
import { tableFromPoints } from '@tpg-kit/import';
import { datasetFromLegacy, legacyStatuses, parseLegacyBundle, recordCopy, type LegacyFile } from './legacy';
import { openWorking, pointAt } from '@tpg-kit/import';
import type { DatasetMeta } from '@tpg-kit/import';
import type { Point } from '@tpg-kit/geo';

// localStorage for node
const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

describe('old editor points → table, losslessly', () => {
  it('keeps full precision and every metadata column', () => {
    const t = tableFromPoints([{ lat: 48.858370123456, lng: 2.294481987654, radius: 10, description: 'Eiffel', metadata: { photo: 'a.jpg', year: 2020 } }]);
    expect(t.headers).toEqual(['name', 'photo', 'year', 'latitude', 'longitude']);
    expect(t.cols[3][0]).toBe('48.858370123456');
    expect(t.cols[4][0]).toBe('2.294481987654');
    expect(t.cols[2][0]).toBe('2020');
  });

  it('keeps a real name the old importer filed in metadata (the "country beats name" bug)', () => {
    // old parser: headers name,lat,lng,country → description = country, metadata.name = the real name
    const t = tableFromPoints([{ lat: 1, lng: 2, radius: 10, description: 'France', metadata: { name: 'Eiffel Tower' } }]);
    expect(t.headers).toEqual(['description', 'name', 'latitude', 'longitude']);
    expect(t.cols[0][0]).toBe('France');
    expect(t.cols[1][0]).toBe('Eiffel Tower');
    expect(t.roles.name).toBe(1);
  });

  it('keeps radius only when it carries information', () => {
    expect(tableFromPoints([{ lat: 1, lng: 2, radius: 10 }]).headers).not.toContain('radius');
    const t = tableFromPoints([
      { lat: 1, lng: 2, radius: 25 },
      { lat: 3, lng: 4, radius: 10 },
    ]);
    const c = t.headers.indexOf('radius');
    expect(t.cols[c]).toEqual(['25', '10']);
  });

  it('never drops a row, even without a usable position', () => {
    const t = tableFromPoints([
      { lat: NaN, lng: 2, description: 'broken' },
      { lat: 1, lng: 2, description: 'ok' },
    ]);
    expect(t.cols[0]).toEqual(['broken', 'ok']);
    expect(t.cols[1]).toEqual(['', '1']);
  });

  it('round-trips back to the same points', () => {
    const points: Point[] = [
      { lat: 59.3293, lng: 18.0686, radius: 10, description: 'Stockholm', metadata: { photo: 'https://x/y.jpg', note: 'a, "quoted" note' } },
      { lat: -33.8568, lng: 151.2153, radius: 10, description: '', metadata: { photo: 'z.jpg' } },
    ];
    const w = openWorking(datasetFromLegacy({ id: 'a', name: 'f', points }));
    expect(pointAt(w, 0)).toEqual({ lat: 59.3293, lng: 18.0686, description: 'Stockholm', metadata: points[0].metadata });
    expect(pointAt(w, 1)).toEqual({ lat: -33.8568, lng: 151.2153, description: undefined, metadata: { photo: 'z.jpg' } });
  });
});

describe('tracking copies', () => {
  const file = (id: string, modifiedAt: number, n = 2): LegacyFile => ({
    id,
    name: `File ${id}`,
    modifiedAt,
    points: Array.from({ length: n }, (_, i) => ({ lat: i, lng: i })),
  });
  const meta = (id: string, rows: number): DatasetMeta => ({ id, name: id, rows, placed: rows, columns: 3, createdAt: 0, modifiedAt: 0 });

  it('new → copied → changed → copy deleted', () => {
    const f = file('a', 100);
    expect(legacyStatuses([f], [])[0].state).toBe('new');
    recordCopy(f, 'ds1');
    expect(legacyStatuses([f], [meta('ds1', 2)])[0]).toMatchObject({ state: 'copied', datasetId: 'ds1', copyRows: 2 });
    expect(legacyStatuses([{ ...f, modifiedAt: 200 }], [meta('ds1', 2)])[0].state).toBe('changed');
    expect(legacyStatuses([f], [])[0].state).toBe('copy-deleted');
  });

  it('reads the old editor JSON pasted from another site', () => {
    const files = [file('a', 1), file('b', 2)];
    const raw = JSON.stringify(files);
    expect(parseLegacyBundle(raw)?.map((f) => f.id)).toEqual(['a', 'b']);
    // copy(localStorage.x) copies the string; some consoles quote it
    expect(parseLegacyBundle(JSON.stringify(raw))?.length).toBe(2);
    expect(parseLegacyBundle('[1,2]')).toBeNull();
    expect(parseLegacyBundle('name,lat,lng')).toBeNull();
    expect(parseLegacyBundle(JSON.stringify({ type: 'FeatureCollection', features: [] }))).toBeNull();
  });
});
