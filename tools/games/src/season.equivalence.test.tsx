// The Season Explorer and its stat book against their golden (D44, D60): every case in
// season.cases.test-utils.tsx, played on the pages, must record exactly what the golden holds
// (__fixtures__/season-goldens.json, over the mock's synthetic season under the explorer's id): the
// same <body> after every step, the same requests, map calls, downloads and logs.
//
// Then what the golden can't show by itself: the Speed column's tooltip says "the host", crediting no
// person by handle (D24), and "Download everything" fetches the files with the site's fetch (siteFetch(),
// the rule for site data).
import { describe, expect, it, vi } from 'vitest';
import { fromGoldens, type Goldens, goldenRecorder, play, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/season-goldens.json';
import { grouped } from './cases.test-utils';
import { CHANNELS, equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { globalFetches } from './games.world.test-utils';
import { SeasonExplorer } from './season/SeasonExplorer';
import { SeasonStats } from './season/stats/SeasonStats';
import { seasonCases } from './season.cases.test-utils';

vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const all = seasonCases(portKit({ SeasonExplorer, SeasonStats }));

onTheTestSite([]);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/season-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);

describe.skipIf(recording())("the Speed column's tooltip (D24): the host, not a person's handle", () => {
  it('reads "From the order the host listed finders" on the Finding page', () => {
    const run = fromGoldens(goldens, 'the stat book: standings, then every section')!;
    const finding = run.frames.find((f) => f.step === 'Finding')!.dom;
    expect(finding).toContain('title="From the order the host listed finders: 1.0 is an average finder, 2.0 gets there first twice as often"');
  });
});

describe.skipIf(recording())('“Download everything” reads the files with the site’s fetch (siteFetch)', () => {
  it('fetches every file from the mock and zips them, and never calls the global fetch', async () => {
    const run = grouped(await play(all.find((c) => c.id === 'the downloads: every file, and all of them in one zip')!, { channels: CHANNELS }));
    expect(globalFetches).toBe(0);
    const files = run.log.filter((l) => /^request GET \/seasons\/mystery-gauntlet-season-1(\/files\/|\.json)/.test(l));
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect(run.log).toContain('download mystery-gauntlet-season-1-data.zip from blob:case/1');
  });
});
