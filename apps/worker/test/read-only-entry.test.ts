// The gate's second layer, in index.ts (D69): with READ_ONLY set, the handlers get the read-only
// bucket, so a read that writes on the side fails (the 500 guard) and nothing reaches R2. The router
// is a stand-in whose one handler writes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/types';

vi.mock('../src/router', () => ({
  route: async (_request: Request, env: Env) => {
    await env.CSV_BUCKET.put('csvs/side-effect.json', '{}');
    return new Response('wrote');
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('index.ts with READ_ONLY set', () => {
  it("hands the handlers the read-only bucket: a GET's write throws, is a 500, and never reaches R2", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const puts: string[] = [];
    const bucket = { put: async (key: string) => void puts.push(key) } as unknown as R2Bucket;
    const get = () => new Request('https://api.example.invalid/csvs');
    const refused = await worker.fetch(get(), { CSV_BUCKET: bucket, READ_ONLY: '1' });
    expect([refused.status, await refused.text()]).toEqual([500, 'Internal error']);
    expect(puts).toEqual([]);
    // The same handler, with READ_ONLY off, writes.
    const open = await worker.fetch(get(), { CSV_BUCKET: bucket });
    expect(await open.text()).toBe('wrote');
    expect(puts).toEqual(['csvs/side-effect.json']);
  });
});
