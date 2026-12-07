// The host's round against its recording: the Round page under the round bar with the map beside it,
// Setup's roster, and the round's pieces on their benches. Every case in round.cases.test-utils.ts must
// give exactly the recorded lines (__fixtures__/round-goldens.json): after every step, the
// host database's records, the requests, where the router is, the title, the whole <body>, the form
// controls, the clipboard and the console.
//
// The site is the frame cases' (frame.site.test-utils.ts: the sign-in, no alias map, three made-up
// countries) and the gate the shell's RequireAuth, as frame.equivalence.test.tsx has them; the map and
// the target card are the probes (round.probes.test-utils.tsx), the settings, the trackers sheet and the
// location identifier the stand-ins (round.site.test-utils.ts). The other pages are the frame's
// placeholders; the Rig (private) is a stand-in round action (round.rig.test-utils.tsx).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/round-goldens.json';
import vitestPackage from 'vitest/package.json';
import {
  BAR_ANNOUNCE_CASE,
  BAR_MENU_CASE,
  BAR_PASTE_CASE,
  BAR_REVIEW_CASE,
  committedAt,
  context,
  expand,
  FAIR_OFF_CASE,
  FAIR_ON_CASE,
  FAIR_OWN_CASE,
  FAIR_V4_CASE,
  LAND_CASE,
  LAND_DRAW_CASE,
  LOCK_AHEAD_CASE,
  open,
  ROSTER_CASE,
  type RoundCase,
  type RoundGoldens,
  type RoundModules,
  playRound,
  roundCases,
  SWITCH_CASE,
} from './round.cases.test-utils';
import { QUICKNET, roundToTime } from '@tpg-kit/fairdraw';
import { stamps } from './engine-stamps.test-utils';
import { button, click, fire, one } from './frame.cases.test-utils';
import { connectSite } from './site-cases.test-utils';
import { SCORING_ENGINE } from '@tpg-kit/scoring';

/** Whether the page is on a local address (the round action shows only there, D65): a test turns it off. */
const env = { local: true };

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
      // The site's fetch, for the drand relays: the case's mock network. The global fetch reaches
      // nothing here (below), so a relay asked through it fails.
      siteFetch: () => (input: RequestInfo | URL, init?: RequestInit) => caseSite().control.fetch(input as never, init as never),
    };
  });
  // Whether the page runs on a local address (D65's gate on the round action): yes, as in the recording,
  // unless a test says otherwise.
  vi.doMock('@tpg-kit/shell/env', async (importOriginal) => ({ ...(await importOriginal<object>()), isLocalhost: () => env.local }));
  // The OpenStreetMap sampling a draw over land reads: the cases' made-up world (round.osm.test-utils.ts).
  vi.doMock('../../../packages/targets/src/osm-sampling', async () => await import('./round.osm.test-utils'));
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
  // The site's round action: the stand-in for the private Rig (round.rig.test-utils.tsx), so the page shows
  // the recorded Rig button where the recording has it (D65).
  vi.doMock('@tpg-kit/shell', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    installedSite: () => ({ name: "Cellery's TPG Tools" }),
    installedRegistry: () => ({ slots: { roundAction: { toolId: 'rig', load: () => import('./round.rig.test-utils') } } }),
  }));
  vi.doMock('@tpg-kit/import', async (importOriginal) => {
    const s = await import('./round.site.test-utils');
    return { ...(await importOriginal<object>()), preloadBoundaries: s.preloadBoundaries, identifyLocationsBatch: s.identifyLocationsBatch };
  });
  vi.doMock('@tpg-kit/targets', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/targets')>();
    const { countryLoader } = await import('./frame.site.test-utils');
    return { ...real, loadCountryAreas: countryLoader(real.registerCountryAreas) };
  });
  // TargetCard's own module, and the map's (below), not their barrels: the probes in their place, the rest real.
  vi.doMock('../../../ui/widgets/src/ui/TargetCard', async () => ({ TargetCard: (await import('./round.probes.test-utils')).TargetCard }));
  vi.doMock('../../../ui/map/src/Map', async () => ({ Map: (await import('./round.probes.test-utils')).Map }));
  vi.doMock('../../../ui/map/src/MapDisplayOptions', async () => {
    const p = await import('./round.probes.test-utils');
    return { MapDisplayOptions: p.MapDisplayOptions, LayerIcons: p.LayerIcons };
  });
  vi.doMock('../../../ui/map/src/layers/MarkerLayer', async () => ({ MarkerLayer: (await import('./round.probes.test-utils')).MarkerLayer }));
  vi.doMock('../../../ui/map/src/layers/ArcLayer', async () => ({ ArcLayer: (await import('./round.probes.test-utils')).ArcLayer }));
  vi.doMock('../../../ui/map/src/layers/BatchedArcLayer', async () => ({ BatchedArcLayer: (await import('./round.probes.test-utils')).BatchedArcLayer }));
  vi.doMock('../../../ui/map/src/layers/BatchedCircleLayer', async () => ({
    BatchedCircleLayer: (await import('./round.probes.test-utils')).BatchedCircleLayer,
  }));
  vi.doMock('../../../ui/map/src/layers/BatchedMarkerLayer', async () => ({
    BatchedMarkerLayer: (await import('./round.probes.test-utils')).BatchedMarkerLayer,
  }));
  vi.doMock('../../../ui/map/src/layers/GeoJsonAreaLayer', async () => ({ GeoJsonAreaLayer: (await import('./round.probes.test-utils')).GeoJsonAreaLayer }));
  vi.doMock('../../../ui/map/src/layers/PenaltyFillLayer', async () => ({ PenaltyFillLayer: (await import('./round.probes.test-utils')).PenaltyFillLayer }));
  // The Submissions page, Setup's TPG bot card and the Review ask: placeholders
  // (submissions.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/SubmissionsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/BotGameCard', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/review-request', async () => await import('./round.placeholders.test-utils'));
  // The Communications page and the Discord preview: placeholders (communications.equivalence.test.tsx plays
  // the real ones).
  vi.doMock('./host/CommunicationsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/DiscordPreview', async () => await import('./frame.placeholders.test-utils'));
  // The Leaderboard, Standings and Contexts pages, the drift bar and the live board's button: placeholders
  // (publishing.equivalence.test.tsx plays the real ones).
  vi.doMock('./host/LeaderboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ConfigurationsMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/ScoreboardMode', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LeaderboardDriftBar', async () => await import('./frame.placeholders.test-utils'));
  vi.doMock('./host/LiveBoardUpdateButton', async () => await import('./frame.placeholders.test-utils'));
}

const goldens = goldenFile as unknown as RoundGoldens;
const cases = roundCases();

/**
 * vi.resetModules for the mocked modules too. vitest 5.1.2's resetModules leaves every `mock:` entry
 * evaluated, and the mocker keeps each factory's result, so the modules this file mocks (and the originals
 * their factories spread) would stay the first tab's: its Solid, its signals. Every page made in a later
 * tab under them then stops updating once anything changes (a navigation, a round picked). A tab is a fresh
 * registry, so the mocked ones are made fresh too.
 */
const VITEST = vitestPackage.version;
function resetMockedModules(): void {
  // It reaches into vitest's internals: on another vitest it may find them moved and do nothing, which shows
  // as a golden that differs, read as a bug in the page. So it says so instead.
  if (VITEST !== '5.1.2') throw new Error(`round.equivalence: resetMockedModules is written for vitest 5.1.2, not ${VITEST}`);
  type Node = { promise?: unknown; exports?: unknown; evaluated: boolean; importers: Set<string> };
  const state = (globalThis as { __vitest_worker__?: { evaluatedModules?: { idToModuleMap: Map<string, Node> } } }).__vitest_worker__;
  const modules = state?.evaluatedModules?.idToModuleMap;
  if (!modules) throw new Error("round.equivalence: vitest's module map isn't where 5.1.2 keeps it");
  let mocked = 0;
  for (const [path, node] of modules) {
    if (!path.startsWith('mock:')) continue;
    node.promise = undefined;
    node.exports = undefined;
    node.evaluated = false;
    node.importers.clear();
    mocked++;
  }
  // And each factory's result, which the mocker keeps on the mock itself (@vitest/mocker's ManualMockedModule.cache).
  type Mocks = { getMockerRegistry(): { registryById: Map<string, { cache?: unknown }> } };
  const mocker = (globalThis as { __vitest_mocker__?: Mocks }).__vitest_mocker__;
  if (!mocker) throw new Error("round.equivalence: vitest's mocker isn't where 5.1.2 keeps it");
  let cached = 0;
  for (const mock of mocker.getMockerRegistry().registryById.values()) {
    if (!('cache' in mock)) continue;
    mock.cache = undefined;
    cached++;
  }
  // After the first tab, every mocked module this file loads is evaluated and its factory's result kept.
  if (resets++ > 0 && (mocked === 0 || cached === 0))
    throw new Error(
      `round.equivalence: resetMockedModules reset ${mocked} mocked modules and ${cached} factory results, where vitest 5.1.2 keeps some of each`,
    );
}
let resets = 0;

async function load(): Promise<RoundModules> {
  vi.resetModules();
  mockTheSite();
  resetMockedModules();
  connectSite(await import('@tpg-kit/client'));
  // The collapse states in this tab's localStorage, as the shell installs them.
  (await import('@tpg-kit/ui')).setUiPlatform({ storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) } });
  const { mount } = await import('./round.mount.test-utils');
  const { ServicesFrame } = await import('./frame.services.test-utils');
  return {
    host: await import('./stores/host'),
    parts: {
      Host: (await import('./Host')).default,
      RequireAuth: (await import('@tpg-kit/shell')).RequireAuth,
      Frame: ServicesFrame,
      CsvImportModal: (await import('./host/CsvImportModal')).CsvImportModal,
      KmlTrackerModal: (await import('./host/KmlTrackerModal')).KmlTrackerModal,
      TokenInput: (await import('./host/TokenInput')).TokenInput,
      FormulaModal: (await import('./host/FormulaModal')).FormulaModal,
      ScoreAsControl: (await import('./host/ScoreAsControl')).ScoreAsControl,
      EliminationsCard: (await import('./host/EliminationsCard')).EliminationsCard,
      PairingsCard: (await import('./host/PairingsCard')).PairingsCard,
    },
    mount,
    fairdraw: (await import('@tpg-kit/fairdraw')) as unknown as RoundModules['fairdraw'],
  };
}

let played: RoundGoldens;
/** Each case's lines, the bodies they name the run's own, as the cases' play numbered them. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/round-goldens.json', {
  ids: cases.map((c) => c.name),
  format: { build: (recorded, p) => ({ ...p, bodies: played.bodies, ...Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web', '@solidjs/router'],
});
beforeAll(async () => {
  // Nothing here reaches the network: a fetch the site's client and site fetch don't cover fails.
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('round.equivalence: no network in these cases')));
  played = await playRound(load);
}, 600_000);
afterAll(() => {
  document.body.innerHTML = '';
});

/** A step's lines in a recorded case, its <body> written out: from its "-- step" line to the next. */
function stepOf(g: RoundGoldens, name: string, step: string): string {
  const lines = expand(g, name);
  const i = lines.indexOf(`-- ${step}`);
  if (i === -1) throw new Error(`no step "${step}" in "${name}"`);
  const j = lines.findIndex((l, k) => k > i && l.startsWith('-- '));
  return lines.slice(i, j === -1 ? undefined : j).join('\n');
}

describe.skipIf(recording())('the goldens', () => {
  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(withoutMeta(goldens))).toEqual(['bodies', ...cases.map((c) => c.name)]);
  });

  it('hold no run of 17 digits or more (D18)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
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

/** The context's record as a step wrote it (the step's first `ctx:… = {…}` line), parsed. */
function recordAt(
  g: RoundGoldens,
  name: string,
  step: string,
): {
  config: {
    rounds: {
      index: number;
      status: string;
      outcome?: { rows: { name: string; breakdown: { ruleId: string; points: number }[] }[]; eliminated: string[] };
      snapshot: { fairDraw?: Record<string, unknown> };
    }[];
  };
} {
  const line = stepOf(g, name, step)
    .split('\n')
    .find((l) => /^ {2}ctx:\S+ = \{/.test(l));
  if (!line) throw new Error(`no record written at "${step}" in "${name}"`);
  return JSON.parse(line.slice(line.indexOf(' = ') + 3));
}
const landPoints = (g: RoundGoldens, step: string) =>
  recordAt(g, LAND_CASE, step).config.rounds[0].outcome?.rows.map((r) => [r.name, r.breakdown.find((b) => b.ruleId === 'land')?.points]);

describe.skipIf(recording())('what the recording holds', () => {
  it('the land check at every lock: the submission at sea scores no land points, the one on land 1000, and the gauntlet takes the one at sea', () => {
    for (const step of ['lock the results', 'lock again']) {
      expect(landPoints(goldens, step)).toEqual([
        ['player-a', 0],
        ['player-b', 1000],
      ]);
      expect(recordAt(goldens, LAND_CASE, step).config.rounds[0].outcome?.eliminated).toEqual(['playera']);
    }
    expect(recordAt(goldens, LAND_CASE, 'start round 2').config.rounds.map((r) => [r.index, r.status])).toEqual([
      [1, 'locked'],
      [2, 'active'],
    ]);
  });

  it("the round bar's steps: announce, paste and review go to their pages; the menu sets up, deletes only once asked, and discards", () => {
    expect(stepOf(goldens, BAR_ANNOUNCE_CASE, 'announce')).toContain('where = "/host/communications?ctx=');
    expect(stepOf(goldens, BAR_PASTE_CASE, 'it ended yesterday')).toContain('"Paste submissions"');
    expect(stepOf(goldens, BAR_PASTE_CASE, 'paste')).toContain('where = "/host/submissions?ctx=');
    expect(stepOf(goldens, BAR_REVIEW_CASE, 'open')).toContain('"Review · 2"');
    expect(stepOf(goldens, BAR_REVIEW_CASE, 'review them')).toContain('where = "/host/submissions?ctx=');
    expect(stepOf(goldens, BAR_MENU_CASE, 'cancel')).toMatch(/ {2}ctx:\S+ unchanged/);
    expect(recordAt(goldens, BAR_MENU_CASE, 'make it the current round').config.rounds.map((r) => [r.index, r.status])).toEqual([
      [1, 'active'],
      [2, 'active'],
    ]);
    expect(stepOf(goldens, BAR_MENU_CASE, 'the previous round')).toContain('"Back to round 2"');
    expect(recordAt(goldens, BAR_MENU_CASE, 'discard it').config.rounds.map((r) => r.index)).toEqual([1]);
  });

  it('Fair Draw with the flag off: no card, the round generates and re-rolls by hand, and the stored draw is kept', () => {
    expect(stepOf(goldens, FAIR_OFF_CASE, 'open')).not.toContain('"Fair Draw"');
    expect(stepOf(goldens, FAIR_OFF_CASE, 'open')).toContain('title="Re-roll this target"');
    const kept = recordAt(goldens, FAIR_OFF_CASE, 'generate by hand').config.rounds[0].snapshot.fairDraw;
    expect(kept).toMatchObject({ enabled: true, committed: { code: 'draw-a' }, result: { roundCount: 1 } });
  });

  it('Fair Draw with the flag on: the card, the verify link, no re-roll and no Generate; the switch keeps the draw', () => {
    expect(stepOf(goldens, FAIR_ON_CASE, 'open')).toContain('"Fair Draw"');
    expect(stepOf(goldens, FAIR_ON_CASE, 'open')).toContain('"Provably fair — Verify ↗"');
    expect(stepOf(goldens, FAIR_ON_CASE, 'open')).not.toContain('title="Re-roll this target"');
    expect(stepOf(goldens, FAIR_ON_CASE, 'open the Fair Draw card')).toContain('"Drawn ✓ — anyone can check it themselves."');
    expect(recordAt(goldens, FAIR_ON_CASE, 'switch it off').config.rounds[0].snapshot.fairDraw).toMatchObject({
      enabled: false,
      committed: { code: 'draw-a' },
      result: { roundCount: 1 },
    });
    expect(recordAt(goldens, FAIR_ON_CASE, 'switch it on again').config.rounds[0].snapshot.fairDraw).toMatchObject({ enabled: true });
  });

  it('the map link opens Proximity with the analysisLinks flag on (toolLinkOptions)', () => {
    expect(stepOf(goldens, LAND_CASE, 'generate')).toContain('/analysis/proximity?');
    expect(stepOf(goldens, LAND_CASE, 'generate')).toContain('"View all on the map ↗"');
  });

  it("the site's round action (the private Rig, D65) shows the dev-only Rig button, which opens it", () => {
    expect(stepOf(goldens, LAND_CASE, 'the Rig (dev only)')).toContain('"A stand-in for the Rig."');
  });

  it('Fair Draw drawn at its time: at the host’s own algorithm, and an older v4 commitment, which it draws as committed', () => {
    const own = stepOf(goldens, FAIR_OWN_CASE, 'the draw time comes: it draws');
    // The fingerprint the round stores is the host's own contractHash (written by its name), and the draw ran.
    expect(own).toContain('"specHash":"<this side’s fingerprint>"');
    expect(own).toContain('"derivedSeed":"<this side’s derived seed>"');
    expect(own).toMatch(/GET \/v2\/chains\/\w+\/rounds\/29168212 -> 200/);
    expect(expand(goldens, FAIR_OWN_CASE)).toContain("the round's targets are this side's own runContract's = true");
    const v4 = recordAt(goldens, FAIR_V4_CASE, 'the draw time comes: it draws').config.rounds[0].snapshot.fairDraw;
    expect(v4).toMatchObject({ committed: { algo: 'tpg-gen.v4' }, result: { round: 29168212, roundCount: 1 } });
    expect(stepOf(goldens, FAIR_V4_CASE, 'the draw time comes: it draws')).not.toContain('Settings changed since you committed');
  });

  it('a draw over land lands in the made-up countries; one the host switched away from lands nowhere; a lock with a round ahead locks round 1 only', () => {
    const land = recordAt(goldens, LAND_DRAW_CASE, 'generate').config.rounds[0].snapshot as unknown as { targets: { input: string }[] };
    const inSquare = ([lat, lng]: number[]) =>
      (lng >= 10 && lng <= 14 && lat >= 40 && lat <= 44) ||
      (lng >= 20 && lng <= 23 && lat >= 45 && lat <= 48) ||
      (lng >= -60 && lng <= -54 && lat >= -20 && lat <= -14);
    expect(land.targets.map((x) => inSquare(x.input.split(', ').map(Number)))).toEqual([true, true]);
    expect(stepOf(goldens, SWITCH_CASE, 'generate, and open the other competition at once')).not.toMatch(/"input":"-?\d/);
    expect(recordAt(goldens, LOCK_AHEAD_CASE, 'lock the results').config.rounds.map((r) => [r.index, r.status])).toEqual([
      [1, 'locked'],
      [2, 'active'],
    ]);
  });

  it('D24 and D18: the roster draws the arbitrary hex classes, and the paste box shows the synthetic id in groups of six', () => {
    expect(goldens.bodies.some((b) => b.includes('bg-[#f43f5e]/25 text-[#fda4af]'))).toBe(true);
    expect(stepOf(goldens, ROSTER_CASE, 'paste a list')).toContain('Bob, 100000 000000 000002');
  });
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it('each round the host locks names this engine where it is stored, and an unlock takes it off (the lines above)', () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamps.map((s) => s.in))].sort()).toEqual(['record']);
    // Each on a locked round (an unlocked one keeps none: LAND_CASE's unlock), and every
    // locked round has one, the one LOCK_AHEAD_CASE locks with a round after it too.
    for (const s of stamps) {
      expect(s.locked, `${s.in} ${s.round}`).toBe(true);
      expect(s.engine, `${s.in} ${s.round}`).toEqual(SCORING_ENGINE);
    }
  });
});

describe.skipIf(recording())('the round action is for a local address (D65)', () => {
  it('on a public address the page shows none: the Rig button, there on localhost (LAND_CASE), is not', async () => {
    env.local = false;
    try {
      const again = await playRound(
        load,
        cases.filter((c) => c.name === BAR_ANNOUNCE_CASE),
      );
      const open = stepOf(again, BAR_ANNOUNCE_CASE, 'open');
      expect(open).toContain('"Generate "');
      expect(open).not.toContain('Keep regenerating until a chosen player loses');
      expect(stepOf(goldens, BAR_ANNOUNCE_CASE, 'open')).toContain('Keep regenerating until a chosen player loses');
    } finally {
      env.local = true;
    }
  }, 300_000);
});

// Cases of their own, off the recording. The round's play writes down a step that stops a case rather than
// throwing, so each case keeps what it saw and the test checks it afterwards, and that the case ran to its end.
describe.skipIf(recording())('beyond the recording', () => {
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 500 && !ready(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  const PREVIEW = 'Preview — example only, not saved';
  const shows = (text: string) => !!document.body.textContent?.includes(text);
  const playOwn = async (c: RoundCase) => {
    const lines = (await playRound(load, [c]))[c.name];
    expect(lines.filter((line) => line.startsWith('the case stopped'))).toEqual([]);
  };

  it("a generator's preview is on the map on Generators only: leaving the page drops it", async () => {
    const seen: Record<string, boolean> = {};
    await playOwn({
      name: 'a preview, and the page left',
      url: '/host/generators',
      before: open(() => context('Preview Cup')),
      run: async ({ page }) => {
        click(button('Sample round'));
        await until(() => shows(PREVIEW));
        page.flush();
        seen.sampled = shows(PREVIEW);
        page.go('/host/round');
        seen.onTheRoundPage = shows(PREVIEW);
        page.go('/host/generators');
        seen.backOnGenerators = shows(PREVIEW);
      },
    });
    expect(seen).toEqual({ sampled: true, onTheRoundPage: false, backOnGenerators: false });
  }, 120_000);

  it('a simulation plays itself: it starts playing from its first round, and moves on without a click', async () => {
    const seen: Record<string, unknown> = {};
    const titled = (title: string) => document.body.querySelector(`button[title="${title}"]`) as HTMLButtonElement | null;
    await playOwn({
      name: 'a simulation of three rounds',
      url: '/host/generators',
      before: open(() => context('Season Cup')),
      run: async ({ page }) => {
        const rounds = one('label[title="How many consecutive rounds to draw"] input') as HTMLInputElement;
        rounds.value = '3';
        fire(rounds, new Event('change', { bubbles: true }));
        click(button('Simulate'));
        await until(() => !!titled('First round'));
        page.flush();
        seen.atFirst = { playing: !!titled('Pause'), atTheFirstRound: titled('Previous round')?.disabled };
        // Its timer is the page's own (0.8 s a round, under what the cases hold back): one round on.
        await until(() => titled('Previous round')?.disabled === false);
        seen.later = { playing: !!titled('Pause'), atTheFirstRound: titled('Previous round')?.disabled };
        // A click on the button holds it there.
        click(titled('Pause') as HTMLElement);
        seen.paused = !!titled('Play the season');
      },
    });
    expect(seen).toEqual({ atFirst: { playing: true, atTheFirstRound: true }, later: { playing: true, atTheFirstRound: false }, paused: true });
  }, 120_000);

  it("a draw that failed at its time isn't asked for again, and its contract isn't built again as the clock goes on", async () => {
    const seen: Record<string, unknown> = {};
    await playOwn({
      name: 'a draw whose beacon cannot be reached',
      url: '/host/round',
      flags: { fairDraw: true },
      before: committedAt('Stuck Cup', {}),
      run: async ({ t, host, tab, page }) => {
        const built = vi.spyOn(tab.fairdraw as unknown as { buildContract: (...a: unknown[]) => unknown }, 'buildContract');
        const beacon = () => t.control.requests().filter((r) => r.route?.startsWith('drand '));
        const tick = () => {
          t.advance(1_000);
          for (const timer of t.timers.filter((x) => x.kind === 'interval' && x.ms === 1000)) timer.run();
          page.flush();
        };
        try {
          t.control.fail('drand *', 'network');
          const committed = host.fairDrawState().committed;
          if (!committed) throw new Error('nothing committed');
          // The draw time comes: the page's 1 Hz clock fires the draw, and no relay answers.
          t.advance(roundToTime(committed.roundNumber, QUICKNET) * 1000 - Date.now() + 5_000);
          tick();
          await until(() => beacon().length > 0 && beacon().every((r) => r.outcome !== 'network') && !shows('Generating'));
          for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
          page.flush();
          seen.drawn = !!host.fairDrawState().result;
          seen.asked = beacon().length > 0;
          const asked = beacon().length;
          const builds = built.mock.calls.length;
          seen.builtForTheDraw = builds > 0;
          // Ten more seconds on the page's clock.
          for (let i = 0; i < 10; i++) {
            tick();
            await Promise.resolve();
          }
          for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
          seen.askedAgain = beacon().length - asked;
          seen.builtAgain = built.mock.calls.length - builds;
        } finally {
          built.mockRestore();
        }
      },
    });
    expect(seen).toEqual({ drawn: false, asked: true, builtForTheDraw: true, askedAgain: 0, builtAgain: 0 });
  }, 120_000);
});
