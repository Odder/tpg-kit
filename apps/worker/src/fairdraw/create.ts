// POST /fairdraw — store a committed Fair Draw contract, return its code.
//
// Anonymous by design (matches short links): a contract is public draw rules
// with no PII, and its SHA-256 commitment (computed client-side) makes it
// tamper-evident. Body is `{ contract }`; we reply `{ code }`. The blob is
// immutable — a code always resolves to the exact bytes stored.

import type { Env } from '../types';
import { mintCode } from '../short/types';
import { FAIRDRAW_KEY, MAX_CONTRACT_BYTES, looksLikeContract } from './types';

export async function handleCreateFairDraw(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_CONTRACT_BYTES) {
    return new Response(`Contract exceeds ${MAX_CONTRACT_BYTES} bytes`, { status: 413 });
  }

  let body: { contract?: unknown };
  try {
    body = JSON.parse(raw) as { contract?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const contract = body?.contract;
  if (!looksLikeContract(contract)) {
    return new Response('Missing or malformed "contract"', { status: 400 });
  }

  // Mint a code, retrying on the vanishingly rare collision.
  let code = mintCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await env.CSV_BUCKET.head(FAIRDRAW_KEY(code));
    if (!existing) break;
    code = mintCode();
  }

  // Store just the contract object (not the envelope) so GET can serve it back.
  await env.CSV_BUCKET.put(FAIRDRAW_KEY(code), JSON.stringify(contract), {
    httpMetadata: { contentType: 'application/json' },
  });

  return new Response(JSON.stringify({ code }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
