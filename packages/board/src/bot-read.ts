// What the TPG bot's data means to the Host tool, for the board's live fold (live.ts): what a
// post's status means for scoring (BOT_DECISION), and a round's targets in the Host tool's terms
// (targetsFromBot), read the way the Host tool reads them.

import type { TargetMode } from '@tpg-kit/geo';
import type { BotStatus } from '@tpg-kit/import';
import type { GeneratedTarget } from '@tpg-kit/targets';

/** A round's target as the bot stores it: the game-state standard's shape, a circle's radius in `ext`. */
export interface BotRoundTarget {
  id: string;
  position: number;
  geometry: unknown;
  visibility?: string;
  ext?: unknown;
}

/**
 * What a status means for scoring. A post waiting for review counts provisionally,
 * as a pasted one does. One the host asked to be edited doesn't count until that's
 * settled, and neither does one the bot found incomplete.
 */
export const BOT_DECISION: Record<Exclude<BotStatus, 'withdrawn'>, { reviewed: boolean; excluded: boolean }> = {
  seen: { reviewed: false, excluded: false },
  incomplete: { reviewed: false, excluded: true },
  verified: { reviewed: true, excluded: false },
  rejected: { reviewed: true, excluded: true },
  ignored: { reviewed: true, excluded: true },
  needs_edit: { reviewed: true, excluded: true },
};

// ─── Targets coming back from the bot ────────────────────────

/** A round's targets in the Host tool's terms. A round here has one mode, and one radius for its circles. */
export interface ToolTargets {
  targets: GeneratedTarget[];
  mode: TargetMode;
  /** For a circle round, in km. */
  radiusKm?: number;
  /** The bot's target ids, in the same order: stored as the targets' ids, so two tabs taking them write the same thing. */
  ids: string[];
  /** What was left out, in words: "an area", "a line through 3 points"… */
  ignored: string[];
}

type LatLon = { lat: number; lon: number };

const isLatLon = (value: unknown): value is LatLon => {
  const at = value as LatLon | null;
  return !!at && typeof at === 'object' && Number.isFinite(at.lat) && Number.isFinite(at.lon) && Math.abs(at.lat) <= 90 && Math.abs(at.lon) <= 180;
};

/** jsonb comes back parsed, but a string is read too, rather than lost. */
function parsed(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const coordOf = (at: LatLon) => ({ lat: at.lat, lng: at.lon });

/**
 * The bot's targets as the Host tool can hold them: points, circles (a point with a radius) and
 * two-point lines. A round here has one mode, so what doesn't fit the round's first kind is left
 * out and named, never bent into something else.
 */
export function targetsFromBot(list: readonly BotRoundTarget[]): ToolTargets {
  type Read = { id: string; kind: 'point' | 'circle' | 'line'; target: GeneratedTarget };
  const read: Read[] = [];
  const ignored: string[] = [];
  for (const each of [...list].sort((a, b) => a.position - b.position)) {
    const geometry = parsed(each.geometry) as { type?: string; at?: unknown; path?: unknown } | null;
    const ext = parsed(each.ext) as { shape?: string; radiusKm?: unknown } | null;
    if (geometry?.type === 'point' && isLatLon(geometry.at)) {
      const radius = ext?.shape === 'circle' && typeof ext.radiusKm === 'number' && ext.radiusKm > 0 ? ext.radiusKm : undefined;
      read.push({ id: each.id, kind: radius ? 'circle' : 'point', target: { coord: coordOf(geometry.at), ...(radius ? { radius } : {}) } });
    } else if (geometry?.type === 'line' && Array.isArray(geometry.path) && geometry.path.every(isLatLon)) {
      if (geometry.path.length === 2)
        read.push({ id: each.id, kind: 'line', target: { coord: coordOf(geometry.path[0]), lineEnd: coordOf(geometry.path[1]) } });
      else ignored.push(`a line through ${geometry.path.length} points`);
    } else if (geometry?.type === 'area') {
      ignored.push('an area');
    } else {
      ignored.push("a target I don't recognise");
    }
  }

  const mode: TargetMode = read.some((r) => r.kind === 'line') ? 'line' : read.some((r) => r.kind === 'circle') ? 'circle' : 'point';
  const radiusKm = mode === 'circle' ? read.find((r) => r.kind === 'circle')!.target.radius : undefined;
  /** Why a target doesn't fit the round's mode, or null when it does. */
  const misfit = (r: Read): string | null => {
    if (mode === 'line' && r.kind === 'circle') return 'a circle, in a round of lines';
    // A point in a circle round would score as a circle here, which isn't what it is.
    if (mode === 'circle' && r.kind === 'point') return 'a point, in a round of circles';
    if (mode === 'circle' && r.target.radius !== radiusKm) return 'a circle of another size';
    return null;
  };
  const kept: Read[] = [];
  for (const r of read) {
    const why = misfit(r);
    if (why) ignored.push(why);
    else kept.push(r);
  }
  return { targets: kept.map((r) => r.target), mode, ...(radiusKm ? { radiusKm } : {}), ids: kept.map((r) => r.id), ignored };
}
