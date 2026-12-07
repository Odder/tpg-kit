// The classic Closest against its recording (D44, D60): every case in closest.cases.test-utils.tsx must
// record exactly what the recording holds (__fixtures__/closest-goldens.json):
// the same <body> after every step (what the map, its layers and five widgets were handed among it), the
// same calls on the world (the directory, the geocoder, the location labels, the land pool, the strategy's
// runs and replies, My Maps), and the same localStorage at the end, the page's keys among it.
//
// Set up as the recording was: the map, its menu, layers and option builders, TargetCard, DataSourcePicker,
// PolygonFilter, DatasetsPlayers and TeamManagementModal are the cases' probes (@tpg-kit/map's and
// @tpg-kit/widgets'); the settings, the player directory, the geocoder, the location labels and the land
// seed pool are the world's (@tpg-kit/shell/settings and sources, @tpg-kit/geocoder, @tpg-kit/import,
// @tpg-kit/targets); the page's initWasm and the indexed backend resolve without loading (no accelerator:
// every distance is @tpg-kit/geo's plain JS); the strategy is the tool's own
// client (closest/strategy-client.ts), its Worker the world's (the global Worker), on geo-wasm's real
// kernel. The site is a test site with Cellery's name, on the Worker backend, so the stores' My Maps go
// through the global fetch, the world's. The widgets the page renders itself read the world's settings
// through the site's services.
//
// The strategy client is the page's one (a module singleton), so the cases run here in the recording's
// order, all of them, in one module graph.
import { describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import { RECORDED_VERSIONS_WITH_ROUTER, RECORDED_WITH_ROUTER } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/closest-goldens.json';
import { cases, playCase } from './closest.cases.test-utils';
import { CHANNELS, kit, onTheTestSite } from './closest.kit.test-utils';
import { seen } from './closest.probes.test-utils';
import * as w from './closest.world.test-utils';
import * as closest from './stores/closest';
import * as polygonFilter from './stores/polygon-filter';

// The stand-ins (closest.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/map', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));
vi.mock('@tpg-kit/shell/settings', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/shell/sources', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/sources'](o)));
vi.mock('@tpg-kit/geocoder', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geocoder'](o)));
vi.mock('@tpg-kit/import', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('@tpg-kit/targets', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/targets'](o)));
vi.mock('@tpg-kit/geo-wasm', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-wasm'](o)));

const goldens = goldenFile as unknown as Goldens;

const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/closest-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});

onTheTestSite();

const run = (id: string) => fromGoldens(goldens, id)!;
const at = (r: Run, step: string) => r.frames.find((f) => f.step === step)!.dom;
const GROUP = 'group: three teams from storage, the views, a member disabled, my team and the strategy, its two modals, the algorithm';
const SINGLE = 'single: a dataset against a point target; rows selected; the layers and their settings; a point ignored and back';

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual(RECORDED_VERSIONS_WITH_ROUTER);
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });

  it('show the strategy run on the real kernel: a Worker made once, four runs, each done with its recommendations', () => {
    const r = run(GROUP);
    expect(r.log.filter((l) => l === 'strategy: a Worker is made')).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith('strategy ← '))).toHaveLength(4);
    expect(r.log.filter((l) => /^strategy → \d+:done 2 recommendations$/.test(l))).toHaveLength(4);
    expect(at(r, 'team-a is mine')).toContain('"Submit next"');
    expect(at(r, 'click "Technical"')).toContain('"Technical"');
    expect(at(r, 'click "Show simulation details"')).toContain('"Strategy details"');
  });

  it("show the page's title, and the map's layers drawn", () => {
    const r = run(SINGLE);
    expect(r.log).toContain("document.title Closest · Single · Cellery's TPG Tools");
    for (const layer of ['VoronoiLayer', 'ContourLayer', 'BatchedArcLayer', 'CircleLayer', 'MarkerLayer'])
      expect(at(r, 'contour: 800 km')).toContain(`data-probe="${layer}"`);
  });
});

describe('the page records what its recording holds', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await playCase(kit, c, { channels: CHANNELS });
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});

describe.skipIf(recording())('what the page hands the widgets and makes', () => {
  // Each runs after the cases (their props are the last case's that showed them).
  it('the stores themselves: the polygon filter, the players and the groups', () => {
    expect(seen.PolygonFilter?.filter).toBe(polygonFilter);
    expect(seen.DatasetsPlayers?.roster).toBe(closest);
    expect(seen.DatasetsPlayers?.polygonFilter).toBe(polygonFilter);
    expect(seen.TeamManagementModal?.roster).toBe(closest);
  });

  it('one strategy Worker, from closest/strategy.worker.ts, as an ES module', () => {
    expect(w.portWorkers).toEqual([['strategy.worker.ts', { type: 'module' }]]);
  });
});

it.skipIf(recording())("the links' map is the mock's map of areas", async () => {
  expect(w.AREA_MID).toBe((await import('@tpg-kit/client/mock')).MOCK_AREA_MAP.mid);
});
