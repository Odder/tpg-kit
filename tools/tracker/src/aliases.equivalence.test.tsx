// The Aliases page against its golden (D44, D60): every case in aliases.cases.test-utils.tsx, played
// on the page, must record exactly what the golden holds (__fixtures__/aliases-goldens.json). Set up
// as when recorded: Date frozen at CLOCK, the default locale pinned, the tracker store the world's
// stand-in (tracker.mocks.test-utils.ts).
//
// The page has no sign-in gate: signed out and signed in, it's the same page.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/aliases-goldens.json';
import { cases } from './aliases.cases.test-utils';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerAliases } = await import('./TrackerAliases');
const all = cases(portKit({ TrackerAliases }));
onTheTestSite({ unpin });

describe.skipIf(recording())('what the goldens hold', () => {
  it('is the same page signed out and signed in: no gate', () => {
    for (const id of ['no dataset yet, signed out: nothing to scan', 'alias groups, signed out, then signed in, then out again: the same page']) {
      const frames = fromGoldens(goldens, id)!.frames.slice(0, -1);
      expect(new Set(frames.map((f) => f.dom)).size).toBe(1);
    }
  });

  it('merges, dismisses and removes through the tracker', () => {
    const scan = fromGoldens(goldens, 'scan: merge one, dismiss one, merge the rest, scan again')!.log;
    expect(scan.filter((l) => l.startsWith('applyAliasSuggestion'))).toHaveLength(3);
    expect(fromGoldens(goldens, 'remove an alias, then a whole group')!.log.slice(1)).toEqual([
      'removeTrackerAlias player-echo player-golf',
      'removeTrackerGroup player-hotel',
      'removeTrackerAlias player-gone player-alpha77',
    ]);
  });
});

const recorder = goldenRecorder(import.meta.url, './__fixtures__/aliases-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);
