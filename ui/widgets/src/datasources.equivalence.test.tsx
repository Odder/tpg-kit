// The data-source widgets against their goldens (D44): every case in
// datasources.cases.test-utils.tsx, played over the mock services, must record exactly what the
// goldens hold (__fixtures__/datasources-goldens.json): the same <body> after every step, Portals
// included, the same
// body style, the same callback calls (with what the mock's sources kept) and the same localStorage
// (the services' storage here, as the shell passes it: the pickers' selections).
//
// Set up as when recorded: the country map loaded from @tpg-kit/geodata first (the picker
// preloads it) and Date frozen at the mock's epoch.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { geocode, loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from './__fixtures__/datasources-goldens.json';
import { CLOCK, cases } from './datasources.cases.test-utils';
import { kit } from './datasources.kit.test-utils';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { RECORDED_WITH_ROUTER, VERSIONS_WITH_ROUTER } from './recorded-with.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/datasources-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
const fetch = geodataFetch();

beforeAll(async () => {
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  expect(await loadGeocoder()).toBe(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  setGeocoderPlatform(null);
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual(VERSIONS_WITH_ROUTER);
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover every component', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual(['DataSourcePicker', 'PolygonFilter', 'TrackerPausedNotice', 'UserSearch']);
  });

  it('pin the selections under their key, every kind of them (and an unreadable one, left alone)', () => {
    const stored = Object.values(goldens.cases).flatMap((c) => Object.entries(c.storage));
    const kinds = new Set(
      stored
        .filter(([key]) => key.startsWith('tpg_selection_'))
        .map(([, value]) => {
          try {
            const s = JSON.parse(value) as { mode: string; csvSourceType?: string };
            return `${s.mode}${s.csvSourceType ? `:${s.csvSourceType}` : ''}`;
          } catch {
            return 'unreadable';
          }
        }),
    );
    expect(kinds).toEqual(new Set(['user', 'community', 'csv:editor', 'csv:upload', 'unreadable']));
    // the mock's own sources kept theirs too: the recents and an upload's text
    const kept = new Set(
      Object.values(goldens.cases).flatMap((c) =>
        c.log.filter((l) => l.startsWith('the sources\' storage {"')).flatMap((l) => Object.keys(JSON.parse(l.slice("the sources' storage ".length)))),
      ),
    );
    expect([...kept].sort()).toEqual(['tpg_csv_r', 'tpg_csv_up', 'tpg_recent_datasets']);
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

// The My Maps cases' recordings hold a frame with "loading…", between the import and its answer. The
// cases' filter holds that answer until the next step lets it go, so the frame is there however slow
// the machine is. Here the page stalls 20 ms after every step, more than a timer in the mock had (5 ms):
// one that answered by itself would answer before the frame is taken, and the recording would differ.
describe.skipIf(recording())('the My Maps cases record the same on a slow machine', () => {
  const stall = (ms: number) => {
    const until = performance.now() + ms;
    while (performance.now() < until);
  };
  const mine = all.filter((c) => c.id.startsWith('PolygonFilter My Maps: '));

  it('are three', () => {
    expect(mine).toHaveLength(3);
  });

  for (const c of mine)
    it(c.id, async () => {
      const slow = {
        ...c,
        steps: c.steps?.map((s) => ({
          name: s.name,
          act: async (log: Parameters<typeof s.act>[0]) => {
            await s.act(log);
            stall(20);
          },
        })),
      };
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, await play(slow))).toBeNull();
    });
});
