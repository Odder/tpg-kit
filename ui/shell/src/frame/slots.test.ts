// The tools' slots in the frame, in ShellApp (a fresh module graph per test, as frame.test.tsx renders
// it): a section's sub-nav control, the Share button's fallback and the user menu's status lines are
// other packages' components, shown by the nav, which sits outside the page's <Errored>. On Solid 2 an
// error nobody caught stops every update on the page for good ([REACTIVITY_HALTED]): a slot whose code
// fails to load (a tab left open across a deploy asks for a chunk that is gone) or that throws would
// leave the page's area empty, the nav dead and Settings shut until a reload. So each slot sits under a
// boundary of its own (ToolSlot.tsx): one that fails shows nothing, is said once on the console, and
// the nav, the page and Settings go on working. A lazy one is asked for again on the next page.
//
// The slots' components are made with the DOM and this graph's Solid (dynamic imports: after
// vi.resetModules a static import here would be another copy).
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import type { SiteConfig, ToolManifest, ToolSlots } from '../types';

type Solid = typeof import('solid-js');
type Web = typeof import('@solidjs/web');

const T0 = Date.now();
const SESSION = JSON.stringify({
  token: 'a1',
  user: { discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: null },
  refreshToken: 'r1',
  expiresAt: T0 + 7 * 24 * 3600_000,
  guilds: [{ id: 'guild-a', name: 'Server A', icon: null }],
  guildsFetchedAt: T0,
});

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
let errors: MockInstance<(...args: unknown[]) => void>;
let solid: Solid;
let web: Web;
/** What makes a slot throw later: a signal of this graph's Solid. */
let trip: () => number;
let setTrip: (n: number) => void;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
  solid = await import('solid-js');
  web = await import('@solidjs/web');
  [trip, setTrip] = solid.createSignal(0);
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  document.body.removeAttribute('style');
  // No Solid diagnostic went by under the silenced console.warn, and Solid never stopped.
  expect(diagnostics()).toEqual([]);
  expect(logged().filter((line) => line.includes('REACTIVITY_HALTED'))).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const el = (name: string, text = '') => {
  const p = document.createElement('p');
  p.dataset.page = name;
  p.textContent = text;
  return p;
};
const lazily =
  <T>(component: T) =>
  () =>
    Promise.resolve({ default: component as never });
const gone = (what: string) => () => Promise.reject(new Error(`Failed to fetch dynamically imported module: ${what}`));

const tool = (id: string, section: string, routes: ToolManifest['routes'], slots?: ToolSlots): ToolManifest => ({
  id,
  title: id,
  description: `The ${id} pages.`,
  status: 'stable',
  section,
  routes,
  ...(slots ? { slots } : {}),
});
/** A site of two sections, each with two pages (so each has a sub-nav row); the first tool has the slots. */
const site = (slots: ToolSlots, more: ToolManifest[] = []): SiteConfig =>
  siteWith(
    {},
    {
      home: '/one',
      nav: [
        { id: 'a', label: 'A', color: 'accent-purple' },
        { id: 'b', label: 'B', color: 'accent-green' },
      ],
      tools: [
        tool(
          'probe',
          'a',
          [
            { path: '/one', component: lazily(() => el('one', 'the one page')), nav: { label: 'One' } },
            { path: '/two', component: lazily(() => el('two', 'the two page')), nav: { label: 'Two' } },
            { path: '/board', component: lazily(() => el('board', 'the board')), standalone: true },
          ],
          slots,
        ),
        tool('other', 'b', [
          { path: '/b', component: lazily(() => el('b', 'the b page')), nav: { label: 'B1' } },
          { path: '/b/2', component: lazily(() => el('b2', 'the b2 page')), nav: { label: 'B2' } },
        ]),
        ...more,
      ],
    },
  );

const logged = () => errors.mock.calls.map((call) => call.map(String).join(' '));
/** What the frame said about a failed slot: each call's first words, and the error it was given. */
const said = () => errors.mock.calls.filter((call) => String(call[0]).startsWith('[shell] tool ')).map((call) => [String(call[0]), (call[1] as Error).message]);
const navLink = (text: string) => [...document.querySelectorAll('nav a')].find((a) => a.textContent?.trim() === text) as HTMLAnchorElement;
const go = async (text: string, there: () => boolean) => {
  navLink(text).click();
  await vi.waitFor(() => expect(there()).toBe(true));
};
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;
const shareButton = () => document.querySelector('nav [title="Share current view"]') as HTMLElement | null;
const modalOpen = () => document.body.textContent?.includes('Settings are saved automatically') ?? false;
const tabs = () => [...document.querySelectorAll('nav > div:nth-child(2) > a')].map((a) => a.textContent?.trim());
/** The box at the right of the sub-nav row, where a section's control goes. */
const controlBox = () => document.querySelector('nav .absolute.right-3') as HTMLElement | null;
const menu = () => document.querySelector('nav .absolute.right-0.top-full') as HTMLElement | null;

/** The site still works: a nav link lands on its page, and the Settings modal opens and closes. */
async function works() {
  expect(document.querySelector('nav')).not.toBeNull();
  await go('Two', shown('two'));
  expect(navLink('Two').getAttribute('aria-current')).toBe('page');
  (document.querySelector('nav button[title="Settings"]') as HTMLElement).click();
  await vi.waitFor(() => expect(modalOpen()).toBe(true));
  (document.querySelector('h2 + button') as HTMLElement).click();
  await vi.waitFor(() => expect(modalOpen()).toBe(false));
}

/** The Share fallback's stand-in: a box that says when it's open, and closes on a click. */
const ShareBox = (props: { isOpen: boolean; onClose: () => void }) => {
  const box = document.createElement('div');
  box.dataset.share = '';
  box.addEventListener('click', () => props.onClose());
  web.insert(box, () => (props.isOpen ? 'share is open' : ''));
  return box;
};
const shareOpen = () => document.querySelector('[data-share]')?.textContent === 'share is open';
/** A sub-nav control's stand-in. */
const Control = () => {
  const box = document.createElement('div');
  box.dataset.control = '';
  box.textContent = 'the control';
  return box;
};
const controlShown = () => document.querySelector('[data-control]') !== null;
const statusLine = (text: string) => () => {
  const d = document.createElement('div');
  d.dataset.status = text;
  d.textContent = text;
  return d;
};
const statuses = () => [...document.querySelectorAll('[data-status]')].map((d) => d.textContent);

/** The ways a slot's component fails. `later` ones are fine until `trip` is set. */
const BROKEN: Record<string, { message: string; later?: true; component: (ok: () => Node) => (props: never) => Node }> = {
  'throws as it renders': {
    message: 'first render',
    component: () => () => {
      throw new Error('first render');
    },
  },
  'throws in a later update': {
    message: 'later update',
    later: true,
    component: (ok) => () => {
      const node = ok();
      const text = solid.createMemo(() => {
        if (trip() > 0) throw new Error('later update');
        return '';
      });
      web.insert(node, () => text());
      return node;
    },
  },
  'throws in an effect’s second half': {
    message: 'effect apply',
    later: true,
    component: (ok) => () => {
      solid.createEffect(trip, (n) => {
        if (n > 0) throw new Error('effect apply');
      });
      return ok();
    },
  },
};
/** The same ways as a lazy slot's loader, and one more: its code fails to load. */
const LOADS: Record<string, { message: string; later?: true; load: (ok: () => Node) => () => Promise<{ default: never }> }> = {
  'whose code fails to load': { message: 'Failed to fetch dynamically imported module: the slot', load: () => gone('the slot') },
  ...Object.fromEntries(Object.entries(BROKEN).map(([how, b]) => [`that ${how}`, { ...b, load: (ok: () => Node) => lazily(b.component(ok)) }])),
};

describe('nothing fails', () => {
  it('the sub-nav control shows in its section, Share opens the fallback, and the user menu has its status line', async () => {
    localStorage.setItem('tpg_community_session', SESSION);
    shell = await renderShell(
      site({ subNav: lazily(Control), shareFallback: lazily(ShareBox), userMenu: { status: statusLine('a status') } }),
      '/one',
      shown('one'),
    );
    await vi.waitFor(() => expect(controlShown()).toBe(true));
    expect(controlBox()?.children).toHaveLength(1);
    shareButton()?.click();
    await vi.waitFor(() => expect(shareOpen()).toBe(true));
    (document.querySelector('[data-share]') as HTMLElement).click();
    await vi.waitFor(() => expect(shareOpen()).toBe(false));
    (document.querySelector('[title="Player A"]') as HTMLElement).click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    expect(statuses()).toEqual(['a status']);
    expect(said()).toEqual([]);
    await works();
  });
});

describe('a section’s sub-nav control', () => {
  for (const [how, broken] of Object.entries(LOADS))
    it(`${how}: the row keeps its tabs and has no control, it is said once, and the nav, the page and Settings work`, async () => {
      shell = await renderShell(site({ subNav: broken.load(Control) }), '/one', shown('one'));
      if (broken.later) {
        await vi.waitFor(() => expect(controlShown()).toBe(true));
        setTrip(1);
      }
      await vi.waitFor(() => expect(said()).toEqual([['[shell] tool "probe": its subNav slot failed, and the frame goes on without it:', broken.message]]));
      expect(controlShown()).toBe(false);
      expect(controlBox()?.childNodes).toHaveLength(0);
      expect(tabs()).toEqual(['One', 'Two']);
      expect(shown('one')()).toBe(true);
      await works();
    });

  it('whose code failed to load is asked for again on the next page, and shows once it arrives', async () => {
    let fails = true;
    const load = vi.fn(() => (fails ? gone('the control')() : lazily(Control)()));
    shell = await renderShell(site({ subNav: load }), '/one', shown('one'));
    await vi.waitFor(() => expect(said()).toHaveLength(1));
    expect(load).toHaveBeenCalledTimes(1);
    // Still gone on the next page of the section: asked again, said again.
    await go('Two', shown('two'));
    await vi.waitFor(() => expect(said()).toHaveLength(2));
    expect(load).toHaveBeenCalledTimes(2);
    expect(controlShown()).toBe(false);
    // The code is there again (the network is back).
    fails = false;
    await go('One', shown('one'));
    await vi.waitFor(() => expect(controlShown()).toBe(true));
    expect(load).toHaveBeenCalledTimes(3);
    expect(said()).toHaveLength(2);
    // Once loaded it isn't asked for again.
    await go('Two', shown('two'));
    expect(controlShown()).toBe(true);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('that failed in one section doesn’t take the next section’s control with it', async () => {
    const OtherControl = () => {
      const box = Control();
      box.textContent = 'the other control';
      return box;
    };
    const s = site({ subNav: gone('the control') });
    (s.tools[1] as ToolManifest).slots = { subNav: lazily(OtherControl) };
    shell = await renderShell(s, '/one', shown('one'));
    await vi.waitFor(() => expect(said()).toHaveLength(1));
    await go('B', shown('b'));
    await vi.waitFor(() => expect(document.querySelector('[data-control]')?.textContent).toBe('the other control'));
  });
});

describe('the Share button’s fallback', () => {
  for (const [how, broken] of Object.entries(LOADS))
    it(`${how}: no Share button on a page without its own share, it is said once, and the nav, the page and Settings work`, async () => {
      const ok = () => ShareBox({ isOpen: false, onClose: () => {} });
      shell = await renderShell(site({ shareFallback: broken.load(ok) as never }), '/one', shown('one'));
      if (broken.later) {
        await vi.waitFor(() => expect(document.querySelector('[data-share]')).not.toBeNull());
        expect(shareButton()).not.toBeNull();
        setTrip(1);
      }
      await vi.waitFor(() =>
        expect(said()).toEqual([['[shell] tool "probe": its shareFallback slot failed, and the frame goes on without it:', broken.message]]),
      );
      await vi.waitFor(() => expect(shareButton()).toBeNull());
      expect(document.querySelector('[data-share]')).toBeNull();
      expect(shown('one')()).toBe(true);
      await works();
    });

  it('that failed leaves the Share button to a page with its own share', async () => {
    shell = await renderShell(site({ shareFallback: gone('the share') }), '/one', shown('one'));
    await vi.waitFor(() => expect(shareButton()).toBeNull());
    const { usePageShare } = await import('@tpg-kit/solid');
    const shared = vi.fn();
    const dispose = solid.createRoot((d) => {
      usePageShare(shared);
      return d;
    });
    await vi.waitFor(() => expect(shareButton()).not.toBeNull());
    shareButton()?.click();
    expect(shared).toHaveBeenCalledTimes(1);
    dispose();
    await vi.waitFor(() => expect(shareButton()).toBeNull());
  });

  it('whose code failed to load is asked for again on the next page: the button is back, and Share opens it', async () => {
    let fails = true;
    const load = vi.fn(() => (fails ? gone('the share')() : lazily(ShareBox)())) as never;
    shell = await renderShell(site({ shareFallback: load }), '/one', shown('one'));
    await vi.waitFor(() => expect(shareButton()).toBeNull());
    expect(load).toHaveBeenCalledTimes(1);
    fails = false;
    await go('Two', shown('two'));
    await vi.waitFor(() => expect(shareButton()).not.toBeNull());
    expect(load).toHaveBeenCalledTimes(2);
    expect(shareOpen()).toBe(false);
    shareButton()?.click();
    await vi.waitFor(() => expect(shareOpen()).toBe(true));
    expect(said()).toHaveLength(1);
  });

  it('that fails while it is open closes, and stays closed when it is back on the next page', async () => {
    const broken = BROKEN['throws in a later update'];
    // Fine again once `trip` is back at 0, as a "later update" that stopped failing.
    const Share = (props: { isOpen: boolean; onClose: () => void }) => broken.component(() => ShareBox(props))(undefined as never);
    shell = await renderShell(site({ shareFallback: lazily(Share) }), '/one', shown('one'));
    await vi.waitFor(() => expect(shareButton()).not.toBeNull());
    shareButton()?.click();
    await vi.waitFor(() => expect(shareOpen()).toBe(true));
    setTrip(1);
    await vi.waitFor(() => expect(shareButton()).toBeNull());
    expect(document.querySelector('[data-share]')).toBeNull();
    setTrip(0);
    await go('Two', shown('two'));
    await vi.waitFor(() => expect(shareButton()).not.toBeNull());
    expect(shareOpen()).toBe(false);
  });

  it('that failed is no trouble across a standalone page: the nav is made again, and the fallback asked for again', async () => {
    let fails = true;
    const load = vi.fn(() => (fails ? gone('the share')() : lazily(ShareBox)())) as never;
    shell = await renderShell(site({ shareFallback: load }), '/one', shown('one'));
    await vi.waitFor(() => expect(shareButton()).toBeNull());
    window.history.pushState({}, '', '/board');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('board')()).toBe(true));
    expect(document.querySelector('nav')).toBeNull();
    fails = false;
    window.history.back();
    await vi.waitFor(() => expect(shown('one')()).toBe(true));
    await vi.waitFor(() => expect(shareButton()).not.toBeNull());
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('a user-menu status line', () => {
  const openMenu = async () => {
    (document.querySelector('[title="Player A"]') as HTMLElement).click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
  };
  /** The first tool's status line is the broken one; two more tools give a line and a link. */
  const withStatus = (status: () => Node) =>
    site({ userMenu: { status: status as never, links: [{ label: 'To two', path: '/two' }] } }, [
      {
        ...tool('third', 'b', [{ path: '/c', component: lazily(() => el('c')) }]),
        slots: { userMenu: { status: statusLine('the third tool’s line') as never } },
      },
    ]);

  for (const [how, broken] of Object.entries(BROKEN))
    it(`that ${how}: the menu has everything else, it is said once, and the nav, the page and Settings work`, async () => {
      localStorage.setItem('tpg_community_session', SESSION);
      shell = await renderShell(withStatus(broken.component(statusLine('the broken line')) as never), '/one', shown('one'));
      await openMenu();
      if (broken.later) {
        expect(statuses()).toEqual(['the broken line', 'the third tool’s line']);
        setTrip(1);
      }
      await vi.waitFor(() =>
        expect(said()).toEqual([['[shell] tool "probe": its userMenu.status slot failed, and the frame goes on without it:', broken.message]]),
      );
      expect(statuses()).toEqual(['the third tool’s line']);
      const m = menu() as HTMLElement;
      expect(m.textContent).toContain('Player A');
      expect(m.textContent).toContain('Your TPG servers');
      expect([...m.querySelectorAll('a')].map((a) => a.textContent?.trim())).toEqual(['To two']);
      expect(button('Sign out')).not.toBeNull();
      // The menu still closes, and the site works.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await vi.waitFor(() => expect(menu()).toBeNull());
      await works();
    });

  it('that failed is made again the next time the menu opens', async () => {
    localStorage.setItem('tpg_community_session', SESSION);
    let fails = true;
    const status = () => {
      if (fails) throw new Error('not this time');
      return statusLine('the line, back')();
    };
    shell = await renderShell(withStatus(status), '/one', shown('one'));
    await openMenu();
    await vi.waitFor(() => expect(said()).toHaveLength(1));
    expect(statuses()).toEqual(['the third tool’s line']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.waitFor(() => expect(menu()).toBeNull());
    fails = false;
    await openMenu();
    expect(statuses()).toEqual(['the line, back', 'the third tool’s line']);
    expect(said()).toHaveLength(1);
  });
});
