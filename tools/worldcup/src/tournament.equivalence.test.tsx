// The Tournament page against its golden (D44, D60): every case in tournament.cases.test-utils.tsx,
// played on the page, must record exactly what the golden holds (__fixtures__/tournament-goldens.json):
// the same <body> after every step, the same reads, Worker jobs, sign-ins and scrolls, the same
// localStorage at the end.
//
// Set up as when recorded: Date frozen at CLOCK, the site's modules the world's stand-ins
// (tournament.mocks.test-utils.ts), the compute Worker the world's in-thread one (the page's own
// src/bracket-client.ts makes it: the world stubs the global Worker). The page runs on a test site
// with the tracker tool (worldcup.site.test-utils.ts), so its two links into the tracker resolve;
// tournament.links.test.tsx has the site without it.
//
// The bracket comes from the site (siteApi().tournaments.load): the world answers it, and logs the
// slug asked for. D24: the alias-map help text (tournament/SetupPanel.tsx) names a synthetic pair, and
// so does the recording.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/tournament-goldens.json';
import { CLOCK, cases, grouped, S2, S3 } from './tournament.cases.test-utils';
import { Tournament } from './Tournament';
import { installTestSite, TRACKER } from './worldcup.site.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tournament.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tournament.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tournament.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./tournament.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./tournament.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./tournament.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./tournament.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./tournament.mocks.test-utils')).targetsMock(await importOriginal<object>()));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ Tournament });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/tournament-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const TOUR = '23 players, a third played, signed in and found: every tab';

beforeAll(() => {
  installTestSite([TRACKER]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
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
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the analysis in every tab, run on the Worker, with your run on the overview', () => {
    const tour = fromGoldens(goldens, TOUR)!;
    expect(tour.frames.map((f) => f.step)).toEqual([
      'mount',
      'open',
      'the Profile tab',
      'the Players tab',
      'the Bracket tab',
      'the Matches tab',
      'the Matchup tab',
      'the Overview tab',
      'dispose',
    ]);
    // every tab's frame is its own (back on the overview is the frame it opened on), and none is
    // still working or broken
    expect(new Set(tour.frames.slice(1, 7).map((f) => f.dom)).size).toBe(6);
    expect(tour.frames[7].dom).toBe(tour.frames[1].dom);
    for (const f of tour.frames.slice(1, 8)) {
      expect(f.dom).not.toContain('Working out the bracket');
      expect(f.dom).not.toContain('Something broke');
    }
    expect(tour.frames[1].dom).toContain('"Your run"');
    expect(tour.log.filter((l) => l.startsWith('worker: ') || l.startsWith('loadTournament'))).toEqual([
      `loadTournament ${S3}`,
      'worker: pairwise, 23 players, 22 rows, 120 seeds',
      'worker: draw luck, 23 players, 60 redraws',
    ]);
    const title = fromGoldens(goldens, "the mock's bracket (four players, a match played), signed out: every tab")!;
    expect(title.log).toContain("document.title TPG Tournament — Season 3 · Cellery's TPG Tools");
  });

  it('read the season the URL, the store or the switcher names', () => {
    const asked = (id: string) => fromGoldens(goldens, id)!.log.filter((l) => l.startsWith('loadTournament') || l.startsWith('location'));
    expect(asked('the season switcher: S2, then S3; the URL and the stored season follow')).toEqual([
      `loadTournament ${S3}`,
      `location /closest/tournament?t=${S3}`,
      `loadTournament ${S2}`,
      `location /closest/tournament?t=${S2}`,
      `loadTournament ${S3}`,
      `location /closest/tournament?t=${S3}`,
    ]);
    expect(asked('the URL picks the season (?t=tpgtournament2)')).toEqual([`loadTournament ${S2}`, `location /closest/tournament?t=${S2}`]);
    expect(asked("a stored season wins over a ?t= the registry doesn't know")).toEqual([`loadTournament ${S2}`, `location /closest/tournament?t=${S2}`]);
  });

  it('end with the settings, the season and who you are stored under their old keys, and the roster overrides under the World Cup’s', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect([...keys].sort()).toEqual(['tpg_tt_me', 'tpg_tt_poolsize', 'tpg_tt_redraws', 'tpg_tt_slug', 'tpg_wc_player_overrides']);
    const changed = fromGoldens(goldens, 'each setting changed and stored (possible targets, re-draws), each re-runs')!;
    expect(changed.storage).toEqual({ tpg_tt_poolsize: '2500', tpg_tt_redraws: '500' });
    const followed = fromGoldens(goldens, 'your run, signed in and found: not you, pick another, close')!;
    expect(JSON.parse(followed.storage.tpg_tt_me)).toEqual({ [S3]: 'player-d' });
  });

  it('show the alias-map help text with the synthetic pair (D24)', () => {
    const setup = fromGoldens(goldens, 'setup, signed out: no alias map, so player-bee is only a fuzzy match')!.frames.at(-2)!.dom;
    expect(setup).toContain('someone entered as "Vorn" but tracked as "Брык" will come up empty.');
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = grouped(await play(c));
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});
