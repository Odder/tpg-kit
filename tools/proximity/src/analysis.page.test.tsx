// Analysis, where the recording says nothing: what the page does that no golden case plays. Set up as
// analysis.equivalence.test.tsx sets its cases up (the same stand-ins, kit and world), each test a case
// of its own, played and then asked about.
import { parseCoordinate } from '@tpg-kit/geo';
import { siteApi } from '@tpg-kit/shell/api';
import { sigOfEntries } from '@tpg-kit/widgets';
import { describe, expect, it, vi } from 'vitest';
import type { Run, Step } from '../../../tooling/vitest/equiv.test-utils';
import { pageCase, playCase, TARGET_LINK } from './analysis.cases.test-utils';
import { HOME, kit, onTheTestSite } from './analysis.kit.test-utils';
import { type GameRound, SECOND_TARGET, type Setup, TARGET } from './analysis.world.test-utils';

// The stand-ins (analysis.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/map', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));
vi.mock('@tpg-kit/shell/settings', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/shell/sources', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/sources'](o)));
vi.mock('@tpg-kit/shell/auth', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/auth'](o)));
vi.mock('@tpg-kit/shell/api', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/api'](o)));
vi.mock('@tpg-kit/browser/datasets', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/browser/datasets'](o)));
vi.mock('@tpg-kit/import', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('@tpg-kit/geo-wasm', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-wasm'](o)));
vi.mock('maplibre-gl', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['maplibre-gl'](o)));

onTheTestSite();

/** The page at `url`, opened over `seed`, then the steps. */
const played = (url: string, steps: Step[], opts: { seed?: Record<string, string>; setup?: Setup; quietOpen?: boolean } = {}): Promise<Run> => {
  const k = kit();
  return playCase(k, pageCase(k, 'a test of its own', url, steps, opts));
};
/** What a run asked the network for. */
const asked = (run: Run) => run.log.filter((l) => l.startsWith('fetch '));

// A setup whose targets follow a game (the round was picked as "the game's current round", or was live)
// moves to the game's newest round whenever it's opened: once, after the stored targets and their round
// are read, and after an inbound link has put its own targets in.
describe('a setup that follows a game', () => {
  const sigOf = (...inputs: string[]) => sigOfEntries(inputs.map((input) => ({ coord: parseCoordinate(input), lineEnd: null })));
  /** The stored setup: `input` as its one target, imported from round 1 of the game, which had the first target. */
  const following = (gameId: number, input = TARGET, follow = true) => ({
    tpg_labs_analysis_targets: JSON.stringify([{ id: 'stored-target-1', input, lineEndInput: '' }]),
    tpg_labs_analysis_target_prov: JSON.stringify({ kind: 'api', gameId, gameName: 'game-a', season: 1, round: 1, live: follow, follow, sig: sigOf(TARGET) }),
  });
  /** The game by now: round 1 is over, round 2, at the second target, is the one going. */
  const rounds = (game: number): GameRound[] => {
    const at = (input: string) => parseCoordinate(input) ?? { lat: 0, lng: 0 };
    const round = (number: number, input: string, ongoing: boolean): GameRound => ({
      number,
      latitude: at(input).lat,
      longitude: at(input).lng,
      ongoing,
      country: null,
      start_timestamp: null,
      end_timestamp: null,
      season: 1,
      game,
    });
    return [round(1, TARGET, false), round(2, SECOND_TARGET, true)];
  };
  const ROUNDS = 'fetch https://api.example.invalid/official/rounds/';
  const storedTargets = (run: Run) => (JSON.parse(run.storage.tpg_labs_analysis_targets) as { input: string }[]).map((t) => t.input);
  const storedRound = (run: Run) => JSON.parse(run.storage.tpg_labs_analysis_target_prov ?? 'null') as { round: number; follow?: boolean; sig: string } | null;

  it('opens on the game’s newest round: the game is asked once, and that round’s target and round take the stored ones’ place', async () => {
    const run = await played(HOME, [], { seed: following(71), setup: { rounds: { 71: rounds(71) } } });
    expect(asked(run)).toEqual([`${ROUNDS}71`]);
    expect(storedTargets(run)).toEqual(['41.902800, 12.496400']);
    expect(storedRound(run)).toMatchObject({ kind: 'api', gameId: 71, season: 1, round: 2, follow: true, sig: sigOf(SECOND_TARGET) });
  });

  it('asks once per open: the round it puts in is not looked up again', async () => {
    // The game answers with a newer round, which the page stores with a new signature: a check that ran
    // whenever the stored round changed would ask the client a second time (the client would answer
    // from its cache, so the network alone can't tell).
    const fetchRounds = vi.spyOn(siteApi().games, 'fetchRounds');
    const run = await played(HOME, [{ name: 'a moment later', act: () => {} }], { seed: following(72), setup: { rounds: { 72: rounds(72) } } });
    expect(storedRound(run)).toMatchObject({ round: 2 });
    expect(fetchRounds.mock.calls.map(([game]) => game)).toEqual([72]);
    fetchRounds.mockRestore();
  });

  it('keeps the round it has when the game is still on it, and the targets when the game can’t be reached', async () => {
    const same = await played(HOME, [], { seed: following(73), setup: { rounds: { 73: rounds(73).slice(0, 1) } } });
    expect(asked(same)).toEqual([`${ROUNDS}73`]);
    expect(storedTargets(same)).toEqual([TARGET]);
    expect(storedRound(same)).toMatchObject({ round: 1 });
    // No rounds for this game: the request fails (a 404), the page says so on the console and keeps what it has.
    const down = await played(HOME, [], { seed: following(74) });
    expect(asked(down)).toEqual([`${ROUNDS}74`]);
    expect(storedTargets(down)).toEqual([TARGET]);
    expect(storedRound(down)).toMatchObject({ round: 1 });
  });

  it('asks nothing for targets edited since the import, or for a round that was pinned', async () => {
    const edited = await played(HOME, [], { seed: following(75, SECOND_TARGET), setup: { rounds: { 75: rounds(75) } } });
    expect(asked(edited)).toEqual([]);
    expect(storedTargets(edited)).toEqual([SECOND_TARGET]);
    const pinned = await played(HOME, [], { seed: following(76, TARGET, false), setup: { rounds: { 76: rounds(76) } } });
    expect(asked(pinned)).toEqual([]);
    expect(storedTargets(pinned)).toEqual([TARGET]);
  });

  it('gives way to a link’s target: the link lands first, takes the round away, and the game is not asked', async () => {
    const run = await played(`/analysis/proximity${TARGET_LINK}`, [], { seed: following(77), setup: { rounds: { 77: rounds(77) } }, quietOpen: true });
    expect(asked(run)).toEqual([]);
    expect(storedTargets(run)).toEqual(['41.902800, 12.496400']);
    expect(storedRound(run)).toBeNull();
  });
});
