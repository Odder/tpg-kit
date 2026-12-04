// Equivalence with the recording (golden.test-utils.ts says how the digests were taken; the cases
// are in sky.golden.test-utils.ts): @tpg-kit/sky's createSkyHandler, handed
// createStarCatalogLoader and this package's decodeLuminance, posts the same messages and makes the
// same requests and canvas calls as recorded; so do SkyClient and the loader.
import { createSkyHandler, createStarCatalogLoader, SkyClient } from '@tpg-kit/sky';
import { describe, it } from 'vitest';
import { digest } from '../golden.test-utils';
import { decodeLuminance } from './luminance';
import {
  CLIENT_SEEDS,
  CONSTELLATIONS,
  LOADER_SEEDS,
  type MakeLoader,
  type MakeSkyClient,
  type MakeSkyHandler,
  NAMES,
  SKY_STORIES,
  STARS_URL,
  loaderCase,
  skyClientCase,
  skyHandlerCase,
  skyReplies,
} from './sky.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const handler: MakeSkyHandler = async (post, fetch) =>
  createSkyHandler(post, {
    loadCatalog: createStarCatalogLoader({ starsUrl: STARS_URL, names: NAMES, fetch }),
    constellations: CONSTELLATIONS,
    decode: decodeLuminance,
  });
const client: MakeSkyClient = async (spawn) => new SkyClient(spawn);
const loader: MakeLoader = async (fetch) => createStarCatalogLoader({ starsUrl: STARS_URL, names: NAMES, fetch });

const golden = digestGoldens(import.meta.url);

describe('Star Pinpoint matches the recording', () => {
  it(`the star worker, ${SKY_STORIES.length} stories over synthetic skies`, async () => {
    const got: string[] = [];
    for (const story of SKY_STORIES) got.push(digest(await skyHandlerCase(handler, story)));
    golden.check(got, 'GOLDEN', 'stories');
    // Every kind of answer came back, as often as in the recording.
    golden.check(skyReplies(), 'GOLDEN', 'replies');
  }, 600_000);

  it(`the star client, ${CLIENT_SEEDS.length} scripts`, async () => {
    const got: string[] = [];
    for (const seed of CLIENT_SEEDS) got.push(digest(await skyClientCase(client, seed)));
    golden.check(got, 'GOLDEN', 'client');
  });

  it(`the catalogue loader, ${LOADER_SEEDS.length} scripts`, async () => {
    const got: string[] = [];
    for (const seed of LOADER_SEEDS) got.push(digest(await loaderCase(loader, seed)));
    golden.check(got, 'GOLDEN', 'loader');
  });
});
