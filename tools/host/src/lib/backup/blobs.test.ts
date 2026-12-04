import { describe, it, expect } from 'vitest';
import { BLOB_THRESHOLD_BYTES, extractBlobs, injectBlobs, sha256Hex } from './blobs';
import type { HostConfig } from '@tpg-kit/scoring';

const bigString = (fill: string) => fill.repeat(Math.ceil(BLOB_THRESHOLD_BYTES / fill.length) + 1);

function ctxWithGeoJson(geo: string): HostConfig {
  return {
    id: 'c1',
    name: 'Blob test',
    generation: {
      area: 'custom',
      customGeoJson: geo,
      customGeoJsonName: 'zones',
      exclusions: [{ id: 'z1', kind: 'geojson', enabled: true, geoJson: geo }],
    } as unknown as HostConfig['generation'],
    message: { template: '', targetLine: '', coordPrecision: 5 },
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as unknown as HostConfig['scoring'],
    rounds: [
      {
        id: 'r1',
        index: 1,
        status: 'locked',
        snapshot: {
          generation: { area: 'custom', customGeoJson: geo } as unknown as HostConfig['generation'],
          targets: [],
          targetMode: 'point',
          circleRadius: 500,
          scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } },
          threadMessages: [],
          teams: [],
        },
      },
    ] as unknown as HostConfig['rounds'],
  };
}

describe('extractBlobs / injectBlobs', () => {
  it('dedupes identical large strings across generator, exclusions and snapshots', async () => {
    const geo = bigString('{"type":"Polygon"} ');
    const ctx = ctxWithGeoJson(geo);
    const { stripped, blobs } = await extractBlobs(ctx);

    // The same geojson appears 3 times in the tree but is stored ONCE.
    expect(blobs.size).toBe(1);
    const [hash, content] = [...blobs.entries()][0];
    expect(content).toBe(geo);
    expect(hash).toBe(await sha256Hex(geo));

    const placeholder = `tpgblob:sha256:${hash}`;
    expect((stripped.generation as { customGeoJson?: string }).customGeoJson).toBe(placeholder);
    expect(JSON.stringify(stripped)).not.toContain('"type\\":\\"Polygon');
    // Small strings stay inline.
    expect(stripped.name).toBe('Blob test');
  });

  it('round-trips exactly through inject', async () => {
    const ctx = ctxWithGeoJson(bigString('x'));
    const { stripped, blobs } = await extractBlobs(ctx);
    const restored = injectBlobs(stripped, new Set(blobs.keys()), (h) => blobs.get(h)!);
    expect(restored).toEqual(ctx);
  });

  it('does not extract below the threshold', async () => {
    const ctx = ctxWithGeoJson('{"type":"Point"}');
    const { stripped, blobs } = await extractBlobs(ctx);
    expect(blobs.size).toBe(0);
    expect(stripped).toEqual(ctx);
  });

  it('never re-extracts an existing placeholder', async () => {
    const fake = `tpgblob:sha256:${'a'.repeat(64)}`;
    const ctx = ctxWithGeoJson(bigString('y'));
    (ctx.generation as { customGeoJsonName?: string }).customGeoJsonName = fake;
    const { stripped, blobs } = await extractBlobs(ctx);
    expect(blobs.size).toBe(1); // only the real geojson
    expect((stripped.generation as { customGeoJsonName?: string }).customGeoJsonName).toBe(fake);
  });

  it('inject leaves forged placeholders (unknown hashes) untouched', async () => {
    const forged = `tpgblob:sha256:${'b'.repeat(64)}`;
    const value = { note: forged };
    const out = injectBlobs(value, new Set<string>(), () => {
      throw new Error('must not be called');
    });
    expect(out).toEqual(value);
  });
});
