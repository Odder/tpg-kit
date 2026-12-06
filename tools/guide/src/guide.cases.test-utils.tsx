// The Guide's equivalence cases: guide.equivalence.test.tsx plays them on the page and compares each
// with the recording, so a case uses only DOM events and the Kit.
//
// The page renders in a router of its own (a memory history), on a site that ships every tool the Guide links to, so each
// link resolves (the page asks link() for it). What jsdom lacks the page uses: IntersectionObserver
// (a fake that logs what it observes and lets a step say which sections are on screen) and
// scrollIntoView (logged). Each is put back when the case unmounts.
//
// The page shows one screenshot (layers.png): eleven more would show real names or players' points,
// which D24 keeps out of the repo (README.md, "One screenshot"), so the recording holds none of them.
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { onCleanup } from 'solid-js';
import { $$, type Case, click, type Log } from '../../../tooling/vitest/equiv.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  Guide: (props: any) => JSX.Element;
}

/** The fake IntersectionObserver's callbacks, for a step to call. */
let observers: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];

function install(log: Log): () => void {
  const had = {
    io: Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver'),
    scroll: Element.prototype.scrollIntoView,
    scrollTo: Object.getOwnPropertyDescriptor(window, 'scrollTo'),
  };
  // The router scrolls the window to the top when a link is followed (jsdom has no scrolling).
  Object.defineProperty(window, 'scrollTo', { configurable: true, writable: true, value: (...args: unknown[]) => log(`scrollTo ${JSON.stringify(args)}`) });
  observers = [];
  class FakeIntersectionObserver {
    private entry: { callback: IntersectionObserverCallback; targets: Element[] };
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      log(`IntersectionObserver root=${options?.root instanceof Element ? options.root.className : String(options?.root)} rootMargin=${options?.rootMargin}`);
      this.entry = { callback, targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) {
      log(`observe #${target.id}`);
      this.entry.targets.push(target);
    }
    disconnect() {
      log('disconnect');
      this.entry.targets = [];
    }
    unobserve() {}
    takeRecords() {
      return [];
    }
  }
  Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, writable: true, value: FakeIntersectionObserver });
  Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
    log(`scrollIntoView #${this.id} ${JSON.stringify(arg)}`);
  };
  return () => {
    if (had.io) Object.defineProperty(globalThis, 'IntersectionObserver', had.io);
    else delete (globalThis as Record<string, unknown>).IntersectionObserver;
    Element.prototype.scrollIntoView = had.scroll;
    if (had.scrollTo) Object.defineProperty(window, 'scrollTo', had.scrollTo);
    else delete (window as unknown as Record<string, unknown>).scrollTo;
    observers = [];
  };
}

/** The sections with these ids come on screen, top to bottom (each observer hears of the ones it watches). */
function onScreen(ids: string[]) {
  for (const o of observers) {
    const entries = ids.flatMap((id, i) => {
      const target = o.targets.find((t) => t.id === id);
      return target ? [{ isIntersecting: true, target, boundingClientRect: { top: 100 + i * 50 } } as unknown as IntersectionObserverEntry] : [];
    });
    o.callback(entries, o as unknown as IntersectionObserver);
  }
}

let location: (() => string) | null = null;
function Where() {
  const l = useLocation();
  location = () => `${l.pathname}${l.search}`;
  return null;
}

const tocButton = (label: string) => {
  const b = $$('nav button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no contents entry "${label}"`);
  return b;
};
const linkTo = (label: string, nth = 0) => {
  const a = $$('a').filter((e) => e.textContent?.trim() === label)[nth];
  if (!a) throw new Error(`no link "${label}" #${nth}`);
  return a;
};

export function cases(k: Kit): Case[] {
  const view = (log: Log) => {
    onCleanup(install(log));
    // The Guide is the layout: it stays while its links move the router, as the cases follow them.
    const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory('/') });
    return (
      <Router>
        {() => (
          <>
            <Where />
            <k.Guide />
          </>
        )}
      </Router>
    );
  };
  const where = { name: 'where the router went', act: (log: Log) => log(`at ${location?.() ?? '?'}; title ${document.title}`) };
  return [
    {
      id: 'the Guide: the contents, scrolling, and its links',
      view,
      steps: [
        where,
        { name: 'jump to Midpoint', act: () => click(tocButton('Midpoint')) },
        { name: 'the CSV Editor and Right Click on screen', act: () => onScreen(['csv-editor', 'right-click']) },
        { name: 'only Features on screen', act: () => onScreen(['features']) },
        { name: 'nothing on screen', act: () => onScreen([]) },
        { name: 'jump to Quick Start', act: () => click(tocButton('Quick Start')) },
        { name: 'follow Cities', act: () => click(linkTo('Cities')) },
        where,
        { name: 'follow Classic Closest > Single', act: () => click(linkTo('Classic Closest > Single')) },
        where,
        { name: 'follow CSV Editor', act: () => click(linkTo('CSV Editor')) },
        where,
        { name: 'follow the last Proximity', act: () => click(linkTo('Proximity', $$('a').filter((e) => e.textContent?.trim() === 'Proximity').length - 1)) },
        where,
      ],
    },
  ];
}
