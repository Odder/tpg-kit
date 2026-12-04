// A season as a tracker KML: what puts its submissions into everyone's player
// data. Add its link to the trackers sheet and the Tracker import reads it like
// any My Maps game, because it's the same dialect as a published board's `.kml`:
// a folder per round ("Round 12 — …"), the target as a coordinate-named pin, and
// one pin per counted submission in official order. The official rank also goes
// in a Rank column, so tied players stay tied (the import would otherwise number
// them by position).
//
// The csv-share Worker builds this from the bundled season file and serves it,
// members of the season's Discord server only, at /seasons/<id>.kml. So: relative
// imports of self-contained files only (see lib/kml/writer).

import { competitionKML, type KmlFinisher, type RoundKML } from '@tpg-kit/kml';
import type { SeasonFile, SeasonRound } from './types';

/**
 * The submissions the tracker gets for a round: every counted post, plus the
 * 5Ks, which are claimed without coordinates and so sit on the target (as
 * resultLatLng in derive.ts places them). A player with nothing posted that
 * round (no-shows, round 1 before the thread existed) has no point to give.
 */
function finishers(round: SeasonRound): KmlFinisher[] {
  return round.results.flatMap((r) => {
    const ll = r.ll ?? (r.fiveK ? round.target : null);
    if (!ll || r.rank == null) return [];
    return [
      {
        name: r.p,
        coord: { lat: ll[0], lng: ll[1] },
        distanceKm: r.km ?? 0,
        rank: r.rank,
        data: { Rank: String(r.rank) },
      },
    ];
  });
}

export function seasonToKML(season: SeasonFile): string {
  const rounds: RoundKML[] = season.rounds.map((round) => ({
    label: `Round ${round.n} — ${round.label}`,
    rows: finishers(round),
    targets: [{ coord: { lat: round.target[0], lng: round.target[1] } }],
    mode: 'point',
  }));
  return competitionKML(`${season.title} — Season ${season.season}`, rounds);
}
