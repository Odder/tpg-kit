// The tournament registry, and the copy every surface derives from it: the
// browser tab title and the Open Graph title/description a shared
// /closest/tournament link unfurls to on Discord.
//
// Import-free on purpose. functions/closest/tournament.ts — the Cloudflare
// Pages Function that injects the preview tags — imports this module directly
// and is bundled by esbuild with no Vite aliases, so whatever this file pulls
// in, it pulls in too. Keep it plain data and string building. (challonge.ts
// re-exports the registry, so there is still only one list of tournaments.)

export interface TournamentRef {
  /** Challonge slug — also the `?t=` value and the caching identity. */
  slug: string;
  /** The official name, which is what a shared link should say. */
  name: string;
  season: number;
  /** Short label for the season switcher. */
  short: string;
}

/** The tournaments this page knows about, newest first. */
export const TOURNAMENTS: TournamentRef[] = [
  { slug: 'tpgtournament3', name: 'TPG Tournament — Season 3', season: 3, short: 'S3' },
  { slug: 'tpgtournament2', name: 'TPG Tournament — Season 2', season: 2, short: 'S2' },
];

/** What a bare /closest/tournament opens on. */
export const DEFAULT_SLUG = TOURNAMENTS[0].slug;

/** The tournament a `?t=` value names, falling back to the current one. */
export function tournamentBySlug(slug: string | null | undefined): TournamentRef {
  return TOURNAMENTS.find((t) => t.slug === slug) ?? TOURNAMENTS[0];
}

/** The card's heading: the official name, nothing else. */
export function tournamentPageTitle(slug?: string | null): string {
  return tournamentBySlug(slug).name;
}

/**
 * The line under it. Says what you'd land on, not how good it is — and
 * deliberately carries no numbers, which would go stale between deploys while
 * Discord's cached card did not.
 */
export function tournamentPageDescription(slug?: string | null): string {
  return `Title odds, the full bracket and every matchup for ${tournamentBySlug(slug).name}, worked out from each player's coverage.`;
}

/** Canonical URL for a season — the query is the identity, so it stays on. */
export function tournamentPageUrl(origin: string, slug?: string | null): string {
  const ref = tournamentBySlug(slug);
  const base = `${origin}/closest/tournament`;
  return ref.slug === DEFAULT_SLUG ? base : `${base}?t=${ref.slug}`;
}
