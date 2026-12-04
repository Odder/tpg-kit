/**
 * "Avoid recent rounds" — carrying a competition's own history forward into
 * the next draw.
 *
 * The host writes a RECIPE on the generator (`GenerationSettings.carryOver`):
 * how many rounds back to look, how far to keep away, how hard to push. This
 * module turns that recipe plus the actual round timeline into ORDINARY
 * generator settings — circular masks and per-region weights the sampler
 * already understands.
 *
 * Materializing rather than teaching the sampler about round history is what
 * makes the feature travel:
 * - a Fair Draw contract pins the resolved settings, so the public board's live
 *   reveal and the airgapped verifier reproduce a carried-over round with no
 *   knowledge of the competition at all;
 * - a saved generator stays portable — it means the same thing in any context;
 * - the map, the YAML export and the backup blob-stripper need no new cases.
 *
 * What a round avoided is never stored: it's implied by the rounds either side
 * of it in the same file.
 */

import { parseCoordinate } from '@tpg-kit/geo';
import { regionAt, type GenRegion } from '@tpg-kit/targets';
import type { Coordinate } from '@tpg-kit/base';
import type { CarryOverSettings, CarryOverStrength, ExclusionZone, GenerationSettings, HostRound } from './types';

/** One point an earlier round put on the map, with the round it came from. */
export interface CarriedTarget {
  coord: Coordinate;
  /** Display number of the round it came from (for labels). */
  roundIndex: number;
}

const strength = (s: CarryOverStrength | undefined): CarryOverStrength => s ?? 'off';

/** Is this recipe asking for anything at all? */
export function carryOverActive(c: CarryOverSettings | undefined): boolean {
  if (!c || c.lookback <= 0) return false;
  const byDistance = strength(c.radius) !== 'off' && (c.radiusKm ?? 0) > 0;
  return byDistance || strength(c.region) !== 'off';
}

/**
 * The `lookback` rounds immediately before `beforeRoundId`, oldest first, each
 * as its own list of points. Every round counts, whichever generator drew it —
 * "the last three rounds" means what it says. A round with no targets yields an
 * empty list rather than disappearing: it still used up a slot in the window (a
 * skipped round is a round that went by), which matters when the window slides.
 *
 * Reads each round's SCORING targets (`snapshot.targets`), not the generator's
 * raw output: those are what was actually played, hand-edits and all. Line
 * targets contribute both endpoints.
 */
export function carriedRounds(rounds: HostRound[], beforeRoundId: string | null | undefined, lookback: number): CarriedTarget[][] {
  if (lookback <= 0 || rounds.length === 0) return [];
  const at = beforeRoundId ? rounds.findIndex((r) => r.id === beforeRoundId) : -1;
  // An unknown id (or none) means "the end of the timeline" — what a fresh
  // round about to be added would see.
  const end = at >= 0 ? at : rounds.length;

  return rounds.slice(Math.max(0, end - lookback), end).map((round) => {
    const out: CarriedTarget[] = [];
    for (const t of round.snapshot?.targets ?? []) {
      const coord = parseCoordinate(t.input);
      if (coord) out.push({ coord, roundIndex: round.index });
      const lineEnd = t.lineEndInput ? parseCoordinate(t.lineEndInput) : null;
      if (lineEnd) out.push({ coord: lineEnd, roundIndex: round.index });
    }
    return out;
  });
}

/** `carriedRounds`, flattened — the points a draw actually pushes away from. */
export function carriedTargets(rounds: HostRound[], beforeRoundId: string | null | undefined, lookback: number): CarriedTarget[] {
  return carriedRounds(rounds, beforeRoundId, lookback).flat();
}

/**
 * Materialize the recipe against `carried`, returning settings the generator
 * can run as-is. Returns the SAME object when there's nothing to do, so a
 * context that doesn't use this keeps byte-identical settings (and Fair Draw
 * commitment hashes) throughout.
 *
 * `regions` is the pickable region list for the current dataset (countries or
 * custom shapes); pass [] when it isn't loaded or the dataset has none, and
 * the region rule simply doesn't apply.
 */
export function resolveCarryOver(settings: GenerationSettings, carried: CarriedTarget[], regions: GenRegion[] = []): GenerationSettings {
  const c = settings.carryOver;
  if (!carryOverActive(c) || carried.length === 0) return settings;

  const minWeight = Math.max(0, Math.min(1, c!.minWeight ?? 0.2));
  const zones = carriedZones(c!, carried, minWeight);
  const weights = carriedRegionWeights(c!, carried, regions, settings, minWeight);
  if (zones.length === 0 && !weights) return settings;

  return {
    ...settings,
    ...(zones.length > 0 ? { exclusions: [...(settings.exclusions ?? []), ...zones] } : {}),
    ...(weights ? { regionWeights: weights } : {}),
  };
}

/** One mask per carried target, blocking or merely discouraging its radius. */
function carriedZones(c: CarryOverSettings, carried: CarriedTarget[], minWeight: number): ExclusionZone[] {
  const mode = strength(c.radius);
  const radiusKm = c.radiusKm ?? 0;
  if (mode === 'off' || radiusKm <= 0) return [];
  return carried.map((t, i) => ({
    // Deterministic ids: the same history resolves to the same settings, so a
    // Fair Draw hash doesn't drift between a commit and the draw.
    id: `carry-${t.roundIndex}-${i}`,
    kind: 'circle' as const,
    enabled: true,
    mode: mode === 'block' ? ('exclude' as const) : ('discourage' as const),
    source: 'carryOver' as const,
    name: `Round ${t.roundIndex}`,
    center: t.coord,
    radiusKm,
    ...(mode === 'discourage' ? { weight: minWeight, falloff: c.falloff ?? 'linear' } : {}),
  }));
}

/**
 * Fold the region rule into the manual weight list: every region a carried
 * target landed in is switched off (block) or multiplied down (discourage).
 * Each recent round that landed there applies again, so two rounds in the same
 * country push twice as hard — the same way overlapping radii compound.
 *
 * Returns null when the rule is off or nothing matched, so the caller can leave
 * `regionWeights` untouched.
 */
function carriedRegionWeights(
  c: CarryOverSettings,
  carried: CarriedTarget[],
  regions: GenRegion[],
  settings: GenerationSettings,
  minWeight: number,
): { key: string; weight: number }[] | null {
  const mode = strength(c.region);
  if (mode === 'off' || regions.length === 0) return null;

  const factors = new Map<string, number>();
  for (const t of carried) {
    const region = regionAt(t.coord, regions);
    if (!region) continue; // landed in open water / off the shapes
    if (mode === 'block') factors.set(region.key, 0);
    else factors.set(region.key, (factors.get(region.key) ?? 1) * minWeight);
  }
  if (factors.size === 0) return null;

  const base = new Map((settings.regionWeights ?? []).map((w) => [w.key, w.weight]));
  for (const [key, factor] of factors) {
    base.set(key, Math.max(0, base.get(key) ?? 1) * factor);
  }
  return [...base].map(([key, weight]) => ({ key, weight }));
}

/** How many regions the rule would switch off — the feasibility check behind
 *  the card's warning ("this rules out everything"). */
export function carriedRegionKeys(settings: GenerationSettings, carried: CarriedTarget[], regions: GenRegion[]): string[] {
  const c = settings.carryOver;
  if (!carryOverActive(c) || strength(c!.region) === 'off' || regions.length === 0) return [];
  const keys = new Set<string>();
  for (const t of carried) {
    const region = regionAt(t.coord, regions);
    if (region) keys.add(region.key);
  }
  return [...keys];
}
