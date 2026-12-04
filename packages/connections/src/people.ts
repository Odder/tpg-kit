// The graph's people, flattened into typed arrays the engine can take. Two
// ways in: everyone in the tracker index (one person per alias group, so
// "player-a" and "player-a2" are one node), or a hand-picked list of players with
// their own points (from any source the app's player import supports).

import type { AliasMap, IndexedUse, PlayerIndex } from '@tpg-kit/tracker';
import { formatOccurrence, type PointOccurrence } from '@tpg-kit/import';

export interface People {
  count: number;
  /** A stable key (the canonical tracker handle where there is one) and display name per person. */
  keys: string[];
  names: string[];
  /** Guesses submitted (all uses across their locations). */
  guesses: Int32Array;
  /** Flat [lat, lng, …]; person p owns points ownerStart[p] .. ownerStart[p + 1] - 1. */
  latlng: Float64Array;
  ownerStart: Int32Array;
  /** The rounds a point was submitted in, e.g. "World TPG S3 R5". */
  roundsAt: (point: number) => string[];
  /** Any member handle → person. */
  byHandle: Map<string, number>;
  /** Players left out for having fewer than `minPoints` points. */
  excluded: number;
}

/**
 * Everyone in the tracker index, one person per alias group. Groups with fewer
 * than `minPoints` points (distinct guess locations, summed over the group's
 * handles) are left out — a handful of guesses is mostly noise, and parser junk
 * ("50 mi") lives there.
 */
export function buildPeople(index: PlayerIndex, aliases: AliasMap, minPoints = 1): People {
  const canonicalOf = new Map<string, string>();
  for (const [canonical, members] of Object.entries(aliases ?? {})) {
    canonicalOf.set(canonical, canonical);
    for (const m of members) canonicalOf.set(m, canonical);
  }

  // Group index users by alias group, keeping index order (busiest first).
  const groups = new Map<string, number[]>();
  index.users.forEach((u, i) => {
    const key = canonicalOf.get(u.h) ?? u.h;
    const g = groups.get(key);
    if (g) g.push(i);
    else groups.set(key, [i]);
  });

  const all = [...groups.entries()].map(([key, members]) => ({
    key,
    members,
    n: members.reduce((s, i) => s + index.users[i].n, 0),
    points: members.reduce((s, i) => s + index.users[i].p.length, 0),
  }));
  const entries = all.filter((e) => e.points >= minPoints).sort((a, b) => b.n - a.n);

  const count = entries.length;
  const ownerStart = new Int32Array(count + 1);
  entries.forEach((e, p) => {
    ownerStart[p + 1] = ownerStart[p] + e.points;
  });
  const total = ownerStart[count];
  const latlng = new Float64Array(total * 2);
  // Where each point came from: index user and that user's point, two per point.
  const source = new Int32Array(total * 2);
  const keys: string[] = [];
  const names: string[] = [];
  const guesses = new Int32Array(count);
  const byHandle = new Map<string, number>();
  const userAt = new Map(index.users.map((u, i) => [u.h, i]));

  let k = 0;
  entries.forEach((e, p) => {
    keys.push(e.key);
    const lead = index.users[userAt.get(e.key) ?? e.members[0]];
    names.push(lead.d);
    guesses[p] = e.n;
    for (const ui of e.members) {
      const u = index.users[ui];
      byHandle.set(u.h, p);
      u.p.forEach((pt, pi) => {
        latlng[2 * k] = pt[0];
        latlng[2 * k + 1] = pt[1];
        source[2 * k] = ui;
        source[2 * k + 1] = pi;
        k++;
      });
    }
    byHandle.set(e.key, p);
  });

  const roundsAt = (point: number) => {
    const user = index.users[source[2 * point]];
    const uses: IndexedUse[] = user?.p[source[2 * point + 1]]?.[2] ?? [];
    return uses.map(([g, season, round]) => {
      const game = index.games[g] ?? '';
      const where = [season ? `S${season}` : '', round ? `R${round}` : ''].filter(Boolean).join(' ');
      return where ? `${game} ${where}` : game;
    });
  };

  return { count, keys, names, guesses, latlng, ownerStart, roundsAt, byHandle, excluded: all.length - count };
}

export interface ListedPlayer {
  key: string;
  name: string;
  points: { lat: number; lng: number; occurrences?: PointOccurrence[] }[];
}

/** A hand-picked list of players, each with their own points. Nobody is filtered out. */
export function peopleFromList(list: ListedPlayer[]): People {
  const count = list.length;
  const ownerStart = new Int32Array(count + 1);
  list.forEach((pl, p) => {
    ownerStart[p + 1] = ownerStart[p] + pl.points.length;
  });
  const latlng = new Float64Array(ownerStart[count] * 2);
  const occurrences: (PointOccurrence[] | undefined)[] = [];
  const guesses = new Int32Array(count);
  const byHandle = new Map<string, number>();
  let k = 0;
  list.forEach((pl, p) => {
    byHandle.set(pl.key, p);
    for (const pt of pl.points) {
      latlng[2 * k] = pt.lat;
      latlng[2 * k + 1] = pt.lng;
      occurrences.push(pt.occurrences);
      guesses[p] += pt.occurrences?.length || 1;
      k++;
    }
  });
  return {
    count,
    keys: list.map((pl) => pl.key),
    names: list.map((pl) => pl.name),
    guesses,
    latlng,
    ownerStart,
    // "World TPG — S3 R5" from the registry formatter, tightened to match the tracker's labels.
    roundsAt: (point) => (occurrences[point] ?? []).map((o) => formatOccurrence(o).replace(' — ', ' ')),
    byHandle,
    excluded: 0,
  };
}
