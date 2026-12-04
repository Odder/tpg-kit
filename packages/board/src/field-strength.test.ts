// The field strength's seams, case by case: where the progress goes, the demo pins, the player
// source (failing, empty, overridden) and the prepare step. Synthetic players only (D24). The
// equivalence with the recording is field-strength.golden.test.ts's.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { Point } from '@tpg-kit/geo';
import { computeFieldStrength, rowOf, type FieldPlayers, type FieldProgress, type LeaderboardSnapshot, type SnapshotRow } from './index';

/** Six seeds, as a baked pool: [lat, lng, …]. */
const SEEDS = [10, 10, 20, 20, -30, 40, 50, -60, 0, 0, 35, 70];

const id = (name: string): string => `id-${name.trim()}`;

/** A one-round board: one row per competitor (a list of player names), on the baked pool. */
function board(competitors: string[][], extra: Partial<LeaderboardSnapshot> = {}): LeaderboardSnapshot {
  const rows: SnapshotRow[] = competitors.map((names, i) => ({
    rank: i + 1,
    name: names.join(' + '),
    players: names,
    playerIds: names.map(id),
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: i * 10,
    points: 50 - i * 10,
  }));
  return {
    schemaVersion: 1,
    title: 'Field test',
    format: { mode: 'standard', label: 'Standard' },
    status: 'live',
    scorer: 'closest',
    lowerWins: false,
    generatedAt: 1,
    includeImages: false,
    competitors: competitors.map((names) => ({ key: names.map(id).sort().join('|'), name: names.join(' + '), color: '#aaaaaa' })),
    standings: { kind: 'standard', rows: [], roundCount: 1 },
    rounds: [{ index: 1, summary: 'Round 1', targetMode: 'point', targets: [], rows }],
    stats: [],
    poolSeeds: SEEDS,
    ...extra,
  };
}

const around = (lat: number, lng: number): Point[] => [
  { lat, lng },
  { lat: lat + 1, lng },
  { lat, lng: lng + 1 },
];
const PINS: Record<string, Point[]> = {
  'player-a': around(10, 10),
  'player-b': around(-30, 40),
  'player-c': around(0, 0),
};

/** A player source over `pins` (keyed by tracker name), logging each call into `log`. */
function source(pins: Record<string, Point[]>, log: unknown[] = [], extra: Partial<FieldPlayers> = {}): FieldPlayers {
  return {
    load: async () => {
      log.push('load');
      return Object.keys(pins).map((name) => ({ discord_id: `tracker:${name}`, name, username: name, pointCount: pins[name].length }));
    },
    submissions: async (sourceId) => {
      log.push(['submissions', sourceId]);
      return pins[sourceId.slice('tracker:'.length)] ?? [];
    },
    ...extra,
  };
}

const progressInto = (log: unknown[]) => (p: FieldProgress) => {
  log.push(p.done === undefined ? p.phase : [p.phase, p.done, p.total]);
};

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());
/** What field strength itself warned (geo's [PERF:…] log aside). */
const warnings = (): string[] => warn.mock.calls.map((c) => String(c[0])).filter((m) => !m.includes('[PERF:'));

const THREE = [['player-a'], ['player-b'], ['player-c']];

describe('progress', () => {
  it('reports each step in order, after prepare and around the player source', async () => {
    const log: unknown[] = [];
    const fs = await computeFieldStrength(board(THREE), {
      onProgress: progressInto(log),
      players: source(PINS, log),
      prepare: async () => {
        log.push('prepare');
      },
    });
    expect(log).toEqual([
      'prepare',
      'Loading player data…',
      'load',
      ['Reading sheets — player-a', 0, 3],
      ['submissions', 'tracker:player-a'],
      ['Reading sheets — player-b', 1, 3],
      ['submissions', 'tracker:player-b'],
      ['Reading sheets — player-c', 2, 3],
      ['submissions', 'tracker:player-c'],
      ['Measuring coverage…', 0, 3],
      ['Measuring coverage — player-a', 0, 3],
      ['Measuring coverage — player-a', 1, 3],
      ['Measuring coverage — player-b', 1, 3],
      ['Measuring coverage — player-b', 2, 3],
      ['Measuring coverage — player-c', 2, 3],
      ['Measuring coverage — player-c', 3, 3],
      'Rating the field…',
    ]);
    expect(fs.matched).toBe(3);
    expect(fs.poolSource).toBe('area');
    expect(fs.seeds).toHaveLength(6);
    expect(warnings()).toEqual([]);
  });

  it('samples the globe when the board has no pool', async () => {
    const log: unknown[] = [];
    const fs = await computeFieldStrength(board(THREE, { poolSeeds: undefined }), {
      onProgress: progressInto(log),
      demoPins: new Map(Object.entries(PINS)),
    });
    expect(log[0]).toBe('Sampling the globe…');
    expect(fs.poolSource).toBe('land');
    expect(fs.seeds).toHaveLength(40_000);
  });

  it('awaits prepare before anything else', async () => {
    const log: unknown[] = [];
    await computeFieldStrength(board(THREE), {
      onProgress: progressInto(log),
      players: source(PINS, log),
      prepare: async () => {
        log.push('prepare starts');
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push('prepare ends');
      },
    });
    expect(log.slice(0, 3)).toEqual(['prepare starts', 'prepare ends', 'Loading player data…']);
  });

  it('ends the run, as a failed WASM start did, when prepare fails', async () => {
    const fs = await computeFieldStrength(board(THREE), {
      players: source(PINS),
      prepare: async () => {
        throw new Error('no backend');
      },
    });
    expect(fs.matched).toBe(0);
    expect(fs.seeds).toEqual([]);
    expect(warnings()).toEqual(['[leaderboard] field-strength failed:']);
  });
});

describe('demo pins', () => {
  it('stand in for the player source, which is never asked', async () => {
    const log: unknown[] = [];
    const progress: unknown[] = [];
    const fs = await computeFieldStrength(board(THREE), {
      onProgress: progressInto(progress),
      demoPins: new Map(Object.entries(PINS)),
      players: source(PINS, log),
    });
    expect(log).toEqual([]);
    expect(progress).not.toContain('Loading player data…');
    expect(fs.matched).toBe(3);
    expect(fs.keys).toEqual([id('player-a'), id('player-b'), id('player-c')]);
  });

  it('give the same field as the same pins through the player source', async () => {
    const demo = await computeFieldStrength(board(THREE), { demoPins: new Map(Object.entries(PINS)) });
    const real = await computeFieldStrength(board(THREE), { players: source(PINS) });
    expect(demo).toEqual(real);
  });

  it('stop short with fewer than two players, keeping the pool', async () => {
    const fs = await computeFieldStrength(board(THREE), { demoPins: new Map([['player-a', PINS['player-a']]]) });
    expect(fs.matched).toBe(1);
    expect(fs.keys).toEqual([]);
    expect(fs.seeds).toHaveLength(6);
    expect(fs.poolSource).toBe('area');
  });
});

describe('the player source', () => {
  it('without one (and no demo pins), ends the run as a failed player fetch did', async () => {
    const progressA: unknown[] = [];
    const none = await computeFieldStrength(board(THREE), { onProgress: progressInto(progressA) });
    const warnedA = warnings();
    warn.mockClear();

    const progressB: unknown[] = [];
    const failing = await computeFieldStrength(board(THREE), {
      onProgress: progressInto(progressB),
      players: source(PINS, [], {
        load: async () => {
          throw new Error('offline');
        },
      }),
    });
    expect(none).toEqual(failing);
    expect(progressA).toEqual(progressB);
    expect(warnedA).toEqual(warnings());

    expect(progressA).toEqual(['Loading player data…']);
    expect(warnedA).toEqual(['[leaderboard] field-strength failed:']);
    expect(none).toEqual({
      seeds: [],
      keys: [],
      rows: [],
      strength: new Float64Array(),
      win: new Float64Array(),
      draw: new Float64Array(),
      seedByKey: new Map(),
      seedMetric: new Map(),
      seedKind: 'points',
      matched: 0,
      poolSource: 'land',
    });
  });

  it('with an empty player list, matches nobody but keeps the pool', async () => {
    const log: unknown[] = [];
    const fs = await computeFieldStrength(board(THREE), { players: source({}, log) });
    expect(log).toEqual(['load']);
    expect(fs.matched).toBe(0);
    expect(fs.seeds).toHaveLength(6);
    expect(fs.poolSource).toBe('area');
    expect(warnings()).toEqual([]);
  });

  it('ends the run when a sheet fails', async () => {
    const fs = await computeFieldStrength(board(THREE), {
      players: source(PINS, [], {
        submissions: async (sourceId) => {
          if (sourceId === 'tracker:player-b') throw new Error('sheet gone');
          return PINS[sourceId.slice('tracker:'.length)];
        },
      }),
    });
    expect(fs.matched).toBe(0);
    expect(fs.seeds).toEqual([]);
    expect(warnings()).toEqual(['[leaderboard] field-strength failed:']);
  });

  it('skips a player whose sheet is empty', async () => {
    const fs = await computeFieldStrength(board(THREE), { players: source({ ...PINS, 'player-b': [] }) });
    expect(fs.matched).toBe(2);
    expect(rowOf(fs, id('player-b'))).toBeNull();
    expect(rowOf(fs, id('player-a'))).toBeInstanceOf(Float64Array);
  });

  it('matches names as the World Cup does: case and punctuation aside', async () => {
    const log: unknown[] = [];
    const pins = { 'PLAYER-A': PINS['player-a'], 'Player B': PINS['player-b'], 'player.c': PINS['player-c'] };
    const fs = await computeFieldStrength(board(THREE), { players: source(pins, log) });
    expect(log.filter((e) => e !== 'load')).toEqual([
      ['submissions', 'tracker:PLAYER-A'],
      ['submissions', 'tracker:Player B'],
      ['submissions', 'tracker:player.c'],
    ]);
    expect(fs.matched).toBe(3);
  });

  it('gives no coverage to a name written with spaces around it', async () => {
    // The pins are kept under the name as written, lowercased; the competitor's members are
    // trimmed too. Known limit (README).
    const log: unknown[] = [];
    const fs = await computeFieldStrength(board([['player-a'], [' player-b '], ['player-c']]), { players: source(PINS, log) });
    expect(log).toContainEqual(['submissions', 'tracker:player-b']);
    expect(fs.matched).toBe(2);
    expect(rowOf(fs, id('player-b'))).toBeNull();
  });
});

describe('overrides', () => {
  it('send a name to another player, to no data, or to nobody known', async () => {
    const four = [...THREE, ['player-d']];
    const pins = { ...PINS, 'player-d': around(35, 70) };
    const plain = await computeFieldStrength(board(four), { players: source(pins) });

    const log: unknown[] = [];
    const fs = await computeFieldStrength(board(four), {
      players: source(pins, log, {
        overrides: { 'player-a': 'tracker:player-c', 'player-b': null, 'player-d': 'tracker:unknown' },
      }),
    });
    expect(log.filter((e) => e !== 'load')).toEqual([
      ['submissions', 'tracker:player-c'],
      ['submissions', 'tracker:player-c'],
    ]);
    expect(fs.matched).toBe(2);
    expect(rowOf(fs, id('player-a'))).toEqual(rowOf(plain, id('player-c')));
    expect(rowOf(fs, id('player-b'))).toBeNull();
    expect(rowOf(fs, id('player-d'))).toBeNull();
  });

  it('are none when the source has none', async () => {
    const log: unknown[] = [];
    await computeFieldStrength(board(THREE), { players: source(PINS, log, { overrides: undefined }) });
    expect(log.filter((e) => e !== 'load')).toHaveLength(3);
  });
});

describe('teams', () => {
  it('cover what their nearest member covers', async () => {
    const fs = await computeFieldStrength(board([['player-a', 'player-b'], ['player-c']]), { players: source(PINS) });
    const solo = await computeFieldStrength(board(THREE), { players: source(PINS) });
    const team = rowOf(fs, [id('player-a'), id('player-b')].join('|'));
    const a = rowOf(solo, id('player-a'));
    const b = rowOf(solo, id('player-b'));
    expect(team && a && b).toBeTruthy();
    expect(Array.from(team ?? [])).toEqual(Array.from(a ?? [], (d, s) => Math.min(d, b?.[s] ?? Infinity)));
  });
});
