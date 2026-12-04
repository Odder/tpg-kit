// Resolve a display name for a user at upload time.
//
// Resolution chain (first match wins):
//   1. Discord global_name     — Discord's account-wide display name
//   2. Discord username        — the @handle, always exists for valid users
//   3. "Anonymous #XXXX"       — last resort, uses last 4 of discord_id
//
// (Names used to come from a now-retired name service first; that API is
// retired. Metas published back then keep its source values.)
//
// Done server-side rather than client-side because display names are
// stored alongside the CSV and rendered to other users — the Worker is the
// only place we can sanitize and length-cap them defensively. A malicious
// client could otherwise inject zero-width characters or absurdly long
// strings into the public library.

import type { AuthedUser, DisplayNameSource } from '../types';

const MAX_DISPLAY_NAME_LENGTH = 64;

export interface ResolvedName {
  name: string;
  source: DisplayNameSource;
}

/** Truncate + strip control / zero-width chars from a name. */
function sanitizeDisplayName(value: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f\u200B-\u200F\u2028-\u202F\uFEFF]/g, '').trim();
  if (cleaned.length === 0) return '';
  if (cleaned.length <= MAX_DISPLAY_NAME_LENGTH) return cleaned;
  return cleaned.slice(0, MAX_DISPLAY_NAME_LENGTH).trimEnd() + '…';
}

export async function resolveDisplayName(user: AuthedUser): Promise<ResolvedName> {
  // 1: Discord global_name (the new Discord-wide display name).
  if (user.global_name) {
    const cleaned = sanitizeDisplayName(user.global_name);
    if (cleaned) return { name: cleaned, source: 'discord_global' };
  }

  // 2: Discord username (@handle).
  if (user.username) {
    const cleaned = sanitizeDisplayName(user.username);
    if (cleaned) return { name: cleaned, source: 'discord_username' };
  }

  // 3: anonymous fallback.
  return {
    name: `Anonymous #${user.discord_id.slice(-4)}`,
    source: 'anonymous',
  };
}
