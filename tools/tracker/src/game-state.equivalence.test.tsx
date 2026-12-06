// The Game State page against its golden (D44, D60): every case in game-state.cases.test-utils.tsx,
// played on the page, must record exactly what the golden holds (__fixtures__/game-state-goldens.json):
// the same <body> after every step (the map's props among it), the same sources, layers and listeners
// on the map, the same localStorage (the sidebar's and the cards').
//
// Set up as when recorded: Date frozen at CLOCK, the default locale pinned, the settings the world's
// stand-in (tracker.mocks.test-utils.ts), <Map> the probe over @tpg-kit/map's MapProvider and
// 'maplibre-gl' ui/map's recording fake; @tpg-kit/map's layers run as they are. The documents are the
// standard's EXAMPLES, with synthetic people (D24), and documents pasted by the cases.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/game-state-goldens.json';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { cases } from './game-state.cases.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerGameState } = await import('./TrackerGameState');
const all = cases(portKit({ TrackerGameState }));
onTheTestSite({ unpin });

describe.skipIf(recording())('what the goldens hold', () => {
  it("plots each of the standard's four examples", () => {
    const loaded = all.filter((c) => c.id.includes('example')).map((c) => fromGoldens(goldens, c.id)!);
    expect(loaded).toHaveLength(4);
    for (const run of loaded) {
      expect(run.frames[2].dom).toContain('data-probe="Map"');
      expect(run.log.some((l) => l.startsWith('map: addLayer {"id":"tgs-submissions-batched-marker-layer"'))).toBe(true);
    }
  });

  it('reads a pasted document, and says when it cannot', () => {
    const broken = fromGoldens(goldens, "a document that can't be read, then one with warnings")!;
    expect(broken.frames.find((f) => f.step === 'render')!.dom).toContain(`"Couldn't read the document"`);
    expect(broken.storage).toEqual({ 'tpg_sidebar_tracker-game-state': 'false', 'tpg_collapse_tgs-warnings': 'false' });
  });
});

const recorder = goldenRecorder(import.meta.url, './__fixtures__/game-state-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);
