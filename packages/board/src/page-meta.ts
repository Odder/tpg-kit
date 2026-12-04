// The public board's page registry, and the copy every surface derives from it:
// the browser tab title, and the Open Graph title/description that a shared
// /leaderboard/:slug link unfurls to on Discord.
//
// Import-free on purpose. functions/leaderboard/[[path]].ts — the Cloudflare
// Pages Function that injects the preview tags — imports this module directly
// and is bundled by esbuild with no Vite aliases, so whatever this file pulls
// in, it pulls in too. Keep it plain data and string building.

// ─── Board tabs ──────────────────────────────────────────────
// The single registry of the public board's pages, in display order. The board
// page renders exactly this list (minus hidden tabs; Rules also needs published
// rules) and the host's "Board pages" toggles edit against it. Re-exported from
// ./snapshot, which is where the app has always imported it from.

export const BOARD_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'rounds', label: 'Rounds' },
  { id: 'table', label: 'Table' },
  { id: 'map', label: 'Map' },
  { id: 'players', label: 'Players' },
  { id: 'h2h', label: 'Head to head' },
  { id: 'seeds', label: 'Seeds' },
  { id: 'fivek', label: '5K tracker' },
  { id: 'scoring', label: 'Scoring' },
  { id: 'rules', label: 'Rules' },
] as const;

export type BoardTabId = (typeof BOARD_TABS)[number]['id'];

/** The board page a bare /leaderboard/:slug lands on. */
const DEFAULT_TAB: BoardTabId = 'overview';

/**
 * One flat line saying which page of which board a link opens. It isn't selling
 * the page or explaining the tool — someone glancing at the card in Discord
 * just needs to know where they'd land. So: no counts or standings (they go
 * stale the moment the host publishes again), and no flourish.
 */
const TAB_BLURB: Record<BoardTabId, (name: string) => string> = {
  overview: (name) => `View the results of ${name}.`,
  rounds: (name) => `View the results of ${name}, round by round.`,
  table: (name) => `View the full results table for ${name}.`,
  map: (name) => `View the targets and submissions of ${name} on a map.`,
  players: (name) => `View per-player results and stats for ${name}.`,
  h2h: (name) => `Compare two players from ${name}.`,
  seeds: (name) => `View the projected ranking of the ${name} field.`,
  fivek: (name) => `View every 5K landed in ${name}.`,
  scoring: (name) => `See how points work in ${name}, and try them out.`,
  rules: (name) => `View the rules of ${name}.`,
};

/** Slugs: lowercase, start alphanumeric, 2–49 chars of [a-z0-9-]. Mirrors the
 *  Worker's SLUG_RE (workers/csv-share/src/leaderboard/types.ts). */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

function tabIdOf(tab: string | null | undefined): BoardTabId {
  const found = BOARD_TABS.find((t) => t.id === tab);
  return found ? found.id : DEFAULT_TAB;
}

/** The display label for a board page ('map' → 'Map'). Unknown ids fall back to
 *  the landing page, matching how the board itself resolves a bad :tab. */
export function boardTabLabel(tab?: string | null): string {
  const id = tabIdOf(tab);
  return BOARD_TABS.find((t) => t.id === id)!.label;
}

/**
 * Split a board URL path into the parts the preview needs.
 * `/leaderboard/balkan-tpg/map/full` → `{ slug: 'balkan-tpg', tab: 'map' }`.
 * Returns null for anything that isn't a board page (including a bad slug).
 */
export function parseBoardPath(pathname: string): { slug: string; tab: string } | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'leaderboard') return null;
  const slug = decodeURIComponent(parts[1] ?? '');
  if (!SLUG_RE.test(slug)) return null;
  return { slug, tab: tabIdOf(parts[2]) };
}

function boardName(boardTitle: string | null | undefined): string {
  return (boardTitle ?? '').trim() || 'Leaderboard';
}

/** `Balkan TPG — Map`. The board name first: that's what people are sharing. */
export function boardPageTitle(boardTitle: string | null | undefined, tab?: string | null): string {
  return `${boardName(boardTitle)} — ${boardTabLabel(tab)}`;
}

/** The line under the title in a link preview: `Player results for Spain TPG.` */
export function boardPageDescription(boardTitle: string | null | undefined, tab?: string | null): string {
  return TAB_BLURB[tabIdOf(tab)](boardName(boardTitle));
}
