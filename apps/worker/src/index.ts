// Cloudflare Worker entry. The Worker is the trust boundary between the SPA
// (which is browser-side and untrusted) and the R2 bucket. Everything that
// touches storage goes through here.
//
// Routing lives in router.ts so this file stays small. The only thing the
// entry handles directly is the top-level error guard so a thrown error
// doesn't leak a stack trace to the client.

import { route } from './router';
import { useClientId } from './lib/auth';
import { useAllowedOrigins, withCors } from './lib/cors';
import { isReadOnly, readOnlyBucket, readOnlyRefusal } from './lib/read-only';
import type { Env } from './types';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The CORS and open-redirect allow-list is a var (D71), and so is the site's Discord app, whose
    // tokens alone sign anyone in where it's set (D74, lib/auth.ts).
    useAllowedOrigins(env);
    useClientId(env);
    try {
      // The preview's read-only gate (D69, lib/read-only.ts): a write is refused before routing,
      // and the handlers get a bucket that refuses writes too.
      if (isReadOnly(env)) {
        const refusal = readOnlyRefusal(request);
        if (refusal) return withCors(refusal, request);
        return await route(request, { ...env, CSV_BUCKET: readOnlyBucket(env.CSV_BUCKET) });
      }
      return await route(request, env);
    } catch (err) {
      console.error('[worker] unhandled error:', err);
      return withCors(new Response('Internal error', { status: 500 }), request);
    }
  },
} satisfies ExportedHandler<Env>;
