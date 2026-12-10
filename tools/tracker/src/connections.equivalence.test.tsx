// The Connections page against its golden (D44, D60): every case in connections.cases.test-utils.tsx,
// played on the page, must record exactly what the golden holds
// (__fixtures__/connections-goldens.json): the same <body> after every step (the map's props and the picker's among
// it), the same router locations, the same sources, layers, paint and listeners on the map, the same
// network draws, the same calls on the site, and the same localStorage at the end, the page's five
// keys among it.
//
// Set up as when recorded: Date frozen at CLOCK, the default locale pinned, the tracker, the
// settings, the shell's sources and identifyLocation the world's stand-ins (tracker.mocks.test-utils.ts),
// <Map> the probe over @tpg-kit/map's MapProvider, 'maplibre-gl' ui/map's recording fake, and the
// widgets' DataSourcePicker the picker probe. The engine is @tpg-kit/connections through the tool's
// client (connections/client.ts), on this thread as jsdom has no Worker.
//
// The client is the page's one (a module singleton), so the cases run here in the recorded order,
// all of them, in one module graph.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/connections-goldens.json';
import { cases } from './connections.cases.test-utils';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./tracker.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerConnections } = await import('./TrackerConnections');
const all = cases(portKit({ TrackerConnections }));
onTheTestSite({ unpin, proximity: false });

const run = (id: string) => fromGoldens(goldens, id)!;
const located = (id: string) => run(id).log.filter((l) => l.startsWith('location '));
const frameAt = (id: string, step: string) => run(id).frames.find((f) => f.step === step)!.dom;

describe.skipIf(recording())('what the goldens hold', () => {
  it('finds the nine-hop chain end to end, two of them, and every hop in between', () => {
    const PATH = 'a path: from one player, their ripple, then a chain to the furthest; every chain, pins, paging, swap, Surprise me';
    expect(frameAt(PATH, 'the furthest away: Player-I')).toContain('"All 2 chains"');
    expect(located(PATH)[1]).toBe('location /tracker/connections?within=100&min=10&from=player-m&to=player-i');
  });

  it('splits the continent at 10 m and joins the island at 500 m', () => {
    const WITHIN = 'within: 10 m splits the continent, 500 m joins the island, the slider; the minimum points';
    expect(frameAt(WITHIN, 'linked at 10 m')).toContain('"4"');
    expect(frameAt(WITHIN, '500 m')).toContain('"18"');
  });

  it('keeps the five keys, and only those of its own', () => {
    const RELOAD = 'a reload: the network, my list, 500 m and 5 points come back from storage';
    expect(
      Object.keys(run(RELOAD).storage)
        .filter((k) => k.startsWith('tpg_connections_'))
        .sort(),
    ).toEqual(['tpg_connections_min_points', 'tpg_connections_roster', 'tpg_connections_scope', 'tpg_connections_within', 'tpg_connections_workspace']);
  });
});

const recorder = goldenRecorder(import.meta.url, './__fixtures__/connections-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);
