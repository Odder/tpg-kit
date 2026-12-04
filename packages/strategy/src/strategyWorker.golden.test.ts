// The handler against the recorded worker: the same messages in, the same messages out, bit for
// bit, with geo-wasm's real strategy kernel (golden.test-utils.ts says how the digests were made).
// Each case gets a fresh handler, as each recorded case got a fresh Worker.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { init, wasmComputeStrategy, wasmThreadCount } from '@tpg-kit/geo-wasm';
import { beforeAll, describe, it, vi } from 'vitest';
import { configOf, canon, digest, outline, runWorkerCase, workerCases } from './golden.test-utils';
import { precomputeWorkerInput } from './precompute';
import { createStrategyHandler, type StrategyKernels } from './strategyWorker';
import type { WorkerOutput } from './types';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

// geo-wasm's generated loader imports wasm-bindgen-rayon's helper, which listens on `self` when
// it loads (inside init). Node has none; this one never fires.
(globalThis as { self?: unknown }).self ??= new EventTarget();

const wasmBytes = readFileSync(new URL('./wasm/geo_wasm_bg.wasm', pathToFileURL(createRequire(import.meta.url).resolve('@tpg-kit/geo-wasm'))));

// What the app's Worker entry passes: it asks for navigator.hardwareConcurrency ?? 4 threads. In
// Node the pool can't start, so it falls back to one thread.
const kernels: StrategyKernels = {
  init: () => init(wasmBytes, { threads: 4 }),
  computeStrategy: wasmComputeStrategy,
  threadCount: wasmThreadCount,
};

// The settings precompute sends (only the defaults case uses them).
const DEFAULTS = configOf(
  precomputeWorkerInput({ currentTarget: { lat: 0, lng: 0 }, targetMode: 'point', myGroupId: 'team-a', allGroups: [], seedPool: [], requestId: 1 }),
);

/**
 * The fixture's GOLDEN: case → [outline, digest of the canonical message sequence], the
 * recording. Four cases ('ineligible members: mine fewer than theirs', '2 against 3', '4 against 5'
 * and 'an empty pool') trapped in the reference kernel: theirs come from the fixed build
 * (golden.test-utils.ts has the exception).
 */
const golden = digestGoldens(import.meta.url);

beforeAll(() => {
  // The worker and the kernel log their timings and the missing pool.
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('createStrategyHandler, against the recorded worker', () => {
  const cases = Object.entries(workerCases(DEFAULTS)).filter(([, c]) => !c.badWasm);
  it('covers every recorded case', () => {
    golden.keys(
      cases.map(([name]) => name),
      'GOLDEN',
    );
  });
  for (const [name, c] of cases) {
    it(name, async () => {
      const posts: WorkerOutput[] = [];
      const handle = createStrategyHandler(kernels, (msg) => posts.push(msg));
      await runWorkerCase(handle, c);
      golden.check([outline(posts), digest(posts.map(canon).join('\n'))], 'GOLDEN', name);
    });
  }
});
