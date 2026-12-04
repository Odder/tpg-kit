// The Games-page moderators (ADMIN_DISCORD_IDS — see wrangler.toml for why it's
// a secret). Moderation itself lives in leaderboard/listing.ts; this is just
// the list, shared with the read paths that let moderators review any board.

import type { Env } from '../types';

export function adminIds(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_DISCORD_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function isAdmin(env: Env, discordId: string | null | undefined): boolean {
  return !!discordId && adminIds(env).has(discordId);
}
