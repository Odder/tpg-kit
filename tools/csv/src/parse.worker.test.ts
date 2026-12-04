// @vitest-environment node
// The editor's parse Worker entry (src/parse.worker.ts) and its client (src/parse-client.ts) against
// the recorded worker and client (D37, D60): the same imports give the same results, exchange the
// same messages (transfer lists included) and log the same lines. The recording is the digests
// @tpg-kit/import's parse.golden.test.ts pins the package's createParseHandler and createParseClient
// to (its parse.golden.test-utils.ts says how they were made). Here the same cases run through this
// tool's own entry and client, together:
// - the client, made afresh for each case (the module's Worker and its "disabled" flag are per page
//   load), with the global Worker the case's: an in-thread Worker (messages structured-cloned with
//   their transfer lists, delivered a task later), none (making one throws, as `new Worker` does where
//   there are none) or one that falls over on a request;
// - inside that Worker, the entry, evaluated afresh with `self` a Worker's scope: each request in
//   through `self.onmessage`, each reply out through `self.postMessage`.
// It runs in the node environment, where @tpg-kit/import recorded and replays these cases
// (vitest.config.ts says how the package sets that up).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ParseRequest, ParseResponse } from '@tpg-kit/import';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type FakeWorker, type MakeClient, PARSE_SEEDS, type WorkerSide, digest, parseCase } from '../../../packages/import/src/parse.golden.test-utils';

/** The package's goldens: parse.golden.test.ts's GOLDEN (packages/import/src/__fixtures__/parse.digests.json), the client and worker's digests. */
function packageGoldens(): Record<'worker' | 'none' | 'crash', string[]> {
  const file = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/import/src/__fixtures__/parse.digests.json');
  return JSON.parse(readFileSync(file, 'utf8')).GOLDEN;
}
const GOLDEN = packageGoldens();

/** A Worker's scope while the entry runs: it sets onmessage and replies through postMessage. */
interface Scope {
  onmessage: ((e: { data: ParseRequest }) => void) | null;
  postMessage: (m: ParseResponse, o?: { transfer?: ArrayBufferLike[] }) => void;
}

/** The Worker's side of a case: this tool's entry, loaded afresh into a scope of its own. */
async function entry(): Promise<WorkerSide> {
  const scope: Scope = {
    onmessage: null,
    postMessage: () => {
      throw new Error('no request yet');
    },
  };
  vi.stubGlobal('self', scope);
  vi.resetModules();
  await import('./parse.worker');
  expect(typeof scope.onmessage).toBe('function');
  return (request, post) => {
    // the entry posts a failure as postMessage(msg), a result with { transfer }
    scope.postMessage = (m, o) => post(m, o === undefined ? undefined : o.transfer);
    scope.onmessage!({ data: request });
  };
}

const spawned: [string, unknown][] = [];
afterEach(() => vi.unstubAllGlobals());

describe('the digests', () => {
  it("are @tpg-kit/import's, the recorded client's and worker's: twelve per platform", () => {
    expect(PARSE_SEEDS).toHaveLength(12);
    for (const platform of ['worker', 'none', 'crash'] as const) expect(GOLDEN[platform], platform).toHaveLength(12);
  });
});

describe("the page's client, with this tool's Worker entry, against the recorded client and worker", () => {
  for (const platform of ['worker', 'none', 'crash'] as const) {
    it(`${PARSE_SEEDS.length} cases, ${platform}`, async () => {
      const got: string[] = [];
      for (const seed of PARSE_SEEDS) {
        const side = await entry();
        // A fresh client module for each case, its global Worker the case's (a FakeWorker over the entry, or a refusal).
        const make: MakeClient = async (worker) => {
          vi.stubGlobal(
            'Worker',
            class {
              constructor(url: URL | string, options?: unknown) {
                spawned.push([String(url), options]);
                if (!worker) throw new ReferenceError('Worker is not defined');
                // biome-ignore lint/correctness/noConstructorReturn: the case's Worker stands in for the one made.
                return worker() as FakeWorker;
              }
            },
          );
          vi.resetModules();
          return import('./parse-client');
        };
        got.push(digest(await parseCase(make, side, platform, seed)));
      }
      expect(got).toEqual(GOLDEN[platform]);
      // the module's own Worker entry, as an ES module (in the node environment Vite leaves the URL as
      // it is; the dev server adds `?worker_file&type=module`, and a build bundles it)
      expect(spawned.length).toBeGreaterThan(0);
      for (const [url, options] of spawned) {
        expect(url).toMatch(/^file:\/\/\/.*\/tools\/csv\/src\/parse\.worker\.ts$/);
        expect(options).toEqual({ type: 'module' });
      }
      spawned.length = 0;
    }, 120_000);
  }
});
