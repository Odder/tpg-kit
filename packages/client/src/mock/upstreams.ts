// The services the mock fakes besides the Worker and the bot: the official TPG API and the Google
// Sheets export behind the Worker's passthroughs, Challonge behind the site's own Pages Function,
// the World Cup's CSV wherever its config points, the drand relays, and what the tracker import
// reads in the browser: the trackers sheet's CSV export at the site's trackers sheet, and
// each My Maps map's KML. Each serves the mock's seeded data. Where nothing records what the real service answers for something it doesn't have,
// the fake answers 404 `Not found`, as the Worker does.

import { QUICKNET } from '@tpg-kit/fairdraw';
import { json, text } from './http';
import type { MockState } from './state';

/** A fake service's route: its name (for faults) and its answer. */
export interface UpstreamRoute {
  id: string;
  run(): Response;
}

/** The official API's path, as a route pattern. */
function officialPattern(path: string): string {
  return path
    .replace(/^rounds\/\d+$/, 'rounds/:game')
    .replace(/^pending\/\d+$/, 'pending/:game')
    .replace(/^submissions\/game\/\d+\/round\/\d+$/, 'submissions/game/:game/round/:round')
    .replace(/^submissions\/user\/\d+(?:\/game\/\d+)?$/, 'submissions/user/:id');
}

/**
 * The official TPG API (https://travelpicsgame.com/api/v1), as the Worker's passthrough reaches it:
 * a path after `/api/v1/`, with its query. The data is the seed's. A player the API knows (in its
 * `players`) with no submissions seeded has an empty list, as the official API answers a player with
 * none (/games/mine for the whole cast); an id it doesn't know is a 404.
 */
export function officialApi(state: MockState, pathAndQuery: string): UpstreamRoute {
  const path = pathAndQuery.replace(/\?.*$/, '');
  return {
    id: `official GET /${officialPattern(path)}`,
    run: () => {
      const value = state.official.get(path) ?? (knownPlayer(state, path) ? [] : undefined);
      return value === undefined ? text(404, 'Not found') : json(200, value);
    },
  };
}

/** Whether `path` is `submissions/user/<id>` for a player in the official API's `players`. */
function knownPlayer(state: MockState, path: string): boolean {
  const id = path.match(/^submissions\/user\/(\d+)$/)?.[1];
  const players = state.official.get('players');
  return id !== undefined && Array.isArray(players) && players.some((p) => (p as { discord_id?: unknown })?.discord_id === id);
}

/** Google Sheets' CSV export of one tab, as the Worker's passthrough reaches it (`<sheetId>/<gid>`). */
export function googleSheets(state: MockState, path: string): UpstreamRoute {
  return {
    id: 'sheets GET /:sheetId/:gid',
    run: () => {
      const csv = state.sheets.get(path);
      return csv === undefined ? text(404, 'Not found') : text(200, csv, { 'Content-Type': 'text/csv' });
    },
  };
}

/** The site's Challonge passthrough (`/challonge/:slug`): the tournament's module page. */
export function challonge(state: MockState, slug: string): UpstreamRoute {
  return {
    id: 'challonge GET /:slug',
    run: () => {
      const page = state.challonge.get(decodeURIComponentSafe(slug));
      return page === undefined ? text(404, 'Not found') : text(200, page, { 'Content-Type': 'text/html; charset=utf-8' });
    },
  };
}

/** A CSV on the web (the World Cup's schedule), by its URL without the query. */
export function webCsv(state: MockState, url: URL): UpstreamRoute | null {
  const key = `${url.origin}${url.pathname}`;
  if (!state.webCsv.has(key)) return null;
  return { id: 'worldcup GET csv', run: () => text(200, state.webCsv.get(key)!, { 'Content-Type': 'text/csv' }) };
}

/**
 * The trackers sheet, as Google Sheets' CSV export answers the browser
 * (`/spreadsheets/d/<id>/export?format=csv`, at the site's trackers sheet: the network matches it).
 */
export function trackersSheet(state: MockState): UpstreamRoute {
  return {
    id: 'sheets GET /spreadsheets/d/:id/export',
    run: () => {
      const csv = state.trackers.sheet;
      return csv === null ? text(404, 'Not found') : text(200, csv, { 'Content-Type': 'text/csv; charset=utf-8' });
    },
  };
}

/**
 * A Google Sheet a dataset follows, as Google Sheets' CSV export answers the browser
 * (`/spreadsheets/d/<id>/export?format=csv&gid=<gid>`), by `<sheetId>/<gid>`: the tab's CSV, with the
 * file name Google gives it (`<title> - Sheet1.csv`, plain and UTF-8), whose title names the dataset.
 */
export function datasetSheet(state: MockState, key: string): UpstreamRoute {
  return {
    id: 'sheets GET /spreadsheets/d/:id/export?gid',
    run: () => {
      const sheet = state.datasetSheets.get(key);
      if (sheet === undefined) return text(404, 'Not found');
      const file = `${sheet.title} - Sheet1.csv`;
      return text(200, sheet.csv, {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      });
    },
  };
}

/** A My Maps map's KML (`https://www.google.com/maps/d/kml?mid=<mid>&forcekml=1`), by its `mid`. */
export function myMapsKml(state: MockState, mid: string | null): UpstreamRoute {
  return {
    id: 'mymaps GET /maps/d/kml',
    run: () => {
      const kml = mid === null ? undefined : state.trackers.maps.get(mid);
      return kml === undefined ? text(404, 'Not found') : text(200, kml, { 'Content-Type': 'application/vnd.google-earth.kml+xml' });
    },
  };
}

/** The drand relays the Fair Draw verifier asks (`/v2/chains/<chain>/rounds/<n>`): the recorded rounds. */
export function drandRelay(state: MockState, url: URL): UpstreamRoute | null {
  const m = url.pathname.match(/^\/v2\/chains\/([0-9a-f]+)\/rounds\/(\d+)$/);
  if (!m) return null;
  return {
    id: 'drand GET /v2/chains/:chain/rounds/:round',
    run: () => {
      const round = m[1] === QUICKNET.chainHash ? state.drand.get(Number(m[2])) : undefined;
      return round ? json(200, round) : text(404, 'Not found');
    },
  };
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
