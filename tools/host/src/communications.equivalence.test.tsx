// The host's Communications page, the announcement and export format editors and the Discord preview against
// their recording. Every case in communications.cases.test-utils.ts must give exactly the recorded lines
// (__fixtures__/communications-goldens.json): after every step, where the router is, the tab's title,
// the whole <body>, the form controls' values, the host database's records, the requests and what the
// console said, then what was copied, what window.confirm asked, what the mock's TPG bot was sent and any
// off-site request.
//
// The site is the frame cases' (frame.equivalence.test.tsx's mocks, the same here), with the settings'
// distance unit the case's (communications.site.test-utils.ts). The site's origin is https://tpg.odder.dev,
// as in the recording; "the site's origin" below plays a case on another origin and holds the links to it
// (D60).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/communications-goldens.json';
import { communicationsCases, playCommunications } from './communications.cases.test-utils';
import { expand, type FrameGoldens, type FrameModules } from './frame.cases.test-utils';
import { stamps } from './engine-stamps.test-utils';
import { connectSite } from './site-cases.test-utils';
import { SCORING_ENGINE } from '@tpg-kit/scoring';

const site = vi.hoisted(() => ({ origin: 'https://tpg.odder.dev' }));

// The mocks, declared again for every tab (load, after vi.resetModules): vitest keeps a mocked module
// across a reset, so one declared once would stay the first tab's, with the first tab's Solid under the
// shell's components and stores. Solid 2 doesn't mix copies: a tab's page inside another copy's gate is
// built again at every change the gate hears of.
function mockTheSite(): void {
  vi.doMock('../../../ui/shell/src/api/site-api', async (importOriginal) => {
    const { caseSite } = await import('./frame.site.test-utils');
    return { ...(await importOriginal<object>()), siteApi: () => caseSite().api, siteServers: () => caseSite().servers, siteOrigin: () => site.origin };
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
  vi.doMock('@tpg-kit/shell/settings', async (importOriginal) => {
    const s = await import('./communications.site.test-utils');
    return { ...(await importOriginal<object>()), isPointOnLand: s.isPointOnLand, distanceUnit: s.distanceUnit };
  });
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
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    return { ...real, loadCountryAreas: countryLoader(real.registerCountryAreas) };
  });

  // The frame's placeholders (round.equivalence.test.tsx and submissions.equivalence.test.tsx play the real
  // ones): the round bar on this page, the Round and Submissions sidebars.
  vi.doMock('./host/RoundMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/NextStepBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/HostMap', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/PlayerRoster', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/SubmissionsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/BotGameCard', async () => await import('./frame.placeholders.test-utils'));
  // The Leaderboard, Standings and Contexts pages, the drift bar and the live board's button: the frame's
  // placeholders (publishing.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/LeaderboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ConfigurationsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ScoreboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LeaderboardDriftBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LiveBoardUpdateButton', async () => await import('./frame.placeholders.test-utils'));
}

const goldens = goldenFile as unknown as FrameGoldens;
const cases = communicationsCases();

async function load(): Promise<FrameModules> {
  vi.resetModules();
  mockTheSite();
  connectSite(await import('@tpg-kit/client'));
  // The collapse states in this tab's localStorage, as the shell installs them.
  (await import('@tpg-kit/ui')).setUiPlatform({ storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) } });
  const { mount } = await import('./communications.mount.test-utils');
  const { ServicesFrame } = await import('./frame.services.test-utils');
  const host = await import('./stores/host');
  return {
    host,
    parts: {
      Host: (await import('./Host')).default,
      HostContextMenu: (await import('./HostContextMenu')).default,
      RequireAuth: (await import('@tpg-kit/shell')).RequireAuth,
      Frame: ServicesFrame,
      ExportFormatModal: (await import('./host/ExportFormatModal')).ExportFormatModal,
      exportRows: () => host.liveCurrentRound()?.outcome?.rows ?? [],
    } as FrameModules['parts'],
    mount: mount as FrameModules['mount'],
  };
}

let played: FrameGoldens;
/** Each case's lines, the bodies they name the run's own, as the cases' play numbered them. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/communications-goldens.json', {
  ids: cases.map((c) => c.name),
  format: { build: (recorded, p) => ({ ...p, bodies: played.bodies, ...Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web', '@solidjs/router'],
});
beforeAll(async () => {
  played = await playCommunications(load);
}, 900_000);
afterAll(() => {
  document.body.innerHTML = '';
});

describe.skipIf(recording())('the goldens', () => {
  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(withoutMeta(goldens))).toEqual(['bodies', ...cases.map((c) => c.name)]);
  });

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });
});

/** A step's lines in a recorded case, its <body> written out: from its "-- step" line to the next. */
function stepOf(g: FrameGoldens, name: string, step: string): string {
  const lines = expand(g, name);
  const i = lines.indexOf(`-- ${step}`);
  if (i === -1) throw new Error(`no step "${step}" in "${name}"`);
  const j = lines.findIndex((l, k) => k > i && l.startsWith('-- '));
  return lines.slice(i, j === -1 ? undefined : j).join('\n');
}
const named = (start: string) => {
  const name = cases.find((c) => c.name.startsWith(start))?.name;
  if (!name) throw new Error(`no case "${start}…"`);
  return name;
};
const SAMPLES = named('communications: the messages as samples');
const MARKDOWN = named('the announcement editor: the name');
const VERIFY_OFF = named('fairDraw off');
const VERIFY_ON = named('fairDraw on');
const LINKS = named('analysisLinks on');
const ON_BOT = named('botHook on');
const EXPORT = named('the export format editor');

describe.skipIf(recording())('what the recording holds', () => {
  it('a message that needs targets is a sample until the round has them; a reminder copies what {missing} lists', () => {
    expect(stepOf(goldens, SAMPLES, 'open')).toContain('"sample preview"');
    expect(stepOf(goldens, SAMPLES, 'copy it')).toMatch(/^clipboard = /m);
    expect(stepOf(goldens, SAMPLES, 'delete it: not sure')).toMatch(/confirm = .*-> no/);
    expect(stepOf(goldens, SAMPLES, 'delete it')).toMatch(/confirm = .*-> yes/);
  });

  it("the Discord preview draws Discord's markdown: headings, subtext, quotes, code, links and timestamps", () => {
    const body = stepOf(goldens, MARKDOWN, 'Discord’s markdown, pasted');
    expect(body).toContain('<pre class="my-1');
    expect(body).toContain('href="https://example.invalid/map"');
    expect(body).toContain('"Today at 00:00"');
    expect(body).toContain('https://tpg.odder.dev/leaderboard/markdown-cup');
  });

  it('fairDraw off: {verify} is not offered, but a message with it renders the link; on, it is offered', () => {
    expect(stepOf(goldens, VERIFY_OFF, 'edit it: the palette')).not.toContain('"verify link"');
    expect(stepOf(goldens, VERIFY_OFF, 'the proof message')).toContain('https://mock.invalid/verify?c=draw-a');
    expect(stepOf(goldens, VERIFY_ON, 'edit it: the palette')).toContain('"verify link"');
  });

  it("the export editor previews @tpg-kit/format's synthetic sample rows (D24)", () => {
    const open = stepOf(goldens, EXPORT, 'open');
    expect(open).toContain('"sample data"');
    for (const name of ['player-a + player-b', 'player-b', 'player-c']) expect(open).toContain(`"${name}`);
  });

  it('the TPG bot: the start post fixed, a reminder that pings who it can, a message posted', () => {
    expect(stepOf(goldens, ON_BOT, 'fix it')).toMatch(/^bot = .*round\.edit_post/m);
    expect(stepOf(goldens, ON_BOT, 'send it')).toMatch(/^bot = .*round\.remind/m);
    expect(stepOf(goldens, ON_BOT, 'post it')).toMatch(/^bot = .*round\.announce/m);
  });
});

describe.skipIf(recording())("the site's settings (D60)", () => {
  it('analysisLinks on: the map link opens Proximity; distances in the case’s unit, miles, on the page, in the editor and in the export', () => {
    expect(stepOf(goldens, LINKS, 'the links message')).toContain('https://tpg.odder.dev/analysis/proximity');
    expect(stepOf(goldens, LINKS, 'the links message')).toContain('https://tpg.odder.dev/leaderboard/link-cup');
    expect(stepOf(goldens, LINKS, 'the links message')).toMatch(/\d mi\b/);
    expect(stepOf(goldens, EXPORT, 'open')).toMatch(/\(mi\)/);
  });

  it("the site's origin: the same case on another origin gives the same lines, its links on that origin", async () => {
    const other = 'https://cup.example.invalid';
    site.origin = other;
    try {
      const again = await playCommunications(
        load,
        cases.filter((c) => c.name === LINKS),
      );
      // The links, and the map link's hint in the editor's palette, which names their address.
      const want = expand(goldens, LINKS).map((line) =>
        line.split('https://tpg.odder.dev').join(other).split('on the map (tpg.odder.dev)').join('on the map (cup.example.invalid)'),
      );
      expect(want.join('\n')).toContain(`${other}/leaderboard/link-cup`);
      expect(want.join('\n')).toContain('on the map (cup.example.invalid)');
      expect(expand(again, LINKS)).toEqual(want);
    } finally {
      site.origin = 'https://tpg.odder.dev';
    }
  }, 300_000);
});

describe('the pages give the recorded lines', () => {
  it.each(cases.map((c) => [c.name] as const))('%s', (name) => {
    if (recorder.record(name, played[name])) return;
    const want = expand(goldens, name);
    const got = expand(played, name);
    const i = want.findIndex((line, k) => line !== got[k]);
    const at = i === -1 && want.length !== got.length ? Math.min(want.length, got.length) : i;
    expect(at === -1 ? null : { line: at + 1, old: want[at], port: got[at], before: want.slice(Math.max(0, at - 3), at) }).toBeNull();
  });
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it('a round the host locks names this engine where it is stored', () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamps.map((s) => s.in))].sort()).toEqual(['record']);
    // Each on a locked round, and every locked round has one.
    for (const s of stamps) {
      expect(s.locked, `${s.in} ${s.round}`).toBe(true);
      expect(s.engine, `${s.in} ${s.round}`).toEqual(SCORING_ENGINE);
    }
  });
});
