// The board's tabs against their golden (D44, D60): every case in board.tabs.cases.test-utils.tsx,
// played on the page, must record exactly what the golden holds (__fixtures__/tabs-goldens.json, over
// the mock's synthetic world): the same <body> after every step, the same requests, canvases, map
// trace and logs, the same localStorage at the end. Set up as board.equivalence.test.tsx is, with the
// map as the probe, and the 5K tracker's place lookup and the geocoder's load the cases'
// (places.test-utils.ts). Then, from the goldens: a replayed real round equals the board, and the
// map's point menu carries the board's breakdowns (BOARD_SCORING's).
import { breakdownFor, type LeaderboardSnapshot } from '@tpg-kit/board';
import { signed } from '@tpg-kit/scoring';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH_ROUTER, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/tabs-goldens.json';
import { GAUNTLET, LAND, SCORED } from './board.cases.test-utils';
import { ATLAS, tabCases } from './board.tabs.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { type BoardSpec, keyOf, scoredBoard } from './boards.world.test-utils';
import { equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';
import { BOARD_SCORING } from './scoring-options';

vi.hoisted(() => {
  // 2030-03-14 12:00 UTC, the mock's clock (MOCK_EPOCH), before any module reads Date.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const all = tabCases(portKit(Leaderboard));

// The board loads the Scoring tab lazily; loaded first, it comes from the module cache, as a warm page
// has it.
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});

onTheTestSite([VERIFY]);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/tabs-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);

/** A case's DOM after a step, as the golden holds it. */
const golden = (id: string, step: string) => {
  const frame = fromGoldens(goldens, id)?.frames.find((f) => f.step === step);
  if (!frame) throw new Error(`no step ${step} in ${id}`);
  return frame.dom;
};
/** The sandbox's rows in a frame: each name and its points, from the "Why … got …" buttons. */
const sandboxPoints = (dom: string) =>
  Object.fromEntries([...dom.matchAll(/aria-label="Why (\S+) got ([\d,.]+)"/g)].map((m) => [m[1], Number(m[2].replace(/,/g, ''))]));
/** A published round's points by name. */
const published = (spec: BoardSpec, round: number) => Object.fromEntries(scoredBoard(spec).snapshot.rounds[round - 1].rows.map((r) => [r.name, r.points]));
/** The map's point menu in a frame (the probe's clickedPoint): its metadata. */
const menu = (dom: string): Record<string, string> | null => {
  const line = dom.split('\n').find((l) => l.includes('data-probe="Map"'));
  const props = JSON.parse(line?.match(/data-props="(\{.*\})"/)?.[1] ?? '{}');
  return props.clickedPoint?.point.metadata ?? null;
};

const REPLAYS = 'scored-cup: the sandbox replays each real round: its points are the board’s, but for the row the host changed by hand';
const ATLAS_RULES = 'atlas-cup: rules changed after round 1: the versions, the typed bonus, dense ties, every target mode';
const GAUNTLET_SANDBOX = 'gauntlet-cup: the sandbox of a gauntlet: who’d be out, immunity, and the round in play replayed';
const LAND_SANDBOX = 'land-cup: the Scoring tab asks for the geocoder and the coastline; round 1 replayed scores the row at sea as the board did';
const MENUS = 'scored-cup: the Map tab: a point’s menu carries its breakdown, and the row the host changed by hand carries none';
const LAND_MENU = 'land-cup with the coastline in: the Map tab’s menu for the row at sea has no land bonus';

describe.skipIf(recording())('the sandbox replays a real round as the board scored it (replay = board)', () => {
  it('on scored-cup, round by round, but for the row the host changed by hand (+250)', () => {
    for (const [round, step] of [
      [1, 'round 1’s submissions'],
      [2, 'round 2’s'],
      [3, 'round 3’s'],
    ] as const) {
      const sandbox = sandboxPoints(golden(REPLAYS, step));
      const board = published(SCORED, round);
      expect(Object.keys(sandbox).sort(), step).toEqual(Object.keys(board).sort());
      for (const name of Object.keys(board)) expect(board[name] - sandbox[name], `${step}: ${name}`).toBe(round === 2 && name === 'player-c' ? 250 : 0);
    }
  });

  it('on atlas-cup, round 1 with its earlier rules and round 2 with the current ones', () => {
    expect(sandboxPoints(golden(ATLAS_RULES, 'the sandbox from round 1: scored with its own rules'))).toEqual(published(ATLAS, 1));
    expect(sandboxPoints(golden(ATLAS_RULES, 'from round 2: a typed bonus'))).toEqual(published(ATLAS, 2));
  });

  it('on gauntlet-cup, a finished round and the round in play', () => {
    expect(sandboxPoints(golden(GAUNTLET_SANDBOX, 'round 2’s submissions'))).toEqual(published(GAUNTLET, 2));
    expect(sandboxPoints(golden(GAUNTLET_SANDBOX, 'round 3’s, in play'))).toEqual(published(GAUNTLET, 3));
  });

  it('on land-cup, with the land check: the row at sea gets no land bonus, as published', () => {
    expect(sandboxPoints(golden(LAND_SANDBOX, 'round 1’s submissions'))).toEqual(published(LAND, 1));
  });
});

describe.skipIf(recording())('the map’s point menu carries the board’s breakdown (breakdownFor with BOARD_SCORING, the same replay as every trigger)', () => {
  const board: LeaderboardSnapshot = scoredBoard(SCORED).snapshot;

  it('a row whose replay agrees: its points, then one line per rule that gave points', () => {
    const lines = breakdownFor(board, 2, keyOf('player-a'), BOARD_SCORING)!.lines.filter((l) => l.points !== 0);
    expect(menu(golden(MENUS, 'player-a’s point: its breakdown'))).toEqual({
      score: '10,320 pts',
      ...Object.fromEntries(lines.map((l) => [l.byHand ? `${l.name} (by hand)` : l.name, signed(l.points)])),
    });
  });

  it('the row the host changed by hand: its points and nothing else, as it has no breakdown anywhere', () => {
    expect(breakdownFor(board, 2, keyOf('player-c'), BOARD_SCORING)).toBeNull();
    expect(menu(golden(MENUS, 'player-c’s point (changed by hand): its points, no breakdown'))).toEqual({ score: '13,750 pts' });
  });

  it('takes the land check: the row at sea has no "On land" line', () => {
    const m = menu(golden(LAND_MENU, 'player-b’s point at sea'))!;
    expect(m).not.toHaveProperty('On land');
    expect(m.score).toBe(`${published(LAND, 1)['player-b'].toLocaleString('en-US')} pts`);
  });
});
