// GET /fairdraw/:code — fetch a stored Fair Draw contract by code.
//
// Returns `{ contract }`. The blob is immutable and public, so it's freely
// cacheable — but a verifier must be able to fetch the true committed bytes, so
// we avoid any transformation and let the client recompute the commitment hash.

import type { Env } from '../types';
import { isValidCode } from '../short/types';
import { FAIRDRAW_KEY } from './types';

const NOT_FOUND = () => new Response('Fair Draw contract not found', { status: 404 });

export async function handleGetFairDraw(env: Env, code: string): Promise<Response> {
  if (!isValidCode(code)) return NOT_FOUND();

  const obj = await env.CSV_BUCKET.get(FAIRDRAW_KEY(code));
  if (!obj) return NOT_FOUND();

  let contract: unknown;
  try {
    contract = await obj.json();
  } catch {
    return NOT_FOUND();
  }

  return new Response(JSON.stringify({ contract }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      // Immutable blob — safe to cache hard.
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
