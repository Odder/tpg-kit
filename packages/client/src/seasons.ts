// The Season Explorer's reads: a finished season's file and its downloads, from the Worker. A
// season carries real players' names, so it lives in R2 and never in git (D24). Public, as the
// explorer is (D42); its tracker KML is for the season's server only.

import type { SeasonFile } from '@tpg-kit/board';
import type { ApiFetch } from './fetch';

export interface SeasonDownload {
  name: string;
  title: string;
  about: string;
  /** Data rows (null for the read-me and the season file). */
  rows: number | null;
  bytes: number;
  columns: { names: string[]; about: string }[];
  url: string;
}

/** The season reads, from the Worker at `apiUrl`. */
export function createSeasonsApi(fetch: ApiFetch, apiUrl: string) {
  const seasonUrl = (id: string) => `${apiUrl}/seasons/${encodeURIComponent(id)}`;

  /** A season's file. One the Worker doesn't have is `Unknown season: <id>`. */
  async function loadSeason(id: string): Promise<SeasonFile> {
    const res = await fetch(`${seasonUrl(id)}.json`, { credentials: 'omit' });
    if (res.status === 404) throw new Error(`Unknown season: ${id}`);
    if (!res.ok) throw new Error(`Season load failed: ${res.status}`);
    return (await res.json()) as SeasonFile;
  }

  /**
   * A season's downloads, as its files.json lists them: each CSV and read-me at
   * `/seasons/:id/files/:name`, the season file itself at `/seasons/:id.json`. A season with no
   * list (404) has no downloads. Anything else in the list is left out.
   */
  async function loadDownloads(id: string): Promise<SeasonDownload[]> {
    const res = await fetch(`${seasonUrl(id)}/files.json`, { credentials: 'omit' });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Season files failed: ${res.status}`);
    const { files } = (await res.json()) as { files: Omit<SeasonDownload, 'url'>[] };
    return files.flatMap((f) => {
      const url = /^[^/]+\.(csv|md)$/.test(f.name)
        ? `${seasonUrl(id)}/files/${encodeURIComponent(f.name)}`
        : f.name === `${id}.json`
          ? `${seasonUrl(id)}.json`
          : null;
      return url ? [{ ...f, url }] : [];
    });
  }

  /** The season as a tracker KML, on the Worker (for members of the season's server, D42). */
  const kmlUrl = (id: string) => `${seasonUrl(id)}.kml`;

  return { load: loadSeason, downloads: loadDownloads, kmlUrl };
}

/** The season reads, as one client has them. */
export type SeasonsApi = ReturnType<typeof createSeasonsApi>;
