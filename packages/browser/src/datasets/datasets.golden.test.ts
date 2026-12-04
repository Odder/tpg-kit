// Equivalence with the recording (golden.test-utils.ts says how the digests were taken): store.ts,
// legacy.ts, dataset-sources.ts, csv-file.ts and refreshSavedFromSheet, on IndexedDB, the
// localStorage fallback and memory. The same calls give the same values and console lines and leave
// the same bytes. refreshSavedFromSheet matches the recording whether it reads the global fetch or
// is handed one. Writes the quota refuses (a full localStorage) are checked to have happened, kind
// by kind.
import { describe, expect, it, vi } from 'vitest';
import * as imp from '@tpg-kit/import';
import type { FetchLike } from '@tpg-kit/import';
import { digest } from '../golden.test-utils';
import {
  CSV_SEEDS,
  DATASET_BACKENDS,
  type DatasetModules,
  LEGACY_SEEDS,
  type LoadDatasets,
  REFRESH_SEEDS,
  STORE_SEEDS,
  csvCase,
  legacyCase,
  refreshCase,
  refusals,
  sourcesCase,
  storeCase,
} from './datasets.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const load: LoadDatasets = async () => {
  vi.resetModules();
  const store = await import('./store');
  const legacy = await import('./legacy');
  const sources = await import('./dataset-sources');
  const csv = await import('./csv-file');
  const refresh = await import('./sheet-refresh');
  const modules: DatasetModules = {
    store,
    legacy,
    sources,
    csv,
    installBytes: (parser) => csv.setCsvBytesParser(parser),
    refresh: (id, f) => (f ? refresh.refreshSavedFromSheet(id, f as FetchLike) : refresh.refreshSavedFromSheet(id)),
    sheet: imp,
  };
  return modules;
};

/** The kinds of write the cases' quotas refused while `run` ran (each at least once). */
async function refusedDuring(run: () => Promise<void>): Promise<string[]> {
  const before = refusals();
  await run();
  const after = refusals();
  return Object.keys(after)
    .filter((k) => after[k] > (before[k] ?? 0))
    .sort();
}

// Which kinds each backend's cases must see refused: localStorage holds the index, the copy records
// and the recents wherever it exists, and a dataset's content only in the fallback (`local`).
const REFUSED: Record<string, Record<string, string[]>> = {
  store: { idb: ['store index'], local: ['store dataset', 'store index'], memory: [] },
  legacy: { idb: ['legacy copy'], local: ['legacy copy', 'legacy dataset'], memory: [] },
  sources: { idb: ['recents'], local: ['recents'], memory: [] },
};

const golden = digestGoldens(import.meta.url);

describe('the datasets code matches the recording', () => {
  for (const backend of DATASET_BACKENDS) {
    describe(backend, () => {
      it('saves, loads, lists and deletes datasets, through refused writes', async () => {
        const got: string[] = [];
        const refused = await refusedDuring(async () => {
          for (const seed of STORE_SEEDS) got.push(digest(await storeCase(load, backend, seed)));
        });
        expect(refused).toEqual(REFUSED.store[backend]);
        golden.check(got, 'GOLDEN', 'store', backend);
      });

      it('saves and loads a table past CHUNKY_ROWS (20,001 rows), yielding between columns', async () => {
        golden.check([digest(await storeCase(load, backend, 3001, true))], 'GOLDEN', 'big', backend);
      });

      it("reads the old editor's files and copies them once per page load, again after a failed copy", async () => {
        const got: string[] = [];
        const refused = await refusedDuring(async () => {
          for (const seed of LEGACY_SEEDS) got.push(digest(await legacyCase(load, backend, seed)));
        });
        expect(refused).toEqual(REFUSED.legacy[backend]);
        golden.check(got, 'GOLDEN', 'legacy', backend);
      });

      it("lists the pickers' datasets and keeps the recents, through refused writes", async () => {
        const got: string[] = [];
        const refused = await refusedDuring(async () => {
          for (const seed of STORE_SEEDS) got.push(digest(await sourcesCase(load, backend, seed)));
        });
        expect(refused).toEqual(REFUSED.sources[backend]);
        golden.check(got, 'GOLDEN', 'sources', backend);
      });

      it('keeps uploads and reads CSV files whole, streamed or through the byte parser', async () => {
        const got: string[] = [];
        for (const seed of CSV_SEEDS) got.push(digest(await csvCase(load, backend, seed)));
        golden.check(got, 'GOLDEN', 'csv', backend);
      });

      it('refreshes a saved sheet-linked dataset, with the global fetch and with one handed in', async () => {
        for (const how of ['global', 'param'] as const) {
          const got: string[] = [];
          for (const seed of REFRESH_SEEDS) got.push(digest(await refreshCase(load, backend, seed, how)));
          golden.check(got, 'GOLDEN', 'refresh', backend);
        }
      });
    });
  }
});
