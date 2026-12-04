// Cellery's name, words and addresses, as plain data: site.config.ts reads them, and so does the
// index.html hook (vite/site-head.ts), which runs in Node, before there's an app. The drawer's name
// is the home-screen title.

/** What a site's head and frame are written from. */
export interface SiteMeta {
  name: string;
  /** Where the full name doesn't fit: the home-screen title and the mobile nav's logo. */
  shortName: string;
  /** One plain sentence, after the name in the page's title. */
  description: string;
  /** Where the site is published (D60): canonical and share links, and what the tools write for other people. */
  origin: string;
  logo: string;
  /** The description search engines show. */
  summary: string;
  /** The description on a shared link's card (Open Graph, Twitter). */
  shareSummary: string;
  /** The shared link's card's image, a path on the origin, and its size. */
  shareImage: { path: string; width: number; height: number };
  /** The home-screen icons. */
  touchIcons: readonly { sizes: string; path: string }[];
  /**
   * The community Worker's address for each build that talks to it (src/backend.ts; the mock needs
   * none). Production's is the site's API (functions/leaderboard/[[path]].ts reads it from here too);
   * the preview's is its own custom domain on the site's zone (wrangler.toml [env.preview] routes; its workers.dev
   * address names the account, so it stays out of the repo). Empty: not known, and vite.config.ts
   * refuses a build that needs it.
   */
  workers: { production: string; preview: string };
}

export const SITE_META: SiteMeta = {
  name: "Cellery's TPG Tools",
  shortName: 'TPG Tools',
  description: 'Geospatial tools for TPG',
  origin: 'https://tpg.odder.dev',
  logo: '/favicon.svg',
  summary: 'Geospatial analysis tools for the TPG community — find optimal midpoints, closest distances, compare teams, host rounds, and browse leaderboards.',
  shareSummary: 'Find optimal midpoints, closest distances, compare teams, host rounds, and browse leaderboards for the TPG community.',
  shareImage: { path: '/icons/icon-512.png', width: 512, height: 512 },
  touchIcons: [
    { sizes: '192x192', path: '/icons/icon-192.png' },
    { sizes: '512x512', path: '/icons/icon-512.png' },
  ],
  workers: { production: 'https://tpg-csv.odder.dev', preview: 'https://tpg-csv-preview.odder.dev' },
};
