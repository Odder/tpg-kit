// Service keys: machine access for trusted services that digest board KMLs
// (e.g. a friend's tracker reading `/leaderboards/{slug}.kml`). Boards in a
// Discord server are members-only, and a service can't sign in with Discord,
// so it gets a key instead.
//
// Narrow on purpose: a key reads the KML of PUBLIC boards, whichever server
// they're in, which is exactly what anyone could do before boards became
// members-only. Never private or list-only boards, never the board itself,
// never anything else.
//
// One Worker secret per service, holding the SHA-256 of its key (the key
// itself is only ever with the service):
//
//   npm run service-key -- <name>          generate a key + its hash
//   npx wrangler secret put SERVICE_KEY_<NAME> --env production   (paste the hash)
//   npx wrangler secret delete SERVICE_KEY_<NAME> --env production   (revoke)
//
// The service sends it as `Authorization: Bearer tpgsk_…`. The prefix keeps
// keys apart from Discord tokens: validateBearer refuses them, so a key sent
// anywhere else is never forwarded to Discord.

import type { Env } from '../types';

export const SERVICE_KEY_PREFIX = 'tpgsk_';
const SECRET_PREFIX = 'SERVICE_KEY_';
const HASH_RE = /^[0-9a-f]{64}$/;

export function isServiceKey(token: string | null | undefined): boolean {
  return !!token && token.startsWith(SERVICE_KEY_PREFIX);
}

/**
 * The service a request's key belongs to: null when it carries no service key,
 * 'invalid' when it carries one that matches nothing (unknown or revoked).
 */
export async function serviceForRequest(request: Request, env: Env): Promise<{ name: string } | 'invalid' | null> {
  const match = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i);
  const key = match?.[1].trim();
  if (!isServiceKey(key)) return null;

  const presented = await sha256Hex(key!);
  let found: string | null = null;
  for (const [secret, value] of Object.entries(env as unknown as Record<string, unknown>)) {
    if (!secret.startsWith(SECRET_PREFIX) || typeof value !== 'string') continue;
    const stored = value.trim().toLowerCase();
    if (!HASH_RE.test(stored)) {
      console.warn(`[service] ${secret} is not a SHA-256 hex hash; ignoring it`);
      continue;
    }
    // Check every entry, constant-time, so timing says nothing about which.
    if (constantTimeEqual(presented, stored) && !found) found = secret.slice(SECRET_PREFIX.length).toLowerCase();
  }
  return found ? { name: found } : 'invalid';
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
