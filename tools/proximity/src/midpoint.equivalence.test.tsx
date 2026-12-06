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
import { installSite } from '@tpg-kit/shell';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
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
import MidpointCities from './MidpointCities';
import MidpointContours from './MidpointContours';
import MidpointEgg from './MidpointEgg';
import MidpointMulti from './MidpointMulti';
import MidpointSingle from './MidpointSingle';
import { cases, type Kit } from './midpoint.cases.test-utils';
import { received } from './midpoint.probes.test-utils';
import { pinLocale, SITE_DATA } from './midpoint.world.test-utils';
import * as analysis from './stores/analysis';
import * as polygonFilter from './stores/polygon-filter';
import { midpointTargets } from './stores/targets';
import tools from './tool';

vi.mock('@tpg-kit/shell/settings', async () => {
  const w = await import('./midpoint.world.test-utils');
  return {
    mapTheme: w.mapTheme,
    computeBackend: w.computeBackend,
    setSettings: w.setSettings,
    landOnlyDerived: w.landOnlyDerived,
    filterLandOnly: w.filterLandOnly,
    distanceUnit: w.distanceUnit,
    distanceFormat: w.distanceFormat,
    formatDistance: w.formatDistance,
    convertDistance: w.convertDistance,
    kmFromDisplay: w.kmFromDisplay,
    getDistanceUnitLabel: w.getDistanceUnitLabel,
    intervalPresets: w.intervalPresets,
    ringPresets: w.ringPresets,
  };
});
vi.mock('@tpg-kit/geo-wasm', async (original) => {
  const w = await import('./midpoint.world.test-utils');
  return {
    ...(await original<object>()),
    initWasm: w.initWasm,
    isWasmReady: w.isWasmReady,
    wasmFindTopMidpoints: w.wasmFindTopMidpoints,
    wasmComputeAllMidpointsFast: w.wasmComputeAllMidpointsFast,
    wasmGenerateMergedContours: w.wasmGenerateMergedContours,
    initDelusional: w.initDelusional,
    isDelusionalReady: w.isDelusionalReady,
    delusionalFindTopMidpoints: w.delusionalFindTopMidpoints,
  };
});
vi.mock('@tpg-kit/geo-gpu', async (original) => {
  const w = await import('./midpoint.world.test-utils');
  return {
    ...(await original<object>()),
    initGpu: w.initGpu,
    isGpuReady: w.isGpuReady,
    isGpuAvailable: w.isGpuAvailable,
    gpuFindTopMidpoints: w.gpuFindTopMidpoints,
  };
});
vi.mock('@tpg-kit/geocoder', async (original) => ({ ...(await original<object>()), loadGeocoder: (await import('./midpoint.world.test-utils')).loadGeocoder }));
vi.mock('@tpg-kit/import', async (original) => ({
  ...(await original<object>()),
  identifyLocationsBatch: (await import('./midpoint.world.test-utils')).identifyLocationsBatch,
}));
vi.mock('@tpg-kit/geo', async (original) => {
  const w = await import('./midpoint.world.test-utils');
  return {
    ...(await original<object>()),
    runTPGSimulation: w.runTPGSimulation,
    runCoverageSimulation: w.runCoverageSimulation,
    runDistanceSimulationPerTeam: w.runDistanceSimulationPerTeam,
    runGauntletSimulation: w.runGauntletSimulation,
    runDistanceSimulation: w.runDistanceSimulation,
  };
});
vi.mock('@tpg-kit/map', async (original) => ({ ...(await original<object>()), ...(await import('./midpoint.probes.test-utils')).mapProbes }));
vi.mock('@tpg-kit/widgets', async (original) => ({ ...(await original<object>()), ...(await import('./midpoint.probes.test-utils')).widgetProbes }));

const goldens = goldenFile as unknown as Goldens;
/** The dark theme's channels: the real Leaderboard's colours are token references (D38) that keep the recorded values. */
const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** The widgets' services the real Leaderboard reads: the mock's, with the world's distances. */
function Frame(props: { children: JSX.Element }): JSX.Element {
  return <ServicesFrame>{props.children}</ServicesFrame>;
}
let ServicesFrame: (props: { children: JSX.Element }) => JSX.Element = (p) => p.children;

const kit: Kit = {
  pages: { single: MidpointSingle, multi: MidpointMulti, cities: MidpointCities, egg: MidpointEgg, contours: MidpointContours },
  Frame,
  reset: () => {
    analysis.setTeams(() => []);
    midpointTargets.setTargets(() => [{ id: 'reset', input: '', coord: null, lineEndInput: '', lineEnd: null }]);
    midpointTargets.setTargetMode('point');
    midpointTargets.setCircleRadius(500);
  },
};
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/midpoint-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});

let undo: (() => void)[] = [];
const played: Record<string, Run> = {};
beforeAll(async () => {
  undo = [pinLocale()];
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Midpoint tests.',
    home: '/midpoint/single',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
    platform: { dataUrl: SITE_DATA },
  });
  const w = await import('./midpoint.world.test-utils');
  const { ServicesProvider } = await import('@tpg-kit/widgets');
  const { services } = createMockServices();
  const theirs = {
    ...services,
    settings: {
      ...services.settings,
      formatDistance: w.formatDistance,
      convertDistance: w.convertDistance,
      kmFromDisplay: w.kmFromDisplay,
      getDistanceUnitLabel: w.getDistanceUnitLabel,
    },
  };
  ServicesFrame = (p) => <ServicesProvider services={theirs}>{p.children}</ServicesProvider>;
});
afterAll(() => {
  for (const u of undo) u();
});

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
