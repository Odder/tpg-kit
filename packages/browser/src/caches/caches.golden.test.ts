// Equivalence with the recording (golden.test-utils.ts says how the digests were taken; the cases
// are in caches.golden.test-utils.ts): the Games cache and the field-strength cache give the same
// values, run the same loaders, log the same lines and leave the same bytes as recorded, on
// IndexedDB (with localStorage), localStorage alone and neither.
import { describe, it, vi } from 'vitest';
import { digest } from '../golden.test-utils';
import { CACHE_BACKENDS, FIELD_SEEDS, type FieldCacheModule, GAMES_SEEDS, type GamesCacheModule, fieldCase, gamesCase } from './caches.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const games = async (): Promise<GamesCacheModule> => {
  vi.resetModules();
  return import('./games-cache');
};
const field = async (): Promise<FieldCacheModule> => {
  vi.resetModules();
  return import('./field-cache');
};

const golden = digestGoldens(import.meta.url);

describe('the caches match the recording', () => {
  for (const backend of CACHE_BACKENDS) {
    it(`the Games cache, ${GAMES_SEEDS.length} scripts on ${backend}`, async () => {
      const got: string[] = [];
      for (const seed of GAMES_SEEDS) got.push(digest(await gamesCase(games, backend, seed)));
      golden.check(got, 'GOLDEN', 'games', backend);
    });

    it(`the field-strength cache, ${FIELD_SEEDS.length} scripts on ${backend}`, async () => {
      const got: string[] = [];
      for (const seed of FIELD_SEEDS) got.push(digest(await fieldCase(field, backend, seed)));
      golden.check(got, 'GOLDEN', 'field', backend);
    });
  }
});
