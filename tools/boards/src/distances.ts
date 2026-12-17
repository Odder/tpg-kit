// The board's distances, in the reader's unit (the shell's distanceUnit(): theirs, else the TPG's, else km).
import { formatDistance, getSmallDistanceUnit } from '@tpg-kit/shell/settings';

/**
 * A distance on the board. Two decimals (10 m), so close finishes read apart instead of both showing
 * "152 km", and whole metres or feet up close.
 */
export const fmtDist = (km: number, decimals = 2): string => formatDistance(km, { decimals });

/** Whole metres or feet, however far: a 5K's distance. */
export function fmtSmallDist(km: number): string {
  const { label, perKm } = getSmallDistanceUnit();
  return `${Math.round(km * perKm).toLocaleString('en-US')} ${label}`;
}
