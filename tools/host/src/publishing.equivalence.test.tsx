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
import { expand, type FrameGoldens, type FrameModules } from './frame.cases.test-utils';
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
