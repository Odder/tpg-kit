// The parse client's equivalence cases: imports parsed through a Worker (in this thread, messages
// structured-cloned with their transfer lists and delivered a task later, as postMessage does) or on
// the main thread, concurrent and in turn, small and past CHUNKY_ROWS, failing in the Worker, and a
// Worker that reports an error. Each case records every outcome, every message both ways and the
// console.
//
// The digests in parse.golden.test.ts are a recording: these cases run through a reference parse
// client and worker in a scratch harness, the client making its Worker with `new Worker(...)` (a
// stub class wired to the worker module, whose `addEventListener` and `postMessage` globals were
// stubbed while it loaded). So a passing test says: the same calls give the same results,
// messages and log lines.
//
// A digest is SHA-256 over the canonical text, written with the letters a-p for the hex digits.

import { createHash } from 'node:crypto';

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
export const digest = (text: string): string => letters(createHash('sha256').update(text).digest('hex'));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** Bit-exact text for a value (numbers as IEEE bits, typed arrays by bytes, objects in key order). */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v instanceof Blob) return `Blob#${v.size}`;
  if (v instanceof Error) return `Error(${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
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
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// biome-ignore lint/suspicious/noExplicitAny: both sides' messages, structurally
type Msg = any;

/** The calling side: a client's parseInBackground, or a reference module's. */
export interface ParseUnderTest {
  parseInBackground(source: Blob | string, filename?: string): Promise<unknown>;
}

/**
 * How a case gets a client. `worker` is the platform's: a function that makes one in-thread Worker
 * (`log` records every message it sees and whether a reply's transfer list was handed over), or
 * null for a platform without Workers. A reference module gets it as `globalThis.Worker`;
 * createParseClient is handed it.
 */
export type MakeClient = (worker: (() => FakeWorker) | null) => Promise<ParseUnderTest>;

/** The worker side, whatever it is: something that takes a request and posts replies. */
export type WorkerSide = (request: Msg, post: (msg: Msg, transfer?: ArrayBufferLike[]) => void) => void;

export class FakeWorker {
  onmessage: ((e: { data: Msg }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  constructor(
    private readonly side: WorkerSide,
    private readonly log: string[],
    private readonly crashOn: string | null,
  ) {}
  postMessage(message: Msg): void {
    const data = structuredClone(message);
    this.log.push(`request ${canon(data)}`);
    setTimeout(() => {
      if (this.crashOn !== null && data.filename === this.crashOn) {
        this.onerror?.({ message: 'the worker fell over' });
        return;
      }
      this.side(data, (msg, transfer = []) => {
        const reply = structuredClone(msg, { transfer: transfer as ArrayBuffer[] });
        this.log.push(`reply transfer=${transfer.length} detached=${canon(transfer.map((b) => b.byteLength === 0))} ${canon(reply)}`);
        setTimeout(() => this.onmessage?.({ data: reply }), 0);
      });
    }, 0);
  }
  terminate(): void {}
}

function csv(r: () => number, rows: number): string {
  const delim = [',', ';', '\t'][Math.floor(r() * 3)];
  const head = r() < 0.7 ? [`name${delim}lat${delim}lng${delim}note`] : [];
  const lines = Array.from({ length: rows }, (_, i) => {
    const lat = ((r() * 2 - 1) * 90).toFixed(Math.floor(r() * 7));
    const lng = ((r() * 2 - 1) * 180).toFixed(Math.floor(r() * 7));
    return r() < 0.05 ? `${delim}${delim}` : `Place ${i}${delim}${lat}${delim}${lng}${delim}${r() < 0.2 ? '"a, b"' : ''}`;
  });
  return [...head, ...lines].join(r() < 0.2 ? '\r\n' : '\n');
}

function kml(r: () => number): string {
  const marks = Array.from(
    { length: 1 + Math.floor(r() * 5) },
    (_, i) =>
      `<Placemark><name>Spot ${i}</name><Point><coordinates>${((r() * 2 - 1) * 180).toFixed(5)},${((r() * 2 - 1) * 90).toFixed(5)},0</coordinates></Point></Placemark>`,
  );
  return `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${marks.join('')}</Document></kml>`;
}

function geojson(r: () => number): string {
  const features = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => ({
    type: 'Feature',
    properties: { name: `Feature ${i}`, n: i },
    geometry: { type: 'Point', coordinates: [(r() * 2 - 1) * 180, (r() * 2 - 1) * 90] },
  }));
  return JSON.stringify({ type: 'FeatureCollection', features });
}

function input(r: () => number): { source: Blob | string; filename: string } {
  const kind = Math.floor(r() * 4);
  const text = kind === 0 ? kml(r) : kind === 1 ? geojson(r) : csv(r, Math.floor(r() * 40));
  const filename = [
    ['x.kml', ''],
    ['x.geojson', 'x.json'],
    ['x.csv', ''],
    ['x.tsv', 'y.txt'],
  ][kind][Math.floor(r() * 2)];
  return { source: r() < 0.5 ? new Blob([text]) : text, filename };
}

async function settle(p: Promise<unknown>): Promise<string> {
  try {
    return `ok ${canon(await p)}`;
  } catch (e) {
    return `throws ${e instanceof Error ? `${e.name}: ${e.message}` : canon(e)}`;
  }
}

async function capture<T>(fn: () => Promise<T>): Promise<{ value: T; log: string[] }> {
  const log: string[] = [];
  const saved = { warn: console.warn, log: console.log, info: console.info, error: console.error };
  const w =
    (kind: string) =>
    (...args: unknown[]) =>
      log.push(`${kind}: ${args.map((a) => (typeof a === 'string' ? a : canon(a))).join(' ')}`);
  console.warn = w('warn');
  console.log = w('log');
  console.info = w('info');
  console.error = w('error');
  try {
    return { value: await fn(), log };
  } finally {
    Object.assign(console, saved);
  }
}

export const PARSE_SEEDS = Array.from({ length: 12 }, (_, i) => 7001 + i * 11);

/**
 * One case. `platform` is 'worker' (Workers exist), 'none' (making one throws, as `new Worker`
 * does where there are none) or 'crash' (the Worker reports an error on one request).
 */
export async function parseCase(make: MakeClient, side: WorkerSide, platform: 'worker' | 'none' | 'crash', seed: number): Promise<string> {
  const r = rng(seed);
  const messages: string[] = [];
  let made = 0;
  const crashOn = platform === 'crash' ? 'x.crash' : null;
  const worker =
    platform === 'none'
      ? () => {
          throw new ReferenceError('Worker is not defined');
        }
      : () => {
          made++;
          return new FakeWorker(side, messages, crashOn);
        };
  const { value: lines, log } = await capture(async () => {
    const client = await make(worker);
    const lines: string[] = [];
    // in turn
    for (let i = 0; i < 4; i++) {
      const { source, filename } = input(r);
      lines.push(`parse ${filename} ${canon(source)} -> ${await settle(client.parseInBackground(source, filename))}`);
    }
    // all at once
    const batch = Array.from({ length: 5 }, () => input(r));
    const outs = await Promise.all(batch.map(({ source, filename }) => settle(client.parseInBackground(source, filename))));
    batch.forEach((b, i) => lines.push(`batch ${b.filename} -> ${outs[i]}`));
    // no filename, and past CHUNKY_ROWS (the client yields between columns)
    lines.push(`default name -> ${await settle(client.parseInBackground(csv(r, 3)))}`);
    if (seed % 4 === 1) lines.push(`big -> ${await settle(client.parseInBackground(csv(r, 20_050), 'big.csv'))}`);
    // a source the worker can't read (a number has no .text()): the error comes back as the message
    lines.push(`unreadable -> ${await settle(client.parseInBackground(42 as unknown as string, 'x.csv'))}`);
    if (crashOn) {
      let settled = 'pending';
      void client.parseInBackground('a,b\n1,2', crashOn).then(
        () => (settled = 'resolved'),
        () => (settled = 'rejected'),
      );
      for (let i = 0; i < 5; i++) await new Promise((res) => setTimeout(res, 0));
      lines.push(`after a worker error the request is ${settled}`);
      lines.push(`then -> ${await settle(client.parseInBackground('name,lat,lng\nA,1,2', 'x.csv'))}`);
    }
    return lines;
  });
  return [...lines, `workers made ${made}`, ...messages, `console ${canon(log)}`].join('\n');
}
