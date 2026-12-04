// Username normalization. Real handles are messy: team guesses ("Player-a/Player-d"),
// rank prefixes ("1. Player-a60481"), distance annotations ("Player-a60481 - 156 mi"),
// case drift ("player-a60481" vs "Player-a60481"). We reduce all of these to a canonical
// handle so the same person collapses to one entry.

// Leading rank: "1. ", "20) ".
const RANK_PREFIX = /^\s*\d+\s*[.)]\s*/;
// Trailing distance annotation: " - 156 mi", " 5K", " 347 mi".
const TRAILING_DIST = /\s+[-–]?\s*\d[\d,.]*\s*(?:mi|km|m|k)\b.*$/i;
// Parenthetical notes: "(BIRD 5K)".
const PARENS = /\s*\([^)]*\)\s*/g;
// Trailing decoration: " *", "***".
const TRAILING_STARS = /\s*\*+\s*$/;

/** A tidy, human-readable form of a single identity (keeps original casing). */
export function cleanDisplay(raw: string | null | undefined): string {
  let s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(RANK_PREFIX, '');
  s = s.replace(PARENS, ' ');
  s = s.replace(TRAILING_DIST, '');
  s = s.replace(TRAILING_STARS, '');
  return s.replace(/\s+/g, ' ').trim();
}

/** The canonical match key: lowercased, whitespace removed. */
export function normalizeHandle(raw: string | null | undefined): string {
  return cleanDisplay(raw).toLowerCase().replace(/\s+/g, '');
}

/**
 * Handle with a trailing digit-run removed, for alias grouping
 * (player-a60481 -> player-a). Keeps the original if stripping leaves too little.
 */
export function stem(handle: string): string {
  const s = handle.replace(/\d+$/, '');
  return s.length >= 2 ? s : handle;
}
