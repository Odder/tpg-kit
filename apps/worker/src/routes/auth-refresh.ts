// POST /auth/refresh — trade a Discord refresh token for a fresh access token.
//
// The SPA signs in as a public client with PKCE, which Discord accepts without
// a client secret only because the code exchange carries a `code_verifier`. A
// refresh has no verifier, so Discord insists on the secret there (it answers
// 401 invalid_client without one). The secret can't live in the browser, so
// the refresh goes through here: the SPA sends its refresh token, we add the
// client credentials and relay Discord's answer unchanged.
//
// Nothing is stored or logged — the tokens only pass through. Holding a
// refresh token is already the credential; this route adds no power beyond
// what the token's owner has.

import type { Env } from '../types';

const DISCORD_TOKEN_URL = 'https://discord.com/api/oauth2/token';

// Discord refresh tokens are ~30 chars; anything far bigger isn't one.
const MAX_REFRESH_TOKEN_LENGTH = 512;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function handleAuthRefresh(request: Request, env: Env): Promise<Response> {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
    // A deploy without the secret. 503, not 4xx: the SPA must read this as
    // "try again later", never as "your refresh token is dead".
    return json({ error: 'not_configured' }, 503);
  }

  let refreshToken: unknown;
  try {
    refreshToken = ((await request.json()) as { refresh_token?: unknown })?.refresh_token;
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > MAX_REFRESH_TOKEN_LENGTH) {
    return json({ error: 'invalid_request' }, 400);
  }

  let upstream: Response;
  try {
    upstream = await fetch(DISCORD_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });
  } catch {
    return json({ error: 'upstream_unreachable' }, 502);
  }

  // Relay status + body as-is: the SPA tells a dead refresh token (400
  // invalid_grant) apart from everything else, which it retries later.
  const headers = new Headers({
    'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    'Cache-Control': 'no-store',
  });
  const retryAfter = upstream.headers.get('Retry-After');
  if (retryAfter) headers.set('Retry-After', retryAfter);
  return new Response(await upstream.text(), { status: upstream.status, headers });
}
