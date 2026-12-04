// Fetching the trackers sheet: fetchTrackers, with the fetch it reads the sheet with: the one it's
// given (the site's: on a mock site the mock's network), else the global, looked up at each call.
// The rest of the tracker import is @tpg-kit/tracker's.

import { parseCsv, sheetCsvUrl, type TrackerRow } from '@tpg-kit/tracker';

/** The fetch the tracker import reads the sheet and the maps with: a URL string and the usual init. */
export type TrackerFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The global fetch, looked up at each call, with exactly the arguments the call gave. */
export const globalFetch: TrackerFetch = (url, init) => fetch(url, init);

/** Fetch + parse the trackers sheet into header-keyed rows. */
export async function fetchTrackers(sheetUrl: string, signal?: AbortSignal, fetch: TrackerFetch = globalFetch): Promise<TrackerRow[]> {
  const res = await fetch(sheetCsvUrl(sheetUrl), { signal });
  if (!res.ok) throw new Error(`Could not load the trackers sheet (HTTP ${res.status}).`);
  const text = await res.text();
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows
    .slice(1)
    .filter((r) => r.length >= header.length && r.some((c) => c.trim() !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])) as TrackerRow);
}
