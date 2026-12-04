// @vitest-environment node
// The star Worker's message round trip against its golden: this tool's Worker entry (sky.worker.ts),
// loaded fresh for each of sky-worker.cases.test-utils.ts's stories as a Worker loads it, must answer
// every message as recorded (__fixtures__/sky-worker-goldens.json): the same replies, and the same
// transcript (every message both ways, each fetch of the catalogue and every canvas call) to the byte,
// by its digest.
import { describe, expect, it, vi } from 'vitest';
import { expectSource, goldenRecorder, recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/sky-worker-goldens.json';
import { type RoundTrip, roundTrips, STORY_NAMES } from './sky-worker.cases.test-utils';

const goldens = goldenFile as unknown as { source: string; recordedWith: Record<string, string>; stories: Record<string, RoundTrip> };
/** The stories, recorded whole. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/sky-worker-goldens.json');

describe('the star Worker entry', () => {
  it.skipIf(recording())('the goldens carry their source, one recording per story', () => {
    expectSource(goldens.source);
    expect(Object.keys(goldens.stories)).toEqual(STORY_NAMES);
    // The recording has the phone sky solved, and its fixes answered.
    expect(goldens.stories['a phone sky that solves, then its fixes'].replies.filter((r) => /^(analyzed|fixed|error)/.test(r))).toEqual([
      expect.stringMatching(/^analyzed 1: \d+ stars, solved, \d+ matched$/),
      expect.stringMatching(/^fixed 2: \w+$/),
      expect.stringMatching(/^fixed 3: \w+$/),
      'fixed 4: null',
      'analyzed 5: 0 stars, no plate',
      'fixed 6: null',
    ]);
  });

  it('answers every story as recorded', async () => {
    const got = await roundTrips(async () => {
      vi.resetModules();
      await import('./sky.worker');
    });
    if (!recorder.recordAll({ stories: got })) expect(got).toEqual(goldens.stories);
  }, 600_000);
});
