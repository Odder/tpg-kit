// The host's frame, Setup and Generators pages, the wizard, the onboarding and the context menu against
// their recording. Every case in frame.cases.test-utils.ts must give exactly the recorded lines
// (__fixtures__/frame-goldens.json): after every step, where the router is, the tab's title, the whole
// <body>, the form controls' values, the host database's records, the requests and what the console said.
//
// The site is the case's (site-cases.test-utils.ts): the shell's api, sign-in, flags, aliases and site
// name are mocked over it (frame.site.test-utils.ts), the gate is the shell's RequireAuth (what its
// guarded() wraps every /host/* route in), the server picker's services come from the test's Frame
// (frame.services.test-utils.tsx), and the country list and the location identifier are the cases' made-up
// ones. The land check is the store cases' ("north of the equator is land"). The other host pages are
// placeholders (frame.placeholders.test-utils.tsx).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/frame-goldens.json';
import { button, click, expand, type FrameGoldens, type FrameModules, frameCases, one, playFrame, typeInto } from './frame.cases.test-utils';
import { connectSite } from './site-cases.test-utils';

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
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    return { ...real, loadCountryAreas: countryLoader(real.registerCountryAreas) };
  });
  // The Round page, the round bar, the map and the roster card: placeholders (round.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/RoundMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/NextStepBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/HostMap', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/PlayerRoster', async () => await import('./frame.placeholders.test-utils'));

  // The Submissions page and Setup's TPG bot card: placeholders (submissions.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/SubmissionsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/BotGameCard', async () => await import('./frame.placeholders.test-utils'));

  // The Communications page: a placeholder (communications.equivalence.test.tsx plays the real one).
  vi.doMock('./host/CommunicationsMode', async () => await import('./frame.placeholders.test-utils'));
  // The Leaderboard, Standings and Contexts pages, the drift bar and the live board's button: placeholders
  // (publishing.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/LeaderboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ConfigurationsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ScoreboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LeaderboardDriftBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LiveBoardUpdateButton', async () => await import('./frame.placeholders.test-utils'));
}

const goldens = goldenFile as unknown as FrameGoldens;
const cases = frameCases();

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
    },
    mount,
  };
}

let played: FrameGoldens;
/** Each case's lines, the bodies they name the run's own, as the cases' play numbered them. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/frame-goldens.json', {
  ids: cases.map((c) => c.name),
  format: { build: (recorded, p) => ({ ...p, bodies: played.bodies, ...Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web', '@solidjs/router'],
});
beforeAll(async () => {
  played = await playFrame(load);
}, 600_000);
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
const GATE = 'the gate: signed out, then signed in, then out again';
const OFF = 'setup: the cards, with the pairing formats off';
const ON = 'setup: the competition card, with the pairing formats on';
const KEPT = 'setup: a tournament the context already plays, with the pairing formats off';
const LIBRARY = 'the generator library: add, rename, edit, select, duplicate and delete';
const MENU = 'the context menu: switch, close, and a blank context';
const WIZARD = 'a new context through the wizard, from the onboarding';
const PAGES = 'every page of the frame';

describe.skipIf(recording())('what the recording holds', () => {
  it('the gate: signed out, the sign-in; signed in, the host (a fresh browser: the onboarding); signed out, the gate again', () => {
    expect(stepOf(goldens, GATE, 'open')).toContain('"You need to be logged in to access this"');
    expect(stepOf(goldens, GATE, 'open')).not.toContain('"Host your own TPG"');
    expect(stepOf(goldens, GATE, 'signed in')).toContain('"Host your own TPG"');
    expect(stepOf(goldens, GATE, 'signed in')).toContain(`title = "Host · Setup · Cellery's TPG Tools"`);
    expect(stepOf(goldens, GATE, 'signed out')).toContain('"You need to be logged in to access this"');
    expect(stepOf(goldens, GATE, 'signed out')).not.toContain('"Host your own TPG"');
  });

  it('pairingFormats off: the three pairing formats say "soon" and picking one changes nothing; on, each can be picked', () => {
    expect(stepOf(goldens, OFF, 'open the competition card')).toContain('"soon"');
    expect(stepOf(goldens, OFF, 'open the competition card')).toContain('title="Tournament — not available yet"');
    expect(stepOf(goldens, OFF, 'a pairing format is not offered')).toMatch(/ {2}ctx:\S+ unchanged/);
    expect(stepOf(goldens, OFF, 'a gauntlet')).toContain('"mode":"gauntlet"');
    expect(stepOf(goldens, ON, 'open the competition card')).not.toContain('"soon"');
    expect(stepOf(goldens, ON, 'a tournament')).toContain('"mode":"tournament"');
    expect(stepOf(goldens, ON, 'swiss, over 5 rounds')).toContain('"mode":"swiss"');
    expect(stepOf(goldens, ON, 'a group stage')).toContain('"mode":"group"');
  });

  it('pairingFormats off, a context already playing a tournament keeps it until it leaves (flags gate creating, not honouring)', () => {
    expect(stepOf(goldens, KEPT, 'open the competition card')).not.toContain('title="Tournament — not available yet"');
    expect(stepOf(goldens, KEPT, 'open the competition card')).toContain('title="Swiss — not available yet"');
    expect(stepOf(goldens, KEPT, 'tournament again (no change)')).toContain('"format":{"mode":"tournament"}');
    expect(stepOf(goldens, KEPT, 'back to standard')).toContain('"mode":"standard"');
    expect(stepOf(goldens, KEPT, 'tournament is not offered any more')).toMatch(/ {2}ctx:\S+ unchanged/);
  });

  it('the generator library: a new one, renamed and edited, another picked, duplicated, and deleted only once confirmed', () => {
    expect(stepOf(goldens, LIBRARY, 'a new generator')).toContain('"Generator 2"');
    expect(stepOf(goldens, LIBRARY, 'save')).toContain('"name":"Coast run"');
    expect(stepOf(goldens, LIBRARY, 'three per round')).toContain('"targetCount":3');
    expect(stepOf(goldens, LIBRARY, 'countries')).toContain('"Country A"');
    expect(stepOf(goldens, LIBRARY, 'duplicate it')).toContain('"Generator 1 (copy)"');
    expect(stepOf(goldens, LIBRARY, 'delete it: no')).toMatch(/ {2}ctx:\S+ unchanged/);
    expect(stepOf(goldens, LIBRARY, 'delete it: yes')).not.toMatch(/ {2}ctx:\S+ unchanged/);
  });

  it('the context menu switches the tab’s context (?ctx=) and makes a blank one; the wizard lands on Generators', () => {
    expect(stepOf(goldens, MENU, 'open the menu')).toContain('"New context…"');
    const ctxOf = (step: string) => /where = "\/host\/setup\?ctx=([^"]+)"/.exec(stepOf(goldens, MENU, step))?.[1];
    expect(ctxOf('pick Cup A')).not.toBe(ctxOf('open the menu'));
    expect(stepOf(goldens, MENU, 'a name, then a blank context')).toContain('"name":"Cup C"');
    expect(stepOf(goldens, WIZARD, 'create and open Generators')).toMatch(/where = "\/host\/generators\?ctx=/);
    expect(stepOf(goldens, WIZARD, 'create and open Generators')).toContain('"name":"Synthetic Cup"');
  });

  it("every /host/* page: its title, and the other pages' placeholders", () => {
    const titles = ['generators', 'round', 'communications', 'submissions', 'leaderboard', 'scoreboard', 'configurations'].map(
      (p) => /title = "([^"]*)"/.exec(stepOf(goldens, PAGES, `/host/${p}`))?.[1],
    );
    expect(titles).toEqual(
      ['Generators', 'Round', 'Communications', 'Submissions', 'Leaderboard', 'Standings', 'Contexts'].map((l) => `Host · ${l} · Cellery's TPG Tools`),
    );
    expect(stepOf(goldens, PAGES, '/host/round')).toContain(`"A stand-in for the Round page."`);
    expect(stepOf(goldens, PAGES, '/host/communications')).toContain(`"A stand-in for the Communications page."`);
  });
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

describe.skipIf(recording())('beyond the recording', () => {
  it('the wizard opened again after a run that was left starts clean: nothing of that run is in the next one', async () => {
    const numbers = () => [...document.body.querySelectorAll('input[type="number"]')].map((e) => (e as HTMLInputElement).value);
    const on = (label: string) => button(label).className.includes('bg-accent-blue');
    /** One event, then a turn, as two clicks by hand are apart. */
    const each = async (...acts: (() => void)[]) => {
      for (const act of acts) {
        act();
        await Promise.resolve();
      }
    };
    const next = () => click(button('Next →'));
    let made: { name: string; format: unknown; roundDefaults: unknown } | undefined;
    await playFrame(load, [
      {
        name: 'the wizard, left and opened again',
        url: '/host/round',
        run: async ({ step, host }) => {
          // A run as far as the rhythm: a gauntlet that cuts 25%, distance only, three hours from 18:00.
          await each(
            () => click(button('Set up my TPG', { prefix: true })),
            () => typeInto(one('input[placeholder="Euro TPG"]'), 'Left Cup'),
            next,
            () => click(button('Gauntlet', { prefix: true })),
            () => typeInto(one('input[type="number"]'), '25'),
            () => click(button('%')),
            next,
            next,
            () => click(button('Distance only', { prefix: true })),
            next,
            () => typeInto(one('input[type="number"]'), '3'),
            () => click(button('hours')),
            () => typeInto(one('input[type="time"]'), '18:00'),
          );
          expect(numbers()).toEqual(['3']);
          // Left: a click on its backdrop.
          await step('left', () => click(one('[role="dialog"]').previousElementSibling as HTMLElement));
          expect(document.body.querySelector('[role="dialog"]')).toBeNull();

          // Opened again: the first question, with no name.
          await each(() => click(button('Set up my TPG', { prefix: true })));
          expect((one('input[placeholder="Euro TPG"]') as HTMLInputElement).value).toBe('');
          // A gauntlet again: the cut is the wizard's own, one player, not the 25% of the run that was left.
          await each(
            () => typeInto(one('input[placeholder="Euro TPG"]'), 'Clean Cup'),
            next,
            () => click(button('Gauntlet', { prefix: true })),
          );
          expect(numbers()).toEqual(['1']);
          expect([on('players'), on('%')]).toEqual([true, false]);
          // The scoring follows the format again (it stopped once the host had picked one), and the rhythm is the wizard's own.
          await each(next, next);
          expect(button('Golf', { prefix: true }).className).toContain('border-accent-blue');
          await each(next);
          expect(numbers()).toEqual(['2']);
          expect([on('hours'), on('days')]).toEqual([false, true]);
          expect((one('input[type="time"]') as HTMLInputElement).value).toBe('');
          await each(next, next, next);
          await step('created', () => click(button('Create & open Setup')));
          const ctx = host.contexts().find((c) => c.name === 'Clean Cup');
          made = ctx && {
            name: ctx.name,
            format: JSON.parse(JSON.stringify(ctx.format ?? null)),
            roundDefaults: JSON.parse(JSON.stringify(ctx.roundDefaults ?? null)),
          };
        },
      },
    ]);
    // What it made holds none of the run that was left: no start time, and the cut of one.
    expect(made).toEqual({
      name: 'Clean Cup',
      format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' },
      roundDefaults: { durationHours: 48 },
    });
  }, 120_000);
});
