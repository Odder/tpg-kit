// GET /me — resolve the current user from a Bearer token.
//
// The SPA calls this on app start (and after login) to populate
// `currentUser`. Returns 401 if the token is missing or invalid; the SPA
// treats that as "logged out" and clears its local session.

import { extractBearer, validateBearer } from '../lib/auth';

export async function handleMe(request: Request): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }
  return new Response(
    JSON.stringify({
      discord_id: auth.discord_id,
      username: auth.username,
      global_name: auth.global_name,
      avatar: auth.avatar,
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}
