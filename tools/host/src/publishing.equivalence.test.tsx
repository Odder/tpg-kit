// The host's Leaderboard, Standings and Contexts pages, publishing and the cloud backup card against their
// recording. Every case in publishing.cases.test-utils.ts must give exactly the recorded lines
// (__fixtures__/publishing-goldens.json): after every step, where the router is, the tab's title, the whole <body>, the form
// controls' values, the host database's records, the requests and what the console said, then what was copied,
// asked, said and downloaded, what the mock's TPG bot did and holds, and what the mock's Worker stores for each
// board that changed (its snapshot as JSON, every field but the scoring engine's, below).
//
// The site is the frame cases' (frame.equivalence.test.tsx's mocks, the same here), with a location identifier
// that knows a made-up place for each coordinate (publishing.site.test-utils.ts), and the boards and the Games
// page as tools of the site, so the pages' links into them (D45's amendment: link()) are the recorded paths.
// Two checks besides: the scoring engine its new boards name (D48), and those links on a site without those
// tools.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/publishing-goldens.json';
import { cup, dialog, ONE_TARGET, POSTS, ROSTER, withContext } from './communications.cases.test-utils';
import { button, click, expand, type FrameGoldens, type FrameModules, find, playFrame, typeInto, words } from './frame.cases.test-utils';
import { engines, playPublishing, publishingCases } from './publishing.cases.test-utils';
import { stamps } from './engine-stamps.test-utils';
import { connectSite } from './site-cases.test-utils';

const site = vi.hoisted(() => ({ tools: true }));

// The mocks, declared again for every tab (load, after vi.resetModules): vitest keeps a mocked module
// across a reset, so one declared once would stay the first tab's, with the first tab's Solid under the
// shell's components and stores. Solid 2 doesn't mix copies: a tab's page inside another copy's gate is
// built again at every change the gate hears of.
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
  // And the shell's own reads of them (toolLinkOptions reads the flags' state module, not the entry).
  vi.doMock('../../../ui/shell/src/flags/state', async (importOriginal) => {
    const { caseSite } = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), flagEnabled: (name: string) => caseSite().flags[name] ?? false };
  });
  vi.doMock('@tpg-kit/shell/settings', async (importOriginal) => {
    const s = await import('./round.site.test-utils');
    return {
      ...(await importOriginal<object>()),
      isPointOnLand: s.isPointOnLand,
      distanceUnit: s.distanceUnit,
      mapTheme: s.mapTheme,
      formatDistance: s.formatDistance,
    };
  });
  vi.doMock('@tpg-kit/shell/tracker', async (importOriginal) => {
    const s = await import('./round.site.test-utils');
    return { ...(await importOriginal<object>()), trackerSheetUrl: s.trackerSheetUrl };
  });
  vi.doMock('@tpg-kit/shell/aliases', async (importOriginal) => {
    const s = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), aliasMapReady: s.aliasMapReady, resolveHandle: s.resolveHandle, ensureAliasMap: s.ensureAliasMap };
  });
  // The boards and the Games page, as their manifests name their routes (tools/boards, tools/games): what the
  // pages' links ask link() for. Off (site.tools false), the site ships neither.
  vi.doMock('../../../ui/shell/src/site', async (importOriginal) => {
    const page = () => Promise.resolve({ default: () => null });
    const tools = [
      {
        id: 'boards',
        title: 'Leaderboard',
        description: 'The public board.',
        status: 'unlisted',
        routes: [{ path: '/leaderboard/:slug/:tab?/:sub?', component: page, standalone: true, name: 'board' }],
      },
      { id: 'games', title: 'Games', description: 'The Games page.', status: 'stable', routes: [{ path: '/games', component: page, name: 'overview' }] },
    ];
    return { ...(await importOriginal<object>()), installedSite: () => ({ name: "Cellery's TPG Tools", tools: site.tools ? tools : [] }) };
  });
  vi.doMock('@tpg-kit/import', async (importOriginal) => {
    const s = await import('./publishing.site.test-utils');
    return { ...(await importOriginal<object>()), preloadBoundaries: s.preloadBoundaries, identifyLocationsBatch: s.identifyLocationsBatch };
  });
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    return { ...real, loadCountryAreas: countryLoader(real.registerCountryAreas) };
  });

  // What these pages don't show (the Round and Submissions sidebars, the map, the roster card, Setup's bot card):
  // the frame's placeholders (their own cases play the real ones). The round bar, the formula, eliminations and
  // pairings cards, the export format editor and the KML tracker note on the Leaderboard page are the real ones.
  vi.doMock('./host/RoundMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/HostMap', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/PlayerRoster', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/SubmissionsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/BotGameCard', async () => await import('./frame.placeholders.test-utils'));
}

const goldens = goldenFile as unknown as FrameGoldens;
const cases = publishingCases();

async function load(): Promise<FrameModules> {
  vi.resetModules();
  mockTheSite();
  connectSite(await import('@tpg-kit/client'));
  // The collapse states in this tab's localStorage, as the shell installs them.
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
    } as FrameModules['parts'],
    mount: mount as FrameModules['mount'],
  };
}

let played: FrameGoldens;
/** Each case's lines, the bodies they name the run's own, as the cases' play numbered them. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/publishing-goldens.json', {
  ids: cases.map((c) => c.name),
  format: { build: (recorded, p) => ({ ...p, bodies: played.bodies, ...Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web', '@solidjs/router'],
});
let named: unknown[];
let stamped: typeof stamps;
beforeAll(async () => {
  played = await playPublishing(load);
  named = [...engines];
  stamped = [...stamps];
}, 900_000);
afterAll(() => {
  document.body.innerHTML = '';
});

/** A step's lines in a recorded case, its <body> written out: from its "-- step" line to the next. */
function stepOf(g: FrameGoldens, name: string, step: string): string {
  const lines = expand(g, name);
  const i = lines.indexOf(`-- ${step}`);
  if (i === -1) throw new Error(`no step "${step}" in "${name}"`);
  const j = lines.findIndex((l, k) => k > i && l.startsWith('-- '));
  return lines.slice(i, j === -1 ? undefined : j).join('\n');
}
const caseNamed = (start: string) => {
  const name = cases.find((c) => c.name.startsWith(start))?.name;
  if (!name) throw new Error(`no case "${start}…"`);
  return name;
};
const PUBLISHING = caseNamed('publishing: the dialog');
const ON_BOT = caseNamed('a game on the TPG bot');

describe.skipIf(recording())('the goldens', () => {
  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(withoutMeta(goldens))).toEqual(['bodies', ...cases.map((c) => c.name)]);
  });

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });
});

describe.skipIf(recording())('what the recording holds', () => {
  it('a publish stores the board and its snapshot, an update changes it, the drift bar shows a change and goes once pushed', () => {
    expect(stepOf(goldens, PUBLISHING, 'publish it')).toMatch(/^board spring-final snapshot = /m);
    expect(stepOf(goldens, PUBLISHING, 'update the live board')).toMatch(/^board spring-final snapshot = /m);
    expect(stepOf(goldens, PUBLISHING, 'a page hidden: the drift bar')).toContain('You have changes that affect the leaderboard');
    expect(stepOf(goldens, PUBLISHING, 'update now')).not.toContain('You have changes that affect the leaderboard');
    expect(stepOf(goldens, PUBLISHING, 'unpublish it')).toMatch(/^board spring-final-2026 = "gone"/m);
  });

  it('a listing approved on the Worker shows the board as on the Games page, with its link, and it can come off', () => {
    const listed = stepOf(goldens, PUBLISHING, 'the page again: listed');
    expect(listed).toContain('"Remove from Games page"');
    expect(listed).toContain('href="/games"');
    expect(stepOf(goldens, PUBLISHING, 'off the Games page')).toContain('"Request listing"');
  });

  it("the live round: a read-only key minted on the bot and handed to the board's server, then revoked", () => {
    expect(stepOf(goldens, ON_BOT, 'publish it')).toMatch(/^board bot-board-cup live = \{"guildId":"guild-a"/m);
    expect(stepOf(goldens, ON_BOT, 'publish it')).toMatch(/^bot keys = .*"read:submissions"/m);
    expect(stepOf(goldens, ON_BOT, 'update the board')).toMatch(/^board bot-board-cup live = null/m);
    expect(stepOf(goldens, ON_BOT, 'update the board')).toMatch(/^bot keys = .*"revokedAt":"/m);
  });
});

describe('the pages give the recorded lines', () => {
  it.each(cases.map((c) => [c.name] as const))('%s', (name) => {
    if (recorder.record(name, played[name])) return;
    const want = expand(goldens, name);
    const got = expand(played, name);
    const i = want.findIndex((line, k) => line !== got[k]);
    const at = i === -1 && want.length !== got.length ? Math.min(want.length, got.length) : i;
    expect(at === -1 ? null : { line: at + 1, golden: want[at], now: got[at], before: want.slice(Math.max(0, at - 3), at) }).toBeNull();
  });
});

describe.skipIf(recording())('beyond the recording', () => {
  it('names its scoring engine on every board it bakes (D48), the field the golden leaves out', () => {
    expect(named.length).toBeGreaterThan(3);
    for (const engine of named) expect(engine).toEqual({ ...SCORING_ENGINE });
  });

  it("on a site without the boards and the Games page, their links keep their words and lose their href (D45's amendment)", async () => {
    site.tools = false;
    try {
      const again = await playPublishing(
        load,
        cases.filter((c) => c.name === PUBLISHING),
      );
      const body = stepOf(again, PUBLISHING, 'the Games page: request a listing');
      expect(body).not.toContain('href="/leaderboard/');
      expect(body).not.toContain('href="/games"');
      // The board's address and the Games page's name, as words.
      expect(body).toContain('"/leaderboard/"');
      expect(body).toContain('"spring-final"');
      expect(body).toContain('"Games page"');
      expect(stepOf(goldens, PUBLISHING, 'the Games page: request a listing')).toContain('href="/leaderboard/spring-final"');
    } finally {
      site.tools = true;
    }
  }, 300_000);
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it('a round the host locks names this engine where it is stored, in a context it exports, and on the boards it bakes', () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamped.map((s) => s.in))].sort()).toEqual(['record', 'snapshot', 'yaml']);
    // Each on a locked round (a board's: or its live one), and every such round has one.
    for (const s of stamped) {
      expect(s.locked || s.in === 'snapshot', `${s.in} ${s.round}`).toBe(true);
      expect(s.engine, `${s.in} ${s.round}`).toEqual(SCORING_ENGINE);
    }
  });
});

// Cases of their own, off the recording: what each checks, it checks as it goes.
describe.skipIf(recording())('beyond the recording: the Publish dialog', () => {
  const labelled = (text: string) => find('label', text, { prefix: true }).querySelector('input') as HTMLInputElement;
  const turns = async (flush: () => void) => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
    flush();
  };
  const until = async (what: string, ready: () => boolean) => {
    for (let i = 0; i < 1_000 && !ready(); i++) await new Promise((r) => setTimeout(r, 10));
    if (!ready()) throw new Error(`still waiting for ${what}`);
  };

  it("what the host has entered stays theirs: a name changed elsewhere, and the board's pointer moving, replace none of it", async () => {
    await playFrame(load, [
      {
        name: 'the publish dialog, the competition changing under it',
        url: '/host/leaderboard',
        before: withContext(
          () => cup('Existing Cup', { targets: ONE_TARGET, threadMessages: POSTS, published: { slug: 'list-cup', lastUpdated: 1, status: 'live' } }),
          ROSTER,
        ),
        run: async ({ host, page }) => {
          click(button('Publish settings…'));
          await until("the board's own settings", () => !(button('Update board', { within: dialog() }) as HTMLButtonElement).disabled);
          page.flush();
          expect([labelled('Title').value, labelled('Public URL').value]).toEqual(['Existing Cup', 'list-cup']);
          typeInto(labelled('Title'), 'A title of my own');
          typeInto(labelled('Public URL'), 'my-own-url');

          // As another tab would: the competition renamed, and the board's pointer rewritten as finished, with photos.
          host.renameContext(host.activeContextId(), 'Renamed Cup');
          host.setContextPublished({ slug: 'list-cup', lastUpdated: 2, status: 'final', includeImages: true });
          await turns(page.flush);
          expect(host.working.name).toBe('Renamed Cup');
          expect(host.working.published).toMatchObject({ status: 'final', includeImages: true });
          expect([labelled('Title').value, labelled('Public URL').value]).toEqual(['A title of my own', 'my-own-url']);
          expect(labelled('Mark as finished').checked).toBe(false);
          expect(labelled('Include submission screenshots').checked).toBe(false);

          // The board moved to another URL elsewhere: the dialog reads its settings again, and the URL typed stays.
          host.updateContextPublished({ slug: 'moved-cup' }, host.activeContextId());
          await turns(page.flush);
          expect(host.working.published?.slug).toBe('moved-cup');
          expect([labelled('Title').value, labelled('Public URL').value]).toEqual(['A title of my own', 'my-own-url']);
        },
      },
    ]);
  }, 120_000);

  it("the Games row, after a listing change with the board's state still on its way: its button is back at once", async () => {
    /** A latency the cases keep the timer of (five seconds or more), and no other timer has. */
    const HELD = 77_000;
    const META = 'GET /leaderboards/:slug/meta';
    const LISTING = 'POST /leaderboards/:slug/listing';
    await playFrame(load, [
      {
        name: 'the Games row, its state held',
        url: '/host/leaderboard',
        // The mock's own board on the Games page: public, in a server, listed and approved.
        before: withContext(
          () => cup('Listed Cup', { targets: ONE_TARGET, threadMessages: POSTS, published: { slug: 'spring-cup', lastUpdated: 1, status: 'live' } }),
          ROSTER,
        ),
        run: async ({ t, page }) => {
          const asked = (route: string) => t.control.requests().filter((r) => r.route === route);
          await until('the row', () => !!document.body.textContent?.includes('Remove from Games page'));
          page.flush();
          t.control.latency(HELD, META);
          const before = asked(META).length;
          click(button('Remove from Games page'));
          expect((button('Removing…') as HTMLButtonElement).disabled).toBe(true);
          // The change itself has answered once the row asks for the board's state again.
          await until('the state asked again', () => asked(META).length > before && asked(META).at(-1)?.outcome === 'network');
          await turns(page.flush);
          expect(asked(LISTING).map((r) => r.outcome)).toEqual([200]);
          // The button is back, over what the row last knew, until the answer is in.
          expect((button('Remove from Games page') as HTMLButtonElement).disabled).toBe(false);
          for (const timer of t.timers.filter((x) => x.kind === 'timeout' && x.ms === HELD)) {
            t.timers.splice(t.timers.indexOf(timer), 1);
            timer.run();
          }
          await until('the row moved on', () => !!document.body.textContent?.includes('Request listing'));
        },
      },
    ]);
  }, 120_000);

  it('a publish that finishes while the dialog is closed shows its panel when the dialog opens again, and Done clears it', async () => {
    /** A latency the cases keep the timer of (five seconds or more), and no other timer has. */
    const HELD = 77_000;
    const PUBLISH = 'PUT /leaderboards/:slug';
    const LIVE = 'Live! Your leaderboard is published.';
    // Drawn anywhere in the world: a board's seed pool is sampled from its own draw, and a draw on land needs the coastline.
    const worldCup = (name: string) => {
      const c = cup(name, { targets: ONE_TARGET, threadMessages: POSTS });
      return {
        ...c,
        generation: { ...c.generation, area: 'world' },
        generators: c.generators?.map((g) => ({ ...g, settings: { ...g.settings, area: 'world' } })),
      } as typeof c;
    };
    await playFrame(load, [
      {
        name: 'published while the dialog was closed',
        url: '/host/leaderboard',
        before: async (host, t) => {
          await withContext(() => worldCup('Closed Cup'), ROSTER)(host, t);
          t.control.latency(HELD, PUBLISH);
        },
        run: async ({ t, host, page }) => {
          click(button('Publish public board…'));
          click(button('Publish', { within: dialog() }));
          await until('the board on its way', () => t.control.requests().some((r) => r.route === PUBLISH && r.outcome === 'network'));
          page.flush();
          expect(words(dialog())).toContain('Publishing…');
          // Closed with the board still on its way: a click on the backdrop.
          click(dialog().previousElementSibling as HTMLElement);
          expect(document.body.querySelector('[role="dialog"]')).toBeNull();
          for (const timer of t.timers.filter((x) => x.kind === 'timeout' && x.ms === HELD)) {
            t.timers.splice(t.timers.indexOf(timer), 1);
            timer.run();
          }
          await until('the board published', () => !!host.hostNow.published()?.slug);
          await turns(page.flush);
          expect(document.body.querySelector('[role="dialog"]')).toBeNull();

          click(button('Publish settings…'));
          expect(words(dialog())).toContain(LIVE);
          click(button('Done', { within: dialog() }));
          expect(document.body.querySelector('[role="dialog"]')).toBeNull();
          // Closed by the host: the next time it's the form again.
          click(button('Publish settings…'));
          expect(words(dialog())).not.toContain(LIVE);
          expect(labelled('Title').value).toBe('Closed Cup');
        },
      },
    ]);
  }, 120_000);
});
