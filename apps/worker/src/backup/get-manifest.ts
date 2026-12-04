// GET /backups/me/contexts/:ctxId — the latest manifest for one context.

import { extractBearer, validateBearer } from '../lib/auth';
import { latestKey } from './limits';
import { CTX_ID_RE } from './validate';
import type { Env } from '../types';

export async function handleGetBackupManifest(request: Request, env: Env, ctxId: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!CTX_ID_RE.test(ctxId)) return new Response('Invalid context id', { status: 400 });

  const obj = await env.CSV_BUCKET.get(latestKey(auth.discord_id, ctxId));
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
