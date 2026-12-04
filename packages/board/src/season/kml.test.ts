import { describe, expect, it } from 'vitest';
import { buildIndex, normalizeHandle, parseKml, type ImportRow } from '@tpg-kit/tracker';
import { standInSeason } from './stand-in.test-utils';
import { resultLatLng } from './derive';
import { seasonToKML } from './kml';
import type { SeasonFile } from './types';

// The stand-in season, through the Tracker's own parser and index: what a Tracker
// import gets once the KML's link is in the trackers sheet.

const season: SeasonFile = standInSeason();
const kml = seasonToKML(season);
const parsed = parseKml(kml);

/** Every submission the season knows a place for, as the tracker should read it. */
const expected = season.rounds.flatMap((round) =>
  round.results.flatMap((r) => {
    const ll = resultLatLng(r, round);
    return ll ? [{ round: round.n, username: r.p, lat: ll[0], lng: ll[1], rank: String(r.rank) }] : [];
  }),
);

describe('seasonToKML, read back by the Tracker', () => {
  it('gives back every placed submission, and nothing else', () => {
    const guesses = parsed.filter((r) => r.type === 'guess').map((r) => ({ round: r.round, username: r.username, lat: r.lat, lng: r.lng, rank: r.rank }));
    expect(guesses).toEqual(expected);
    // Sanity on the fixture: the season has submissions with no place to give.
    const results = season.rounds.reduce((n, r) => n + r.results.length, 0);
    expect(expected.length).toBeGreaterThan(90);
    expect(expected.length).toBeLessThan(results);
  });

  it('keeps official ranks, ties included, rather than numbering by position', () => {
    // Covered by the toEqual above; spelled out for the case that matters.
    const ties = expected.filter((e, i) => expected.some((o, j) => j !== i && o.round === e.round && o.rank === e.rank));
    expect(ties.length).toBeGreaterThan(1);
    for (const t of ties) {
      expect(parsed.find((g) => g.type === 'guess' && g.round === t.round && g.username === t.username)?.rank).toBe(t.rank);
    }
  });

  it('puts 5Ks on the target', () => {
    const fiveKs = season.rounds.flatMap((round) => round.results.filter((r) => r.fiveK && !r.ll).map((r) => ({ round, p: r.p })));
    expect(fiveKs.length).toBeGreaterThan(0);
    for (const { round, p } of fiveKs) {
      const g = parsed.find((x) => x.type === 'guess' && x.round === round.n && x.username === p);
      expect(g).toMatchObject({ lat: round.target[0], lng: round.target[1], rank: '1' });
    }
  });

  it('reads one answer per round, at its target', () => {
    const answers = parsed.filter((r) => r.type === 'answer');
    expect(answers.map((a) => [a.round, a.lat, a.lng])).toEqual(season.rounds.map((r) => [r.n, r.target[0], r.target[1]]));
  });

  it('lands in the player index under each player, every use accounted for', () => {
    // The row shape runImport builds from a sheet row + the parsed KML.
    const rows: ImportRow[] = parsed.map((r) => ({
      game: 'Mystery Gauntlet',
      season: '1',
      round: r.round ?? '1',
      type: r.type,
      username: r.username,
      lat: r.lat,
      lng: r.lng,
      distance: r.distance,
      rank: r.rank,
      source_mid: 'https://example.invalid/seasons/synthetic-gauntlet-season-1.kml',
      discord_server: 'CG',
    }));
    const index = buildIndex(rows);

    const perPlayer = new Map<string, number>();
    for (const e of expected) perPlayer.set(e.username, (perPlayer.get(e.username) ?? 0) + 1);
    expect(index.users).toHaveLength(perPlayer.size); // no two names collapse into one handle
    for (const [name, n] of perPlayer) {
      const user = index.users.find((u) => u.h === normalizeHandle(name));
      expect(user?.n, name).toBe(n);
    }
    expect(index.answers).toHaveLength(season.rounds.length);
  });
});
