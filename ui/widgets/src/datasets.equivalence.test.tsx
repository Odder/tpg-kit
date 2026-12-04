// The Datasets components against their goldens (D44): every case in datasets.cases.test-utils.tsx,
// played over the mock services and the cases' recording rosters, must record exactly what the
// goldens hold (__fixtures__/datasets-goldens.json): the same <body> after
// every step, Portals included, the same body style, the same callbacks and roster calls (with what
// the mock's sources kept and each roster's end state) and the same localStorage (the services'
// storage here, as the shell passes it: the pickers' selections, the cards' folds).
//
// MemberRow labels a player's dataset "Player · <name>" (D24, the owner's, 2026-11-15); a test below
// pins the frames that show it.
//
// Set up as when recorded: the country map loaded from @tpg-kit/geodata first (the pickers preload
// it), the cards' fold kept in localStorage, Date frozen at the mock's epoch, and the parsers'
// console chatter silenced.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { geocode, loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setUiPlatform } from '@tpg-kit/ui';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from './__fixtures__/datasets-goldens.json';
import { CLOCK, cases } from './datasets.cases.test-utils';
import { kit } from './datasets.kit.test-utils';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/datasets-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const fetch = geodataFetch();
/** A player's dataset label's text node, as the recording writes it. */
const LABEL = '"Player · ';

beforeAll(async () => {
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  expect(await loadGeocoder()).toBe(true);
  setUiPlatform({ storage: localStorage });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setUiPlatform(null);
  setGeocoderPlatform(null);
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover every component', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual(['DatasetsPlayers', 'DatasetsTeams', 'EntityCard', 'TeamManagementModal']);
  });

  it('pin every roster call the components make', () => {
    const calls = new Set(Object.values(goldens.cases).flatMap((c) => c.log.map((l) => /^([a-zA-Z]+)\(/.exec(l)?.[1]).filter((n): n is string => !!n)));
    expect([...calls].sort()).toEqual(
      [
        // the players (closest)
        'addPlayer',
        'removePlayer',
        'savePlayersToStorage',
        'setPlayers',
        'updatePlayer',
        // the teams (analysis)
        'addTeam',
        'removeTeam',
        'saveTeamsToStorage',
        'setTeams',
        'updateTeamPlayer',
        // the groups (closest)
        'addGroup',
        'addMemberToGroup',
        'reassignGroupColors',
        'removeGroup',
        'removeMemberFromGroup',
        'renameGroup',
        'renameMember',
        'saveGroupsToStorage',
        'setGroups',
        'toggleMemberEnabled',
        'updateMemberData',
      ].sort(),
    );
  });

  it('ran on the mock’s clock and the real country map', () => {
    expect(CLOCK).toBe(MOCK_EPOCH);
    expect(Date.now()).toBe(MOCK_EPOCH);
    expect(fetch.urls.map((u) => u.split('?')[0])).toEqual([`${DATA_URL}geocoding/territories.bin`]);
    expect(geocode(48.8584, 2.2945)?.name).toBe('France');
  });
});

describe.skipIf(recording())('the label of a player’s dataset (D24): "Player · <name>"', () => {
  it('shows where a member with a player’s dataset is open, as its current dataset, and in no other frame', () => {
    const shown: Record<string, string[]> = {};
    for (const [id, c] of Object.entries(goldens.cases))
      for (const [step, n] of c.frames) {
        const dom = goldens.frames[n];
        if (!dom.includes(LABEL)) continue;
        (shown[id] ??= []).push(step);
        // each one is the "Current:" line of an open member: `Current: <span>Player · <name></span>`
        for (const m of dom.matchAll(/"Player · ([^"]*)"/g)) expect(['player-a', 'player-c']).toContain(m[1]);
        expect(dom.split(LABEL).length - 1).toBe(dom.split('"Current: "').length - 1 - (dom.match(/"(CSV|Community) · /g)?.length ?? 0));
      }
    // the seeded one, one picked in its picker, one added inline, and on a phone
    expect(shown).toEqual({
      'TeamManagementModal members: the label case, each source’s current dataset': [
        'expand player-a',
        'expand Harbours',
        'expand Player F',
        'expand the unnamed',
      ],
      'TeamManagementModal members: a member’s data source from its picker (the label case after)': ['player-c', 'wait 30 ms'],
      'TeamManagementModal add member: matched (Enter), matched (the button), unmatched, blank': ['expand the new player-c'],
      'TeamManagementModal phone: the sheet and the teams': ['expand player-a'],
    });
  });
});

describe('each component renders and behaves as recorded', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
