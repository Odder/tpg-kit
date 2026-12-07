// @tpg-kit/shell/gallery: the frame's gallery entries (D4), which tools/gallery renders, and the
// demo nav the gallery's site installs (DEMO_NAV, DEMO_TOOLS), which the Nav and UserChip entries show.
// A separate entry: `.` never imports this file (tools/gallery's no-ship test). The gallery's site is
// always on the mock backend (apps/gallery), so these states run against the installed site: the
// mock's cast, its servers and its sign-in (module-level state, which is why every state is a
// document of its own). Nothing here imports test code.
//
// At most three states a component, picked for looking the most different; each
// names the golden case it mirrors (the "mock:" one where both exist, since the site is the mock).
// The frame's components that read the router (Nav, UserChip, AuthCallback, ShortRedirect) run in a
// memory router of their own (createRouter over memoryHistory), as the golden cases mount them, so
// each reads the location its state names. The gallery mounts a state in a Solid root of its own, so
// that router isn't inside the page's (router 2 takes no router inside another), and the demo takes
// the clicks on its own links (OwnLinks, below): a page's routers all listen for link clicks on the
// document, and the first one mounted, the page's own, would take them. Every name is the mock's
// synthetic cast (player-a …) and servers (SERVER-A …), D24.
import { createRouter, memoryHistory, useLocation, useNavigate } from '@solidjs/router';
import type { CastKey } from '@tpg-kit/client/mock';
import type { GalleryEntry } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import type { JSX } from '@solidjs/web';
import { type Component, createSignal } from 'solid-js';
import { siteMockBackend } from './api/site-api';
import { handleCallback, isAuthenticated, logout, mockLogin } from './auth/community-auth';
import type { MockBackend } from './auth/mock-discord';
import { defineTool } from './define';
import { AuthCallback } from './frame/AuthCallback';
import { MockLoginForm } from './frame/MockLoginForm';
import { Nav } from './frame/Nav';
import { FrameError, PageError } from './frame/PageError';
import { AuthGate, RequireAuth } from './frame/RequireAuth';
import { ShortRedirect } from './frame/ShortRedirect';
import { StorageNotice } from './frame/StorageNotice';
import { UserChip } from './frame/UserChip';
import { SettingsModal } from './settings-modal/SettingsModal';
import { StorageTab } from './settings-modal/StorageTab';
import type { NavSection, ToolManifest, ToolRoute } from './types';

// ─── The demo nav: the gallery site's sections and placeholder pages ───
//
// Four sections, so the Nav shows what a site's nav can hold: sub-nav tabs with badges (a beta tool's
// "Beta", a route's own), a Classic menu with its tooltip, a page and a section only for signed-in
// users, a one-page section (no sub-nav row), and a link in the user chip's menu.

/** The tooltip of the demo's Classic menu. */
const CLASSIC_TITLE = 'The previous pages, kept as they were';

export const DEMO_NAV: NavSection[] = [
  {
    id: 'demo-analysis',
    label: 'Analysis',
    color: 'accent-blue',
    icon: 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z',
    defaultPath: '/demo/analysis/map',
    classicTitle: CLASSIC_TITLE,
  },
  {
    id: 'demo-data',
    label: 'Data',
    color: 'accent-green',
    icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
  },
  {
    id: 'demo-games',
    label: 'Games',
    color: 'accent-yellow',
    icon: 'M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2z',
  },
  {
    id: 'demo-host',
    label: 'Host',
    color: 'accent-red',
    icon: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
    requiresAuth: true,
  },
];

/** A demo page: its path, its label in the nav, and what else the route says. */
const page = (path: string, label: string, more: { badge?: string; requiresAuth?: boolean } = {}): ToolRoute => ({
  path,
  component: () => Promise.resolve({ default: DemoPage }),
  nav: more.badge === undefined ? { label } : { label, badge: more.badge },
  ...(more.requiresAuth === undefined ? {} : { requiresAuth: more.requiresAuth }),
});

export const DEMO_TOOLS: ToolManifest[] = [
  defineTool({
    id: 'demo-map',
    title: 'Map',
    description: 'A placeholder page of the demo nav.',
    section: 'demo-analysis',
    routes: [page('/demo/analysis/map', 'Map')],
    status: 'stable',
  }),
  defineTool({
    id: 'demo-photo',
    title: 'Photo',
    description: 'A placeholder page of the demo nav, as a beta tool (its nav entry says "Beta").',
    section: 'demo-analysis',
    routes: [page('/demo/analysis/photo', 'Photo')],
    status: 'beta',
  }),
  defineTool({
    id: 'demo-classic',
    title: 'Classic',
    description: 'Placeholder pages under the Classic menu of the demo nav.',
    section: 'demo-analysis',
    classic: true,
    routes: [page('/demo/classic/single', 'Single'), page('/demo/classic/multi', 'Multi'), page('/demo/classic/groups', 'Groups')],
    status: 'stable',
  }),
  defineTool({
    id: 'demo-data',
    title: 'Data',
    description: 'Placeholder pages of the demo nav: one for signed-in users, one with a badge of its own.',
    section: 'demo-data',
    routes: [
      page('/demo/data/editor', 'Editor'),
      page('/demo/data/mine', 'Mine', { requiresAuth: true }),
      page('/demo/data/shared', 'Shared', { badge: 'New' }),
    ],
    slots: { userMenu: { links: [{ label: 'My data', path: '/demo/data/mine' }] } },
    status: 'stable',
  }),
  defineTool({
    id: 'demo-games',
    title: 'Games',
    description: 'A one-page section of the demo nav.',
    section: 'demo-games',
    routes: [page('/demo/games', 'Overview')],
    status: 'stable',
  }),
  defineTool({
    id: 'demo-host',
    title: 'Host',
    description: 'A section of the demo nav for signed-in users only.',
    section: 'demo-host',
    requiresAuth: true,
    routes: [page('/demo/host/setup', 'Setup'), page('/demo/host/rounds', 'Rounds'), page('/demo/host/leaderboard', 'Leaderboard')],
    status: 'stable',
  }),
];

/** Every demo page's placeholder: its label (from where the router is), and the way back to the gallery. */
function DemoPage() {
  const location = useLocation();
  const label = () => DEMO_TOOLS.flatMap((t) => t.routes).find((r) => r.path === location.pathname)?.nav?.label ?? 'A demo page';
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-2">
        <h1 class="text-2xl font-semibold text-text-primary">{label()}</h1>
        <p class="text-sm text-text-secondary">A placeholder page, so the nav has something to show. The components are in the gallery.</p>
        <a href="/gallery" class="text-sm text-accent-blue hover:underline">
          Open the gallery
        </a>
      </div>
    </div>
  );
}

// ─── Waiting, and DOM events the way a person causes them ───

/** How long a state waits for what it shows before it fails. */
const WAIT_MS = 10_000;

/** Resolves once `ready()` holds, checked every 50 ms; rejects with `what` after WAIT_MS. */
function until(ready: () => boolean, what: string): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (ready()) resolve();
      else if (Date.now() - started > WAIT_MS) reject(new Error(`${what} within ${WAIT_MS / 1000} s`));
      else setTimeout(check, 50);
    };
    check();
  });
}

/** The first element `selector` finds (in the document by default: portals render into <body>). */
function find<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`the state has no ${selector}`);
  return el;
}

/** The first `selector` whose text is `text`, or null. */
const withText = (selector: string, text: string, root: ParentNode = document): HTMLElement | null =>
  [...root.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.trim() === text) ?? null;

/** Is `text` anywhere on the page (portals too)? */
const shows = (text: string) => document.body.textContent?.includes(text) ?? false;

/** Clicks the first `selector` whose text is `text`. */
function clickText(selector: string, text: string, root: ParentNode = document): void {
  const el = withText(selector, text, root);
  if (!el) throw new Error(`the state has no ${selector} saying “${text}”`);
  el.click();
}

/** Once every animation that ends has ended (a drawer sliding in), so the shot isn't caught midway. */
async function animationsDone(): Promise<void> {
  const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY);
  await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
}

// ─── The environment a state stubs: its own storage, the mock's sign-in ───

/** A Storage in memory: the document's own. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  const storage = {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
  return storage as Storage;
}

/**
 * Gives the document a localStorage and a sessionStorage of its own, in memory. An entry page's
 * iframes share the origin's storage, where one state's sign-in (the shell keeps the session there,
 * and adopts one another tab writes) or seeded keys would reach the states beside it, and the
 * viewer's browser would keep them.
 */
function ownStorage(): void {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    const own = memoryStorage();
    Object.defineProperty(window, name, { configurable: true, value: own });
    if (window[name] !== own) throw new Error(`the state couldn’t have a ${name} of its own`);
  }
}

/** The site's mock backend, loaded. */
async function mockBackend(): Promise<MockBackend> {
  const backend = await (siteMockBackend() ?? Promise.resolve(null));
  if (!backend) throw new Error('the gallery’s site isn’t on the mock backend, or the mock didn’t load');
  return backend;
}

/**
 * Signed out, in a storage of its own. Once the mock has loaded, the shell has signed in again any
 * session the origin's storage held (it does so as the mock loads); that one is dropped.
 */
async function signedOut(): Promise<void> {
  await mockBackend();
  ownStorage();
  logout();
}

/** Signs in as one of the mock's cast, as the mock login does (mockLogin), and waits until it has. */
async function signInAs(who: CastKey): Promise<void> {
  await signedOut();
  const { module } = await mockBackend();
  const u = module.CAST[who];
  mockLogin({ discord_id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar });
  await until(isAuthenticated, `the mock sign-in as ${who} didn’t take`);
}

/** Replaces the document's own localStorage with `entries` (synthetic keys and values only). */
function seedStorage(entries: Record<string, string>): void {
  ownStorage();
  for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
}

/** What navigator.storage.estimate() answers, or no navigator.storage at all (the golden cases' default). */
function stubEstimate(estimate: { usage: number; quota: number } | 'absent'): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: estimate === 'absent' ? undefined : { estimate: () => Promise.resolve(estimate) },
  });
}

/** `n` KB as the Storage tab counts it (2 bytes a character), as the golden cases write it. */
const KB = (n: number) => 'x'.repeat(n * 512);

/**
 * A storage across the shell's categories, as the golden cases seed it (settings.cases): synthetic
 * keys and values, the tracker's sheet a bare id where the cases have a sheet's address.
 */
const SEEDED: Record<string, string> = {
  tpg_leaderboards_mock: KB(6),
  tpg_community_mock: 'mock',
  tpg_closest_targets: '[{"lat":48.8584,"lng":2.2945}]',
  tpg_editor_files: KB(2),
  tpg_tracker_sheet_url: 'sheet-a1',
  'tpg_collapse_card-a': 'true',
  'tpg_lb_height_board-a': '320',
  tpg_map_theme_x: '{}',
  tpg_closest_players: '[{"discord_id":"player-a"}]',
  tpg_host_v2: '1',
  tpg_selection_board: '["a","b"]',
  zz_unknown_key: 'v',
};

// ─── Where the frame's components sit ───

/**
 * `frame` inside a memory router at `path` (as the golden cases mount the frame), with `page` under
 * it at every path: the demo's placeholder by default. The demo's links are that router's (OwnLinks).
 */
function routed(path: string, frame: () => JSX.Element, page: Component = DemoPage): JSX.Element {
  const Router = createRouter({ routes: [{ path: '*all', component: page }], history: memoryHistory(path) });
  return (
    <Router>
      {(props) => (
        <OwnLinks>
          {frame()}
          {props.children}
        </OwnLinks>
      )}
    </Router>
  );
}

/**
 * A demo's box (it lays nothing out itself), which takes the clicks on the demo's own links and
 * moves the demo's router. Every router on a page listens for link clicks on the document, and the
 * one mounted first hears a click first and takes it: in the gallery that's the page's own router,
 * which would leave the state for one of the site's pages. Taken here, the click's default is
 * prevented, which both routers leave alone. The click comes through Solid's delegation: after the
 * link's own handler (a menu that closes), and from what the demo portals out too.
 */
function OwnLinks(props: { children: JSX.Element }): JSX.Element {
  const navigate = useNavigate();
  const take = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
    const a = e.target instanceof Element ? e.target.closest('a') : null;
    if (!a?.getAttribute('href') || a.target || a.hasAttribute('download')) return;
    const to = new URL(a.href, document.baseURI);
    if (to.origin !== window.location.origin) return;
    e.preventDefault();
    navigate(to.pathname + to.search + to.hash, { replace: a.hasAttribute('replace'), scroll: !a.hasAttribute('noscroll') });
  };
  return (
    <div class="contents" onClick={take}>
      {props.children}
    </div>
  );
}

/** No frame, or no page, where a state shows only the other. */
const Nothing = () => null;

/** The user chip where the nav has it, at the right of a bar, with room below for its menu. */
const ChipBar = () => (
  <div class="min-h-[36rem]">
    <div class="flex items-center justify-end rounded-lg border border-white/10 bg-bg-secondary px-3 py-2">
      <UserChip />
    </div>
  </div>
);

/** What a gate guards: the page a signed-in user sees. */
const Guarded = () => (
  <div class="rounded-lg border border-white/10 bg-bg-secondary p-4">
    <h2 class="text-sm font-semibold text-text-primary">The page</h2>
    <p class="mt-1 text-xs text-text-secondary">What a signed-in user sees behind the gate.</p>
  </div>
);

/** A card on an open page, with one section behind an inline gate. */
const GatedCard = (props: { children: JSX.Element }) => (
  <div class="max-w-md rounded-lg border border-white/10 bg-bg-secondary p-4 space-y-3">
    <h2 class="text-sm font-semibold text-text-primary">Publish</h2>
    {props.children}
  </div>
);

/** The Settings modal, open; the button behind it opens it again once it's closed. */
function SettingsState() {
  const [open, setOpen] = createSignal(true);
  return (
    <>
      <div class="p-6">
        <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(true)}>
          Open the settings again
        </Button>
      </div>
      <SettingsModal isOpen={open()} onClose={() => setOpen(false)} />
    </>
  );
}

/** The Settings modal's tab called `label`, clicked. */
async function openTab(label: string): Promise<void> {
  await until(() => withText('button', label) !== null, `the Settings modal has no “${label}” tab`);
  clickText('button', label);
}

/** The Storage tab as wide as the modal holds it. */
const StorageBox = () => (
  <div class="max-w-lg">
    <StorageTab />
  </div>
);

export const gallery: GalleryEntry[] = [
  {
    id: 'shell/mock-login-form',
    title: 'MockLoginForm',
    covers: ['MockLoginForm'],
    notes: 'The mock sign-in: pick one of the mock’s synthetic cast, or make a new account. Only a site on the mock backend shows it.',
    frame: 'block',
    states: [
      {
        id: 'cast-picker',
        title: 'the cast picker',
        golden: 'mock: RequireAuth signed out, inline',
        // A pick signs in, which the shell keeps in localStorage: this document's own, not the origin's.
        setup: ownStorage,
        render: () => (
          <div class="max-w-md">
            <MockLoginForm />
          </div>
        ),
        // The cast arrives when the mock backend has loaded (the shell loads it on demand).
        play: (root) => until(() => root.querySelector('button[type="button"]') !== null, 'the mock’s cast didn’t load'),
      },
    ],
  },
  {
    id: 'shell/nav',
    title: 'Nav',
    covers: ['Nav'],
    notes:
      'The site’s nav, built from the installed site: here the gallery’s demo sections and pages (DEMO_NAV, DEMO_TOOLS from this entry point). The sections on a desktop, a menu and a drawer on a phone.',
    frame: 'overlay',
    states: [
      {
        id: 'signed-out',
        title: 'signed out, on a page with sub-nav tabs and badges',
        golden: 'mock: Nav signed out, desktop',
        setup: signedOut,
        render: () => routed('/demo/analysis/map', () => <Nav />),
      },
      {
        id: 'classic-menu',
        title: 'signed in, on a classic page, the Classic menu open',
        golden: 'Nav: the Classic menu',
        widths: ['desktop'],
        setup: () => signInAs('owner'),
        render: () => routed('/demo/classic/multi', () => <Nav />),
        play: async () => {
          find(`button[title="${CLASSIC_TITLE}"]`).click();
          await until(() => shows('The previous pages, kept as they were.'), 'the Classic menu didn’t open');
        },
      },
      {
        id: 'drawer',
        title: 'the drawer on a phone, signed in',
        golden: 'Nav: the drawer, signed in',
        widths: ['phone'],
        setup: () => signInAs('owner'),
        render: () => routed('/demo/data/mine', () => <Nav />),
        play: async () => {
          find('button[title="Menu"]').click();
          await until(() => withText('button', 'Sign out') !== null, 'the drawer didn’t open');
          await animationsDone();
        },
      },
    ],
  },
  {
    id: 'shell/user-chip',
    title: 'UserChip',
    covers: ['UserChip'],
    notes:
      'Who’s signed in, in the nav, with a menu: the servers you’re in, what the tools add (the demo’s “My data”), and Sign out. Signed out on the mock, it opens the mock login.',
    frame: 'block',
    states: [
      {
        id: 'signed-out',
        title: 'signed out: the mock login open',
        golden: 'mock: UserChip signed out',
        setup: signedOut,
        render: () => routed('/demo/games', ChipBar, Nothing),
        play: async (root) => {
          find('button[title="Sign in (mock backend)"]', root).click();
          await until(() => root.querySelectorAll('button[type="button"]').length > 0, 'the mock’s cast didn’t load');
        },
      },
      {
        id: 'one-server',
        title: 'signed in, in one server, the menu open',
        golden: 'UserChip: signed in, in one server',
        setup: () => signInAs('member'),
        render: () => routed('/demo/games', ChipBar, Nothing),
        play: async (root) => {
          find('button', root).click();
          await until(() => withText('span', 'SERVER-A', root) !== null, 'the menu didn’t list the server');
        },
      },
      {
        id: 'no-servers-scope',
        title: 'signed in without the servers scope: reconnect',
        golden: 'UserChip: signed in without the servers scope',
        setup: () => signInAs('noScope'),
        render: () => routed('/demo/games', ChipBar, Nothing),
        play: async (root) => {
          find('button', root).click();
          await until(() => withText('button', 'Reconnect Discord', root) !== null, 'the menu didn’t ask to reconnect');
        },
      },
    ],
  },
  {
    id: 'shell/require-auth',
    title: 'RequireAuth and AuthGate',
    covers: ['RequireAuth', 'AuthGate'],
    notes:
      'RequireAuth shows its page to a signed-in user and AuthGate to anyone else: a whole page, or inline in a card. On the mock the Discord button is off and the mock login takes its place.',
    frame: 'block',
    states: [
      {
        id: 'signed-out-page',
        title: 'RequireAuth: signed out, a page',
        golden: 'mock: RequireAuth signed out, a page',
        setup: signedOut,
        render: () => (
          <RequireAuth>
            <Guarded />
          </RequireAuth>
        ),
      },
      {
        id: 'inline-own-words',
        title: 'AuthGate: inline, in its own words (RequireAuth, signed out)',
        golden: 'RequireAuth: signed out, inline, with its own words',
        setup: signedOut,
        render: () => (
          <GatedCard>
            <RequireAuth variant="inline" title="Sign in to publish" description="Publishing needs your Discord account.">
              <Guarded />
            </RequireAuth>
          </GatedCard>
        ),
      },
      {
        id: 'signed-in',
        title: 'RequireAuth: signed in, its page',
        golden: 'RequireAuth: signed in',
        setup: () => signInAs('owner'),
        render: () => (
          <RequireAuth>
            <Guarded />
          </RequireAuth>
        ),
      },
      {
        id: 'sign-in-failed',
        title: 'RequireAuth: the sign-in failed (inline)',
        golden: 'RequireAuth: the sign-in failed',
        // A return from Discord with no sign-in started: the store's error, under the gate.
        setup: async () => {
          await signedOut();
          await handleCallback('code-1', 'state-1');
        },
        render: () => (
          <GatedCard>
            <RequireAuth variant="inline">
              <Guarded />
            </RequireAuth>
          </GatedCard>
        ),
      },
      {
        id: 'reconnect',
        title: 'AuthGate: reconnect, a page',
        golden: 'mock: AuthGate reconnect',
        setup: signedOut,
        render: () => <AuthGate variant="page" reconnect />,
      },
    ],
  },
  {
    id: 'shell/auth-callback',
    title: 'AuthCallback',
    covers: ['AuthCallback'],
    notes:
      'The sign-in’s return from Discord (/auth/callback): it finishes the sign-in and goes back where it started, or says why it couldn’t. It reads the page’s own query string.',
    frame: 'block',
    states: [
      {
        id: 'signing-in',
        title: 'no parameters: signing you in',
        golden: 'AuthCallback: no parameters',
        setup: signedOut,
        // In the router's root, so it stays on screen after it has sent the router home.
        render: () => (
          <div class="h-64">
            {routed(
              '/auth/callback',
              () => (
                <AuthCallback />
              ),
              Nothing,
            )}
          </div>
        ),
      },
      {
        id: 'state-mismatch',
        title: 'the state doesn’t match: the sign-in failed',
        golden: 'AuthCallback: the state doesn’t match; Try again',
        setup: async () => {
          await signedOut();
          sessionStorage.setItem('tpg_pkce_state', 'state-1');
          sessionStorage.setItem('tpg_pkce_verifier', 'verifier-1');
          history.replaceState(history.state, '', `${location.pathname}?code=code-1&state=state-2`);
        },
        render: () => (
          <div class="h-64">
            {routed(
              '/auth/callback',
              () => (
                <AuthCallback />
              ),
              Nothing,
            )}
          </div>
        ),
        play: () => until(() => shows('Sign-in failed'), 'the sign-in didn’t fail'),
      },
    ],
  },
  {
    id: 'shell/storage-notice',
    title: 'StorageNotice',
    covers: ['StorageNotice'],
    notes:
      'The frame’s notice that the browser’s storage refused a call: under the nav, once a session, until it’s put away. “Check storage” opens the Settings modal on its Storage tab.',
    frame: 'block',
    states: [
      {
        id: 'shown',
        title: 'the storage failed',
        golden: 'StorageNotice: Check storage, then Dismiss',
        render: () => <StorageNotice onCheck={() => {}} onDismiss={() => {}} />,
      },
    ],
  },
  {
    id: 'shell/page-error',
    title: 'PageError',
    covers: ['PageError'],
    notes:
      'What the page’s area shows once a page has thrown with nothing of its own to catch it: the frame’s last line of defence, under a nav that goes on working. “Try again” runs what failed once more; the error’s message is under Details.',
    frame: 'block',
    states: [
      {
        id: 'shown',
        title: 'the page threw',
        golden: 'PageError: Details, Try again, then Reload',
        render: () => <PageError error={new TypeError("Cannot read properties of undefined (reading 'name')")} onRetry={() => {}} onReload={() => {}} />,
      },
      {
        id: 'long',
        title: 'a long message, opened',
        render: () => (
          <PageError
            error={
              new Error(
                'Failed to fetch dynamically imported module: https://site.example.invalid/assets/SeasonExplorerPage-0a1b2c3d.js, after a new version of the site went out while this tab was open',
              )
            }
            onRetry={() => {}}
            onReload={() => {}}
          />
        ),
        play: (root) => {
          const details = root.querySelector('details');
          if (details) details.open = true;
        },
      },
    ],
  },
  {
    id: 'shell/frame-error',
    title: 'FrameError',
    covers: ['FrameError'],
    notes:
      'What the whole site shows once something outside the page’s area has thrown with nothing to catch it (the nav, the user menu, the Settings modal): the frame’s last boundary, in place of the nav and the page. There is nothing to try again, so it has “Reload” only; the error’s message is under Details.',
    frame: 'block',
    states: [
      {
        id: 'shown',
        title: 'the frame threw',
        golden: 'FrameError: Details, then Reload',
        render: () => <FrameError error={new TypeError('currentUser(...).username.charAt is not a function')} onReload={() => {}} />,
      },
    ],
  },
  {
    id: 'shell/short-redirect',
    title: 'ShortRedirect',
    covers: ['ShortRedirect'],
    notes:
      'A short link (/s/:code): it sends the browser to the site’s Worker, which redirects (on a mock site, where the mock’s fake Worker points). Only a link without a code stays on screen, so that’s the state shown.',
    frame: 'block',
    states: [
      {
        id: 'no-code',
        title: 'no code',
        golden: 'ShortRedirect: no code',
        render: () => <div class="h-64">{routed('/s', Nothing, ShortRedirect)}</div>,
      },
    ],
  },
  {
    id: 'shell/settings-modal',
    title: 'SettingsModal',
    covers: ['SettingsModal'],
    notes: 'The Settings the nav opens: general settings, the map’s styling and the browser’s storage. A bottom sheet on a phone.',
    frame: 'overlay',
    states: [
      {
        id: 'general',
        title: 'open: the General tab',
        golden: 'frame: closed, opened, the tabs, closed by the button',
        setup: ownStorage,
        render: () => <SettingsState />,
        play: animationsDone,
      },
      {
        id: 'styling',
        title: 'the Styling tab: every row',
        golden: 'styling: every row, then reset',
        setup: ownStorage,
        render: () => <SettingsState />,
        play: async () => {
          await openTab('Styling');
          await animationsDone();
        },
      },
      {
        id: 'storage',
        title: 'the Storage tab, seeded, with the estimate',
        golden: 'storage: in the modal, phone width',
        setup: () => {
          seedStorage(SEEDED);
          stubEstimate({ usage: 10_000, quota: 20_000 });
        },
        render: () => <SettingsState />,
        play: async () => {
          await openTab('Storage');
          await until(() => shows('Competitions and caches live in IndexedDB'), 'the Storage tab didn’t show the estimate');
          await animationsDone();
        },
      },
    ],
  },
  {
    id: 'shell/storage-tab',
    title: 'StorageTab',
    covers: ['StorageTab'],
    notes: 'What the site keeps in this browser, by category, with what each holds and what’s safe to clear. The bar turns orange, then red, as it fills.',
    frame: 'block',
    states: [
      {
        id: 'nothing-stored',
        title: 'nothing stored',
        golden: 'storage: nothing stored',
        setup: () => {
          seedStorage({});
          stubEstimate('absent');
        },
        render: () => <StorageBox />,
        play: () => until(() => shows('No stored data found.'), 'the tab found stored data'),
      },
      {
        id: 'seeded',
        title: 'seeded, the estimate present, the biggest group open',
        golden: 'storage: seeded, the estimate present',
        setup: () => {
          seedStorage(SEEDED);
          stubEstimate({ usage: 3_456_789, quota: 1_234_567_890 });
        },
        render: () => <StorageBox />,
        play: async (root) => {
          await until(() => shows('Competitions and caches live in IndexedDB'), 'the estimate didn’t show');
          find('button[title="Show individual keys"]', root).click();
          await until(() => root.querySelector('button[title="Remove this key"]') !== null, 'the group didn’t open');
        },
      },
      {
        id: 'full',
        title: 'full (red)',
        golden: 'storage: full (red), cleared',
        setup: () => {
          seedStorage({ tpg_editor_files: KB(4700) });
          stubEstimate('absent');
        },
        render: () => <StorageBox />,
        play: (root) => until(() => root.querySelector('.bg-accent-red') !== null, 'the bar didn’t turn red'),
      },
    ],
  },
];
