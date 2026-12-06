// Analysis against its recording (D44, D60): every case in analysis.cases.test-utils.tsx must record
// exactly what the recording holds (__fixtures__/analysis-goldens.json): the same <body> after every step
// (what the map, its layers and three widgets were handed among it), the same calls on the world (the
// player directory, the community CSVs, the CSV editor's files, the location labels, the short link,
// the radius Worker's requests and replies, MapLibre's protocol registry, what the deadzones put on the
// map, My Maps, the clipboard, where the router went), and the same localStorage at the end.
//
// Set up as the recording was: the map, its context, menu, layers and option builders, TargetCard,
// DataSourcePicker and PolygonFilter are the cases' probes (@tpg-kit/map's and @tpg-kit/widgets'); the
// settings, the player lookups, the token, the community CSVs and the short link (siteApi()'s), the CSV
// editor's files and the location labels are the world's (@tpg-kit/shell/settings, sources, auth and
// api, @tpg-kit/browser/datasets, @tpg-kit/import); WASM isn't ready (every distance is @tpg-kit/geo's
// plain JS); the radius client is the tool's own (analysis/radius-client.ts),
// its Worker the world's (the global Worker) and maplibre-gl's protocol registry the world's recording
// one. The site is a test site with Cellery's home, on the Worker backend. The redirects to the page
// are the manifest's and the site's home, each the shell's redirect (ShellApp.tsx's, checked below).
//
// The radius client is the page's one (a module singleton), so the cases run here in the recording's
// order, all of them, in one module graph.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installedSite, installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import { useLocation, useNavigate } from '@solidjs/router';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JSX } from '@solidjs/web';
import { type Component, untrack } from 'solid-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import { RECORDED_VERSIONS_WITH_ROUTER, RECORDED_WITH_ROUTER } from '../../../tooling/vitest/goldens.test-utils';
import { redirectHref } from '../../../ui/shell/src/redirect';
import goldenFile from './__fixtures__/analysis-goldens.json';
import * as setups from './analysis/setups';
import { cases, type Kit, playCase } from './analysis.cases.test-utils';
import { seen } from './analysis.probes.test-utils';
import * as w from './analysis.world.test-utils';
import * as kmlOverlay from './stores/kml-overlay';
import * as polygonFilter from './stores/polygon-filter';
import tools from './tool';

vi.mock('@tpg-kit/map', async (original) => {
  const p = await import('./analysis.probes.test-utils');
  const { Map, MapDisplayOptions, LayerIcons, useMapContext, getKmlLayerOption, getPolygonFilterLayerOption } = p;
  const {
    MarkerLayer,
    CircleLayer,
    ArcLayer,
    BatchedArcLayer,
    BatchedCircleLayer,
    BatchedMarkerLayer,
    PinLayer,
    VoronoiLayer,
    PlayerVoronoiLayer,
    ContourLayer,
    RadiusLayer,
    DistanceFieldLayer,
    KmlOverlayLayer,
  } = p;
  return {
    ...(await original<object>()),
    Map,
    MapDisplayOptions,
    LayerIcons,
    useMapContext,
    getKmlLayerOption,
    getPolygonFilterLayerOption,
    MarkerLayer,
    CircleLayer,
    ArcLayer,
    BatchedArcLayer,
    BatchedCircleLayer,
    BatchedMarkerLayer,
    PinLayer,
    VoronoiLayer,
    PlayerVoronoiLayer,
    ContourLayer,
    RadiusLayer,
    DistanceFieldLayer,
    KmlOverlayLayer,
  };
});
vi.mock('@tpg-kit/widgets', async (original) => {
  const { TargetCard, DataSourcePicker, PolygonFilter } = await import('./analysis.probes.test-utils');
  return { ...(await original<object>()), TargetCard, DataSourcePicker, PolygonFilter };
});
vi.mock('@tpg-kit/shell/settings', async () => {
  const x = await import('./analysis.world.test-utils');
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
  };
});
vi.mock('@tpg-kit/shell/sources', async () => {
  const { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints } = await import('./analysis.world.test-utils');
  return { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints };
});
vi.mock('@tpg-kit/shell/auth', async (original) => ({ ...(await original<object>()), accessToken: (await import('./analysis.world.test-utils')).accessToken }));
// The site's client, with the world's community CSVs and short links (siteApi()'s two the page reads).
vi.mock('@tpg-kit/shell/api', async (original) => {
  const real = await original<typeof import('@tpg-kit/shell/api')>();
  const x = await import('./analysis.world.test-utils');
  return {
    ...real,
    siteApi: () => {
      const api = real.siteApi();
      return { ...api, community: x.community, shortLinks: { ...api.shortLinks, shorten: x.shortenUrl } };
    },
  };
});
vi.mock('@tpg-kit/browser/datasets', async (original) => ({
  ...(await original<object>()),
  loadEditorFiles: (await import('./analysis.world.test-utils')).loadEditorFiles,
}));
vi.mock('@tpg-kit/import', async (original) => ({
  ...(await original<object>()),
  identifyLocationsBatch: (await import('./analysis.world.test-utils')).identifyLocationsBatch,
}));
// WASM isn't ready: the page's initWasm resolves false, as in the recording.
vi.mock('@tpg-kit/geo-wasm', async (original) => ({
  ...(await original<object>()),
  initWasm: () => Promise.resolve(false),
  isWasmReady: () => false,
}));
// maplibre-gl's protocol registry is the world's recording one (the rest of the library as it is).
vi.mock('maplibre-gl', async (original) => {
  const real = await original<object>();
  const { protocolHost } = await import('./analysis.world.test-utils');
  return { ...real, addProtocol: protocolHost.addProtocol, removeProtocol: protocolHost.removeProtocol };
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

/** The shell's redirect (ShellApp.tsx's redirectTo, which isn't exported: the test below holds it to this). */
function redirectTo(to: string): Component {
  return () => {
    const location = useLocation();
    const navigate = useNavigate();
    // Read once, never followed: the redirect leaves from where the visitor is as it's set up.
    navigate(
      untrack(() => redirectHref(to, location)),
      { replace: true },
    );
    return null;
  };
}

const [proximity] = tools;
const HOME = '/analysis/proximity';

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Analysis tests.',
    home: HOME,
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: HOME }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const { default: Analysis } = await import('./Analysis');
/** The site's home and the manifest's redirects to the page, as the shell routes them. */
const redirects = (): Record<string, string> => ({
  '/': installedSite().home,
  ...Object.fromEntries(Object.entries(proximity.redirects ?? {}).filter(([, to]) => to === HOME)),
});
const kit = (): Kit => ({ Analysis, Frame: portFrame(), redirects: redirects(), redirectTo, stores: { polygonFilter, kmlOverlay, setups } });
const all = cases({ redirects: {} } as unknown as Kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/analysis-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});

const run = (id: string) => fromGoldens(goldens, id)!;
const at = (r: Run, step: string) => r.frames.find((f) => f.step === step)!.dom;
const RADIUS = all[12].id;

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

  it('show the radius Worker at work: made once in the run, the protocol added once; its outline, deadzones, regions and field', () => {
    const logs = all.flatMap((c) => run(c.id).log);
    expect(logs.filter((l) => l === 'radius: a Worker is made')).toHaveLength(1);
    expect(logs.filter((l) => l === 'maplibre.addProtocol tpgradius')).toHaveLength(1);
    const r = run(RADIUS);
    for (const op of ['outline', 'deadzones', 'regions', 'field']) expect(r.log.some((l) => new RegExp(`^radius ← \\d+:${op} `).test(l))).toBe(true);
    expect(at(r, 'radius:Radius: 250')).toContain('data-probe="RadiusLayer"');
    expect(at(r, 'deadzones:Style: gradient')).toContain('data-probe="DistanceFieldLayer"');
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

describe.skipIf(recording())('what the page hands over and makes', () => {
  // Each runs after the cases (their props are the last case's that showed them).
  it('the polygon filter itself', () => {
    expect(seen.PolygonFilter?.filter).toBe(polygonFilter);
  });

  it('one radius Worker, from analysis/radius.worker.ts, as an ES module', () => {
    expect(w.portWorkers).toEqual([['radius.worker.ts', { type: 'module' }]]);
  });

  it("redirects as the shell does: ShellApp's redirectTo, the site's home at /, the manifest's three to the page", () => {
    const shell = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../ui/shell/src/ShellApp.tsx'), 'utf8');
    const mine = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const body = (source: string) => /function redirectTo\(to: string\): Component \{\n[\s\S]*?\n\}\n/.exec(source)?.[0];
    expect(body(shell)).toBeDefined();
    expect(body(mine)).toBe(body(shell));
    expect(shell).toContain("{ path: '/', component: redirectTo(site.home) },");
    expect(shell).toContain('...registry.redirects.map((r) => ({ path: r.from, component: redirectTo(r.to) })),');
    expect(redirects()).toEqual({ '/': HOME, '/analysis': HOME, '/labs/analysis': HOME, '/poc/closest': HOME });
  });
});

it.skipIf(recording())("the links' map is the mock's map of areas", async () => {
  expect(w.AREA_MID).toBe((await import('@tpg-kit/client/mock')).MOCK_AREA_MAP.mid);
});
