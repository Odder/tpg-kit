// The frame's equivalence cases (D44): the nav, the user chip, the sign-in gate, the sign-in's return
// and the short links, which frame.equivalence.test.tsx and frame.mock.equivalence.test.tsx play. A
// case uses only the Kit, DOM events and the platform the stores read.
//
// The stores are real: the shell's ./auth on an installed site. A case gets its state
// the way a person does: signed out at the start (every case signs out first), signed in through the
// sign-in's return (handleCallback over a fake Discord: the platform's fetch, which a case scripts),
// authenticating while that fake holds its answer back, in error when the return fails. Both sides
// read one jsdom page: the fake fetch, and `location` with assign and replace logged (the sign-in's
// trip to Discord, the short link's redirect), are put in place for each case and taken out after.
//
// Two groups: the Worker cases on a Worker site, the mock cases on a mock site, where the user chip and
// the drawer show the mock login (D47; on a Worker site it never shows, D52).
//
// Everything is synthetic (D24): player-a and player-b with short ids, the servers of
// frame.stubs.test-utils.tsx, example.invalid. Date is frozen at CLOCK by each side's test file.
import { createRouter, memoryHistory, type RouteDefinition, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import type { Component } from 'solid-js';
import { setViewport } from '../../../../tooling/vitest/jsdom.test-utils';
import { $, $$, type Case, click, key, type Log, mousedown, play, type Run } from '../equiv.test-utils';

/** Where Date stands in every case (the mock's epoch, 2030-03-14T12:00:00Z). */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

export type BackupStatus = 'idle' | 'syncing' | 'ok' | 'error';

export interface RequireAuthProps {
  children: JSX.Element;
  variant?: 'page' | 'inline';
  title?: string;
  description?: string;
  needsServers?: boolean;
}

export interface AuthGateProps {
  variant: 'page' | 'inline';
  title?: string;
  description?: string;
  reconnect?: boolean;
}

/** One side: its components, its sign-in store, its page share and the host's backup status. */
export interface Kit {
  Nav: Component;
  UserChip: Component;
  RequireAuth: Component<RequireAuthProps>;
  AuthGate: Component<AuthGateProps>;
  AuthCallback: Component;
  ShortRedirect: Component;
  StorageNotice: Component<{ onCheck: () => void; onDismiss: () => void }>;
  PageError: Component<{ error: unknown; onRetry: () => void; onReload: () => void }>;
  FrameError: Component<{ error: unknown; onReload: () => void }>;
  usePageShare(fn: () => void): void;
  auth: {
    authState(): string;
    handleCallback(code: string, state: string): Promise<unknown>;
    logout(): void;
  };
  backup: { setStatus(status: BackupStatus): void; setAt(ms: number | null): void };
}

export interface FrameCase extends Case {
  group: 'worker' | 'mock';
  /** Runs after the case signed out and before it mounts: a sign-in, say. */
  prepare?: (kit: Kit) => Promise<void>;
  /** The page's URL while the case runs (the sign-in's return reads it); default `/`. */
  url?: string;
}

// ─── the platform: Discord's answers, the page's location ───

const DISCORD = 'https://discord.com/api';

interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}
const PLAYER_A: DiscordUser = { id: '42', username: 'player-a', global_name: 'Player A', avatar: null };
const PLAYER_B: DiscordUser = { id: '43', username: 'player-b', global_name: null, avatar: 'a1b2c3' };

/** The user's servers, as Discord answers /users/@me/guilds: theirs, or a 403 (no `guilds` scope), or a 500. */
type Guilds = { id: string; name: string; icon: null }[] | 403 | 500;
const GUILDS = {
  one: [
    { id: 'guild-a', name: 'Server A', icon: null },
    { id: 'guild-x', name: 'Elsewhere', icon: null },
  ],
  two: [
    { id: 'guild-b', name: 'Server B', icon: null },
    { id: 'guild-a', name: 'Server A', icon: null },
  ],
  none: [{ id: 'guild-x', name: 'Elsewhere', icon: null }],
} satisfies Record<string, Guilds>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The fake Discord, and where the current case logs. */
const net = {
  log: null as Log | null,
  user: PLAYER_A,
  guilds: GUILDS.one as Guilds,
  token: null as null | { status: number; text: string },
  /** Answers held back until release(). */
  held: null as null | (() => void)[],
  hold() {
    this.held = [];
  },
  release() {
    const waiting = this.held ?? [];
    this.held = null;
    for (const go of waiting) go();
  },
  /** Who waits for the next location.assign (the sign-in hashes its PKCE verifier first, off the main thread). */
  assigned: [] as (() => void)[],
};

/** Resolves once the page was sent somewhere (location.assign). */
const assigned = () => new Promise<void>((resolve) => net.assigned.push(resolve));

function answer(url: string): Response {
  if (url === `${DISCORD}/oauth2/token`) {
    if (net.token) return new Response(net.token.text, { status: net.token.status });
    return json({ access_token: 'token-a', token_type: 'Bearer', expires_in: 604800, refresh_token: 'refresh-a', scope: 'identify guilds' });
  }
  if (url === `${DISCORD}/users/@me`) return json(net.user);
  if (url === `${DISCORD}/users/@me/guilds`) return typeof net.guilds === 'number' ? json({ message: 'no' }, net.guilds) : json(net.guilds);
  return new Response('', { status: 503 });
}

const fakeFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  net.log?.(`fetch ${init?.method ?? 'GET'} ${url}`);
  if (!net.held) return Promise.resolve(answer(url));
  return new Promise((resolve) => net.held?.push(() => resolve(answer(url))));
};

/** Where the browser was sent, with the sign-in's random PKCE values blanked. */
function sentTo(url: string): string {
  const u = new URL(url);
  for (const k of ['state', 'code_challenge']) if (u.searchParams.has(k)) u.searchParams.set(k, '(random)');
  const back = sessionStorage.getItem('tpg_auth_return_to');
  return `${u.toString()}${back === null ? '' : ` (returning to ${back})`}`;
}

/** Put the fake fetch, a logging location and a console.warn that logs in place; returns what puts them back. */
function platform(): () => void {
  const fetchWas = globalThis.fetch;
  const locationWas = Object.getOwnPropertyDescriptor(globalThis, 'location') as PropertyDescriptor;
  const warnWas = console.warn;
  const real = window.location;
  const fakeLocation = {
    get href() {
      return real.href;
    },
    get origin() {
      return real.origin;
    },
    get pathname() {
      return real.pathname;
    },
    get search() {
      return real.search;
    },
    get hash() {
      return real.hash;
    },
    assign: (url: string) => {
      net.log?.(`location.assign ${sentTo(url)}`);
      for (const go of net.assigned.splice(0)) go();
    },
    replace: (url: string) => net.log?.(`location.replace ${url}`),
  };
  globalThis.fetch = fakeFetch as typeof fetch;
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => fakeLocation });
  console.warn = (...args: unknown[]) => net.log?.(`warn ${args.map(String).join(' ')}`);
  return () => {
    globalThis.fetch = fetchWas;
    Object.defineProperty(globalThis, 'location', locationWas);
    console.warn = warnWas;
  };
}

Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });

// ─── sign-in, the way a person gets there ───

/** Signed in through the sign-in's return: Discord's answers are the case's (the user, their servers). */
async function signIn(kit: Kit, user: DiscordUser = PLAYER_A, guilds: Guilds = GUILDS.one): Promise<void> {
  net.user = user;
  net.guilds = guilds;
  sessionStorage.setItem('tpg_pkce_state', 'state-1');
  sessionStorage.setItem('tpg_pkce_verifier', 'verifier-1');
  await kit.auth.handleCallback('code-1', 'state-1');
  if (kit.auth.authState() !== 'authenticated') throw new Error(`the sign-in didn't take: ${kit.auth.authState()}`);
}

/** A step: the sign-in's return starts, with Discord holding its answers back (authenticating). */
const startSlowSignIn = (kit: Kit) => ({
  name: 'the sign-in returns, Discord is slow',
  act: () => {
    net.hold();
    sessionStorage.setItem('tpg_pkce_state', 'state-1');
    sessionStorage.setItem('tpg_pkce_verifier', 'verifier-1');
    void kit.auth.handleCallback('code-1', 'state-1');
  },
});
const discordAnswers = { name: 'Discord answers', act: () => net.release() };

// ─── the page ───

/** Where the router is: the last case's location, set by <Where/> inside its router. */
let here: (() => string) | null = null;
function Where() {
  const l = useLocation();
  here = () => `${l.pathname}${l.search}`;
  return null;
}
const where = { name: 'where the router went', act: (log: Log) => log(`at ${here?.() ?? '?'}`) };

/** A page that says where it is. */
function Page() {
  const l = useLocation();
  return <p data-page="">{l.pathname}</p>;
}

/**
 * Render inside a router of its own, on a memory history that starts at `path`: the frame's own
 * `root` as the router's layout, and the pages (route definitions) under it.
 */
function routed(path: string, root: () => JSX.Element, pages: RouteDefinition[] = [{ path: '*all', component: Page }]) {
  return () => {
    const Router = createRouter({ routes: pages, history: memoryHistory(path) });
    return (
      <Router>
        {(p) => (
          <>
            <Where />
            {root()}
            {p.children}
          </>
        )}
      </Router>
    );
  };
}

const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const button = (text: string) => byText('button', text);
const titled = (title: string) => $(`[title="${title}"]`);
const step = (name: string, act: (log: Log) => void | Promise<void>) => ({ name, act });
/** A step that sends the browser to Discord: done once it has (login() hashes first). */
const toDiscord = (name: string, act: () => void) =>
  step(name, async () => {
    const sent = assigned();
    act();
    await sent;
  });

/** Every case, for one side. */
export function cases(k: Kit): FrameCase[] {
  const out: FrameCase[] = [];
  const add = (c: FrameCase) => out.push(c);
  const signedIn = (user?: DiscordUser, guilds?: Guilds) => (kit: Kit) => signIn(kit, user, guilds);
  const navAt = (path: string) => (log: Log) => {
    net.log = log;
    return routed(path, () => <k.Nav />)();
  };

  // ─── Nav: every section's page, signed out and in, on a desktop ───

  const pages = [
    '/analysis/proximity',
    '/analysis/pinpoint',
    '/closest/multi',
    '/csv/editor',
    '/csv/mine',
    '/csv/community/7',
    '/tracker/settings',
    '/games',
    '/host/setup',
    '/elsewhere',
  ];
  for (const path of pages) add({ group: 'worker', id: `Nav: signed out, desktop, at ${path}`, view: navAt(path) });
  for (const path of ['/analysis/proximity', '/csv/mine', '/tracker/explore', '/games', '/host/round', '/host/configurations'])
    add({ group: 'worker', id: `Nav: signed in, desktop, at ${path}`, prepare: signedIn(), view: navAt(path) });

  add({
    group: 'worker',
    id: 'Nav: a section link goes to its default page',
    view: navAt('/games'),
    steps: [
      step('Tracker', () => click(byText('a', 'Tracker'))),
      where,
      step('Analysis', () => click(byText('a', 'Analysis'))),
      where,
      step('CSV', () => click(byText('a', 'CSV'))),
      where,
    ],
  });
  add({
    group: 'worker',
    id: 'Nav: the sub-nav tabs and their badges',
    view: navAt('/analysis/proximity'),
    steps: [step('Pinpoint', () => click(byText('a', 'PinpointBeta'))), where, step('Proximity', () => click(byText('a', 'Proximity'))), where],
  });
  add({
    group: 'worker',
    id: 'Nav: the Classic menu',
    view: navAt('/analysis/proximity'),
    steps: [
      step('open it', () => click(button('Classic'))),
      step('Escape', () => void key(document.body, 'Escape')),
      step('open it again', () => click(button('Classic'))),
      step('press outside', () => void mousedown($('[data-page]'))),
      step('open it a third time', () => click(button('Classic'))),
      step('press inside', () => void mousedown(byText('a', 'Closest · Group'))),
      step('Midpoint · Egg', () => click(byText('a', 'Midpoint · Egg'))),
      where,
      step('open it on a classic page', () => click(button('Classic · Midpoint · Egg'))),
      step('Closest · Single', () => click(byText('a', 'Closest · Single'))),
      where,
    ],
  });
  add({
    group: 'worker',
    id: 'Nav: Share without a page of its own opens the fallback',
    view: navAt('/analysis/proximity'),
    steps: [step('Share', () => click(titled('Share current view'))), step('close it', () => click(button('Close share')))],
  });
  add({
    group: 'worker',
    id: 'Nav: Share on a page with its own share',
    view: (log) => {
      net.log = log;
      const SharingPage = () => {
        k.usePageShare(() => log('the page shares'));
        return <p data-page="">sharing</p>;
      };
      return routed('/analysis/proximity', () => <k.Nav />, [
        { path: '/analysis/proximity', component: SharingPage },
        { path: '*all', component: Page },
      ])();
    },
    steps: [
      step('Share', () => click(titled('Share current view'))),
      step('leave the page', () => click(byText('a', 'CSV'))),
      step('Share again', () => click(titled('Share current view'))),
      step('close it', () => click(button('Close share'))),
    ],
  });
  add({
    group: 'worker',
    id: 'Nav: Settings',
    view: navAt('/tracker/settings'),
    steps: [step('Settings', () => click(titled('Settings'))), step('close it', () => click(button('Close settings')))],
  });
  add({
    group: 'worker',
    id: 'Nav: signing in and out while it shows',
    view: navAt('/host/setup'),
    steps: [step('signed in', () => signIn(k)), step('signed out', () => k.auth.logout())],
  });

  // ─── Nav on a phone ───

  for (const path of ['/analysis/proximity', '/closest/single', '/games', '/elsewhere'])
    add({ group: 'worker', id: `Nav: signed out, phone, at ${path}`, viewport: 'phone', view: navAt(path) });
  add({
    group: 'worker',
    id: 'Nav: the drawer, signed out',
    viewport: 'phone',
    view: navAt('/csv/editor'),
    steps: [
      step('Menu', () => click(titled('Menu'))),
      step('Escape', () => void key(document.body, 'Escape')),
      step('Menu again', () => click(titled('Menu'))),
      step('the backdrop', () => click($('.backdrop-blur-sm'))),
      step('Menu a third time', () => click(titled('Menu'))),
      step('Connections', () => click(byText('a', 'Connections'))),
      where,
      step('Menu, then Classic Midpoint · Cities', () => click(titled('Menu'))),
      step('Midpoint · Cities', () => click(byText('a', 'Midpoint · Cities'))),
      where,
      step('Menu, then Settings', () => click(titled('Menu'))),
      step('Settings', () => click(button('Settings'))),
      step('close it', () => click(button('Close settings'))),
      step('Menu, then Sign in', () => click(titled('Menu'))),
      toDiscord('Sign in with Discord', () => click(button('Sign in with Discord'))),
    ],
  });
  add({
    group: 'worker',
    id: 'Nav: the drawer, signed in',
    viewport: 'phone',
    prepare: signedIn(),
    view: navAt('/host/submissions'),
    steps: [
      step('Menu', () => click(titled('Menu'))),
      step('Menu closes it', () => click(titled('Menu'))),
      step('Menu again', () => click(titled('Menu'))),
      step('Sign out', () => click(button('Sign out'))),
    ],
  });
  add({
    group: 'worker',
    id: 'Nav: the drawer, signed in with no display name',
    viewport: 'phone',
    prepare: signedIn(PLAYER_B),
    view: navAt('/games'),
    steps: [step('Menu', () => click(titled('Menu')))],
  });
  add({
    group: 'worker',
    id: 'Nav: from a phone to a desktop and back',
    viewport: 'phone',
    prepare: signedIn(),
    view: navAt('/tracker/aliases'),
    steps: [step('Menu', () => click(titled('Menu'))), step('a desktop', () => setViewport('desktop')), step('a phone', () => setViewport('phone'))],
  });

  // ─── UserChip ───

  const chip = (log: Log) => {
    net.log = log;
    return routed('/games', () => <k.UserChip />)();
  };
  const open = (title: string) => step('open the menu', () => click(titled(title)));
  add({ group: 'worker', id: 'UserChip: signed out', view: chip, steps: [toDiscord('Sign in', () => click(titled('Sign in with Discord')))] });
  add({ group: 'worker', id: 'UserChip: signed out, phone', viewport: 'phone', view: chip });
  add({
    group: 'worker',
    id: 'UserChip: signed in, in one server',
    prepare: signedIn(),
    view: chip,
    steps: [
      open('Player A'),
      step('Escape', () => void key(document.body, 'Escape')),
      open('Player A'),
      step('press inside', () => void mousedown(byText('span', 'SERVER-A'))),
      step('press outside', () => void mousedown($('[data-page]'))),
      open('Player A'),
      step('the chip closes it', () => click(titled('Player A'))),
    ],
  });
  add({
    group: 'worker',
    id: 'UserChip: signed in with an avatar and no display name',
    prepare: signedIn(PLAYER_B, GUILDS.two),
    view: chip,
    steps: [open('player-b')],
  });
  add({ group: 'worker', id: 'UserChip: signed in, in no TPG server', prepare: signedIn(PLAYER_A, GUILDS.none), view: chip, steps: [open('Player A')] });
  add({ group: 'worker', id: 'UserChip: signed in, the servers unreadable', prepare: signedIn(PLAYER_A, 500), view: chip, steps: [open('Player A')] });
  add({
    group: 'worker',
    id: 'UserChip: signed in without the servers scope',
    prepare: signedIn(PLAYER_A, 403),
    view: chip,
    steps: [open('Player A'), toDiscord('Reconnect Discord', () => click(button('Reconnect Discord')))],
  });
  add({
    group: 'worker',
    id: 'UserChip: refreshing the servers',
    prepare: signedIn(),
    view: chip,
    steps: [
      open('Player A'),
      step('Discord is slow; Refresh', () => {
        net.hold();
        net.guilds = GUILDS.two;
        click(button('Refresh'));
      }),
      discordAnswers,
      step('Refresh, and the scope is gone', () => {
        net.guilds = 403;
        click(button('Refresh'));
      }),
    ],
  });
  add({
    group: 'worker',
    id: 'UserChip: the host’s backup line',
    prepare: signedIn(),
    view: chip,
    steps: [
      open('Player A'),
      step('syncing', () => k.backup.setStatus('syncing')),
      step('failing', () => k.backup.setStatus('error')),
      step('up to date', () => k.backup.setStatus('ok')),
      step('half a minute ago', () => k.backup.setAt(CLOCK - 30_000)),
      step('five minutes ago', () => k.backup.setAt(CLOCK - 5 * 60_000)),
      step('three hours ago', () => k.backup.setAt(CLOCK - 3 * 3_600_000)),
      step('two days ago', () => k.backup.setAt(CLOCK - 2 * 86_400_000)),
      step('idle again', () => k.backup.setStatus('idle')),
    ],
  });
  add({
    group: 'worker',
    id: 'UserChip: My CSV and Sign out',
    prepare: signedIn(),
    view: chip,
    steps: [open('Player A'), step('My CSV', () => click(byText('a', 'My CSV'))), where, open('Player A'), step('Sign out', () => click(button('Sign out')))],
  });

  // ─── RequireAuth and AuthGate ───

  const gate = (view: () => JSX.Element) => (log: Log) => {
    net.log = log;
    return routed('/csv/mine', view)();
  };
  const secret = () => <p data-secret="">the page</p>;
  add({
    group: 'worker',
    id: 'RequireAuth: signed out, a page',
    view: gate(() => <k.RequireAuth>{secret()}</k.RequireAuth>),
    steps: [toDiscord('Continue with Discord', () => click(button('Continue with Discord')))],
  });
  add({
    group: 'worker',
    id: 'RequireAuth: signed out, inline, with its own words',
    view: gate(() => (
      <k.RequireAuth variant="inline" title="Sign in to publish" description="Publishing needs your Discord account.">
        {secret()}
      </k.RequireAuth>
    )),
  });
  add({ group: 'worker', id: 'RequireAuth: signed in', prepare: signedIn(), view: gate(() => <k.RequireAuth>{secret()}</k.RequireAuth>) });
  add({
    group: 'worker',
    id: 'RequireAuth: signed in, servers needed and known',
    prepare: signedIn(),
    view: gate(() => <k.RequireAuth needsServers>{secret()}</k.RequireAuth>),
  });
  add({
    group: 'worker',
    id: 'RequireAuth: signed in, servers needed and missing',
    prepare: signedIn(PLAYER_A, 403),
    view: gate(() => (
      <k.RequireAuth needsServers variant="inline">
        {secret()}
      </k.RequireAuth>
    )),
    steps: [toDiscord('Reconnect Discord', () => click(button('Reconnect Discord')))],
  });
  add({
    group: 'worker',
    id: 'RequireAuth: signed in, servers needed and unreadable',
    prepare: signedIn(PLAYER_A, 500),
    view: gate(() => <k.RequireAuth needsServers>{secret()}</k.RequireAuth>),
  });
  add({
    group: 'worker',
    id: 'RequireAuth: authenticating, then signed in',
    view: gate(() => <k.RequireAuth>{secret()}</k.RequireAuth>),
    steps: [startSlowSignIn(k), discordAnswers, step('signed out', () => k.auth.logout())],
  });
  add({
    group: 'worker',
    id: 'RequireAuth: the sign-in failed',
    view: gate(() => <k.RequireAuth variant="inline">{secret()}</k.RequireAuth>),
    steps: [
      step('a return with no sign-in started', async () => {
        await k.auth.handleCallback('code-1', 'state-1');
      }),
    ],
  });
  for (const variant of ['page', 'inline'] as const)
    for (const reconnect of [false, true])
      add({
        group: 'worker',
        id: `AuthGate: ${variant}${reconnect ? ', reconnect' : ''}`,
        view: gate(() => <k.AuthGate variant={variant} reconnect={reconnect} />),
      });
  add({
    group: 'worker',
    id: 'AuthGate: its own words',
    view: gate(() => <k.AuthGate variant="page" title="Members only" description="This board is for its server." />),
  });

  // ─── the sign-in's return (/auth/callback) ───

  const callback = (log: Log) => {
    net.log = log;
    return routed(`${window.location.pathname}${window.location.search}`, () => null, [
      { path: '/auth/callback', component: k.AuthCallback },
      { path: '*all', component: Page },
    ])();
  };
  const returningTo = (path: string | null, then?: (kit: Kit) => Promise<void>) => async (kit: Kit) => {
    if (path !== null) sessionStorage.setItem('tpg_auth_return_to', path);
    await then?.(kit);
  };
  const pkce = () => {
    sessionStorage.setItem('tpg_pkce_state', 'state-1');
    sessionStorage.setItem('tpg_pkce_verifier', 'verifier-1');
    return Promise.resolve();
  };
  add({ group: 'worker', id: 'AuthCallback: no parameters', url: '/auth/callback', view: callback, steps: [where] });
  add({
    group: 'worker',
    id: 'AuthCallback: Discord said no, back where it started',
    url: '/auth/callback?error=access_denied&error_description=The+user+said+no',
    prepare: returningTo('/games'),
    view: callback,
    steps: [where],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: Discord said no, nowhere to return to',
    url: '/auth/callback?error=access_denied',
    view: callback,
    steps: [where],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: signed in, back where it started',
    url: '/auth/callback?code=code-1&state=state-1',
    prepare: returningTo('/tracker/explore?q=1', async () => {
      await pkce();
      net.hold();
    }),
    view: callback,
    steps: [step('the page’s URL', (log) => log(`url ${window.location.pathname}${window.location.search}`)), discordAnswers, where],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: signed in, nowhere to return to',
    url: '/auth/callback?code=code-1&state=state-1',
    prepare: pkce,
    view: callback,
    steps: [where],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: no sign-in was started; Go back',
    url: '/auth/callback?code=code-1&state=state-1',
    prepare: returningTo('/games'),
    view: callback,
    steps: [step('Go back', () => click(button('Go back'))), where],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: the state doesn’t match; Try again',
    url: '/auth/callback?code=code-1&state=state-2',
    prepare: returningTo('/host/setup', pkce),
    view: callback,
    steps: [toDiscord('Try again', () => click(button('Try again')))],
  });
  add({
    group: 'worker',
    id: 'AuthCallback: Discord refuses the code',
    url: '/auth/callback?code=code-1&state=state-1',
    prepare: async () => {
      await pkce();
      net.token = { status: 400, text: 'invalid code' };
    },
    view: callback,
    steps: [step('Go back', () => click(button('Go back'))), where],
  });

  // ─── the short links (/s/:code) ───

  const short = (path: string) => (log: Log) => {
    net.log = log;
    return routed(path, () => null, [
      { path: '/s/:code', component: k.ShortRedirect },
      { path: '*all', component: k.ShortRedirect },
    ])();
  };
  add({ group: 'worker', id: 'ShortRedirect: a code', view: short('/s/abc123') });
  add({ group: 'worker', id: 'ShortRedirect: a code to encode', view: short('/s/a+b%20c') });
  add({ group: 'worker', id: 'ShortRedirect: no code', view: short('/s') });

  // ─── the storage notice ───

  add({
    group: 'worker',
    id: 'StorageNotice: Check storage, then Dismiss',
    view: (log) => <k.StorageNotice onCheck={() => log('check storage')} onDismiss={() => log('dismiss')} />,
    steps: [step('Check storage', () => click(button('Check storage'))), step('Dismiss', () => click($('[aria-label="Dismiss"]')))],
  });

  // ─── the page's error notice ───

  add({
    group: 'worker',
    id: 'PageError: Details, Try again, then Reload',
    view: (log) => (
      <k.PageError
        error={new TypeError("Cannot read properties of undefined (reading 'name')")}
        onRetry={() => log('try again')}
        onReload={() => log('reload')}
      />
    ),
    steps: [
      // jsdom doesn't open a <details> on a click of its summary: the step opens it as the click would.
      step('Details', () => {
        ($('details') as HTMLDetailsElement).open = true;
      }),
      step('Try again', () => click(button('Try again'))),
      step('Reload', () => click(button('Reload'))),
    ],
  });

  // ─── the frame's own error notice ───

  add({
    group: 'worker',
    id: 'FrameError: Details, then Reload',
    view: (log) => <k.FrameError error={new TypeError('currentUser(...).username.charAt is not a function')} onReload={() => log('reload')} />,
    steps: [
      step('Details', () => {
        ($('details') as HTMLDetailsElement).open = true;
      }),
      step('Reload', () => click(button('Reload'))),
    ],
  });

  // ─── on the mock backend ───

  add({
    group: 'mock',
    id: 'mock: UserChip signed out',
    view: chip,
    steps: [step('Sign in', () => click(titled('Sign in (mock backend)'))), step('Escape', () => void key(document.body, 'Escape'))],
  });
  add({
    group: 'mock',
    id: 'mock: RequireAuth signed out, a page',
    view: gate(() => <k.RequireAuth>{secret()}</k.RequireAuth>),
    steps: [
      step('Continue with Discord (disabled)', () => click(button('Continue with Discord'))),
      step('Use mock login', () => click(button('Use mock login'))),
      step('Hide mock login', () => click(button('Hide mock login'))),
    ],
  });
  add({
    group: 'mock',
    id: 'mock: RequireAuth signed out, inline',
    view: gate(() => <k.RequireAuth variant="inline">{secret()}</k.RequireAuth>),
    steps: [step('Use mock login', () => click(button('Use mock login')))],
  });
  add({ group: 'mock', id: 'mock: AuthGate reconnect', view: gate(() => <k.AuthGate variant="page" reconnect />) });
  add({
    group: 'mock',
    id: 'mock: Nav signed out, desktop',
    view: navAt('/analysis/proximity'),
    steps: [step('Sign in', () => click(titled('Sign in (mock backend)')))],
  });
  add({
    group: 'mock',
    id: 'mock: Nav, the drawer signed out',
    viewport: 'phone',
    view: navAt('/csv/editor'),
    steps: [step('Menu', () => click(titled('Menu')))],
  });

  return out;
}

/**
 * A run of 17 digits or more (the recorded mock form's example id) in groups of six (`123456_789012_345678`):
 * no recording holds a number the privacy sweep reads as an id (D24), as in ui/widgets' maps cases.
 */
export const groupDigits = (text: string) => text.replace(/\d{17,}/g, (run) => run.replace(/\d{6}(?=\d)/g, '$&_'));

/** Play one case on a side: signed out, the platform in place, then the case's own start. */
export async function playFrame(kit: Kit, c: FrameCase): Promise<Run> {
  const restore = platform();
  let held = 0;
  let out: Run;
  try {
    net.log = null;
    net.user = PLAYER_A;
    net.guilds = GUILDS.one;
    net.token = null;
    net.held = null;
    kit.auth.logout();
    kit.backup.setStatus('idle');
    kit.backup.setAt(null);
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, '', c.url ?? '/');
    await c.prepare?.(kit);
    const seed: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) as string;
      seed[k] = localStorage.getItem(k) as string;
    }
    const run = await play({ ...c, seed: { ...seed, ...c.seed } });
    out = { ...run, frames: run.frames.map((f) => ({ ...f, dom: groupDigits(f.dom) })) };
  } finally {
    // A case releases what it held back: an answer still held now would leave the store waiting.
    held = net.held?.length ?? 0;
    net.held = null;
    net.assigned = [];
    net.log = null;
    kit.auth.logout();
    history.replaceState(null, '', '/');
    restore();
  }
  if (held) throw new Error(`case "${c.id}" left ${held} of Discord's answers held`);
  return out;
}
