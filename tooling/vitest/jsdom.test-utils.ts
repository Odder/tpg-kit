// What jsdom lacks and the components need: `matchMedia` (useIsMobile) and `ResizeObserver`
// (VirtualList). Importing this file installs both; solid.ts's preset (`dom: true`) sets it up
// before every test file, and a test imports setViewport and mediaListenerCount from here (a ui
// package through its viewport.test-utils.ts; the shared harness, equiv.test-utils.ts, directly),
// the same module instance.
//
// The viewport is a width. `matchMedia('(max-width: Npx)')` matches when the width is at most N,
// and a change of width notifies the queries whose answer changed, as a browser does, so a test can
// switch a mounted component between the desktop and phone layouts.

import { OBSERVE } from 'solid-js';
import { afterEach, expect } from 'vitest';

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
// Solid 2 says when code is written the old way (docs/solid.md, "What Solid tells you while the page
// runs"): its dev build by itself, and its attribution engine when that is switched on, which the dev
// server does in a browser and vitest doesn't. So this setup switches the engine on, as the dev
// server's plugin has it (no log of every re-run, no cost checks), listens to Solid's own diagnostics
// channel, and fails any test during which a warning or an error was reported. The channel is Solid's
// (OBSERVE.diagnostics), not the console, so a test that takes console.warn for itself hides nothing.
//
// - A test that draws one on purpose says which: allowSolidDiagnostics('ASYNC_WATERFALL') at its top.
// - TPG_SOLID_ATTRIBUTION=0 leaves the engine off (to see whether a failure is the engine's finding).
// - A test file that makes a fresh module registry (vi.resetModules) has a Solid of its own there, which
//   this doesn't hear: tools/host/src/diagnostics.test.tsx shows how such a file listens for itself, and
//   ui/shell's renderShell (src/shell-app.test-utils.ts) does it for every ShellApp test.
// - A test file that sets jsdom up for itself (a package without `dom: true`) is under this check once
//   it imports this file, or the harness (equiv.test-utils.ts), which does.
if (process.env.TPG_SOLID_ATTRIBUTION !== '0') {
  (await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
}

const drawn: { code: string; text: string }[] = [];
let allowed: ReadonlySet<string> = new Set();

OBSERVE?.diagnostics.subscribe((event) => {
  if (event.severity === 'info') return; // advice, by Solid's own word not something to fail on
  drawn.push({
    code: event.code,
    text: `[${event.code}] ${event.message}${
      event.ownerPath
        ? `
    in ${event.ownerPath.join(' › ')}`
        : ''
    }`,
  });
});

/** For the test that calls it: these diagnostics are expected (say why beside the call). Any other still fails it. */
export function allowSolidDiagnostics(...codes: string[]): void {
  allowed = new Set(codes);
}

/**
 * What Solid has reported since the last look, the allowed codes left out, and forgets it. The check
 * after each test is this; a test of the check itself (ui/ui's diagnostics-guard.test.tsx) takes it first.
 */
export function takeSolidDiagnostics(): string[] {
  const unexpected = drawn.splice(0).filter((d) => !allowed.has(d.code));
  allowed = new Set();
  return unexpected.map((d) => d.text);
}

afterEach(() => {
  expect(takeSolidDiagnostics(), 'Solid reported this while the test ran (docs/solid.md, "What Solid tells you while the page runs")').toEqual([]);
});
