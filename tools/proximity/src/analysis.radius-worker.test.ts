// @vitest-environment node
// Analysis' radius Worker entry (src/analysis/radius.worker.ts) and the page's radius client
// (src/analysis/radius-client.ts) against the recorded worker and client (D37, D43, D60): the same
// requests give the same replies, and the same calls the same protocol registrations, Workers,
// messages, answers, warnings and fallbacks, bit for bit. The recording is the digests that
// @tpg-kit/geo's worker.golden.test.ts and @tpg-kit/maplibre's radius/client.golden.test.ts pin the
// packages' handler and client to (their golden.test-utils.ts say how they were made). They are read
// from those files here, and the same scripts run through this tool's own entry and client:
// - the entry, evaluated afresh for each script with `self` a Worker's scope (as each recorded script
//   had a fresh worker) and the script's image calls as the scope's globals (or none): each request in
//   through `self.onmessage`, each reply out through `self.postMessage`, its transfer list in the
//   options' `transfer`;
// - the client, evaluated afresh for each script, with maplibre-gl's protocol registry the script's
//   recording one and the global Worker the scripts' fake Workers (each running @tpg-kit/geo's handler,
//   as the package's test runs them): the module's one client, made on the first call, its Worker
//   this folder's analysis/radius.worker.ts as an ES module.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRadiusHandler, type RadiusRequest } from '@tpg-kit/geo';
import { radiusFieldUrl, radiusTileUrl } from '@tpg-kit/maplibre/radius';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { type FakeHost, runScript as runClient, digest as clientDigest, type Side } from '../../../packages/maplibre/src/golden.test-utils';
import { type RadiusApi, radiusScripts } from '../../../packages/maplibre/src/radius/client.golden.test-utils';
import {
  type FakeImages,
  type ImageMode,
  runScript as runHandler,
  digest as handlerDigest,
  scripts,
} from '../../../packages/geo/src/radius/radius.golden.test-utils';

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
  const golden = goldenOf('packages/geo/src/radius/__fixtures__/worker.digests.json');
  /** Where the evaluated entry's replies and image calls go: the running script's. */
  const holder: { post: ((data: never, transfer?: unknown[]) => void) | null; images: FakeImages | undefined } = { post: null, images: undefined };

  /** A fresh Worker: the entry evaluated afresh with `self` its scope, and the image calls the script's (or none). */
  async function freshEntry(mode: ImageMode) {
    const scope = {
      onmessage: null as ((e: { data: RadiusRequest }) => void) | null,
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
    await import('./analysis/radius.worker');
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
  const golden = goldenOf('packages/maplibre/src/radius/__fixtures__/client.digests.json');
  const made: [string, unknown][] = [];
  const holder: { host: FakeHost | null; spawn: (() => unknown) | null; api: typeof import('./analysis/radius-client') | null } = {
    host: null,
    spawn: null,
    api: null,
  };

  const side: Side<RadiusApi> = {
    async prepare() {
      // A fresh module (its client made at its first call), on a protocol registry of the script's.
      vi.resetModules();
      vi.doMock('maplibre-gl', () => ({
        default: {
          addProtocol: (name: string, load: never) => holder.host!.addProtocol(name, load),
          removeProtocol: (name: string) => holder.host!.removeProtocol(name),
        },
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
      holder.api = await import('./analysis/radius-client');
    },
    createClient: (host, spawn) => {
      holder.host = host;
      holder.spawn = spawn;
      const api = holder.api!;
      return {
        computeRadiusOutline: api.computeRadiusOutline,
        computeDeadzoneRegions: api.computeDeadzoneRegions,
        computeDistanceField: api.computeDistanceField,
        computeDeadzones: api.computeDeadzones,
        // the URL helpers keep no state: ui/map's layers read them from the package
        radiusTileUrl,
        radiusFieldUrl,
      };
    },
    body: (scope) => {
      const handle = createRadiusHandler((msg, transfer) => scope.post(msg, transfer), scope.images);
      return (data) => handle(data as RadiusRequest);
    },
  };

  it("reads the package's digests, one for every script", () => {
    expect(Object.keys(golden).sort()).toEqual(radiusScripts.map((s) => s.name).sort());
    expect(Object.keys(golden)).toHaveLength(4);
  });

  for (const script of radiusScripts)
    it(`registers, asks, answers and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runClient(side, script);
      expect([lines, clientDigest(text)]).toEqual(golden[script.name]);
    });

  it('makes its Workers from this folder’s analysis/radius.worker.ts, as ES modules', () => {
    const entry = pathToFileURL(join(HERE, 'analysis/radius.worker.ts')).href;
    expect(made.length).toBeGreaterThan(0);
    expect(made.every(([url, options]) => url === entry && JSON.stringify(options) === '{"type":"module"}')).toBe(true);
  });
});
