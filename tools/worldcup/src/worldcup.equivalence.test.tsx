// The World Cup page against its golden (D44, D60): every case in worldcup.cases.test-utils.tsx,
// played on the page, must record exactly what the golden holds (__fixtures__/worldcup-goldens.json):
// the same <body> after every step, the same reads, Worker jobs and scrolls, the same localStorage at
// the end.
//
// Set up as when recorded: Date frozen at CLOCK, the site's modules the world's stand-ins
// (worldcup.mocks.test-utils.ts), the compute Worker the world's in-thread one (the page's own
// src/client.ts makes it: the world stubs the global Worker). The page runs on a test site with the
// tracker tool (worldcup.site.test-utils.ts), so its two links into the tracker resolve;
// worldcup.links.test.tsx has the site without it.
//
// Then what the recording doesn't hold: the page asks the site's Worker for the cup's config once,
// when it opens, links the masthead to the config's page, hands the Bribe Tracker the config's
// organiser, and reports a config it can't read.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/worldcup-goldens.json';
import { button, CLOCK, CSV, cases, grouped, local, pageCase, quiet, tab } from './worldcup.cases.test-utils';
import { installTestSite, TRACKER } from './worldcup.site.test-utils';
import { CONFIG, configAsks } from './worldcup.world.test-utils';
import { WorldCup } from './WorldCup';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./worldcup.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./worldcup.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./worldcup.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./worldcup.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./worldcup.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./worldcup.mocks.test-utils')).targetsMock(await importOriginal<object>()));

const goldens = goldenFile as unknown as Goldens;
const kit = { WorldCup };
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/worldcup-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const TOUR = 'a cup in its group stage: the forecast, then every tab';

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

  it('show the forecast in every tab, run on the Worker, the masthead linked to the cup’s page', () => {
    const tour = fromGoldens(goldens, TOUR)!;
    expect(tour.frames.map((f) => f.step)).toEqual([
      'mount',
      'open',
      'the data arrives',
      'the Odds tab',
      'the Groups tab',
      'the Players tab',
      'the Bracket tab',
      'the Matches tab',
      'the Head to Head tab',
      'the Bribe Tracker™ tab',
      'the title',
      'dispose',
    ]);
    for (const f of tour.frames.slice(0, -1)) expect(f.dom).toContain(`href="${CONFIG.pageUrl}"`);
    // every tab's frame is its own, and none is the "waiting" one
    expect(new Set(tour.frames.slice(2, 10).map((f) => f.dom)).size).toBe(8);
    for (const f of tour.frames.slice(2, 10)) expect(f.dom).not.toContain('Waiting for the first forecast run');
    expect(tour.log.filter((l) => l.startsWith('worker: '))).toEqual([
      'worker: simulate 240 tournaments, 68 players, 150 seeds',
      'worker: the draw lottery, 68 players, 600 tournaments',
      'worker: analytics, 68 players, 67 rows, 150 seeds',
    ]);
    expect(tour.log).toContain("document.title TPG World Cup 2026 · Cellery's TPG Tools");
  });

  it("forecast the mock's cup in the recording: 17 groups, 68 players, every frame after the data", () => {
    for (const id of ["the mock's cup (17 groups of four, in its group stage), on the local source", 'no gate: the tracker source, imported']) {
      const run = fromGoldens(goldens, id)!;
      for (const f of run.frames) expect(f.dom, `${id}: ${f.step}`).not.toContain('Something broke while building the forecast');
      expect(run.log.filter((l) => l.startsWith('worker: '))).toEqual([
        'worker: simulate 240 tournaments, 68 players, 150 seeds',
        'worker: the draw lottery, 68 players, 600 tournaments',
        'worker: analytics, 68 players, 67 rows, 150 seeds',
      ]);
    }
  });

  it("hold numbers and times in en-US and UTC, not the machine's locale", () => {
    const all = goldens.frames.join('\n');
    // the settings' choices and the import's rows, with en-US's thousands separator
    for (const n of ['"1,234"', '"2,000"', '"10,000"']) expect(all).toContain(n);
    expect(all).not.toMatch(/"\d{1,3}\.\d{3}"/);
    // the data's time: CLOCK (16:30 UTC) in en-US, 2-digit
    const tour = fromGoldens(goldens, TOUR)!;
    expect(tour.frames[2].dom).toContain('"04:30 PM"');
  });

  it('end with the three settings and the overrides stored, under their old keys', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    expect([...keys].sort()).toEqual(['tpg_wc_iterations', 'tpg_wc_lottery', 'tpg_wc_player_overrides', 'tpg_wc_poolsize']);
    const changed = fromGoldens(goldens, "each setting changed and stored, while the CSV can't be fetched (each change re-runs, and fails)")!;
    expect(changed.storage).toEqual({ tpg_wc_iterations: '2000', tpg_wc_poolsize: '10000', tpg_wc_lottery: '10000' });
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

describe.skipIf(recording())("beyond the recording: the cup's config from the site's Worker", () => {
  it('is asked once, when the page opens, and the masthead links to its page', async () => {
    const run = await play(pageCase(kit, 'the config', { ...local(CSV.groups), gated: true }, () => []));
    expect(configAsks.count).toBe(1);
    expect(run.frames[0].dom).toContain(`href="${CONFIG.pageUrl}"`);
  });

  it("hands the Bribe Tracker the config's organiser; a config without one says “the organiser”", async () => {
    const want = fromGoldens(goldens, TOUR)!.frames.find((f) => f.step === 'the Bribe Tracker™ tab')!.dom;
    const named = (want.match(/organiser-a/g) ?? []).length;
    expect(named).toBeGreaterThan(0);
    const { organiser: _, ...unnamed } = CONFIG;
    const run = grouped(await play(pageCase(kit, 'no organiser', { ...local(CSV.groups), config: unnamed }, () => [tab('Bribe Tracker™')])));
    const got = run.frames.at(-2)!.dom;
    expect(got).not.toContain('organiser-a');
    expect((got.match(/the organiser/g) ?? []).length).toBe(named);
    expect(got.replace(/the organiser/g, 'organiser-a')).toBe(want);
  });

  it("reports a config it can't read, with no link, and asks again on Retry", async () => {
    let asked = 0;
    const c = pageCase(kit, 'the config fails', { ...local(CSV.groups), config: 'fails' }, (world) => [
      quiet('the Worker answers again; retry', () => {
        asked = configAsks.count;
        world().setup.config = CONFIG;
        button('Retry').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }),
    ]);
    const run = grouped(await play(c));
    const failed = run.frames[1].dom;
    expect(failed).toContain('"Something broke while building the forecast: "');
    expect(failed).toContain('"World Cup config fetch failed (HTTP 503)"');
    expect(failed).not.toContain(`href="${CONFIG.pageUrl}"`);
    // asked when the page opened, and again by the retry
    expect(asked).toBeGreaterThanOrEqual(1);
    expect(configAsks.count).toBe(asked + 1);
    expect(run.frames[2].dom).toContain(`href="${CONFIG.pageUrl}"`);
    expect(run.frames[2].dom).not.toContain('Something broke');
    expect(run.frames[2].dom).toBe(fromGoldens(goldens, TOUR)!.frames[2].dom);
  });
});
