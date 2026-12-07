// The frame in ShellApp, where the goldens don't reach: the site install before any child, the
// layout (standalone pages, the shell's own routes, the sign-in gate around a route that needs it),
// and the nav's gating fields and slots on other sites (a flag-gated tool, sections that empty out, no share
// fallback, several tools' user-menu lines and links, no logo). Each test renders ShellApp in a fresh
// module graph (a site installs once per graph), as start-up.test.ts does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import type { NavSection, SiteConfig, ToolManifest } from '../types';

const T0 = Date.UTC(2030, 2, 14, 12, 0, 0);
const SESSION = JSON.stringify({
  token: 'a1',
  user: { discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: null },
  refreshToken: 'r1',
  expiresAt: T0 + 7 * 24 * 3600_000,
  guilds: [{ id: 'guild-a', name: 'Server A', icon: null }],
  guildsFetchedAt: T0,
});

const order: string[] = [];
let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
beforeEach(() => {
  vi.resetModules();
  order.length = 0;
  localStorage.clear();
  vi.spyOn(Date, 'now').mockReturnValue(T0);
  diagnostics = quietWarnings();
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  // No Solid diagnostic went by under the silenced console.warn.
  expect(diagnostics()).toEqual([]);
  for (const m of ['../site', '../services', './Nav']) vi.doUnmock(m);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A page made with the DOM (no Solid of its own), logging when it renders. */
const page = (name: string, onRender?: () => void) => () => {
  order.push(`page ${name}`);
  onRender?.();
  const p = document.createElement('p');
  p.dataset.page = name;
  p.textContent = `the ${name} page`;
  return p;
};
const lazyPage = (name: string, onRender?: () => void) => () => Promise.resolve({ default: page(name, onRender) as never });
const tool = (m: Partial<ToolManifest> & Pick<ToolManifest, 'id' | 'routes'>): ToolManifest => ({
  title: m.id,
  description: `The ${m.id} tool.`,
  status: 'stable',
  ...m,
});
const route = (path: string, label?: string, extra: object = {}) => ({ path, component: lazyPage(path), ...(label ? { nav: { label } } : {}), ...extra });
const section = (id: string, extra: Partial<NavSection> = {}): NavSection => ({ id, label: id.toUpperCase(), color: 'accent-purple', ...extra });

/** A site with these sections and tools, on the stubbed Worker, at home `/a`. */
const site = (nav: NavSection[], tools: ToolManifest[], rest: Partial<SiteConfig> = {}): SiteConfig => siteWith({}, { nav, tools, home: '/a', ...rest });

const navText = () => document.querySelector('nav')?.textContent ?? null;
const links = () => [...document.querySelectorAll('nav a')].map((a) => a.textContent?.trim());
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;

describe('ShellApp', () => {
  it('installs the site before any child is made: the services, the nav, then the page, which can read the site', async () => {
    vi.doMock('../site', async (orig) => {
      const real = await orig<typeof import('../site')>();
      return { ...real, installSite: (s: SiteConfig) => (order.push('install'), real.installSite(s)) };
    });
    vi.doMock('../services', async (orig) => {
      const real = await orig<typeof import('../services')>();
      return { ...real, createServices: () => (order.push('services'), real.createServices()) };
    });
    vi.doMock('./Nav', async (orig) => {
      const real = await orig<typeof import('./Nav')>();
      return { ...real, Nav: (props: Parameters<typeof real.Nav>[0]) => (order.push('nav'), real.Nav(props)) };
    });
    const { installedSite } = await import('../site');
    const { siteApi } = await import('../api/site-api');
    let seen: unknown = null;
    const read = () => {
      seen = { site: installedSite(), api: siteApi().kind };
    };
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [{ path: '/a', component: lazyPage('/a', read) }] })]);
    shell = await renderShell(s, '/a', shown('/a'));
    expect(order).toEqual(['install', 'services', 'nav', 'page /a']);
    expect(seen).toEqual({ site: s, api: 'worker' });
  });

  it('shows the nav and the main area on a page, and neither the nav nor the frame’s inset on a standalone one', async () => {
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A'), route('/board', undefined, { standalone: true })] })]);
    shell = await renderShell(s, '/a', shown('/a'));
    const root = shell.container.firstElementChild as HTMLElement;
    expect(root.className.split(/\s+/).filter(Boolean)).toEqual(['h-full', 'flex', 'flex-col']);
    expect(document.querySelector('nav')).not.toBeNull();
    expect(document.querySelector('main')?.className).toBe('flex-1 overflow-hidden');
    window.history.pushState({}, '', '/board');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('/board')()).toBe(true));
    expect(document.querySelector('nav')).toBeNull();
    expect(root.className.split(/\s+/).filter(Boolean)).toEqual(['h-full', 'flex', 'flex-col', 'pt-safe']);
  });

  /** Run `fn` with location.replace recorded (into the array it's given) instead of navigating. */
  async function recordingReplace(fn: (replaced: string[]) => Promise<void>) {
    const replaced: string[] = [];
    const real = Object.getOwnPropertyDescriptor(globalThis, 'location') as PropertyDescriptor;
    const loc = window.location;
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      get: () => ({
        get href() {
          return loc.href;
        },
        get origin() {
          return loc.origin;
        },
        get pathname() {
          return loc.pathname;
        },
        get search() {
          return loc.search;
        },
        get hash() {
          return loc.hash;
        },
        replace: (u: string) => replaced.push(u),
      }),
    });
    try {
      await fn(replaced);
    } finally {
      Object.defineProperty(globalThis, 'location', real);
    }
  }
  const oneTool = () => [tool({ id: 'a', section: 'a', routes: [route('/a', 'A')] })];
  const redirecting = () => document.body.textContent?.includes('Redirecting…') === true;
  const missing = () => document.body.textContent?.includes('This short link doesn’t exist or has expired.') === true;

  it('routes /s/:code, standalone, to the Worker’s redirect', async () => {
    await recordingReplace(async (replaced) => {
      shell = await renderShell(site([section('a')], oneTool()), '/s/x-1', redirecting);
      await vi.waitFor(() => expect(replaced).toEqual(['https://api.example.invalid/s/x-1']));
      expect(document.querySelector('nav')).toBeNull();
    });
  });

  it('on a mock site, resolves /s/:code through the mock’s fake Worker and goes where it points; an unknown code says so', async () => {
    const { MOCK_SHORT_CODE } = await import('@tpg-kit/client/mock');
    const onMock = site([section('a')], oneTool(), { backend: { kind: 'mock' } });
    // The seeded short link points at the page's own origin (the mock's site origin).
    await recordingReplace(async (replaced) => {
      shell = await renderShell(onMock, `/s/${MOCK_SHORT_CODE}`, () => replaced.length > 0);
      expect(replaced).toEqual([`${window.location.origin}/analysis/proximity?s=mock-share`]);
      expect(document.querySelector('nav')).toBeNull();
    });
    shell?.dispose();
    vi.resetModules();
    await recordingReplace(async (replaced) => {
      shell = await renderShell(onMock, '/s/NopeAbc', missing);
      expect(replaced).toEqual([]);
    });
  });

  it('routes /auth/callback with the nav; with nothing to finish it goes home', async () => {
    shell = await renderShell(site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A')] })]), '/auth/callback', shown('/a'));
    expect(window.location.pathname).toBe('/a');
    expect(document.querySelector('nav')).not.toBeNull();
  });

  it('puts a route that needs a sign-in behind the gate, without loading its page until signed in', async () => {
    const load = vi.fn(lazyPage('/mine'));
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A'), { path: '/mine', component: load, requiresAuth: true }] })]);
    shell = await renderShell(s, '/mine', () => document.body.textContent?.includes('You need to be logged in to access this') === true);
    expect(load).not.toHaveBeenCalled();
    shell.dispose();
    vi.resetModules();
    localStorage.setItem('tpg_community_session', SESSION);
    shell = await renderShell(s, '/mine', shown('/mine'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a sign-in on a page behind the gate takes the gate away at once, however long the page’s code takes', async () => {
    // The page's code starts loading at the sign-in. Solid holds a change for what it makes pending,
    // unless that sits under a boundary that is new with it: without one the sign-in itself would
    // wait for the code, the gate staying and the nav not yet showing who signed in.
    const gate = () => document.body.textContent?.includes('You need to be logged in to access this') === true;
    let arrive: () => void = () => {};
    const code = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const load = vi.fn(() => code.then(() => ({ default: page('/mine') as never })));
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A'), { path: '/mine', component: load, requiresAuth: true }] })], {
      backend: { kind: 'mock' },
    });
    shell = await renderShell(s, '/mine', gate);
    const { mockLogin, isAuthenticated } = await import('../auth/community-auth');
    mockLogin({ discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: null });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    // The code hasn't arrived: the gate is gone all the same, the page's area empty, the session in.
    await vi.waitFor(() => expect(gate()).toBe(false));
    expect(isAuthenticated()).toBe(true);
    expect(shown('/mine')()).toBe(false);
    expect(document.querySelector('main')?.textContent).toBe('');
    arrive();
    await vi.waitFor(() => expect(shown('/mine')()).toBe(true));
  });

  it('puts every route of a tool that needs a sign-in behind the gate', async () => {
    const s = site(
      [section('a')],
      [tool({ id: 'a', section: 'a', routes: [route('/a', 'A')] }), tool({ id: 'h', requiresAuth: true, routes: [route('/h/one'), route('/h/two')] })],
    );
    shell = await renderShell(s, '/h/two', () => document.body.textContent?.includes('You need to be logged in to access this') === true);
    expect(shown('/h/two')()).toBe(false);
  });
});

describe('ShellApp’s redirects', () => {
  const redirecting = () =>
    site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A'), route('/a/new', 'New')], redirects: { '/old': '/a/new' } })]);
  /** Every page the router showed, in order (the pages log as they render). */
  const pages = () => order.filter((o) => o.startsWith('page '));

  it('sends / to the site’s home with the query string and the hash, in place of the history entry, with no page on the way', async () => {
    const entries = window.history.length;
    shell = await renderShell(redirecting(), '/?s=abc&x=1#map', shown('/a'));
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/a?s=abc&x=1#map');
    // Replaced, not pushed: Back doesn't land on the redirect again.
    expect(window.history.length).toBe(entries);
    expect(pages()).toEqual(['page /a']);
    expect(document.body.textContent).not.toContain('Not found');
  });

  it('sends a tool’s old path to its new one the same way', async () => {
    const entries = window.history.length;
    shell = await renderShell(redirecting(), '/old?s=abc#top', shown('/a/new'));
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/a/new?s=abc#top');
    expect(window.history.length).toBe(entries);
    expect(pages()).toEqual(['page /a/new']);
  });

  it('a link to an old path, clicked in the app, pushes one entry: the new path', async () => {
    shell = await renderShell(redirecting(), '/a', shown('/a'));
    const entries = window.history.length;
    const link = document.createElement('a');
    link.href = '/old?q=1';
    document.querySelector('main')?.append(link);
    link.click();
    await vi.waitFor(() => expect(shown('/a/new')()).toBe(true));
    expect(`${window.location.pathname}${window.location.search}`).toBe('/a/new?q=1');
    expect(window.history.length).toBe(entries + 1);
  });

  it('shows the not-found page, with a link back, at a path nothing has', async () => {
    shell = await renderShell(redirecting(), '/nowhere', () => document.body.textContent?.includes('Not found') === true);
    expect(document.querySelector('main')?.textContent).toContain("I can't find anything at /nowhere.");
    expect(document.querySelector('main a')?.getAttribute('href')).toBe('/');
    expect(document.querySelector('nav')).not.toBeNull();
  });
});

describe('a page whose code is still loading', () => {
  /** A page whose chunk arrives when `arrive()` is called. */
  function slowPage(name: string) {
    let arrive: () => void = () => {};
    const loaded = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    return { load: () => loaded.then(() => ({ default: page(name) as never })), arrive };
  }
  const main = () => document.querySelector('main') as HTMLElement;
  const current = () => [...document.querySelectorAll('nav a[aria-current="page"]')].map((a) => a.textContent?.trim());

  it('leaves the nav on screen and the page’s area empty until the chunk arrives, on the first page and on the next', async () => {
    const a = slowPage('/a');
    const b = slowPage('/b');
    const s = site(
      [section('a'), section('b')],
      [
        tool({ id: 'a', section: 'a', routes: [{ path: '/a', component: a.load, nav: { label: 'A' } }] }),
        tool({ id: 'b', section: 'b', routes: [{ path: '/b', component: b.load, nav: { label: 'B' } }] }),
      ],
    );
    // The first page: the frame is there, the nav with it, and nothing in the page's area.
    shell = await renderShell(s, '/a', () => document.querySelector('nav') !== null);
    expect(links()).toEqual(['A', 'B']);
    expect(main().children).toHaveLength(0);
    expect(main().textContent).toBe('');
    a.arrive();
    await vi.waitFor(() => expect(shown('/a')()).toBe(true));
    expect(current()).toEqual(['A']);

    // The next page: the nav moves on at once, and the page before goes, as it did before Solid 2.
    ([...document.querySelectorAll('nav a')].find((l) => l.textContent?.trim() === 'B') as HTMLElement).click();
    await vi.waitFor(() => expect(current()).toEqual(['B']));
    expect(window.location.pathname).toBe('/b');
    expect(shown('/a')()).toBe(false);
    expect(main().children).toHaveLength(0);
    b.arrive();
    await vi.waitFor(() => expect(shown('/b')()).toBe(true));
  });
});

describe('the nav’s gating fields', () => {
  const gated = () =>
    site(
      [section('a', { color: undefined }), section('b'), section('c', { requiresAuth: true }), section('d')],
      [
        tool({ id: 'a', section: 'a', routes: [route('/a', 'Home'), route('/a/two', 'Two')] }),
        tool({ id: 'flagged', section: 'a', flag: 'analysisLinks', status: 'beta', routes: [route('/a/flagged', 'Flagged')] }),
        tool({ id: 'b', section: 'b', routes: [route('/b/mine', 'Mine', { requiresAuth: true })] }),
        tool({ id: 'c', section: 'c', routes: [route('/c', 'C page')] }),
        tool({ id: 'd', section: 'd', flag: 'analysisLinks', routes: [route('/d', 'D page')] }),
      ],
    );

  it('signed out, the flag off: no flagged entry, no entry or section that needs a sign-in, no section left empty', async () => {
    shell = await renderShell(gated(), '/a', shown('/a'));
    expect(links()).toEqual(['A', 'Home', 'Two']);
    const active = [...document.querySelectorAll('nav a')].find((a) => a.textContent === 'A') as HTMLElement;
    // A section without a colour takes the default one.
    expect(active.className).toContain('bg-accent-blue text-white');
  });

  it('the flag on lists the flagged tool’s entries, with its beta badge, reactively', async () => {
    shell = await renderShell(gated(), '/a', shown('/a'));
    const { setFlagOverride } = await import('../flags/state');
    setFlagOverride('analysisLinks', true);
    await vi.waitFor(() => expect(links()).toEqual(['A', 'D', 'Home', 'Two', 'FlaggedBeta']));
    setFlagOverride('analysisLinks', null);
    await vi.waitFor(() => expect(links()).toEqual(['A', 'Home', 'Two']));
  });

  it('signed in: the entry and the section that need a sign-in are back', async () => {
    localStorage.setItem('tpg_community_session', SESSION);
    shell = await renderShell(gated(), '/b/mine', shown('/b/mine'));
    expect(links()).toEqual(['A', 'B', 'C']);
  });
});

describe('the nav’s slots and the site’s face', () => {
  const Status = (text: string) => () => {
    const d = document.createElement('div');
    d.dataset.status = text;
    d.textContent = text;
    return d;
  };
  const sub = (name: string) => () =>
    Promise.resolve({
      default: (() => {
        const d = document.createElement('div');
        d.dataset.sub = name;
        return d;
      }) as never,
    });

  it('has no Share button without a fallback, until a page has its own share', async () => {
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A'), route('/a/b', 'B')] })]);
    shell = await renderShell(s, '/a', shown('/a'));
    expect(document.querySelector('[title="Share current view"]')).toBeNull();
    const { createRoot } = await import('solid-js');
    const { usePageShare } = await import('@tpg-kit/solid');
    const shared = vi.fn();
    const dispose = createRoot((d) => {
      usePageShare(shared);
      return d;
    });
    await vi.waitFor(() => expect(document.querySelector('[title="Share current view"]')).not.toBeNull());
    (document.querySelector('[title="Share current view"]') as HTMLElement).click();
    expect(shared).toHaveBeenCalledTimes(1);
    dispose();
    await vi.waitFor(() => expect(document.querySelector('[title="Share current view"]')).toBeNull());
  });

  it('shows a section’s sub-nav control only while that section is active', async () => {
    const s = site(
      [section('a'), section('b')],
      [
        tool({ id: 'a', section: 'a', routes: [route('/a', 'A1'), route('/a/2', 'A2')], slots: { subNav: sub('a') } }),
        tool({ id: 'b', section: 'b', routes: [route('/b', 'B1'), route('/b/2', 'B2')] }),
      ],
    );
    shell = await renderShell(s, '/a', () => document.querySelector('[data-sub="a"]') !== null);
    expect(document.querySelector('[data-sub="a"]')?.parentElement?.className).toBe('absolute right-3 top-1/2 -translate-y-1/2');
    window.history.pushState({}, '', '/b');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('/b')()).toBe(true));
    expect(document.querySelector('[data-sub]')).toBeNull();
  });

  it('gives the user menu every tool’s status line and links, in the site’s tool order, above Sign out', async () => {
    localStorage.setItem('tpg_community_session', SESSION);
    const s = site(
      [section('a')],
      [
        tool({
          id: 'a',
          section: 'a',
          routes: [route('/a', 'A'), route('/a/x')],
          slots: { userMenu: { status: Status('first status'), links: [{ label: 'X', path: '/a/x' }] } },
        }),
        tool({
          id: 'b',
          routes: [route('/b/y')],
          slots: {
            userMenu: {
              links: [
                { label: 'Y', path: '/b/y' },
                { label: 'Home', path: '/a' },
              ],
            },
          },
        }),
        tool({ id: 'c', routes: [route('/c')], slots: { userMenu: { status: Status('second status') } } }),
      ],
    );
    shell = await renderShell(s, '/a', shown('/a'));
    (document.querySelector('[title="Player A"]') as HTMLElement).click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    const menu = button('Sign out')?.closest('.absolute') as HTMLElement;
    expect([...menu.querySelectorAll('[data-status]')].map((d) => d.textContent)).toEqual(['first status', 'second status']);
    const actions = button('Sign out')?.parentElement as HTMLElement;
    expect([...actions.children].map((e) => [e.tagName, e.textContent?.trim(), e.getAttribute('href')])).toEqual([
      ['A', 'X', '/a/x'],
      ['A', 'Y', '/b/y'],
      ['A', 'Home', '/a'],
      ['BUTTON', 'Sign out', null],
    ]);
  });

  it('shows the site’s logo and names, and no logo when it has none', async () => {
    const s = site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A')] })], { name: 'A Site', logo: '/logo.svg', shortName: 'Site' });
    shell = await renderShell(s, '/a', shown('/a'));
    expect([...document.querySelectorAll('nav img')].map((i) => [i.getAttribute('src'), i.getAttribute('alt')])).toEqual([['/logo.svg', 'A Site']]);
    expect(navText()).toContain('A Site');
    shell.dispose();
    vi.resetModules();
    shell = await renderShell({ ...s, logo: undefined }, '/a', shown('/a'));
    expect(document.querySelector('nav img')).toBeNull();
    expect(navText()).toContain('A Site');
  });
});

describe('the user menu when the session ends (D53)', () => {
  const s = () => site([section('a')], [tool({ id: 'a', section: 'a', routes: [route('/a', 'A')] })]);
  const menu = () => document.querySelector('nav .absolute.right-0.top-full');
  /** Signed in on the Worker, the user menu open. */
  async function openMenu() {
    localStorage.setItem('tpg_community_session', SESSION);
    shell = await renderShell(s(), '/a', shown('/a'));
    (document.querySelector('[title="Player A"]') as HTMLElement).click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    expect(menu()).not.toBeNull();
  }

  it('closes when a refresh is rejected with invalid_grant: no empty box, the chip signed out', async () => {
    await openMenu();
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        sent.push(`${init?.method ?? 'GET'} ${url}`);
        return Promise.resolve(url.endsWith('/auth/refresh') ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : new Response('', { status: 503 }));
      }),
    );
    const auth = await import('../auth/community-auth');
    // The Worker rejected the token: the reactive refresh, and Discord says the refresh token is dead.
    expect(await auth.refreshAccessToken('a1')).toBe(false);
    expect(sent).toEqual(['POST https://api.example.invalid/auth/refresh']);
    expect(auth.authState()).toBe('idle');
    expect(menu()).toBeNull();
    expect(document.querySelector('[title="Sign in with Discord"]')).not.toBeNull();
    expect(localStorage.getItem('tpg_community_session')).toBeNull();
  });

  it('closes when another tab signs out', async () => {
    await openMenu();
    localStorage.removeItem('tpg_community_session');
    window.dispatchEvent(new StorageEvent('storage', { key: 'tpg_community_session' }));
    // The sign-out shows at Solid's next flush, and the menu's effect closes it in the same one.
    (await import('solid-js')).flush();
    expect(menu()).toBeNull();
    expect(document.querySelector('[title="Sign in with Discord"]')).not.toBeNull();
  });

  it('stays open while the session holds: a refresh that fails for now (a 503)', async () => {
    await openMenu();
    const auth = await import('../auth/community-auth');
    expect(await auth.refreshAccessToken('a1')).toBe(false);
    expect(auth.authState()).toBe('authenticated');
    expect(button('Sign out')).not.toBeNull();
    // The retry it armed goes with the session.
    auth.logout();
  });
});
