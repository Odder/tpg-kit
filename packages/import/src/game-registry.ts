/**
 * Point occurrences — which game and round a point was played in — and how
 * to label them.
 *
 * 'official' / 'unofficial' come from the retired player API and survive
 * only in data saved back then. Their game names came from a registry that
 * API served, so they now label by id. Tracker occurrences carry their names.
 */

import type { PointOccurrence } from '@tpg-kit/geo';

export type { PointOccurrence };

/**
 * Format a single occurrence into a human-readable string.
 * E.g. "Team TPG — S2 R18" or "Official #3 — Round 47"
 */
export function formatOccurrence(occ: PointOccurrence): string {
  if (occ.type === 'official') {
    return `Official #${occ.game_id} — Round ${occ.round}`;
  }
  if (occ.type === 'tracker') {
    const where = [occ.season ? `S${occ.season}` : '', occ.round ? `R${occ.round}` : ''].filter(Boolean).join(' ');
    return where ? `${occ.game} — ${where}` : occ.game;
  }
  // unofficial
  const name = `Unofficial #${occ.unofficial_game_id}`;
  // Use layer name as round info if it contains useful info
  const layer = occ.layer;
  if (layer && layer !== 'Untitled layer' && layer !== 'Submissions') {
    return `${name} — ${layer}`;
  }
  return name;
}
