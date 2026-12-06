// What the editor's case file shares: the Kit the tests provide, a case that mounts the editor in a
// router at its URL over a fresh world (editor.world.test-utils.ts), the steps (each logs what the map
// was asked and what the editor saved), and finding things the way a person does, by their words. A
// case file uses only DOM events, the world, the probes and these; editor.equivalence.test.tsx plays
// them on the page.
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { createSignal, flush, onCleanup, Show } from 'solid-js';
import type { Case, Log, Run, Step } from '../../../tooling/vitest/equiv.test-utils';
import { resetTrace } from '../../../ui/map/src/fake-maplibre.test-utils';
// By its file: tools/csv doesn't depend on the tokens, and only these tests read them.
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import { newTrace, resetProbe, resetSeen } from './probes.test-utils';
import { install, savedChanges, type Setup, settle, type World } from './editor.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
type Page = (props: any) => JSX.Element;

/** What My CSV hands the editor (src/handoff.ts). */
export type Handoff =
  | { kind: 'file'; file: File }
  | { kind: 'sheet' }
  | { kind: 'points'; name: string; points: { lat: number; lng: number; description?: string }[] };

/** What a side provides: the editor, its handoff, and what it wraps the page in. */
export interface Kit {
  CsvEditor: Page;
  handToEditor: (h: Handoff) => void;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
}

/** 2026-11-20 12:00 UTC. Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2026, 10, 20, 12, 0, 0);

const CHANNELS: Record<string, string> = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));
/**
 * One spelling per colour in what the map was asked (ui/map's foldColours): the marker's halo is a
 * theme token (D38), written as the rgb() it resolves to.
 */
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
const mapLines = (log: Log) => {
  for (const line of newTrace()) log(`map: ${foldColours(line)}`);
};

let where: () => string = () => '';
/** A step that logs where the router is (after a link or a navigate). */
export const logLocation = (name = 'where the page is'): Step => ({ name, act: (log: Log) => log(`location ${where()}`) });
/** A step that logs the tab's title. */
export const logTitle = (): Step => ({ name: 'the title', act: (log: Log) => log(`document.title ${document.title}`) });

/** The world's case, once it's mounted (a step's act reads it). */
let theWorld: World | null = null;
export const world = (): World => {
  if (!theWorld) throw new Error('no case is running');
  return theWorld;
};

/**
 * A case: the editor in a router at `setup.url`, over the case's world, with localStorage seeded and
 * the handoff (if any) parked before it opens. The page mounts at the first step, "open" (so the
 * "mount" frame is the empty root, whatever the timing), which then lets it start
 * (its first reads, the saved datasets opened, the handoff taken). The page is the router's root,
 * so it stays where it is whatever address it goes to; each time it opens it gets a router of its
 * own (one router a mount) over the case's one history.
 */
export function editorCase(k: Kit, id: string, setup: Setup & { handoff?: () => Handoff; viewport?: 'desktop' | 'phone' }, steps: Step[]): Case {
  return {
    id,
    viewport: setup.viewport,
    seed: setup.storage,
    view: (log: Log) => {
      resetTrace();
      resetSeen();
      resetProbe();
      const installed = install(setup, log);
      theWorld = installed.world;
      if (setup.handoff) k.handToEditor(setup.handoff());
      const [opened, setOpened] = createSignal(false);
      open = () => setOpened(true);
      close = () => setOpened(false);
      onCleanup(() => {
        mapLines(log);
        installed.restore();
        theWorld = null;
      });
      const history = memoryHistory(setup.url);
      const Site = () => {
        const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history });
        return (
          <Router>
            {() => {
              const location = useLocation();
              where = () => `${location.pathname}${location.search}${location.hash}`;
              return (
                <k.Frame>
                  <k.CsvEditor />
                </k.Frame>
              );
            }}
          </Router>
        );
      };
      return (
        <Show when={opened()}>
          <Site />
        </Show>
      );
    },
    steps: [step('open', () => open()), ...steps],
  };
}

let open = () => {};
let close = () => {};

/**
 * Leaving the editor and coming back: the page unmounts,
 * then mounts again at the address it was at. Module state, IndexedDB and localStorage stay, as they do
 * when someone goes to another page of the site and back, so what the editor reads as it opens (the
 * dataset it had open, tpg_datasets_open; a handoff, taken once) is what it saved before.
 */
export const leave = (name = 'to another page'): Step => step(name, () => close());
export const comeBack = (name = 'back to the editor'): Step => step(name, () => open());

async function after(log: Log): Promise<void> {
  mapLines(log);
  for (const line of await savedChanges()) log(line);
}

/** A step that does something, then waits until the page is quiet (a toast stays up), and logs the map and what was saved. */
export const step = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await settle();
    await after(log);
  },
});
/** A step that lets every held timer run, the toasts' too. */
export const later = (name = 'a while later'): Step => ({
  name,
  act: async (log) => {
    await settle({ toasts: true });
    await after(log);
  },
});

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The one element matching `selector` whose words are `text` (or start with it, `prefix`). */
export function find(selector: string, text: string, opts: { prefix?: boolean; within?: Element | null } = {}): HTMLElement {
  const root = opts.within ?? document.body;
  const all = [...root.querySelectorAll(selector)].filter((e) => (opts.prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${opts.prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
export const button = (text: string, opts: { prefix?: boolean; within?: Element | null } = {}) => find('button', text, opts);
/** The one element with this title (the icon buttons) or aria-label (the inputs). */
export function labelled(label: string): HTMLElement {
  const all = [...document.body.querySelectorAll(`[title="${label}"], [aria-label="${label}"]`)];
  if (all.length !== 1) throw new Error(`${all.length} elements labelled ${JSON.stringify(label)}`);
  return all[0] as HTMLElement;
}
export const field = (selector: string): HTMLInputElement => {
  const el = document.body.querySelector(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el as HTMLInputElement;
};

/** Text typed into a field: the input event, then Solid's flush, as the browser has between two events. */
export function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  flush();
}
/** Type into an input and leave it, as a person does when they click elsewhere (the input loses the focus). */
export function typeAndLeave(el: HTMLInputElement, value: string): void {
  type(el, value);
  el.dispatchEvent(new FocusEvent('blur'));
}
/** Type into an input, then a key. */
export function typeThenKey(el: HTMLInputElement, value: string, key: string): void {
  type(el, value);
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
/** A key pressed with the page in focus (the editor listens on the document). */
export function press(key: string, mods: { ctrl?: boolean; alt?: boolean } = {}): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, bubbles: true, cancelable: true }));
}
/** Text pasted with the page in focus. */
export function pasteText(text: string): void {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: { files: [], getData: () => text } });
  document.body.dispatchEvent(ev);
}
/** Files chosen in the editor's file picker (its hidden input). */
export function chooseFiles(files: File[]): void {
  const input = field('input[type="file"]');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
/** A select set to a value. */
export function choose(el: HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * Digit runs of 17 or more (a float's digits: the map's camera nudges, the saved positions) written in
 * groups of six, in every frame and log line: the privacy sweep flags such runs in a golden (D77).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return {
    frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })),
    log: run.log.map(g),
    storage: Object.fromEntries(Object.entries(run.storage).map(([k, v]) => [k, g(v)])),
  };
}
