// Renders ShellApp in jsdom for the frame's tests (start-up.test.tsx, providers.test.tsx): a site on a
// stubbed Worker (example.invalid; every fetch answers 503, so nothing reaches a network), at a path.
//
// Solid comes from the module graph ShellApp loads in (dynamic imports), never a static import here:
// after vi.resetModules a test's static `solid-js` is another copy, under which ShellApp's own
// computations would have no owner. The pages are plain DOM, so they need no Solid of their own.
//
// Solid's diagnostics: the shared setup's check (tooling/vitest, jsdom.test-utils.ts) listens to the
// copy of Solid it loaded, not to a fresh graph's. So renderShell switches the attribution engine on
// for the graph it renders in, as that setup does for its own, and what either tier reports arrives
// on console.warn, where a test's quietWarnings() reads it back and expects none.
import type { Owner } from 'solid-js';
import { vi } from 'vitest';
import type { SiteConfig, ToolManifest } from './types';

export const WORKER = 'https://api.example.invalid';

/** A page: a <p data-page="name">, made with the DOM (no Solid copy of its own). */
export function page(name: string, onRender?: () => void): () => Node {
  return () => {
    onRender?.();
    const p = document.createElement('p');
    p.dataset.page = name;
    p.textContent = `the ${name} page`;
    return p;
  };
}

/** A site with one tool whose pages are the given components (each at /<key>; `board…` ones standalone), on the stubbed Worker. */
export function siteWith(pages: Record<string, () => unknown>, rest: Partial<SiteConfig> = {}, tool: Partial<ToolManifest> = {}): SiteConfig {
  const routes = Object.entries(pages).map(([key, Page]) => ({
    path: `/${key}`,
    component: () => Promise.resolve({ default: Page as never }),
    ...(key.startsWith('board') ? { standalone: true } : {}),
  }));
  return {
    name: 'Test site',
    description: 'A site for the tests.',
    home: routes[0]?.path ?? '/',
    nav: [],
    tools: [{ id: 'probe', title: 'Probe', description: 'Probe pages.', status: 'stable', routes, ...tool }],
    backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' },
    ...rest,
  };
}

/** Is the page named `name` on screen? */
export const shown = (name: string) => () => document.querySelector(`[data-page="${name}"]`) !== null;

/**
 * Render ShellApp (as the current module graph has it) at `path`; resolves once `ready` holds.
 * `answer` is the page's fetch, for a test that plays the other side (Discord's); without it every
 * request answers 503.
 */
export async function renderShell(site: SiteConfig, path: string, ready: () => boolean, answer?: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      answer ? answer(String(input instanceof Request ? input.url : input), init) : Promise.resolve(new Response('', { status: 503 })),
    ),
  );
  window.history.replaceState({}, '', path);
  const solid = await import('solid-js');
  // This graph's attribution engine, as the dev server's plugin has it in a browser (no log of every
  // re-run, no cost checks). TPG_SOLID_ATTRIBUTION=0 leaves it off, as for the shared setup.
  if (process.env.TPG_SOLID_ATTRIBUTION !== '0') (await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
  const { render } = await import('@solidjs/web');
  const { ShellApp } = await import('./ShellApp');
  const container = document.createElement('div');
  document.body.append(container);
  let rootOwner: Owner | null = null;
  const dispose = render(() => {
    rootOwner = solid.getOwner();
    return solid.createComponent(ShellApp, { site });
  }, container);
  await vi.waitFor(() => {
    if (!ready()) throw new Error('not ready yet');
  });
  return {
    container,
    rootOwner: rootOwner as Owner | null,
    dispose() {
      dispose();
      container.remove();
    },
  };
}

/**
 * Silences console.warn for a test (the tracker's load warns: jsdom has no IndexedDB) without losing
 * Solid's development diagnostics, which arrive there too (`[STRICT_READ_UNTRACKED] …`): returns what
 * reads them back, for the test's afterEach to expect none, before it restores the mocks.
 */
export function quietWarnings(): () => string[] {
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  return () => spy.mock.calls.map((call) => String(call[0])).filter((message) => /^\[[A-Z_]{8,}\]/.test(message));
}
