// The classic Midpoint pages against their recording (D44, D60): every case in
// midpoint.cases.test-utils.tsx must record exactly what the recording holds
// (__fixtures__/midpoint-goldens.json): the same <body> after every step, the same log (the page's calls into
// WASM, the geocoder, the places and the simulations, the city files it fetched, setSettings, its
// warnings and errors) and the same localStorage at the end.
//
// Set up as the recording was: the world's stand-ins for the settings (@tpg-kit/shell/settings), WASM
// and the GPU (@tpg-kit/geo-wasm, @tpg-kit/geo-gpu), the geocoder, the places (@tpg-kit/import's
// identifier) and the simulations (@tpg-kit/geo's); the probes for the map's components and the
// widgets the pages open (@tpg-kit/map, @tpg-kit/widgets). The rest is real: the stores, the target
// store, cities.ts over @tpg-kit/geodata's city files, the Leaderboard, Card and CollapsibleSidebar,
// the Layers panel's KML and polygon-filter entries. The site is a test site with Cellery's name and
// a data folder.
//
// The city files come from the site's data folder (`<dataUrl>city-data/…`, D58): the world logs which
// folder was asked, and a test below pins that the pages asked only there.
import { describe, expect, it, vi } from 'vitest';
import {
  firstDifference,
  fromGoldens,
  type Goldens,
  play,
  type Run,
  expectSource,
  goldenRecorder,
  recording,
  RUNS,
} from '../../../tooling/vitest/equiv.test-utils';
import { RECORDED_VERSIONS_WITH_ROUTER, RECORDED_WITH_ROUTER } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/midpoint-goldens.json';
import { cases } from './midpoint.cases.test-utils';
import { CHANNELS, kit, onTheTestSite } from './midpoint.kit.test-utils';
import { received } from './midpoint.probes.test-utils';
import * as analysis from './stores/analysis';
import * as polygonFilter from './stores/polygon-filter';

// The stand-ins (midpoint.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/shell/settings', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/geo-wasm', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-wasm'](o)));
vi.mock('@tpg-kit/geo-gpu', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-gpu'](o)));
vi.mock('@tpg-kit/geocoder', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geocoder'](o)));
vi.mock('@tpg-kit/import', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('@tpg-kit/geo', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo'](o)));
vi.mock('@tpg-kit/map', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));

const goldens = goldenFile as unknown as Goldens;

const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/midpoint-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});

const played: Record<string, Run> = {};
onTheTestSite();

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual(RECORDED_VERSIONS_WITH_ROUTER);
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });
});

describe('the pages record what their recording holds', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c, { channels: CHANNELS });
      played[c.id] = got;
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});

describe.skipIf(recording())("what the pages read, and what they're given", () => {
  it("reads the city files from the site's data folder (@tpg-kit/geodata's, D58), and only there", () => {
    const asked = Object.values(played).flatMap((r) => r.log.filter((l) => l.startsWith('fetch city-data')));
    expect(asked.length).toBeGreaterThan(10);
    expect(asked.every((l) => / \(site\): 200$/.test(l))).toBe(true);
    expect(asked).toContain('fetch city-data/cities.json (site): 200');
    expect(asked).toContain('fetch city-data-full/index.json (site): 200');
  });

  it("hands PolygonFilter and DatasetsTeams the page's stores", () => {
    expect(received.get('PolygonFilter:midpoint_single_polygon_filter filter')).toBe(polygonFilter);
    expect(received.get('PolygonFilter:contour_polygon_filter filter')).toBe(polygonFilter);
    expect(received.get('DatasetsTeams:analysis roster')).toBe(analysis);
    expect(received.get('DatasetsTeams:analysis polygonFilter')).toBe(polygonFilter);
  });
});
