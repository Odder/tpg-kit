// createStarCatalogLoader's own behaviour: it reads the URL it's handed with the fetch it's handed,
// once; a failed load is forgotten. @tpg-kit/browser's sky.golden.test.ts checks it against the
// recorded outputs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createStarCatalogLoader, type StarCatalogResponse } from './catalog-load';

const dir = join(__dirname, '..', 'data');
const bin = readFileSync(join(dir, 'stars.bin'));
const names = JSON.parse(readFileSync(join(dir, 'star-names.json'), 'utf8')) as Array<[number, string]>;
const ok = (): StarCatalogResponse => ({ ok: true, status: 200, arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) });
const STARS = 'https://example.invalid/assets/stars.bin';

describe('createStarCatalogLoader', () => {
  it('fetches the URL once and parses it with the names', async () => {
    const fetch = vi.fn(async () => ok());
    const load = createStarCatalogLoader({ starsUrl: STARS, names, fetch });
    expect(fetch).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([load(), load()]);
    const c = await load();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(STARS);
    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(a.count).toBeGreaterThan(20_000);
    expect(a.names.get(0)).toBe('Sirius');
  });

  it('fails with the HTTP status, then tries again', async () => {
    const fetch = vi
      .fn<(url: string) => Promise<StarCatalogResponse>>()
      .mockResolvedValueOnce({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(ok());
    const load = createStarCatalogLoader({ starsUrl: STARS, names, fetch });
    await expect(load()).rejects.toThrow('Star catalogue: HTTP 404');
    await expect(load()).rejects.toThrow('Failed to fetch');
    await expect(load()).resolves.toMatchObject({ count: expect.any(Number) });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('keeps each loader to itself', async () => {
    const fetch = vi.fn(async () => ok());
    await createStarCatalogLoader({ starsUrl: STARS, names, fetch })();
    await createStarCatalogLoader({ starsUrl: STARS, names, fetch })();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
