// The golden scenarios for the WebGPU code, and how what they produce is pinned. The digests in
// gpu.golden.test.ts are a recording of these same scenarios run through a reference
// implementation, the shader brought in exactly as Vite's ?raw loader brings it
// (`export default ${JSON.stringify(text)}`), with a reference perf.ts, bundled with esbuild,
// one fresh copy of the modules per scenario, on the fake GPU in fake-gpu.test-utils.ts. So a
// passing test says: the same calls make the same WebGPU calls in the same order (every buffer,
// write, bind group, dispatch, copy, submit, map and destroy), log the same lines, and give the
// same results and errors, bit for bit.
//
// - Every input comes from a seed (mulberry32): points on the sphere, in clusters, across the
//   antimeridian, at the poles, antipodal and repeated. There are no literal coordinates except
//   the poles and the antimeridian.
// - A scenario's text holds the whole trace, the console lines and each step's outcome, every
//   number as its IEEE-754 bits. Its digest is SHA-256 over that text, written with the letters
//   a-p for the hex digits 0-f.
// - The perf timers are pinned by name and order only (`[PERF:GPU] findTopMidpoints:phase1`): their
//   durations vary, and their details are formatted with toLocaleString. The code's own `[GPU]`
//   lines are pinned whole.
//
// This file imports types only from the package, so a harness can run it against a reference
// implementation.

import { type FakeGpu, type FakeGpuOptions, installFakeGpu, sha256 } from './fake-gpu.test-utils';
import type * as GeoGpu from './index';

/** What a scenario calls: the package's exports. */
export type GpuApi = Pick<typeof GeoGpu, 'initGpu' | 'isGpuAvailable' | 'isGpuReady' | 'getGpuDevice' | 'getGpuLimits' | 'gpuFindTopMidpoints'>;

/** The perf settings a scenario sets (base's perfConfig, or a reference perf.ts's). */
export interface PerfSettings {
  enabled: boolean;
  logThresholdMs: number;
  warnThresholdMs: number;
  errorThresholdMs: number;
  enableMemoryTracking: boolean;
}

/** A fresh copy of the modules: the API and the perfConfig of the perf module it logs through. */
export type Load = () => Promise<{ api: GpuApi; perfConfig: PerfSettings }>;

type Step = (api: GpuApi, fake: FakeGpu) => Promise<unknown>;
export interface Scenario {
  name: string;
  steps: Step[];
  fake?: FakeGpuOptions;
}

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

export const digest = (text: string): string => sha256(text);

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits. */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

// ─── Inputs ──────────────────────────────────────────────────────────────────────────────────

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

interface LatLng {
  lat: number;
  lng: number;
}
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Uniform on the sphere, to six decimals (as coordinates come in). */
export function sphere(rand: () => number, n: number): LatLng[] {
  return Array.from({ length: n }, () => ({
    lat: round6((Math.asin(2 * rand() - 1) * 180) / Math.PI),
    lng: round6(rand() * 360 - 180),
  }));
}

/** `n` points within `spread` degrees of `c`, longitudes wrapped. */
export function around(rand: () => number, n: number, c: LatLng, spread: number): LatLng[] {
  return Array.from({ length: n }, () => ({
    lat: round6(Math.max(-90, Math.min(90, c.lat + (rand() - 0.5) * 2 * spread))),
    lng: round6(((c.lng + (rand() - 0.5) * 2 * spread + 540) % 360) - 180),
  }));
}

const antipode = (p: LatLng): LatLng => ({ lat: -p.lat, lng: p.lng > 0 ? p.lng - 180 : p.lng + 180 });

// ─── Scenarios ───────────────────────────────────────────────────────────────────────────────

const init: Step = (api) => api.initGpu();
const probe: Step = async (api) => ({
  available: api.isGpuAvailable(),
  ready: api.isGpuReady(),
  limits: api.getGpuLimits(),
  device: api.getGpuDevice() ? 'a device' : null,
});
const find =
  (a: LatLng[], b: LatLng[], target: LatLng, limit: number, minDistanceKm?: number): Step =>
  (api) =>
    minDistanceKm === undefined ? api.gpuFindTopMidpoints(a, b, target, limit) : api.gpuFindTopMidpoints(a, b, target, limit, minDistanceKm);
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Every path through the two files: device handling, the search's shapes and its failures. */
export function scenarios(): Scenario[] {
  const out: Scenario[] = [];
  const add = (name: string, steps: Step[], fake?: FakeGpuOptions) => out.push({ name, steps, fake });

  {
    const r = rng(1);
    const a = sphere(r, 50);
    const b = sphere(r, 60);
    const [t] = sphere(r, 1);
    add('small, no minimum distance', [probe, init, probe, find(a, b, t, 10, 0)]);
    add('small, 500 km minimum, and the default minimum', [init, find(a, b, t, 10, 500), find(a, b, t, 10)]);
    add('limit 1', [init, find(a, b, t, 1, 0)]);
  }
  {
    const r = rng(10);
    const [t] = sphere(r, 1);
    add('100 A refined: phase 2 past one workgroup', [init, find(sphere(r, 200), sphere(r, 150), t, 100, 0)]);
  }
  {
    const r = rng(14);
    const a = sphere(r, 200);
    const b = sphere(r, 150);
    const [t] = sphere(r, 1);
    add('64 and 128 A refined: phase 2 on exactly one and two workgroups', [init, find(a, b, t, 64, 0), find(a, b, t, 128, 0)]);
  }
  {
    const r = rng(2);
    const [t] = sphere(r, 1);
    add('clustered around the target (f32 ties, the adaptive expansion)', [init, find(around(r, 3000, t, 3), around(r, 3000, t, 3), t, 25, 0)]);
  }
  {
    const r = rng(3);
    const a = sphere(r, 8300);
    const b = sphere(r, 16500);
    const [t] = sphere(r, 1);
    add('two A chunks by two B tiles', [init, find(a, b, t, 50, 0)]);
  }
  {
    const r = rng(8);
    const [t] = sphere(r, 1);
    add('one full A chunk (8,192)', [init, find(sphere(r, 8192), sphere(r, 10), t, 20, 0)]);
    add('one A past a chunk (8,193)', [init, find(sphere(r, 8193), sphere(r, 10), t, 20, 0)]);
    add('one full B tile (16,384)', [init, find(sphere(r, 64), sphere(r, 16384), t, 20, 0)]);
    add('one B past a tile (16,385), one A past a workgroup (65)', [init, find(sphere(r, 65), sphere(r, 16385), t, 20, 0)]);
  }
  {
    const r = rng(4);
    const a = sphere(r, 20);
    const b = sphere(r, 20);
    const [t] = sphere(r, 1);
    add('a limit above the combinations', [init, find(a, b, t, 1000, 0)]);
    add('limit 0', [init, find(a, b, t, 0, 0)]);
    add('no A points', [init, find([], b, t, 10, 0)]);
    add('no B points', [init, find(a, [], t, 10, 0)]);
    add('a minimum distance past half the circumference (30,000 km)', [init, find(a, b, t, 10, 30000)]);
  }
  {
    // Phase 1 finds no B for an A. First every pair is excluded, over two B tiles: 20,016 km is
    // just past half the circumference, so the threshold rounds to -1 in f32 and only an exact
    // antipode would pass. Then one A among others has every B within the minimum: all B sit
    // within half a degree of it, 500 km is the minimum, and the limit is above the A that have one.
    const r = rng(15);
    const a = sphere(r, 20);
    const b = sphere(r, 16500);
    const [t, c] = sphere(r, 2);
    const near = around(r, 40, c, 0.5);
    const others = sphere(r, 5);
    add('an A with no valid B in any tile (every pair excluded; one A among others)', [init, find(a, b, t, 10, 20016), find([c, ...others], near, t, 10, 500)]);
  }
  {
    const r = rng(5);
    const b = sphere(r, 40);
    const a = [...b.slice(0, 10).map(antipode), ...b.slice(10, 20), ...sphere(r, 10)];
    add('antipodal and identical pairs, the target near the north pole', [init, find(a, b, { lat: 89.9, lng: 0 }, 30, 0)]);
    add('across the antimeridian', [
      init,
      find(around(r, 200, { lat: 0, lng: 179.9 }, 1), around(r, 200, { lat: 0, lng: -179.9 }, 1), { lat: 0, lng: 180 }, 20, 0),
    ]);
    const described = b.map((p, i) => ({ ...p, description: `Place ${i}` }));
    add('the target on the south pole, points with descriptions', [init, find(described, a, { lat: -90, lng: 0 }, 15, 0)]);
  }
  {
    const r = rng(6);
    const a = sphere(r, 300);
    const b = sphere(r, 300);
    const [t, u] = sphere(r, 2);
    add('the pipelines kept across calls on one device', [init, find(a, b, t, 20, 0), find(a, b, u, 20, 100)]);
    add('a lost device, then init again: a new device and new pipelines', [
      init,
      find(a, b, t, 5, 0),
      async (_api, fake) => {
        fake.loseDevice('destroyed', 'gone');
        await nextTask();
      },
      probe,
      init,
      probe,
      find(a, b, t, 5, 0),
    ]);
    add('concurrent inits share one adapter request', [(api) => Promise.all([api.initGpu(), api.initGpu(), api.initGpu()]), init]);
    add('a map that fails in phase 1 (the second map)', [init, find(a, sphere(rng(7), 17000), t, 5, 0)], { failMapAt: 2 });
    add('a map that fails in phase 2', [init, find(a, b, t, 5, 0)], { failMapAt: 2 });
    add('maps that resolve on a later task', [init, find(a, b, t, 20, 0)], { mapDelay: true });
    add('a search before init', [probe, find(a, b, t, 5, 0)]);
  }
  add('no navigator.gpu', [probe, init, init, probe], { available: false });
  add('no adapter, and the failure sticks', [init, init, probe], { adapter: null });
  add('requestDevice rejects', [init, probe], { requestDevice: 'reject' });
  add("the adapter's limits asked of the device", [init, probe], {
    adapterLimits: { maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 29 },
  });
  return out;
}

// ─── Running one ─────────────────────────────────────────────────────────────────────────────

const PERF_LINE = /^\s*%c\[PERF:(\w+)\] (.*?): [\d.]+(?:μs|ms|s)(?: \(.*\))?(?: \[Heap: .*\])?$/;

function line(level: string, args: unknown[]): unknown[] {
  const perf = typeof args[0] === 'string' ? PERF_LINE.exec(args[0]) : null;
  if (perf) return [level, `[PERF:${perf[1]}] ${perf[2]}`];
  return [level, ...args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : a))];
}

export interface Run {
  /** the canonical text: trace, console lines, outcomes */
  text: string;
  events: number;
  lines: number;
  /** results across the scenario's searches */
  results: number;
}

/** One scenario on a fresh copy of the modules and a fresh fake GPU. */
export async function runScenario(load: Load, scenario: Scenario): Promise<Run> {
  const { api, perfConfig } = await load();
  Object.assign(perfConfig, {
    enabled: true,
    logThresholdMs: -1,
    warnThresholdMs: Number.POSITIVE_INFINITY,
    errorThresholdMs: Number.POSITIVE_INFINITY,
    enableMemoryTracking: false,
  });
  const fake = installFakeGpu(scenario.fake);
  const log: unknown[][] = [];
  const levels = ['log', 'warn', 'error', 'info', 'debug'] as const;
  const saved = levels.map((l) => console[l]);
  for (const l of levels) console[l] = (...args: unknown[]) => log.push(line(l, args));
  const outcomes: unknown[] = [];
  try {
    for (const step of scenario.steps) {
      try {
        outcomes.push(['ok', await step(api, fake)]);
      } catch (e) {
        outcomes.push(['threw', e instanceof Error ? `${e.name}: ${e.message}` : String(e)]);
      }
    }
  } finally {
    levels.forEach((l, i) => {
      console[l] = saved[i];
    });
    fake.restore();
  }
  const results = outcomes.reduce<number>(
    (n, o) => n + (Array.isArray(o) && o[0] === 'ok' && Array.isArray(o[1]) && typeof o[1][0] === 'object' ? o[1].length : 0),
    0,
  );
  return { text: canon({ trace: fake.trace, log, outcomes }), events: fake.trace.length, lines: log.length, results };
}
