// Characterisation of geo-file-parser.ts where it needs no DOM:
// GeoJSON, My Maps links, a KMZ without a KML inside, and the fetch's failures. Reading KML itself
// needs DOMParser, which node lacks, so no test here reads KML (README, "Tests").
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMyMapsGeoJson, isMyMapsUrl, parseGeoFile, parseGeoJson, parseKmz } from './geo-file-parser';

afterEach(() => vi.unstubAllGlobals());

const point = { type: 'Point', coordinates: [2.2945, 48.8584] };

describe('parseGeoJson', () => {
  it('passes a FeatureCollection through and wraps a Feature or a bare geometry', () => {
    const fc = { type: 'FeatureCollection', features: [] };
    expect(parseGeoJson(JSON.stringify(fc))).toEqual(fc);
    const feature = { type: 'Feature', geometry: point, properties: { name: 'Place 1' } };
    expect(parseGeoJson(JSON.stringify(feature))).toEqual({ type: 'FeatureCollection', features: [feature] });
    expect(parseGeoJson(JSON.stringify(point))).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: point, properties: {} }],
    });
  });

  it('refuses anything else', () => {
    expect(() => parseGeoJson('{"type":"Thing"}')).toThrow('Invalid GeoJSON: no recognized type');
    expect(() => parseGeoJson('not json')).toThrow(SyntaxError);
  });
});

describe('My Maps links', () => {
  it('knows a My Maps link by its host, path and mid', () => {
    expect(isMyMapsUrl(' https://www.google.com/maps/d/viewer?mid=abc ')).toBe(true);
    expect(isMyMapsUrl('https://www.google.com/maps/d/edit?usp=sharing')).toBe(false);
    expect(isMyMapsUrl('https://example.invalid/maps/d/viewer?mid=abc')).toBe(false);
    expect(isMyMapsUrl('not a url')).toBe(false);
  });

  it('asks for the KML export and reports a failed answer', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchMyMapsGeoJson('https://www.google.com/maps/d/viewer?mid=a b')).rejects.toThrow('Failed to fetch My Maps data: 403');
    expect(fetch.mock.calls).toEqual([['https://www.google.com/maps/d/kml?mid=a%20b&forcekml=1']]);
    await expect(fetchMyMapsGeoJson('https://example.invalid/x')).rejects.toThrow('Invalid Google My Maps URL');
  });

  it("asks with the fetch it is given (the site's), the same one-argument request, and never the global one", async () => {
    const global = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', global);
    const given = vi.fn(async (_url: string) => new Response('', { status: 404 }));
    await expect(fetchMyMapsGeoJson('https://www.google.com/maps/d/viewer?mid=mid-a', given)).rejects.toThrow('Failed to fetch My Maps data: 404');
    expect(given.mock.calls).toEqual([['https://www.google.com/maps/d/kml?mid=mid-a&forcekml=1']]);
    expect(global).not.toHaveBeenCalled();
  });

  it('looks the global fetch up at each call when it is given none', async () => {
    const first = vi.fn(async () => new Response('', { status: 401 }));
    vi.stubGlobal('fetch', first);
    await expect(fetchMyMapsGeoJson('https://www.google.com/maps/d/viewer?mid=mid-a')).rejects.toThrow('Failed to fetch My Maps data: 401');
    const second = vi.fn(async () => new Response('', { status: 410 }));
    vi.stubGlobal('fetch', second);
    await expect(fetchMyMapsGeoJson('https://www.google.com/maps/d/viewer?mid=mid-a')).rejects.toThrow('Failed to fetch My Maps data: 410');
    expect(first.mock.calls).toEqual([['https://www.google.com/maps/d/kml?mid=mid-a&forcekml=1']]);
    expect(second.mock.calls).toEqual([['https://www.google.com/maps/d/kml?mid=mid-a&forcekml=1']]);
  });
});

/** A ZIP with one stored (uncompressed) file. */
function zip(name: string, body: string): ArrayBuffer {
  const enc = new TextEncoder();
  const n = enc.encode(name);
  const b = enc.encode(body);
  const out = new Uint8Array(30 + n.length + b.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(8, 0, true);
  v.setUint32(18, b.length, true);
  v.setUint16(26, n.length, true);
  out.set(n, 30);
  out.set(b, 30 + n.length);
  return out.buffer;
}

describe('files', () => {
  it('a KMZ without a .kml inside is refused', async () => {
    await expect(parseKmz(zip('notes.txt', 'hello'))).rejects.toThrow('No KML file found in KMZ archive');
  });

  it('a .geojson or .json file is read as GeoJSON', async () => {
    for (const name of ['area.GeoJSON', 'area.json']) {
      expect(await parseGeoFile(new File([JSON.stringify(point)], name))).toEqual({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: point, properties: {} }],
      });
    }
  });
});
