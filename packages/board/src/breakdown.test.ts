import { describe, it, expect } from 'vitest';
import { buildSnapshot, rowKey, type LeaderboardSnapshot } from './snapshot';
import { breakdownFor, roundBreakdowns, seasonBreakdown } from './breakdown';
import { computeRoundOutcome } from '@tpg-kit/scoring';
import { getDestination } from '@tpg-kit/geo';
import { DEFAULT_FORMULA } from '@tpg-kit/scoring';
import type { HostRound, RoundSnapshot, ScoringSettings, ScoreTerm } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

const ROME = { lat: 41.9028, lng: 12.4964 };
const LANDMARK: ScoreTerm = { id: 'lm', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500, label: 'Landmark bonus' };
const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [...DEFAULT_FORMULA.terms, LANDMARK] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

function message(name: string, km: number, bearing: number, marked = false): ParsedThreadMessage {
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
    ...(marked ? { bonuses: { lm: 1 } } : {}),
  };
}

function round(index: number, messages: ParsedThreadMessage[]): HostRound {
  const snapshot: RoundSnapshot = {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: `${ROME.lat}, ${ROME.lng}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 0,
    scoring: SCORING,
    threadMessages: messages,
    teams: [],
  };
  return { id: `r${index}`, index, status: 'locked', snapshot, outcome: computeRoundOutcome(snapshot, [], { mode: 'standard' }, [], (id) => id) };
}

// Round 1 (16 players): cleo is 87 km further than dev, yet a landmark puts her
// ahead — a place is worth only 333 in a field this size.
const FILLERS = [300, 400, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000].map((km, i) => message(`p${i + 1}`, km, 30 * i));
const R1 = round(1, [message('ana', 0.05, 10), message('ben', 200, 80), message('cleo', 679, 200, true), message('dev', 592, 300), ...FILLERS]);
const R2 = round(2, [message('ana', 900, 10), message('ben', 20, 80), message('cleo', 300, 200), message('dev', 40, 300, true)]);

function publish(extra: Record<string, unknown> = {}): LeaderboardSnapshot {
  return buildSnapshot({
    title: 'Breakdown Cup',
    rounds: [R1, R2],
    format: { mode: 'standard' },
    teams: [],
    nameOf: (id) => id,
    scorer: 'closest',
    lowerWins: false,
    status: 'final',
    includeImages: false,
    generatedAt: 1,
    scoring: SCORING,
    ...extra,
  });
}

const key = (snap: LeaderboardSnapshot, name: string) => rowKey(snap.rounds[0].rows.find((r) => r.name === name)!);

describe('round breakdowns', () => {
  it('splits every row by rule, adding up to its published points', () => {
    const snap = publish();
    for (const row of snap.rounds[0].rows) {
      const b = breakdownFor(snap, 1, rowKey(row))!;
      expect(b.lines.reduce((s, l) => s + l.points, 0)).toBe(row.points);
    }
    const cleo = breakdownFor(snap, 1, key(snap, 'cleo'))!;
    expect(cleo.lines.find((l) => l.name === 'Landmark bonus')).toMatchObject({ points: 500, byHand: true, why: 'ticked by the host' });
  });

  it('lists only the rules that gave points', () => {
    const snap = publish();
    // ana: a 5K in 1st — distance, place and the bonus; no landmark.
    expect(breakdownFor(snap, 1, key(snap, 'ana'))!.lines.map((l) => l.name)).toEqual(['Distance points', 'Place points', 'Bonus']);
    // dev: 4th by distance, no bonus, no landmark.
    expect(breakdownFor(snap, 1, key(snap, 'dev'))!.lines.map((l) => l.name)).toEqual(['Distance points', 'Place points']);
    // cleo: no bonus, but the landmark.
    expect(breakdownFor(snap, 1, key(snap, 'cleo'))!.lines.map((l) => l.name)).toEqual(['Distance points', 'Place points', 'Landmark bonus']);
  });

  it('never shows a breakdown that disagrees with the board', () => {
    const snap = publish();
    snap.rounds[0].rows[1].points += 1;
    expect(roundBreakdowns(snap, snap.rounds[0])!.has(rowKey(snap.rounds[0].rows[1]))).toBe(false);
    expect(roundBreakdowns(snap, snap.rounds[0])!.size).toBe(snap.rounds[0].rows.length - 1);
  });

  it('has nothing to show when the host hid the Scoring page', () => {
    const snap = publish({ hiddenTabs: ['scoring'] });
    expect(breakdownFor(snap, 1, key(snap, 'ana'))).toBeNull();
    expect(seasonBreakdown(snap, key(snap, 'ana'))).toBeNull();
  });
});

describe('season breakdowns', () => {
  it('sums each rule over the season to the standings total', () => {
    const snap = publish();
    if (snap.standings.kind !== 'standard') throw new Error('expected standard standings');
    for (const row of snap.standings.rows) {
      const b = seasonBreakdown(snap, row.key)!;
      expect(b.total).toBe(row.total);
      expect(b.lines.reduce((s, l) => s + l.points, 0)).toBe(row.total);
    }
    // Nobody's season includes a rule that never gave them anything.
    for (const row of snap.standings.rows) {
      expect(seasonBreakdown(snap, row.key)!.lines.every((l) => l.points !== 0)).toBe(true);
    }
  });
});
