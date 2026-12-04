// The Worker as the tests run it on Miniflare: one ES module bundled by esbuild (the version the
// catalog's wrangler pins), as wrangler bundles it, from a Worker entry (src/index.ts by default;
// plugins and constants can stand in for modules), all in the same harness (D72). Two things differ
// from the deployed bundle, both for the tests' world:
//   - `cellery/servers` is the mock's servers (servers.test-utils.ts), as the scenarios assume;
//   - the entry is wrapped so the Worker's clock is the mock's: each request carries the mock
//     clock's time in an `x-tpg-clock` header (miniflare.test-utils.ts sets it), and Date.now() and
//     `new Date()` answer it, so what the Worker stamps (last_updated_ms, a feed's asOf) is what the
//     mock would have stamped, and its rate limits run on the same clock. The header is taken off
//     before the Worker sees the request. The bucket's `uploaded` follows the same clock for the
//     objects the Worker writes (the backups' rate limit reads it).

import { build, type Plugin } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The Worker's entry. */
export const WORKER_ENTRY = resolve(HERE, '../../src/index.ts');

/** The request header the mock's time travels in. */
export const CLOCK_HEADER = 'x-tpg-clock';

const WRAPPER = (entry: string, random?: number) => `
import worker from ${JSON.stringify(entry)};${random === undefined ? '' : SEEDED(random)}
const RealDate = Date;
let now = RealDate.now();
class MockDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(now);
    else super(...args);
  }
  static now() {
    return now;
  }
}
globalThis.Date = MockDate;
// An object's upload time is R2's own stamp, the real time, and the backups' rate limit reads it
// (backup/put-manifest.ts:51). So the bucket the Worker gets gives the objects it wrote the mock
// clock's time of the write; one it didn't write (the world's seeding) keeps R2's stamp.
const written = new Map();
const onClock = (o) => {
  if (!o || typeof o !== 'object' || !written.has(o.key)) return o;
  const at = written.get(o.key);
  return new Proxy(o, {
    get(target, prop) {
      if (prop === 'uploaded') return new RealDate(at);
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};
const clockBucket = (bucket) => ({
  head: async (key) => onClock(await bucket.head(key)),
  get: async (key, options) => onClock(await bucket.get(key, options)),
  list: async (options) => {
    const page = await bucket.list(options);
    return { objects: page.objects.map(onClock), truncated: page.truncated, cursor: page.cursor, delimitedPrefixes: page.delimitedPrefixes };
  },
  put: async (key, value, options) => {
    const stored = await bucket.put(key, value, options);
    if (stored) written.set(key, now);
    return onClock(stored);
  },
  delete: async (keys) => {
    await bucket.delete(keys);
    for (const key of [].concat(keys)) written.delete(key);
  },
  createMultipartUpload: (...args) => bucket.createMultipartUpload(...args),
  resumeMultipartUpload: (...args) => bucket.resumeMultipartUpload(...args),
});
export default {
  async fetch(request, env, ctx) {
    const at = request.headers.get(${JSON.stringify(CLOCK_HEADER)});
    if (at !== null) {
      now = Number(at);
      const headers = new Headers(request.headers);
      headers.delete(${JSON.stringify(CLOCK_HEADER)});
      request = new Request(request, { headers });
    }
    return worker.fetch(request, { ...env, CSV_BUCKET: clockBucket(env.CSV_BUCKET) }, ctx);
  },
};
`;

export interface BuildOptions {
  /** The Worker's entry module. Default: src/index.ts. */
  entry?: string;
  /** Module aliases besides `cellery/servers`: specifier → file. */
  alias?: Record<string, string>;
  /** esbuild plugins: stand-ins for modules the entry imports. */
  plugins?: Plugin[];
  /** Constants the bundle reads, name → a JSON expression. */
  define?: Record<string, string>;
  /**
   * A seed for `crypto.getRandomValues` (the replay's): the codes and IVs the Worker mints come
   * from it, so two Workers asked the same things mint the same ones, run after run. Default: the
   * runtime's own random values.
   */
  random?: number;
}

/** `crypto.getRandomValues` from a seed: xorshift32, a byte a step. */
const SEEDED = (seed: number) => `
let seeded = ${(seed >>> 0 || 1).toString()};
Object.defineProperty(crypto, 'getRandomValues', {
  configurable: true,
  value(array) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) {
      seeded ^= seeded << 13;
      seeded >>>= 0;
      seeded ^= seeded >>> 17;
      seeded ^= seeded << 5;
      seeded >>>= 0;
      bytes[i] = seeded & 255;
    }
    return array;
  },
});`;

/** The Worker bundled for Miniflare: one ES module's text. */
export async function buildWorker(options: BuildOptions = {}): Promise<string> {
  const entry = options.entry ?? WORKER_ENTRY;
  const result = await build({
    stdin: { contents: WRAPPER(entry.replace(/\\/g, '/'), options.random), resolveDir: HERE, loader: 'js', sourcefile: 'clock-wrapper.js' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    conditions: ['workerd', 'worker', 'browser'],
    mainFields: ['module', 'main'],
    alias: { 'cellery/servers': resolve(HERE, 'servers.test-utils.ts'), ...options.alias },
    plugins: options.plugins ?? [],
    define: options.define ?? {},
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}
