import { type DistanceUnit, formatDistance } from '@tpg-kit/base';

/**
 * The 5K — a near-perfect hit. TPG's own rule is "within 100 m of the target";
 * a host can set a tighter or looser one per competition (`fiveKMeters` on the
 * context, baked into the board snapshot). Absent everywhere means 100 m, so
 * every board published before the setting existed reads exactly as it did.
 */
export const DEFAULT_FIVE_K_METERS = 100;
export const MIN_FIVE_K_METERS = 1;
export const MAX_FIVE_K_METERS = 5000;

/**
 * The canonical stored value: whole metres within range. The default and
 * anything unusable come back `undefined` (absent), so a context or snapshot
 * that never touched the setting serializes byte-identically to one from
 * before it existed.
 */
export function normalizeFiveKMeters(value: unknown): number | undefined {
  // An emptied input means "back to the default", not 0 m.
  const n = typeof value === 'string' ? (value.trim() ? Number(value.trim()) : NaN) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  const m = Math.round(Math.max(MIN_FIVE_K_METERS, Math.min(MAX_FIVE_K_METERS, n)));
  return m === DEFAULT_FIVE_K_METERS ? undefined : m;
}

/** The threshold in kilometres for a stored value (absent = 100 m). */
export function fiveKKm(meters: number | undefined): number {
  return (meters ?? DEFAULT_FIVE_K_METERS) / 1000;
}

/** "100 m", "20 m", "1.5 km", or "328 ft" — the threshold as a reader sees it, in their unit. */
export function fiveKLabel(meters: number | undefined, unit: DistanceUnit = 'km'): string {
  const m = meters ?? DEFAULT_FIVE_K_METERS;
  if (unit !== 'km') return formatDistance(m / 1000, { unit });
  return m >= 1000 ? `${+(m / 1000).toFixed(2)} km` : `${m} m`;
}
