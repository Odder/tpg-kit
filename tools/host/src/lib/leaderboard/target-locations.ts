// Resolve every round target's location ("🇯🇵 Japan") at publish time, so the
// baked snapshot can label rounds — the Games card's "Now playing Round N 🇯🇵"
// flag and the board's round panels — without every viewer reverse-geocoding.
//
// Sibling of pool-seeds: the async work happens here in the publish paths, and
// buildSnapshot stays pure — it just receives a synchronous lookup.

import { parseCoordinate } from '@tpg-kit/geo';
import { identifyLocationsBatch } from '@tpg-kit/import';
import type { Coordinate } from '@tpg-kit/geo';
import type { HostRound } from '@tpg-kit/scoring';

const key = (c: Coordinate) => `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;

/**
 * Build a coord → "🇯🇵 Japan" lookup for every parseable target across the
 * given rounds. Never throws — geocoding is garnish, not a publish blocker;
 * an unresolvable coord (ocean, load failure) simply stays unlabelled.
 */
export async function bakeTargetLocator(rounds: HostRound[]): Promise<(coord: Coordinate) => string | undefined> {
  const coords: Coordinate[] = [];
  for (const r of rounds) {
    for (const t of r.snapshot.targets) {
      const coord = parseCoordinate(t.input);
      if (coord) coords.push(coord);
    }
  }
  if (coords.length === 0) return () => undefined;

  try {
    const results = await identifyLocationsBatch(coords);
    return (coord) => results.get(key(coord))?.formatted ?? undefined;
  } catch (e) {
    console.warn('[leaderboard] target geocoding failed — publishing without locations:', e);
    return () => undefined;
  }
}
