// What the board's case files share: the Kit the tests provide, a case that opens the board in a
// router with the board's route over a fresh world (boards.world.test-utils.ts), and finding things
// the way a person does, by their words. A case file uses only DOM events, the world and these; the
// equivalence tests play them on the page.
import { createRouter, memoryHistory } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Errored, onCleanup } from 'solid-js';
import type { Case, Log, Run, Step } from '../../../tooling/vitest/equiv.test-utils';
import { fireLong, install, newDrawings, newRequests, quietly, type Setup, settle, type World } from './boards.world.test-utils';
import { newTrace } from './map-probe.test-utils';

export { CLOCK } from './boards.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
type Page = (props: any) => JSX.Element;

/** The page a side provides, what it wraps the page in, and its own coastline. */
export interface Kit {
  Leaderboard: Page;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
  /** Load what the land check needs to answer for these points (@tpg-kit/geocoder's loadLandFor). */
  loadLand: (points: { lat: number; lng: number }[]) => Promise<void>;
}

/** Where the router is, for a step that logs it, and how a step moves it. */
let where: () => string = () => '';
let goToUrl: (url: string) => void = () => {};
/** The running case's router goes to a URL (a link from elsewhere, the back button). */
export const goTo = (url: string): void => goToUrl(url);
export const logLocation = (name = 'where the page is'): Step => ({ name, act: (log: Log) => log(`location ${where()}`) });
export const logTitle = (): Step => ({ name: 'the title', act: (log) => log(`document.title ${document.title}`) });

/** A page another tool has: the path it was opened at. */
const Elsewhere = () => <div data-probe="elsewhere">{where()}</div>;

/**
 * A case: the board's route (the manifest's) in a router at the case's URL, over the case's world,
 * one router a case. Its first step, "open", lets the page start (its reads answered, held timers
 * fired). A page that throws shows its error in the case's own boundary.
 */
export function pageCase(k: Kit, id: string, setup: Setup, steps: (world: () => World) => Step[], extra: Partial<Case> = {}): Case {
  let world: World | null = null;
  return {
    id,
    ...extra,
    view: (log: Log) => {
      const installed = install(setup, log);
      world = installed.world;
      onCleanup(() => installed.restore());
      const history = memoryHistory(setup.url);
      where = () => history.get();
      goToUrl = (url) => history.set({ value: url, scroll: false });
      const Router = createRouter({
        routes: [
          { path: '/leaderboard/:slug/:tab?/:sub?', component: k.Leaderboard },
          { path: '*all', component: Elsewhere },
        ],
        history,
      });
      return (
        <Router>
          {(p) => (
            <k.Frame>
              <Errored fallback={(e) => <div data-probe="error">{String(e())}</div>}>{p.children}</Errored>
            </k.Frame>
          )}
        </Router>
      );
    },
    steps: [step('open', () => {}), ...steps(() => world!)],
  };
}

/** What a step logs once the page is quiet: the mock's new requests, what the canvases drew and what the maps were asked. */
function logAfter(log: Log): void {
  for (const line of newRequests()) log(`request ${line}`);
  for (const line of newDrawings()) log(line);
  for (const line of newTrace()) log(`map: ${line}`);
}

/** A step that does something, then waits until the page is quiet (held short timers fired). */
export const step = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await settle();
    logAfter(log);
  },
});
/** A step that does something and records the page before any delay runs out. */
export const now = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await quietly();
    logAfter(log);
  },
});
/** The router goes to a URL (a link from elsewhere, the back button). */
export const go = (url: string, name = `go to ${url}`): Step => step(name, () => goTo(url));
/** Half a minute on: the live board's next look (its long timers fire once). */
export const poll = (name = 'half a minute later: the board looks again'): Step => step(name, (log) => log(`long timers fired: ${fireLong()}`));

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The one element matching `selector` whose words are `text` (or start with it, `prefix`). */
export function find(selector: string, text: string, opts: { prefix?: boolean; within?: Element | null; nth?: number } = {}): HTMLElement {
  const root = opts.within ?? document.body;
  const all = [...root.querySelectorAll(selector)].filter((e) => (opts.prefix ? words(e).startsWith(text) : words(e) === text));
  if (opts.nth !== undefined) {
    if (!all[opts.nth]) throw new Error(`no ${selector} number ${opts.nth} with the words ${JSON.stringify(text)}`);
    return all[opts.nth] as HTMLElement;
  }
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${opts.prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
export const button = (text: string, opts: { prefix?: boolean; within?: Element | null; nth?: number } = {}) => find('button', text, opts);
/** The one element matching a selector (or the nth). */
export function one(selector: string, within: Element | null = document.body, nth?: number): HTMLElement {
  const all = [...(within ?? document.body).querySelectorAll(selector)];
  if (nth !== undefined) {
    if (!all[nth]) throw new Error(`no element number ${nth} matches ${selector}`);
    return all[nth] as HTMLElement;
  }
  if (all.length !== 1) throw new Error(`${all.length} elements match ${selector}`);
  return all[0] as HTMLElement;
}

/** A click, as a person's: on the element, bubbling (the router's links listen on the document). */
export function press(e: Element): void {
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
}
/** A key on an element (bubbling to the document, where the board's listeners are). */
export function keyOn(e: EventTarget, key: string): void {
  e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
/** A pointer event from a mouse (jsdom has no PointerEvent: a mouse event that says which pointer). */
function pointer(type: string, bubbles: boolean): MouseEvent {
  const e = new MouseEvent(type, { bubbles, cancelable: true });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  return e;
}
/** The mouse comes over an element, or leaves it (pointer events, as a desktop browser sends them). */
export function hover(e: Element, type: 'pointerenter' | 'pointerleave' = 'pointerenter'): void {
  e.dispatchEvent(pointer(type, false));
}
/** A press somewhere (the capture listeners close an open card). */
export function pointerDown(e: Element): void {
  e.dispatchEvent(pointer('pointerdown', true));
}

/**
 * Digit runs of 17 or more (an id in a link, a float's digits) written in groups of six, in every
 * frame and log line: the privacy sweep flags such runs in a golden.
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return {
    frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })),
    log: run.log.map(g),
    storage: Object.fromEntries(Object.entries(run.storage).map(([key, v]) => [g(key), g(v)])),
  };
}
