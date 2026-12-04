// GET /tournaments/:slug.json — a tournament's Challonge snapshot (D68): what the tournament page
// falls back on when Challonge can't be reached. Public (D42), no-store, 404 when the bucket has
// none. It follows the client README's "The R2 routes" (route 1), as the mock does (packages/client
// mock/worker/misc.ts).

import type { Env } from '../types';
import { notFound, slugOf, storedJson, tournamentKey } from './r2';

export async function handleGetTournament(env: Env, rawSlug: string, _request: Request): Promise<Response> {
  const slug = slugOf(rawSlug);
  if (slug === null) return notFound();
  const obj = await env.CSV_BUCKET.get(tournamentKey(slug));
  return obj ? storedJson(obj) : notFound();
}
