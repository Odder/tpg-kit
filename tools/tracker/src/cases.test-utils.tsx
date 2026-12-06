// What the tracker's case files share: the Kit the tests provide, a case that mounts a page in a
// router at its URL over a fresh world (tracker.world.test-utils.ts), and finding things the way a
// person does, by their words. A case file uses only DOM events, the world and these; the
// equivalence tests play them on the pages.
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Errored, onCleanup } from 'solid-js';
import type { Case, Log, Run, Step } from '../../../tooling/vitest/equiv.test-utils';
import { resetTrace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { newTrace, probe, resetSeen } from './map-probe.test-utils';
import { install, quietly, type Setup, settle, type World } from './tracker.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages are taken as they are.
type Page = (props: any) => JSX.Element;

/** The pages the cases play on, and what wraps each (the site's services). */
export interface Kit {
  TrackerSettings: Page;
  TrackerAliases: Page;
  TrackerGameState: Page;
  TrackerExplorer: Page;
  TrackerConnections: Page;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
}

/** 2026-11-20 12:00 UTC. Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2026, 10, 20, 12, 0, 0);

/** Where the router is, for a step that logs it: the last case's location, set inside its router. */
let where: () => string = () => '';
export const logLocation = (name = 'where the page is') => ({ name, act: (log: Log) => log(`location ${where()}`) });
export const logTitle = (): Step => ({ name: 'the title', act: (log) => log(`document.title ${document.title}`) });

/**
 * A case: the page (`page`, a Kit key) in a router at its URL, over the case's world, one router a
 * case. The page is the route for every path, as it was the router's root. Its first step, "open",
 * lets the page start (its first reads, held timers fired). A page that throws shows its error in
 * the case's own boundary; none of the cases gets there.
 */
export function pageCase(
  k: Kit,
  page: Exclude<keyof Kit, 'Frame'>,
  id: string,
  setup: Setup & { url: string },
  steps: (world: () => World) => Step[],
  extra: Partial<Case> = {},
): Case {
  let world: World | null = null;
  return {
    id,
    ...extra,
    view: (log: Log) => {
      resetTrace();
      resetSeen();
      probe.props = null;
      probe.map = null;
      const installed = install(setup, log);
      world = installed.world;
      onCleanup(() => {
        // what the page took down as it went (its layers' cleanup runs first)
        for (const line of newTrace()) log(`map: ${line}`);
        installed.restore();
      });
      const Router = createRouter({ routes: [{ path: '*all', component: k[page] }], history: memoryHistory(setup.url) });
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

/** A step that does something, then waits until the page is quiet (held timers fired). */
export const step = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await settle();
    for (const line of newTrace()) log(`map: ${line}`);
  },
});
/** A step that does something and records the page before any delay runs out (a toast, "Scanning…"). */
export const now = (name: string, act: (log: Log) => unknown): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await quietly();
    for (const line of newTrace()) log(`map: ${line}`);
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
/** An element by its title (a tooltip: the icon buttons). */
export function titled(title: string, within: Element | null = document.body): HTMLElement {
  const all = [...(within ?? document.body).querySelectorAll(`[title="${title}"]`)];
  if (all.length !== 1) throw new Error(`${all.length} elements titled ${JSON.stringify(title)}`);
  return all[0] as HTMLElement;
}
/** The checkbox in the label with these words. */
export const checkbox = (text: string, within: Element | null = document.body) =>
  find('label', text, { prefix: true, within }).querySelector('input') as HTMLInputElement;

/**
 * Digit runs of 17 or more (a float's digits in a bar's width) written in groups of six, in every
 * frame and log line: the privacy sweep flags such runs in a golden (D77).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })), log: run.log.map(g), storage: run.storage };
}
