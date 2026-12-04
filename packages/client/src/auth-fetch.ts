// Shared "run this with a fresh token" helper for authenticated Worker calls.
// Generalizes the pattern that used to live inline in MyCsv: renew the Discord
// token if it's near expiry, run the operation, and retry exactly once after a
// silent refresh if the Worker still rejects it (token revoked mid-session).

/**
 * Where the tokens come from: the shell's session. Both are called as plain functions.
 */
export interface AuthSession {
  /** A token, renewed first if it's near expiry (ensureFreshToken). Null: signed out. */
  getToken(): Promise<string | null>;
  /** Renew after the Worker rejected `rejectedToken` (refreshAccessToken). True once a usable token is there. */
  refresh(rejectedToken: string): Promise<boolean>;
}

/** True for errors carrying a 401 (CommunityApiError, BackupApiError, … —
 *  anything with a numeric `status` field). Not 403: that's the Worker refusing
 *  someone it knows (not your board, not your server), which a new token
 *  doesn't change, so it propagates like any other error. */
function isUnauthorized(e: unknown): boolean {
  return (e as { status?: unknown } | null)?.status === 401;
}

/**
 * Run an authenticated backend call with the session token, renewing it first
 * if it's near expiry and retrying once if the Worker still rejects it.
 * Returns null when the user isn't — or can no longer be — authenticated;
 * callers surface that as "sign in again" rather than retrying a doomed
 * request. Non-auth errors propagate unchanged.
 */
export async function withAuth<T>(session: AuthSession, op: (token: string) => Promise<T>): Promise<T | null> {
  const { getToken: ensureFreshToken, refresh: refreshAccessToken } = session;
  const token = await ensureFreshToken();
  if (!token) return null;
  try {
    return await op(token);
  } catch (e) {
    if (isUnauthorized(e)) {
      const recovered = await refreshAccessToken(token);
      if (!recovered) return null; // signed out, or no renewal possible right now
      const fresh = await ensureFreshToken();
      if (!fresh) return null;
      return await op(fresh);
    }
    throw e;
  }
}
