// GET /s/:code — resolve a short link to its destination.
//
// Hit two ways, both handled by this one 302:
//   1. Directly at tpg.odder.dev/s/:code, via the Worker route in wrangler.toml
//      (the pretty path). A real server 302 → link unfurlers and crawlers see
//      the destination, and there's no SPA flash.
//   2. As a top-level navigation to tpg-csv.odder.dev/s/:code from the SPA
//      fallback route (when the pretty Worker route isn't configured). The
//      browser follows the 302 itself, so no CORS is involved.
//
// We never store the destination longer than R2 keeps it; codes are permanent.

import type { Env } from '../types';
import { type ShortLink, SHORT_KEY, isValidCode } from './types';

const NOT_FOUND = () => new Response('Short link not found', { status: 404 });

export async function handleResolveShortLink(env: Env, code: string): Promise<Response> {
  if (!isValidCode(code)) return NOT_FOUND();

  const obj = await env.CSV_BUCKET.get(SHORT_KEY(code));
  if (!obj) return NOT_FOUND();

  let record: ShortLink;
  try {
    record = (await obj.json()) as ShortLink;
  } catch {
    return NOT_FOUND();
  }
  if (!record?.url) return NOT_FOUND();

  // The URL as create.ts's guard parsed it (WHATWG, as browsers read it), never the raw string: a
  // parser of another kind could read a backslash before an `@` as userinfo and send the visitor to
  // another host. A stored URL that doesn't parse goes nowhere.
  let location: string;
  try {
    location = new URL(record.url).href;
  } catch {
    return NOT_FOUND();
  }
  return new Response(null, {
    status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store, max-age=0' },
  });
}
