// @vitest-environment node
// The Explorer's tile Worker entry (src/explorer/tiles.worker.ts) and its client
// (src/explorer/tile-client.ts) against the recorded worker and client (D37, D43, D60): the same
// messages give the same replies, with the same transfer lists, bit for bit. The recording is the
// digests @tpg-kit/explorer's worker.golden.test.ts and @tpg-kit/maplibre's
// explorer/client.golden.test.ts pin the package's handler and client to (each package's
// golden.test-utils.ts says how they were made). Here the same scripts run through this tool's own
// entry and client:
// - the entry, evaluated afresh with `self` a Worker's scope: the package's worker script over its
//   synthetic table (points before and after, seven paints in every colouring and their tiles,
//   evictions, errors, an unknown op), each message in through `self.onmessage`, each reply out
//   through `self.postMessage`;
// - the client, made afresh for each of the package's three scripts with maplibre-gl the script's
//   protocol host and the global Worker the script's (its Workers run @tpg-kit/explorer's handler,
//   as an app's entry does): through the Worker, without one (tiles cut on the main thread), and a
//   Worker that falls over while calls wait.
// It runs in the node environment, where the packages recorded and replay these scripts
// (vitest.config.ts says how the package sets that up).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TileRequest } from '@tpg-kit/explorer';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale, runTileScript } from '../../../packages/explorer/src/golden.test-utils';
import { type SubmissionApi, submissionScripts } from '../../../packages/maplibre/src/explorer/client.golden.test-utils';
import { digest, type FakeHost, runScript, type Side } from '../../../packages/maplibre/src/golden.test-utils';
import type { WorkerLike } from '../../../packages/maplibre/src/protocol';

/** maplibre-gl as the client module sees it: the protocol registry of the script that's running. */
const held = vi.hoisted(() => ({ host: null as FakeHost | null, spawn: null as (() => unknown) | null }));
vi.mock('maplibre-gl', () => ({
  default: {
    addProtocol: (name: string, load: unknown) => held.host!.addProtocol(name, load as never),
    removeProtocol: (name: string) => held.host!.removeProtocol(name),
  },
}));

// Before the engine loads: the script's paints sort labels with table.ts's collator.
const unpin = pinDefaultLocale();
const X = await import('@tpg-kit/explorer');
afterAll(() => {
  unpin();
  vi.unstubAllGlobals();
});

/** The worker body's: tiles/worker.golden.test.ts's GOLDEN (packages/explorer/src/tiles/__fixtures__/worker.digests.json). */
const WORKER_GOLDEN = '199 ahlilnmfanhbmaonmclghbkaejagnjgkbmbodfhdkdogjmnlaejhjjpeholffema';
/** The client's: explorer/client.golden.test.ts's GOLDEN (packages/maplibre/src/explorer/__fixtures__/client.digests.json: [lines, digest]). */
const CLIENT_GOLDEN: Record<string, [number, string]> = {
  'points, paints and tiles through the Worker': [124, 'bcmpegkpjkajepkjhehlgokficgfahdbpehcjlglnfipclhillbfceaienbpmiam'],
  'no Worker: tiles cut on the main thread': [69, 'eideihjhjaleagfafjdakohogjhjkklkmdcdenkgnhlijjbfkcppndenffedfndb'],
  'a Worker that falls over while calls wait, and is kept': [16, 'objcceiinochgcndgajemddggeemefjalldhbobccnpgcpoadijgemigdbphjima'],
};

describe('the digests', () => {
  it("are the packages', the recorded worker's and client's", () => {
    const at = (f: string) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../packages', f), 'utf8'));
    expect(at('explorer/src/tiles/__fixtures__/worker.digests.json').GOLDEN).toBe(WORKER_GOLDEN);
    expect(at('maplibre/src/explorer/__fixtures__/client.digests.json').GOLDEN).toEqual(CLIENT_GOLDEN);
    expect(submissionScripts.map((s) => s.name)).toEqual(Object.keys(CLIENT_GOLDEN));
  });
});

describe('the Worker entry, against the recorded worker body', () => {
  it('posts the recorded replies, with their transfer lists', async () => {
    // A Worker's scope: the entry sets its onmessage and replies through its postMessage.
    const scope: { onmessage: ((e: { data: TileRequest }) => void) | null; postMessage: (m: unknown, o?: { transfer?: unknown[] }) => void } = {
      onmessage: null,
      postMessage: () => {
        throw new Error('no script yet');
      },
    };
    vi.stubGlobal('self', scope);
    try {
      vi.resetModules();
      await import('./explorer/tiles.worker');
      expect(typeof scope.onmessage).toBe('function');
      const got = await runTileScript(X, (post) => {
        // the entry posts a reply with no transfer list as postMessage(msg), a tile's with { transfer }
        scope.postMessage = (m, o) => post(m as never, o === undefined ? undefined : (o.transfer as ArrayBufferLike[]));
        return (req) => scope.onmessage!({ data: req });
      });
      expect(got).toBe(WORKER_GOLDEN);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the page's client, against the recorded client", () => {
  let client: SubmissionApi | null = null;
  const spawned: [string, unknown][] = [];
  const side: Side<SubmissionApi> = {
    // A fresh client module for each script: the module's state (the Worker, the protocol) is per page load.
    async prepare() {
      held.host = null;
      held.spawn = null;
      spawned.length = 0;
      vi.stubGlobal(
        'Worker',
        class {
          constructor(url: URL | string, options?: unknown) {
            spawned.push([String(url), options]);
            // the script's Worker (or its refusal) stands in for the one made
            // biome-ignore lint/correctness/noConstructorReturn: the stand-in returns the script's Worker.
            return held.spawn!() as object;
          }
        },
      );
      vi.resetModules();
      client = await import('./explorer/tile-client');
    },
    createClient(host: FakeHost, spawn: () => WorkerLike) {
      held.host = host;
      held.spawn = spawn;
      return client!;
    },
    body: (scope) => {
      const handle = X.createTileHandler((msg, transfer) => scope.post(msg, transfer));
      return (data) => handle(data as TileRequest);
    },
  };

  for (const script of submissionScripts)
    it(`registers, asks, answers and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runScript(side, script);
      expect([lines, digest(text)]).toEqual(CLIENT_GOLDEN[script.name]);
      // the module's own Worker entry, as an ES module (in the node environment Vite leaves the URL as
      // it is; the dev server adds `?worker_file&type=module`, and a build bundles it)
      expect(spawned.length).toBeGreaterThan(0);
      for (const [url, options] of spawned) {
        expect(url).toMatch(/^file:\/\/\/.*\/tools\/tracker\/src\/explorer\/tiles\.worker\.ts$/);
        expect(options).toEqual({ type: 'module' });
      }
      vi.unstubAllGlobals();
    });
});
