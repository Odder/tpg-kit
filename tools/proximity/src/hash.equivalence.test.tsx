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
import { describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, type Run, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import { RECORDED_VERSIONS_WITH_ROUTER, RECORDED_WITH_ROUTER } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/hash-goldens.json';
import { cases, type Kit, playCase } from './hash.cases.test-utils';
import { CHANNELS, kit, onTheTestSite } from './hash.kit.test-utils';
import * as w from './hash.world.test-utils';

// The stand-ins (hash.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/map', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));
vi.mock('@tpg-kit/shell/settings', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/shell/sources', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/sources'](o)));
vi.mock('@tpg-kit/shell/auth', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/auth'](o)));
vi.mock('@tpg-kit/shell/api', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/api'](o)));
vi.mock('@tpg-kit/browser/datasets', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/browser/datasets'](o)));
vi.mock('@tpg-kit/import', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('maplibre-gl', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['maplibre-gl'](o)));

const goldens = goldenFile as unknown as Goldens;

onTheTestSite();

const all = cases({} as Kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/hash-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});

const run = (id: string) => fromGoldens(goldens, id)!;
const at = (r: Run, step: string) => r.frames.find((f) => f.step === step)!.dom;
const FIELD = all[3].id;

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
