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
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/closest-goldens.json';
import { cases, type Kit, playCase } from './closest.cases.test-utils';
import { seen } from './closest.probes.test-utils';
import * as w from './closest.world.test-utils';
import * as closest from './stores/closest';
import * as kmlOverlay from './stores/kml-overlay';
import * as polygonFilter from './stores/polygon-filter';
import * as targets from './stores/targets';
import tools from './tool';

vi.mock('@tpg-kit/map', async (original) => {
  const p = await import('./closest.probes.test-utils');
  const { Map, MapDisplayOptions, LayerIcons, getKmlLayerOption, getPolygonFilterLayerOption } = p;
  const {
    MarkerLayer,
    CircleLayer,
    ArcLayer,
    BatchedArcLayer,
    BatchedCircleLayer,
    BatchedMarkerLayer,
    VoronoiLayer,
    PlayerVoronoiLayer,
    ContourLayer,
    KmlOverlayLayer,
  } = p;
  return {
    ...(await original<object>()),
    Map,
    MapDisplayOptions,
    LayerIcons,
    getKmlLayerOption,
    getPolygonFilterLayerOption,
    MarkerLayer,
    CircleLayer,
    ArcLayer,
    BatchedArcLayer,
    BatchedCircleLayer,
    BatchedMarkerLayer,
    VoronoiLayer,
    PlayerVoronoiLayer,
    ContourLayer,
    KmlOverlayLayer,
  };
});
vi.mock('@tpg-kit/widgets', async (original) => {
  const { TargetCard, DataSourcePicker, PolygonFilter, DatasetsPlayers, TeamManagementModal } = await import('./closest.probes.test-utils');
  return { ...(await original<object>()), TargetCard, DataSourcePicker, PolygonFilter, DatasetsPlayers, TeamManagementModal };
});
vi.mock('@tpg-kit/shell/settings', async () => {
  const x = await import('./closest.world.test-utils');
  const {
    settings,
    setSettings,
    computeBackend,
    landOnlyDerived,
    mapTheme,
    distanceFormat,
    formatDistance,
    convertDistance,
    kmFromDisplay,
    getDistanceUnitLabel,
  } = x;
  return {
    settings,
    setSettings,
    computeBackend,
    landOnlyDerived,
    mapTheme,
    distanceFormat,
    formatDistance,
    convertDistance,
    kmFromDisplay,
    getDistanceUnitLabel,
  };
});
vi.mock('@tpg-kit/shell/sources', async () => {
  const { fetchPlayers, findPlayerByName, fetchPlayerData } = await import('./closest.world.test-utils');
  return { fetchPlayers, findPlayerByName, fetchPlayerData };
});
vi.mock('@tpg-kit/geocoder', async (original) => {
  const x = await import('./closest.world.test-utils');
  return { ...(await original<object>()), loadGeocoder: x.loadGeocoder, geocoderReady: x.geocoderReadyReadable };
});
vi.mock('@tpg-kit/import', async (original) => ({
  ...(await original<object>()),
  identifyLocationsBatch: (await import('./closest.world.test-utils')).identifyLocationsBatch,
}));
vi.mock('@tpg-kit/targets', async (original) => ({
  ...(await original<object>()),
  getLandSeedPool: (await import('./closest.world.test-utils')).getLandSeedPool,
}));
// The page's accelerators resolve without loading; geo-wasm's init (the strategy Worker's) is the real one.
vi.mock('@tpg-kit/geo-wasm', async (original) => ({
  ...(await original<object>()),
  initWasm: () => Promise.resolve(false),
  initPointProximity: () => Promise.resolve(false),
  isPointProximityReady: () => false,
}));

const goldens = goldenFile as unknown as Goldens;
/** The dark theme's channels: the widgets' colours that became token references (D38) resolve to the recorded literals. */
const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** The test's Frame: the site's services with the world's settings, and the map's settings (the mock's). */
function portFrame(): (props: { children: JSX.Element }) => JSX.Element {
  const { services } = createMockServices();
  const theirs: Services = {
    ...services,
    settings: {
      ...services.settings,
      mapTheme: w.mapTheme,
      distanceFormat: w.distanceFormat,
      formatDistance: w.formatDistance,
      convertDistance: w.convertDistance,
      kmFromDisplay: w.kmFromDisplay,
      getDistanceUnitLabel: w.getDistanceUnitLabel,
    },
  };
  const { settings } = createMockMapSettings();
  return (props) => (
    <ServicesProvider services={theirs}>
      <MapSettingsProvider settings={settings}>{props.children}</MapSettingsProvider>
    </ServicesProvider>
  );
}

const { default: Closest } = await import('./Closest');
const kit: Kit = { Closest, Frame: portFrame(), stores: { closest, targets, polygonFilter, kmlOverlay } };
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/closest-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the classic Closest tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const run = (id: string) => fromGoldens(goldens, id)!;
const at = (r: Run, step: string) => r.frames.find((f) => f.step === step)!.dom;
const GROUP = 'group: three teams from storage, the views, a member disabled, my team and the strategy, its two modals, the algorithm';
const SINGLE = 'single: a dataset against a point target; rows selected; the layers and their settings; a point ignored and back';

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.20',
      jsdom: '31.0.1',
      'vite-plugin-solid': '2.11.17',
      vitest: '5.1.2',
      'babel-preset-solid': '1.9.19',
      '@solidjs/router': '1.0.3',
    });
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
