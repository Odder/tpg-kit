// Small validators for a context's public-board metadata (season / Discord /
// rules). Deliberately dependency-free so both the host Setup card and the
// snapshot builder can share them without dragging in the scoring engine.

/**
 * Is `url` a Google Docs link? We only publish rules-as-a-link when it points at
 * docs.google.com (the host's explicit constraint) — anything else is rejected
 * at the input and, defensively, dropped again when the snapshot is baked.
 */
export function isGoogleDocsUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname === 'docs.google.com';
  } catch {
    return false;
  }
}

/**
 * Normalize a game colour to lowercase #rrggbb, or undefined for anything else.
 * Shared by the Setup input, the YAML import and the snapshot bake so an invalid
 * value can never reach a published board.
 */
export function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const s = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : undefined;
}

/**
 * A loose sanity check for the Discord thread link — a real http(s) URL on a
 * Discord host. Not enforced (a host might link a redirect), just used to warn.
 */
export function isLikelyDiscordUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    return /(^|\.)discord\.com$/.test(u.hostname) || /(^|\.)discord\.gg$/.test(u.hostname);
  } catch {
    return false;
  }
}
