// The three pages, on a smoke entry list (ui's ./gallery replaced; the other packages' are real):
// the solo page's whole sequence and its failures, a state as a root of its own (nothing from the
// page's router, gone with the page), the entry page's iframes, and the index with its search and
// the browser run's list. jsdom loads no iframe, so the iframes are checked by their src.
import { createRouter, type MemoryHistoryAdapter, memoryHistory, useInRouter } from '@solidjs/router';
import type { GalleryEntry } from '@tpg-kit/ui';
import { render } from '@solidjs/web';
import { type Component, createSignal, flush, onCleanup } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** What the "alone" states saw and did, for the tests to read. */
const alone = { cleanups: 0, clicks: 0 };

const SMOKE: GalleryEntry[] = [
  {
    id: 'ui/smoke',
    title: 'Smoke',
    covers: [],
    notes: 'A test entry.',
    frame: 'block',
    states: [
      { id: 'plain', title: 'plain', golden: 'Smoke plain', render: () => <p class="hello">Hello</p> },
      {
        id: 'played',
        title: 'played',
        render: () => <button type="button">Press</button>,
        play: async (root) => {
          await Promise.resolve();
          (root.querySelector('button') as HTMLButtonElement).textContent = 'Pressed';
        },
      },
      {
        id: 'setup-fails',
        title: 'setup fails',
        setup: () => {
          throw new Error('no setup today');
        },
        render: () => <p class="never">never</p>,
      },
      {
        id: 'render-fails',
        title: 'render fails',
        render: () => {
          throw new Error('no render today');
        },
      },
    ],
  },
  {
    id: 'ui/tall',
    title: 'Tall',
    covers: ['Tall'],
    frame: 'fill',
    height: 300,
    states: [{ id: 'one', title: 'one', widths: ['phone'], render: () => <div class="tall" /> }],
  },
  {
    id: 'ui/alone',
    title: 'Alone',
    covers: [],
    frame: 'inline',
    states: [
      {
        id: 'one',
        title: 'one',
        // Says whether a router is above it, counts its clicks itself, and says when it's taken down.
        render: () => {
          const [count, setCount] = createSignal(0);
          onCleanup(() => alone.cleanups++);
          return (
            <button
              type="button"
              class="alone"
              data-in-router={String(useInRouter())}
              onClick={() => {
                alone.clicks++;
                setCount((n) => n + 1);
              }}
            >
              {count()}
            </button>
          );
        },
      },
    ],
  },
];

vi.mock('@tpg-kit/ui/gallery', () => ({ gallery: SMOKE }));
// The solo page keeps the installed site's Twemoji folder; here there's no site to install.
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ platform: { twemojiBaseUrl: 'twemoji/' } }) }));

const { default: GalleryIndex } = await import('./GalleryIndex');
const { default: GalleryEntryPage } = await import('./GalleryEntryPage');
const { default: GallerySolo } = await import('./GallerySolo');

let disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers) d();
  disposers = [];
  document.body.innerHTML = '';
  for (const a of ['data-gallery-ready', 'data-gallery-error', 'data-gallery-solo', 'style']) document.documentElement.removeAttribute(a);
  delete window.__gallery;
});

/** The page's router, as the last mount made it: a test moves it on with `history.set`. */
let history: MemoryHistoryAdapter;

/** The page at `path` in a router of its own (one a mount), with a line for every other address. */
function mount(path: string, pattern: string, Page: Component): HTMLElement {
  history = memoryHistory(path);
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const Router = createRouter({
    routes: [
      { path: pattern, component: Page },
      { path: '*all', component: () => <p class="elsewhere">another page</p> },
    ],
    history,
  });
  disposers.push(render(() => <Router>{(p) => <>{p.children}</>}</Router>, root));
  return root;
}

const html = document.documentElement;
// Under the test timeout (120 s, vitest.config.ts), so a page that never settles says so. The index
// loads all four packages' entries: 3-6 s alone, but past 25 s in a loaded workspace run with other
// tasks' tests beside it (2026-11-19).
const SETTLE_MS = 90_000;
async function until(ready: () => boolean, what: string): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > SETTLE_MS) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const settled = () => until(() => html.hasAttribute('data-gallery-ready') || html.hasAttribute('data-gallery-error'), 'the page to settle');

describe('the solo page', () => {
  const solo = (path: string) => mount(path, '/gallery/:pkg/:entry/:state', GallerySolo);

  it('renders the state in its frame, lets the document scroll, and marks it ready', async () => {
    const root = solo('/gallery/ui/smoke/plain');
    await settled();
    expect(html.getAttribute('data-gallery-error')).toBeNull();
    expect(root.querySelector('[data-gallery-frame] p.hello')?.textContent).toBe('Hello');
    expect(html.hasAttribute('data-gallery-solo')).toBe(true);
    expect([html.style.height, document.body.style.height, root.style.height]).toEqual(['auto', 'auto', 'auto']);
  });

  it('runs play on the frame before it says ready', async () => {
    const root = solo('/gallery/ui/smoke/played');
    await settled();
    expect(html.hasAttribute('data-gallery-ready')).toBe(true);
    expect(root.querySelector('[data-gallery-frame] button')?.textContent).toBe('Pressed');
  });

  it('a fill frame takes the entry’s height', async () => {
    const root = solo('/gallery/ui/tall/one');
    await settled();
    expect((root.querySelector('[data-gallery-frame]') as HTMLElement).style.height).toBe('300px');
  });

  it('mounts the state in a root of its own: no router above it, its own events, and gone with the page', async () => {
    alone.cleanups = 0;
    alone.clicks = 0;
    const root = solo('/gallery/ui/alone/one');
    await settled();
    expect(html.getAttribute('data-gallery-error')).toBeNull();
    // in the frame's box, where the page's own tree used to put it
    const button = root.querySelector('[data-gallery-frame] > .inline-block > button.alone') as HTMLButtonElement;
    // the page is in a router, the state isn't
    expect(button.getAttribute('data-in-router')).toBe('false');
    button.click();
    flush();
    expect([alone.clicks, button.textContent]).toEqual([1, '1']);
    // the page goes (its router moves on): the state's root is unmounted
    expect(alone.cleanups).toBe(0);
    history.set({ value: '/somewhere/else', scroll: false });
    flush();
    expect(root.querySelector('.elsewhere')?.textContent).toBe('another page');
    expect(root.querySelector('button.alone')).toBeNull();
    expect(alone.cleanups).toBe(1);
  });

  it('a failing setup, a failing render and an unknown state mark the page failed, with the message', async () => {
    const cases: [string, string][] = [
      ['/gallery/ui/smoke/setup-fails', 'no setup today'],
      ['/gallery/ui/smoke/render-fails', 'no render today'],
      ['/gallery/ui/smoke/nope', 'ui/smoke has no state “nope”.'],
      ['/gallery/ui/nothing/plain', 'ui has no entry “nothing”.'],
      ['/gallery/tools/x/y', "There's no package “tools” in the gallery."],
    ];
    for (const [path, message] of cases) {
      const root = solo(path);
      await settled();
      expect([path, html.getAttribute('data-gallery-error')]).toEqual([path, message]);
      expect(html.hasAttribute('data-gallery-ready')).toBe(false);
      flush();
      expect(root.querySelector('[role="alert"]')?.textContent).toBe(message);
      expect(root.querySelector('.never')).toBeNull();
      for (const d of disposers) d();
      disposers = [];
      document.body.innerHTML = '';
      html.removeAttribute('data-gallery-error');
    }
  });
});

describe('the entry page', () => {
  it('shows each state with its golden, an Open alone link and an iframe per width', async () => {
    const root = mount('/gallery/ui/smoke', '/gallery/:pkg/:entry', GalleryEntryPage);
    await settled();
    expect(root.querySelector('h1')?.textContent).toBe('Smoke');
    expect([...root.querySelectorAll('section h2')].map((h) => h.textContent)).toEqual(['plain', 'played', 'setup fails', 'render fails']);
    expect(root.textContent).toContain('Golden case: Smoke plain');
    expect([...root.querySelectorAll('a')].filter((a) => a.textContent?.trim() === 'Open alone').map((a) => a.getAttribute('href'))).toEqual([
      '/gallery/ui/smoke/plain',
      '/gallery/ui/smoke/played',
      '/gallery/ui/smoke/setup-fails',
      '/gallery/ui/smoke/render-fails',
    ]);
    const frames = [...root.querySelectorAll('iframe')];
    expect(frames.map((f) => [f.getAttribute('src'), f.style.width])).toEqual(
      ['plain', 'played', 'setup-fails', 'render-fails'].flatMap((s) => [
        [`/gallery/ui/smoke/${s}`, '1280px'],
        [`/gallery/ui/smoke/${s}`, '390px'],
      ]),
    );
    expect(frames.every((f) => f.getAttribute('loading') === 'lazy')).toBe(true);
  });

  it('a fill frame’s iframe has the entry’s height, at the state’s widths only', async () => {
    const root = mount('/gallery/ui/tall', '/gallery/:pkg/:entry', GalleryEntryPage);
    await settled();
    expect([...root.querySelectorAll('iframe')].map((f) => [f.getAttribute('src'), f.style.width, f.style.height])).toEqual([
      ['/gallery/ui/tall/one', '390px', '300px'],
    ]);
  });

  it('an unknown entry says so', async () => {
    const root = mount('/gallery/ui/nothing', '/gallery/:pkg/:entry', GalleryEntryPage);
    await settled();
    expect(html.getAttribute('data-gallery-error')).toBe('ui has no entry “nothing”.');
    expect(root.textContent).toContain('ui has no entry “nothing”.');
  });
});

describe('the index', () => {
  it('lists every package, sets the browser run’s list, and searches', async () => {
    const root = mount('/gallery', '/gallery', GalleryIndex);
    await settled();
    expect([...root.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['@tpg-kit/ui', '@tpg-kit/map', '@tpg-kit/widgets', '@tpg-kit/shell']);
    expect(window.__gallery?.filter((s) => s.entry.startsWith('ui/')).map((s) => s.path)).toEqual([
      '/gallery/ui/smoke/plain',
      '/gallery/ui/smoke/played',
      '/gallery/ui/smoke/setup-fails',
      '/gallery/ui/smoke/render-fails',
      '/gallery/ui/tall/one',
      '/gallery/ui/alone/one',
    ]);
    expect(window.__gallery?.find((s) => s.path === '/gallery/ui/tall/one')?.widths).toEqual(['phone']);
    expect(root.querySelector('a[href="/gallery/ui/smoke"]')?.textContent).toContain('A test entry.');

    // "/" focuses the search; typing filters, keeping the grouping.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    const input = root.querySelector('input[type="search"]') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    input.value = 'smoke plain';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    flush();
    expect([...root.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['@tpg-kit/ui']);
    expect([...root.querySelectorAll('a[href^="/gallery/"]')].map((a) => a.getAttribute('href'))).toEqual(['/gallery/ui/smoke']);
    input.value = 'nothing like this';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    flush();
    expect(root.textContent).toContain('Nothing matches “nothing like this”.');
  });
});
