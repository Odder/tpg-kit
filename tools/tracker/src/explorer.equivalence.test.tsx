// The Explorer against its golden (D44, D60): every case in explorer.cases.test-utils.tsx, played on
// the page, must record exactly what the golden holds (__fixtures__/explorer-goldens.json): the same
// <body> after every step (the map's props among it), the same router locations,
// the same sources, layers, paint and listeners on the map, the same tile client calls, clipboard
// writes and downloads.
//
// Set up as when recorded: Date frozen at CLOCK, the default locale pinned, the tracker and the
// settings, the geocoder and the tile client the world's stand-ins (tracker.mocks.test-utils.ts),
// <Map> the probe over @tpg-kit/map's MapProvider and 'maplibre-gl' ui/map's recording fake. The site
// ships Proximity, so the hand-offs are links (explorer.links.test.tsx has a site without it).
//
// The paint versions are numbered per page load (SubmissionLayer's module counter), so the cases run
// here in the recorded order, all of them, in one module graph.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/explorer-goldens.json';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { cases } from './explorer.cases.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./tracker.mocks.test-utils')).geocoderMock(await o()));
vi.mock('./explorer/tile-client', async () => (await import('./tracker.mocks.test-utils')).tileClientMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerExplorer } = await import('./TrackerExplorer');
const all = cases(portKit({ TrackerExplorer }));
onTheTestSite({ unpin });

const run = (id: string) => fromGoldens(goldens, id)!;
const located = (id: string) => run(id).log.filter((l) => l.startsWith('location '));
const frameAt = (id: string, step: string) => run(id).frames.find((f) => f.step === step)!.dom;

describe.skipIf(recording())('what the goldens hold', () => {
  it('queries by player, by game and by area, and the URL keeps the query', () => {
    expect(located('a query by player: the search, their card, a country, a re-used spot, the proximity link')[0]).toMatch(
      /^location \/tracker\/explore\?p=player-/,
    );
    expect(located('a query by game: a game, a season, a round; the round card; the next round; the standings copied')[0]).toMatch(
      /\?g=%7E\.Game\+[A-Z]%7E%7E&l=games$/,
    );
    const area = located('a query by area: a country, a circle from the menu, its radius, the map view');
    expect(area[0]).toMatch(/\?a=c%3A[A-Z]{2}$/);
    expect(area[1]).toMatch(/\?a=o%3A/);
    expect(area.some((l) => /\?a=v%3A/.test(l))).toBe(true);
  });

  it('shows a card for one round, one player, a pair and a spot', () => {
    const ROUND = 'a query by game: a game, a season, a round; the round card; the next round; the standings copied';
    expect(frameAt(ROUND, 'its first round')).toContain('"Standings"');
    expect(frameAt(ROUND, 'its first round')).toContain('title="Open in Proximity"');
    const PLAYER = 'a query by player: the search, their card, a country, a re-used spot, the proximity link';
    expect(frameAt(PLAYER, 'their most re-used spot')).toContain('"This submission"');
    const PAIR = 'a pair: two players head to head, from the compare button and the search';
    expect(frameAt(PAIR, 'where the page is')).toContain('title="Open both in Proximity"');
    const SPOT = 'a query by area: a country, a circle from the menu, its radius, the map view';
    expect(frameAt(SPOT, 'explore around a spot from the map menu')).toContain('"Rounds with their target here"');
  });

  it('downloads a CSV of what you are looking at', () => {
    const csv = run("a CSV of what you're looking at").log;
    expect(csv.some((l) => /^download tpg-player-[a-z]+\.csv from blob:case\/1$/.test(l))).toBe(true);
    expect(run('a CSV of everything, asked for while the countries are still coming in: it waits for them').log).toContain(
      'download tpg-everything.csv from blob:case/1',
    );
  });
});

const recorder = goldenRecorder(import.meta.url, './__fixtures__/explorer-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);
