// POST /auth/refresh: the Worker trades a Discord refresh token for a fresh access token (it adds
// the client secret the browser can't hold, apps/worker's routes/auth-refresh.ts).
//
// Only the request lives here: its URL and the fetch, whose timeout signal the caller passes in.
// What the answer means
// (a 400 invalid_grant signs out, anything else is retried on a backoff) stays with the shell's
// session, which also holds the cross-tab Web Lock around it.

import type { ApiFetch } from './fetch';

/** The Worker route that renews a token. */
export function authRefreshUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, '')}/auth/refresh`;
}

/** Send a refresh token. Resolves with the Worker's answer as it is; rejects if it can't be reached. */
export function sendRefresh(fetch: ApiFetch, baseUrl: string, refreshToken: string, signal: AbortSignal): Promise<Response> {
  return fetch(authRefreshUrl(baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    credentials: 'omit',
    signal,
  });
}
