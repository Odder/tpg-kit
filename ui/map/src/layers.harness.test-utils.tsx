// The layers' equivalence harness: plays a case (components under a MapProvider over the recording
// FakeMap, then a script of prop changes, map events and animation frames) and returns the whole
// trace with its digest. The goldens (__fixtures__/layers-goldens.json) are these digests; the
// equivalence tests make the same recording and compare.
//
// What a trace holds, in order: every MapLibre call the fake records, every callback a case passes
// (`callback …`), console.warn and console.error, the 2D canvas drawing behind an image, the object
// URLs made and revoked (with their content's digest), and markers between the steps.
//
// It is deterministic: fake timers (setTimeout, requestAnimationFrame, Date, performance) with the
// clock moved on 100 s per case, so perf's per-second call counter never carries over; fresh function
// handles and marker numbers per case; and the fake WASM reset. At the end every pending timer runs
// (the object URLs' delayed revokes), then the case unmounts and the timers run again.
//
// Colours are folded to one spelling before the digest (`#3b82f6`, `rgba(59,130,246,1)` and
// `rgb(var(--tpg-accent-blue))` are all `rgb(59 130 246)`), so a D38 replacement that keeps the value
// compares equal to the literal it replaced.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { type Accessor, createSignal, type JSX, type Setter } from 'solid-js';
import { render } from 'solid-js/web';
import { vi } from 'vitest';
import { FakeMap, type Hit, mouse, resetTrace, trace } from './fake-maplibre.test-utils';
import { BY_ID, type GoldenFormat } from './equiv.test-utils';
import { resetWasm } from './fake-wasm.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the kit's modules are taken as they are
export type Kit = Record<string, any>;

export interface Ctx {
  map: FakeMap;
  log: (entry: string) => void;
  /** The case's reactive props: the view reads them, the steps change them. */
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  p: Accessor<Record<string, any>>;
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  set: (patch: Record<string, any>) => void;
  setReady: Setter<boolean>;
  setMapOn: Setter<boolean>;
  emit: (type: string, x: number, y: number, hits?: Hit[], extra?: Record<string, unknown>) => void;
  /** Runs `n` animation frames (16 ms each). */
  frames: (n?: number) => Promise<void>;
  /** What a component handed its `ref` (ShardedPointLayer's api). */
  // biome-ignore lint/suspicious/noExplicitAny: whatever the ref carries
  refs: Record<string, any>;
}

export interface Case {
  /** Unique, stable: the golden is looked up by it. */
  id: string;
  /** Played with touch on (`ontouchstart` in window, `navigator.maxTouchPoints` 1), in the touch test file. */
  touch?: boolean;
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  props?: Record<string, any>;
  /** The map is there and ready from the start unless these say otherwise. */
  ready?: boolean;
  mapOn?: boolean;
  /** The basemap's own layers, if not the default background and symbol layer. */
  style?: { id: string; type: string }[];
  view: (k: Kit, c: Ctx) => JSX.Element;
  steps?: [string, (c: Ctx) => void | Promise<void>][];
}

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
export const digest = (text: string): string => toLetters(createHash('sha256').update(text).digest('hex'));

const CHANNELS: Record<string, string> = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));
/** One spelling per colour (see the header). */
export function foldColours(text: string): string {
  return text
    .replace(/var\(--tpg-([a-z-]+)\)/g, (m, t: string) => CHANNELS[t] ?? m)
    .replace(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi, (_, r, g, b) => `rgb(${parseInt(r, 16)} ${parseInt(g, 16)} ${parseInt(b, 16)})`)
    .replace(
      /rgba?\(\s*(\d+)\s*,?\s*(\d+)\s*,?\s*(\d+)\s*(?:[,/]\s*([\d.]+)\s*)?\)/g,
      (_, r, g, b, a) => `rgb(${r} ${g} ${b}${a === undefined ? '' : ` / ${a}`})`,
    )
    .replace(/rgb\((\d+ \d+ \d+) \/ 1\)/g, 'rgb($1)');
}

// ─── What jsdom lacks, recorded: a 2D canvas, Path2D, object URLs ───────────────────────────────

class FakePath2D {
  constructor(readonly d: string) {}
}

function canvasContext(canvas: HTMLCanvasElement, kind: string) {
  const ops: string[] = [];
  const op = (s: string) => void ops.push(s);
  return {
    scale: (x: number, y: number) => op(`scale ${x} ${y}`),
    set fillStyle(v: string) {
      op(`fillStyle ${v}`);
    },
    set strokeStyle(v: string) {
      op(`strokeStyle ${v}`);
    },
    set lineWidth(v: number) {
      op(`lineWidth ${v}`);
    },
    fill: (p: FakePath2D, rule?: string) => op(`fill ${p.d} ${rule}`),
    stroke: (p: FakePath2D) => op(`stroke ${p.d}`),
    getImageData: (x: number, y: number, w: number, h: number) => {
      trace.push(`canvas ${kind} ${canvas.width}x${canvas.height}: ${ops.join('; ')}; getImageData ${x} ${y} ${w} ${h}`);
      return { width: w, height: h, data: `pixels of ${ops.length} drawing ops` };
    },
  };
}

interface Saved {
  getContext: typeof HTMLCanvasElement.prototype.getContext;
  Path2D: unknown;
  Blob: typeof Blob;
  createObjectURL: typeof URL.createObjectURL;
  revokeObjectURL: typeof URL.revokeObjectURL;
  warn: typeof console.warn;
  error: typeof console.error;
}

function install(): Saved {
  const g = globalThis as Record<string, unknown>;
  const saved: Saved = {
    getContext: HTMLCanvasElement.prototype.getContext,
    Path2D: g.Path2D,
    Blob: globalThis.Blob,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
    warn: console.warn,
    error: console.error,
  };
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    return canvasContext(this, kind);
  } as never;
  g.Path2D = FakePath2D;
  const texts = new WeakMap<Blob, string>();
  const OriginalBlob = saved.Blob;
  globalThis.Blob = class extends OriginalBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      texts.set(this, (parts ?? []).map((p) => (typeof p === 'string' ? p : `[${typeof p}]`)).join(''));
    }
  } as typeof Blob;
  let urls = 0;
  URL.createObjectURL = (b: Blob | MediaSource) => {
    const n = ++urls;
    const text = b instanceof OriginalBlob ? (texts.get(b) ?? '') : '';
    trace.push(`createObjectURL #${n} ${(b as Blob).type} ${text.length} chars ${digest(text).slice(0, 16)}`);
    return `blob:fake/${n}`;
  };
  URL.revokeObjectURL = (u: string) => void trace.push(`revokeObjectURL ${u}`);
  const describe = (a: unknown) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a));
  console.warn = (...args: unknown[]) => void trace.push(`console.warn ${args.map(describe).join(' | ')}`);
  console.error = (...args: unknown[]) => void trace.push(`console.error ${args.map(describe).join(' | ')}`);
  return saved;
}

function uninstall(saved: Saved) {
  const g = globalThis as Record<string, unknown>;
  HTMLCanvasElement.prototype.getContext = saved.getContext;
  g.Path2D = saved.Path2D;
  globalThis.Blob = saved.Blob;
  URL.createObjectURL = saved.createObjectURL;
  URL.revokeObjectURL = saved.revokeObjectURL;
  console.warn = saved.warn;
  console.error = saved.error;
}

/**
 * A touch device or not, as the layers test it when they're imported (`'ontouchstart' in window ||
 * navigator.maxTouchPoints > 0`, at module level). Each test file calls this before it imports the
 * layers. jsdom puts an `ontouchstart` on window itself, so without this every layer would think it
 * was on a phone.
 */
export function setTouch(on: boolean): void {
  if (on) Object.defineProperty(window, 'ontouchstart', { configurable: true, writable: true, value: null });
  else delete (window as { ontouchstart?: unknown }).ontouchstart;
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => (on ? 1 : 0) });
}

/** With MAP_TRACE_DIR set, writes a case's trace there (to diff two runs' traces). */
export function dump(id: string, text: string): void {
  const dir = process.env.MAP_TRACE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.txt`), text);
}

/**
 * The goldens' layout (layers-goldens.json, frame-goldens.json): one line per case, `"id": [lines, "digest"]`,
 * after the provenance, for the goldens' record mode (tooling/vitest/goldens.test-utils.ts).
 */
export const LINES: GoldenFormat = {
  build: (cases, p) =>
    `{\n${[['source', p.source] as [string, unknown], ['recordedWith', p.recordedWith], ...cases].map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`,
  parse: BY_ID.parse,
};

/** The order a golden holds its cases in: the desktop ones, then the touch ones (each file records its own). */
export const fileOrder = (cases: { id: string; touch?: boolean }[]): string[] =>
  [...cases.filter((c) => !c.touch), ...cases.filter((c) => c.touch)].map((c) => c.id);

// ─── Playing a case ─────────────────────────────────────────────────────────────────────────────

let clock = Date.UTC(2030, 2, 14, 12);

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

/** Plays one case on one side's components and returns its trace (colours folded), size and digest. */
export async function play(kit: Kit, c: Case): Promise<{ text: string; lines: number; digest: string }> {
  resetTrace();
  resetWasm();
  clock += 100_000;
  vi.useFakeTimers({
    now: clock,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date', 'performance'],
  });
  const saved = install();
  try {
    const map = new FakeMap();
    if (c.style) map.styleLayers = c.style;
    const [p, setP] = createSignal(c.props ?? {});
    const [ready, setReady] = createSignal(c.ready ?? true);
    const [mapOn, setMapOn] = createSignal(c.mapOn ?? true);
    const ctx: Ctx = {
      map,
      log: (entry) => void trace.push(`callback ${entry}`),
      p,
      set: (patch) => setP({ ...p(), ...patch }),
      setReady,
      setMapOn,
      emit: (type, x, y, hits = [], extra = {}) => map.emit(type, mouse(x, y, extra), hits),
      frames: async (n = 1) => {
        trace.push(`-- ${n} frame(s)`);
        await vi.advanceTimersByTimeAsync(16 * n);
      },
      refs: {},
    };
    const root = document.createElement('div');
    document.body.innerHTML = '';
    document.body.append(root);
    const value = { map: () => (mapOn() ? map : null), isReady: ready };
    trace.push(`== ${c.id}`);
    const dispose = render(() => <kit.MapProvider value={value}>{c.view(kit, ctx)}</kit.MapProvider>, root);
    await settle();
    for (const [name, act] of c.steps ?? []) {
      trace.push(`-- ${name}`);
      await act(ctx);
      await settle();
    }
    trace.push('-- every pending timer');
    await vi.runAllTimersAsync();
    trace.push('-- unmount');
    dispose();
    await settle();
    await vi.runAllTimersAsync();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    trace.push(`-- left behind: ${map.sources.size} sources, ${map.layers.size} layers, ${map.listeners.length} listeners`);
  } finally {
    uninstall(saved);
    vi.useRealTimers();
  }
  const text = foldColours(trace.join('\n'));
  return { text, lines: trace.length, digest: digest(text) };
}
