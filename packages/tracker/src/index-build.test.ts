import { describe, it, expect } from 'vitest';
import { buildIndex } from './index-build';
import type { ImportRow } from './types';

const guess = (game: string, username: string, lat: number, lng: number, extra: Partial<ImportRow> = {}): ImportRow => ({
  game,
  season: '',
  round: '',
  type: 'guess',
  username,
  lat,
  lng,
  distance: '',
  rank: '',
  source_mid: '',
  discord_server: '',
  ...extra,
});

const answer = (game: string, round: string, lat: number, lng: number, season = ''): ImportRow => ({
  game,
  season,
  round,
  type: 'answer',
  username: '',
  lat,
  lng,
  distance: '',
  rank: '',
  source_mid: '',
  discord_server: '',
});

describe('buildIndex — tracker + official merge', () => {
  it('folds tracker and official guesses for the same handle into one player', () => {
    const idx = buildIndex([
      guess('Japan TPG', 'Player-a', 35, 139), // tracker map
      guess('World TPG', 'player-a', -33, 151, { discord_server: 'Official TPG API' }), // official, same person
    ]);
    expect(idx.users).toHaveLength(1);
    expect(idx.users[0].h).toBe('player-a');
    expect(idx.users[0].n).toBe(2); // both submissions counted
    expect(idx.users[0].p).toHaveLength(2); // two distinct locations
  });

  it('keeps genuinely different names as separate players', () => {
    const idx = buildIndex([guess('World TPG', 'Alice', 10, 10), guess('World TPG', 'Bob', 20, 20)]);
    expect(idx.users.map((u) => u.h).sort()).toEqual(['alice', 'bob']);
  });

  it('collects answer rows into the index, deduped per game+season+round', () => {
    const idx = buildIndex([
      answer('World TPG', '299', 40.42, -104.69, '5'),
      answer('World TPG', '299', 40.42, -104.69, '5'), // dup (tracker + official)
      answer('World TPG', '127', 23.41, -1.78, '1'),
    ]);
    expect(idx.answers).toHaveLength(2);
    // answers don't create users
    expect(idx.users).toHaveLength(0);
  });

  it('counts distinct answer spots per round, so decoy rounds are known', () => {
    const idx = buildIndex([
      answer('World TPG', '1', 40.42, -104.69, '5'),
      answer('World TPG', '1', 40.4201, -104.6901, '5'), // same spot, other source
      answer('Ambiguous TPG', '3', 10, 10, '1'),
      answer('Ambiguous TPG', '3', 20, 20, '1'), // a decoy
    ]);
    const count = (game: string) => idx.rounds!.find((r) => idx.games[r[0]] === game)![3];
    expect(count('World TPG')).toBe(1);
    expect(count('Ambiguous TPG')).toBe(2);
  });

  it('records the host per round, and rounds that only have guesses', () => {
    const idx = buildIndex([
      guess('Japan TPG', 'Player-a', 35, 139, { season: '2', round: '4', host: 'host-a' }),
      guess('World TPG', 'Player-a', 35, 139, { season: '1', round: '1', discord_server: 'Official TPG API' }),
    ]);
    expect(idx.rounds).toHaveLength(2);
    const japan = idx.rounds!.find((r) => idx.games[r[0]] === 'Japan TPG')!;
    expect(japan.slice(1, 4)).toEqual(['2', '4', 0]);
    expect(idx.hosts![japan[4]]).toBe('host-a');
    expect(idx.rounds!.find((r) => idx.games[r[0]] === 'World TPG')![4]).toBe(-1);
  });
});
