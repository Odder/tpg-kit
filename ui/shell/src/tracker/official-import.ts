// The official import the tracker store calls, over @tpg-kit/import's official importer and the
// site's official API (the client's passthrough and fetch: siteOfficialApi()), in one module the
// store's test can mock. Both are async: a failure (no site installed included) is a rejection.

import {
  fetchOfficialGames as fetchOfficialGamesFrom,
  fetchOfficialRows as fetchOfficialRowsFrom,
  type OfficialImportOptions,
  type OfficialImportResult,
  type OfficialProgress,
} from '@tpg-kit/import';
import { siteOfficialApi } from '../api/site-api';

/** The list of official games (for the import filter UI). */
export async function fetchOfficialGames(signal?: AbortSignal): Promise<{ id: number; name: string }[]> {
  return fetchOfficialGamesFrom(siteOfficialApi(), signal);
}

/** Fetch the selected official games as tracker-shaped rows; progress per round fetched. */
export async function fetchOfficialRows(opts: OfficialImportOptions, onProgress?: (p: OfficialProgress) => void): Promise<OfficialImportResult> {
  return fetchOfficialRowsFrom(siteOfficialApi(), opts, onProgress);
}
