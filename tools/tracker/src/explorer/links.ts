// Hand-offs to Proximity, in the link format it already reads. These are links
// a person follows on purpose, so they go to /analysis/proximity directly
// rather than through toolPath() (which decides where GENERATED links open).
// The page is the shell's link('proximity:analysis') (D45's amendment): null on a
// site without Proximity, and so is the hand-off, so the view shows no button.

import { link } from '@tpg-kit/shell';
import { encodeURLState, type URLPlayer } from '@tpg-kit/links';
import type { Standing, Table } from '@tpg-kit/explorer';

/** One round: its target, and everyone's submission as a player. */
export function roundInProximity(t: Table, r: number, standings: Standing[]): string | null {
  const a = t.rounds[r].target;
  if (!a || !t.rounds[r].scored) return null;
  const players: URLPlayer[] = standings.map((s) => ({
    name: t.persons[s.person].name,
    points: [{ lat: Math.round(t.lat[s.row] * 1e5) / 1e5, lng: Math.round(t.lng[s.row] * 1e5) / 1e5 }],
  }));
  const page = link('proximity:analysis');
  return page === null ? null : `${page}${encodeURLState({ targets: { type: 'p', entries: [[a.lat, a.lng]] }, players, scoring: 'closest' })}`;
}

/** A set of players as the roster, each loaded by name with all their submissions. */
export function playersInProximity(names: string[]): string | null {
  const page = link('proximity:analysis');
  return page === null ? null : `${page}${encodeURLState({ playerNames: names, scoring: 'closest' })}`;
}
