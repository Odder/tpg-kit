// The board's frame and data tabs for a reader who picked miles: the cases of board.equivalence.test.tsx
// (whose goldens hold them in km) played again, with no distance in km or metres left on any page, tooltips
// and labels included. The Scoring, Map, 5K and Head to head tabs, and the TPG's own unit, are
// tabs.units.test.tsx's: both lists in one file are more visits to one route than Solid's graph check allows.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { boardCases } from './board.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';
import { distances, pages, pick } from './units.test-utils';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));

onTheTestSite([VERIFY]);
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});
afterEach(() => pick(undefined));

describe('a reader who picked miles', () => {
  for (const c of boardCases(portKit(Leaderboard))) {
    it(`sees no km or metres: ${c.id}`, async () => {
      pick('miles');
      // A demo board's ring round has its size in the place's name, as a host would have typed it.
      const dom = pages(await play(c, { channels: CHANNELS })).replaceAll('Paris · 250 km ring', '');
      expect(distances(dom, 'km|m')).toEqual([]);
    });
  }
});
