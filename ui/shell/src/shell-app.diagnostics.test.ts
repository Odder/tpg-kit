// The ShellApp tests' own hearing of Solid's diagnostics (shell-app.test-utils.ts). They render in a
// fresh module graph per test, with a Solid of its own, which the shared setup's check doesn't hear
// (tooling/vitest/README.md, "Solid's diagnostics in a test run"). So renderShell switches that
// graph's attribution engine on, and quietWarnings() reads back what either tier reports. This is the
// check of that check: a page that draws one diagnostic of each tier, and both are heard.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quietWarnings, renderShell, shown, siteWith } from './shell-app.test-utils';

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const codes = () => [...new Set(diagnostics().map((line) => /^\[([A-Z_]+)\]/.exec(line)?.[1]))];

describe('renderShell hears Solid in the graph it renders in', () => {
  it('hears nothing from the frame and a plain page', async () => {
    const page = () => {
      const p = document.createElement('p');
      p.dataset.page = 'page';
      return p;
    };
    shell = await renderShell(siteWith({ page }), '/page', shown('page'));
    (await import('solid-js')).flush();
    expect(diagnostics()).toEqual([]);
  });

  it('hears the dev build: a signal read at the top of a page’s body', async () => {
    const solid = await import('solid-js');
    const [count] = solid.createSignal(0);
    const page = () => {
      const p = document.createElement('p');
      p.dataset.page = 'page';
      p.textContent = String(count());
      return p;
    };
    shell = await renderShell(siteWith({ page }), '/page', shown('page'));
    expect(codes()).toEqual(['STRICT_READ_UNTRACKED']);
  });

  // TPG_SOLID_ATTRIBUTION=0 leaves the engine off (to tell its findings from the dev build's): nothing to hear then.
  it.skipIf(process.env.TPG_SOLID_ATTRIBUTION === '0')('hears the attribution engine: an effect that writes what its own compute reads', async () => {
    const solid = await import('solid-js');
    const [count, setCount] = solid.createSignal(0);
    const page = () => {
      solid.createEffect(count, (n) => {
        if (n < 1) setCount(n + 1);
      });
      const p = document.createElement('p');
      p.dataset.page = 'page';
      return p;
    };
    shell = await renderShell(siteWith({ page }), '/page', shown('page'));
    await vi.waitFor(() => expect(codes()).toContain('EFFECT_WRITES_OWN_SOURCE'));
  });
});
