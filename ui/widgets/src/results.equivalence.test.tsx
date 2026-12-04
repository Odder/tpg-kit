// The results widgets against their goldens (D44): every case in results.cases.test-utils.tsx,
// played over the mock services, must record exactly what the goldens hold
// (__fixtures__/results-goldens.json): the same <body> after every step, Portals included, the same body
// style, the same callback calls (the copies and downloads among them) and the same localStorage
// (the services' storage here, as the shell passes it).
//
// Set up as when recorded: the ui platform's storage, and
// Date frozen at the mock's epoch. Colours that are token references (`rgb(var(--tpg-accent-blue))` …,
// D38) are written with the dark theme's channels resolved, so the golden holds the colours themselves.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { setUiPlatform } from '@tpg-kit/ui';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from './__fixtures__/results-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { CLOCK, cases, restoreBrowser } from './results.cases.test-utils';
import { kit } from './results.kit.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/results-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

beforeAll(() => {
  setUiPlatform({ storage: localStorage });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  setUiPlatform(null);
  restoreBrowser();
  history.replaceState(null, '', '/');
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
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover every component and hook', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual([
      'ImportModal',
      'Leaderboard',
      'LeaderboardItemGroup',
      'LeaderboardItemMidpoint',
      'LeaderboardItemPoint',
      'PointDetailRow',
      'SimulatorCard',
      'SimulatorContent',
      'useLeaderboard',
      'useShowMore',
    ]);
  });

  it('pin the stored heights and the cards’ folds, nothing else', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect(keys).toEqual(new Set(['tpg_lb_height_test', 'tpg_lb_height_other', 'tpg_collapse_simulator', 'tpg_collapse_sim-test']));
  });

  it('show every result type copied and downloaded, and distances in km and in miles', () => {
    const logs = Object.values(goldens.cases).flatMap((c) => c.log);
    for (const file of ['tpg-results.tsv', 'coverage-results.tsv', 'distance-results.tsv', 'gauntlet-results.tsv'])
      expect(
        logs.some((l) => l.startsWith(`download "${file}"`)),
        file,
      ).toBe(true);
    for (const title of ['TPG Results', 'Coverage Results', 'Avg Distance Results', 'Gauntlet Results'])
      expect(
        logs.some((l) => l.startsWith(`clipboard "${title}`)),
        title,
      ).toBe(true);
    expect(logs.some((l) => l.includes('Avg Land Distance (km)'))).toBe(true);
    expect(logs.some((l) => l.includes('Avg Land Distance (mi)'))).toBe(true);
    expect(goldens.frames.some((f) => / km"/.test(f)) && goldens.frames.some((f) => / mi"/.test(f))).toBe(true);
  });

  it('ran on the mock’s clock', () => {
    expect(CLOCK).toBe(MOCK_EPOCH);
    expect(Date.now()).toBe(MOCK_EPOCH);
  });
});

describe('each component renders and behaves as recorded', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c, { channels: CHANNELS });
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
