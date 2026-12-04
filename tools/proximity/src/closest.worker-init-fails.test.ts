// @vitest-environment node
// The classic Closest's strategy Worker entry when the kernel can't load, against the recorded
// worker: every message gets the load error, and the failed load is kept, so a later message
// gets the same error. The digest is @tpg-kit/strategy's strategyWorker.init-fails.golden.test.ts's,
// recorded from a worker given the same four bytes, read from that file. A file of its
// own, because geo-wasm keeps a failed init for the life of its module (closest.worker.test.ts has
// the rest).
import { afterAll, expect, it, vi } from 'vitest';
import { canon, digest, outline, workerCases } from '../../../packages/strategy/src/golden.test-utils';
import { DEFAULTS, freshEntry, play, strategyDigests } from './closest.worker.test-utils';

/** What the entry asked geo-wasm's init for. */
const loads = vi.hoisted(() => ({ asked: [] as unknown[] }));

// geo-wasm's real init, given four bytes that aren't a module where the entry passes no source.
vi.mock('@tpg-kit/geo-wasm', async (original) => {
  const m = await original<typeof import('@tpg-kit/geo-wasm')>();
  return {
    ...m,
    init: (source: unknown, options: { threads?: number }) => {
      loads.asked.push({ source, options });
      return m.init(new Uint8Array([1, 2, 3, 4]), options);
    },
  };
});

/** [outline, digest], the recorded worker's. */
const GOLDEN: [string, string] = strategyDigests('strategyWorker.init-fails').GOLDEN;

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('the kernel fails to load: every message gets the load error, the one failed load kept', async () => {
  // geo-wasm logs the failed load, and its perf timer the time it took.
  for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const { scope, posts } = await freshEntry({ hardwareConcurrency: 4 });
  await play(scope, posts, workerCases(DEFAULTS)['the kernel fails to load']);
  expect(loads.asked).toEqual([{ source: undefined, options: { threads: 4 } }]);
  expect(outline(posts)).toBe(GOLDEN[0]);
  expect(digest(posts.map(canon).join('\n'))).toBe(GOLDEN[1]);
});
