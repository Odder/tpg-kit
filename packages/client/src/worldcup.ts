// The World Cup forecast's reads: where the cup's data is (its page, its CSV and who runs it, from
// the Worker: they name a person, so they live in R2 and never in git, D24), then the CSV itself.
// The CSV's parse half is @tpg-kit/worldcup's.

import { parseWorldCupCsv, type WCData } from '@tpg-kit/worldcup';
import type { ApiFetch } from './fetch';

/** Where the cup's data is, as the Worker answers `GET /worldcup/config`. */
export interface WorldCupConfig {
  /** The organiser's dashboard, which the forecast links to. */
  pageUrl: string;
  /** The schedule and results CSV. */
  csvUrl: string;
  /** Who runs the cup: the Bribe Tracker's `organiser` (computeBribeTracker). Absent: "the organiser". */
  organiser?: string;
}

/** The World Cup reads, from the Worker at `apiUrl`. */
export function createWorldCupApi(fetch: ApiFetch, apiUrl: string) {
  /** Where the cup's data is. Throws when the Worker can't say. */
  async function fetchConfig(): Promise<WorldCupConfig> {
    const response = await fetch(`${apiUrl}/worldcup/config`, { credentials: 'omit' });
    if (!response.ok) {
      throw new Error(`World Cup config fetch failed (HTTP ${response.status})`);
    }
    const config = (await response.json()) as Partial<WorldCupConfig> | null;
    if (!config || typeof config.pageUrl !== 'string' || typeof config.csvUrl !== 'string') {
      throw new Error('World Cup config is malformed');
    }
    const { pageUrl, csvUrl, organiser } = config;
    return { pageUrl, csvUrl, ...(typeof organiser === 'string' ? { organiser } : {}) };
  }

  /** Fetch the live CSV (cache-busted — results change while the cup runs). */
  async function fetchWorldCupData({ csvUrl: WC_CSV_URL }: Pick<WorldCupConfig, 'csvUrl'>): Promise<WCData> {
    const response = await fetch(`${WC_CSV_URL}?_=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`World Cup data fetch failed (HTTP ${response.status})`);
    }
    const text = await response.text();
    return parseWorldCupCsv(text, Date.now());
  }

  return { fetchConfig, fetchData: fetchWorldCupData };
}

/** The World Cup reads, as one client has them. */
export type WorldCupApi = ReturnType<typeof createWorldCupApi>;
