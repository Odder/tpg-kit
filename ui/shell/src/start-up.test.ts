// @vitest-environment jsdom
// The start-up order (D47): ShellApp installs the site with no owner (the install is the page's, and
// it writes the stores' first values, which a component's body may not), before the first render: the flags, the platform, the sign-in, then the other stores in their order (aliases,
// settings, tracker), then the tools' start(). Once the frame is on screen, on a page that isn't
// standalone, the layout's onSettled: the tracker's load, then the daily background import, and the
// idle copy of the old editor's files.
//
// Each start function is the real one, wrapped to log when it ran, under which owner, whether the
// frame was on screen and whether the session was signed in.
import '../../../tooling/vitest/jsdom.test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, quietWarnings, renderShell, shown, siteWith } from './shell-app.test-utils';

const rec = vi.hoisted(() => ({
  order: [] as string[],
  owners: new Map<string, unknown>(),
  signedIn: new Map<string, boolean>(),
  framed: new Map<string, boolean>(),
}));

/** Log a start function's call: its name, owner, whether the session is signed in and the frame is on screen. */
async function logged<T extends (...args: never[]) => unknown>(name: string, fn: T): Promise<T> {
  const auth = await import('./auth/community-auth');
  const { getOwner, untrack } = await import('solid-js'); // this module graph's Solid
  return ((...args: never[]) => {
    rec.order.push(name);
    rec.owners.set(name, getOwner());
    // What the signal shows as this start runs, read once on purpose (the starts run in ShellApp's body).
    rec.signedIn.set(
      name,
      untrack(() => auth.isAuthenticated()),
    );
    rec.framed.set(name, document.querySelector('nav') !== null);
    return fn(...args);
  }) as T;
}

/** Wrap the start functions (after each vi.resetModules, so every test gets fresh modules). */
function wrapStarts(): void {
  vi.doMock('./flags/state', async (orig) => {
    const real = await orig<typeof import('./flags/state')>();
    return { ...real, startFlags: await logged('flags', real.startFlags) };
  });
  vi.doMock('./platform', async (orig) => {
    const real = await orig<typeof import('./platform')>();
    return { ...real, installPlatform: await logged('platform', real.installPlatform) };
  });
  vi.doMock('./auth/start', async (orig) => {
    const real = await orig<typeof import('./auth/start')>();
    return { ...real, startSiteAuth: await logged('auth', real.startSiteAuth) };
  });
  vi.doMock('./aliases/aliases', async (orig) => {
    const real = await orig<typeof import('./aliases/aliases')>();
    return { ...real, startAliases: await logged('aliases', real.startAliases) };
  });
  vi.doMock('./settings/settings', async (orig) => {
    const real = await orig<typeof import('./settings/settings')>();
    return { ...real, startSettings: await logged('settings', real.startSettings) };
  });
  vi.doMock('./tracker/tracker', async (orig) => {
    const real = await orig<typeof import('./tracker/tracker')>();
    return {
      ...real,
      startTracker: await logged('tracker', real.startTracker),
      initTracker: await logged('initTracker', real.initTracker),
      maybeAutoUpdateTracker: await logged('autoUpdate', real.maybeAutoUpdateTracker),
    };
  });
  vi.doMock('./start-stores', async (orig) => {
    const real = await orig<typeof import('./start-stores')>();
    return { ...real, startPage: await logged('page', real.startPage) };
  });
  vi.doMock('@tpg-kit/browser/datasets', async (orig) => {
    const real = await orig<typeof import('@tpg-kit/browser/datasets')>();
    return { ...real, migrateLegacyFiles: await logged('migrate', real.migrateLegacyFiles) };
  });
}

const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);
/** A persisted session that's good for a week, its guilds fresh (the sign-in's own shape). */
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
beforeEach(() => {
  vi.resetModules();
  wrapStarts();
  rec.order.length = 0;
  rec.owners.clear();
  rec.signedIn.clear();
  rec.framed.clear();
  localStorage.clear();
  vi.spyOn(Date, 'now').mockReturnValue(T0);
  diagnostics = quietWarnings();
  (window as { requestIdleCallback?: unknown }).requestIdleCallback = (cb: () => void) => {
    rec.order.push('idle');
    cb();
  };
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  // No Solid diagnostic went by under the silenced console.warn.
  expect(diagnostics()).toEqual([]);
  delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const Page = page('page');
const Board = page('board');

describe('the start-up', () => {
  it('runs the stores after the sign-in, in their order, with no owner, before the first render; the page’s start once the frame is on screen', async () => {
    const site = siteWith({ page: Page }, {}, { start: () => void rec.order.push('tool') });
    shell = await renderShell(site, '/page', shown('page'));
    await vi.waitFor(() => expect(rec.order).toContain('autoUpdate'));
    expect(rec.order).toEqual(['flags', 'platform', 'auth', 'aliases', 'settings', 'tracker', 'tool', 'page', 'initTracker', 'idle', 'migrate', 'autoUpdate']);
    // ShellApp runs installSite with no owner: what it starts is the page's and outlives the
    // component, and a start writes signals, which nothing under an owner may. (`=== null`, not
    // toBe: on a failure vitest would walk the owner it was given, components and all.)
    expect(shell.rootOwner).not.toBeNull();
    for (const name of ['flags', 'platform', 'auth', 'aliases', 'settings', 'tracker']) expect(rec.owners.get(name) === null, name).toBe(true);
    // Before the first render; the page's start with the frame on screen.
    for (const name of ['flags', 'platform', 'auth', 'aliases', 'settings', 'tracker']) expect(rec.framed.get(name)).toBe(false);
    expect(rec.framed.get('page')).toBe(true);
  });

  it('restores the session before any store starts, so a store never sees the restore as a change (one read before the install does)', async () => {
    localStorage.setItem('tpg_community_session', SESSION);
    const auth = await import('./auth/community-auth');
    const { createMemo, createRoot } = await import('solid-js'); // the shell's copy
    let before = 0;
    let inStart = 0;
    const disposers: (() => void)[] = [];
    createRoot((dispose) => {
      disposers.push(dispose);
      createMemo(() => {
        before++;
        return auth.isAuthenticated();
      });
    });
    const site = siteWith(
      { page: Page },
      {},
      {
        start: () =>
          createRoot((dispose) => {
            disposers.push(dispose);
            createMemo(() => {
              inStart++;
              return auth.isAuthenticated();
            });
          }),
      },
    );
    shell = await renderShell(site, '/page', shown('page'));
    // Signed out until the install (the restore is the install's), signed in from the stores' start on.
    expect(rec.signedIn.get('platform')).toBe(false);
    for (const name of ['aliases', 'settings', 'tracker', 'page']) expect(rec.signedIn.get(name)).toBe(true);
    expect(before).toBe(2);
    expect(inStart).toBe(1);
    for (const dispose of disposers) dispose();
  });

  it('what a tool’s start() makes reads what the stores loaded, once: the stored settings, the cached alias map, the tracker’s sheet and selections', async () => {
    // Each start writes its store's first values, and a signal shows a write only at Solid's next
    // flush: the stores' start flushes once all three have started (start-stores.ts). Without it, a
    // memo made straight after (a tool's start() runs next) would compute from a fresh page's
    // defaults, and again a microtask later: the stores' start, seen as a change.
    localStorage.setItem('tpg_settings', JSON.stringify({ distanceUnit: 'miles' }));
    localStorage.setItem(
      'tpg_alias_map',
      JSON.stringify({ version: 'v1', fetchedAt: T0, players: [{ canonical_name: 'player-a', aliases: ['player-a-alt'] }] }),
    );
    localStorage.setItem('tpg_tracker_sheet_url', 'https://sheets.example.invalid/mine');
    localStorage.setItem('tpg_tracker_excluded_games', JSON.stringify(['Game X']));
    localStorage.setItem('tpg_official_excluded_games', JSON.stringify(['Official Y']));
    const settings = await import('./settings/settings');
    const aliases = await import('./aliases/aliases');
    const tracker = await import('./tracker/tracker');
    const { createMemo, createRoot } = await import('solid-js'); // the shell's copy
    /** What the stores' signals show. */
    const read = () => ({
      unit: settings.settings().distanceUnit,
      mapReady: aliases.aliasMapReady(),
      handle: aliases.resolveHandle('player-a-alt'),
      sheet: tracker.trackerSheetUrl(),
      gameX: tracker.isGameEnabled('Game X'),
      officialY: tracker.isOfficialGameEnabled('Official Y'),
    });
    const fresh = { unit: 'km', mapReady: false, handle: null, sheet: '', gameX: true, officialY: true };
    const stored = { unit: 'miles', mapReady: true, handle: 'player-a', sheet: 'https://sheets.example.invalid/mine', gameX: false, officialY: false };
    expect(read()).toEqual(fresh);
    // A memo, as a tool's start() would make one: every value it computed, in order.
    const seen: ReturnType<typeof read>[] = [];
    const disposers: (() => void)[] = [];
    const start = () =>
      createRoot((dispose) => {
        disposers.push(dispose);
        createMemo(() => void seen.push(read()));
      });
    shell = await renderShell(siteWith({ page: Page }, {}, { start }), '/page', shown('page'));
    await vi.waitFor(() => expect(rec.order).toContain('autoUpdate'));
    expect(seen).toEqual([stored]);
    for (const dispose of disposers) dispose();
  });

  it('skips the page’s start on a standalone first page, and doesn’t run it later', async () => {
    const site = siteWith({ page: Page, board: Board });
    shell = await renderShell(site, '/board', shown('board'));
    expect(rec.order).toEqual(['flags', 'platform', 'auth', 'aliases', 'settings', 'tracker']);
    window.history.pushState({}, '', '/page');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('page')()).toBe(true));
    expect(rec.order).toEqual(['flags', 'platform', 'auth', 'aliases', 'settings', 'tracker']);
  });

  it('copies the old editor’s files 1.5 s later where the browser has no requestIdleCallback', async () => {
    delete (window as { requestIdleCallback?: unknown }).requestIdleCallback;
    const timeouts = vi.spyOn(globalThis, 'setTimeout');
    shell = await renderShell(siteWith({ page: Page }), '/page', shown('page'));
    await vi.waitFor(() => expect(rec.order).toContain('page'));
    expect(rec.order).not.toContain('migrate');
    const call = timeouts.mock.calls.find((c) => c[1] === 1500);
    if (!call) throw new Error('no 1.5 s timeout');
    (call[0] as () => void)();
    expect(rec.order.filter((n) => n === 'migrate')).toEqual(['migrate']);
  });
});
