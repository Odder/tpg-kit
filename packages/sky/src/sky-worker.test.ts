// createSkyHandler's own behaviour (D37): what it's handed (the catalogue's loader, the figures and
// the photo's decoding) and how it routes. @tpg-kit/browser's sky.golden.test.ts runs it, whole,
// over synthetic skies and checks it against the recorded outputs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseStarCatalog, type StarCatalog } from './catalog';
import { createLumImage } from './detect';
import { createSkyHandler, type SkyPhoto } from './sky-worker';

const dir = join(__dirname, '..', 'data');
const bin = readFileSync(join(dir, 'stars.bin'));
const catalog: StarCatalog = parseStarCatalog(
  bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  JSON.parse(readFileSync(join(dir, 'star-names.json'), 'utf8')),
);

/** A dark photo with nothing in it. */
const blank = async (): Promise<SkyPhoto> => ({ width: 320, height: 240, lum: createLumImage(320, 240) });

function setup(decode: (blob: Blob) => Promise<SkyPhoto> = blank, loadCatalog: () => Promise<StarCatalog> = async () => catalog) {
  const posts: Array<{ type: string; id: number; [k: string]: unknown }> = [];
  const load = vi.fn(loadCatalog);
  const dec = vi.fn(decode);
  const handle = createSkyHandler((m) => posts.push(m as never), { loadCatalog: load, constellations: [], decode: dec });
  const done = async (id: number) => {
    for (let i = 0; i < 200 && !posts.some((p) => p.id === id && p.type !== 'progress'); i++) await new Promise<void>((r) => setImmediate(r));
  };
  return { posts, load, dec, handle, done };
}

const blob = new Blob(['photo']);

describe('createSkyHandler', () => {
  it("decodes the request's photo, reports each stage, and answers a photo without stars with no plate", async () => {
    const { posts, dec, handle, done } = setup();
    handle({ type: 'analyze', id: 1, blob, dateISO: '2026-01-15T22:00:00Z' });
    await done(1);
    expect(dec).toHaveBeenCalledExactlyOnceWith(blob);
    expect(posts).toEqual([
      { type: 'progress', id: 1, stage: 'decoding' },
      { type: 'progress', id: 1, stage: 'detecting' },
      { type: 'progress', id: 1, stage: 'matching' },
      { type: 'analyzed', id: 1, width: 320, height: 240, detections: [], plate: null, labels: [], constellations: [] },
    ]);
  });

  it('loads the catalogue once, at the first analysis', async () => {
    const { load, handle, done } = setup();
    expect(load).not.toHaveBeenCalled();
    handle({ type: 'analyze', id: 1, blob, dateISO: '2026-01-15T22:00:00Z' });
    await done(1);
    handle({ type: 'analyze', id: 2, blob, dateISO: '2026-01-15T22:00:00Z' });
    await done(2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('answers a failed decode or catalogue with its message, and tries the catalogue again next time', async () => {
    let fail = true;
    const { posts, load, handle, done } = setup(
      async (b) => (b.size === 3 ? Promise.reject(new Error('The source image could not be decoded.')) : blank()),
      async () => {
        if (fail) throw new Error('Star catalogue: HTTP 404');
        return catalog;
      },
    );
    handle({ type: 'analyze', id: 1, blob: new Blob(['bad']) });
    await done(1);
    handle({ type: 'analyze', id: 2, blob, dateISO: '2026-01-15T22:00:00Z' });
    await done(2);
    fail = false;
    handle({ type: 'analyze', id: 3, blob, dateISO: '2026-01-15T22:00:00Z' });
    await done(3);
    expect(posts.filter((p) => p.type !== 'progress')).toEqual([
      { type: 'error', id: 1, message: 'The source image could not be decoded.' },
      { type: 'error', id: 2, message: 'Star catalogue: HTTP 404' },
      expect.objectContaining({ type: 'analyzed', id: 3, plate: null }),
    ]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('answers a fix with no analysis behind it with no result, and ignores other messages', async () => {
    const { posts, handle, done } = setup();
    handle({ type: 'fix', id: 7, analysisId: 1, dateISO: '2026-01-15T22:00:00Z', timeSigmaS: 1 });
    handle({ type: 'cancel', id: 8 } as never);
    await done(7);
    expect(posts).toEqual([{ type: 'fixed', id: 7, result: null }]);
  });

  it("keeps one handler's state to itself", async () => {
    const a = setup();
    const b = setup();
    a.handle({ type: 'analyze', id: 1, blob, dateISO: '2026-01-15T22:00:00Z' });
    await a.done(1);
    expect(a.load).toHaveBeenCalledTimes(1);
    expect(b.load).not.toHaveBeenCalled();
  });
});
