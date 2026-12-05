// The equivalence harness of the ui packages (D44), one copy for all of them: each package's
// src/equiv.test-utils.ts re-exports it. Render a component, play a script of DOM events on it, and
// record everything a user or a caller could observe. The goldens in a package's __fixtures__/ are
// these recordings (a golden's `source` says what it was recorded from); the equivalence tests
// make the same recordings from the current components and compare.
//
// A recording is, after mounting, after every step and after disposing:
// - the whole <body> (Portals render there), serialised strictly: every element, every attribute
//   sorted by name, every text node, and each class attribute as its token list in order. Only
//   runs of whitespace inside a class attribute are folded (template-literal class strings are full
//   of them);
// - the body's style attribute (Modal locks scrolling there);
// - what the callbacks were called with (the case's `log`), and what localStorage holds at the end.
//
// Colours go through `colour()`: one spelling per colour, and a token reference (D38) written as the
// colour it is when the test passes the theme's channels. ui/ui needs none, and ui/map folds the
// colours of its whole recording itself (foldColours, in its layers harness).
//
// Solid shows a write at its next flush, a microtask later, and runs a new effect there. `play`
// flushes after mounting, after every step and after disposing, then waits a timer's turn (what a
// promise or a timer in the component needs), and only then records. A step that reads the DOM
// itself, straight after its own event, flushes first (`flush` from solid-js).
//
// The viewport is the shared jsdom setup's (jsdom.test-utils.ts, next to this file), the module the
// preset (solid.ts) sets up before every test file, so `play` drives the same `matchMedia` the
// components read.
import { type JSX, render } from '@solidjs/web';
import { flush } from 'solid-js';
import type { GoldenFormat } from './goldens.test-utils';
import { setViewport } from './jsdom.test-utils';

export * from './goldens.test-utils';

/** The dark theme's channels, for resolving `var(--tpg-…)` (packages/tokens/src/themes.ts). */
export type Channels = Record<string, string>;

/** One spelling per colour: `#3b82f6`, `rgba(59,130,246,1)` and `rgb(var(--tpg-accent-blue) / 1)` all become `rgb(59 130 246)`. */
export function colour(value: string, channels: Channels = {}): string {
  return value
    .replace(/var\(--tpg-([a-z-]+)\)/g, (m, t: string) => channels[t] ?? m)
    .replace(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi, (_, r, g, b) => `rgb(${parseInt(r, 16)} ${parseInt(g, 16)} ${parseInt(b, 16)})`)
    .replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g, (_, r, g, b, a) => `rgb(${r} ${g} ${b}${a === undefined ? '' : ` / ${a}`})`)
    .replace(/rgb\((\d+ \d+ \d+) \/ 1\)/g, 'rgb($1)');
}

export interface SerialiseOptions {
  /** Channels to resolve `var(--tpg-…)` with (D38's token references). */
  channels?: Channels;
}

export function serialise(node: Node, opts: SerialiseOptions = {}, depth = 0): string {
  const pad = '  '.repeat(depth);
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ? `${pad}"${node.textContent}"\n` : '';
  if (node.nodeType === Node.COMMENT_NODE) return `${pad}<!--${node.textContent}-->\n`;
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const attrs = [...el.attributes]
    .map((a) => {
      const v = a.name === 'class' ? a.value.split(/\s+/).filter(Boolean).join(' ') : colour(a.value, opts.channels);
      return `${a.name}="${v}"`;
    })
    .sort();
  let out = `${pad}<${el.tagName.toLowerCase()}${attrs.length ? ` ${attrs.join(' ')}` : ''}>\n`;
  for (const c of el.childNodes) out += serialise(c, opts, depth + 1);
  return out;
}

export type Log = (entry: string) => void;

export interface Step {
  name: string;
  act: (log: Log) => void | Promise<void>;
}

export interface Case {
  /** Unique, stable: the golden is looked up by it. */
  id: string;
  viewport?: 'desktop' | 'phone';
  /** localStorage before anything runs. */
  seed?: Record<string, string>;
  /** Runs after seeding, before mounting (e.g. `setCardCollapsed`). */
  before?: () => void;
  view: (log: Log) => JSX.Element;
  steps?: Step[];
}

export interface Frame {
  step: string;
  dom: string;
  bodyStyle: string;
}

export interface Run {
  frames: Frame[];
  log: string[];
  storage: Record<string, string>;
}

/** Solid's pending writes and effects now, then one turn of the timers. */
const settle = () => {
  flush();
  return new Promise<void>((r) => setTimeout(r, 0));
};

/** Plays one case in a fresh document and records it. */
export async function play(c: Case, opts: SerialiseOptions = {}): Promise<Run> {
  setViewport(c.viewport ?? 'desktop');
  localStorage.clear();
  for (const [k, v] of Object.entries(c.seed ?? {})) localStorage.setItem(k, v);
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const log: string[] = [];
  const push: Log = (e) => log.push(e);
  const frames: Frame[] = [];
  const frame = (step: string) => frames.push({ step, dom: serialise(document.body, opts), bodyStyle: document.body.getAttribute('style') ?? '' });
  c.before?.();
  const dispose = render(() => c.view(push), root);
  await settle();
  frame('mount');
  for (const s of c.steps ?? []) {
    await s.act(push);
    await settle();
    frame(s.name);
  }
  dispose();
  await settle();
  frame('dispose');
  const storage: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) as string;
    storage[k] = localStorage.getItem(k) as string;
  }
  setViewport('desktop');
  return { frames, log, storage };
}

/** The first difference between two recordings, readable in a failure, or null. */
export function firstDifference(want: Run, got: Run): string | null {
  for (let i = 0; i < Math.max(want.frames.length, got.frames.length); i++) {
    const a = want.frames[i];
    const b = got.frames[i];
    if (!a || !b) return `the golden has ${want.frames.length} frames, this run ${got.frames.length}`;
    if (a.step !== b.step) return `frame ${i}: step "${a.step}" vs "${b.step}"`;
    if (a.dom !== b.dom) {
      const la = a.dom.split('\n');
      const lb = b.dom.split('\n');
      const j = la.findIndex((l, k) => l !== lb[k]);
      return `after "${a.step}", line ${j + 1}:\n  golden: ${la[j]?.trim()}\n  now:    ${lb[j]?.trim()}`;
    }
    if (a.bodyStyle !== b.bodyStyle) return `after "${a.step}": body style "${a.bodyStyle}" vs "${b.bodyStyle}"`;
  }
  if (JSON.stringify(want.log) !== JSON.stringify(got.log)) return `callbacks: ${JSON.stringify(want.log)} vs ${JSON.stringify(got.log)}`;
  if (JSON.stringify(want.storage) !== JSON.stringify(got.storage)) return `localStorage: ${JSON.stringify(want.storage)} vs ${JSON.stringify(got.storage)}`;
  return null;
}

/** How many different DOMs a run went through before disposing (1: the script changed nothing). */
export const distinctFrames = (r: Run) => new Set(r.frames.slice(0, -1).map((f) => f.dom)).size;

// ─── goldens on disk: every distinct frame once, each case pointing at its frames ───

export interface Goldens {
  source: string;
  recordedWith: Record<string, string>;
  frames: string[];
  cases: Record<string, { frames: [step: string, frame: number, bodyStyle: string][]; log: string[]; storage: Record<string, string> }>;
}

export function toGoldens(runs: [id: string, run: Run][], source: string, recordedWith: Record<string, string>): Goldens {
  const frames: string[] = [];
  const index = new Map<string, number>();
  const cases: Goldens['cases'] = {};
  for (const [id, run] of runs) {
    if (cases[id]) throw new Error(`duplicate case id ${id}`);
    cases[id] = {
      frames: run.frames.map((f) => {
        let n = index.get(f.dom);
        if (n === undefined) {
          n = frames.push(f.dom) - 1;
          index.set(f.dom, n);
        }
        return [f.step, n, f.bodyStyle];
      }),
      log: run.log,
      storage: run.storage,
    };
  }
  return { source, recordedWith, frames, cases };
}

export function fromGoldens(g: Goldens, id: string): Run | undefined {
  const c = g.cases[id];
  if (!c) return undefined;
  return {
    frames: c.frames.map(([step, n, bodyStyle]) => ({ step, dom: g.frames[n], bodyStyle })),
    log: c.log,
    storage: c.storage,
  };
}

/** The goldens' on-disk form as a record mode writes it (goldens.test-utils.ts): each case's Run, through toGoldens. */
export const RUNS: GoldenFormat = {
  build: (recorded, p) => toGoldens(recorded as [string, Run][], p.source, p.recordedWith),
  parse: (file) => Object.keys((file as Goldens).cases).map((id) => [id, fromGoldens(file as Goldens, id)]),
};

// ─── DOM events, the way a person causes them ───

const el = (e: Element | null, what: string) => {
  if (!e) throw new Error(`no element for ${what}`);
  return e as HTMLElement;
};
export const $ = (s: string) => document.querySelector(s);
export const $$ = (s: string) => [...document.querySelectorAll(s)];
export const click = (e: Element | null) => el(e, 'click').click();
export const key = (e: Element | null, k: string) => el(e, `key ${k}`).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
export const typeInto = (e: Element | null, value: string) => {
  const input = el(e, 'type') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
export const paste = (e: Element | null, text: string) => {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: { getData: () => text } });
  el(e, 'paste').dispatchEvent(ev);
};
export const mousedown = (e: Element | null) => el(e, 'mousedown').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
export const touch = (target: EventTarget, type: 'touchstart' | 'touchmove' | 'touchend', clientY: number) => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientY }] });
  target.dispatchEvent(ev);
};
