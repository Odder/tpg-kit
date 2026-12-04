// POST /s — mint a short link for a long share URL.
//
// Anonymous by design: sharing a map view is casual, and requiring a Discord
// login would kill the use case. Abuse is bounded instead by (a) the
// open-redirect guard — we only store URLs that point back at our own app — and
// (b) a hard length cap. The body is `{ url }`; we reply `{ code, short_url }`.

import { isAllowedAppOrigin } from '../lib/cors';
import type { Env } from '../types';
import { type ShortLink, SHORT_KEY, MAX_URL_LENGTH, mintCode } from './types';

// Where a minted code lives. Built from the requesting origin so a link created
// in dev (localhost) resolves on localhost, and one created in prod resolves on
// tpg.odder.dev — the short URL always matches the app you made it from.
function shortUrlFor(origin: string, code: string): string {
  return `${origin.replace(/\/$/, '')}/s/${code}`;
}

export async function handleCreateShortLink(request: Request, env: Env): Promise<Response> {
  let body: { url?: unknown };
  try {
    body = (await request.json()) as { url?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const url = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!url) return new Response('Missing "url"', { status: 400 });
  if (url.length > MAX_URL_LENGTH) {
    return new Response(`URL exceeds ${MAX_URL_LENGTH} characters`, { status: 413 });
  }

  // Open-redirect guard: the URL must parse and point at one of our own app
  // origins. This is the whole security model — without it, the shortener is a
  // free phishing-redirect service.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return new Response('Not a valid URL', { status: 400 });
  }
  if (!isAllowedAppOrigin(parsed.origin)) {
    return new Response('URL must point to this app', { status: 400 });
  }

  // The pretty short domain mirrors the requesting origin (prod → tpg.odder.dev,
  // dev → localhost). Fall back to the destination's own origin if the caller
  // sent no Origin header (e.g. a curl test).
  const requestOrigin = request.headers.get('Origin');
  const linkOrigin = requestOrigin && isAllowedAppOrigin(requestOrigin) ? requestOrigin : parsed.origin;

  // Mint a code, retrying on the vanishingly rare collision.
  let code = mintCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await env.CSV_BUCKET.head(SHORT_KEY(code));
    if (!existing) break;
    code = mintCode();
  }

  const record: ShortLink = { schema_version: 1, url, created_ms: Date.now() };
  await env.CSV_BUCKET.put(SHORT_KEY(code), JSON.stringify(record), {
    httpMetadata: { contentType: 'application/json' },
  });

  return new Response(JSON.stringify({ code, short_url: shortUrlFor(linkOrigin, code) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
