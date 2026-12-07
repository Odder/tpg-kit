// What the Games case files share: the Kit the tests provide, a case that opens a page in a router
// with the Games section's routes over a fresh world (games.world.test-utils.ts), and finding things
// the way a person does, by their words. A case file uses only DOM events, the world and these; the
// equivalence tests play them on the pages.
import { createRouter, type MemoryHistoryAdapter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Errored, flush, onCleanup } from 'solid-js';
import type { Case, Log, Run, Step } from '../../../tooling/vitest/equiv.test-utils';
import { resetTrace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { install, newRequests, quietly, type Setup, settle, type World } from './games.world.test-utils';
import { newTrace, resetSeen } from './map-probe.test-utils';

export { CLOCK } from './games.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages are taken as they are.
type Page = (props: any) => JSX.Element;

/** The pages the cases play on, the names their routes give their params, and what wraps the pages. */
export interface Kit {
  GamesOverview: Page;
  GamePage: Page;
  SeasonPage: Page;
  PlayerPage: Page;
  Admin: Page;
  SeasonExplorer: Page;
  SeasonStats: Page;
  /** The game's and the player's route param: `id` for both (D60). */
  params: { game: string; player: string };
  Frame: (props: { children: JSX.Element }) => JSX.Element;
}

/** Where the router is, for a step that logs it: the last case's location, set inside its router. */
let where: () => string = () => '';
export const logLocation = (name = 'where the page is'): Step => ({ name, act: (log: Log) => log(`location ${where()}`) });
export const logTitle = (): Step => ({ name: 'the title', act: (log) => log(`document.title ${document.title}`) });

/** The case's history, for a step that moves through it. */
let memory: MemoryHistoryAdapter | null = null;
/**
 * Back or forward through the case's history, by so many entries: the browser's Back button (-1), or an
 * entry further away picked from its history menu.
 */
export function travel(delta: number): void {
  if (!memory) throw new Error('no case is running');
  memory.go(delta);
}

const SEASON = 'mystery-gauntlet-season-1';

/** A page another tool has: the path it was opened at. */
const Elsewhere = () => <div data-probe="elsewhere">{where()}</div>;

/**
 * A case: the Games section's routes (the manifest's) in a router at the case's URL, over the case's
 * world, one router a case. Its first step, "open", lets the page start (its reads answered, held timers
 * fired). A page that throws shows its error in the case's own boundary; the pages catch their own
 * requests' failures, so none of the cases gets there.
 */
export function pageCase(k: Kit, id: string, setup: Setup, steps: (world: () => World) => Step[], extra: Partial<Case> = {}): Case {
  let world: World | null = null;
  return {
    id,
    ...extra,
    view: (log: Log) => {
      resetTrace();
      resetSeen();
      const installed = install(setup, log);
      world = installed.world;
      onCleanup(() => {
        // what the page took down as it went (its layers' cleanup runs first)
        for (const line of newTrace()) log(`map: ${line}`);
        installed.restore();
      });
      const { game, player } = k.params;
      const history = memoryHistory(setup.url);
      memory = history;
      const Router = createRouter({
        routes: [
          { path: '/games', component: k.GamesOverview },
          { path: '/games/mine', component: k.GamesOverview },
          { path: `/games/players/:${player}`, component: k.PlayerPage },
          { path: `/games/${SEASON}`, component: () => <k.SeasonExplorer seasonId={SEASON} /> },
          { path: `/games/${SEASON}/stats`, component: () => <k.SeasonStats seasonId={SEASON} /> },
          { path: `/games/:${game}`, component: k.GamePage },
          { path: `/games/:${game}/seasons/:season`, component: k.SeasonPage },
          { path: '/admin', component: k.Admin },
          { path: '*all', component: Elsewhere },
        ],
        history,
      });
      return (
        <Router>
          {(p) => {
            const location = useLocation();
            where = () => `${location.pathname}${location.search}${location.hash}`;
            return (
              <k.Frame>
                <Errored fallback={(e) => <div data-probe="error">{String(e())}</div>}>{p.children}</Errored>
              </k.Frame>
            );
          }}
        </Router>
      );
    },
    steps: [step('open', () => {}), ...steps(() => world!)],
  };
}

/** What a step logs once the page is quiet: the map's new trace lines and the mock's new requests. */
function logAfter(log: Log): void {
  for (const line of newTrace()) log(`map: ${line}`);
  for (const line of newRequests()) log(`request ${line}`);
}

/** A step that does something, then waits until the page is quiet (held timers fired). */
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

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The one element matching `selector` whose words are `text` (or start with it, `prefix`). */
export function find(selector: string, text: string, opts: { prefix?: boolean; within?: Element | null } = {}): HTMLElement {
  const root = opts.within ?? document.body;
  const all = [...root.querySelectorAll(selector)].filter((e) => (opts.prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${opts.prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
export const button = (text: string, opts: { prefix?: boolean; within?: Element | null } = {}) => find('button', text, opts);
export const link = (text: string, opts: { prefix?: boolean; within?: Element | null } = {}) => find('a', text, opts);
/** The one element matching a selector. */
export function one(selector: string, within: Element | null = document.body): HTMLElement {
  const all = [...(within ?? document.body).querySelectorAll(selector)];
  if (all.length !== 1) throw new Error(`${all.length} elements match ${selector}`);
  return all[0] as HTMLElement;
}
/** A switch, by the words of its label. */
export const switchFor = (text: string) => find('label', text, { prefix: true }).querySelector('button[role="switch"]') as HTMLElement;

/** A click, as a person's: on the element, bubbling (the router's links listen on the document). */
export function press(e: Element): void {
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
}
/**
 * Type into an input, as a person does: its value, then the input event. Solid shows the write at its
 * next flush, and a click in the same step would find the page as it was before the typing (a button the
 * text enables still disabled): a person's typing and click are two events, with a flush between them,
 * so this flushes too.
 */
export function typeIn(e: Element, value: string): void {
  (e as HTMLInputElement).value = value;
  e.dispatchEvent(new Event('input', { bubbles: true }));
  flush();
}
/** A key on an element. */
export function keyOn(e: Element, key: string): void {
  e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/**
 * Digit runs of 17 or more (a player's Discord id in a link, a float's digits) written in groups of
 * six, in every frame and log line: the privacy sweep flags such runs in a golden (D77).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return {
    frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })),
    log: run.log.map(g),
    storage: Object.fromEntries(Object.entries(run.storage).map(([key, v]) => [g(key), g(v)])),
  };
}
