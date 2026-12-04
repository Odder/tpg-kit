import { describe, it, expect } from 'vitest';
import { buildSnapshot } from './snapshot';
import { entriesFromRound, exampleEntries, placeAtDistance, sandboxDistance, sandboxRoundOf, scoreSandbox, type SandboxRound } from './sandbox';
import { computeRoundOutcome } from '@tpg-kit/scoring';
import { getDestination } from '@tpg-kit/geo';
import { DEFAULT_FORMULA } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostRound, RoundSnapshot, ScoringSettings, ScoreTerm } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

// ─── A real competition, scored by the host engine ───────────

const ROME = { lat: 41.9028, lng: 12.4964 };

const LANDMARK: ScoreTerm = { id: 'lm', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500, label: 'Landmark bonus' };
const PENALTY: ScoreTerm = { id: 'pen', kind: 'review', enabled: true, control: 'amount', op: 'add' };
const DOUBLE: ScoreTerm = { id: 'x2', kind: 'review', enabled: true, control: 'mark', op: 'multiply', amount: 2 };

const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [...DEFAULT_FORMULA.terms, LANDMARK, PENALTY, DOUBLE] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

function message(name: string, km: number, bearing: number, extra: Partial<ParsedThreadMessage> = {}): ParsedThreadMessage {
  return {
    id: name,
    fingerprint: name,
    username: name,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    excluded: false,
    reviewed: true,
    entries: [{ playerId: name, player: name, coord: getDestination(ROME, km, bearing), sourceLine: '', viaMention: false }],
    ...extra,
  };
}

const MESSAGES: ParsedThreadMessage[] = [
  message('ana', 0.05, 10),
  message('ben', 30, 80, { bonuses: { lm: 1 } }),
  message('cleo', 30, 80), // same spot as ben: tied on distance, and ben's landmark splits them
  message('dev', 410, 300, { bonuses: { pen: -750 } }),
  message('eli', 1300, 45, { bonuses: { x2: 1 } }),
  message('fay', 5200, 250, { immune: true }),
  message('gus', 7000, 120),
];

function roundSnap(scoring: ScoringSettings = SCORING): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: `${ROME.lat}, ${ROME.lng}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 0,
    scoring,
    threadMessages: MESSAGES,
    teams: [],
  };
}

function lockedRound(index: number, format: CompetitionFormat, scoring: ScoringSettings = SCORING): HostRound {
  const snapshot = roundSnap(scoring);
  const outcome = computeRoundOutcome(snapshot, [], format, [], (id) => id);
  return { id: `r${index}`, index, status: 'locked', snapshot, outcome };
}

function publish(format: CompetitionFormat, rounds: HostRound[], extra: Record<string, unknown> = {}) {
  return buildSnapshot({
    title: 'Sandbox Cup',
    rounds,
    format,
    teams: [],
    nameOf: (id) => id,
    scorer: 'closest',
    lowerWins: false,
    status: 'live',
    includeImages: false,
    generatedAt: 1,
    scoring: SCORING,
    ...extra,
  });
}

// ─── Tests ───────────────────────────────────────────────────

describe('scoreSandbox replays a published round exactly', () => {
  it('reproduces every row: place, distance and points — hand-given bonuses included', () => {
    const snap = publish({ mode: 'standard' }, [lockedRound(1, { mode: 'standard' })]);
    const round = snap.rounds[0];
    const result = scoreSandbox(snap.scoring!.current, snap.scoring!.format, sandboxRoundOf(round), entriesFromRound(round));

    expect(result.rows.map((r) => [r.name, r.rank, r.points])).toEqual(round.rows.map((r) => [r.name, r.rank, r.points]));
    result.rows.forEach((r, i) => expect(r.distanceKm).toBeCloseTo(round.rows[i].distanceKm, 9));
    // The bonuses really were in play: ben's landmark beats cleo at the same distance.
    expect(round.rows.find((r) => r.name === 'ben')!.marks).toEqual({ lm: 1 });
    expect(result.rows.findIndex((r) => r.name === 'ben')).toBeLessThan(result.rows.findIndex((r) => r.name === 'cleo'));
  });

  it('reproduces a gauntlet cut, immunity included', () => {
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 2, basis: 'round' };
    const host = lockedRound(1, format);
    const snap = publish(format, [host]);
    const round = snap.rounds[0];
    expect(round.rows.find((r) => r.name === 'fay')!.immune).toBe(true);

    const result = scoreSandbox(snap.scoring!.current, snap.scoring!.format, sandboxRoundOf(round), entriesFromRound(round));
    const out = result.rows
      .filter((r) => r.out)
      .map((r) => r.name)
      .sort();
    expect(out).toEqual([...host.outcome!.eliminated].sort());
    expect(out).not.toContain('fay');
  });

  it('feeds place rules the place by distance, and counts the field like the engine', () => {
    const snap = publish({ mode: 'standard' }, [lockedRound(1, { mode: 'standard' })]);
    const round = snap.rounds[0];
    const result = scoreSandbox(snap.scoring!.current, undefined, sandboxRoundOf(round), entriesFromRound(round));
    const ben = result.rows.find((r) => r.name === 'ben')!;
    const cleo = result.rows.find((r) => r.name === 'cleo')!;
    expect(ben.distanceRank).toBe(2);
    expect(cleo.distanceRank).toBe(2); // tied on distance (standard ties)
    expect(result.fieldSize).toBe(7);
  });
});

describe('placing a submission at a distance', () => {
  const point: SandboxRound = { targets: [{ coord: ROME }], targetMode: 'point' };
  const line: SandboxRound = { targets: [{ coord: ROME, lineEnd: { lat: 45.46, lng: 9.19 } }], targetMode: 'line' };
  const ring: SandboxRound = { targets: [{ coord: ROME, radius: 300 }], targetMode: 'circle' };

  it.each([
    ['point', point],
    ['line', line],
    ['ring', ring],
  ] as const)('lands where scoring measures it (%s)', (_n, round) => {
    for (const km of [0.05, 12, 340, 2500]) {
      expect(sandboxDistance(round, placeAtDistance(round, km, 75))).toBeCloseTo(km, 2);
    }
  });

  it('builds six example submissions from near-perfect to far away', () => {
    const entries = exampleEntries(point);
    expect(entries).toHaveLength(6);
    expect(sandboxDistance(point, entries[0].coord)).toBeLessThan(0.1);
    expect(sandboxDistance(point, entries[5].coord)).toBeCloseTo(4800, 0);
  });
});

describe('scoring rules on the snapshot', () => {
  it('publishes the current rules and format, enabled terms only, no seeds', () => {
    const off: ScoreTerm = { id: 'off', kind: 'constant', enabled: false, value: 99 };
    const snap = publish({ mode: 'gauntlet', eliminateCount: 1, seeds: ['a', 'b'] }, [lockedRound(1, { mode: 'standard' })], {
      scoring: { ...SCORING, formula: { terms: [...SCORING.formula.terms, off] } },
    });
    expect(snap.scoring!.current.formula.terms.map((t) => t.id)).toEqual(['dist', 'rank', 'bonus', 'lm', 'pen', 'x2']);
    expect(snap.scoring!.format).toEqual({ mode: 'gauntlet', eliminateCount: 1 });
  });

  it('a hidden Scoring page keeps the rules and the hand-given bonuses off the board', () => {
    const snap = publish({ mode: 'standard' }, [lockedRound(1, { mode: 'standard' })], { hiddenTabs: ['scoring'] });
    expect(snap.scoring).toBeUndefined();
    expect(snap.rounds[0].rows.some((r) => r.marks)).toBe(false);
  });

  it('names the rounds scored with different rules — but never for wording alone', () => {
    const older: ScoringSettings = { ...SCORING, formula: { terms: [DEFAULT_FORMULA.terms[0]] } };
    const reworded: ScoringSettings = {
      ...SCORING,
      formula: { terms: SCORING.formula.terms.map((t) => ({ ...t, note: 'Explained for players', label: 'Renamed' })) },
    };
    const snap = publish({ mode: 'standard' }, [
      lockedRound(1, { mode: 'standard' }, older),
      lockedRound(2, { mode: 'standard' }, older),
      lockedRound(3, { mode: 'standard' }, reworded),
    ]);
    expect(snap.scoring!.earlier).toHaveLength(1);
    expect(snap.scoring!.earlier![0].rounds).toEqual([1, 2]);
    expect(snap.scoring!.earlier![0].rules.formula.terms.map((t) => t.id)).toEqual(['dist']);
  });
});
