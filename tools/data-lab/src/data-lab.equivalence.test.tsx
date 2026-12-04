// The Data Lab against its golden (D44, D60): every case in data-lab.cases.test-utils.tsx, played on
// the page, must record exactly what the golden holds (__fixtures__/data-lab-goldens.json): the same
// <body> after every step, the same requests to the games API and the same warnings, the same
// localStorage at the end.
//
// Set up as when recorded: the locale pinned; the games are siteApi().games, the world's official API
// over the mock's games; the land is @tpg-kit/targets' country list over the geocoder's maps off disk;
// formatDistance is the world's stand-in (@tpg-kit/shell/settings'); the map and its layers are the
// cases' probe (@tpg-kit/map's six the page uses). The site is a test site with Cellery's name, for
// the page's title.
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/data-lab-goldens.json';
import { cases } from './data-lab.cases.test-utils';
import { pinLocale } from './data-lab.world.test-utils';
import { DataLab } from './DataLab';
import tool from './tool';

vi.mock('@tpg-kit/shell/api', async () => {
  const world = await import('./data-lab.world.test-utils');
  return { siteApi: () => ({ games: world.games }) };
});
vi.mock('@tpg-kit/shell/settings', async () => ({ formatDistance: (await import('./data-lab.world.test-utils')).formatDistance }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ DataLab });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/data-lab-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const TOUR = 'World TPG, all seasons, against land and the rule: the simulation, then the verdict';

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Data Lab tests.',
    home: '/labs/data',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  unpin();
  vi.unstubAllGlobals();
});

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

  it('show the simulation done and a verdict, from 100 000 simulated seasons, after the reads it needs', () => {
    const tour = fromGoldens(goldens, TOUR)!;
    const opened = tour.frames.find((f) => f.step === 'open')!.dom;
    expect(opened).toContain('"Something’s off"');
    expect(opened).toContain('100,000');
    expect(opened).not.toContain('until the rule-aware seasons finish');
    expect(tour.log.slice(0, 2)).toEqual(['GET games', 'GET rounds/1']);
    // season 5's ten finished rounds: their submissions, for the median rule
    expect(tour.log.filter((l) => l.startsWith('GET submissions/game/1/round/'))).toHaveLength(10);
    expect(tour.log).toContain("document.title Data Lab · Cellery's TPG Tools");
  });

  it('end with the page’s three keys only, under their old names', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect([...keys].sort()).toEqual(['tpg_labs_data_continent_model', 'tpg_labs_data_game', 'tpg_labs_data_null_model']);
    const models = fromGoldens(goldens, 'the null models and the continent models, by land')!;
    expect(models.storage).toEqual({ tpg_labs_data_null_model: 'area', tpg_labs_data_game: '1', tpg_labs_data_continent_model: 'split' });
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
