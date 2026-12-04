// GET /worldcup/config — the World Cup forecast's source config (D68): `{ pageUrl, csvUrl,
// organiser }`, kept out of the code because it names a person. Public (D42), no-store, 404 when the
// bucket has none. It follows the client README's "The R2 routes" (route 2), as the mock does
// (packages/client mock/worker/misc.ts).

import type { Env } from '../types';
import { notFound, storedJson, WORLDCUP_KEY } from './r2';

export async function handleGetWorldCupConfig(env: Env, _request: Request): Promise<Response> {
  const obj = await env.CSV_BUCKET.get(WORLDCUP_KEY);
  return obj ? storedJson(obj) : notFound();
}
