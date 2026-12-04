import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAuthRefresh } from './auth-refresh';
import type { Env } from '../types';

// The refresh proxy adds the client secret Discord demands and relays the
// answer unchanged, so the SPA can tell a dead refresh token from a hiccup.

const env = { DISCORD_CLIENT_ID: 'app-id', DISCORD_CLIENT_SECRET: 'shh' } as Env;

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const refresh = (body: unknown) =>
  new Request('https://api.test/auth/refresh', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('handleAuthRefresh', () => {
  it('sends the refresh token to Discord with the client secret', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2', expires_in: 604800 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const res = await handleAuthRefresh(refresh({ refresh_token: 'r1' }), env);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'a2', refresh_token: 'r2', expires_in: 604800 });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://discord.com/api/oauth2/token');
    const sent = new URLSearchParams(init.body as URLSearchParams);
    expect(Object.fromEntries(sent)).toEqual({
      client_id: 'app-id',
      client_secret: 'shh',
      grant_type: 'refresh_token',
      refresh_token: 'r1',
    });
  });

  it("relays Discord's rejection of a dead refresh token as-is", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    const res = await handleAuthRefresh(refresh({ refresh_token: 'dead' }), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_grant' });
  });

  it('passes on Retry-After when Discord rate-limits', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"message":"slow down"}', { status: 429, headers: { 'Retry-After': '12' } }));
    const res = await handleAuthRefresh(refresh({ refresh_token: 'r1' }), env);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('12');
  });

  it('answers 503, never a 4xx, when the secret is missing', async () => {
    const res = await handleAuthRefresh(refresh({ refresh_token: 'r1' }), {
      DISCORD_CLIENT_ID: 'app-id',
    } as Env);
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 502 when Discord is unreachable', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network down'));
    const res = await handleAuthRefresh(refresh({ refresh_token: 'r1' }), env);
    expect(res.status).toBe(502);
  });

  it.each([
    ['not JSON', 'nope'],
    ['no token', {}],
    ['a non-string token', { refresh_token: 42 }],
    ['an oversized token', { refresh_token: 'x'.repeat(513) }],
  ])('rejects %s without calling Discord', async (_label, body) => {
    const res = await handleAuthRefresh(refresh(body), env);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
