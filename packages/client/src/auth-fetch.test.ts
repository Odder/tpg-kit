import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type AuthSession, withAuth as withSession } from './auth-fetch';

// withAuth renews and retries on a 401 only. A 403 is the Worker refusing
// someone it knows (not your server, not your board): a new token can't change
// that, and spending a refresh on it used to sign the user out.

const ensureFreshToken = vi.fn();
const refreshAccessToken = vi.fn();
// The shell's session, as the store's two functions were mocked before.
const session: AuthSession = {
  getToken: () => ensureFreshToken(),
  refresh: (t?: string) => refreshAccessToken(t),
};

const withAuth = <T>(op: (token: string) => Promise<T>) => withSession(session, op);

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

beforeEach(() => {
  ensureFreshToken.mockReset();
  refreshAccessToken.mockReset();
});

describe('withAuth', () => {
  it('renews and retries once on a 401, naming the rejected token', async () => {
    ensureFreshToken.mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    refreshAccessToken.mockResolvedValueOnce(true);
    const op = vi.fn(async (token: string) => {
      if (token === 'old') throw httpError(401);
      return 'ok';
    });

    expect(await withAuth(op)).toBe('ok');
    expect(refreshAccessToken).toHaveBeenCalledWith('old');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('lets a 403 through without touching the session', async () => {
    ensureFreshToken.mockResolvedValueOnce('tok');
    await expect(
      withAuth(async () => {
        throw httpError(403);
      }),
    ).rejects.toThrow('HTTP 403');
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('gives up quietly when the renewal fails', async () => {
    ensureFreshToken.mockResolvedValueOnce('old');
    refreshAccessToken.mockResolvedValueOnce(false);
    expect(
      await withAuth(async () => {
        throw httpError(401);
      }),
    ).toBeNull();
  });
});
