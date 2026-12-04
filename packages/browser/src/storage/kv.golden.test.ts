// Equivalence with the recording (golden.test-utils.ts says how the digests were taken): the same
// scripts on IndexedDB, the localStorage fallback and memory give the same results and leave the same
// bytes, and navigator.storage is read the same way. kv.ts is the code that was recorded, so this
// pins the platform it runs on (fake-indexeddb, the Map-backed localStorage) as much as the code.
import { describe, it, vi } from 'vitest';
import { digest } from '../golden.test-utils';
import { BACKENDS, KV_SEEDS, kvCase, kvNavigatorCase, type KvModule } from './kv.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const load = async (): Promise<KvModule> => {
  vi.resetModules();
  return (await import('./kv')) as unknown as KvModule;
};

const golden = digestGoldens(import.meta.url);

describe('kv matches the recording', () => {
  for (const backend of BACKENDS) {
    it(`${KV_SEEDS.length} scripts on ${backend}`, async () => {
      const got: string[] = [];
      for (const seed of KV_SEEDS) got.push(digest(await kvCase(load, backend, seed)));
      golden.check(got, 'GOLDEN', backend);
    });
  }

  it('reads navigator.storage the same way', async () => {
    golden.check(digest(await kvNavigatorCase(load)), 'NAVIGATOR');
  });
});
