import { describe, it, expect } from 'vitest';
import { assignRanks, computeLeaderboard, distanceToRoundTargets, isSubmission } from './scoring';
import { migrateRulesToFormula } from './formula';
import type { ParsedThreadMessage, ScoreAs, ScoreTarget, ScoringRule, ScoringSettings, SubmissionEntry } from './types';
import type { Coordinate } from '@tpg-kit/base';

let nextId = 0;

function msg(
  username: string,
  entries: { player?: string; coord: Coordinate; viaMention?: boolean; scoreAs?: ScoreAs }[],
  opts: Partial<ParsedThreadMessage> = {},
): ParsedThreadMessage {
  const fullEntries: SubmissionEntry[] = entries.map((e) => ({
    playerId: e.player ?? username,
    player: e.player ?? username,
    coord: e.coord,
    sourceLine: 'test',
    viaMention: e.viaMention ?? false,
    ...(e.scoreAs ? { scoreAs: e.scoreAs } : {}),
  }));
  return {
    id: `m${nextId++}`,
    fingerprint: `fp${nextId}`,
    username,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    entries: fullEntries,
    excluded: false,
    reviewed: false,
    ...opts,
  };
}

function scoring(overrides: Partial<ScoringSettings> = {}): ScoringSettings {
  const { rules, formula, ...rest } = overrides;
  const baseRules: ScoringRule[] = rules ?? [
    { id: 'dist', enabled: true, type: 'linearDistance', maxPoints: 1000, zeroAtKm: 1000 },
    { id: 'podium', enabled: true, type: 'placementBonus', bonuses: [300, 200, 100] },
  ];
  return {
    scorer: 'closest',
    dedupe: 'last',
    formula: formula ?? migrateRulesToFormula(baseRules),
    ...rest,
  };
}

const TARGET: ScoreTarget[] = [{ coord: { lat: 0, lng: 0 } }];

describe('distanceToRoundTargets', () => {
  it('takes the minimum over multiple targets', () => {
    const targets: ScoreTarget[] = [{ coord: { lat: 0, lng: 0 } }, { coord: { lat: 0, lng: 10 } }];
    const d = distanceToRoundTargets({ lat: 0, lng: 9 }, targets);
    expect(d).toBeLessThan(150); // ~111 km to the second target
  });

  it('measures to the line in line mode', () => {
    const targets: ScoreTarget[] = [{ coord: { lat: 0, lng: 0 }, lineEnd: { lat: 0, lng: 10 } }];
    // A point alongside the middle of the line is ~111 km away, far from both endpoints.
    const d = distanceToRoundTargets({ lat: 1, lng: 5 }, targets, 'line');
    expect(d).toBeLessThan(150);
  });

  it('measures to the circle edge in circle mode', () => {
    const targets: ScoreTarget[] = [{ coord: { lat: 0, lng: 0 } }];
    // ~555 km from center, circle radius 500 km → ~55 km from the edge.
    const d = distanceToRoundTargets({ lat: 5, lng: 0 }, targets, 'circle', 500);
    expect(d).toBeGreaterThan(20);
    expect(d).toBeLessThan(100);
  });
});

describe('submission gating — coordinates AND image required', () => {
  it('isSubmission trusts the bot on whether a photo was required, but not on a coordinate', () => {
    expect(isSubmission(msg('A', [{ coord: { lat: 0, lng: 1 } }], { source: 'bot', imageUrls: [], hasImageIndicator: false }))).toBe(true);
    expect(isSubmission(msg('A', [], { source: 'bot', imageUrls: [], hasImageIndicator: true }))).toBe(false);
  });

  it('isSubmission requires both', () => {
    expect(isSubmission(msg('A', [{ coord: { lat: 0, lng: 1 } }]))).toBe(true);
    expect(isSubmission(msg('B', [{ coord: { lat: 0, lng: 1 } }], { hasImageIndicator: false }))).toBe(false);
    expect(isSubmission(msg('C', []))).toBe(false);
  });

  it('messages without an image never score', () => {
    const messages = [msg('HasImage', [{ coord: { lat: 0, lng: 1 } }]), msg('NoImage', [{ coord: { lat: 0, lng: 0.5 } }], { hasImageIndicator: false })];
    const { rows, warnings } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('HasImage');
    expect(warnings.some((w) => w.includes('no image'))).toBe(true);
  });

  it('counts real attachment URLs as images and carries them onto the row', () => {
    const messages = [
      msg('HtmlPaste', [{ coord: { lat: 0, lng: 1 } }], {
        hasImageIndicator: false,
        imageUrls: ['https://example.invalid/attachments/1/2/x.png'],
      }),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows).toHaveLength(1);
    expect(rows[0].imageUrls).toEqual(['https://example.invalid/attachments/1/2/x.png']);
  });
});

describe('computeLeaderboard — closest', () => {
  it('ranks by distance and applies the rule stack', () => {
    const messages = [
      msg('Near', [{ coord: { lat: 0, lng: 1 } }]), // ~111 km
      msg('Far', [{ coord: { lat: 0, lng: 2 } }]), // ~222 km
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows).toHaveLength(2);
    expect(rows[0].name).toBe('Near');
    expect(rows[0].rank).toBe(1);
    expect(rows[1].rank).toBe(2);
    expect(rows[0].points).toBeGreaterThan(rows[1].points);
    const podium = rows[0].breakdown.find((b) => b.ruleId === 'podium');
    expect(podium?.points).toBe(300);
  });

  it('ignores excluded messages', () => {
    const messages = [msg('Kept', [{ coord: { lat: 0, lng: 1 } }]), msg('Excluded', [{ coord: { lat: 0, lng: 0.1 } }], { excluded: true })];
    const { rows } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Kept');
  });

  it('gives tied distances the same rank', () => {
    const messages = [msg('A', [{ coord: { lat: 0, lng: 1 } }]), msg('B', [{ coord: { lat: 0, lng: 1 } }]), msg('C', [{ coord: { lat: 0, lng: 2 } }])];
    const { rows } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows[0].rank).toBe(1);
    expect(rows[1].rank).toBe(1);
    expect(rows[2].rank).toBe(3);
  });
});

describe('dedupe modes', () => {
  const posts = () => [
    msg('Player', [{ coord: { lat: 0, lng: 5 } }]), // ~555 km
    msg('Player', [{ coord: { lat: 0, lng: 1 } }]), // ~111 km
    msg('Player', [{ coord: { lat: 0, lng: 3 } }]), // ~333 km
  ];

  it('last: keeps the most recent post', () => {
    const { rows } = computeLeaderboard(posts(), TARGET, scoring({ dedupe: 'last' }));
    expect(rows[0].distanceKm).toBeGreaterThan(300);
    expect(rows[0].distanceKm).toBeLessThan(400);
  });

  it('first: keeps the earliest post', () => {
    const { rows } = computeLeaderboard(posts(), TARGET, scoring({ dedupe: 'first' }));
    expect(rows[0].distanceKm).toBeGreaterThan(500);
  });

  it('best: keeps the closest post for the closest scorer', () => {
    const { rows } = computeLeaderboard(posts(), TARGET, scoring({ dedupe: 'best' }));
    expect(rows[0].distanceKm).toBeLessThan(150);
  });

  it('worst: keeps the furthest post for the closest scorer', () => {
    const { rows } = computeLeaderboard(posts(), TARGET, scoring({ dedupe: 'worst' }));
    expect(rows[0].distanceKm).toBeGreaterThan(500);
  });

  it('best aligns with the furthest scorer (far is good)', () => {
    const { rows } = computeLeaderboard(posts(), TARGET, scoring({ scorer: 'furthest', dedupe: 'best' }));
    expect(rows[0].distanceKm).toBeGreaterThan(500);
  });
});

describe('rankEquals rule (Distance preset)', () => {
  it('awards points equal to placement', () => {
    const messages = [
      msg('First', [{ coord: { lat: 0, lng: 1 } }]),
      msg('Second', [{ coord: { lat: 0, lng: 2 } }]),
      msg('Third', [{ coord: { lat: 0, lng: 3 } }]),
    ];
    const { rows } = computeLeaderboard(
      messages,
      TARGET,
      scoring({
        rules: [{ id: 'rankpts', enabled: true, type: 'rankEquals' }],
      }),
    );
    expect(rows.map((r) => r.points)).toEqual([1, 2, 3]);
  });
});

describe('computeLeaderboard — teams', () => {
  const team = (id: string, members: string[]) => ({ id, name: members.join(' + '), memberIds: members });
  // Target at (0,0). Players submit at various longitudes.
  const teamSettings = (mode: 'all' | 'any') => scoring({ teamMode: mode, formula: migrateRulesToFormula([]) });

  it('all-submit: scores the centroid and groups separate messages by team', () => {
    const messages = [msg('Alice', [{ coord: { lat: 0, lng: 1 } }]), msg('Bob', [{ coord: { lat: 0, lng: 3 } }])];
    const { rows } = computeLeaderboard(messages, TARGET, teamSettings('all'), 'point', undefined, [team('AB', ['Alice', 'Bob'])]);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Alice + Bob');
    expect(rows[0].coord.lng).toBeCloseTo(2, 4); // centroid of lng 1 and 3
    expect(rows[0].sourceCoords).toHaveLength(2);
  });

  it('all-submit: groups a one-message @mention submission into a team', () => {
    // One captain message posting both teammates' coords via mentions.
    const messages = [
      msg('Alice', [
        { player: 'Alice', coord: { lat: 0, lng: 1 } },
        { player: 'Bob', coord: { lat: 0, lng: 3 }, viaMention: true },
      ]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, teamSettings('all'), 'point', undefined, [team('AB', ['Alice', 'Bob'])]);
    expect(rows).toHaveLength(1);
    expect(rows[0].coord.lng).toBeCloseTo(2, 4);
  });

  it('all-submit: an incomplete team is dropped with a warning', () => {
    const messages = [msg('Alice', [{ coord: { lat: 0, lng: 1 } }])];
    const { rows, warnings } = computeLeaderboard(messages, TARGET, teamSettings('all'), 'point', undefined, [team('ABC', ['Alice', 'Bob', 'Carol'])]);
    expect(rows).toHaveLength(0);
    expect(warnings.some((w) => w.includes('missing'))).toBe(true);
  });

  it('any-submit: one member submitting represents the whole team', () => {
    const messages = [msg('Bob', [{ coord: { lat: 0, lng: 2 } }])];
    const { rows } = computeLeaderboard(messages, TARGET, teamSettings('any'), 'point', undefined, [team('ABC', ['Alice', 'Bob', 'Carol'])]);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Alice + Bob + Carol');
    expect(rows[0].coord.lng).toBe(2);
  });

  it('any-submit: the closest submitting member represents the team', () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 5 } }]),
      msg('Bob', [{ coord: { lat: 0, lng: 1 } }]), // closer to target at 0,0
    ];
    const { rows } = computeLeaderboard(messages, TARGET, teamSettings('any'), 'point', undefined, [team('AB', ['Alice', 'Bob'])]);
    expect(rows[0].coord.lng).toBe(1);
  });
});

describe('assignRanks', () => {
  const dists = [10, 10, 10, 40, 40, 90];

  it('standard: ties share and the next place skips; field = entrants', () => {
    expect(assignRanks(dists, { mode: 'standard', tolerance: 0, unit: 'km' })).toEqual({ ranks: [1, 1, 1, 4, 4, 6], fieldSize: 6 });
  });

  it('dense: ties share without skipping; field = distinct places', () => {
    expect(assignRanks(dists, { mode: 'dense', tolerance: 0, unit: 'km' })).toEqual({ ranks: [1, 1, 1, 2, 2, 3], fieldSize: 3 });
  });

  it('none: every entry gets a distinct place', () => {
    expect(assignRanks(dists, { mode: 'none', tolerance: 0, unit: 'km' })).toEqual({ ranks: [1, 2, 3, 4, 5, 6], fieldSize: 6 });
  });

  it('defaults to standard with exact matching', () => {
    expect(assignRanks([5, 5, 7]).ranks).toEqual([1, 1, 3]);
  });

  it('applies the tolerance in the given unit', () => {
    expect(assignRanks([10, 10.4, 20], { mode: 'standard', tolerance: 500, unit: 'm' }).ranks).toEqual([1, 1, 3]);
  });
});

describe('computeLeaderboard — tie handling', () => {
  // A and B share a coordinate (equal distance); C is farther.
  const tiedMessages = () => [msg('A', [{ coord: { lat: 0, lng: 1 } }]), msg('B', [{ coord: { lat: 0, lng: 1 } }]), msg('C', [{ coord: { lat: 0, lng: 2 } }])];

  it('standard ranking shares the place and skips the next (1, 1, 3)', () => {
    const { rows } = computeLeaderboard(tiedMessages(), TARGET, scoring({ ties: { mode: 'standard', tolerance: 0, unit: 'km' } }));
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 3]);
  });

  it('dense ranking shares the place without skipping (1, 1, 2)', () => {
    const { rows } = computeLeaderboard(tiedMessages(), TARGET, scoring({ ties: { mode: 'dense', tolerance: 0, unit: 'km' } }));
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 2]);
  });

  it('no ties gives every player a distinct place (1, 2, 3)', () => {
    const { rows } = computeLeaderboard(tiedMessages(), TARGET, scoring({ ties: { mode: 'none', tolerance: 0, unit: 'km' } }));
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('dense ranking scores rank points over distinct places, not entrants', () => {
    // Four players tied for 1st plus one straggler: ranks 1,1,1,1,2.
    const messages = [
      msg('A', [{ coord: { lat: 0, lng: 1 } }]),
      msg('B', [{ coord: { lat: 0, lng: 1 } }]),
      msg('C', [{ coord: { lat: 0, lng: 1 } }]),
      msg('D', [{ coord: { lat: 0, lng: 1 } }]),
      msg('E', [{ coord: { lat: 0, lng: 2 } }]),
    ];
    const settings = scoring({
      formula: { terms: [{ id: 'r', kind: 'rank', enabled: true, maxPoints: 100 }] },
      ties: { mode: 'dense', tolerance: 0, unit: 'km' },
    });
    const { rows } = computeLeaderboard(messages, TARGET, settings);
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 1, 1, 2]);
    // The field is 2 distinct places, so last place scores 0 — not (5-2)/(5-1).
    expect(rows.map((r) => r.points)).toEqual([100, 100, 100, 100, 0]);
  });

  it('tolerance ties near-equal distances', () => {
    // A and B are ~0.5 km apart in distance — tied within 1 km, but not at 0.
    const near = [msg('A', [{ coord: { lat: 0, lng: 1 } }]), msg('B', [{ coord: { lat: 0, lng: 1.005 } }]), msg('C', [{ coord: { lat: 0, lng: 5 } }])];
    const exact = computeLeaderboard(near, TARGET, scoring({ ties: { mode: 'standard', tolerance: 0, unit: 'km' } }));
    expect(exact.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    const fuzzy = computeLeaderboard(near, TARGET, scoring({ ties: { mode: 'standard', tolerance: 1, unit: 'km' } }));
    expect(fuzzy.rows.map((r) => r.rank)).toEqual([1, 1, 3]);
  });
});

describe('computeLeaderboard — furthest', () => {
  it('reverses the ordering and the distance rule', () => {
    const messages = [msg('Near', [{ coord: { lat: 0, lng: 1 } }]), msg('Far', [{ coord: { lat: 0, lng: 90 } }])];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ scorer: 'furthest' }));
    expect(rows[0].name).toBe('Far');
    const farDist = rows[0].breakdown.find((b) => b.ruleId === 'dist');
    expect(farDist?.points).toBe(1000); // beyond zeroAtKm → full points
  });
});

describe('computeLeaderboard — midpoint', () => {
  it('pairs the author with a tagged partner and scores the midpoint', () => {
    const target: ScoreTarget[] = [{ coord: { lat: 0, lng: 10 } }];
    const messages = [msg('Alice', [{ coord: { lat: 0, lng: 0 } }, { player: 'Bob', coord: { lat: 0, lng: 20 }, viaMention: true }])];
    const { rows } = computeLeaderboard(messages, target, scoring({ scorer: 'midpoint' }));
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Alice + Bob');
    expect(rows[0].distanceKm).toBeLessThan(1); // midpoint lands on the target
    expect(rows[0].sourceCoords).toHaveLength(2);
  });

  it("best dedupe keeps a team's best midpoint across reposts", () => {
    const target: ScoreTarget[] = [{ coord: { lat: 0, lng: 10 } }];
    const messages = [
      msg('Alice', [
        { coord: { lat: 0, lng: 0 } },
        { player: 'Bob', coord: { lat: 0, lng: 40 }, viaMention: true }, // midpoint lng 20 → ~1111 km
      ]),
      msg('Alice', [
        { coord: { lat: 0, lng: 0 } },
        { player: 'Bob', coord: { lat: 0, lng: 20 }, viaMention: true }, // midpoint lng 10 → 0 km
      ]),
    ];
    const { rows } = computeLeaderboard(messages, target, scoring({ scorer: 'midpoint', dedupe: 'best' }));
    expect(rows).toHaveLength(1);
    expect(rows[0].distanceKm).toBeLessThan(1);
  });

  it('warns about players who cannot form a team', () => {
    const messages = [msg('Loner', [{ coord: { lat: 0, lng: 0 } }])];
    const { rows, warnings } = computeLeaderboard(messages, TARGET, scoring({ scorer: 'midpoint' }));
    expect(rows).toHaveLength(0);
    expect(warnings.some((w) => w.includes('Loner'))).toBe(true);
  });
});

describe('computeLeaderboard — hand-applied review bonuses', () => {
  const formula = (op: 'add' | 'multiply', control: 'mark' | 'amount'): ScoringSettings['formula'] => ({
    terms: [
      { id: 'dist', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 1000 },
      { id: 'rv', kind: 'review', enabled: true, control, op, ...(control === 'mark' ? { amount: 500 } : {}) },
    ],
  });

  it('a marked message adds the bonus to its competitor only', () => {
    const messages = [msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }], { bonuses: { rv: 1 } }), msg('Bob', [{ coord: { lat: 0, lng: 0.2 } }])];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ formula: formula('add', 'mark') }));
    const alice = rows.find((r) => r.name === 'Alice')!;
    const bob = rows.find((r) => r.name === 'Bob')!;
    expect(alice.points - Math.round(1000 * (1 - alice.distanceKm / 1000))).toBe(500);
    expect(bob.points).toBe(Math.round(1000 * (1 - bob.distanceKm / 1000)));
    expect(alice.breakdown.find((b) => b.ruleId === 'rv')!.points).toBe(500);
  });

  it('a typed multiplier scales the score', () => {
    const messages = [msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }], { bonuses: { rv: 2 } })];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ formula: formula('multiply', 'amount') }));
    const base = Math.round(1000 * (1 - rows[0].distanceKm / 1000));
    expect(rows[0].points).toBe(base * 2);
  });

  it('marks on an excluded message are ignored', () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }], { bonuses: { rv: 1 }, excluded: true }),
      msg('Alice', [{ coord: { lat: 0, lng: 0.15 } }]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ formula: formula('add', 'mark') }));
    expect(rows).toHaveLength(1);
    expect(rows[0].breakdown.find((b) => b.ruleId === 'rv')!.points).toBe(0);
  });

  it('a midpoint team message marks the whole team once', () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }, { player: 'Bob', coord: { lat: 0, lng: -0.1 }, viaMention: true }], { bonuses: { rv: 1 } }),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ scorer: 'midpoint', formula: formula('add', 'mark') }));
    expect(rows).toHaveLength(1);
    expect(rows[0].breakdown.find((b) => b.ruleId === 'rv')!.points).toBe(500);
  });

  it("typed amounts sum across a player's counted messages", () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }], { bonuses: { rv: 200 } }),
      msg('Alice', [{ coord: { lat: 0, lng: 0.1 } }], { bonuses: { rv: 300 } }),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ dedupe: 'best', formula: formula('add', 'amount') }));
    expect(rows[0].breakdown.find((b) => b.ruleId === 'rv')!.points).toBe(500);
  });

  it('a marked bonus RE-RANKS the board — the farther player takes 1st', () => {
    const messages = [msg('Near', [{ coord: { lat: 0, lng: 0.5 } }]), msg('Far', [{ coord: { lat: 0, lng: 1 } }], { bonuses: { rv: 1 } })];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ formula: formula('add', 'mark') }));
    // Near ≈ 944 pts; Far ≈ 889 + 500 = 1389 pts → Far leads by points.
    expect(rows.map((r) => r.name)).toEqual(['Far', 'Near']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2]);
    expect(rows[0].points).toBeGreaterThan(rows[1].points);
  });

  it('golf (lower wins): a typed penalty pushes a player DOWN the board', () => {
    const golf: ScoringSettings['formula'] = {
      terms: [
        { id: 'm', kind: 'meters', enabled: true },
        { id: 'rv', kind: 'review', enabled: true, control: 'amount', op: 'add' },
      ],
    };
    const messages = [
      msg('Near', [{ coord: { lat: 0, lng: 0.5 } }], { bonuses: { rv: 200_000 } }), // +200 km penalty
      msg('Far', [{ coord: { lat: 0, lng: 1 } }]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ lowerWins: true, formula: golf }));
    expect(rows.map((r) => r.name)).toEqual(['Far', 'Near']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2]);
  });

  it('a tolerance-tied pair keeps its shared place unless a mark splits it', () => {
    // A and B ~0.5 km apart — tied within 1 km. Their distance points differ
    // by a hair, which must NOT split the place the host declared tied.
    const near = () => [msg('A', [{ coord: { lat: 0, lng: 1 } }]), msg('B', [{ coord: { lat: 0, lng: 1.005 } }]), msg('C', [{ coord: { lat: 0, lng: 5 } }])];
    const withTies = (msgs: ParsedThreadMessage[]) =>
      computeLeaderboard(
        msgs,
        TARGET,
        scoring({
          ties: { mode: 'standard', tolerance: 1, unit: 'km' },
          formula: {
            terms: [
              { id: 'dist', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 1000 },
              { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500 },
            ],
          },
        }),
      );
    expect(withTies(near()).rows.map((r) => r.rank)).toEqual([1, 1, 3]);

    // Mark B: the bonus legitimately splits the tie — B takes 1st alone.
    const marked = near();
    marked[1] = { ...marked[1], bonuses: { rv: 1 } };
    const { rows } = withTies(marked);
    expect(rows.map((r) => r.name)).toEqual(['B', 'A', 'C']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('without review terms the board stays distance-ordered (unchanged behaviour)', () => {
    // Golf-style points (= place) WITHOUT lowerWins: points rise with distance,
    // and the board must not flip.
    const messages = [msg('First', [{ coord: { lat: 0, lng: 1 } }]), msg('Second', [{ coord: { lat: 0, lng: 2 } }])];
    const { rows } = computeLeaderboard(
      messages,
      TARGET,
      scoring({
        formula: { terms: [{ id: 'p', kind: 'rankValue', enabled: true }] },
      }),
    );
    expect(rows.map((r) => r.name)).toEqual(['First', 'Second']);
    expect(rows.map((r) => r.points)).toEqual([1, 2]);
  });
});

describe('computeLeaderboard — score as (host rulings)', () => {
  /** Link `from`'s first entry to `to`'s entry `entry` (fingerprints are minted by msg()). */
  function link(from: ParsedThreadMessage, to: ParsedThreadMessage, entry = 0, note?: string): void {
    from.entries[0].scoreAs = { kind: 'link', fingerprint: to.fingerprint, entry, ...(note ? { note } : {}) };
  }

  it('a spot moves where distance is measured, never where the submission sits', () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 3 }, scoreAs: { kind: 'spot', coord: { lat: 0, lng: 0.5 }, note: 'summit rule' } }]),
      msg('Bob', [{ coord: { lat: 0, lng: 1 } }]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring());
    expect(rows.map((r) => r.name)).toEqual(['Alice', 'Bob']);
    const alice = rows[0];
    expect(alice.coord).toEqual({ lat: 0, lng: 3 });
    expect(alice.sourceCoords).toEqual([{ lat: 0, lng: 3 }]);
    expect(alice.scoredAt).toEqual({ lat: 0, lng: 0.5 });
    expect(alice.distanceKm).toBeCloseTo(55.6, 0);
    expect(alice.scoreAs).toEqual({ note: 'summit rule' });
    expect(rows[1].scoredAt).toBeUndefined();
    expect(rows[1].scoreAs).toBeUndefined();
  });

  it('a link to another submission ties the two — both rows name each other', () => {
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 } }]);
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }]);
    const cara = msg('Cara', [{ coord: { lat: 0, lng: 1.5 } }]);
    link(bob, alice);
    const { rows } = computeLeaderboard([alice, bob, cara], TARGET, scoring());
    expect(rows.map((r) => [r.name, r.rank])).toEqual([
      ['Alice', 1],
      ['Bob', 1],
      ['Cara', 3],
    ]);
    const [a, b] = rows;
    expect(b.distanceKm).toBe(a.distanceKm);
    expect(b.points).toBe(a.points);
    expect(b.coord).toEqual({ lat: 0, lng: 2 });
    expect(b.scoredAt).toEqual({ lat: 0, lng: 1 });
    expect(b.scoreAs).toEqual({ tiedWith: ['Alice'] });
    // Alice keeps her own spot but knows she's in a tie.
    expect(a.scoredAt).toBeUndefined();
    expect(a.scoreAs).toEqual({ tiedWith: ['Bob'] });
  });

  it('a manual tie shares the place even under "no ties"', () => {
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 } }]);
    const cara = msg('Cara', [{ coord: { lat: 0, lng: -1 } }]); // same distance by coincidence
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }]);
    link(bob, alice);
    const { rows } = computeLeaderboard([alice, cara, bob], TARGET, scoring({ ties: { mode: 'none', tolerance: 0, unit: 'km' } }));
    // The linked pair is pulled together and shares 1st; the coincidence doesn't.
    expect(rows.map((r) => [r.name, r.rank])).toEqual([
      ['Alice', 1],
      ['Bob', 1],
      ['Cara', 3],
    ]);
  });

  it('links are live and follow chains to the root spot', () => {
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 }, scoreAs: { kind: 'spot', coord: { lat: 0, lng: 0.2 } } }]);
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }]);
    const cara = msg('Cara', [{ coord: { lat: 0, lng: 3 } }]);
    link(bob, alice);
    link(cara, bob);
    const { rows } = computeLeaderboard([alice, bob, cara], TARGET, scoring());
    expect(new Set(rows.map((r) => r.distanceKm)).size).toBe(1);
    expect(rows.every((r) => r.rank === 1)).toBe(true);
    expect(rows.every((r) => r.scoredAt?.lng === 0.2)).toBe(true);
    expect(rows.find((r) => r.name === 'Cara')!.scoreAs!.tiedWith).toEqual(['Alice', 'Bob']);
  });

  it('a link that points nowhere falls back to the submitted spot with a warning', () => {
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 }, scoreAs: { kind: 'link', fingerprint: 'gone', entry: 0 } }]);
    const { rows, warnings } = computeLeaderboard([bob], TARGET, scoring());
    expect(rows[0].scoredAt).toBeUndefined();
    expect(rows[0].scoreAs).toBeUndefined();
    expect(rows[0].distanceKm).toBeCloseTo(222.4, 0);
    expect(warnings.some((w) => w.includes('Bob') && w.includes('no longer'))).toBe(true);
  });

  it('a loop is broken where it closes, with a warning', () => {
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 } }]);
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }]);
    link(alice, bob);
    link(bob, alice);
    const { rows, warnings } = computeLeaderboard([alice, bob], TARGET, scoring());
    expect(warnings.some((w) => w.includes('loop'))).toBe(true);
    // Both still score, at one shared (submitted) spot — a tie.
    expect(rows[0].distanceKm).toBe(rows[1].distanceKm);
  });

  it('a link resolves even when the linked message is excluded', () => {
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 } }], { excluded: true });
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }]);
    link(bob, alice);
    const { rows } = computeLeaderboard([alice, bob], TARGET, scoring());
    expect(rows).toHaveLength(1);
    expect(rows[0].scoredAt).toEqual({ lat: 0, lng: 1 });
    expect(rows[0].scoreAs).toEqual({});
  });

  it('best dedupe picks by where each post is scored', () => {
    const messages = [
      msg('Alice', [{ coord: { lat: 0, lng: 1 } }]),
      msg('Alice', [{ coord: { lat: 0, lng: 3 }, scoreAs: { kind: 'spot', coord: { lat: 0, lng: 0.5 } } }]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ dedupe: 'best' }));
    expect(rows[0].coord).toEqual({ lat: 0, lng: 3 });
    expect(rows[0].scoredAt).toEqual({ lat: 0, lng: 0.5 });
  });

  it('midpoint: moving one partner moves the scored midpoint, not the drawn one', () => {
    const messages = [
      msg('Alice', [
        { coord: { lat: 0, lng: 2 } },
        { player: 'Bob', coord: { lat: 0, lng: 4 }, viaMention: true, scoreAs: { kind: 'spot', coord: { lat: 0, lng: 0 } } },
      ]),
    ];
    const { rows } = computeLeaderboard(messages, TARGET, scoring({ scorer: 'midpoint' }));
    expect(rows[0].coord.lng).toBeCloseTo(3, 6);
    expect(rows[0].sourceCoords).toEqual([
      { lat: 0, lng: 2 },
      { lat: 0, lng: 4 },
    ]);
    expect(rows[0].scoredAt!.lng).toBeCloseTo(1, 6);
    expect(rows[0].distanceKm).toBeCloseTo(111.2, 0);
  });

  it('a review mark can still split a manual tie', () => {
    const formula: ScoringSettings['formula'] = {
      terms: [
        { id: 'dist', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 1000 },
        { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 50 },
      ],
    };
    const alice = msg('Alice', [{ coord: { lat: 0, lng: 1 } }]);
    const bob = msg('Bob', [{ coord: { lat: 0, lng: 2 } }], { bonuses: { rv: 1 } });
    link(bob, alice);
    const { rows } = computeLeaderboard([alice, bob], TARGET, scoring({ formula }));
    expect(rows.map((r) => [r.name, r.rank])).toEqual([
      ['Bob', 1],
      ['Alice', 2],
    ]);
  });
});

describe('computeLeaderboard — no targets', () => {
  it('returns a warning instead of rows', () => {
    const { rows, warnings } = computeLeaderboard([msg('A', [{ coord: { lat: 0, lng: 1 } }])], [], scoring());
    expect(rows).toHaveLength(0);
    expect(warnings.length).toBeGreaterThan(0);
  });
});
