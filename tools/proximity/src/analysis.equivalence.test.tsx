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
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import { RECORDED_VERSIONS_WITH_ROUTER, RECORDED_WITH_ROUTER } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/analysis-goldens.json';
import { cases, type Kit, playCase } from './analysis.cases.test-utils';
import { CHANNELS, HOME, kit, onTheTestSite, redirects } from './analysis.kit.test-utils';
import { seen } from './analysis.probes.test-utils';
import * as w from './analysis.world.test-utils';
import * as polygonFilter from './stores/polygon-filter';

// The stand-ins (analysis.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/map', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));
vi.mock('@tpg-kit/shell/settings', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/shell/sources', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/sources'](o)));
vi.mock('@tpg-kit/shell/auth', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/auth'](o)));
vi.mock('@tpg-kit/shell/api', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/api'](o)));
vi.mock('@tpg-kit/browser/datasets', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/browser/datasets'](o)));
vi.mock('@tpg-kit/import', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('@tpg-kit/geo-wasm', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-wasm'](o)));
vi.mock('maplibre-gl', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['maplibre-gl'](o)));

const goldens = goldenFile as unknown as Goldens;

onTheTestSite();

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
    const mine = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'analysis.kit.test-utils.tsx'), 'utf8');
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
