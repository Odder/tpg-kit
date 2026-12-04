// The golden script for the geocoder Worker's handler, and how what it produces is pinned. The
// digest in worker.golden.test.ts is a recording of this same script run through a reference
// worker body, run as a script with its globals (addEventListener, postMessage, fetch) stubbed.
// Both read @tpg-kit/geodata's real files through the same fetch. So a passing test says: the same requests
// give the same indexes (every array, byte for byte), transfer lists, errors and order.
//
// One reply pins an error message V8 writes itself (JSON.parse on bytes that aren't JSON): a Node
// upgrade that rewords it shows up there. A digest is SHA-256 over the canonical text, written
// with the letters a-p for the hex digits 0-f.
//
// This file imports types only from the package, so a harness can run it against a reference
// worker.

import { createHash } from 'node:crypto';
import type { GeoGrid } from './geocoder-index';
import type { FetchLike, FetchResponse } from './platform';
import type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A bit-exact, order-keeping text for a value (numbers as IEEE-754 bits, arrays by SHA-256). */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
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

/** Where the script's maps are served. */
export const BASE = 'https://example.invalid/data/';

/**
 * The script's fetch over geodata's files (`read` gives a file's bytes, or null): a file is
 * served under BASE; `/missing/` answers 404, `/offline/` rejects as a network failure does,
 * `/broken/` fails while reading the body, `/garbage.bin` is bytes that are neither format.
 */
export function scriptFetch(read: (path: string) => Uint8Array | null, log: string[]): FetchLike {
  return async (url: string): Promise<FetchResponse> => {
    log.push(`fetch ${url}`);
    if (url.includes('/offline/')) throw new TypeError('fake network failure');
    const path = url.startsWith(BASE) ? url.slice(BASE.length) : null;
    const body = url.endsWith('/garbage.bin') ? new TextEncoder().encode('not a map {') : path && !url.includes('/missing/') ? read(path) : null;
    const broken = url.includes('/broken/');
    if (!body && !broken) {
      return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(new TextDecoder().decode(body ?? new Uint8Array(0))),
      arrayBuffer: async () => {
        if (broken) throw new Error('fake body failure');
        const copy = new Uint8Array(body!.length);
        copy.set(body!);
        return copy.buffer;
      },
    };
  };
}

/** What the land index says about one tile: its file and its grid (land.ts's tileGrid). */
function landTiles(read: (path: string) => Uint8Array | null): { file: string; grid: GeoGrid }[] {
  const index = JSON.parse(new TextDecoder().decode(read('geocoding/land/index.json')!)) as { tiles: [number, number, number, string][] };
  return index.tiles.map(([x, y, size, file]) => ({ file, grid: { x0: x - 180, y0: y - 90, nx: Math.min(size, 360 - x), ny: Math.min(size, 180 - y) } }));
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** The requests, in steps: each step's go in together, then they all finish. */
export function steps(read: (path: string) => Uint8Array | null): WithoutId<GeocoderWorkerRequest>[][] {
  const tiles = landTiles(read);
  const pick = (k: number) => tiles[Math.floor((k / 7) * tiles.length) % tiles.length];
  const countries = 'geocoding/countries-4de37e4f05a5.bin';
  return [
    [{ url: `${BASE}geocoding/land/${pick(1).file}`, grid: pick(1).grid }],
    [
      { url: `${BASE}geocoding/land/${pick(2).file}`, grid: pick(2).grid },
      { url: `${BASE}geocoding/land/${pick(3).file}` },
      { url: `${BASE}${countries}` },
      { url: `${BASE}geocoding/land/${pick(4).file}`, grid: pick(5).grid },
    ],
    [{ url: `${BASE}geocoding.geojson` }, { url: `${BASE}geocoding.geojson`, grid: { x0: -180, y0: -90, nx: 90, ny: 45 } }],
    [
      { url: `${BASE}missing/${countries}` },
      { url: `${BASE}offline/${countries}` },
      { url: `${BASE}broken/${countries}` },
      { url: `${BASE}garbage.bin` },
      { url: 'https://elsewhere.invalid/x.bin' },
      { url: `${BASE}geocoding/land/${pick(6).file}`, grid: pick(6).grid },
    ],
  ];
}

/** What a handler is made of: createGeocoderHandler, or a reference worker body under stubs. */
export type MakeHandler = (post: (data: GeocoderWorkerReply, transfer?: ArrayBuffer[]) => void, fetch: FetchLike) => (req: GeocoderWorkerRequest) => unknown;

/** Which of a reply's arrays a transfer list hands over (by identity), in its order. */
function transferNames(msg: GeocoderWorkerReply, transfer: readonly ArrayBuffer[]): string[] {
  const data = msg.ok ? (msg.data as unknown as Record<string, unknown>) : {};
  return transfer.map((t) => {
    for (const k of Object.keys(data)) if ((data[k] as { buffer?: unknown } | null)?.buffer === t) return k;
    return '?';
  });
}

/** Runs the script: every fetch, every reply with its transfer list (detached once posted), in order. */
export async function runScript(make: MakeHandler, read: (path: string) => Uint8Array | null): Promise<{ text: string; replies: number }> {
  const log: string[] = [];
  let replies = 0;
  const handle = make(
    (data, transfer = []) => {
      log.push(`reply ${canon(data)} transfer=[${transferNames(data, transfer).join(', ')}]`);
      replies++;
      if (transfer.length) structuredClone(transfer, { transfer });
    },
    scriptFetch(read, log),
  );
  let id = 1;
  for (const step of steps(read)) {
    const running: unknown[] = [];
    for (const body of step) {
      const req = { ...body, id: id++ };
      log.push(`request ${canon(req)}`);
      running.push(handle(req));
    }
    await Promise.all(running);
    for (let k = 0; k < 3; k++) await new Promise((r) => setTimeout(r, 0));
    log.push('--');
  }
  return { text: log.join('\n'), replies };
}
