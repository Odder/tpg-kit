// What jsdom lacks and the components need: `matchMedia` (useIsMobile) and `ResizeObserver`
// (VirtualList). Importing this file installs both; solid.ts's preset (`dom: true`) sets it up
// before every test file, and a test imports setViewport and mediaListenerCount from here (a ui
// package through its viewport.test-utils.ts; the shared harness, equiv.test-utils.ts, directly),
// the same module instance.
//
// The viewport is a width. `matchMedia('(max-width: Npx)')` matches when the width is at most N,
// and a change of width notifies the queries whose answer changed, as a browser does, so a test can
// switch a mounted component between the desktop and phone layouts.

const PHONE = 390;
const DESKTOP = 1280;
let width = DESKTOP;

type Listener = (e: { matches: boolean; media: string }) => void;
const queries = new Set<{ media: string; listeners: Set<Listener>; last: boolean }>();

const matches = (media: string) => {
  const m = /\(max-width:\s*(\d+)px\)/.exec(media);
  return m ? width <= Number(m[1]) : false;
};

/** Sets the viewport (window.innerWidth too) and notifies the media queries that changed. */
export function setViewport(kind: 'desktop' | 'phone' | number): void {
  width = kind === 'desktop' ? DESKTOP : kind === 'phone' ? PHONE : kind;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  for (const q of queries) {
    const now = matches(q.media);
    if (now === q.last) continue;
    q.last = now;
    for (const l of q.listeners) l({ matches: now, media: q.media });
  }
}

/** How many media-query listeners are attached right now (a component that unmounts removes its own). */
export function mediaListenerCount(): number {
  let n = 0;
  for (const q of queries) n += q.listeners.size;
  return n;
}

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (media: string) => {
    const q = { media, listeners: new Set<Listener>(), last: matches(media) };
    queries.add(q);
    return {
      media,
      get matches() {
        return matches(media);
      },
      addEventListener: (_type: string, fn: Listener) => q.listeners.add(fn),
      removeEventListener: (_type: string, fn: Listener) => q.listeners.delete(fn),
    };
  },
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;

setViewport('desktop');

// ─── Solid's diagnostics: a test that draws one fails ───
//
// The check lives in solid-diagnostics.test-utils.ts, which needs no DOM, so a node-environment file
// can import it too. Importing it here sets it up before every test file of a `dom: true` package.
// A test file that sets jsdom up for itself (a package without `dom: true`) is under it once it
// imports this file, or the harness (equiv.test-utils.ts), which does.
export { allowSolidDiagnostics, hearFreshSolid, lateSolidDiagnostics, takeSolidDiagnostics } from './solid-diagnostics.test-utils';
