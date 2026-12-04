// GET /csvs — list every CSV the requester is allowed to see.
//
// Strategy: scan R2 for `csvs/*.meta.json`, fetch each, filter by access
// per requester, return the array. O(N) in the size of the library — fine
// for v1 (the community is small). If the library ever grows past a few
// hundred entries we'll switch to a `csvs/_index.json` manifest written on
// every upload.
//
// Permission-aware: anonymous requests get only public CSVs. Authenticated
// requests additionally see their own CSV (regardless of visibility) and
// any list-restricted CSVs they're on the allow list of.

import { extractBearer, validateBearer } from '../lib/auth';
import { knownGuildIds } from '../lib/guilds';
import { canAccessCsv, stripPrivateFields } from '../lib/permissions';
import type { CommunityCsvMeta, Env } from '../types';

export async function handleListCsvs(env: Env, request: Request): Promise<Response> {
  // Optional auth — anonymous browsing is allowed for the public subset.
  // We only burn a Discord API call when there's actually a Bearer.
  const bearer = extractBearer(request);
  const auth = bearer ? await validateBearer(bearer) : null;
  const requesterId = auth?.discord_id ?? null;

  const visible: CommunityCsvMeta[] = [];

  let cursor: string | undefined;
  do {
    const page = await env.CSV_BUCKET.list({
      prefix: 'csvs/',
      cursor,
      limit: 1000,
    });

    const metaKeys = page.objects.map((obj) => obj.key).filter((key) => key.endsWith('.meta.json'));

    const fetched = await Promise.all(
      metaKeys.map(async (key) => {
        try {
          const obj = await env.CSV_BUCKET.get(key);
          if (!obj) return null;
          return (await obj.json()) as CommunityCsvMeta;
        } catch (e) {
          console.warn('[list] failed to read', key, e);
          return null;
        }
      }),
    );

    for (const meta of fetched) {
      if (!meta) continue;
      if (!canAccessCsv(meta, requesterId)) continue;
      visible.push(meta);
    }

    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  // Server tags are only for that server's members — ask Discord which servers
  // the requester is in, but only if someone else's CSV actually carries a tag.
  const needGuilds = visible.some((m) => m.server && m.discord_id !== requesterId);
  const guildIds = needGuilds && auth ? await knownGuildIds(bearer) : null;

  // Strip what isn't the requester's to see from entries they don't own: the
  // allow list (private to its owner, so even allowed members never see the
  // rest of it) and the server tag of a server they're not in.
  for (let i = 0; i < visible.length; i++) {
    visible[i] = stripPrivateFields(visible[i], requesterId, guildIds);
  }

  // Sort newest-first so the SPA's default "Recently updated" view doesn't
  // need to re-sort on every render.
  visible.sort((a, b) => b.last_updated_ms - a.last_updated_ms);

  // Always no-store: visibility can change at any moment, and a stale
  // public-list cache would still show CSVs that have just been made
  // private. Mirror the get.ts reasoning. SW NetworkFirst still gives
  // anonymous users offline fallback because workbox caches successful
  // responses regardless of Cache-Control headers.
  return new Response(JSON.stringify(visible), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
