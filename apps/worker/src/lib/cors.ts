// CORS + COEP-friendly response headers.
//
// The SPA sets `Cross-Origin-Embedder-Policy: credentialless` (in
// netlify.toml) so its WASM rayon threads can use SharedArrayBuffer. That
// means cross-origin fetches from the SPA need our responses to carry:
//   - `Cross-Origin-Resource-Policy: cross-origin` (lets credentialless mode
//     load us)
//   - Standard CORS headers (Allow-Origin / Allow-Methods / Allow-Headers)
//
// We DON'T set `Access-Control-Allow-Credentials: true` because the SPA
// authenticates with a Bearer token in the Authorization header, not cookies.
// That lets us echo a specific allowed origin instead of `*`.

import type { Env } from '../types';

// The allow-list: the ALLOWED_ORIGINS var (wrangler.toml, D71), comma-separated origins, which
// index.ts hands over before routing. Any other origin is rejected by an exact match.
let ALLOWED_ORIGINS = new Set<string>();
let allowedFrom: string | undefined;

/** Take the allow-list from the Worker's vars (they're the same for every request an isolate serves). */
export function useAllowedOrigins(env: Pick<Env, 'ALLOWED_ORIGINS'>): void {
  if (env.ALLOWED_ORIGINS === allowedFrom) return;
  allowedFrom = env.ALLOWED_ORIGINS;
  ALLOWED_ORIGINS = parseOrigins(allowedFrom);
}

/**
 * The origins a comma-separated list names, each as a browser sends it in an Origin header
 * (`https://site.example`: a trailing slash or a path dropped). An entry that isn't a URL with an
 * origin is left out, so a typo allows nothing rather than everything.
 */
export function parseOrigins(list: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const entry of (list ?? '').split(',')) {
    try {
      const origin = new URL(entry.trim()).origin;
      if (origin !== 'null') out.add(origin);
    } catch {
      // not a URL
    }
  }
  return out;
}

/**
 * The site's own address: the first origin ALLOWED_ORIGINS names (production's is its only one), or
 * null when it names none. What the Worker links to in what it sends elsewhere (the listing webhook),
 * so the link follows the config, not a hard-coded address (D71).
 */
export function siteOrigin(env: Pick<Env, 'ALLOWED_ORIGINS'>): string | null {
  return [...parseOrigins(env.ALLOWED_ORIGINS)][0] ?? null;
}

// Permissive localhost matcher. Vite picks a random port if 3000 is taken,
// so hard-coding ports is brittle. Allowing any localhost/127.0.0.1 origin
// is safe — CORS isn't a security boundary on its own (anyone can already
// hit us with curl), and the Discord token still has to be valid for any
// actual write to land.
//
// Subdomains of `localhost` count too (`http://tpg-tools.localhost`, the local
// dev proxy's URL): `.localhost` is a reserved TLD that browsers resolve to
// loopback themselves, so nobody else can serve a page from one.
const LOCALHOST_RE = /^https?:\/\/((?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1)(:\d+)?$/;

function pickAllowedOrigin(request: Request): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (LOCALHOST_RE.test(origin)) return origin;
  return null;
}

/**
 * Is `origin` one of our own app origins? Shared by the short-link create route
 * as its open-redirect guard — a code may only ever resolve to a URL on the
 * same app that can call us, so it can't be weaponised to bounce someone to a
 * third-party site. Reusing the CORS allow-list keeps the two in lockstep.
 */
export function isAllowedAppOrigin(origin: string): boolean {
  return ALLOWED_ORIGINS.has(origin) || LOCALHOST_RE.test(origin);
}

/** Build the CORS-related headers for a response, given the inbound request. */
export function corsHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
  const origin = pickAllowedOrigin(request);
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

/** Reply to a CORS preflight. */
export function handleOptions(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request),
  });
}

/** Wrap a response with CORS + CORP headers. */
export function withCors(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request))) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
