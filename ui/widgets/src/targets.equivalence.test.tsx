// The target widgets against their goldens (D44): every case in targets.cases.test-utils.tsx,
// played over the mock services, must record exactly what the goldens hold
// (__fixtures__/targets-goldens.json): the same <body> after every step, Portals included, the same body
// style, the same callback calls and the same localStorage (the services' storage here, as the shell
// passes it).
//
// Set up as when recorded: the country map loaded from @tpg-kit/geodata first, the ui platform's
// storage, and Date frozen at the mock's epoch.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { geocode, loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setUiPlatform } from '@tpg-kit/ui';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from './__fixtures__/targets-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { CLOCK, cases } from './targets.cases.test-utils';
import { kit } from './targets.kit.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/targets-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const fetch = geodataFetch();

beforeAll(async () => {
  setUiPlatform({ storage: localStorage });
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  expect(await loadGeocoder()).toBe(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  setUiPlatform(null);
  setGeocoderPlatform(null);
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
    expect([...names].sort()).toEqual(['CoordinateInput', 'TargetCard', 'useLocationCache', 'useTargetRecents']);
  });

  it('pin the recents under both keys, the legacy history and the list', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect(keys).toEqual(new Set(['tpg_target_recents', 'tpg_target_history', 'tpg_collapse_target-test']));
  });

  it('ran on the mock’s clock and the real country map', () => {
    expect(CLOCK).toBe(MOCK_EPOCH);
    expect(Date.now()).toBe(MOCK_EPOCH);
    expect(fetch.urls.map((u) => u.split('?')[0])).toEqual([`${DATA_URL}geocoding/territories.bin`]);
    expect(geocode(48.8584, 2.2945)?.name).toBe('France');
  });
});

describe('each component renders and behaves as recorded', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
