// The equivalence cases for the Pinpoint page: pinpoint.equivalence.test.tsx plays them on the page,
// so a case uses only DOM events, the map probe (map-probe.test-utils.tsx) and the Kit.
//
// Every photo is made here: a structurally real JPEG with a made-up camera's EXIF
// (@tpg-kit/browser's photo-files.test-utils, nobody's photo), "decoded" by the platform below. The
// landmarks of the solve are placed by geometry: a camera at a made-up spot, looking along a known
// heading through the photo's field of view, and four landmarks at known bearings and distances, one
// clicked a few pixels off, so the fit has a residual.
//
// The platform a case sets up (each case puts it back when it unmounts):
// - object URLs (logged), and an Image that loads a JPEG at the size its SOF marker says (a browser's
//   native decode) and refuses anything else;
// - Blob's arrayBuffer() and text() through FileReader (jsdom has FileReader but not those two), so
//   exifr and the page read the files as a browser would;
// - crypto.randomUUID as a counter; the clipboard, a download's click and a list's scrollTo logged;
//   pointer capture as a no-op; requestAnimationFrame as a timeout, so it runs before the next frame;
//   timers of a second or more held (the "copied" ticks and a download's revoke), so a slow run
//   can't change a frame.
// - 'maplibre-gl' is ui/map's recording fake (maplibre.test-utils.ts) and the map the probe; after
//   every step the fake's new trace lines and its markers go into the log.
// Date is frozen at CLOCK by the test file.
import type { JSX } from '@solidjs/web';
import { flush, onCleanup } from 'solid-js';
import { cameraTiff, jpegSize, makeJpeg } from '../../../packages/browser/src/photos/photo-files.test-utils';
import { $, $$, type Case, click, type Log, type Run, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { clickMap, menuAction, probe } from './map-probe.test-utils';
import { markers, resetTrace, trace } from './maplibre.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  Pinpoint: (props: any) => JSX.Element;
}

/** The mock's epoch (2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

// ── The photo and the scene ─────────────────────────────────────────────────

export const W = 1200;
export const H = 800;
/** 35 mm-equivalent 26 mm on a 3:2 frame: the FOV the page reads from the EXIF. */
export const PHOTO = () =>
  new File([makeJpeg(W, H, cameraTiff({ make: 'Synthcam', model: 'SC-1 Harbour', focalMm: 4.25, focal35: 26 }))], 'synthetic-harbour.jpg', {
    type: 'image/jpeg',
  });
/** The same camera, another frame size: a replaced photo whose pins no longer fit. */
const SQUARE = () =>
  new File([makeJpeg(900, 900, cameraTiff({ make: 'Synthcam', model: 'SC-1 Harbour', focal35: 26 }))], 'synthetic-square.jpg', { type: 'image/jpeg' });
const NOT_A_PHOTO = () => new File(['just some text'], 'notes.txt', { type: 'text/plain' });

export const DEG = Math.PI / 180;
const R = 6371008.8;
/** Where the made-up camera stood, and where it looked. */
export const CAMERA = { lat: 55.676, lng: 12.568 };
export const HEADING = 70;
export const HFOV = 64;

/** The point `d` metres from `p` along bearing `b` (degrees), on a sphere. */
export function destination(p: { lat: number; lng: number }, b: number, d: number) {
  const φ1 = p.lat * DEG;
  const λ1 = p.lng * DEG;
  const δ = d / R;
  const θ = b * DEG;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: Math.round((φ2 / DEG) * 1e7) / 1e7, lng: Math.round((λ2 / DEG) * 1e7) / 1e7 };
}

/** A level pinhole at HFOV: the column a bearing lands on. */
const column = (bearing: number, offPx = 0) => {
  const f = W / 2 / Math.tan((HFOV / 2) * DEG);
  return Math.round((W / 2 + f * Math.tan((bearing - HEADING) * DEG) + offPx) * 100) / 100;
};

/** Four landmarks at known bearings and distances; the third clicked 4 px off. */
const SCENE = [
  { name: 'Spire', bearing: HEADING - 24, distance: 900, y: 310, off: 0 },
  { name: 'Crane', bearing: HEADING - 9, distance: 2600, y: 365, off: 0 },
  { name: 'Mast', bearing: HEADING + 6, distance: 1300, y: 290, off: 4 },
  { name: 'Silo', bearing: HEADING + 21, distance: 4100, y: 380, off: 0 },
].map((l) => ({ name: l.name, x: column(l.bearing, l.off), y: l.y, ...destination(CAMERA, l.bearing, l.distance) }));

/** A saved Pinpoint session (the page's own JSON export format) of the scene. */
export const SESSION = (landmarks = SCENE) =>
  new File(
    [JSON.stringify({ app: 'tpg-pinpoint', version: 1, hfovDeg: HFOV, image: { width: W, height: H, name: 'synthetic-harbour.jpg' }, landmarks })],
    'session.json',
    {
      type: 'application/json',
    },
  );

// ── The platform ────────────────────────────────────────────────────────────

// biome-ignore lint/suspicious/noExplicitAny: the globals a case replaces, structurally.
type Any = any;
const LONG_TIMER_MS = 1000;
let blobs = new Map<string, Blob>();

function installPlatform(log: Log): () => void {
  const g = globalThis as Any;
  const saved = {
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
    Image: g.Image,
    arrayBuffer: Blob.prototype.arrayBuffer,
    text: Blob.prototype.text,
    uuid: crypto.randomUUID,
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    capture: Element.prototype.setPointerCapture,
    scrollTo: Element.prototype.scrollTo,
    aClick: HTMLAnchorElement.prototype.click,
    raf: g.requestAnimationFrame,
    setTimeout: g.setTimeout,
  };
  blobs = new Map();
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
  let id = 0;
  crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}` as Any;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: (text: string) => (log(`clipboard ${text}`), Promise.resolve()) },
  });
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.scrollTo = function (this: Element, o: Any) {
    log(`scrollTo ${JSON.stringify(o)}`);
  } as Any;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    log(`download ${this.download} from ${this.href}`);
  };
  g.requestAnimationFrame = (cb: (t: number) => void) => saved.setTimeout(() => cb(0), 0);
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
    if (saved.Image === undefined) delete g.Image;
    else g.Image = saved.Image;
    Blob.prototype.arrayBuffer = saved.arrayBuffer;
    Blob.prototype.text = saved.text;
    crypto.randomUUID = saved.uuid;
    if (saved.clipboard) Object.defineProperty(navigator, 'clipboard', saved.clipboard);
    else delete (navigator as Any).clipboard;
    Element.prototype.setPointerCapture = saved.capture;
    Element.prototype.scrollTo = saved.scrollTo;
    HTMLAnchorElement.prototype.click = saved.aClick;
    g.requestAnimationFrame = saved.raf;
    g.setTimeout = saved.setTimeout;
  };
}

// ── Doing things ────────────────────────────────────────────────────────────

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
/** Wait (by macrotasks) until `ok()`, or fail naming what never happened. */
export async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 3000; i++) {
    if (ok()) return;
    await tick();
  }
  throw new Error(`never happened: ${what}`);
}
export const text = () => document.body.textContent ?? '';

/** The button (or other element) whose own text, trimmed, is `label`. */
export function byText(label: string, selector = 'button'): HTMLElement {
  const el = $$(selector).find((e) => e.textContent?.trim() === label);
  if (!el) throw new Error(`no ${selector} "${label}"`);
  return el as HTMLElement;
}
const byTitle = (title: string) => {
  const el = $$('[title]').find((e) => e.getAttribute('title') === title);
  if (!el) throw new Error(`nothing titled "${title}"`);
  return el as HTMLElement;
};

/** Hand files to a file input, as picking them does. */
export function pick(input: Element | null, files: File[]): void {
  if (!input) throw new Error('no file input');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
export const photoInput = () => $('input[type="file"]:not([accept*="json"])');
export const jsonInput = () => $('input[type="file"][accept*="json"]');

/** The photo pane (the element listening for pointers). */
const pane = () => $('div[style*="touch-action"]');
/** A click on the photo at client px (the pane's box is at 0,0 and the photo unscaled in jsdom). */
function clickPhoto(x: number, y: number): void {
  const at = pane();
  if (!at) throw new Error('no photo pane');
  for (const type of ['pointerdown', 'pointerup']) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(e, 'pointerId', { value: 1 });
    Object.defineProperty(e, 'pointerType', { value: 'mouse' });
    at.dispatchEvent(e);
  }
}

/** Open a photo and wait until it shows and its EXIF has set the FOV chip to `fov`. */
async function openThePhoto(file: File, fov: string): Promise<void> {
  pick(photoInput(), [file]);
  const chip = () => $('[data-fov-popover] > button')?.textContent?.trim();
  await until(() => $('img[src^="blob:"]')?.getAttribute('alt') === file.name && chip() === fov, `${file.name} shows with ${fov}`);
}

/** The fake map's new calls and its markers, into the log. */
function drain(log: Log): void {
  for (const l of trace.splice(0)) log(`map ${l}`);
  for (const m of markers) log(`marker #${m.n} at ${m.lngLat.lat},${m.lngLat.lng}: ${m.options.element.outerHTML}`);
}

/** A step that drains the map after it. */
export const step = (name: string, act: (log: Log) => void | Promise<void>) => ({
  name,
  act: async (log: Log) => {
    await act(log);
    await tick();
    drain(log);
  },
});

/** A download's text (the blob behind its object URL). */
async function logDownload(log: Log, url: string): Promise<void> {
  const blob = blobs.get(url);
  log(`downloaded ${url}: ${blob ? await blob.text() : '(no blob)'}`);
}

/**
 * A recording with every run of 17 or more digits written in groups of six (the tilt warp's matrix has
 * long fractions), as the goldens keep them (the privacy sweep reads such a run as an id). Both sides
 * group theirs the same way.
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })), log: run.log.map(g), storage: run.storage };
}

// ── The cases ───────────────────────────────────────────────────────────────

/** The page over the cases' platform and map, as every case mounts it. */
export const pageView = (kit: Kit) => (log: Log) => {
  resetTrace();
  probe.props = null;
  probe.map = null;
  const restore = installPlatform(log);
  onCleanup(() => {
    drain(log);
    restore();
  });
  return <kit.Pinpoint />;
};

/** One file picked on the page, waited on until the page's text matches `shows` (for the page's own tests). */
export function pickCase(kit: Kit, id: string, file: File, shows: RegExp): Case {
  return {
    id,
    view: pageView(kit),
    steps: [
      step(`${file.name} is picked`, async () => {
        pick(photoInput(), [file]);
        await until(() => shows.test(text()), `the page shows ${shows}`);
      }),
    ],
  };
}

export function cases(kit: Kit): Case[] {
  const view = pageView(kit);
  const opened = step('a photo is opened', () => openThePhoto(PHOTO(), 'FOV 69.4°'));
  const imported = step('a saved session is imported: the scene, solved', async () => {
    pick(jsonInput(), [SESSION()]);
    await until(() => text().includes('Camera position'), 'the solve');
  });

  return [
    {
      id: 'empty: before a photo, then a file that is no photo',
      view,
      steps: [step('a text file is picked', () => pick(photoInput(), [NOT_A_PHOTO()]))],
    },
    {
      id: 'a photo opened: its FOV from the EXIF, the FOV modes, a camera preset, the tilt, the depth and the tip',
      view,
      steps: [
        opened,
        step('the FOV chip opens its popover', () => click($('[data-fov-popover] > button'))),
        step('Preset', () => click(byText('Preset'))),
        step('+ Set up a camera', () => click(byText('+ Set up a camera'))),
        step('a name and a 24 mm focal length', () => {
          typeInto($('input[placeholder^="Name"]'), 'Test body + 24');
          typeInto($('input[placeholder="focal"]'), '24');
        }),
        step('Save & use (the builder goes, and the popover with it)', () => click(byText('Save & use'))),
        step('the FOV chip again', () => click($('[data-fov-popover] > button'))),
        step('Manual: 50°', () => {
          click(byText('Manual'));
          // The field is there once the click has landed: a click and the typing are two events.
          flush();
          typeInto($('[data-fov-popover] input[type="number"]'), '50');
        }),
        step('Auto', () => click(byText('Auto'))),
        step('From photo again', () => click(byText('From photo'))),
        step('a click outside closes it', async () => {
          await tick();
          click($('[style*="touch-action"]'));
        }),
        step('the tilt chip opens its popover', () => click($('[data-tilt-popover] > button'))),
        step('pitch 2.5°', () => typeInto($$('[data-tilt-popover] input[type="number"]')[0], '2.5')),
        step('Reset to level', () => click(byText('Reset to level'))),
        step('a view depth of 12 km', () => typeInto($('input[placeholder="auto"]'), '12')),
        step('the straightening tip is dismissed', () => click(byTitle('Got it'))),
      ],
    },
    {
      id: 'pins placed: photo then map, map then photo, two make a line; names, coordinates, remove, clear',
      view,
      steps: [
        opened,
        step('a click on the photo starts landmark 1', () => clickPhoto(SCENE[0].x, SCENE[0].y)),
        step('a click on the map places it', () => clickMap(SCENE[0])),
        step('"Add landmark here" from the map menu starts landmark 2', () => menuAction('Add landmark here', SCENE[1])),
        step('a click on the photo places it: two landmarks, a line', () => clickPhoto(SCENE[1].x, SCENE[1].y)),
        step('landmark 1 is named', () => typeInto($('input[placeholder="Landmark 1"]'), 'Spire')),
        step('a third on the photo', () => clickPhoto(SCENE[2].x, SCENE[2].y)),
        step('its coordinates typed wrong', () => typeInto($$('input[placeholder^="lat, lng"]')[2], '55.68, nonsense')),
        step('then right: three landmarks, a solve', () => typeInto($$('input[placeholder^="lat, lng"]')[2], `${SCENE[2].lat}, ${SCENE[2].lng}`)),
        step('a fourth on the photo', () => clickPhoto(SCENE[3].x, SCENE[3].y)),
        step('"Place landmark 4 here" from the map menu', () => menuAction('Place landmark 4 here', SCENE[3])),
        step('landmark 2 is removed', () => click($$('[title="Remove landmark"]')[1])),
        step('a photo of another size drops the pins from the photo', () => openThePhoto(SQUARE(), 'FOV 60.9°')),
        step('Clear', () => click(byText('Clear'))),
      ],
    },
    {
      id: 'a solve from a saved session: the result card, the toggles, the details, the JSON export, then copy',
      view,
      steps: [
        opened,
        imported,
        step('How it lines up, per landmark', () => click(byText('How it lines up, per landmark'))),
        step('Rays off', () => click(byText('Rays'))),
        step('Arcs off', () => click(byText('Arcs'))),
        step('FOV off', () => click(byText('FOV'))),
        step('Align off', () => click(byText('Align'))),
        step('Fit view', () => click(byText('Fit view'))),
        step('JSON', async (log) => {
          click(byText('JSON'));
          await tick();
          const url = [...blobs.keys()].at(-1)!;
          await logDownload(log, url);
        }),
        step('the coordinates are copied', () => click(byTitle('Copy coordinates'))),
      ],
    },
    {
      id: 'the maths modal: a solve, Show me the maths, its report copied, then closed',
      view,
      steps: [
        opened,
        imported,
        step('Show me the maths', async () => {
          click(byText('Show me the maths'));
          await until(() => !!$('[data-probe="renderMathMarkdown"]'), 'the derivation');
        }),
        step('Copy as text', () => click(byText('Copy as text'))),
        step('closed with Escape', () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }),
      ],
    },
    {
      id: 'the photo info modal: every tag the photo carries, a search, copied, then closed',
      view,
      steps: [
        opened,
        step('the photo info chip', async () => {
          click($$('button').find((b) => (b.getAttribute('title') ?? '').endsWith('see all of the photo’s metadata'))!);
          await until(() => text().includes('Synthcam') && text().includes('tags'), 'the metadata');
        }),
        step('a search: focal', () => typeInto($('input[placeholder^="Search "]'), 'focal')),
        step('Copy all', () => click(byText('Copy all'))),
        step('closed with Escape', () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }),
      ],
    },
  ];
}
