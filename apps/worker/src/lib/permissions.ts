// Visibility / access-control helpers for community CSVs.
//
// Single source of truth for "who can see what" — used by both the get
// route and the list route so the same rules apply everywhere.
//
// Trust model: the Worker is the authority. The SPA never makes its own
// permission decisions; it just renders what the Worker hands back.

import type { CommunityCsvMeta } from '../types';

/**
 * True if the meta represents a publicly-visible CSV. Treats missing
 * `visibility` (legacy meta files written before permissions existed) as
 * public so those keep behaving exactly like they did before.
 */
export function isPublic(meta: CommunityCsvMeta): boolean {
  return meta.visibility === undefined || meta.visibility === 'public';
}

/**
 * True if `requesterId` (or null for anonymous) is allowed to view a CSV
 * with the given meta. The four cases:
 *
 *   public               → anyone, including anonymous
 *   any visibility, owner → always allowed
 *   list, in allowed_users → allowed
 *   anything else        → denied
 */
export function canAccessCsv(meta: CommunityCsvMeta, requesterId: string | null): boolean {
  if (isPublic(meta)) return true;
  if (!requesterId) return false;
  if (requesterId === meta.discord_id) return true;
  if (meta.visibility === 'list' && meta.allowed_users?.includes(requesterId)) return true;
  return false;
}

/**
 * Strip what a non-owner mustn't see from a meta before serving it:
 *   - `allowed_users`: the allow list is private to the owner, so they're the
 *     only ones who see who they've shared with.
 *   - `server`: the tag says which Discord server the CSV belongs to, and that
 *     is the server's business. Only its members see it (`guildIds` is the
 *     requester's TPG servers from lib/guilds.ts; null when unknown).
 *
 * Returns the meta unchanged if the requester IS the owner.
 */
export function stripPrivateFields(meta: CommunityCsvMeta, requesterId: string | null, guildIds: ReadonlySet<string> | null): CommunityCsvMeta {
  if (requesterId === meta.discord_id) return meta;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { allowed_users, server, ...rest } = meta;
  return (server && guildIds?.has(server) ? { ...rest, server } : rest) as CommunityCsvMeta;
}
