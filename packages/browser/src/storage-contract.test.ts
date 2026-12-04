// The stored-format contract (storage-contract.test-utils.ts) on @tpg-kit/browser's modules. These
// literals are what the site has stored all along.
import { vi } from 'vitest';
import { storageContract } from './storage-contract.test-utils';
import { RULES } from './storage/storage-rules.test-utils';

storageContract(async () => {
  vi.resetModules();
  const kv = await import('./storage/kv');
  const inventory = await import('./storage/inventory');
  const store = await import('./datasets/store');
  const legacy = await import('./datasets/legacy');
  const sources = await import('./datasets/dataset-sources');
  const csv = await import('./datasets/csv-file');
  return {
    kv,
    store,
    legacy,
    sources,
    csv,
    inventory: { APPROX_QUOTA_BYTES: inventory.APPROX_QUOTA_BYTES, scan: () => inventory.scanStorage(RULES) },
  };
});
