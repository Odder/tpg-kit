// Reads the "trackers" Google Sheet (a public sheet listing each game's Google
// My Maps link) and turns it into structured rows. The sheet is fetched as CSV
// via Google's export endpoint, which sends permissive CORS headers, so this
// works entirely client-side with no proxy.

import type { TrackerRow } from './types';

const SHEET_ID_RE = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/;
const GID_RE = /[#&?]gid=([0-9]+)/;

/**
 * Turn a Google Sheets edit URL into its CSV export URL. A link without a
 * `gid` (a plain "Share" link) means the first tab — so ask for no tab rather
 * than tab 0: a sheet whose first tab was deleted or re-made has no gid 0, and
 * Google answers that with a 400.
 */
export function sheetCsvUrl(sheetUrl: string): string {
  const idMatch = sheetUrl.match(SHEET_ID_RE);
  if (!idMatch) throw new Error('That does not look like a Google Sheets URL.');
  const id = idMatch[1];
  const gid = sheetUrl.match(GID_RE)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
}

/** Pull the My Maps `mid` out of a tracker's Link cell. */
export function extractMid(link: string): string | null {
  return link.match(/mid=([^&,\s]+)/)?.[1] ?? null;
}

/**
 * A tracker Link can also be a direct KML endpoint rather than a My Maps map —
 * notably a published leaderboard's combined-rounds KML
 * (`…/leaderboards/{slug}.kml`), which we fetch as-is instead of via the My Maps
 * `mid` endpoint. Returns the URL to fetch, or null if this isn't a direct KML
 * link (a My Maps link, which `extractMid` handles, or junk). We only accept a
 * `.kml` path so a stray My Maps *viewer* URL doesn't fall through to here.
 */
export function directKmlUrl(link: string): string | null {
  const trimmed = link.trim();
  if (extractMid(trimmed)) return null; // a My Maps link — not a direct KML URL
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!/\.kml$/i.test(url.pathname)) return null;
  return url.toString();
}

export interface Facet {
  value: string;
  count: number;
}

export interface TrackerFacets {
  servers: Facet[];
  games: Facet[];
  total: number;
}

/** Count distinct Discord servers and games for the import filter UI. */
export function summarizeTrackers(trackers: TrackerRow[]): TrackerFacets {
  const servers = new Map<string, number>();
  const games = new Map<string, number>();
  for (const t of trackers) {
    const server = (t['Discord server'] ?? '').trim();
    const game = (t.Game ?? '').trim();
    servers.set(server, (servers.get(server) ?? 0) + 1);
    if (game) games.set(game, (games.get(game) ?? 0) + 1);
  }
  const toSorted = (m: Map<string, number>): Facet[] =>
    [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { servers: toSorted(servers), games: toSorted(games), total: trackers.length };
}
