import { describe, it, expect } from 'vitest';
import { directKmlUrl, extractMid } from './trackers';
import { parseKml } from './kml';
import { competitionKML, type RoundKML } from '@tpg-kit/kml';

// The host's leaderboard row (HostLeaderboardRow in the host types), structurally: the fields
// this test fills in, typed as the host type has them.
interface HostLeaderboardRow {
  name: string;
  players: string[];
  playerIds: string[];
  coord: { lat: number; lng: number };
  sourceCoords: { lat: number; lng: number }[];
  distanceKm: number;
  rank: number;
  points: number;
  breakdown: { ruleId: string; label: string; points: number }[];
  imageUrls: string[];
}

describe('directKmlUrl', () => {
  it('accepts a published leaderboard .kml endpoint', () => {
    const url = 'https://tpg-csv.odder.dev/leaderboards/spring-cup.kml';
    expect(directKmlUrl(url)).toBe(url);
  });

  it('accepts any http(s) URL whose path ends in .kml, ignoring query/hash', () => {
    expect(directKmlUrl('https://example.com/data/game.kml?v=2#x')).toBe('https://example.com/data/game.kml?v=2#x');
    expect(directKmlUrl('  http://host/x.KML  ')).toBe('http://host/x.KML');
  });

  it('returns null for a My Maps link (that path is handled by extractMid)', () => {
    const mymaps = 'https://www.google.com/maps/d/view?mid=1AbC_dEf&ll=0,0';
    expect(extractMid(mymaps)).toBe('1AbC_dEf');
    expect(directKmlUrl(mymaps)).toBeNull();
  });

  it('returns null for non-.kml URLs and junk', () => {
    expect(directKmlUrl('https://example.com/board')).toBeNull();
    expect(directKmlUrl('ftp://example.com/x.kml')).toBeNull();
    expect(directKmlUrl('not a url')).toBeNull();
    expect(directKmlUrl('')).toBeNull();
  });
});

describe('parseKml on a published-leaderboard KML', () => {
  // Mirror what the SPA bakes: one folder per round ("Round N"), a coordinate-
  // named black target pin, and podium pins per finisher in rank order.
  const row = (name: string, lat: number, lng: number, rank: number): HostLeaderboardRow => ({
    name,
    players: [name],
    playerIds: [name],
    coord: { lat, lng },
    sourceCoords: [{ lat, lng }],
    distanceKm: 42,
    rank,
    points: 100,
    breakdown: [],
    imageUrls: [],
  });
  const rounds: RoundKML[] = [
    {
      label: 'Round 1',
      mode: 'point',
      targets: [{ coord: { lat: 48.8584, lng: 2.2945 }, lineEnd: null }],
      rows: [row('Alice', 10, 20, 1), row('Bob', 11, 21, 2)],
    },
    {
      label: 'Round 2 — Asia',
      mode: 'point',
      targets: [{ coord: { lat: 35.68, lng: 139.76 }, lineEnd: null }],
      rows: [row('Bob', 34, 138, 1), row('Alice', 36, 140, 2)],
    },
  ];
  const kml = competitionKML('Spring Cup', rounds);

  it('extracts each finisher as a guess with the right round and username', () => {
    const parsed = parseKml(kml);
    const guesses = parsed.filter((r) => r.type === 'guess');
    expect(guesses).toHaveLength(4);
    expect(guesses.filter((g) => g.round === 1).map((g) => g.username)).toEqual(['Alice', 'Bob']);
    expect(guesses.filter((g) => g.round === 2).map((g) => g.username)).toEqual(['Bob', 'Alice']);
  });

  it('ranks finishers by folder order when the KML carries no explicit rank', () => {
    const guesses = parseKml(kml).filter((r) => r.type === 'guess');
    const r1 = guesses.filter((g) => g.round === 1);
    expect(r1.find((g) => g.username === 'Alice')?.rank).toBe('1');
    expect(r1.find((g) => g.username === 'Bob')?.rank).toBe('2');
  });

  it('treats the coordinate-named target pin as the round answer', () => {
    const answers = parseKml(kml).filter((r) => r.type === 'answer');
    // One answer per round, at the target coordinate.
    const a1 = answers.find((a) => a.round === 1);
    expect(a1).toBeTruthy();
    expect(a1!.lat).toBeCloseTo(48.8584, 4);
    expect(a1!.lng).toBeCloseTo(2.2945, 4);
  });
});
