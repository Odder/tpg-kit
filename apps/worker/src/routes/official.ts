// CORS passthrough for the official TPG API (https://travelpicsgame.com/api/v1).
//
// The official API serves public, read-only game data but sends no CORS headers,
// so the browser can't call it directly. This relays the request server-side and
// the caller wraps the response with `withCors`. Nothing is stored — it's a pure
// passthrough, consistent with the "all data lives on the client" rule.
//
// The allow-list keeps this from becoming an open proxy (SSRF): only the exact
// read endpoints the app uses, with numeric ids, are forwarded.

const OFFICIAL_API = 'https://travelpicsgame.com/api/v1';

const ALLOWED_SUBPATH = /^(?:games|players|rounds\/\d+|pending\/\d+|submissions\/game\/\d+\/round\/\d+|submissions\/user\/\d+(?:\/game\/\d+)?)$/;

export async function handleOfficialProxy(subpath: string, search: string): Promise<Response> {
  if (!ALLOWED_SUBPATH.test(subpath)) {
    return new Response('Not found', { status: 404 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${OFFICIAL_API}/${subpath}${search}`, {
      headers: { Accept: 'application/json' },
    });
  } catch {
    return new Response('Upstream fetch failed', { status: 502 });
  }

  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    },
  });
}
