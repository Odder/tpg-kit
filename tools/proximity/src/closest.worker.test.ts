// @vitest-environment node
// The classic Closest's strategy Worker entry (src/closest/strategy.worker.ts) and the page's client
// (src/closest/strategy-client.ts) against the recorded worker and client (D37, D60): the same
// messages give the same replies, and the same calls the same Workers, messages and callbacks, bit
// for bit. The recording is the digests that @tpg-kit/strategy's strategyWorker.golden.test.ts and
// client.golden.test.ts pin the package's handler and client to (its golden.test-utils.ts says how
// they were made, and why four cases' digests come from the fixed kernel). They are read from those
// files here, and the same scripts run through this tool's own entry and client:
// - the entry, evaluated afresh for each case with `self` a Worker's scope (as each recorded case had a
//   fresh Worker): each message in through `self.onmessage`, each reply out through `self.postMessage`.
//   geo-wasm's init is the real one, given the module's bytes where the entry passes no source (in a
//   browser the bundler finds the file next to the loader), and asked for the threads the entry asks
//   for: the scope's hardwareConcurrency, or 4 without one. The pool can't start in Node, so the kernel
//   runs on one thread, as the recordings did;
// - the client, with the global Worker the scripts' FakeWorker: the module's one client, its Worker
//   made on the first hand-off, from this folder's strategy.worker.ts as an ES module.
// A kernel that can't load is closest.worker-init-fails.test.ts (geo-wasm keeps a failed load for the
// life of its module).
// It runs in the node environment, where the package recorded and replays these scripts.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canon, clientScript, digest, FakeWorker, outline, workerCases } from '../../../packages/strategy/src/golden.test-utils';
import { DEFAULTS, freshEntry, play, strategyDigests } from './closest.worker.test-utils';

/** What the entry asked geo-wasm's init for. */
const loads = vi.hoisted(() => ({ asked: [] as unknown[] }));

vi.mock('@tpg-kit/geo-wasm', async (original) => {
  const m = await original<typeof import('@tpg-kit/geo-wasm')>();
  const { readFileSync: read } = await import('node:fs');
  const { createRequire: req } = await import('node:module');
  const { pathToFileURL: toUrl } = await import('node:url');
  const bytes = read(new URL('./wasm/geo_wasm_bg.wasm', toUrl(req(import.meta.url).resolve('@tpg-kit/geo-wasm'))));
  return {
    ...m,
    init: (source: unknown, options: { threads?: number }) => {
      loads.asked.push({ source, options });
      return m.init(bytes, options);
    },
  };
});

/** case → [outline, digest], from the package's golden test (the recorded worker's). */
function workerGolden(): Record<string, [string, string]> {
  return strategyDigests('strategyWorker').GOLDEN;
}
/** [events, digest of the event log], the recorded client's. */
const CLIENT: [number, string] = strategyDigests('client').GOLDEN;

beforeAll(() => {
  // The kernel, geo-wasm and the perf timers log.
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the Worker entry, against the recorded worker', () => {
  const golden = workerGolden();
  const cases = Object.entries(workerCases(DEFAULTS)).filter(([, c]) => !c.badWasm);

  it("reads the package's digests, one for every case", () => {
    expect(Object.keys(golden).sort()).toEqual(cases.map(([name]) => name).sort());
    expect(Object.keys(golden)).toHaveLength(21);
  });

  for (const [name, c] of cases)
    it(name, async () => {
      const { scope, posts } = await freshEntry({ hardwareConcurrency: 6 });
      await play(scope, posts, c);
      expect(outline(posts)).toBe(golden[name][0]);
      expect(digest(posts.map(canon).join('\n'))).toBe(golden[name][1]);
    });

  it('loads geo-wasm once, from the bundled module, with the cores as threads, or 4', async () => {
    const c = workerCases(DEFAULTS)['one after another'];
    loads.asked.length = 0;
    const withCores = await freshEntry({ hardwareConcurrency: 6 });
    await play(withCores.scope, withCores.posts, c);
    expect(loads.asked).toEqual([{ source: undefined, options: { threads: 6 } }]);
    loads.asked.length = 0;
    const without = await freshEntry();
    await play(without.scope, without.posts, c);
    expect(loads.asked).toEqual([{ source: undefined, options: { threads: 4 } }]);
  });
});

describe("the page's client, against the recorded client", () => {
  it('runs the script as recorded, its one Worker this folder’s entry as an ES module', async () => {
    const made: [string, unknown][] = [];
    class TheWorker extends FakeWorker {
      constructor(url: URL, options: unknown) {
        super();
        made.push([url.href, options]);
      }
    }
    vi.stubGlobal('Worker', TheWorker);
    vi.resetModules();
    const client = await import('./closest/strategy-client');
    const before = FakeWorker.made.length;
    const events = clientScript(client);
    expect(FakeWorker.made.length - before).toBe(1);
    expect(events).toHaveLength(CLIENT[0]);
    expect(digest(events.join('\n'))).toBe(CLIENT[1]);
    expect(made).toEqual([[pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'closest/strategy.worker.ts')).href, { type: 'module' }]]);
  });
});

// The module bytes the mock reads exist where geo-wasm's package says (a moved file fails here, not in a case).
it('finds geo-wasm’s module', () => {
  const url = new URL('./wasm/geo_wasm_bg.wasm', pathToFileURL(createRequire(import.meta.url).resolve('@tpg-kit/geo-wasm')));
  expect(readFileSync(url).length).toBeGreaterThan(1000);
});
