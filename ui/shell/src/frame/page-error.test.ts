// The frame's last line of defence, in ShellApp (a fresh module graph per test, as frame.test.tsx
// renders it): a page that throws with nothing of its own to catch it. On Solid 2 an error nobody
// caught stops every update on the page for good ([REACTIVITY_HALTED]); the frame's <Errored> around
// the routed page shows the notice in the page's area instead (PageError.tsx), and the nav goes on
// working. Four ways a page throws: as it first renders, in a later update, in an effect's second
// half, and from an async memo; and a fifth that is the frame's own, its code failing to load.
//
// The pages are made with the DOM and this graph's Solid (dynamic imports: after vi.resetModules a
// static import here would be another copy).
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import type { SiteConfig, ToolManifest } from '../types';
import { PAGE_ERROR_ADVICE, PAGE_ERROR_HEADING } from './PageError';

type Solid = typeof import('solid-js');
type Web = typeof import('@solidjs/web');
type Router = typeof import('@solidjs/router');

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
let errors: MockInstance<(...args: unknown[]) => void>;
let solid: Solid;
let web: Web;
let router: Router;
/** What makes the pages below throw: a signal of this graph's Solid, and plain switches a "Try again" can find changed. */
let trip: () => number;
let setTrip: (n: number) => void;
const broken = { on: true, once: false };
const renders: Record<string, number> = {};

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
  solid = await import('solid-js');
  web = await import('@solidjs/web');
  router = await import('@solidjs/router');
  [trip, setTrip] = solid.createSignal(0);
  broken.on = true;
  broken.once = false;
  for (const k of Object.keys(renders)) delete renders[k];
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  // No Solid diagnostic went by under the silenced console.warn, and Solid never stopped.
  expect(diagnostics()).toEqual([]);
  expect(logged().filter((line) => line.includes('REACTIVITY_HALTED'))).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A page's element, as shown() finds it. */
const el = (name: string, text = '') => {
  renders[name] = (renders[name] ?? 0) + 1;
  const p = document.createElement('p');
  p.dataset.page = name;
  p.textContent = text;
  return p;
};
const lazily = (Page: () => Node) => () => Promise.resolve({ default: Page as never });

/** The four ways a page throws. Each is fine until `trip` is set (the first: until `broken.on` is off). */
const THROWS: Record<string, { message: string; page: () => Node; atOnce?: true }> = {
  'as it first renders': {
    message: 'first render',
    atOnce: true,
    page: () => {
      if (broken.on) throw new Error('first render');
      return el('bad', 'the bad page');
    },
  },
  'in a later update': {
    message: 'later update',
    page: () => {
      const p = el('bad');
      const text = solid.createMemo(() => {
        if (trip() > 0 && broken.on) throw new Error('later update');
        return 'the bad page';
      });
      web.insert(p, () => text());
      return p;
    },
  },
  'in an effect’s second half': {
    message: 'effect apply',
    page: () => {
      solid.createEffect(trip, (n) => {
        if (n > 0 && broken.on) throw new Error('effect apply');
      });
      return el('bad', 'the bad page');
    },
  },
  'from an async memo': {
    message: 'async memo',
    page: () => {
      const p = el('bad');
      const data = solid.createMemo(async () => {
        const n = trip();
        await Promise.resolve();
        if (n > 0 && broken.on) throw new Error('async memo');
        return 'the bad page';
      });
      web.insert(p, () => data());
      return p;
    },
  },
};

const tool = (routes: ToolManifest['routes']): ToolManifest => ({
  id: 'probe',
  title: 'Probe',
  description: 'Probe pages.',
  status: 'stable',
  section: 'a',
  routes,
});
/** A site with a nav of two links (Ok, Bad), the bad page, an item page by id, and a standalone board. */
const site = (bad: ToolManifest['routes'][number]['component'], extra: ToolManifest['routes'] = []): SiteConfig =>
  siteWith(
    {},
    {
      home: '/ok',
      nav: [{ id: 'a', label: 'A', color: 'accent-purple' }],
      tools: [
        tool([
          { path: '/ok', component: lazily(() => el('ok', 'the ok page')), nav: { label: 'Ok' } },
          { path: '/bad', component: bad, nav: { label: 'Bad' } },
          ...extra,
        ]),
      ],
    },
  );

const logged = () => errors.mock.calls.map((call) => call.map(String).join(' '));
const notice = () => document.querySelector('main [role="alert"]');
const noticed = () => notice() !== null;
const button = (text: string) => [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const navLink = (text: string) => [...document.querySelectorAll('nav a')].find((a) => a.textContent?.trim() === text) as HTMLAnchorElement;
const go = async (text: string, there: () => boolean) => {
  navLink(text).click();
  await vi.waitFor(() => expect(there()).toBe(true));
};
const back = async (there: () => boolean) => {
  window.history.back();
  await vi.waitFor(() => expect(there()).toBe(true));
};
/** Opens the bad page and makes it throw; resolves with the notice on screen. */
async function fail(how: keyof typeof THROWS) {
  const t = THROWS[how];
  shell = await renderShell(site(lazily(t.page)), '/bad', t.atOnce ? noticed : shown('bad'));
  if (!t.atOnce) {
    expect(noticed()).toBe(false);
    setTrip(1);
    await vi.waitFor(() => expect(noticed()).toBe(true));
  }
  return t;
}

describe('a page that throws, with nothing of its own to catch it', () => {
  for (const how of Object.keys(THROWS))
    it(`${how}: the notice in the page’s area, the nav working above it, and Solid still running`, async () => {
      const t = await fail(how);
      // The notice, word for word, in place of the page.
      const n = notice() as HTMLElement;
      expect(shown('bad')()).toBe(false);
      expect(n.closest('main')).not.toBeNull();
      expect(n.querySelector('h2')?.textContent).toBe('This page ran into an error and stopped.');
      expect(n.querySelector('p')?.textContent).toBe('Try again, or reload the page if it keeps happening.');
      expect([PAGE_ERROR_HEADING, PAGE_ERROR_ADVICE]).toEqual([
        'This page ran into an error and stopped.',
        'Try again, or reload the page if it keeps happening.',
      ]);
      expect([...n.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Try again', 'Reload']);
      const details = n.querySelector('details') as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(details.querySelector('summary')?.textContent).toBe('Details');
      expect(details.querySelector('pre')?.textContent).toBe(t.message);
      // Said on the console, once, with the error itself.
      const said = errors.mock.calls.filter((call) => String(call[0]).startsWith('[shell] The page threw'));
      expect(said.map((call) => (call[1] as Error).message)).toEqual([t.message]);
      // The nav is there and takes a click: the next page renders, and the notice is gone.
      expect(document.querySelector('nav')).not.toBeNull();
      await go('Ok', shown('ok'));
      expect(noticed()).toBe(false);
      expect(navLink('Ok').getAttribute('aria-current')).toBe('page');
      // And Solid goes on updating: a write still reaches the page (the first three read `trip`).
      await go('Bad', () => noticed() || shown('bad')());
    });

  it('“Try again” runs what failed once more: the notice stays while the cause does, and the page is back once it’s gone', async () => {
    await fail('as it first renders');
    expect(renders.bad).toBeUndefined();
    button('Try again')?.click();
    solid.flush();
    expect(noticed()).toBe(true);
    broken.on = false;
    button('Try again')?.click();
    await vi.waitFor(() => expect(shown('bad')()).toBe(true));
    expect(noticed()).toBe(false);
    expect(document.querySelector('[data-page="bad"]')?.textContent).toBe('the bad page');
    expect(renders.bad).toBe(1);
  });

  it('“Try again” after an effect threw brings the same page back, not a new one', async () => {
    await fail('in an effect’s second half');
    expect(renders.bad).toBe(1);
    broken.on = false;
    button('Try again')?.click();
    await vi.waitFor(() => expect(shown('bad')()).toBe(true));
    expect(noticed()).toBe(false);
    expect(renders.bad).toBe(1);
  });

  it('navigating away clears it; back on a page that still throws it shows again, and on one that doesn’t, the page', async () => {
    await fail('as it first renders');
    await go('Ok', shown('ok'));
    expect(noticed()).toBe(false);
    await back(noticed);
    expect(window.location.pathname).toBe('/bad');
    await go('Ok', shown('ok'));
    broken.on = false;
    await back(shown('bad'));
    expect(noticed()).toBe(false);
  });

  it('the same route at another address is another try: an error from /item/1 doesn’t stay over /item/2', async () => {
    // The item page stays mounted from /item/1 to /item/2 (one route). Its effect threw once, for a
    // reason that has nothing to do with the address: nothing would run it again but a reset.
    const item = () => {
      const params = router.useParams<{ id: string }>();
      const p = el('item');
      web.insert(p, () => `item ${params.id}`);
      solid.createEffect(trip, (n) => {
        if (n > 0 && !broken.once) {
          broken.once = true;
          throw new Error('once');
        }
      });
      return p;
    };
    const s = site(lazily(THROWS['as it first renders'].page), [{ path: '/item/:id', component: lazily(item) }]);
    shell = await renderShell(s, '/item/1', shown('item'));
    setTrip(1);
    await vi.waitFor(() => expect(noticed()).toBe(true));
    // To /item/2 as a link the router doesn't own goes: the address changes, then popstate.
    window.history.pushState({}, '', '/item/2');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('item')()).toBe(true));
    expect(noticed()).toBe(false);
    expect(document.querySelector('[data-page="item"]')?.textContent).toBe('item 2');
    expect(renders.item).toBe(1);
  });

  it('the same path at another query is another try too: an error from /item/1?tab=a doesn’t stay over /item/1?tab=b', async () => {
    // One route and one path, so the page stays mounted and the frame's <Loading on={pathname}> has
    // nothing to say: only the reset the notice asks for brings the page back.
    const item = () => {
      const location = router.useLocation();
      const p = el('item');
      web.insert(p, () => `item 1${location.search}`);
      solid.createEffect(trip, (n) => {
        if (n > 0 && !broken.once) {
          broken.once = true;
          throw new Error('once');
        }
      });
      return p;
    };
    const s = site(lazily(THROWS['as it first renders'].page), [{ path: '/item/:id', component: lazily(item) }]);
    shell = await renderShell(s, '/item/1?tab=a', shown('item'));
    setTrip(1);
    await vi.waitFor(() => expect(noticed()).toBe(true));
    window.history.pushState({}, '', '/item/1?tab=b');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('item')()).toBe(true));
    expect(noticed()).toBe(false);
    expect(document.querySelector('[data-page="item"]')?.textContent).toBe('item 1?tab=b');
    expect(renders.item).toBe(1);
  });

  it('a page whose code fails to load: the notice, and “Try again” loads it', async () => {
    let fails = true;
    const load = vi.fn(() =>
      fails
        ? Promise.reject(new Error('Failed to fetch dynamically imported module'))
        : Promise.resolve({ default: (() => el('bad', 'the bad page')) as never }),
    );
    shell = await renderShell(site(load), '/bad', noticed);
    expect(notice()?.querySelector('pre')?.textContent).toBe('Failed to fetch dynamically imported module');
    expect(document.querySelector('nav')).not.toBeNull();
    fails = false;
    button('Try again')?.click();
    await vi.waitFor(() => expect(shown('bad')()).toBe(true));
    expect(noticed()).toBe(false);
  });

  it('a standalone page has it too, with no nav; a thrown string shows as it is', async () => {
    const board = () => {
      throw 'the board, as a string';
    };
    const s = site(lazily(THROWS['as it first renders'].page), [{ path: '/board', component: lazily(board), standalone: true }]);
    shell = await renderShell(s, '/board', noticed);
    expect(document.querySelector('nav')).toBeNull();
    expect(notice()?.querySelector('h2')?.textContent).toBe(PAGE_ERROR_HEADING);
    expect(notice()?.querySelector('pre')?.textContent).toBe('the board, as a string');
  });
});
