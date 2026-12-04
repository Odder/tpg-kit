// The Hashed TPG against its recording (D44, D60): every case in hash.cases.test-utils.tsx must record
// exactly what the recording holds (__fixtures__/hash-goldens.json): the same <body> after every step (what the
// map, its layers and two widgets were handed among it, the menu's lines), the same calls on the world
// (the player directory, the community CSVs, the CSV editor's files, the location labels, the hash
// Worker's requests and replies, MapLibre's protocol registry, the field's sources and layers and the
// tiles it was asked for, the clipboard, the downloads, where the router went), and the same
// localStorage at the end (the roster's too: without IndexedDB, the KV layer keeps it there).
//
// Set up as the recording was: the map, its context, menu and layers, TargetCard and DataSourcePicker are
// the cases' probes (@tpg-kit/map's and @tpg-kit/widgets'); the settings, the player lookups, the token,
// the community CSVs (siteApi()'s), the CSV editor's files and the location labels are the world's
// (@tpg-kit/shell/settings, sources, auth and api, @tpg-kit/browser/datasets, @tpg-kit/import); the hash
// client is the tool's own (hash/hash-client.ts), its Worker the world's (the global Worker) and
// maplibre-gl's protocol registry the world's recording one. The site is a test site with Cellery's
// home, on the Worker backend.
//
// The hash client is the page's one (a module singleton: its field ids and counters run on from case to
// case), so the cases run here in the recording's order, all of them, in one module graph.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from 'solid-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/hash-goldens.json';
import { cases, type Kit, playCase } from './hash.cases.test-utils';
import * as w from './hash.world.test-utils';
import tools from './tool';

vi.mock('@tpg-kit/map', async (original) => {
  const p = await import('./hash.probes.test-utils');
  const { Map, MapDisplayOptions, LayerIcons, useMapContext } = p;
  const { MarkerLayer, CircleLayer, ArcLayer, BatchedArcLayer, BatchedCircleLayer, BatchedMarkerLayer, PinLayer, ContourLayer, GeoJsonAreaLayer } = p;
  return {
    ...(await original<object>()),
    Map,
    MapDisplayOptions,
    LayerIcons,
    useMapContext,
    MarkerLayer,
    CircleLayer,
    ArcLayer,
    BatchedArcLayer,
    BatchedCircleLayer,
    BatchedMarkerLayer,
    PinLayer,
    ContourLayer,
    GeoJsonAreaLayer,
  };
});
vi.mock('@tpg-kit/widgets', async (original) => {
  const { TargetCard, DataSourcePicker } = await import('./hash.probes.test-utils');
  return { ...(await original<object>()), TargetCard, DataSourcePicker };
});
vi.mock('@tpg-kit/shell/settings', async () => {
  const x = await import('./hash.world.test-utils');
  const {
    settings,
    setSettings,
    computeBackend,
    landOnlyDerived,
    mapTheme,
    defaultMapTheme,
    distanceFormat,
    formatDistance,
    convertDistance,
    kmFromDisplay,
    getDistanceUnitLabel,
    getSmallDistanceUnit,
  } = x;
  return {
    settings,
    setSettings,
    computeBackend,
    landOnlyDerived,
    mapTheme,
    defaultMapTheme,
    distanceFormat,
    formatDistance,
    convertDistance,
    kmFromDisplay,
    getDistanceUnitLabel,
    getSmallDistanceUnit,
  };
});
vi.mock('@tpg-kit/shell/sources', async () => {
  const { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints } = await import('./hash.world.test-utils');
  return { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints };
});
vi.mock('@tpg-kit/shell/auth', async (original) => ({ ...(await original<object>()), accessToken: (await import('./hash.world.test-utils')).accessToken }));
// The site's client, with the world's community CSVs (siteApi()'s one the page reads).
vi.mock('@tpg-kit/shell/api', async (original) => {
  const real = await original<typeof import('@tpg-kit/shell/api')>();
  const x = await import('./hash.world.test-utils');
  return { ...real, siteApi: () => ({ ...real.siteApi(), community: x.community }) };
});
vi.mock('@tpg-kit/browser/datasets', async (original) => ({
  ...(await original<object>()),
  loadEditorFiles: (await import('./hash.world.test-utils')).loadEditorFiles,
}));
vi.mock('@tpg-kit/import', async (original) => ({
  ...(await original<object>()),
  identifyLocationsBatch: (await import('./hash.world.test-utils')).identifyLocationsBatch,
}));
// maplibre-gl's protocol registry is the world's recording one (the rest of the library as it is).
vi.mock('maplibre-gl', async (original) => {
  const real = await original<{ default: object }>();
  const { protocolHost } = await import('./hash.world.test-utils');
  const lib = new Proxy(real.default, { get: (t, k) => (k === 'addProtocol' || k === 'removeProtocol' ? protocolHost[k] : Reflect.get(t, k)) });
  return { ...real, default: lib };
});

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

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Hashed TPG tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const { default: Hash } = await import('./HashProximity');
const kit = (): Kit => ({ Hash, Frame: portFrame() });
const all = cases({} as Kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/hash-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

const run = (id: string) => fromGoldens(goldens, id)!;
const at = (r: Run, step: string) => r.frames.find((f) => f.step === step)!.dom;
const FIELD = all[3].id;

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });

  it('show the hash Worker at work: one made in the run, the protocol added once; tiles, searches and counts, and the readout', () => {
    const logs = all.flatMap((c) => run(c.id).log);
    expect(logs.filter((l) => l === 'hash: a Worker is made')).toHaveLength(1);
    expect(logs.filter((l) => l === 'maplibre.addProtocol tpghash')).toHaveLength(1);
    for (const op of ['tile', 'best', 'near', 'count'])
      expect(
        logs.some((l) => l.startsWith(`hash ← {"op":"${op}"`)),
        op,
      ).toBe(true);
    const r = run(FIELD);
    expect(r.log.filter((l) => /^tile tpghash:\/\/f\d+\/\d+\/\d+\/\d+(\/marks)? → \{"bitmap":\d+/.test(l)).length).toBeGreaterThanOrEqual(8);
    // collapsed, one line; open, the latest run and the searches; the cells in reach, counted
    expect(at(r, 'the readout ticks')).toMatch(/"4 tiles in \d+ ms · [\d.]+ [kMGTP]? ?cells\/s"/);
    expect(at(r, 'click [How fast the hashing is going]')).toContain('Latest tiles');
    expect(r.log.filter((l) => l.startsWith('hash ← {"op":"count"'))).toHaveLength(6);
  });
});

describe('the page records what its recording holds', () => {
  for (const c of all)
    it(c.id, async () => {
      const k = kit();
      const theCase = cases(k).find((x) => x.id === c.id)!;
      const got = await playCase(k, theCase, { channels: CHANNELS });
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});

describe.skipIf(recording())('what the page makes', () => {
  // Runs after the cases.
  it('one hash Worker, from hash/hash.worker.ts, as an ES module', () => {
    expect(w.portWorkers).toEqual([['hash.worker.ts', { type: 'module' }]]);
  });
});
