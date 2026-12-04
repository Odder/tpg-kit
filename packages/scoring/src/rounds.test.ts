import { describe, it, expect } from 'vitest';
import {
  competitorKey,
  computeRoundOutcome,
  activeCompetitors,
  computeStandings,
  formatLabel,
  guessRoundTimes,
  immuneKeys,
  isFormatActive,
  liveRoundSummary,
  type Standings,
} from './rounds';
import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, ParsedThreadMessage, RoundSnapshot, ScoringSettings } from './types';

// ─── Fixtures ────────────────────────────────────────────────

// A simple distance scorer: 1000 pts at the target, linearly to 0 at 20000 km.
const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 20000, shape: 'linear' }] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

/** A trusted CSV-style submission (counts without an image). */
function sub(player: string, lat: number, lng: number): ParsedThreadMessage {
  return {
    id: player,
    fingerprint: player,
    username: player,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: false,
    excluded: false,
    reviewed: false,
    source: 'csv',
    entries: [{ playerId: player, player, coord: { lat, lng }, sourceLine: '', viaMention: false }],
  };
}

function snap(subs: ParsedThreadMessage[], teams: HostTeam[] = []): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: '0, 0', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    scoring: SCORING,
    threadMessages: subs,
    teams,
  };
}

function row(name: string, points: number, rank = 1): HostLeaderboardRow {
  return {
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [{ lat: 0, lng: 0 }],
    distanceKm: 0,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  };
}

function locked(index: number, rows: HostLeaderboardRow[], eliminated: string[] = []): HostRound {
  return { id: `r${index}`, index, status: 'locked', snapshot: snap([]), outcome: { rows, eliminated, summary: '' } };
}

function soloTeams(...names: string[]): HostTeam[] {
  return names.map((n) => ({ id: n, name: n, memberIds: [n] }));
}

const GAUNTLET = (over: Partial<CompetitionFormat> = {}): CompetitionFormat => ({
  mode: 'gauntlet',
  eliminateMode: 'count',
  eliminateCount: 1,
  basis: 'round',
  ...over,
});

// A is at the target, B ~111 km out, C ~1111 km out → strictly A > B > C on points.
const NEAR = sub('Alice', 0, 0);
const MID = sub('Bob', 0, 1);
const FAR = sub('Cara', 0, 10);

// ─── Tests ───────────────────────────────────────────────────

describe('competitorKey', () => {
  it('is stable across member order (ids are opaque, so exact)', () => {
    expect(competitorKey(['Bob', 'Alice'])).toBe(competitorKey(['Alice', 'Bob']));
  });
});

describe('computeRoundOutcome — gauntlet', () => {
  it('eliminates the worst N by this round (basis: round)', () => {
    const out = computeRoundOutcome(snap([NEAR, MID, FAR]), [], GAUNTLET({ eliminateCount: 1 }), soloTeams('Alice', 'Bob', 'Cara'));
    expect(out.eliminated).toEqual([competitorKey(['Cara'])]);
    expect(out.summary).toContain('Cara');
    expect(out.summary).toContain('Alice'); // leader
    expect(out.rows[0].name).toBe('Alice');
  });

  it('eliminates worst N% of those still active', () => {
    const teams = soloTeams('Alice', 'Bob', 'Cara', 'Dee');
    const subs = [NEAR, MID, FAR, sub('Dee', 0, 20)]; // Dee furthest
    const out = computeRoundOutcome(snap(subs, teams), [], GAUNTLET({ eliminateMode: 'percent', eliminatePercent: 50 }), teams);
    expect(out.eliminated.sort()).toEqual([competitorKey(['Cara']), competitorKey(['Dee'])].sort()); // worst 2 of 4
  });

  it('rolling sum over a window flips who is eliminated vs a single round', () => {
    // Prior round: Alice bombed (0), Bob aced (1000).
    const prior = [locked(1, [row('Alice', 0), row('Bob', 1000)])];
    // This round: Alice at target (1000), Bob ~10000 km out (~500).
    const s = snap([sub('Alice', 0, 0), sub('Bob', 0, 90)]);

    const byRound = computeRoundOutcome(s, prior, GAUNTLET({ basis: 'round' }), []);
    expect(byRound.eliminated).toEqual([competitorKey(['Bob'])]); // worst this round

    const byRolling = computeRoundOutcome(s, prior, GAUNTLET({ basis: 'rollingSum', window: 2 }), []);
    expect(byRolling.eliminated).toEqual([competitorKey(['Alice'])]); // worst 2-round total
  });

  it('treats a no-show as 0 points (eliminated over a submitter)', () => {
    const teams = soloTeams('Alice', 'Ghost');
    // Only Alice submits; Ghost is on the roster but silent.
    const out = computeRoundOutcome(snap([NEAR], teams), [], GAUNTLET({ eliminateCount: 1 }), teams);
    expect(out.eliminated).toEqual([competitorKey(['Ghost'])]);
  });

  it('never eliminates the last competitor standing', () => {
    const out = computeRoundOutcome(snap([NEAR]), [], GAUNTLET({ eliminateCount: 5 }), soloTeams('Alice'));
    expect(out.eliminated).toEqual([]);
  });

  it('is deterministic for the same inputs', () => {
    const a = computeRoundOutcome(snap([NEAR, MID, FAR]), [], GAUNTLET(), soloTeams('Alice', 'Bob', 'Cara'));
    const b = computeRoundOutcome(snap([NEAR, MID, FAR]), [], GAUNTLET(), soloTeams('Alice', 'Bob', 'Cara'));
    expect(b).toEqual(a);
  });
});

describe('computeRoundOutcome — gauntlet immunity', () => {
  it('spares an immune competitor — the cut passes to the next-worst', () => {
    // Cara is worst but immune → Bob (next-worst) takes the cut.
    const subs = [NEAR, MID, { ...FAR, immune: true }];
    const out = computeRoundOutcome(snap(subs), [], GAUNTLET({ eliminateCount: 1 }), soloTeams('Alice', 'Bob', 'Cara'));
    expect(out.eliminated).toEqual([competitorKey(['Bob'])]);
    expect(out.summary).toContain('Immune: Cara');
  });

  it('eliminates nobody when everyone still at risk is immune', () => {
    const subs = [NEAR, MID, FAR].map((s) => ({ ...s, immune: true }));
    const out = computeRoundOutcome(snap(subs), [], GAUNTLET({ eliminateCount: 2 }), soloTeams('Alice', 'Bob', 'Cara'));
    expect(out.eliminated).toEqual([]);
    expect(out.summary).toContain('Nobody eliminated this round.');
  });

  it('an excluded message grants no immunity', () => {
    const subs = [NEAR, MID, { ...FAR, immune: true, excluded: true }];
    const out = computeRoundOutcome(snap(subs), [], GAUNTLET({ eliminateCount: 1 }), soloTeams('Alice', 'Bob', 'Cara'));
    // Cara's excluded message neither scores nor shields — she's a no-show, worst, out.
    expect(out.eliminated).toEqual([competitorKey(['Cara'])]);
  });

  it('passes the cut over immune competitors, shrinking when candidates run out', () => {
    // Cut of 2 among 3, but Bob and Cara are immune → the cut passes all the
    // way up to Alice (Survivor rules: immunity is absolute, even for the
    // round's best player) and shrinks to the one candidate available.
    const subs = [NEAR, { ...MID, immune: true }, { ...FAR, immune: true }];
    const out = computeRoundOutcome(snap(subs), [], GAUNTLET({ eliminateCount: 2 }), soloTeams('Alice', 'Bob', 'Cara'));
    expect(out.eliminated).toEqual([competitorKey(['Alice'])]);
  });
});

describe('computeRoundOutcome — manual eliminations', () => {
  const FIELD = () => soloTeams('Alice', 'Bob', 'Cara', 'Dee');
  const SUBS = () => [NEAR, MID, FAR, sub('Dee', 0, 20)]; // Dee worst, then Cara

  it('takes the host pick ON TOP of the rules cut', () => {
    const out = computeRoundOutcome(snap(SUBS(), FIELD()), [], GAUNTLET({ eliminateCount: 1 }), FIELD(), undefined, [{ key: competitorKey(['Alice']) }]);
    // The cut still takes its full 1 (worst = Dee); Alice goes as well.
    expect(out.eliminated.sort()).toEqual([competitorKey(['Alice']), competitorKey(['Dee'])].sort());
  });

  it('lists the pick as eliminated like anyone else, with its reason', () => {
    const out = computeRoundOutcome(snap(SUBS(), FIELD()), [], GAUNTLET({ eliminateCount: 1 }), FIELD(), undefined, [
      { key: competitorKey(['Alice']), reason: 'no submission' },
    ]);
    // One list, one word — the reason is the only thing that marks it apart.
    expect(out.summary).toContain('❌ Eliminated: Dee, Alice (no submission).');
    expect(out.summary).not.toContain('Removed by the host');
    expect(liveRoundSummary(out.summary)).toContain('⚠️ In the hot seat: Dee, Alice (no submission).');
  });

  it('drops "nobody eliminated" when the only exit was the host\'s', () => {
    const out = computeRoundOutcome(snap([NEAR, MID], soloTeams('Alice', 'Bob')), [], GAUNTLET({ eliminateCount: 0 }), soloTeams('Alice', 'Bob'), undefined, [
      { key: competitorKey(['Bob']) },
    ]);
    expect(out.eliminated).toEqual([competitorKey(['Bob'])]);
    expect(out.summary).not.toContain('Nobody eliminated');
    expect(out.summary).toContain('❌ Eliminated: Bob.');
  });

  it('a picked competitor never also fills the cut', () => {
    // Dee is worst AND hand-picked — the cut passes down to Cara instead, so
    // the round takes two, not one.
    const out = computeRoundOutcome(snap(SUBS(), FIELD()), [], GAUNTLET({ eliminateCount: 1 }), FIELD(), undefined, [{ key: competitorKey(['Dee']) }]);
    expect(out.eliminated.sort()).toEqual([competitorKey(['Cara']), competitorKey(['Dee'])].sort());
  });

  it('shrinks the cut rather than leaving nobody standing', () => {
    // Two picks out of three, cut of 1: taking it too would empty the field.
    const teams = soloTeams('Alice', 'Bob', 'Cara');
    const out = computeRoundOutcome(snap([NEAR, MID, FAR], teams), [], GAUNTLET({ eliminateCount: 1 }), teams, undefined, [
      { key: competitorKey(['Bob']) },
      { key: competitorKey(['Cara']) },
    ]);
    expect(out.eliminated.sort()).toEqual([competitorKey(['Bob']), competitorKey(['Cara'])].sort());
  });

  it('ignores a stale pick (already out, or duplicated)', () => {
    const teams = soloTeams('Alice', 'Bob', 'Cara');
    const prior = [locked(1, [row('Alice', 1000)], [competitorKey(['Cara'])])];
    const out = computeRoundOutcome(snap([NEAR, MID], teams), prior, GAUNTLET({ eliminateCount: 0 }), teams, undefined, [
      { key: competitorKey(['Cara']) },
      { key: competitorKey(['Bob']) },
      { key: competitorKey(['Bob']) },
    ]);
    expect(out.eliminated).toEqual([competitorKey(['Bob'])]);
  });

  it('attributes the pick to the round it was made in, not the latest', () => {
    const teams = soloTeams('Alice', 'Bob', 'Cara');
    // Round 7 (a season continuing a community count) takes Cara by the rules
    // and Bob by hand; round 8 runs on with Alice alone.
    const r7 = computeRoundOutcome(snap([NEAR, MID, FAR], teams), [], GAUNTLET({ eliminateCount: 1 }), teams, undefined, [
      { key: competitorKey(['Bob']), reason: 'no submission' },
    ]);
    const rounds = [{ ...locked(7, r7.rows, r7.eliminated) }, { ...locked(8, [row('Alice', 1000)]) }];
    const st = computeStandings(rounds, GAUNTLET(), teams) as Standings;
    expect(st.rows.find((r) => r.name === 'Bob')?.eliminatedRound).toBe(7);
    expect(st.rows.find((r) => r.name === 'Cara')?.eliminatedRound).toBe(7);
    expect(st.rows.find((r) => r.name === 'Alice')?.eliminatedRound).toBeUndefined();
  });
});

describe('immuneKeys', () => {
  it('collects solo keys from immune, non-excluded submissions', () => {
    const s = snap([{ ...NEAR, immune: true }, MID, { ...FAR, immune: true, excluded: true }]);
    expect(immuneKeys(s)).toEqual(new Set([competitorKey(['Alice'])]));
  });

  it('shields the whole team when a member earns immunity in a team mode', () => {
    const teams: HostTeam[] = [{ id: 't1', name: 'Duo', memberIds: ['Alice', 'Bob'] }];
    const s = { ...snap([{ ...NEAR, immune: true }], teams), scoring: { ...SCORING, teamMode: 'any' as const } };
    expect(immuneKeys(s)).toEqual(new Set([competitorKey(['Alice', 'Bob'])]));
  });
});

describe('computeRoundOutcome — standard', () => {
  it('never eliminates and names the leader', () => {
    const out = computeRoundOutcome(snap([NEAR, FAR]), [], { mode: 'standard' }, []);
    expect(out.eliminated).toEqual([]);
    expect(out.summary).toContain('Alice');
  });
});

describe('activeCompetitors', () => {
  it('excludes anyone eliminated in a prior locked round', () => {
    const prior = [locked(1, [row('Alice', 1000), row('Cara', 0)], [competitorKey(['Cara'])])];
    const active = activeCompetitors(prior, snap([]), soloTeams('Alice', 'Cara'));
    expect(active.map((c) => c.key)).toContain(competitorKey(['Alice']));
    expect(active.map((c) => c.key)).not.toContain(competitorKey(['Cara']));
  });
});

describe('computeStandings', () => {
  it('standard: sums points across rounds and ranks by total', () => {
    const rounds = [locked(1, [row('Alice', 100), row('Bob', 200)]), locked(2, [row('Alice', 500), row('Bob', 50)])];
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob')) as Standings;
    expect(st.roundCount).toBe(2);
    expect(st.rows[0].name).toBe('Alice');
    expect(st.rows[0].total).toBe(600);
    expect(st.rows[0].perRound).toEqual([100, 500]);
    expect(st.rows[1].total).toBe(250);
  });

  it('gauntlet: survivors rank above the eliminated, latest-out highest', () => {
    const rounds = [
      locked(1, [row('Alice', 900), row('Bob', 500), row('Cara', 100)], [competitorKey(['Cara'])]),
      locked(2, [row('Alice', 800), row('Bob', 400)], [competitorKey(['Bob'])]),
    ];
    const st = computeStandings(rounds, GAUNTLET(), soloTeams('Alice', 'Bob', 'Cara')) as Standings;
    expect(st.rows[0].name).toBe('Alice'); // survivor
    expect(st.rows[0].eliminatedRound).toBeUndefined();
    expect(st.rows[1].name).toBe('Bob'); // out in R2
    expect(st.rows[1].eliminatedRound).toBe(2);
    expect(st.rows[2].name).toBe('Cara'); // out earlier (R1)
    expect(st.rows[2].eliminatedRound).toBe(1);
  });

  it('eliminatedRound carries the round NUMBER for a continuation season', () => {
    // Season continuing a community count: rounds numbered 326 and 327.
    const rounds = [locked(326, [row('Alice', 900), row('Bob', 100)], [competitorKey(['Bob'])]), locked(327, [row('Alice', 800)], [])];
    const st = computeStandings(rounds, GAUNTLET(), soloTeams('Alice', 'Bob')) as Standings;
    expect(st.rows.find((r) => r.name === 'Bob')!.eliminatedRound).toBe(326);
  });
});

// ─── Golf: "Distance (m)" term + lower-wins toggle ───────────

const DIST_SCORING: ScoringSettings = {
  ...SCORING,
  lowerWins: true,
  formula: { terms: [{ id: 'm', kind: 'meters', enabled: true }] },
};
const snapD = (subs: ParsedThreadMessage[], teams: HostTeam[] = []): RoundSnapshot => ({ ...snap(subs, teams), scoring: DIST_SCORING });
const lockedD = (index: number, rows: HostLeaderboardRow[], eliminated: string[] = []): HostRound => ({
  ...locked(index, rows, eliminated),
  snapshot: snapD([]),
});

describe('golf scoring (metres term + lower wins)', () => {
  it('scores raw metres (closest = rank 1, points = distance × 1000)', () => {
    const out = computeRoundOutcome(snapD([NEAR, MID, FAR]), [], { mode: 'standard' }, soloTeams('Alice', 'Bob', 'Cara'));
    expect(out.rows.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Cara']); // closest-first
    expect(out.rows[0].points).toBe(0); // Alice at the target → 0 m
    for (const r of out.rows) expect(r.points).toBe(Math.round(r.distanceKm * 1000));
    expect(out.summary).toContain('Alice'); // leads with distance, not points
  });

  it('gauntlet eliminates the FARTHEST (highest metres), and a no-show counts as worst', () => {
    const teams = soloTeams('Alice', 'Ghost');
    // Alice nails the target (0 m); Ghost is silent. Without the lower-wins
    // flip a missing 0 would look like a perfect hit — assert Ghost goes out.
    const out = computeRoundOutcome(snapD([NEAR], teams), [], GAUNTLET({ eliminateCount: 1 }), teams);
    expect(out.eliminated).toEqual([competitorKey(['Ghost'])]);
  });

  it('standings rank the LOWEST cumulative metres first', () => {
    const rounds = [lockedD(1, [row('Alice', 100), row('Bob', 200)]), lockedD(2, [row('Alice', 500), row('Bob', 50)])];
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob')) as Standings;
    expect(st.rows[0].name).toBe('Bob'); // 250 m total beats
    expect(st.rows[0].total).toBe(250);
    expect(st.rows[1].name).toBe('Alice'); // 600 m total
  });

  it('a roster no-show ranks LAST — below the worst attendee, not tied with them', () => {
    const rounds = [lockedD(1, [row('Alice', 100), row('Bob', 300)]), lockedD(2, [row('Alice', 250), row('Bob', 50)])];
    // Ghost never submits; Bob is the worst golfer (350 m) but still beats Ghost.
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob', 'Ghost')) as Standings;
    expect(st.rows[2].name).toBe('Ghost'); // dead last
    expect(st.rows.find((r) => r.name === 'Ghost')!.total).toBe(0); // no penalty fill
    expect(
      st.rows
        .slice(0, 2)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Alice', 'Bob']); // both attendees above
  });
});

describe('computeStandings — no-score players sink (both directions)', () => {
  it('higher wins: a player who scored 0 still ranks above a never-submitter', () => {
    const rounds = [locked(1, [row('Alice', 0), row('Bob', 100)])];
    // Ghost is on the roster but silent; Alice submitted and scored 0.
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob', 'Ghost')) as Standings;
    const names = st.rows.map((r) => r.name);
    expect(st.rows[2].name).toBe('Ghost');
    expect(names.indexOf('Alice')).toBeLessThan(names.indexOf('Ghost'));
  });
});

describe('computeStandings — equal totals share a place, per the tie setting', () => {
  const tiedRound = (mode: 'standard' | 'dense' | 'none') => {
    const r = locked(1, [row('Alice', 500), row('Bob', 400), row('Cara', 400), row('Dan', 100)]);
    r.snapshot = { ...r.snapshot, scoring: { ...SCORING, ties: { mode, tolerance: 0, unit: 'km' } } };
    return [r];
  };
  const ranks = (mode: 'standard' | 'dense' | 'none') =>
    (computeStandings(tiedRound(mode), { mode: 'standard' }, soloTeams('Alice', 'Bob', 'Cara', 'Dan')) as Standings).rows.map((r) => [r.name, r.rank]);

  it('standard: 1, 2, 2, 4', () => {
    expect(ranks('standard')).toEqual([
      ['Alice', 1],
      ['Bob', 2],
      ['Cara', 2],
      ['Dan', 4],
    ]);
  });

  it('dense: 1, 2, 2, 3', () => {
    expect(ranks('dense')).toEqual([
      ['Alice', 1],
      ['Bob', 2],
      ['Cara', 2],
      ['Dan', 3],
    ]);
  });

  it('no ties: 1, 2, 3, 4', () => {
    expect(ranks('none')).toEqual([
      ['Alice', 1],
      ['Bob', 2],
      ['Cara', 3],
      ['Dan', 4],
    ]);
  });

  it('carries the tie setting for the board (left out when standard)', () => {
    const teams = soloTeams('Alice', 'Bob', 'Cara', 'Dan');
    expect((computeStandings(tiedRound('dense'), { mode: 'standard' }, teams) as Standings).ties).toBe('dense');
    expect('ties' in computeStandings(tiedRound('standard'), { mode: 'standard' }, teams)).toBe(false);
  });

  it('a tie on the total holds across rounds, whatever the per-round split', () => {
    const rounds = [locked(1, [row('Alice', 300), row('Bob', 100)]), locked(2, [row('Bob', 300), row('Alice', 100)])];
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob')) as Standings;
    expect(st.rows.map((r) => r.rank)).toEqual([1, 1]);
  });

  it('gauntlet: equal totals only tie within the same fate', () => {
    const rounds = [locked(1, [row('Alice', 500), row('Bob', 500), row('Cara', 500)], [competitorKey(['Cara'])])];
    const st = computeStandings(rounds, GAUNTLET(), soloTeams('Alice', 'Bob', 'Cara')) as Standings;
    // Alice and Bob survived on the same total — tied; Cara went out on it.
    expect(st.rows.map((r) => [r.name, r.rank])).toEqual([
      ['Alice', 1],
      ['Bob', 1],
      ['Cara', 3],
    ]);
  });

  it('never-submitters share last place with each other, not with a scorer', () => {
    const rounds = [locked(1, [row('Alice', 0)])];
    const st = computeStandings(rounds, { mode: 'standard' }, soloTeams('Alice', 'Ghost', 'Shade')) as Standings;
    expect(st.rows.map((r) => [r.name, r.rank])).toEqual([
      ['Alice', 1],
      ['Ghost', 2],
      ['Shade', 2],
    ]);
  });
});

describe('formatLabel', () => {
  it('describes the gauntlet configuration', () => {
    expect(formatLabel(GAUNTLET({ eliminateCount: 2 }))).toBe('Gauntlet · worst 2/round');
    expect(formatLabel(GAUNTLET({ basis: 'rollingAvg', window: 3 }))).toContain('avg of 3');
    expect(formatLabel({ mode: 'standard' })).toBe('Standard');
  });
});

describe('isFormatActive', () => {
  it('offers only the two supported formats while pairingFormats is off', () => {
    // Hosts pick Standard or Gauntlet; the pairing formats are parked behind
    // the flag, so the Setup picker must not let a new competition into one.
    expect(isFormatActive('standard')).toBe(true);
    expect(isFormatActive('gauntlet')).toBe(true);
    for (const mode of ['tournament', 'swiss', 'group'] as const) {
      expect(isFormatActive(mode)).toBe(false);
    }
  });

  it('offers every format when the app turns pairingFormats on', () => {
    for (const mode of ['standard', 'gauntlet', 'tournament', 'swiss', 'group'] as const) {
      expect(isFormatActive(mode, { pairingFormats: true })).toBe(true);
    }
  });
});

describe('guessRoundTimes', () => {
  const NOW = Date.parse('2026-07-06T10:00');
  const prev = (over: Partial<HostRound>): HostRound => ({ id: 'p', index: 1, status: 'locked', snapshot: {} as never, ...over }) as HostRound;

  it('starts when the previous round ends, ending after the configured length', () => {
    const g = guessRoundTimes({ durationHours: 48 }, prev({ endTime: '2026-07-08T18:00' }), NOW);
    expect(g).toEqual({ startTime: '2026-07-08T18:00', endTime: '2026-07-10T18:00' });
  });

  it('infers the duration from the previous round when no length is configured', () => {
    const g = guessRoundTimes({}, prev({ startTime: '2026-07-06T18:00', endTime: '2026-07-08T18:00' }), NOW);
    expect(g).toEqual({ startTime: '2026-07-08T18:00', endTime: '2026-07-10T18:00' });
  });

  it('derives the start from prev start + duration when prev has no end', () => {
    const g = guessRoundTimes({ durationHours: 24 }, prev({ startTime: '2026-07-06T18:00' }), NOW);
    expect(g).toEqual({ startTime: '2026-07-07T18:00', endTime: '2026-07-08T18:00' });
  });

  it('snaps the start forward to the configured time of day', () => {
    // Previous ends 14:30; rounds start at 20:00 → same day 20:00.
    const same = guessRoundTimes({ durationHours: 24, startTimeOfDay: '20:00' }, prev({ endTime: '2026-07-08T14:30' }), NOW);
    expect(same.startTime).toBe('2026-07-08T20:00');
    // Previous ends 21:00 → already past 20:00, bump to the next day.
    const nextDay = guessRoundTimes({ durationHours: 24, startTimeOfDay: '20:00' }, prev({ endTime: '2026-07-08T21:00' }), NOW);
    expect(nextDay.startTime).toBe('2026-07-09T20:00');
  });

  it('falls back to the next start-of-day occurrence when the previous round has no times', () => {
    const g = guessRoundTimes({ durationHours: 24, startTimeOfDay: '18:00' }, prev({}), NOW);
    expect(g).toEqual({ startTime: '2026-07-06T18:00', endTime: '2026-07-07T18:00' });
  });

  it('guesses nothing without defaults or previous timing', () => {
    expect(guessRoundTimes(undefined, prev({}), NOW)).toEqual({});
    expect(guessRoundTimes({}, null, NOW)).toEqual({});
  });

  it('leaves the end unset when no duration can be justified', () => {
    const g = guessRoundTimes({}, prev({ endTime: '2026-07-08T18:00' }), NOW);
    expect(g).toEqual({ startTime: '2026-07-08T18:00' });
  });
});
