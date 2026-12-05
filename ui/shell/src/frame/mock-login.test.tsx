// The mock login (D47), reworked: a picker of the mock's cast plus "a new account", on a mock site
// (installed here once; the mock loads on demand, as it does on a mock site). The goldens mask it
// (frame.mock.equivalence.test.tsx), so this pins the new form, and the three ways to it that
// changed: the drawer's Sign in, the user chip's Reconnect and the sign-in gate's "Use mock login".
// A sign-in before the mock has loaded, the form on a Worker site, and the user chip's signed-out
// menu on each kind of site (D52: the form there only on the mock), run in a module graph of their
// own (a site installs once per graph).
import { createRouter, memoryHistory } from '@solidjs/router';
import { CAST, MOCK_IDS } from '@tpg-kit/client/mock';
import { type JSX, render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setViewport } from '../../../../tooling/vitest/jsdom.test-utils';
import { siteMockBackend } from '../api/site-api';
import { authError, authState, currentUser, logout, needsGuildReconnect } from '../auth/community-auth';
import { installSite } from '../site';
import { frameSite } from './frame.site.test-utils';
import { MockLoginForm } from './MockLoginForm';
import { Nav } from './Nav';
import { RequireAuth } from './RequireAuth';
import { UserChip } from './UserChip';

vi.mock('./settings-modal', () => ({ SettingsModal: null }));
Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });

installSite(frameSite('mock'));

let dispose: (() => void) | null = null;
function mount(view: () => JSX.Element): void {
  const root = document.createElement('div');
  document.body.append(root);
  // The nav and the user chip read the router: a router of its own, with one route that renders nothing.
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory('/') });
  dispose = render(() => <Router>{() => view()}</Router>, root);
}
afterEach(() => {
  dispose?.();
  dispose = null;
  document.body.innerHTML = '';
  logout();
  setViewport('desktop');
});

const buttons = () => [...document.querySelectorAll('button')];
const byText = (text: string) => buttons().find((b) => b.textContent?.trim().startsWith(text)) ?? null;
const titled = (title: string) => document.querySelector<HTMLElement>(`[title="${title}"]`);
const until = (check: () => unknown) =>
  vi.waitFor(() => {
    if (!check()) throw new Error('not yet');
  });
const castButton = (name: string) => until(() => byText(name)).then(() => byText(name) as HTMLButtonElement);
/** Typing is a task of its own in a browser: what was typed is there (flushed, by the page's own Solid) before the next event. */
const typeInto = (input: Element | null, value: string, flushNow: () => void = flush) => {
  (input as HTMLInputElement).value = value;
  input?.dispatchEvent(new InputEvent('input', { bubbles: true }));
  flushNow();
};

describe('the mock login form', () => {
  it('lists the mock’s cast once the mock has loaded, each with their username and role, and asks for no id', async () => {
    mount(() => <MockLoginForm />);
    expect(document.body.textContent).toContain('Loading the mock…');
    await castButton('Player A');
    const roles = Object.entries(CAST).map(([role, u]) => `${u.global_name ?? u.username}${u.username} · ${role}`);
    expect(
      buttons()
        .slice(0, roles.length)
        .map((b) => b.textContent?.trim()),
    ).toEqual(roles);
    expect(document.body.textContent).not.toContain('Loading the mock…');
    const placeholders = [...document.querySelectorAll('input')].map((i) => i.placeholder);
    expect(placeholders).toEqual(['Username', 'Display name (optional)']);
    expect(document.body.innerHTML).not.toMatch(/\d{17}/);
  });

  it('signs in as the cast member picked, the session the mock’s, then calls onLogin', async () => {
    const onLogin = vi.fn();
    mount(() => <MockLoginForm onLogin={onLogin} />);
    (await castButton('Player A')).click();
    await until(() => authState() === 'authenticated');
    expect(currentUser()).toEqual({ discord_id: CAST.owner.id, username: 'player-a', global_name: 'Player A', avatar: null });
    expect(onLogin).toHaveBeenCalledTimes(1);
    const session = JSON.parse(localStorage.getItem('tpg_community_session') ?? 'null');
    expect(session.user.discord_id).toBe(CAST.owner.id);
    expect(typeof session.refreshToken).toBe('string');
  });

  it('signs in as a new account on the mock’s free id, and shows why when there is none left', async () => {
    mount(() => <MockLoginForm />);
    const [username, display] = [...document.querySelectorAll('input')];
    typeInto(username ?? null, '  new-player  ');
    typeInto(display ?? null, 'New Player');
    byText('Sign in as a new account')?.click();
    await until(() => authState() === 'authenticated');
    expect(currentUser()).toEqual({ discord_id: MOCK_IDS[6], username: 'new-player', global_name: 'New Player', avatar: null });
    // The mock's seven ids are all taken now: the next new account can't be made.
    logout();
    typeInto(username ?? null, 'one-more');
    typeInto(display ?? null, '');
    byText('Sign in as a new account')?.click();
    await until(() => document.querySelector('p.text-accent-red'));
    expect(document.querySelector('p.text-accent-red')?.textContent).toMatch(/^All seven synthetic ids \(/);
    expect(authState()).toBe('idle');
  });

  it('does nothing without a username', async () => {
    mount(() => <MockLoginForm />);
    await castButton('Player A');
    byText('Sign in as a new account')?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(authState()).toBe('idle');
  });
});

describe('the ways to it on a mock site', () => {
  it('the drawer’s Sign in opens it in the drawer, and a sign-in closes the drawer', async () => {
    setViewport('phone');
    mount(() => <Nav />);
    titled('Menu')?.click();
    const drawer = () => document.querySelector('.animate-slide-in');
    const inDrawer = (text: string) => [...(drawer()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim().startsWith(text));
    await until(() => inDrawer('Sign in'));
    expect(document.querySelector('a[href="/csv/mine"]')).toBeNull();
    inDrawer('Sign in')?.click();
    await until(() => inDrawer('Player C'));
    inDrawer('Player C')?.click();
    await until(() => authState() === 'authenticated');
    expect(currentUser()?.username).toBe('player-c');
    await until(() => !drawer());
    expect(document.body.textContent).not.toContain('Mock login (dev only)');
  });

  it('the user chip’s Reconnect Discord opens it instead of calling login()', async () => {
    mount(() => <UserChip />);
    titled('Sign in (mock backend)')?.click();
    (await castButton('player-e')).click(); // signed in without the guilds scope
    await until(() => authState() === 'authenticated' && needsGuildReconnect());
    titled('player-e')?.click();
    await until(() => byText('Reconnect Discord'));
    byText('Reconnect Discord')?.click();
    await castButton('Player F');
    // The mock login opened in the signed-in menu; login() wasn't called (it would sign out into an error).
    expect(authState()).toBe('authenticated');
    expect(authError()).toBeNull();
    expect(byText('Sign out')).not.toBeNull();
    // Closing the menu clears it: reopened, the menu has no mock login until Reconnect is pressed again.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await until(() => !byText('Sign out'));
    titled('player-e')?.click();
    await until(() => byText('Reconnect Discord'));
    expect(byText('Player F')).toBeNull();
    expect(document.body.textContent).not.toContain('Mock login (dev only)');
    byText('Reconnect Discord')?.click();
    const pick = await castButton('Player F');
    pick.click();
    await until(() => currentUser()?.username === 'player-f');
    expect(authState()).toBe('authenticated');
    expect(authError()).toBeNull();
    await until(() => !byText('Sign out')); // the menu closed
  });

  it('the sign-in gate’s Use mock login, with the Discord button disabled', async () => {
    mount(() => (
      <RequireAuth>
        <p data-secret="">the page</p>
      </RequireAuth>
    ));
    const discord = byText('Continue with Discord') as HTMLButtonElement;
    expect(discord.disabled).toBe(true);
    expect(discord.title).toBe('Disabled while the mock backend is active — use mock login');
    byText('Use mock login')?.click();
    (await castButton('Player A')).click();
    await until(() => document.querySelector('[data-secret]'));
  });
});

describe('in a module graph of its own', () => {
  /** A fresh graph with this site installed: the shell's modules and the graph's own Solid. */
  async function fresh(site: ReturnType<typeof frameSite>, onLogin?: () => void) {
    vi.resetModules();
    const solid = await import('solid-js');
    const web = await import('@solidjs/web');
    const { installSite: install } = await import('../site');
    install(site);
    const { MockLoginForm: Form } = await import('./MockLoginForm');
    const auth = await import('../auth/community-auth');
    const api = await import('../api/site-api');
    const root = document.createElement('div');
    document.body.append(root);
    const done = web.render(() => solid.createComponent(Form, onLogin ? { onLogin } : {}), root);
    return { auth, api, done, flush: solid.flush };
  }

  it('a new account asked for before the mock has loaded waits for it, signs in, and only then calls onLogin', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const states: string[] = [];
    let authNow: (() => string) | null = null;
    try {
      const { auth, api, done, flush: flushFresh } = await fresh(frameSite('mock'), () => states.push(authNow?.() ?? '?'));
      authNow = auth.authState;
      const [username] = [...document.querySelectorAll('input')];
      typeInto(username ?? null, 'early-player', flushFresh);
      byText('Sign in as a new account')?.click();
      expect(auth.authState()).toBe('idle');
      expect(await api.siteMockBackend()).not.toBeNull();
      await until(() => auth.authState() === 'authenticated');
      expect(auth.currentUser()?.username).toBe('early-player');
      expect(states).toEqual(['authenticated']);
      expect(unhandled).not.toHaveBeenCalled();
      auth.logout();
      done();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('on a Worker site there is no mock: the form says so', async () => {
    const { api, done } = await fresh(frameSite('worker'));
    expect(api.siteMockBackend()).toBeNull();
    await until(() => document.body.textContent?.includes("The mock backend couldn't load."));
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(['Sign in as a new account']);
    done();
  });

  /** One of the frame's cases played in a fresh graph on this kind of site. */
  async function playOn(kind: 'worker' | 'mock', id: string) {
    vi.resetModules();
    const { frameSite: siteFor } = await import('./frame.site.test-utils');
    const { installSite: install } = await import('../site');
    install(siteFor(kind));
    const { kit } = await import('./frame.kit.test-utils');
    const frames = await import('./frame.cases.test-utils');
    const c = frames.cases(kit).find((x) => x.id === id);
    if (!c) throw new Error(`no frame case "${id}"`);
    const run = await frames.playFrame(kit, c);
    /** The user chip's menu after a step, its lines from the panel's own. */
    const menuAfter = (step: string) => {
      const dom = run.frames.find((f) => f.step === step)?.dom ?? '';
      // Without Solid's comment markers: they say where something could render, not what does.
      const lines = dom.split('\n').filter((l) => !l.trim().startsWith('<!--'));
      const at = lines.findIndex((l) => l.trim().startsWith('<div class="absolute right-0 top-full mt-1 z-50 w-72 '));
      if (at < 0) return null;
      const depth = (l: string) => l.length - l.trimStart().length;
      const own = depth(lines[at] as string);
      const end = lines.findIndex((l, i) => i > at && depth(l) <= own);
      return lines.slice(at, end < 0 ? undefined : end).map((l) => l.slice(own));
    };
    return { run, menuAfter };
  }
  const PANEL = '<div class="absolute right-0 top-full mt-1 z-50 w-72 rounded-lg border border-white/10 bg-bg-secondary shadow-2xl p-3">';

  it('on a Worker site, the user chip’s Reconnect Discord leaves the menu empty while the browser leaves (D52)', async () => {
    const { run, menuAfter } = await playOn('worker', 'UserChip: signed in without the servers scope');
    expect(run.frames.map((f) => f.step)).toEqual(['mount', 'open the menu', 'Reconnect Discord', 'dispose']);
    // Signed out by login(), the menu still open: its panel holds nothing, no mock login form.
    expect(menuAfter('Reconnect Discord')).toEqual([PANEL, '  <div class="space-y-3">']);
    const dom = run.frames[2]?.dom ?? '';
    expect(dom).toContain('title="Sign in with Discord"');
    expect(dom).not.toMatch(/mock/i);
    // …while the browser goes to Discord, once.
    expect(run.log.filter((e) => e.startsWith('location.assign https://discord.com/'))).toHaveLength(1);
  });

  it('on a mock site, the user chip’s signed-out menu holds the mock login form (D52)', async () => {
    const { menuAfter } = await playOn('mock', 'mock: UserChip signed out');
    const menu = menuAfter('Sign in') ?? [];
    expect(menu.slice(0, 3)).toEqual([
      PANEL,
      '  <div class="space-y-3">',
      '    <div class="p-4 rounded-lg border border-white/10 bg-bg-primary/50 space-y-3">',
    ]);
    expect(menu.join('\n')).toContain('"Mock login (dev only).');
    expect(menuAfter('Escape')).toBeNull();
  });

  it('this file’s own site is on the mock', () => {
    expect(siteMockBackend()).not.toBeNull();
  });
});
