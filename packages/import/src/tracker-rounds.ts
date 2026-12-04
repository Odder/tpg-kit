/**
 * The two columns a tracker-linked dataset carries (see player-link.ts), and
 * how a point's rounds come back out of them — so a dataset point shows its
 * rounds exactly like the tracker point it is: grouped per server, one round
 * a line.
 *
 * Kept tiny on purpose: the map's context menu reads it, and it mustn't drag
 * the editor engine along.
 */
import type { Point } from '@tpg-kit/geo';
import { formatOccurrence, type PointOccurrence } from './game-registry';

export const KEY_HEADER = 'tracker';
export const ROUNDS_HEADER = 'tracker rounds';
/** How the rounds cell joins its rounds. */
export const ROUNDS_SEPARATOR = '; ';

export const spotKey = (lat: number, lng: number) => `${lat.toFixed(5)},${lng.toFixed(5)}`;

const SPOT_KEY_RE = /^-?\d+\.\d{5},-?\d+\.\d{5}$/;

function cell(point: Point, header: string): string {
  const meta = point.metadata;
  if (!meta) return '';
  for (const k in meta) if (k.toLowerCase() === header) return String(meta[k]).trim();
  return '';
}

/**
 * A point's rounds: its own occurrences; else the tracker's for its spot
 * (exact, servers included — what `bySpot` holds for a linked player); else
 * read back from the rounds cell, which kept each round's text but not its
 * server.
 */
export function trackerRoundsOf(point: Point, bySpot?: ReadonlyMap<string, PointOccurrence[]> | null): PointOccurrence[] {
  if (point.occurrences?.length) return point.occurrences;
  return roundsFromCells(cell(point, KEY_HEADER), cell(point, ROUNDS_HEADER), bySpot);
}

/** The rounds behind a row's two tracker cells: the tracker's own for the spot when known, else the cell as written. */
export function roundsFromCells(key: string, rounds: string, bySpot?: ReadonlyMap<string, PointOccurrence[]> | null): PointOccurrence[] {
  const exact = key && bySpot?.get(key);
  if (exact && exact.length) return exact;
  return (
    rounds
      .split(ROUNDS_SEPARATOR.trim())
      .map((s) => s.trim())
      .filter(Boolean)
      // season/round empty → formatOccurrence prints the text as written
      .map((text) => ({ type: 'tracker' as const, game: text, season: '', round: '' }))
  );
}

// The import folds official guesses in under this server name; lists show it
// renamed and pinned to the top.
const OFFICIAL_SERVER = 'Official TPG API';
const OFFICIAL_LABEL = 'Official TPG';

export interface RoundGroup {
  label: string;
  isOfficial: boolean;
  /** Rounds read back from a dataset's text don't know their server — a lone "Other" heading would only be noise. */
  headless: boolean;
  rounds: string[];
}

/** Rounds grouped per server, "Official TPG" first, then alphabetical. */
export function groupRoundsByServer(occurrences: PointOccurrence[]): RoundGroup[] {
  const byServer = new Map<string, string[]>();
  for (const o of occurrences) {
    const server = o.type === 'tracker' ? (o.server ?? '') : '';
    const list = byServer.get(server);
    if (list) list.push(formatOccurrence(o));
    else byServer.set(server, [formatOccurrence(o)]);
  }
  return [...byServer.entries()]
    .map(([server, rounds]) => ({
      label: server === OFFICIAL_SERVER ? OFFICIAL_LABEL : server || 'Other',
      isOfficial: server === OFFICIAL_SERVER,
      headless: !server && byServer.size === 1,
      rounds,
    }))
    .sort((a, b) => (a.isOfficial !== b.isOfficial ? (a.isOfficial ? -1 : 1) : a.label.localeCompare(b.label)));
}

/** The tracker's own bookkeeping columns — shown as rounds, never as fields. */
export function isTrackerColumn(key: string, value: unknown): boolean {
  const k = key.toLowerCase();
  if (k === ROUNDS_HEADER) return true;
  return k === KEY_HEADER && SPOT_KEY_RE.test(String(value).trim());
}

/** Points with their tracker rounds attached as occurrences (unchanged when they have none). */
export function withTrackerRounds(points: Point[], bySpot?: ReadonlyMap<string, PointOccurrence[]> | null): Point[] {
  return points.map((p) => {
    if (p.occurrences?.length) return p;
    const occurrences = trackerRoundsOf(p, bySpot);
    return occurrences.length ? { ...p, occurrences } : p;
  });
}
