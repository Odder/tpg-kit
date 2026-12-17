// The host's Submissions page, Review, the Street View pane and the bot cards against their recording.
// Every case in submissions.cases.test-utils.ts must give exactly the recorded lines
// (__fixtures__/submissions-goldens.json): after every step, where the router is, the tab's title, the whole
// <body>, the form controls' values, the host database's records, the requests and what the console
// said, then what Review's map was asked, the links opened, what was copied, what the Street View pane
// asked of Google and any off-site request.
//
// The site is the frame cases' (frame.equivalence.test.tsx's mocks, the same here), and the map is the
// review's probe over @tpg-kit/map's MapContext and ui/map's recording MapLibre fake
// (review-map.test-utils.tsx).
// The Maps key is installed as the shell installs the site's (@tpg-kit/browser's setGoogleMapsKey).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/submissions-goldens.json';
import { button, click, expand, type FrameGoldens, type FrameModules, typeInto, words } from './frame.cases.test-utils';
import { connectSite } from './site-cases.test-utils';
import {
  caseMapsKey,
  coordField,
  cup,
  keyIn,
  PART_1,
  PART_2,
  paste,
  playSubmissions,
  press,
  recorders,
  ROSTER as PLAYERS,
  submissionsCases,
  withContext,
} from './submissions.cases.test-utils';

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
  // The Communications page and the Discord preview: placeholders (communications.equivalence.test.tsx plays the real ones).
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

const goldens = goldenFile as unknown as FrameGoldens;
const cases = submissionsCases();

async function load(): Promise<FrameModules> {
  vi.resetModules();
  mockTheSite();
  connectSite(await import('@tpg-kit/client'));
  // Review's map: the probe over @tpg-kit/map's MapContext, drawing on ui/map's recording fake. Mocked per
  // tab (vi.doMock after the reset), as a hoisted vi.mock's module outlives vi.resetModules: the tab's map,
  // its Solid and its fake are then the tab's own.
  vi.doMock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
  vi.doMock('@tpg-kit/map', async (importOriginal) => {
    const real = await importOriginal<typeof import('@tpg-kit/map')>();
    const { makeReviewMapProbe } = await import('./review-map.test-utils');
    return { ...real, Map: makeReviewMapProbe(real.MapProvider) };
  });
  // The site's Maps key, as the shell installs platform.googleMapsKey.
  (await import('@tpg-kit/browser')).setGoogleMapsKey(caseMapsKey());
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
    askForReview: (await import('./host/review-request')).askForReview,
  };
}

let played: FrameGoldens;
/** Each case's lines, the bodies they name the run's own, as the cases' play numbered them. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/submissions-goldens.json', {
  ids: cases.map((c) => c.name),
  format: { build: (recorded, p) => ({ ...p, bodies: played.bodies, ...Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web', '@solidjs/router'],
});
beforeAll(async () => {
  played = await playSubmissions(load);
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
const caseOf = (name: string) => expand(goldens, name).join('\n');
const PASTE = 'submissions: a Discord thread pasted in two parts, a table, and the list';
const ROSTER = 'submissions: the roster, who is missing copied, a player opened in review, Review asked for';
const EDITS = 'review: coordinates corrected, reassigned, added and removed; marks, bonuses and immunity';
const SCORE_AS = 'review: score as, from the map and from the entry';
const EMBED = 'review: Street View without a Maps key, the embed and its cone, hidden and shown';
const PANO = 'review: Street View with a Maps key, the interactive panorama both ways';
const LAYERS = "review: the map's layers, switched on and off, and kept; the shape a coordinate is in";
const HOOK_OFF = 'botHook off: a context linked to a game on the bot pastes its thread as before';
const CARD = 'botHook on: Setup connects a game on the bot, says what it fills in, updates and disconnects';
const ON_BOT = 'botHook on: the Submissions page takes its posts from the bot, and Review decides them there';
const SVEMBED = 'src="https://maps.google.com/maps?q=&layer=c&cbll=';

describe.skipIf(recording())('what the recording holds', () => {
  it("a thread pasted in parts adds what is new; a table opens the column check; the round bar's ask opens Review", () => {
    expect(stepOf(goldens, PASTE, 'part one')).toContain('"Imported 1 submission — north-fox."');
    expect(stepOf(goldens, PASTE, 'part one again: nothing new')).toContain('"Already imported — nothing new in those 2 messages."');
    expect(stepOf(goldens, PASTE, 'the Paste button, with rows from a spreadsheet on the clipboard')).toContain('"Map your columns"');
    expect(stepOf(goldens, ROSTER, 'copy who is missing')).toContain('clipboard = ["@south-owl"]');
    expect(stepOf(goldens, ROSTER, 'close it')).not.toContain('"Review submissions"');
    expect(stepOf(goldens, ROSTER, 'the round bar asks for Review: the page opens it')).toContain('"Review submissions"');
  });

  it("Review's edits land on the round's submission: bonuses, immunity on and off, rulings by place and by link", () => {
    expect(stepOf(goldens, EDITS, 'a penalty of -100')).toContain('"bonuses":{"mark-photo":1,"amount-pen":-100}');
    expect(stepOf(goldens, EDITS, 'immunity (I)')).toContain('"immune":true');
    expect(stepOf(goldens, EDITS, 'and off again, with the box')).toContain('"immune":false');
    expect(stepOf(goldens, SCORE_AS, 'the map: score as here')).toMatch(/"scoreAs":\{"kind":"spot","coord":\{"lat":45\.02,"lng":10\.02\}\}/);
    expect(stepOf(goldens, SCORE_AS, 'a note for the board')).toMatch(
      /"scoreAs":\{"kind":"link","fingerprint":"[^"]+","entry":\d+,"note":"same tower, per rule 4"\}/,
    );
  });

  it('without a Maps key the pane is the keyless embed, re-aimed by the cone, and asks Google for nothing else', () => {
    expect(stepOf(goldens, EMBED, 'open review')).toContain(`${SVEMBED}45.1,10.1&cbp=11,215,0,0,0&output=svembed"`);
    expect(stepOf(goldens, EMBED, 'drag the cone to aim it east')).toContain(`${SVEMBED}45.1,10.1&cbp=11,55,0,0,0&output=svembed"`);
    expect(stepOf(goldens, EMBED, 'drag the cone to aim it east')).toContain('dragPan.disable');
    expect(stepOf(goldens, EMBED, 'hide Street View')).not.toContain(SVEMBED);
    expect(caseOf(EMBED)).not.toContain('google = ');
    expect(caseOf(EMBED)).toContain('["tpg_host_review_sv","true"]');
  });

  it("with one the pane is the interactive panorama, its heading and place driving the cone, and the embed isn't there", () => {
    expect(stepOf(goldens, PANO, 'open review')).toContain('new StreetViewPanorama');
    expect(stepOf(goldens, PANO, 'a person turns the panorama')).toContain('source sv-cone-source.setData');
    expect(stepOf(goldens, PANO, 'a person walks it along')).toContain('Marker#1.setLngLat [10.1004,45.1003]');
    expect(stepOf(goldens, PANO, 'the post at sea: no coverage')).toContain('No Street View coverage within ~');
    expect(caseOf(PANO)).not.toContain(SVEMBED);
  });

  it("the map's layers: the dataset only once it's asked for, the cone without its pane, the shortcuts from a switch, and the picks kept", () => {
    expect(stepOf(goldens, LAYERS, 'open review: the dataset is off')).not.toContain('review-dataset');
    expect(stepOf(goldens, LAYERS, 'the dataset on')).toContain('review-dataset-source');
    const coneOff = stepOf(goldens, LAYERS, 'the Street View cone off: the pane stays');
    expect(coneOff).toContain('sv-cone-fill');
    expect(coneOff).toContain(SVEMBED);
    expect(stepOf(goldens, LAYERS, 'Space on a switch is the switch’s: nothing is approved')).not.toContain('"reviewed":true');
    expect(stepOf(goldens, LAYERS, 'the next submission, from the switch')).toContain('44.900000, 9.800000');
    const again = stepOf(goldens, LAYERS, 'close, and open review again: as they were');
    expect(again).toContain('review-dataset-source');
    expect(again).not.toContain('addSource sv-cone-source');
    expect(stepOf(goldens, LAYERS, 'hide Street View: no cone to switch')).not.toContain('"Street View cone"');
    expect(caseOf(LAYERS)).toContain('tpg_host_review_layers');
  });

  it("a coordinate in one of the dataset's shapes says which, and one outside them all says nothing", () => {
    expect(stepOf(goldens, LAYERS, 'close, and open review again: as they were')).not.toContain('"Country A"');
    expect(stepOf(goldens, LAYERS, 'moved into Country A: the card says so')).toContain('"Country A"');
  });

  it('nothing goes off-site but what the host opens on purpose', () => {
    for (const c of cases) expect(caseOf(c.name), c.name).not.toContain('off-site = ');
  });

  it('botHook off: a linked context pastes its thread and Setup has no bot card; on: the posts come from the bot', () => {
    expect(stepOf(goldens, HOOK_OFF, 'the thread')).toContain('"Data (Discord, spreadsheet)"');
    expect(caseOf(HOOK_OFF)).not.toContain('" takes its posts from "');
    expect(stepOf(goldens, HOOK_OFF, 'setup: no bot card')).not.toContain('"TPG bot"');
    expect(stepOf(goldens, ON_BOT, 'where the posts come from')).toContain('" takes its posts from "');
    expect(stepOf(goldens, ON_BOT, 'where the posts come from')).not.toContain('"Data (Discord, spreadsheet)"');
    for (const action of ['accept_edit', 'verify', 'reject', 'reopen', 'ignore'])
      expect(caseOf(ON_BOT)).toContain(`POST /v1/guilds/guild-a/actions/submission.${action} -> 200`);
    expect(caseOf(ON_BOT)).toContain('POST /v1/guilds/guild-a/actions/entry.correct -> 200');
  });

  it("with the game linked, Context & rules shows its server by the registry's label, from the bot", () => {
    const linked = stepOf(goldens, CARD, 'pick it again, and keep its name');
    expect(linked).toContain('"SERVER-A"');
    expect(linked).toContain('"from the TPG bot"');
    expect(stepOf(goldens, CARD, 'disconnect')).toContain('"Not connected"');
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

// Cases of their own, off the recording: what each checks, it checks as it goes.
describe.skipIf(recording())('beyond the recording', () => {
  it("a coordinate corrected with Enter, the field in focus: the field losing the focus right after doesn't send it a second time", async () => {
    let corrections = -1;
    await playSubmissions(load, [
      {
        name: 'a coordinate corrected from the keyboard',
        url: '/host/submissions',
        before: withContext(() => cup('Enter Cup'), PLAYERS),
        ...recorders(),
        run: async ({ step, tab }) => {
          await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
          await step('open review', () => click(button('Review · 4 new')));
          const edits = vi.spyOn(tab.host, 'updateThreadMessage');
          try {
            const field = coordField(0);
            let left = 0;
            field.addEventListener('blur', () => left++);
            // As a host does it: into the field, the coordinate typed, Enter. Enter commits and then lets the
            // field go, and the commit of a field that loses the focus runs before Solid has shown the first one.
            field.focus();
            expect(document.activeElement).toBe(field);
            typeInto(field, '45.15, 10.05');
            keyIn(field, 'Enter');
            expect(left).toBe(1);
            corrections = edits.mock.calls.filter(([, change]) => 'entries' in change).length;
          } finally {
            edits.mockRestore();
          }
          await step('corrected');
          expect(tab.host.threadMessages()[0].entries[0]).toMatchObject({ coord: { lat: 45.15, lng: 10.05 }, corrected: true });
          expect(coordField(0).value).toBe('45.150000, 10.050000');
        },
      },
    ]);
    expect(corrections).toBe(1);
  }, 120_000);

  it('Review asked for while it is open stays on the submission it shows; closed and asked for, it opens on the first to review', async () => {
    /** Review's place in the queue, as its header writes it. */
    const place = () => [...document.body.querySelectorAll('span, div, p')].map(words).find((w) => /^\d+ \/ \d+ · \d+ reviewed$/.test(w));
    await playSubmissions(load, [
      {
        name: 'review open on a submission, and asked for again',
        url: '/host/submissions',
        before: withContext(() => cup('Ask Cup'), PLAYERS),
        ...recorders(),
        run: async ({ step, tab }) => {
          await step('the thread', () => paste(`${PART_1}\n${PART_2}`));
          // south-owl's is the second of the four, and the first is still to review.
          await step("open south-owl's submission, from the list", () => {
            const row = [...document.body.querySelectorAll('div.group')].filter((d) => words(d).startsWith('south-owl'));
            expect(row).toHaveLength(1);
            click(row[0].querySelector('button[title="Open in review"]') as HTMLElement);
          });
          expect(place()).toBe('2 / 4 · 0 reviewed');
          await step('the round bar asks for Review', () => tab.askForReview?.());
          expect(place()).toBe('2 / 4 · 0 reviewed');
          await step('closed', () => press('Escape'));
          expect(place()).toBeUndefined();
          await step('asked for again', () => tab.askForReview?.());
          expect(place()).toBe('1 / 4 · 0 reviewed');
        },
      },
    ]);
  }, 120_000);
});
