// DELETE /csvs/me — delete the authenticated user's CSV + metadata.
//
// Same `/me` convention as the upload route: the Bearer token implies the
// target slot, never the URL.
//
// This is also what the SPA's "Delete all my data" button calls — see
// MyCsv.tsx. There is no separate user record to delete because we never
// stored one in the first place; the CSV + meta file are the entire
// footprint of a user in our system.

import { extractBearer, validateBearer } from '../lib/auth';
import type { Env } from '../types';

export async function handleDeleteCsv(request: Request, env: Env): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }

  await Promise.all([env.CSV_BUCKET.delete(`csvs/${auth.discord_id}.csv`), env.CSV_BUCKET.delete(`csvs/${auth.discord_id}.meta.json`)]);

  return new Response(null, { status: 204 });
}
