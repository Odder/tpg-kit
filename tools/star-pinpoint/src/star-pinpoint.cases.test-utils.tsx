// The equivalence cases for the Star Pinpoint page, without a plate solve:
// star-pinpoint.equivalence.test.tsx plays them on the page, so a case uses only DOM events and the Kit.
//
// The star Worker is the case's: a fake that logs every message the page's SkyClient posts and answers
// an analysis by the case's script (progress, then 'analyzed' with made-up detections and no plate, or
// an error). So the page's states up to a plate solve show, and the solver itself stays where it's
// goldened (@tpg-kit/sky; the Worker's message round trip in sky-worker.equivalence.test.ts).
//
// Every photo is made here: a structurally real JPEG with a made-up camera's EXIF (its time and zone,
// its exposure, a 35 mm-equivalent focal length; @tpg-kit/browser's photo-files.test-utils, nobody's
// photo). The platform a case sets up (each case puts it back when it unmounts):
// object URLs (logged); an Image that loads a JPEG at its SOF marker's size; fetch of an object URL
// (the page reads its own photo back, logged); Blob's arrayBuffer() and text() through FileReader;
// every element 1000 × 700 px at the page's top left (the photo pane fits the photo to it); the clipboard
// logged; pointer capture a no-op; timers of a second or more held. 'maplibre-gl' is ui/map's recording
// fake, and after every step its new trace lines go into the log. Date is frozen at CLOCK by the test
// file.
import type { JSX } from '@solidjs/web';
import { onCleanup } from 'solid-js';
import { buildTiff, jpegSize, makeJpeg, type TiffEntry } from '../../../packages/browser/src/photos/photo-files.test-utils';
import { resetTrace, trace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { $, $$, type Case, click, type Log } from '../../../tooling/vitest/equiv.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  StarPinpoint: (props: any) => JSX.Element;
}

/** The mock's epoch (2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

// ── The photos ──────────────────────────────────────────────────────────────

const W = 1600;
const H = 1200;
/** A made-up phone's night shot: its time, zone and exposure, and a 24 mm-equivalent lens. */
function nightTiff(opts: { time?: string; zone?: string }): Uint8Array {
  const ifd0: TiffEntry[] = [
    { tag: 0x010f, type: 2, value: 'Synthcam' },
    { tag: 0x0110, type: 2, value: 'Night 2' },
  ];
  const exif: TiffEntry[] = [
    { tag: 0x829a, type: 5, value: [10, 1] },
    { tag: 0xa405, type: 3, value: 24 },
  ];
  if (opts.time) exif.push({ tag: 0x9003, type: 2, value: opts.time });
  if (opts.zone) exif.push({ tag: 0x9011, type: 2, value: opts.zone });
  return buildTiff(ifd0, exif);
}
export const NIGHT = () =>
  new File([makeJpeg(W, H, nightTiff({ time: '2030:01:15 22:04:31', zone: '+01:00' }))], 'synthetic-night.jpg', { type: 'image/jpeg' });
const UNDATED = () => new File([makeJpeg(W, H, nightTiff({}))], 'synthetic-undated.jpg', { type: 'image/jpeg' });
const NOT_A_PHOTO = () => new File(['just some text'], 'notes.txt', { type: 'text/plain' });

/** `n` made-up star detections, spread over the frame. */
function detections(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    x: Math.round((((i * 0.618034) % 1) * (W - 80) + 40) * 100) / 100,
    y: Math.round((((i * 0.414214) % 1) * (H - 80) + 40) * 100) / 100,
    flux: 40 - i * 0.5,
    peak: 0.3,
    fwhm: 2.4,
    elong: 1.05,
    area: 9,
    snr: 30 - i * 0.2,
    saturated: false,
    sigma: 0.08,
  }));
}

// ── The star Worker ─────────────────────────────────────────────────────────

/** How the case's Worker answers an analysis: its detection count (the sky recognised when `solved`), or an error. */
export type Answer = { stars: number; solved?: boolean } | { error: string };

/** The made-up lens of a sky that solves: a 1600 px wide frame, its centre in the middle. */
export const LENS = { f: 1100, cx: W / 2, cy: H / 2, k1: 0, k2: 0 };
/** What an analysis that solves adds: a plate, three named stars and a figure. */
const SOLVED = {
  plate: {
    R: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    K: LENS,
    rmsPx: 0.42,
    matched: 9,
    expected: 11,
    depthMag: 4.5,
    log10FalseAlarm: -12,
    elapsedMs: 5,
  },
  labels: [
    { det: 0, x: 400, y: 300, mag: 0.5, name: 'Star A', planet: false },
    { det: 1, x: 900, y: 500, mag: 1.4, name: 'Star B', planet: false },
    { det: 2, x: 1200, y: 800, mag: 2.1, name: 'Planet C', planet: true },
  ],
  constellations: [{ id: 'fig', name: 'A Figure', paths: [[400, 300, 900, 500, 1200, 800]], label: [800, 520] }],
};

// biome-ignore lint/suspicious/noExplicitAny: the messages and globals a case handles, structurally.
type Any = any;

function workerClass(log: Log, answers: Answer[], fixes: unknown[], later: (fn: () => void) => void) {
  return class FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(url: URL | string, options: unknown) {
      log(`new Worker ${String(url).split('/').pop()} ${JSON.stringify(options)}`);
    }
    postMessage(msg: Any) {
      log(`worker gets ${JSON.stringify({ ...msg, blob: msg.blob ? `photo (${msg.blob.size} bytes, ${msg.blob.type})` : undefined })}`);
      if (msg.type === 'fix') {
        // Each fix asked for takes the next answer; the last one stays for every fix after it. An
        // answer that is a promise goes out once it settles (a test holding a fix back).
        const result = fixes.length > 1 ? fixes.shift() : (fixes[0] ?? null);
        const send = (r: unknown) => later(() => this.onmessage?.({ data: { type: 'fixed', id: msg.id, result: r, matchedDets: [0, 1, 2] } }));
        if (result instanceof Promise) void result.then(send);
        else send(result);
        return;
      }
      if (msg.type !== 'analyze') return;
      const answer = answers.shift() ?? { stars: 0 };
      const replies: Any[] = ['decoding', 'detecting', 'matching'].map((stage) => ({ type: 'progress', id: msg.id, stage }));
      if ('error' in answer) replies.push({ type: 'error', id: msg.id, message: answer.error });
      else
        replies.push({
          type: 'analyzed',
          id: msg.id,
          width: W,
          height: H,
          detections: detections(answer.stars),
          ...(answer.solved ? SOLVED : { plate: null, labels: [], constellations: [] }),
        });
      const send = () => {
        const r = replies.shift();
        if (!r) return;
        this.onmessage?.({ data: r });
        later(send);
      };
      later(send);
    }
    terminate() {
      log('worker terminated');
    }
  };
}

// ── The platform ────────────────────────────────────────────────────────────

const LONG_TIMER_MS = 1000;

function installPlatform(log: Log, answers: Answer[], fixes: unknown[]): () => void {
  const g = globalThis as Any;
  const saved = {
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
    Image: g.Image,
    Worker: g.Worker,
    fetch: g.fetch,
    arrayBuffer: Blob.prototype.arrayBuffer,
    text: Blob.prototype.text,
    rect: Element.prototype.getBoundingClientRect,
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    capture: Element.prototype.setPointerCapture,
    setTimeout: g.setTimeout,
  };
  const later = (fn: () => void) => saved.setTimeout(fn, 0);
  const blobs = new Map<string, Blob>();
  let n = 0;
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:case/${++n}`;
    blobs.set(url, blob);
    log(`createObjectURL ${url} (${blob.size} bytes${blob.type ? `, ${blob.type}` : ''})`);
    return url;
  };
  URL.revokeObjectURL = (url: string) => log(`revokeObjectURL ${url}`);
  const read = (blob: Blob, how: 'readAsArrayBuffer' | 'readAsText') =>
    new Promise<Any>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r[how](blob);
    });
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return read(this, 'readAsArrayBuffer');
  };
  Blob.prototype.text = function (this: Blob) {
    return read(this, 'readAsText');
  };
  g.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(url: string) {
      const blob = blobs.get(url);
      void (async () => {
        const size = blob ? jpegSize(new Uint8Array(await blob.arrayBuffer())) : null;
        if (size) {
          this.naturalWidth = size.width;
          this.naturalHeight = size.height;
          log(`img load ${url} ${size.width}x${size.height}`);
          this.onload?.();
        } else {
          log(`img error ${url}`);
          this.onerror?.();
        }
      })();
    }
  };
  g.fetch = async (url: string) => {
    log(`fetch ${url}`);
    const blob = blobs.get(String(url));
    if (!blob) throw new TypeError('Failed to fetch');
    return { blob: async () => blob };
  };
  g.Worker = workerClass(log, answers, fixes, later);
  Element.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: (text: string) => (log(`clipboard ${text}`), Promise.resolve()) },
  });
  Element.prototype.setPointerCapture = () => {};
  g.setTimeout = (fn: () => void, ms = 0, ...rest: unknown[]) => {
    if (ms >= LONG_TIMER_MS) {
      log(`timer ${ms} ms held`);
      return -1;
    }
    return saved.setTimeout(fn, ms, ...rest);
  };
  return () => {
    URL.createObjectURL = saved.create;
    URL.revokeObjectURL = saved.revoke;
    for (const [k, v] of [
      ['Image', saved.Image],
      ['Worker', saved.Worker],
      ['fetch', saved.fetch],
    ] as const) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    Blob.prototype.arrayBuffer = saved.arrayBuffer;
    Blob.prototype.text = saved.text;
    Element.prototype.getBoundingClientRect = saved.rect;
    if (saved.clipboard) Object.defineProperty(navigator, 'clipboard', saved.clipboard);
    else delete (navigator as Any).clipboard;
    Element.prototype.setPointerCapture = saved.capture;
    g.setTimeout = saved.setTimeout;
  };
}

// ── Doing things ────────────────────────────────────────────────────────────

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
export async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 3000; i++) {
    if (ok()) return;
    await tick();
  }
  throw new Error(`never happened: ${what}`);
}
export const text = () => document.body.textContent ?? '';

/** The button (or other element) whose own text, trimmed, starts with `label`. */
export function byText(label: string, selector = 'button'): HTMLElement {
  const el = $$(selector).find((e) => e.textContent?.trim().startsWith(label));
  if (!el) throw new Error(`no ${selector} "${label}"`);
  return el as HTMLElement;
}

export function pick(input: Element | null, files: File[]): void {
  if (!input) throw new Error('no file input');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
export const photoInput = () => $('input[type="file"]');
/** A `change` with this value, as a person leaving a field does. */
export function change(el: Element | null, value: string): void {
  if (!el) throw new Error('no field');
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
export const pressEscape = () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

function drain(log: Log): void {
  for (const l of trace.splice(0)) log(`map ${l}`);
}
export const step = (name: string, act: (log: Log) => void | Promise<void>) => ({
  name,
  act: async (log: Log) => {
    await act(log);
    await tick();
    drain(log);
  },
});

// ── The cases ───────────────────────────────────────────────────────────────

/** The page over the cases' platform, its star Worker answering an analysis as `answers` say, and a fix as `fixes` do. */
export const pageView =
  (kit: Kit, answers: Answer[], fixes: unknown[] = []) =>
  (log: Log) => {
    resetTrace();
    const restore = installPlatform(log, [...answers], [...fixes]);
    log(`title ${document.title}`);
    onCleanup(() => {
      drain(log);
      log(`title ${document.title}`);
      restore();
    });
    return <kit.StarPinpoint />;
  };

/** One file picked on the page, waited on until the page's text matches `shows` (for the page's own tests). */
export function pickCase(kit: Kit, id: string, file: File, shows: RegExp, answers: Answer[] = [{ stars: 3 }]): Case {
  return {
    id,
    view: pageView(kit, answers),
    steps: [
      step(`${file.name} is picked`, async () => {
        pick(photoInput(), [file]);
        await until(() => shows.test(text()), `the page shows ${shows}`);
      }),
    ],
  };
}

export function cases(kit: Kit): Case[] {
  const view = (answers: Answer[]) => pageView(kit, answers);
  const title = step('the tab is titled', (log) => log(`title ${document.title}`));
  const analysed = (file: () => File, what: RegExp) =>
    step('a night photo is opened and analysed', async () => {
      pick(photoInput(), [file()]);
      await until(() => what.test(text()), `the analysis says ${what}`);
    });

  return [
    {
      id: 'empty: before a photo, then a file that is no photo',
      view: view([]),
      steps: [title, step('a text file is picked', () => pick(photoInput(), [NOT_A_PHOTO()]))],
    },
    {
      id: 'a dated night photo: too few stars; the time, lens (a re-match: no match), atmosphere and layers panels',
      view: view([{ stars: 3 }, { stars: 40 }]),
      steps: [
        analysed(NIGHT, /I found only 3 stars/),
        step('the time chip opens its panel', () => click(byText('2030-01-15 22:04:31'))),
        step('the zone set to UTC−5', () => change($('select'), '-300')),
        step('the FOV chip opens the lens panel', () => click(byText('FOV '))),
        step('a FOV hint of 58°', () => change($('input[placeholder="e.g. 69"]'), '58')),
        step('Re-match: points of light, no match', async () => {
          click(byText('Re-match'));
          await until(() => /I found 40 points of light/.test(text()), 'the second analysis');
        }),
        step('Atmosphere', () => click(byText('Atmosphere'))),
        step('an elevation and a temperature', () => {
          const [elevation, temperature] = $$('input[type="number"]').slice(-2);
          change(elevation, '120');
          change(temperature, '-4');
        }),
        step('Layers', () => click(byText('Layers'))),
        step('every dot found, star names off', () => {
          click(byText('Every dot I found', 'label').querySelector('input'));
          click(byText('Star names', 'label').querySelector('input'));
        }),
        step('Verticals: drawing', () => click(byText('Verticals'))),
        step('Escape stops it', pressEscape),
        step('Sea horizon: marking, with its panel', () => click(byText('Sea horizon'))),
        step('a click on the photo marks a point', () => {
          const pane = $('div.touch-none');
          for (const type of ['pointerdown', 'pointerup']) {
            const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 500, clientY: 350, button: 0 });
            Object.defineProperty(e, 'pointerId', { value: 1 });
            pane?.dispatchEvent(e);
          }
        }),
        step('the eye height set to 30 m', () => change($('input[min="0"][step="0.5"]'), '30')),
        step('Sea horizon off', () => click(byText('Marking sea horizon'))),
        step('Held level off', () => click(byText('Held level'))),
      ],
    },
    {
      id: 'an undated photo: no time and no zone, then the time typed',
      view: view([{ stars: 8 }]),
      steps: [
        analysed(UNDATED, /points of light/),
        step('Set the time', () => click(byText('Set the time'))),
        step('the clock typed: 21:30', () => change($('input[type="datetime-local"]'), '2030-01-15T21:30')),
      ],
    },
    {
      id: 'the analysis fails: the Worker answers with an error',
      view: view([{ error: 'The source image could not be decoded.' }]),
      steps: [analysed(NIGHT, /The source image could not be decoded\./)],
    },
  ];
}
