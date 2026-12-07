// The Host pages over the shell's own stores, with Solid's attribution switched on: no Solid diagnostic.
//
// The other suites can't see two kinds of diagnostic, and a browser run found both kinds here:
//
// - A reactive value of the shell's read where nothing tracks it. Those suites give the pages plain
//   stand-ins for the shell's flags (`flagEnabled`), settings and location identifier, so a read of one
//   in a component's body or in an effect's second half touches no signal. Here the flags and the
//   settings are the shell's own signals, and the platform is installed by the shell's own
//   `installPlatform`, so the geocoder asks the settings for its source as it does on the site.
// - What Solid's attribution engine reports (a list whose rows are built again for the same records,
//   an effect that writes what it reads, state relayed through an effect a flush late). The dev
//   server's plugin switches that engine on, and never under vitest. Here each tab switches it on.
//
// The site, the platform and the mount are the frame cases' (frame.cases.test-utils.ts' playFrame); the
// sign-in and the site's client stay the cases' (the mock backend, signed in as one of its cast). The
// pages are the real ones: Setup with its TPG bot card and roster, Generators, the round bar,
// Submissions with Review (its map ui/map's recording MapLibre fake, as in the submissions suite),
// Standings, Leaderboard, Communications, Contexts and the context menu. Two are not: the Round page
// and the map beside the pages, which need the installed site and MapLibre's own layers. For those a
// browser is the only witness. The fixtures are synthetic (D24): the mock's cast, its game on the bot
// and its posts.
import { describe, expect, it, vi } from 'vitest';
import { cup, GAME_LINK, ROSTER, withContext } from './communications.cases.test-utils';
import { button, click, type FrameCase, type FrameGoldens, type FrameModules, one, playFrame, titled } from './frame.cases.test-utils';
import { caseSite, connectSite } from './site-cases.test-utils';
import { press, recorders } from './submissions.cases.test-utils';

// The mocks, declared again for every tab (load, after vi.resetModules), as the other suites declare
// theirs. No mock of @tpg-kit/shell/flags, @tpg-kit/shell/settings or @tpg-kit/import: those are the point.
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
  vi.doMock('@tpg-kit/shell/aliases', async (importOriginal) => {
    const s = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), aliasMapReady: s.aliasMapReady, resolveHandle: s.resolveHandle, ensureAliasMap: s.ensureAliasMap };
  });
  vi.doMock('@tpg-kit/shell', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    installedSite: () => ({ name: "Cellery's TPG Tools" }),
  }));
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    return { ...real, loadCountryAreas: countryLoader(real.registerCountryAreas) };
  });
  // Review's map: the probe over @tpg-kit/map's MapContext, drawing on ui/map's recording fake.
  vi.doMock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
  vi.doMock('@tpg-kit/map', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/map')>();
    const { makeReviewMapProbe } = await import('./review-map.test-utils');
    return { ...real, Map: makeReviewMapProbe(real.MapProvider) };
  });
  // The Round page and the map beside the pages: the frame's placeholders (see the top).
  vi.doMock('./host/RoundMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/HostMap', async () => await import('./frame.placeholders.test-utils'));
}

async function load(): Promise<FrameModules> {
  vi.resetModules();
  mockTheSite();
  connectSite(await import('@tpg-kit/client'));

  // The shell's stores, started as the site install starts them (ui/shell's site.ts): the flags from
  // what's stored (the case's), the stored settings, then the platform with the settings' own getters.
  localStorage.setItem('tpg_flags', JSON.stringify(caseSite().flags));
  const { default: tool } = await import('./tool');
  (await import('../../../ui/shell/src/flags/state')).startFlags((tool.flags ?? []) as never);
  const settings = await import('../../../ui/shell/src/settings/settings');
  settings.startSettings();
  (await import('../../../ui/shell/src/platform')).installPlatform(
    {
      name: "Cellery's TPG Tools",
      description: 'The cases’ site.',
      home: '/host/round',
      nav: [],
      tools: [],
      platform: { dataUrl: 'https://example.invalid/data' },
    } as never,
    { computeBackend: settings.computeBackend, geocodingSource: settings.geocodingSource },
  );

  // Solid's attribution engine, switched on as the dev server's plugin switches it on in a browser (its
  // performance tracks' own hold): no log of every re-run and no cost checks. What it finds arrives as
  // diagnostics, on console.warn. With the cost checks on it also says which memos make a new, equal
  // value at every run and which read hundreds of sources: advice the site doesn't print, so not this
  // test's.
  (await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });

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
    askForReview: (await import('./host/review-request')).askForReview,
  };
}

/**
 * What a played case's console said, with the step each line came after: Solid's diagnostics (the code
 * and its first words), and every other error.
 */
function said(played: FrameGoldens, name: string): { diagnostics: string[]; errors: string[] } {
  const diagnostics: string[] = [];
  const errors: string[] = [];
  let step = '';
  for (const line of played[name] ?? []) {
    if (line.startsWith('-- ')) step = line;
    const quoted = /^said = (.*)$/.exec(line);
    if (!quoted) continue;
    const text = String(JSON.parse(quoted[1]));
    const code = /\[[A-Z][A-Z_]{7,}\]/.exec(text);
    if (!code) {
      if (text.startsWith('console.error')) errors.push(`${step}: ${text.split('\n')[0].slice(0, 260)}`);
      continue;
    }
    // Under each diagnostic Solid prints where to read about it: those lines aren't one more.
    if (/^console\.\w+ \[[A-Z_]+\] (what it means|agent repair|deeper evidence)/.test(text)) continue;
    diagnostics.push(`${step}: ${text.slice(text.indexOf(code[0]), text.indexOf(code[0]) + 260).split('\n')[0]}`);
  }
  return { diagnostics, errors };
}

const NAME = 'the Host pages over the shell’s own flags and settings';
const reviewIsOpen = () => !!document.body.textContent?.includes('Review submissions');

/** Every page, the bot hook on and a game linked, Review on the bot's posts, and the contexts changing under their lists. */
function everyPage(seen: Record<string, unknown>): FrameCase {
  const standIns = new Set<string>();
  return {
    name: NAME,
    url: '/host/setup',
    menu: true,
    flags: { botHook: true, fairDraw: true, pairingFormats: true },
    before: async (host, t) => {
      await withContext(() => cup('Other Cup'))(host, t);
      await withContext(
        () => cup('Linked Cup'),
        ROSTER,
        (h) => h.setBotLink(GAME_LINK),
      )(host, t);
    },
    ...recorders(),
    // The geocoder's data isn't there (the cases reach no network), which it says once.
    quiet: ['[PERF:WARNING]', '[Geocoder]', 'Failed to load'],
    run: async ({ step, host, page, tab }) => {
      seen.botCard = !!document.body.textContent?.includes('TPG bot');
      await step('the Submissions page: the posts come from the bot', () => page.go('/host/submissions'));
      seen.botPosts = host.threadMessages().filter((m) => m.source === 'bot').length;

      // Review, as the round bar asks for it, then through the posts and back.
      seen.reviewOpenBefore = reviewIsOpen();
      await step('the round bar asks for Review', () => tab.askForReview?.());
      seen.reviewOpened = reviewIsOpen();
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) await step(`Review: ${key}`, () => press(key));
      await step('Review closed', () => press('Escape'));
      seen.reviewClosed = !reviewIsOpen();
      await step('asked for again', () => tab.askForReview?.());
      seen.reviewOpenedAgain = reviewIsOpen();
      await step('and closed', () => press('Escape'));

      // The Contexts page, and its lists while the contexts change under them.
      await step('the Contexts page', () => page.go('/host/configurations'));
      seen.contextRows = [...document.body.querySelectorAll('button.font-semibold')].length;
      const other = host.contexts().find((c) => c.name === 'Other Cup');
      await step('another context renamed, as another tab would', () => host.renameContext(other?.id ?? '', 'Other Cup, renamed'));
      await step('and a season set on it', () => {
        host.switchContext(other?.id ?? '');
        host.setContextSeason(4);
      });
      await step('the context menu, open while a context is renamed', () => {
        click(titled('Switch context'));
        host.renameContext(other?.id ?? '', 'Other Cup');
      });
      await step('the linked one picked', () => click(button('Linked Cup', { within: one('div.fixed.w-56') })));

      for (const path of ['/host/generators', '/host/round', '/host/scoreboard', '/host/leaderboard', '/host/communications', '/host/setup']) {
        await step(path, () => page.go(path));
        for (const found of (document.body.textContent ?? '').matchAll(/A stand-in for [^.]+\./g)) standIns.add(found[0]);
      }
      seen.standIns = [...standIns].sort();
    },
  };
}

describe('the Host pages over the shell’s own stores, with Solid’s attribution on', () => {
  it('draw no Solid diagnostic and no error: opened with the bot hook on and a game linked, Review asked for twice and stepped through on the bot’s posts, the contexts changed under their list and their menu, every page visited', async () => {
    const seen: Record<string, unknown> = {};
    const played = await playFrame(load, [everyPage(seen)]);
    // The run did what it says: the flag's card on Setup, posts from the bot, Review opened by each ask
    // and by nothing else, two contexts listed, and every page the real one but the Round page and the map.
    expect(seen).toEqual({
      botCard: true,
      botPosts: expect.any(Number),
      reviewOpenBefore: false,
      reviewOpened: true,
      reviewClosed: true,
      reviewOpenedAgain: true,
      contextRows: 2,
      standIns: ['A stand-in for the Round page.', 'A stand-in for the map.'],
    });
    expect(seen.botPosts).toBeGreaterThan(1);
    expect(said(played, NAME)).toEqual({ diagnostics: [], errors: [] });
  }, 120_000);
});
