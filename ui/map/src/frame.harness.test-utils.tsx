// The frame's equivalence harness: plays a case (<Map>, the context menu, the popups, the display
// options or the tools, under MapSettingsProvider, then a script of prop changes, map and DOM events
// and time) and returns one recording with its digest. The goldens (__fixtures__/frame-goldens.json)
// are these digests; the equivalence tests make the same recording and compare.
//
// A recording holds, in order: the fake MapLibre's trace (fake-maplibre.test-utils.ts: the map <Map>
// makes, its controls, styles, camera, listeners, and every layer's calls), the whole <body> after
// mounting, after each step and after unmounting (equiv.test-utils.ts's serialisation, Portals
// included), every callback a case passes, console.warn/error, and what the components ask of the
// browser: the clipboard's text, window.open, prompt and alert, the basemap styles fetched (each answered
// with a small synthetic style), vibration. At the end, localStorage, and whether the dev handle
// (`window.__tpgMap`) is the last map made: <Map> hands each map to MapSettings' onMapCreated, which
// these cases set as the shell does.
//
// Deterministic as the layers' harness is (fake timers, Date and performance, the clock moved on per
// case), with two more things pinned: Number's toLocaleString, as 'en-US' (formatDistance writes
// 100 km and up with it, so the machine's locale would otherwise show), and the
// viewport's width. Colours are folded to one spelling, so a D38 replacement compares equal to the
// literal it replaced.
//
// Solid shows a write at its next flush, a microtask later. A map event is a task of its own in the
// browser, so `emit` and `emitLayerMap` flush once the event's listeners have run: a step that
// sends several sees each one land, as a person's clicks do. A step's prop changes (`set`) are not
// flushed: those made in one step land together, unless the step flushes between them.
import { type JSX, render } from '@solidjs/web';
import { type Accessor, createSignal, flush as flushSolid, type Setter } from 'solid-js';
import { vi } from 'vitest';
import { serialise } from './equiv.test-utils';
import { canon, FakeMap, type FakeMapGL, type Hit, maps, mouse, resetTrace, trace } from './fake-maplibre.test-utils';
import { resetWasm } from './fake-wasm.test-utils';
import { digest, foldColours } from './layers.harness.test-utils';
import { createMockMapSettings, type MockMapSettingsControl, type MockMapSettingsOptions } from './mock';
import { setViewport } from './viewport.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the kit's modules are taken as they are
export type FrameKit = Record<string, any>;

export interface FrameCtx {
  /** The case's reactive props: the view reads them, the steps change them. */
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  p: Accessor<Record<string, any>>;
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  set: (patch: Record<string, any>) => void;
  log: (entry: string) => void;
  /** The case's MapSettings controls (the unit, the template …). */
  settings: MockMapSettingsControl;
  /** The layer map a `layerMap` case renders over. */
  map: FakeMap;
  setReady: Setter<boolean>;
  /** The last map <Map> made. */
  gl: () => FakeMapGL;
  /** A map event on <Map>'s map, with these layer hits under it. */
  emit: (type: string, x: number, y: number, hits?: Hit[], extra?: Record<string, unknown>) => void;
  /** An event on the layer map. */
  emitLayerMap: (type: string, x: number, y: number, hits?: Hit[], extra?: Record<string, unknown>) => void;
  /** Moves the fake clock on (timers, animation frames). */
  advance: (ms: number) => Promise<void>;
  /** What a component handed its ref or onReady. */
  // biome-ignore lint/suspicious/noExplicitAny: whatever the ref carries
  refs: Record<string, any>;
  note: (text: string) => void;
}

export interface FrameCase {
  /** Unique, stable: the golden is looked up by it. */
  id: string;
  /** Played with touch on, in the touch test file. */
  touch?: boolean;
  /** The viewport's width in px (default: a 1280 px desktop). */
  width?: number;
  // biome-ignore lint/suspicious/noExplicitAny: a free-form prop bag
  props?: Record<string, any>;
  /** localStorage before anything mounts. */
  seed?: Record<string, string>;
  /** The settings' starting values (the mock's defaults otherwise: km, smart, the default map theme and template). */
  settings?: Pick<MockMapSettingsOptions, 'unit' | 'precision' | 'tpgCopyTemplate' | 'mapTheme'>;
  /** Render the view inside a MapProvider over a FakeMap (for MapTools on its own). */
  layerMap?: boolean;
  /** What window.prompt answers, in order. */
  prompts?: (string | null)[];
  view: (k: FrameKit, c: FrameCtx) => JSX.Element;
  steps?: [string, (c: FrameCtx) => void | Promise<void>][];
}

/** The basemap styles <Map> fetches (CartoDB's), answered with a small style of the same shape. */
export function syntheticStyle(url: string) {
  const name = url.split('/').slice(-2, -1)[0] ?? 'style';
  return {
    version: 8,
    name,
    sources: { carto: { type: 'vector', url: `https://example.invalid/${name}/tiles.json` } },
    layers: [
      { id: 'background', type: 'background' },
      { id: 'water', type: 'fill', source: 'carto' },
      { id: 'boundary_country', type: 'line', source: 'carto' },
      { id: 'road_major', type: 'line', source: 'carto' },
      { id: 'place_city_label', type: 'symbol', source: 'carto' },
      { id: 'roadname_major', type: 'symbol', source: 'carto' },
    ],
  };
}

const flush = async () => {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

let clock = Date.UTC(2030, 2, 14, 12);

/** Plays one case on one side's components: its recording (colours folded), size and digest. */
export async function playFrame(kit: FrameKit, c: FrameCase): Promise<{ text: string; lines: number; digest: string }> {
  resetTrace();
  resetWasm();
  clock += 100_000;
  setViewport(c.width ?? 'desktop');
  localStorage.clear();
  for (const [k, v] of Object.entries(c.seed ?? {})) localStorage.setItem(k, v);
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  const w = window as unknown as Record<string, unknown>;
  delete w.__tpgMap;
  vi.useFakeTimers({
    now: clock,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date', 'performance'],
  });
  const t = (line: string) => void trace.push(line);
  const describe = (a: unknown) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : canon(a));
  const prompts = [...(c.prompts ?? [])];
  const saved = {
    warn: console.warn,
    error: console.error,
    open: window.open,
    prompt: window.prompt,
    alert: window.alert,
    fetch: globalThis.fetch,
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    vibrate: Object.getOwnPropertyDescriptor(navigator, 'vibrate'),
    toLocaleString: Number.prototype.toLocaleString,
  };
  console.warn = (...args: unknown[]) => t(`console.warn ${args.map(describe).join(' | ')}`);
  console.error = (...args: unknown[]) => t(`console.error ${args.map(describe).join(' | ')}`);
  window.open = ((url?: string | URL, target?: string) => {
    t(`window.open ${canon(String(url))} ${canon(target)}`);
    return null;
  }) as typeof window.open;
  window.prompt = (message?: string) => {
    const answer = prompts.length ? (prompts.shift() as string | null) : null;
    t(`window.prompt ${canon(message)} → ${canon(answer)}`);
    return answer;
  };
  window.alert = (message?: unknown) => t(`window.alert ${canon(message)}`);
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    t(`fetch ${url}`);
    return { ok: true, status: 200, json: async () => syntheticStyle(url) } as Response;
  }) as typeof fetch;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => t(`clipboard.writeText ${canon(text)}`) },
  });
  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: (ms: number) => {
      t(`navigator.vibrate ${ms}`);
      return true;
    },
  });
  const toLocale = saved.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, _locales?: unknown, options?: Intl.NumberFormatOptions) {
    return toLocale.call(this, 'en-US', options);
  };
  const dom = (step: string) => t(`-- dom after ${step}\n${foldColours(serialise(document.body))}body style ${canon(document.body.getAttribute('style'))}`);
  try {
    const { settings, control } = createMockMapSettings({
      ...c.settings,
      storage: localStorage,
      onMapCreated: (m) => {
        w.__tpgMap = m;
      },
    });
    const map = new FakeMap();
    const [p, setP] = createSignal(c.props ?? {});
    const [ready, setReady] = createSignal(true);
    const ctx: FrameCtx = {
      p,
      set: (patch) => setP({ ...p(), ...patch }),
      log: (entry) => t(`callback ${entry}`),
      settings: control,
      map,
      setReady,
      gl: () => {
        const m = maps[maps.length - 1];
        if (!m) throw new Error('no map made yet');
        return m;
      },
      emit: (type, x, y, hits = [], extra = {}) => {
        ctx.gl().emit(type, mouse(x, y, extra), hits);
        flushSolid();
      },
      emitLayerMap: (type, x, y, hits = [], extra = {}) => {
        map.emit(type, mouse(x, y, extra), hits);
        flushSolid();
      },
      advance: async (ms) => {
        t(`-- ${ms} ms later`);
        await vi.advanceTimersByTimeAsync(ms);
      },
      refs: {},
      note: (text) => t(`-- ${text}`),
    };
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    t(`== ${c.id}`);
    const value = { map: () => map, isReady: ready };
    const dispose = render(
      () => (
        <kit.MapSettingsProvider settings={settings}>
          {c.layerMap ? <kit.MapProvider value={value}>{c.view(kit, ctx)}</kit.MapProvider> : c.view(kit, ctx)}
        </kit.MapSettingsProvider>
      ),
      root,
    );
    await flush();
    dom('mount');
    for (const [name, act] of c.steps ?? []) {
      t(`-- ${name}`);
      await act(ctx);
      await flush();
      dom(name);
    }
    t('-- every pending timer');
    await vi.runAllTimersAsync();
    dom('the timers');
    t('-- unmount');
    dispose();
    await flush();
    await vi.runAllTimersAsync();
    dom('unmount');
    const stored = Object.fromEntries(
      Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string)
        .sort()
        .map((k) => [k, localStorage.getItem(k)]),
    );
    t(`localStorage ${canon(stored)}`);
    t(
      `dev handle: ${maps.length ? (w.__tpgMap === maps[maps.length - 1] ? 'the last map' : canon(w.__tpgMap === undefined ? 'none' : 'another')) : 'no map made'}`,
    );
  } finally {
    console.warn = saved.warn;
    console.error = saved.error;
    window.open = saved.open;
    window.prompt = saved.prompt;
    window.alert = saved.alert;
    globalThis.fetch = saved.fetch;
    if (saved.clipboard) Object.defineProperty(navigator, 'clipboard', saved.clipboard);
    else delete (navigator as unknown as Record<string, unknown>).clipboard;
    if (saved.vibrate) Object.defineProperty(navigator, 'vibrate', saved.vibrate);
    else delete (navigator as unknown as Record<string, unknown>).vibrate;
    Number.prototype.toLocaleString = saved.toLocaleString;
    vi.useRealTimers();
    setViewport('desktop');
  }
  const text = foldColours(trace.join('\n'));
  return { text, lines: trace.length, digest: digest(text) };
}
