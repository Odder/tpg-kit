// Adapts the tracker player index into the app's User/Point shapes so the
// existing user-search + DataSourcePicker can treat tracker players like any
// other source. One User per alias group (canonical handle); a player's points
// are merged across every handle in their alias group.

import type { Point } from '@tpg-kit/geo';
import type { PointOccurrence, User } from '@tpg-kit/import';
import { resolveGroup, type IndexedUser, type IndexedPoint, type PlayerIndex } from '@tpg-kit/tracker';
import { trackerIndex, trackerByHandle, combinedAliases } from '../tracker/tracker';

const PREFIX = 'tracker:';

/** Build an app Point (with per-use occurrences) from a merged index location. */
function pointFromMerged(idx: PlayerIndex, entry: IndexedPoint): Point {
  const [lat, lng, rawUses] = entry;
  const uses = Array.isArray(rawUses) ? rawUses : []; // guard pre-merge indexes
  // Each use carries its server so the popup can group the round list per
  // server (the "Official TPG API" server is folded in by the import).
  const occurrences: PointOccurrence[] = uses.map(([g, season, round, s]) => ({
    type: 'tracker',
    game: idx.games[g] ?? '',
    season,
    round,
    server: idx.servers?.[s] ?? '',
  }));
  return {
    lat,
    lng,
    radius: 10,
    occurrences: occurrences.length ? occurrences : undefined,
  };
}

/** Merged guess locations for a player (resolving their alias group). */
export function trackerPlayerPoints(canonical: string): Point[] {
  const idx = trackerIndex();
  if (!idx) return [];
  const group = resolveGroup(combinedAliases(), canonical);
  const byHandle = trackerByHandle();

  const points: Point[] = [];
  for (const h of group.members) {
    const u = byHandle.get(h);
    if (!u) continue;
    for (const entry of u.p) points.push(pointFromMerged(idx, entry));
  }
  return points;
}

export function isTrackerId(id: string): boolean {
  return id.startsWith(PREFIX);
}

/** One pickable User per alias-group canonical, sorted by guess count. */
export function listTrackerPlayers(): User[] {
  const idx = trackerIndex();
  if (!idx) return [];
  const aliases = combinedAliases();
  const byHandle = trackerByHandle();

  const seen = new Set<string>();
  const users: User[] = [];
  for (const u of idx.users) {
    const group = resolveGroup(aliases, u.h);
    if (seen.has(group.canonical)) continue;
    seen.add(group.canonical);

    const members = [...group.members].map((h) => byHandle.get(h)).filter((m): m is IndexedUser => !!m);
    if (!members.length) continue;

    const canonicalUser = byHandle.get(group.canonical) ?? members[0];
    const pointCount = members.reduce((sum, m) => sum + m.n, 0);
    users.push({
      discord_id: PREFIX + group.canonical,
      name: canonicalUser.d,
      username: canonicalUser.d,
      pointCount,
      // Surface alias display names so fuzzy search can match them too.
      aliases: members.filter((m) => m.h !== group.canonical).map((m) => m.d),
    });
  }
  users.sort((a, b) => b.pointCount - a.pointCount);
  return users;
}

/** All points for a tracker player, by `tracker:` id (used by the facade). */
export function loadTrackerPlayerPoints(id: string): Point[] {
  return trackerPlayerPoints(id.slice(PREFIX.length));
}

export function trackerIdToName(id: string): string {
  const canonical = id.slice(PREFIX.length);
  return trackerByHandle().get(canonical)?.d ?? canonical;
}
