// The handler when the kernel can't load, against the recorded worker: every message gets the
// load error, and the failed load is kept (a later message gets the same error). A file of its
// own, because geo-wasm keeps a failed init for the life of its module.
import { init, wasmComputeStrategy, wasmThreadCount } from '@tpg-kit/geo-wasm';
import { expect, it, vi } from 'vitest';
import { configOf, canon, digest, outline, runWorkerCase, workerCases } from './golden.test-utils';
import { precomputeWorkerInput } from './precompute';
import { createStrategyHandler } from './strategyWorker';
import type { WorkerOutput } from './types';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

(globalThis as { self?: unknown }).self ??= new EventTarget();

/** The fixture's GOLDEN: [outline, digest], the recording, given the same four bytes. */
const golden = digestGoldens(import.meta.url);

it('the kernel fails to load', async () => {
  // geo-wasm logs the failed load, and its perf timer the time it took.
  for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const c = workerCases(
    configOf(precomputeWorkerInput({ currentTarget: { lat: 0, lng: 0 }, targetMode: 'point', myGroupId: 'team-a', allGroups: [], seedPool: [], requestId: 1 })),
  )['the kernel fails to load'];
  const init_ = vi.fn(() => init(new Uint8Array([1, 2, 3, 4]), { threads: 4 }));
  const posts: WorkerOutput[] = [];
  const handle = createStrategyHandler({ init: init_, computeStrategy: wasmComputeStrategy, threadCount: wasmThreadCount }, (msg) => posts.push(msg));
  await runWorkerCase(handle, c);
  expect(init_).toHaveBeenCalledTimes(1);
  golden.check([outline(posts), digest(posts.map(canon).join('\n'))], 'GOLDEN');
});
