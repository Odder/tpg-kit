// Equivalence with the recording (golden.test-utils.ts says how the digests were taken; the cases
// are in players.golden.test-utils.ts): the tracker store, the World Cup overrides, the local folder
// and the tracker import give the same values, statuses, requests, Worker messages, backoff delays
// and console lines, and leave the same bytes, as recorded.
//
// The import runs @tpg-kit/tracker's parse client and handler. Where there's no Worker at all, the
// importer is handed a spawner that throws as `new Worker` does there, so the same warning is
// logged; an importer given no spawner parses on the main thread without one
// (tracker-import.test.ts).
import { createTrackerParseHandler } from '@tpg-kit/tracker';
import { describe, expect, it, vi } from 'vitest';
import { digest } from '../golden.test-utils';
import {
  FOLDER_SEEDS,
  IMPORT_SEEDS,
  type LocalFolderUnderTest,
  type MakeImporter,
  OVERRIDES_BACKENDS,
  OVERRIDES_SEEDS,
  type OverridesModule,
  type ParseSide,
  STORE_BACKENDS,
  STORE_SEEDS,
  type TrackerStoreModule,
  importCase,
  localFolderCase,
  overridesCase,
  overridesRefused,
  trackerStoreCase,
} from './players.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const store = async (): Promise<TrackerStoreModule> => {
  vi.resetModules();
  return import('./tracker-store');
};
const overrides = async (): Promise<OverridesModule> => {
  vi.resetModules();
  return import('./overrides');
};
const folder = async (): Promise<LocalFolderUnderTest> => {
  vi.resetModules();
  const mod = await import('./local-folder');
  const changes: string[] = [];
  mod.localFolderName.subscribe((v) => changes.push(`name <- ${v === null ? 'null' : v}`));
  mod.localFolderStatus.subscribe((v) => changes.push(`status <- ${v}`));
  return { mod, name: mod.localFolderName.get, status: mod.localFolderStatus.get, drain: () => changes.splice(0) };
};
const make: MakeImporter = async (spawn) => {
  vi.resetModules();
  const { createTrackerImporter } = await import('./tracker-import');
  return createTrackerImporter(spawn);
};
const side: ParseSide = (request, post) => createTrackerParseHandler(post)(request);

const golden = digestGoldens(import.meta.url);

describe('the player data matches the recording', () => {
  for (const backend of STORE_BACKENDS) {
    it(`the tracker store, ${STORE_SEEDS.length} scripts on ${backend}`, async () => {
      const got: string[] = [];
      for (const seed of STORE_SEEDS) got.push(digest(await trackerStoreCase(store, backend, seed)));
      golden.check(got, 'GOLDEN', 'store', backend);
    });
  }

  it(`the World Cup overrides, ${OVERRIDES_SEEDS.length} scripts on each of ${OVERRIDES_BACKENDS.join(' and ')}, through refused writes`, async () => {
    const before = overridesRefused();
    for (const backend of OVERRIDES_BACKENDS) {
      const got: string[] = [];
      for (const seed of OVERRIDES_SEEDS) got.push(digest(await overridesCase(overrides, backend, seed)));
      golden.check(got, 'GOLDEN', 'overrides', backend);
    }
    // The full quota really refused writes, as many as in the recording.
    const refused = overridesRefused() - before;
    golden.check(refused, 'GOLDEN', 'overridesRefused');
    expect(refused).toBeGreaterThan(0);
  });

  it(`the local folder, ${FOLDER_SEEDS.length} scripts`, async () => {
    const got: string[] = [];
    for (const seed of FOLDER_SEEDS) got.push(digest(await localFolderCase(folder, seed)));
    golden.check(got, 'GOLDEN', 'folder');
  });

  it(`the tracker import, ${IMPORT_SEEDS.length} scripts`, async () => {
    const got: string[] = [];
    for (const seed of IMPORT_SEEDS) got.push(digest(await importCase(make, side, seed)));
    golden.check(got, 'GOLDEN', 'imports');
  });
});
