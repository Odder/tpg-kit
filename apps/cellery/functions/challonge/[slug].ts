// Same-origin passthrough for Challonge's public bracket embed.
//
// Challonge has no keyless API, but /:slug/module — the page its own embeddable
// bracket renders from — is public, unauthenticated and ships the whole
// tournament as JSON inside a script tag. What it does not ship is a single
// CORS header (checked: no Access-Control-Allow-Origin on GET even with an
// Origin, an empty 204 for the preflight, no JSONP callback, and the .json
// route is behind a Cloudflare challenge), so the browser cannot read it
// directly and something server-side has to relay it.
//
// This lives as a Pages Function rather than a route on the csv-share Worker so
// it deploys with the site — one thing to ship, not two — and because being
// same-origin means there is no CORS to arrange in the first place.
//
// Nothing is stored. The allow-list keeps it from becoming an open proxy.

import { TOURNAMENTS } from '@tpg-kit/bracket';

// The tournaments the tournament page knows, from its registry (D71): one list, so the passthrough
// serves exactly the brackets the page can open.
const ALLOWED_TOURNAMENTS = new Set(TOURNAMENTS.map((t) => t.slug));

interface PagesContext {
  params: { slug?: string | string[] };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const raw = context.params.slug;
  const slug = Array.isArray(raw) ? raw[0] : raw;
  if (!slug || !ALLOWED_TOURNAMENTS.has(slug)) {
    return new Response('Not found', { status: 404 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`https://challonge.com/${slug}/module`, {
      headers: { Accept: 'text/html' },
    });
  } catch {
    return new Response('Upstream fetch failed', { status: 502 });
  }

  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Results land in bursts while a round is live; a minute is plenty, and
      // it keeps us off Challonge's back when several people are watching.
      'Cache-Control': 'public, max-age=60',
    },
  });
}
