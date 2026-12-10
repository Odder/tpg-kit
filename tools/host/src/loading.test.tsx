// What the Host pages show while a request is on its way, when one fails, and after an action that asks a
// list again. The goldens can't say: over the mock every request answers within the page's first turn, so
// their first frame is the page already loaded. Here the mock's network holds a route (a latency long
// enough that the cases' platform keeps its timer, site-cases.test-utils.ts) until a case lets it go, and
// each case reads the page before the answer, after it, and between two.
//
// The frame, the site and the mount are the frame cases' (frame.cases.test-utils.ts' playFrame), with the
// real Setup page and its TPG bot card, the real Generators and Contexts pages and the real onboarding;
// the other pages are the frame's placeholders. The country list is the frame's made-up one, behind a
// gate a case holds. The fixtures are synthetic (D24): the mock's cast, its backups and its game.
import { CAST } from '@tpg-kit/client/mock';
import { describe, expect, it, vi } from 'vitest';
import { cup, ONE_TARGET, POSTS, ROSTER, withContext } from './communications.cases.test-utils';
import { button, card, click, type FrameCase, type FrameModules, find, playFrame, words } from './frame.cases.test-utils';
import { connectSite, type SiteSteps } from './site-cases.test-utils';

/** The country list's load: waits at `gate` while a case holds one, and fails when a case says so. */
const countries: { gate: Promise<void> | null; fail: boolean } = { gate: null, fail: false };

// The mocks, declared again for every tab (load, after vi.resetModules): vitest keeps a mocked module
// across a reset, so one declared once would stay the first tab's, with the first tab's Solid under the
// shell's components and stores.
function mockTheSite(): void {
  vi.doMock('../../../ui/shell/src/api/site-api', async (importOriginal) => {
    const { caseSite } = await import('./frame.site.test-utils');
    return {
      ...(await importOriginal<object>()),
      siteApi: () => caseSite().api,
      siteServers: () => caseSite().servers,
      siteOrigin: () => 'https://tpg.odder.dev',
    };
  });
  vi.doMock('../../../ui/shell/src/auth/community-auth', async (importOriginal) => {
    const s = await import('./frame.site.test-utils');
    return {
      ...(await importOriginal<object>()),
      isAuthenticated: s.isAuthenticated,
      currentUser: s.currentUser,
      authError: s.authError,
      hasGuildData: s.hasGuildData,
      ensureFreshToken: s.ensureFreshToken,
      login: s.login,
      userGuildIds: s.userGuildIds,
      isInServer: s.isInServer,
      memberServerLabel: s.memberServerLabel,
      myTpgServers: s.myTpgServers,
      ensureGuilds: s.ensureGuilds,
    };
  });
  vi.doMock('@tpg-kit/shell/flags', async (importOriginal) => {
    const { caseSite } = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), flagEnabled: (name: string) => caseSite().flags[name] ?? false };
  });
  vi.doMock('@tpg-kit/shell/settings', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    isPointOnLand: (lat: number, _lng: number) => lat >= 0,
  }));
  vi.doMock('@tpg-kit/shell/aliases', async (importOriginal) => {
    const s = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), aliasMapReady: s.aliasMapReady, resolveHandle: s.resolveHandle, ensureAliasMap: s.ensureAliasMap };
  });
  vi.doMock('@tpg-kit/shell', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    installedSite: () => ({ name: "Cellery's TPG Tools" }),
  }));
  vi.doMock('@tpg-kit/import', async (importOriginal) => {
    const s = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), preloadBoundaries: s.preloadBoundaries, identifyLocationsBatch: s.identifyLocationsBatch };
  });
  // The frame's made-up countries, once the case's gate lets the load through.
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    const loaded = countryLoader(real.registerCountryAreas);
    return {
      ...real,
      loadCountryAreas: async () => {
        await countries.gate;
        if (countries.fail) throw new Error('the country list is out');
        return loaded();
      },
    };
  });
  // What these cases don't look at: the frame's placeholders (their own cases play the real ones).
  vi.doMock('./host/RoundMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/NextStepBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/HostMap', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/PlayerRoster', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/SubmissionsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/CommunicationsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LeaderboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ScoreboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LeaderboardDriftBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LiveBoardUpdateButton', async () => await import('./frame.placeholders.test-utils'));
}

async function load(): Promise<FrameModules> {
  vi.resetModules();
  mockTheSite();
  connectSite(await import('@tpg-kit/client'));
  (await import('@tpg-kit/ui')).setUiPlatform({ storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) } });
  const { mount } = await import('./frame.mount.test-utils');
  const { ServicesFrame } = await import('./frame.services.test-utils');
  return {
    host: await import('./stores/host'),
    parts: {
      Host: (await import('./Host')).default,
      HostContextMenu: (await import('./HostContextMenu')).default,
      RequireAuth: (await import('@tpg-kit/shell')).RequireAuth,
      Frame: ServicesFrame,
    },
    mount,
  };
}

// ── Holding a request, and letting it go ────────────────────────────────────

type T = SiteSteps<FrameModules>;

/** A latency the cases' platform keeps the timer of (five seconds or more), and no other timer has. */
const HELD = 77_000;
const LIST = 'GET /backups/me/contexts';
const BOT_ME = 'bot GET /v1/me';

/** Every request to `route` from now on waits until a case lets it go. */
const hold = (t: T, route: string) => t.control.latency(HELD, route);
/** The requests that wait answer, oldest first; one made after this waits again. */
function letGo(t: T): void {
  const waiting = t.timers.filter((x) => x.kind === 'timeout' && x.ms === HELD);
  for (const timer of waiting) {
    t.timers.splice(t.timers.indexOf(timer), 1);
    timer.run();
  }
}
/** The requests to `route` so far: all of them, and those with no answer yet. */
const asked = (t: T, route: string) => t.control.requests().filter((r) => r.route === route);
const waiting = (t: T, route: string) => asked(t, route).filter((r) => r.outcome === 'network');

/** A few turns of the event loop: what the mock takes to answer, and the page to show it. */
async function turns(page: { flush(): void }, n = 12): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
  page.flush();
}
/** Wait until `ready`, at most five seconds. */
async function until(page: { flush(): void }, what: string, ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!ready()) throw new Error(`still waiting for ${what}`);
  await turns(page);
}

/** One case, played on the frame cases' platform. What it checks, it checks as it goes. */
async function play(c: Omit<FrameCase, 'name'>): Promise<void> {
  countries.gate = null;
  countries.fail = false;
  await playFrame(load, [{ name: expect.getState().currentTestName ?? 'a case', ...c }]);
}

// ── The cloud backup card (the Contexts page) ───────────────────────────────

/** The cloud backup card, and its words. */
const cardBox = () => find('h2', 'Cloud backup').closest('div.rounded-xl') as HTMLElement;
const cloudCard = () => words(cardBox());
/** The card's rows, one a backup, and the names they show. */
const rows = () => [...cardBox().querySelectorAll('div.bg-bg-tertiary\\/40')] as HTMLElement[];
const rowNames = () => rows().map((row) => words(row.querySelector('span.font-medium') as HTMLElement));
/** The card's row for a backup, by the backup's name. */
const backupRow = (name: string) => {
  const named = rows().filter((row) => words(row).startsWith(name));
  if (named.length !== 1) throw new Error(`${named.length} backup rows named ${JSON.stringify(name)}`);
  return named[0];
};
const deleteIn = (row: HTMLElement) => row.querySelector('[title="Delete cloud backup"]') as HTMLButtonElement;
const off = (e: HTMLElement) => (e as HTMLButtonElement).disabled;

/** A competition to back up, and the cloud's list held from the first request on. */
const backupCup = async (host: FrameModules['host'], t: T) => {
  await withContext(() => cup('Backup Cup', { targets: ONE_TARGET, threadMessages: POSTS }), ROSTER)(host, t);
  hold(t, LIST);
};

describe('the cloud backup card', () => {
  it('says "Loading backups…" until the list is in, then lists them', async () => {
    await play({
      url: '/host/configurations',
      before: backupCup,
      run: async ({ t, page }) => {
        expect(waiting(t, LIST)).toHaveLength(1);
        expect(cloudCard()).toContain('Loading backups…');
        expect(rowNames()).toEqual([]);
        // The button doesn't wait for the list.
        expect(off(button('Back up now'))).toBe(false);
        letGo(t);
        await turns(page);
        expect(cloudCard()).not.toContain('Loading backups…');
        expect(rowNames()).toEqual(['Spring Cup']);
      },
    });
  });

  it('after "Back up now", with the list still out: the button is back and the notice shows, and the list follows', async () => {
    await play({
      url: '/host/configurations',
      before: backupCup,
      run: async ({ t, page }) => {
        letGo(t);
        await turns(page);
        click(button('Back up now'));
        expect(off(button('Backing up…'))).toBe(true);
        expect(off(button('Restore', { within: backupRow('Spring Cup') }))).toBe(true);
        // The backup itself has answered once the card asks for the list again.
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1 && asked(t, LIST).length === 2);
        expect(off(button('Back up now'))).toBe(false);
        expect(cloudCard()).toContain('Backed up to the cloud.');
        expect(off(button('Restore', { within: backupRow('Spring Cup') }))).toBe(false);
        expect(off(deleteIn(backupRow('Spring Cup')))).toBe(false);
        // What the list had stays until the new one is in.
        expect(rowNames()).toEqual(['Spring Cup']);
        letGo(t);
        await turns(page);
        expect(rowNames()).toEqual(['Spring Cup', 'Backup Cup']);
        expect(cloudCard()).toContain('Backed up to the cloud.');
      },
    });
  });

  it('after "Back up now" with no backups yet and a list that never answers: the button is back, the notice shows, and the list says it is loading', async () => {
    await play({
      url: '/host/configurations',
      before: async (host, t) => {
        t.control.edit((state) => void state.backups.delete(CAST.owner.id));
        await backupCup(host, t);
      },
      run: async ({ t, page }) => {
        letGo(t);
        await turns(page);
        expect(cloudCard()).toContain('No cloud backups yet.');
        t.control.latency('never', LIST);
        click(button('Back up now'));
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1);
        for (const moment of ['as the backup answered', 'much later']) {
          expect(off(button('Back up now')), moment).toBe(false);
          expect(cloudCard(), moment).toContain('Backed up to the cloud.');
          expect(cloudCard(), moment).toContain('Loading backups…');
          expect(cloudCard(), moment).not.toContain('No cloud backups yet.');
          letGo(t);
          await turns(page, 40);
        }
        expect(waiting(t, LIST)).toHaveLength(1);
        // The card still works: another backup goes up, and says so.
        click(button('Back up now'));
        expect(off(button('Backing up…'))).toBe(true);
        await until(page, 'the list asked once more', () => asked(t, LIST).length === 3);
        expect(off(button('Back up now'))).toBe(false);
      },
    });
  });

  it('after a backup is deleted, with the list still out: every button is back, and the row goes once the list is in', async () => {
    await play({
      url: '/host/configurations',
      before: backupCup,
      run: async ({ t, page }) => {
        letGo(t);
        await turns(page);
        window.confirm = () => true;
        click(deleteIn(backupRow('Spring Cup')));
        expect(off(button('Back up now'))).toBe(true);
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1 && asked(t, LIST).length === 2);
        expect(asked(t, 'DELETE /backups/me/contexts/:ctx').map((r) => r.outcome)).toEqual([204]);
        expect(off(button('Back up now'))).toBe(false);
        expect(off(button('Restore', { within: backupRow('Spring Cup') }))).toBe(false);
        expect(off(deleteIn(backupRow('Spring Cup')))).toBe(false);
        letGo(t);
        await turns(page);
        expect(rowNames()).toEqual([]);
        expect(cloudCard()).toContain('No cloud backups yet.');
      },
    });
  });

  it("a list that can't be fetched: the line that says so, and Try again asks and says it is loading", async () => {
    await play({
      url: '/host/configurations',
      quiet: ['[backup] could not list cloud backups'],
      before: async (host, t) => {
        await backupCup(host, t);
        t.control.fail(LIST, { status: 503 }, { times: 1 });
      },
      run: async ({ t, page }) => {
        expect(cloudCard()).toContain('Loading backups…');
        letGo(t);
        await turns(page);
        expect(cloudCard()).toContain('I couldn’t load your cloud backups just now. They’re still stored, this is only the list. Try again');
        expect(cloudCard()).not.toContain('Loading backups…');
        expect(off(button('Back up now'))).toBe(false);
        click(button('Try again'));
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1);
        expect(cloudCard()).toContain('Loading backups…');
        expect(cloudCard()).not.toContain('I couldn’t load your cloud backups');
        letGo(t);
        await turns(page);
        expect(rowNames()).toEqual(['Spring Cup']);
        expect(cloudCard()).not.toContain('Loading backups…');
      },
    });
  });
});

// ── The onboarding's cloud backups (a brand-new browser) ────────────────────

const RESTORE = 'I already host one — restore it';
/** The onboarding's restore panel: the box under its card. */
const restorePanel = () => words(button(RESTORE, { prefix: true }).nextElementSibling as HTMLElement);

describe("the onboarding's cloud backups", () => {
  it('says "Looking for your backups…" as soon as the restore path opens, then lists them; opened again, it asks again', async () => {
    await play({
      url: '/host/setup',
      before: async (_host, t) => hold(t, LIST),
      run: async ({ t, page }) => {
        // Nothing is asked until the host opens the path.
        expect(asked(t, LIST)).toEqual([]);
        click(button(RESTORE, { prefix: true }));
        // The panel is there at once, with the line: the click isn't kept back until the list answers.
        expect(restorePanel()).toBe('Looking for your backups…');
        await until(page, 'the list asked', () => waiting(t, LIST).length === 1);
        expect(restorePanel()).toBe('Looking for your backups…');
        letGo(t);
        await turns(page);
        expect(restorePanel()).toContain('Spring Cup');
        expect(restorePanel()).not.toContain('Looking for your backups…');
        expect(off(button('Restore'))).toBe(false);
        // Folded and opened again: the line again, while it asks again.
        click(button(RESTORE, { prefix: true }));
        expect(document.body.textContent).not.toContain('Spring Cup');
        click(button(RESTORE, { prefix: true }));
        expect(restorePanel()).toBe('Looking for your backups…');
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1 && asked(t, LIST).length === 2);
        letGo(t);
        await turns(page);
        expect(restorePanel()).toContain('Spring Cup');
      },
    });
  });

  it('with no backups: the line that says where to make one', async () => {
    await play({
      url: '/host/setup',
      before: async (_host, t) => {
        t.control.edit((state) => void state.backups.delete(CAST.owner.id));
        hold(t, LIST);
      },
      run: async ({ t, page }) => {
        click(button(RESTORE, { prefix: true }));
        await until(page, 'the list asked', () => waiting(t, LIST).length === 1);
        expect(restorePanel()).toBe('Looking for your backups…');
        letGo(t);
        await turns(page);
        expect(restorePanel()).toMatch(/^No cloud backups on this account yet\./);
      },
    });
  });

  it("a list that can't be fetched: the line that says so, and Try again asks and says it is looking", async () => {
    await play({
      url: '/host/setup',
      quiet: ['[backup] could not list cloud backups'],
      before: async (_host, t) => {
        hold(t, LIST);
        t.control.fail(LIST, { status: 503 }, { times: 1 });
      },
      run: async ({ t, page }) => {
        click(button(RESTORE, { prefix: true }));
        await until(page, 'the list asked', () => waiting(t, LIST).length === 1);
        letGo(t);
        await turns(page);
        expect(restorePanel()).toBe('I couldn’t load your cloud backups just now. They’re still stored, this is only the list. Try again');
        click(button('Try again'));
        await until(page, 'the list asked again', () => waiting(t, LIST).length === 1);
        expect(restorePanel()).toBe('Looking for your backups…');
        letGo(t);
        await turns(page);
        expect(restorePanel()).toContain('Spring Cup');
        expect(restorePanel()).not.toContain('Looking for your backups…');
      },
    });
  });
});

// ── Setup's TPG bot card ────────────────────────────────────────────────────

const PICK = 'Connect a game you already run';
const THREAD = 'Start it in a Discord thread';
/** The whole card with this title: its header and its body. */
const cardOf = (title: string) => card(title).parentElement?.parentElement?.parentElement as HTMLElement;
const botCard = () => words(cardOf('TPG bot'));
const pressed = (label: string) => button(label, { prefix: true }).getAttribute('aria-pressed');

/** A competition, the bot card unfolded, and the bot's answer about who hosts what held. */
const botCup: Pick<FrameCase, 'url' | 'flags' | 'before'> = {
  url: '/host/setup',
  flags: { botHook: true },
  before: async (host, t) => {
    await withContext(() => cup('Bot Cup'))(host, t);
    hold(t, BOT_ME);
  },
};

describe("Setup's TPG bot card", () => {
  it('says "Asking the bot which games you host…" while it asks, then lists them; the other way in shows at once', async () => {
    await play({
      ...botCup,
      run: async ({ t, page }) => {
        click(card('TPG bot'));
        expect(asked(t, BOT_ME)).toEqual([]);
        click(button(PICK, { prefix: true }));
        // The choice shows at once, with the line: it isn't kept back until the bot answers.
        expect(pressed(PICK)).toBe('true');
        expect(botCard()).toContain('Asking the bot which games you host…');
        await until(page, 'the bot asked', () => waiting(t, BOT_ME).length === 1);
        expect(botCard()).toContain('Asking the bot which games you host…');
        letGo(t);
        await turns(page);
        expect(botCard()).not.toContain('Asking the bot which games you host…');
        expect(botCard()).toContain('Game 1');
        // Away and back: it asks again, and says so.
        click(button(PICK, { prefix: true }));
        expect(pressed(PICK)).toBe('false');
        click(button(PICK, { prefix: true }));
        expect(botCard()).toContain('Asking the bot which games you host…');
        expect(botCard()).not.toContain('Game 1');
        await until(page, 'the bot asked again', () => waiting(t, BOT_ME).length === 1 && asked(t, BOT_ME).length === 2);
        // The other way in, with the bot's answer still out: its form, at once.
        click(button(THREAD, { prefix: true }));
        expect(pressed(THREAD)).toBe('true');
        expect(pressed(PICK)).toBe('false');
        expect(botCard()).not.toContain('Asking the bot which games you host…');
        expect(off(button('Start the game there'))).toBe(true);
        letGo(t);
        await turns(page);
        expect(botCard()).not.toContain('Game 1');
        expect(pressed(THREAD)).toBe('true');
      },
    });
  });

  it("when the bot can't be reached: what it said, and no list", async () => {
    await play({
      ...botCup,
      before: async (host, t) => {
        await botCup.before?.(host, t);
        t.control.fail(BOT_ME, { status: 503 }, { times: 1 });
      },
      run: async ({ t, page }) => {
        click(card('TPG bot'));
        click(button(PICK, { prefix: true }));
        await until(page, 'the bot asked', () => waiting(t, BOT_ME).length === 1);
        expect(botCard()).toContain('Asking the bot which games you host…');
        letGo(t);
        await turns(page);
        expect(botCard()).not.toContain('Asking the bot which games you host…');
        expect(cardOf('TPG bot').querySelectorAll('p.text-accent-orange')).toHaveLength(1);
        expect(botCard()).not.toContain("You don't host a game on the bot yet.");
        expect(botCard()).not.toContain('Game 1');
        // The way in again asks again, and the answer shows.
        click(button(PICK, { prefix: true }));
        click(button(PICK, { prefix: true }));
        expect(cardOf('TPG bot').querySelectorAll('p.text-accent-orange')).toHaveLength(0);
        await until(page, 'the bot asked again', () => waiting(t, BOT_ME).length === 1);
        letGo(t);
        await turns(page);
        expect(botCard()).toContain('Game 1');
      },
    });
  });
});

// ── The Generators page's country list ──────────────────────────────────────

/** A gate on the country list's load: what it returns opens it. */
function holdCountries(): () => void {
  let open: () => void = () => {};
  countries.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return open;
}

describe("the Generators page's countries", () => {
  it('says "Loading country boundaries…" over an empty list until they are in', async () => {
    let open = () => {};
    await play({
      url: '/host/generators',
      before: async (host, t) => {
        await withContext(() => cup('Country Cup'))(host, t);
        open = holdCountries();
      },
      run: async ({ page }) => {
        click(button('Countries'));
        await turns(page);
        expect(document.body.textContent).toContain('Loading country boundaries…');
        expect(document.body.textContent).toContain('No regions.');
        expect(document.body.textContent).not.toContain('Country A');
        open();
        await turns(page);
        expect(document.body.textContent).not.toContain('Loading country boundaries…');
        expect(document.body.textContent).toContain('Country A');
        expect(document.body.textContent).not.toContain('No regions.');
      },
    });
  });

  it("when they can't be loaded: the line goes, the list stays empty, and the page says so in the console", async () => {
    let open = () => {};
    const said: unknown[][] = [];
    await play({
      url: '/host/generators',
      quiet: ['the country outlines failed to load'],
      before: async (host, t) => {
        await withContext(() => cup('Country Cup'))(host, t);
        open = holdCountries();
        countries.fail = true;
      },
      run: async ({ page }) => {
        const { warn } = console;
        console.warn = (...a: unknown[]) => {
          said.push(a);
          warn(...a);
        };
        try {
          click(button('Countries'));
          await turns(page);
          expect(document.body.textContent).toContain('Loading country boundaries…');
          open();
          await turns(page);
        } finally {
          console.warn = warn;
        }
        expect(document.body.textContent).not.toContain('Loading country boundaries…');
        expect(document.body.textContent).toContain('No regions.');
        expect(said.map((a) => a[0])).toContain('[host] the country outlines failed to load:');
        // The page goes on working.
        click(button('World'));
        expect(document.body.textContent).not.toContain('No regions.');
      },
    });
  });
});
