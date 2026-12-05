// The harness the client goldens share: a recording MapLibre, fake Workers that run a Worker body
// in this thread, fake ImageData and createImageBitmap, a stepped clock, and one trace of all of it.
// The digests in */client.golden.test.ts are a recording of the same scripts run through reference
// client modules (radius, explorer tiles, hash), a fresh copy per script, with 'maplibre-gl'
// replaced by this recording host and `Worker` by these fake Workers, each running a fresh copy of
// the reference worker body with its globals stubbed. The tested side is the package's client over
// the same host and fake Workers, each running an app-style entry around the core package's
// handler. So a passing test says: the same calls and tile requests give the same protocol
// registrations, Workers, messages each way (with their transfer lists), answers, errors,
// warnings and fallbacks, in the same order.
//
// This file imports types only, so a harness can run it against a reference implementation.

import { createHash } from 'node:crypto';
import type { ProtocolHost, ProtocolLoad, WorkerLike } from './protocol';

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
export const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A bit-exact, order-keeping text for a value (numbers as IEEE-754 bits, bytes by SHA-256). */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (v instanceof FakeBitmap) return `bitmap#${v.n}(${v.width}x${v.height} ${v.pixels} ${v.options}${v.closed ? ' closed' : ''})`;
  if (v instanceof ArrayBuffer) return `ArrayBuffer#${v.byteLength}:${sha(new Uint8Array(v))}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${sha(bytes)}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Images ──────────────────────────────────────────────────────────────────────────────────

let trace: string[] = [];
let bitmapsMade = 0;

/** A fake ImageData: it checks its size, as a browser's does. */
export class FakeImageData {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  constructor(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
    if (data.length !== width * height * 4) throw new RangeError('fake ImageData: wrong size');
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

/** A fake ImageBitmap: what was drawn into it, and how, and whether it was closed. */
export class FakeBitmap {
  closed = false;
  constructor(
    readonly n: number,
    readonly width: number,
    readonly height: number,
    readonly pixels: string,
    readonly options: string,
  ) {}
  close() {
    this.closed = true;
    trace.push(`close bitmap#${this.n}`);
  }
}

/** createImageBitmap on an ImageData, here or in a Worker: it fails as a browser's does when called with a `this`. */
export function fakeCreateImageBitmap(this: unknown, image: unknown, options: unknown): Promise<FakeBitmap> {
  if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
  if (!(image instanceof FakeImageData)) return Promise.reject(new TypeError('not an ImageData'));
  const n = ++bitmapsMade;
  trace.push(`createImageBitmap #${n} ${image.width}x${image.height} ${JSON.stringify(options)}`);
  return (async () => {
    for (let k = 0; k < n % 3; k++) await Promise.resolve();
    return new FakeBitmap(n, image.width, image.height, `${image.data.length}:${sha(new Uint8Array(image.data.buffer)).slice(0, 16)}`, JSON.stringify(options));
  })();
}

// ─── MapLibre ────────────────────────────────────────────────────────────────────────────────

/** A recording protocol registry. */
export class FakeHost implements ProtocolHost {
  loads = new Map<string, ProtocolLoad>();
  addProtocol(name: string, load: ProtocolLoad) {
    trace.push(`addProtocol ${name}`);
    this.loads.set(name, load);
  }
  removeProtocol(name: string) {
    trace.push(`removeProtocol ${name}`);
    this.loads.delete(name);
  }
}

// ─── Workers ─────────────────────────────────────────────────────────────────────────────────

/** What a fake Worker's body gets: its postMessage, and its image calls when it has them. */
export interface WorkerScope {
  post(data: unknown, transfer?: unknown[]): void;
  images?: { createImageBitmap: typeof fakeCreateImageBitmap; ImageData: typeof FakeImageData };
}

/** Which of a message's values a transfer list hands over (by identity), in its order. */
function transferNames(msg: unknown, transfer: readonly unknown[]): string {
  const o = (msg ?? {}) as Record<string, unknown>;
  return transfer
    .map((t) => {
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (v === t) return t instanceof FakeBitmap ? `image ${k}` : `value ${k}`;
        if (ArrayBuffer.isView(v) && v.buffer === t) return `buffer of ${k}`;
      }
      return `? ${canon(t)}`;
    })
    .join('; ');
}

/** What postMessage hands the other side: a structured clone, ArrayBuffers in the list detached, bitmaps moved as they are. */
function deliver(msg: unknown, transfer: readonly unknown[]): unknown {
  if (typeof msg !== 'object' || msg === null) return structuredClone(msg);
  const o = msg as Record<string, unknown>;
  const plain: Record<string, unknown> = {};
  for (const k of Object.keys(o)) if (!(o[k] instanceof FakeBitmap)) plain[k] = o[k];
  const buffers = transfer.filter((t): t is ArrayBuffer => t instanceof ArrayBuffer);
  const copy = structuredClone(plain, { transfer: buffers }) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o)) out[k] = o[k] instanceof FakeBitmap ? o[k] : copy[k];
  return out;
}

export class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  private listener: ((data: unknown) => void) | null = null;
  terminated = false;
  constructor(
    readonly n: number,
    body: (scope: WorkerScope) => (data: unknown) => void,
    images: boolean,
  ) {
    const scope: WorkerScope = {
      post: (data, transfer = []) => {
        trace.push(`worker#${n} posts ${canon(data)} transfer=[${transferNames(data, transfer)}]`);
        const copy = deliver(data, transfer);
        setTimeout(() => {
          if (!this.terminated) this.onmessage?.({ data: copy } as MessageEvent);
        }, 0);
      },
      images: images ? { createImageBitmap: fakeCreateImageBitmap, ImageData: FakeImageData } : undefined,
    };
    this.listener = body(scope);
  }
  postMessage(data: unknown, transfer: Transferable[] = []) {
    trace.push(`to worker#${this.n} ${canon(data)} transfer=[${transferNames(data, transfer)}]`);
    const copy = deliver(data, transfer);
    setTimeout(() => {
      if (this.terminated) return;
      try {
        const done = this.listener?.(copy) as unknown;
        if (done instanceof Promise) done.catch((err) => trace.push(`worker#${this.n} rejected ${String(err)}`));
      } catch (err) {
        trace.push(`worker#${this.n} threw ${String(err)}`);
      }
    }, 0);
  }
  terminate() {
    this.terminated = true;
    trace.push(`terminate worker#${this.n}`);
  }
  /** An error event, as a Worker that falls over sends. */
  fail(message: string) {
    trace.push(`worker#${this.n} fails: ${message}`);
    this.onerror?.({ message } as ErrorEvent);
  }
}

// ─── Scripts ─────────────────────────────────────────────────────────────────────────────────

export interface Env {
  host: FakeHost;
  /** The Workers made, in order. */
  workers: FakeWorker[];
  /** What `spawnWorker` does: make the next fake Worker, or throw for the ones the script fails. */
  spawn: () => FakeWorker;
}

/** What the script does, through the client and MapLibre's side of the protocol. */
export interface Ctx<C> {
  client: C;
  env: Env;
  /** A protocol request, as MapLibre makes one; its answer goes in the trace when it settles. */
  ask(url: string): { abort(): void; done: Promise<void> };
  /** Call a client method; its result goes in the trace when it settles. */
  call(name: string, run: () => unknown): Promise<void>;
  note(text: string): void;
  /** Let everything started settle (a few turns of the task queue). */
  settle(turns?: number): Promise<void>;
}

export interface Script<C> {
  name: string;
  /** Whether the Workers have createImageBitmap and ImageData. */
  images: boolean;
  /** navigator.hardwareConcurrency when the client is made: a number, undefined (a navigator without it), or 'none' (no navigator). */
  cores?: number | 'none' | 'unknown';
  /** Which Workers (1-based) fail to be made. */
  spawnFails?: number[];
  run(ctx: Ctx<C>): Promise<void>;
}

/** How one side makes its client and its Workers' bodies. */
export interface Side<C> {
  /** Called before each script (a fresh copy of the code, when a side needs one). */
  prepare?(script: Script<C>): Promise<void>;
  createClient(host: FakeHost, spawn: () => WorkerLike): C;
  body(scope: WorkerScope, n: number): (data: unknown) => void;
}

function describe(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  return String(v);
}

/** Runs a script on a stepped clock with console.warn recorded. Returns the trace and its size. */
export async function runScript<C>(side: Side<C>, script: Script<C>): Promise<{ text: string; lines: number }> {
  trace = [];
  bitmapsMade = 0;
  const g = globalThis as Record<string, unknown>;
  const saved = {
    now: performance.now,
    warn: console.warn,
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    ImageData: Object.getOwnPropertyDescriptor(globalThis, 'ImageData'),
    createImageBitmap: Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap'),
  };
  let clock = 1000;
  performance.now = () => (clock += 0.25);
  console.warn = (...args: unknown[]) => void trace.push(`warn ${args.map(describe).join(' | ')}`);
  const cores = script.cores ?? 4;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: cores === 'none' ? undefined : cores === 'unknown' ? {} : { hardwareConcurrency: cores },
  });
  g.ImageData = FakeImageData;
  g.createImageBitmap = fakeCreateImageBitmap;
  try {
    await side.prepare?.(script);
    // The script's clock starts here: loading the modules reads performance.now too (vitest 5 times every import).
    clock = 1000;
    const host = new FakeHost();
    const workers: FakeWorker[] = [];
    let made = 0;
    const env: Env = {
      host,
      workers,
      spawn: () => {
        const n = ++made;
        if (script.spawnFails?.includes(n)) {
          trace.push(`spawn #${n} fails`);
          throw new Error(`no Worker #${n}`);
        }
        trace.push(`spawn worker#${n}`);
        const w = new FakeWorker(n, (scope) => side.body(scope, n), script.images);
        workers.push(w);
        return w;
      },
    };
    const client = side.createClient(host, env.spawn);
    const settle = async (turns = 6) => {
      for (let k = 0; k < turns; k++) await new Promise((r) => setTimeout(r, 0));
    };
    let asks = 0;
    const ctx: Ctx<C> = {
      client,
      env,
      note: (text) => void trace.push(`-- ${text}`),
      settle,
      ask(url) {
        const n = ++asks;
        const controller = new AbortController();
        const load = host.loads.get(url.slice(0, url.indexOf('://')));
        trace.push(`ask #${n} ${url}`);
        if (!load) {
          trace.push(`ask #${n}: no protocol`);
          return { abort: () => {}, done: Promise.resolve() };
        }
        const done = (async () => {
          try {
            const res = await load({ url }, controller);
            trace.push(`answer #${n} ${canon(res.data)}`);
          } catch (err) {
            trace.push(`error #${n} ${describe(err)}`);
          }
        })();
        return {
          abort: () => {
            trace.push(`abort #${n}`);
            controller.abort();
          },
          done,
        };
      },
      async call(name, run) {
        trace.push(`call ${name}`);
        try {
          const res = await run();
          trace.push(`${name} → ${canon(res)}`);
        } catch (err) {
          trace.push(`${name} ✗ ${describe(err)}`);
        }
      },
    };
    await script.run(ctx);
    await settle();
  } finally {
    performance.now = saved.now;
    console.warn = saved.warn;
    for (const [k, d] of [
      ['navigator', saved.navigator],
      ['ImageData', saved.ImageData],
      ['createImageBitmap', saved.createImageBitmap],
    ] as const) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete g[k];
    }
  }
  return { text: trace.join('\n'), lines: trace.length };
}
