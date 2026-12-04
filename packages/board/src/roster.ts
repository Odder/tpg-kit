// A board's competitors as player NAMES — what the tools take in: the "Copy
// names" text the add-players boxes read back, and the field a "Predict round"
// link loads by name from the tracker.

import type { LeaderboardSnapshot, SnapshotRound } from './snapshot';

/**
 * Each competitor's player names, by key: a solo competitor is one name, a
 * team its members. The rows are the only place a team's members are named;
 * the competitor list names solo players (their canonical nickname).
 */
export function memberNames(snapshot: LeaderboardSnapshot): Map<string, string[]> {
  // One player's name per key part: an id, or the lowercased name old boards keyed by.
  const nameOfPart = new Map<string, string>();
  for (const c of snapshot.competitors) if (!c.key.includes('|')) nameOfPart.set(c.key, c.name);
  for (const r of snapshot.rounds) {
    for (const row of r.rows) {
      row.players.forEach((name, i) => {
        const part = row.playerIds?.[i]?.trim() || name.trim().toLowerCase();
        if (part && name.trim() && !nameOfPart.has(part)) nameOfPart.set(part, name.trim());
      });
    }
  }
  const out = new Map<string, string[]>();
  for (const c of snapshot.competitors) {
    const names = c.key
      .split('|')
      .map((p) => nameOfPart.get(p))
      .filter((n): n is string => !!n);
    out.set(c.key, names.length ? names : [c.name]);
  }
  return out;
}

/**
 * Who plays `round`: every competitor, except on a gauntlet — there it's those
 * still in when the round began, minus anyone the host removed during it.
 * Keys, in standings order.
 */
export function roundField(snapshot: LeaderboardSnapshot, round: SnapshotRound): string[] {
  const st = snapshot.standings;
  if (st.kind !== 'gauntlet') return snapshot.competitors.map((c) => c.key);
  const removed = new Set(round.manualEliminated ?? []);
  return st.rows.filter((r) => (r.eliminatedRound == null || r.eliminatedRound >= round.index) && !removed.has(r.key)).map((r) => r.key);
}

/**
 * Competitors as text the tools' add-players boxes read back: one per line, a
 * team's members tab-separated (Analysis pastes those as teams of two).
 */
export function rosterText(snapshot: LeaderboardSnapshot, keys: string[]): string {
  const members = memberNames(snapshot);
  return keys
    .map((k) => (members.get(k) ?? []).join('\t'))
    .filter(Boolean)
    .join('\n');
}
