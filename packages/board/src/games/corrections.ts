/**
 * Manual corrections for known upstream data gaps.
 *
 * For a few rounds the official scored a larger field than the API returns — a
 * submission was dropped after scoring — which would otherwise drift everyone's
 * ranking points (the denominator in `5000·(N−rank)/(N−1)`). The dropped guess
 * is the farthest one, so the others keep their positions; only N needs fixing.
 *
 * Keyed by game id → round number → official field size. Add entries as gaps
 * are found by diffing against the official sheet.
 */
export const FIELD_SIZE_OVERRIDES: Record<number, Record<number, number>> = {
  // World TPG, Season 5: API returns 313 / 304, official scored 314 / 305.
  1: { 292: 314, 293: 305 },
};

/** The field size to score a round with — the official override, or the API count. */
export function officialFieldSize(gameId: number, roundNumber: number, apiCount: number): number {
  return FIELD_SIZE_OVERRIDES[gameId]?.[roundNumber] ?? apiCount;
}
