// The session while a page holds it, in ShellApp (a fresh module graph per test, as frame.test.tsx
// renders it). Solid holds a write back while a request on screen that reads it is asking again
// (docs/solid.md, "held"). A page whose request follows the session, under a <Loading> without `on`,
// holds a sign-out and a sign-in that way: every plain read of the session's signals goes on answering
// with the session as it was, until the page's request comes back.
//
// No page of the site does this today. These tests are the guard for the day one does: what the frame
// must show now (the chip, a closed menu, the nav's own entries) and what it must never hand out (a
// token that was dropped) don't wait for a page, and the sign-in's return goes by the call's answer.
// What does wait is the page's own content, which is the page's to decide (the last assertions of the
// first test say so).
//
// The page is made with the DOM and this graph's Solid (dynamic imports: after vi.resetModules a
// static import here would be another copy).
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { setViewport } from '../../../../tooling/vitest/jsdom.test-utils';
import { quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import type { SiteConfig } from '../types';

type Solid = typeof import('solid-js');
type Web = typeof import('@solidjs/web');
type Auth = typeof import('../auth/community-auth');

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
let auth: Auth;
/** The page's requests, each held until it is let go: the token it was asked with, and what answers it. */
let asked: { token: string | null; answer: (list: string) => void }[] = [];
let extra: (() => void)[] = [];

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  asked = [];
  extra = [];
  diagnostics = quietWarnings();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
  solid = await import('solid-js');
  web = await import('@solidjs/web');
  auth = await import('../auth/community-auth');
});
afterEach(() => {
  for (const dispose of extra) dispose();
  shell?.dispose();
  shell = null;
  setViewport('desktop');
  document.body.removeAttribute('style');
  // A session that is still signed in has a refresh timer: it goes with the session.
  auth.logout();
  expect(diagnostics()).toEqual([]);
  expect(errors.mock.calls.map((call) => call.map(String).join(' ')).filter((line) => line.includes('REACTIVITY_HALTED'))).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * What holds the session: a list asked for with the token, on screen under a <Loading> with no `on`,
 * so a new token keeps the old list (and everything written with the token) until the new one answers.
 */
function HeldList(): Node {
  const root = document.createElement('div');
  root.dataset.page = 'list';
  const list = solid.createMemo(() => {
    const token = auth.accessToken();
    return new Promise<string>((answer) => {
      asked.push({ token, answer });
    });
  });
  web.insert(root, () =>
    solid.createComponent(solid.Loading, {
      fallback: 'loading the list',
      get children() {
        return web.memo(() => `the list for ${list()}`) as never;
      },
    }),
  );
  return root;
}
const lazily = (Page: () => Node) => () => Promise.resolve({ default: Page as never });
const plain = (name: string) => () => {
  const p = document.createElement('p');
  p.dataset.page = name;
  return p;
};
/** A site whose first page holds the session, with a page and a section for signed-in users only. */
const site = (): SiteConfig =>
  siteWith(
    {},
    {
      home: '/list',
      auth: { home: '/list' },
      nav: [
        { id: 'a', label: 'A', color: 'accent-purple' },
        { id: 'h', label: 'Members', color: 'accent-red', requiresAuth: true },
      ],
      tools: [
        {
          id: 'probe',
          title: 'Probe',
          description: 'Probe pages.',
          status: 'stable',
          section: 'a',
          routes: [
            { path: '/list', component: lazily(HeldList), nav: { label: 'List' } },
            { path: '/mine', component: lazily(plain('mine')), nav: { label: 'Mine' }, requiresAuth: true },
            { path: '/open', component: lazily(plain('open')) },
            { path: '/held-mine', component: lazily(HeldList), requiresAuth: true },
          ],
        },
        {
          id: 'members',
          title: 'Members',
          description: 'Members pages.',
          status: 'stable',
          section: 'h',
          requiresAuth: true,
          routes: [{ path: '/members', component: lazily(plain('members')), nav: { label: 'Members' } }],
        },
      ],
    },
  );

const main = () => document.querySelector('main')?.textContent ?? '';
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;
const links = () => [...document.querySelectorAll('nav a')].map((a) => a.textContent?.trim());
const menu = () => document.querySelector('nav .absolute.right-0.top-full');
const signedOutChip = () => document.querySelector('[title="Sign in with Discord"]');
const signedInChip = () => document.querySelector('[title="Player A"]') as HTMLElement | null;
const drawer = () => document.querySelector('.animate-slide-in');

const gate = () => document.body.textContent?.includes('You need to be logged in to access this') === true;

/** Signed in on the list page (or the one behind the gate), its first request answered. */
async function open(path = '/list') {
  localStorage.setItem('tpg_community_session', SESSION);
  shell = await renderShell(site(), path, shown('list'));
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  asked[0].answer('a1');
  await vi.waitFor(() => expect(main()).toBe('the list for a1'));
}

describe('a sign-out that a page’s request holds', () => {
  it('from the user menu: the chip is signed out, the menu closed, the members’ entries gone and the token gone at once; the page’s own list waits for its answer', async () => {
    await open();
    expect(links()).toEqual(['A', 'Members', 'List', 'Mine']);
    signedInChip()?.click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    button('Sign out')?.click();
    solid.flush();
    // The page asked again, for nobody, and that request is still out.
    expect(asked.map((a) => a.token)).toEqual(['a1', null]);
    // What the frame shows, now.
    expect(signedOutChip()).not.toBeNull();
    expect(signedInChip()).toBeNull();
    expect(menu()).toBeNull();
    expect(button('Sign out')).toBeNull();
    // (Its one page left, the section has no row of tabs.)
    expect(links()).toEqual(['A']);
    // What the shell hands out, now: no token, to a handler or to anything else that asks.
    expect(auth.accessToken()).toBeNull();
    expect(auth.isAuthenticatedNow()).toBe(false);
    expect(localStorage.getItem('tpg_community_session')).toBeNull();
    // What waits is the page's own: its list, and its plain reads of the session's signals, stay as
    // they were until its request answers. A page that shouldn't keep a signed-in list on screen
    // gives its <Loading> an `on`, or asks through createDeferred.
    expect(main()).toBe('the list for a1');
    expect(auth.isAuthenticated()).toBe(true);
    asked[1].answer('nobody');
    await vi.waitFor(() => expect(main()).toBe('the list for nobody'));
    expect(auth.isAuthenticated()).toBe(false);
    expect(signedOutChip()).not.toBeNull();
    expect(menu()).toBeNull();
  });

  it('from the phone’s drawer: the drawer closes and its row is signed out at once', async () => {
    setViewport('phone');
    await open();
    (document.querySelector('nav button[title="Menu"]') as HTMLElement).click();
    await vi.waitFor(() => expect(drawer()).not.toBeNull());
    expect(drawer()?.textContent).toContain('Player A');
    ([...(drawer()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'Sign out') as HTMLElement).click();
    // The drawer closes from onFlush: right after Solid's own flush, with the page's request still out.
    await vi.waitFor(() => expect(drawer()).toBeNull());
    expect(asked.map((a) => a.token)).toEqual(['a1', null]);
    expect(signedOutChip()).not.toBeNull();
    // Opened again while the page still holds the sign-out: the row offers the sign-in.
    (document.querySelector('nav button[title="Menu"]') as HTMLElement).click();
    await vi.waitFor(() => expect(drawer()).not.toBeNull());
    expect(drawer()?.textContent).toContain('Sign in with Discord');
    expect(drawer()?.textContent).not.toContain('Player A');
    asked[1].answer('nobody');
    await vi.waitFor(() => expect(main()).toBe('the list for nobody'));
  });

  it('on a page behind the sign-in gate nothing is held: the gate takes the page away before it can ask again', async () => {
    await open('/held-mine');
    expect(gate()).toBe(false);
    signedInChip()?.click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    button('Sign out')?.click();
    solid.flush();
    expect(gate()).toBe(true);
    expect(shown('list')()).toBe(false);
    expect(signedOutChip()).not.toBeNull();
    // The page went with the sign-out, so it never asked again: a plain read of the session has it too.
    expect(asked.map((a) => a.token)).toEqual(['a1']);
    expect(auth.isAuthenticated()).toBe(false);
    expect(menu()).toBeNull();
  });

  it('in another tab, with the menu open here: the menu closes and the chip is signed out at once (D53)', async () => {
    await open();
    signedInChip()?.click();
    await vi.waitFor(() => expect(button('Sign out')).not.toBeNull());
    localStorage.removeItem('tpg_community_session');
    window.dispatchEvent(new StorageEvent('storage', { key: 'tpg_community_session' }));
    solid.flush();
    expect(asked.map((a) => a.token)).toEqual(['a1', null]);
    expect(menu()).toBeNull();
    expect(signedOutChip()).not.toBeNull();
    expect(auth.accessToken()).toBeNull();
    asked[1].answer('nobody');
    await vi.waitFor(() => expect(main()).toBe('the list for nobody'));
  });
});

describe('a sign-in that something on screen holds', () => {
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  /** Discord's side of the sign-in's return, held until let go. */
  function discord() {
    let go: () => void = () => {};
    const let_go = new Promise<void>((resolve) => {
      go = resolve;
    });
    const answer = async (url: string): Promise<Response> => {
      await let_go;
      if (url.endsWith('/oauth2/token'))
        return json({ access_token: 'a2', token_type: 'Bearer', expires_in: 604800, refresh_token: 'r2', scope: 'identify guilds' });
      if (url.endsWith('/users/@me')) return json({ id: '42', username: 'player-a', global_name: 'Player A', avatar: null });
      if (url.endsWith('/users/@me/guilds')) return json([{ id: 'guild-a', name: 'Server A', icon: null }]);
      return new Response('', { status: 503 });
    };
    return { answer, go };
  }

  it('the sign-in’s return goes on to the page it started from by the call’s own answer, and the chip shows who signed in at once', async () => {
    sessionStorage.setItem('tpg_pkce_state', 'state-1');
    sessionStorage.setItem('tpg_pkce_verifier', 'verifier-1');
    sessionStorage.setItem('tpg_auth_return_to', '/open?from=list#top');
    const d = discord();
    shell = await renderShell(
      site(),
      '/auth/callback?code=code-1&state=state-1',
      () => document.body.textContent?.includes('Signing you in…') === true,
      d.answer,
    );
    // Something on screen that follows the session, as a page's request would: here beside the frame.
    const beside = document.createElement('div');
    document.body.append(beside);
    const dispose = web.render(() => HeldList(), beside);
    extra.push(() => {
      dispose();
      beside.remove();
    });
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    asked[0].answer('nobody');
    await vi.waitFor(() => expect(beside.textContent).toBe('the list for nobody'));
    // Discord answers: the sign-in is written, and the list asks again and holds it.
    d.go();
    await vi.waitFor(() => expect(asked.map((a) => a.token)).toEqual([null, 'a2']));
    await vi.waitFor(() => expect(shown('open')()).toBe(true));
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/open?from=list#top');
    expect(signedInChip()).not.toBeNull();
    // The members' section is in the nav (this page is in no section, so there is no row of tabs).
    expect(links()).toEqual(['A', 'Members']);
    // Still held: the list beside the frame, and a plain read of the session's signals.
    expect(beside.textContent).toBe('the list for nobody');
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.isAuthenticatedNow()).toBe(true);
    expect(auth.accessToken()).toBe('a2');
    asked[1].answer('a2');
    await vi.waitFor(() => expect(beside.textContent).toBe('the list for a2'));
    expect(auth.isAuthenticated()).toBe(true);
  });
});
