// D48's explanation (its own test, no golden), read round by round (D50): a board where a round an
// engine other than the running one scored has a score that shows no breakdown, because its replay
// differs, says so in one line under its tab bar, on every tab. The boards: scored-cup (the board
// cases': player-c's round 2 was changed by hand, so its replay differs) with round 2 naming
// @tpg-kit/scoring 0.0.1; the same naming this engine; and scored-cup without the hand change, naming
// 0.0.1, where every replay agrees. A round without the field is unknown, even on a board that names
// another engine as the one that baked it: the board's and the tabs' goldens (no engine field
// anywhere) show no line, and nor does a board whose only engine is the bake's.
import { type LeaderboardSnapshot, roundBreakdowns, rowKey } from '@tpg-kit/board';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { GAUNTLET, LAND, SCORED } from './board.cases.test-utils';
import { type BoardSpec, scoredBoard, withBoards } from './boards.world.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { button, grouped, one, pageCase, press, step } from './cases.test-utils';
import { engineNote } from './engine-note';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';
import { BOARD_SCORING } from './scoring-options';

vi.hoisted(() => {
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

/** Another version of this engine, as a round it scored names it. */
const OLDER = { name: SCORING_ENGINE.name, version: '0.0.1' };
/**
 * `spec` as `slug`, its rounds naming the engines in `rounds` (by round number; the rest name none) and
 * the board naming `board` as the one that baked it, when given.
 */
const named = (spec: BoardSpec, slug: string, rounds: Record<number, unknown>, board?: unknown): BoardSpec => ({
  ...spec,
  slug,
  title: slug,
  rounds: spec.rounds.map((r, i) => (i + 1 in rounds ? { ...r, engine: rounds[i + 1] } : r)),
  ...(board === undefined ? {} : { extra: { ...spec.extra, engine: board } as Partial<LeaderboardSnapshot> }),
});
/** scored-cup, its round 2 scored by 0.0.1: player-c's row there (changed by hand) replays differently. */
const ENGINE_CUP = named(SCORED, 'engine-cup', { 2: OLDER }, { ...SCORING_ENGINE });
/** The same, round 2 scored by this engine, on a board 0.0.1 baked. */
const SAME_CUP = named(SCORED, 'same-engine-cup', { 2: { ...SCORING_ENGINE } }, OLDER);
/** scored-cup without the hand change, every round scored by 0.0.1: every replay agrees. */
const AGREEING_CUP = named({ ...SCORED, adjust: undefined }, 'agreeing-cup', { 1: OLDER, 2: OLDER, 3: OLDER });
/** gauntlet-cup with one row changed by hand, every round scored by 0.0.1: a replay differs, but a gauntlet shows no breakdowns. */
const GAUNTLET_ENGINE_CUP = named(
  { ...GAUNTLET, adjust: [{ round: 1, name: 'player-a', by: 250 }] },
  'gauntlet-engine-cup',
  Object.fromEntries(GAUNTLET.rounds.map((_, i) => [i + 1, OLDER])),
);
/** Round 2 scored by another engine altogether. */
const FORKED_CUP = named(SCORED, 'forked-cup', { 2: { name: 'other-scoring', version: '2.1.0' } });
/** Rounds locked before rounds recorded their engine, on a board 0.0.1 baked (D50: unknown, never the bake's). */
const UNKNOWN_CUP = named(SCORED, 'unknown-engine-cup', {}, OLDER);

const LINE = `Some scores here show no breakdown: round 2 was scored by ${SCORING_ENGINE.name} 0.0.1, and this page replays it with ${SCORING_ENGINE.version}.`;
const snapshotOf = (spec: BoardSpec) => scoredBoard(spec).snapshot;
/** scored-cup with a row in round 1 changed by hand too, so rounds 1 and 2 both replay differently. */
const TWO_CHANGED: BoardSpec = { ...SCORED, adjust: [...(SCORED.adjust ?? []), { round: 1, name: 'player-a', by: 100 }] };

describe('engineNote (engine-note.ts)', () => {
  it('words the line for a round an older version of this engine scored, where its replay differs', () => {
    expect(snapshotOf(ENGINE_CUP).rounds.map((r) => r.engine)).toEqual([undefined, OLDER, undefined]);
    expect(engineNote(snapshotOf(ENGINE_CUP))).toBe(LINE);
  });

  it('reads the round’s own engine, not the one that baked the board', () => {
    // Round 2 by 0.0.1 explains it on a board this engine baked (ENGINE_CUP, above) or no engine baked.
    expect(engineNote(snapshotOf(named(SCORED, 'older-round-cup', { 2: OLDER })))).toBe(LINE);
    // Round 2 by this engine explains nothing, even on a board 0.0.1 baked.
    expect(engineNote(snapshotOf(SAME_CUP))).toBeNull();
  });

  it('says nothing for rounds that name no engine, even on a board another engine baked (D50: unknown)', () => {
    const board = snapshotOf(UNKNOWN_CUP);
    expect(board.engine).toEqual(OLDER);
    expect(board.rounds.every((r) => r.engine === undefined)).toBe(true);
    expect(engineNote(board)).toBeNull();
  });

  it('names both engines when the round names another one', () => {
    expect(engineNote(snapshotOf(FORKED_CUP))).toBe(
      `Some scores here show no breakdown: round 2 was scored by other-scoring 2.1.0, and this page replays it with ${SCORING_ENGINE.name} ${SCORING_ENGINE.version}.`,
    );
  });

  it('only explains a round with its own engine: another engine on rounds whose replay agrees says nothing for the one that differs', () => {
    expect(engineNote(snapshotOf(named(SCORED, 'round-one-cup', { 1: OLDER, 3: OLDER })))).toBeNull();
  });

  it('names every round it explains, by the engine that scored each', () => {
    const v = SCORING_ENGINE.version;
    expect(engineNote(snapshotOf(named(TWO_CHANGED, 'both-cup', { 1: OLDER, 2: OLDER, 3: OLDER })))).toBe(
      `Some scores here show no breakdown: rounds 1 and 2 were scored by ${SCORING_ENGINE.name} 0.0.1, and this page replays them with ${v}.`,
    );
    const NEWER = { name: SCORING_ENGINE.name, version: '0.0.2' };
    expect(engineNote(snapshotOf(named(TWO_CHANGED, 'two-engines-cup', { 1: OLDER, 2: NEWER })))).toBe(
      `Some scores here show no breakdown: round 1 was scored by ${SCORING_ENGINE.name} 0.0.1 and round 2 by ${SCORING_ENGINE.name} 0.0.2, and this page replays them with ${v}.`,
    );
    expect(engineNote(snapshotOf(named(TWO_CHANGED, 'forked-two-cup', { 1: OLDER, 2: { name: 'other-scoring', version: '2.1.0' } })))).toBe(
      `Some scores here show no breakdown: round 1 was scored by ${SCORING_ENGINE.name} 0.0.1 and round 2 by other-scoring 2.1.0, and this page replays them with ${SCORING_ENGINE.name} ${v}.`,
    );
    // One of the two by this engine: only the other is explained.
    expect(engineNote(snapshotOf(named(TWO_CHANGED, 'one-of-two-cup', { 1: { ...SCORING_ENGINE }, 2: OLDER })))).toBe(LINE);
  });

  // Three or more rounds, and three or more engines.
  it('lists three rounds with commas and "and", and three engines with commas', () => {
    const v = SCORING_ENGINE.version;
    const THREE_CHANGED: BoardSpec = { ...TWO_CHANGED, adjust: [...(TWO_CHANGED.adjust ?? []), { round: 3, name: 'player-d', by: 50 }] };
    expect(engineNote(snapshotOf(named(THREE_CHANGED, 'three-cup', { 1: OLDER, 2: OLDER, 3: OLDER })))).toBe(
      `Some scores here show no breakdown: rounds 1, 2 and 3 were scored by ${SCORING_ENGINE.name} 0.0.1, and this page replays them with ${v}.`,
    );
    const engines = { 1: OLDER, 2: { name: SCORING_ENGINE.name, version: '0.0.2' }, 3: { name: 'other-scoring', version: '2.1.0' } };
    expect(engineNote(snapshotOf(named(THREE_CHANGED, 'three-engines-cup', engines)))).toBe(
      `Some scores here show no breakdown: round 1 was scored by ${SCORING_ENGINE.name} 0.0.1, round 2 by ${SCORING_ENGINE.name} 0.0.2, round 3 by other-scoring 2.1.0, and this page replays them with ${SCORING_ENGINE.name} ${v}.`,
    );
  });

  it('says nothing for a snapshot without the field', () => {
    expect(snapshotOf(SCORED).engine).toBeUndefined();
    expect(snapshotOf(SCORED).rounds.some((r) => 'engine' in r)).toBe(false);
    expect(engineNote(snapshotOf(SCORED))).toBeNull();
  });

  it('says nothing for a field that isn’t a name and a version', () => {
    expect(engineNote(snapshotOf(named(SCORED, 'odd-cup', { 2: { name: SCORING_ENGINE.name } })))).toBeNull();
    expect(engineNote(snapshotOf(named(SCORED, 'odder-cup', { 2: 'v0.0.1' })))).toBeNull();
  });

  it('says nothing when the rounds name this engine', () => {
    expect(
      engineNote(snapshotOf(named(SCORED, 'this-engine-cup', { 1: { ...SCORING_ENGINE }, 2: { ...SCORING_ENGINE }, 3: { ...SCORING_ENGINE } }))),
    ).toBeNull();
  });

  it('says nothing on a gauntlet board, where no score has a breakdown to miss', () => {
    const snapshot = snapshotOf(GAUNTLET_ENGINE_CUP);
    // Not vacuous: a replay does leave the hand-changed row out.
    expect(
      snapshot.rounds.some((round) => {
        const r = roundBreakdowns(snapshot, round, BOARD_SCORING);
        return r !== null && round.rows.some((row) => !r.has(rowKey(row)));
      }),
    ).toBe(true);
    expect(engineNote(snapshot)).toBeNull();
  });

  it('says nothing when another engine scored it but every replay agrees', () => {
    expect(engineNote(snapshotOf(AGREEING_CUP))).toBeNull();
  });

  it('never replays a board that names no other engine: its breakdowns are left to its tabs', () => {
    // The land board's formula reads isLand, so a replay asks the land check; the per-round cache keeps
    // the first replay. Asked first from the frame, it would fix the answer before the tabs (and the
    // coastline) ask: for a board without the field the frame must not replay at all.
    const landCalls = (board: LeaderboardSnapshot) => {
      let n = 0;
      roundBreakdowns(board, board.rounds[0], { unit: BOARD_SCORING.unit, isLand: (lat, lng) => (n++, BOARD_SCORING.isLand!(lat, lng)) });
      return n;
    };
    const plain = snapshotOf(LAND);
    expect(engineNote(plain)).toBeNull();
    expect(landCalls(plain)).toBeGreaterThan(0);
    // With another engine named it does replay (the contrast): round 1 is then already cached.
    const older = snapshotOf(named(LAND, 'land-older-cup', { 1: OLDER }));
    engineNote(older);
    expect(landCalls(older)).toBe(0);
    // Only a round that names another engine is replayed: on a board another engine baked, rounds that name none aren't.
    const unknown = snapshotOf(named(LAND, 'land-unknown-cup', {}, OLDER));
    expect(engineNote(unknown)).toBeNull();
    expect(landCalls(unknown)).toBeGreaterThan(0);
  });

  it('the replay check itself holds: the row that differs still has no breakdown on the D50 board', () => {
    const board = snapshotOf(ENGINE_CUP);
    const r2 = board.rounds[1];
    const replayed = roundBreakdowns(board, r2, BOARD_SCORING)!;
    expect(r2.rows.filter((row) => !replayed.has(rowKey(row))).map((r) => r.name)).toEqual(['player-c']);
  });
});

// ─── on the board ───

const TABS = ['Rounds', 'Table', 'Map', 'Players', 'Head to head', 'Seeds', '5K tracker', 'Scoring', 'Rules'];
const k = portKit(Leaderboard);
const boardsUp = withBoards(ENGINE_CUP, SAME_CUP, AGREEING_CUP, FORKED_CUP, UNKNOWN_CUP);
/** The line, as the frame serialises it, right under the tab bar. */
const lineIn = (dom: string) => dom.includes(`"${LINE}"`);
/** The element after the tab bar, in the frame: the line when there is one. */
const afterTabs = () => one('.lb-tabs').nextElementSibling;

onTheTestSite([VERIFY]);

describe('the line on the board (under the tab bar, on every tab)', () => {
  it('shows on every tab of the D50 board', async () => {
    const seen: string[] = [];
    const run = grouped(
      await play(
        pageCase(k, 'engine-cup, tab by tab', { url: '/leaderboard/engine-cup', edit: boardsUp }, () => [
          step('the line sits under the tab bar', (log) => log(`after the tabs: ${afterTabs()?.textContent}`)),
          ...TABS.map((t) =>
            step(t, (log) => {
              press(button(t, { within: one('.lb-tabs') }));
              seen.push(t);
              log(`tab ${t}`);
            }),
          ),
        ]),
        { channels: CHANNELS },
      ),
    );
    expect(seen).toEqual(TABS);
    expect(run.log).toContain(`after the tabs: ${LINE}`);
    // Every frame once the board is in: the overview's ('open') and each tab's after it ('mount' is before
    // the board loads, 'dispose' after the page goes).
    expect(run.frames.map((f) => f.step)).toEqual(['mount', 'open', 'the line sits under the tab bar', ...TABS, 'dispose']);
    for (const f of run.frames.slice(1, -1)) expect(lineIn(f.dom), f.step).toBe(true);
    expect(run.frames.at(-2)!.dom).toContain('class="lb-engine-note ');
  });

  for (const [slug, why] of [
    ['same-engine-cup', 'the round names this engine'],
    ['agreeing-cup', 'another engine scored it, but every replay agrees'],
    ['unknown-engine-cup', 'its rounds name no engine, on a board another engine baked'],
  ] as const)
    it(`doesn’t show when ${why}`, async () => {
      const run = grouped(
        await play(
          pageCase(k, slug, { url: `/leaderboard/${slug}/table`, edit: boardsUp }, () => [
            step('Overview', () => press(button('Overview', { within: one('.lb-tabs') }))),
          ]),
          { channels: CHANNELS },
        ),
      );
      for (const f of run.frames) {
        expect(f.dom, f.step).not.toContain('Some scores here show no breakdown');
        expect(f.dom, f.step).not.toContain('lb-engine-note');
      }
    });
});
