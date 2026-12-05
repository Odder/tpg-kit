// @vitest-environment node
// The Hashed TPG's hash Worker entry (src/hash/hash.worker.ts) and the page's hash client
// (src/hash/hash-client.ts) against the recorded worker and client (D37, D43, D60): the same requests
// give the same replies, and the same calls the same protocol registrations, Workers, messages, answers,
// drops, warnings and fallbacks, bit for bit. The recording is the digests that @tpg-kit/hash's
// worker.golden.test.ts and @tpg-kit/maplibre's hash/client.golden.test.ts pin the packages' handler and
// client to (their golden.test-utils.ts say how they were made). They are read from those files here,
// and the same scripts run through this tool's own entry and client:
// - the entry, evaluated afresh for each script (with a fresh copy of @tpg-kit/hash: the engine's work
//   counters are per thread, as each recorded script had a fresh worker), with `self` a Worker's scope and the
//   script's image calls as the scope's globals (or none): each request in through `self.onmessage`, each
//   reply out through `self.postMessage`, its transfer list in the options' `transfer`;
// - the client, evaluated afresh for each script, with maplibre-gl's protocol registry the script's
//   recording one and the global Worker the scripts' fake Workers (each running a fresh copy of
//   @tpg-kit/hash's handler, as the package's test runs them): the module's one client, made on the first
//   call, its Workers this folder's hash/hash.worker.ts as ES modules.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { HashRequest } from '@tpg-kit/hash';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  type FakeImages,
  type ImageMode,
  runScript as runHandler,
  digest as handlerDigest,
  scripts,
} from '../../../packages/hash/src/worker.golden.test-utils';
import { runScript as runClient, digest as clientDigest, type FakeHost, type Side } from '../../../packages/maplibre/src/golden.test-utils';
import { type HashApi, hashScripts } from '../../../packages/maplibre/src/hash/client.golden.test-utils';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(HERE, '../../..', f), 'utf8');

/** name → [count, digest] from a package's golden test (the worker's, the client's): its fixture's GOLDEN. */
function goldenOf(fixture: string): Record<string, [number, string]> {
  return JSON.parse(read(fixture)).GOLDEN;
}

afterAll(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('maplibre-gl');
});

describe('the Worker entry, against the recorded worker', () => {
  const golden = goldenOf('packages/hash/src/__fixtures__/worker.digests.json');
  /** Where the evaluated entry's replies and image calls go: the running script's. */
  const holder: { post: ((data: never, transfer?: unknown[]) => void) | null; images: FakeImages | undefined } = { post: null, images: undefined };

  /** A fresh Worker: the entry evaluated afresh with `self` its scope, and the image calls the script's (or none). */
  async function freshEntry(mode: ImageMode) {
    const scope = {
      onmessage: null as ((e: { data: HashRequest }) => void) | null,
      postMessage: (msg: never, options?: { transfer?: unknown[] }) => holder.post!(msg, options?.transfer),
    };
    vi.stubGlobal('self', scope);
    if (mode === 'none') {
      vi.stubGlobal('createImageBitmap', undefined);
      vi.stubGlobal('ImageData', undefined);
    } else {
      vi.stubGlobal('createImageBitmap', function (this: unknown, image: unknown, options: unknown) {
        return holder.images!.createImageBitmap.call(this, image, options);
      });
      vi.stubGlobal('ImageData', function (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
        return new holder.images!.ImageData(data, width, height);
      });
    }
    vi.resetModules();
    await import('./hash/hash.worker');
    expect(typeof scope.onmessage).toBe('function');
    return scope;
  }

  it("reads the package's digests, one for every script", () => {
    expect(Object.keys(golden).sort()).toEqual(
      scripts()
        .map((s) => s.name)
        .sort(),
    );
    expect(Object.keys(golden)).toHaveLength(8);
  });

  for (const script of scripts())
    it(`posts the recorded replies: ${script.name}`, async () => {
      const scope = await freshEntry(script.images);
      const { text, replies } = await runHandler((post, images) => {
        holder.post = post as never;
        holder.images = images;
        return (req) => scope.onmessage!({ data: req });
      }, script);
      expect([replies, handlerDigest(text)]).toEqual(golden[script.name]);
    }, 60_000);
});

describe("the page's client, against the recorded client", () => {
  const golden = goldenOf('packages/maplibre/src/hash/__fixtures__/client.digests.json');
  const made: [string, unknown][] = [];
  type HashModule = typeof import('@tpg-kit/hash');
  const holder: { host: FakeHost | null; spawn: (() => unknown) | null; api: typeof import('./hash/hash-client') | null; engines: HashModule[] } = {
    host: null,
    spawn: null,
    api: null,
    engines: [],
  };

  const side: Side<HashApi> = {
    async prepare() {
      // A fresh copy of the engine for each of the script's Workers, as the package's test makes them.
      holder.engines = [];
      for (let k = 0; k < 6; k++) {
        vi.resetModules();
        holder.engines.push(await import('@tpg-kit/hash'));
      }
      // A fresh module (its client made at its first call), on a protocol registry of the script's.
      vi.resetModules();
      vi.doMock('maplibre-gl', () => ({
        addProtocol: (name: string, load: never) => holder.host!.addProtocol(name, load),
        removeProtocol: (name: string) => holder.host!.removeProtocol(name),
      }));
      vi.stubGlobal(
        'Worker',
        class {
          constructor(url: URL, options: unknown) {
            made.push([url.href, options]);
            // biome-ignore lint/correctness/noConstructorReturn: the script's fake Worker stands in for this one
            return holder.spawn!() as object;
          }
        },
      );
      holder.api = await import('./hash/hash-client');
    },
    createClient: (host, spawn) => {
      holder.host = host;
      holder.spawn = spawn;
      const api = holder.api!;
      return {
        hashFieldUrls: api.hashFieldUrls,
        findBestSpot: api.findBestSpot,
        findNearSpots: api.findNearSpots,
        countCells: api.countCells,
        hashSpeed: api.hashSpeed,
      };
    },
    body: (scope, n) => {
      const handle = holder.engines[n - 1].createHashHandler((msg, transfer) => scope.post(msg, transfer), scope.images);
      return (data) => handle(data as HashRequest);
    },
  };

  it("reads the package's digests, one for every script", () => {
    expect(Object.keys(golden).sort()).toEqual(hashScripts.map((s) => s.name).sort());
    expect(Object.keys(golden)).toHaveLength(11);
  });

  for (const script of hashScripts)
    it(`registers, asks, answers, drops and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runClient(side, script);
      expect([lines, clientDigest(text)]).toEqual(golden[script.name]);
    }, 60_000);

  it('makes its Workers from this folder’s hash/hash.worker.ts, as ES modules', () => {
    const entry = pathToFileURL(join(HERE, 'hash/hash.worker.ts')).href;
    expect(made.length).toBeGreaterThan(0);
    expect(made.every(([url, options]) => url === entry && JSON.stringify(options) === '{"type":"module"}')).toBe(true);
  });

  it('claims tpghash:// at its first call, not as it loads', async () => {
    vi.resetModules();
    const host = { added: [] as string[], addProtocol: (name: string) => void host.added.push(name), removeProtocol: () => {} };
    vi.doMock('maplibre-gl', () => ({
      addProtocol: (...args: Parameters<typeof host.addProtocol>) => host.addProtocol(...args),
      removeProtocol: (...args: Parameters<typeof host.removeProtocol>) => host.removeProtocol(...args),
    }));
    const api = await import('./hash/hash-client');
    // The claim is the client's, made with it (the registration waits for the first field's URLs): while
    // the module has made none, another client can claim the protocol on the same MapLibre (and give it back).
    const { createHashClient } = await import('@tpg-kit/maplibre/hash');
    // The page's MapLibre is the module itself, so that is the one another client would be given.
    const maplibre = await import('maplibre-gl');
    const another = () =>
      createHashClient(maplibre, () => {
        throw new Error('no Worker here');
      });
    another().dispose();
    expect(host.added).toEqual([]);
    api.hashFieldUrls({ targets: [{ lat: 10, lng: 20 }], withinKm: 0.1, fudgeKm: 0, detail: 7 });
    expect(host.added).toEqual(['tpghash']);
    expect(another).toThrow(/tpghash:\/\/ is already claimed/);
  });
});
