// The round in play on a public board.
//
//   PUT    /leaderboards/:slug/live — owner: turn it on (bot key, salt, which game)
//   DELETE /leaderboards/:slug/live — owner: turn it off
//   GET    /leaderboards/:slug/live — a server member: the round's posts, as LiveFeed
//
// Scored rounds stay baked by the host, and so do the round in play's targets.
// Its posts are only a list, read from the TPG bot when someone is looking and
// scored in their browser. Only members of the game's Discord server get it, with no exception
// for the board's owner or the moderators: the privacy argument is that a viewer
// sees nothing here they can't already see in the thread.

import type { LiveFeedSetup } from '@tpg-kit/board/live-feed';
import { serverById } from '../lib/servers';
import { extractBearer, validateBearer } from '../lib/auth';
import { tpgGuildIds } from '../lib/guilds';
import type { Env } from '../types';
import { loadAndAuthorize } from './get';
import { readLiveFeed } from './live-cache';
import { parseLiveSetup, readLiveConfig, sealLiveConfig } from './live-config';
import { boardScope, denied } from './scope';
import { isValidSlug, type LeaderboardMeta, LIVE_KEY, META_KEY } from './types';

const NO_STORE = 'no-store, max-age=0';
const NOT_FOUND = () => new Response('Not found', { status: 404 });

export async function handleGetLive(env: Env, slug: string, request: Request): Promise<Response> {
  const response = await getLive(env, slug, request);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', NO_STORE);
  return new Response(response.body, { status: response.status, headers });
}

/** The access rule, strictly in this order, all before any cache is touched. */
async function getLive(env: Env, slug: string, request: Request): Promise<Response> {
  if (!isValidSlug(slug)) return NOT_FOUND();

  // 1. The board's own visibility and server scope, as the snapshot route does it.
  const authorized = await loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;

  // 2. The board has the live round switched on.
  const config = await readLiveConfig(env, slug);
  if (!config) return NOT_FOUND();

  // 3. It belongs to the very server the game runs in. A board since republished
  //    elsewhere, or to no server, has no members to check against.
  const scope = boardScope(authorized.meta);
  if (scope.kind !== 'server' || scope.server.id !== config.guildId) return denied('not_member');

  // 4. The caller is in that server, by an answer from Discord at most five
  //    minutes old (see guilds.ts). Owners and moderators passed step 1 without
  //    being members, so this is checked for everyone.
  const token = extractBearer(request);
  if (!token || !(await validateBearer(token))) return denied('sign_in');
  const guilds = await tpgGuildIds(token);
  if (guilds === 'no-scope') return denied('reconnect');
  if (guilds === 'unavailable') return denied('unavailable');
  if (!guilds.has(config.guildId)) return denied('not_member');

  return new Response(JSON.stringify(await readLiveFeed(env, slug, config)), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function handlePutLive(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const owned = await ownedBoard(request, env, slug);
  if (owned instanceof Response) return owned;
  if (!owned) return NOT_FOUND();

  if (!env.LIVE_KEY_SECRET) {
    return new Response("I can't keep a bot key safe right now, so live rounds are off.", { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  const parsed = parseLiveSetup(body);
  if (!parsed.ok) return new Response(parsed.error, { status: 400 });

  const mismatch = scopeProblem(owned, parsed.setup);
  if (mismatch) return new Response(mismatch, { status: 400 });

  await env.CSV_BUCKET.put(LIVE_KEY(slug), JSON.stringify(await sealLiveConfig(parsed.setup, env.LIVE_KEY_SECRET)), {
    httpMetadata: { contentType: 'application/json' },
  });
  return new Response(null, { status: 204 });
}

export async function handleDeleteLive(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const owned = await ownedBoard(request, env, slug);
  if (owned instanceof Response) return owned;
  if (owned) await env.CSV_BUCKET.delete(LIVE_KEY(slug));
  return new Response(null, { status: 204 });
}

/** Why this board can't read this game, or null when the two belong together. */
function scopeProblem(meta: LeaderboardMeta, setup: LiveFeedSetup): string | null {
  const scope = boardScope(meta);
  if (scope.kind !== 'server') {
    return "This board isn't published to a Discord server I know, so I can't show it a live round. Publish it to the game's server first.";
  }
  if (scope.server.id === setup.guildId) return null;
  const game = serverById(setup.guildId)?.label ?? 'another server';
  return `This board is published to ${scope.server.label} but that game runs in ${game}. They have to be the same server.`;
}

/** The board if the caller owns it, null if there's no board, else the refusal. */
async function ownedBoard(request: Request, env: Env, slug: string): Promise<LeaderboardMeta | null | Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });

  const obj = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!obj) return null;
  let meta: LeaderboardMeta;
  try {
    meta = (await obj.json()) as LeaderboardMeta;
  } catch {
    return new Response('Conflict', { status: 409 });
  }
  return meta.discord_id === auth.discord_id ? meta : new Response('Not your leaderboard', { status: 403 });
}
