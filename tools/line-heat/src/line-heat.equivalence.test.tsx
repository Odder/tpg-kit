// Line Heat against its golden (D44, D60): every case in line-heat.cases.test-utils.tsx, played on the
// page, must record exactly what the golden holds (__fixtures__/line-heat-goldens.json): the same
// <body> after every step, the same runs asked for, map calls, board reads and host-data check, the
// same localStorage at the end.
//
// Set up as when recorded: the locale pinned and performance.now the world's stepping clock; the run
// is the world's canned one (./client mocked: the client and the Worker have their own goldens,
// line-heat.worker.test.ts); the board is siteApi().leaderboards.loadSnapshot, the world's; the map and
// its arc layer are the cases' probe (@tpg-kit/map's three the page uses). The host's contexts are read
// for real, by @tpg-kit/browser/host's readKvState, from the world's synthetic host database
// (fake-indexeddb). The site is a test site with Cellery's name, for the page's title.
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/line-heat-goldens.json';
import { cases } from './line-heat.cases.test-utils';
import { pinLocale, stepClock } from './line-heat.world.test-utils';
import { LineHeat } from './LineHeat';
import tool from './tool';

vi.mock('@tpg-kit/shell/api', async () => {
  const world = await import('./line-heat.world.test-utils');
  return { siteApi: () => ({ leaderboards: { loadSnapshot: world.loadSnapshot } }) };
});
vi.mock('./client', async () => ({ runLineHeat: (await import('./line-heat.world.test-utils')).runLineHeat }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ LineHeat });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/line-heat-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const PRESET = 'European Lines, the preset: a run, the cursor, each view, the sample and the real rounds';
const HOST_DB = "the host database: the contexts' line generators, read before the v1 store";
const V1 = "the v1 store, when there's no host database";

let undo: (() => void)[] = [];
beforeAll(() => {
  undo = [pinLocale(), stepClock()];
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Line Heat tests.',
    home: '/analysis/lines',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  for (const u of undo) u();
});

const options = (dom: string) => [...dom.matchAll(/<option value="([^"]*)">\n\s*"([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the preset run and painted, the board read, the title', () => {
    const run = fromGoldens(goldens, PRESET)!;
    expect(run.log[0]).toMatch(/^run 2000 rounds: \{"targetMode":"line","targetCount":60,"area":"countries"/);
    expect(run.log.some((l) => l.startsWith('map addSource line-heat-source image:30x24:'))).toBe(true);
    expect(run.log).toContain('loadSnapshot european-lines');
    expect(run.log).toContain("document.title Line Heat · Cellery's TPG Tools");
  });

  it('read the host database first, the v1 store when there is none, and write to neither', () => {
    const fromDb = options(fromGoldens(goldens, HOST_DB)!.frames.find((f) => f.step === 'open')!.dom);
    expect(fromDb).toEqual([
      'preset:european-lines European Lines',
      'ctx:ctx-a:gen-long Lines League — Long lines',
      'ctx:ctx-a:gen-short Lines League — Short lines',
      'ctx:ctx-b:legacy Far Lines',
    ]);
    // the v1 copy's first context was renamed after the move: the page read the host database
    const fromV1 = options(fromGoldens(goldens, V1)!.frames.find((f) => f.step === 'open')!.dom);
    expect(fromV1).toEqual(fromDb);
    for (const c of Object.values(goldens.cases)) {
      expect(c.log.filter((l) => l.startsWith('host data unchanged'))).toEqual(['host data unchanged by the read: true']);
      expect(JSON.stringify(c)).not.toContain('the v1 copy');
    }
  });

  it('end with the page’s settings and its sidebar only, under their old keys (the host’s marker where the case set it)', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect([...keys].sort()).toEqual(['tpg_host_v2', 'tpg_lineheat', 'tpg_sidebar_line-heat']);
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});
