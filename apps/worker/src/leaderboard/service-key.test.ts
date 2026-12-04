import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateBearer } from '../lib/auth';
import type { Env } from '../types';
import { handleGetLeaderboard, handleGetLeaderboardKml } from './get';
import type { LeaderboardMeta } from './types';

// A trusted service reads public boards' KML with a service key — whatever
// server the board is in — and nothing else. The key never goes to Discord.

const KEY = 'tpgsk_test-key-for-the-kml-digest-service-000000';
const HASH = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY)))].map((b) => b.toString(16).padStart(2, '0')).join('');

const fetchMock = vi.fn(async () => {
  throw new Error('no network in tests');
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function meta(slug: string, extra: Partial<LeaderboardMeta> = {}): LeaderboardMeta {
  return {
    schema_version: 1,
    slug,
    discord_id: 'owner',
    display_name: 'Owner',
    title: slug,
    status: 'live',
    round_count: 1,
    competitor_count: 1,
    created_ms: Date.UTC(2026, 9, 20),
    last_updated_ms: 1,
    visibility: 'public',
    ...extra,
  };
}

const OBJECTS: Record<string, string> = {
  'leaderboards/dgg-board.meta.json': JSON.stringify(meta('dgg-board', { server: 'DGG' })),
  'leaderboards/dgg-board.json': '{"title":"DGG board"}',
  'leaderboards/dgg-board.kml': '<kml>dgg</kml>',
  'leaderboards/secret.meta.json': JSON.stringify(meta('secret', { server: 'DGG', visibility: 'private' })),
  'leaderboards/secret.kml': '<kml>secret</kml>',
};

function env(secrets: Record<string, string> = { SERVICE_KEY_KML_DIGEST: HASH }): Env {
  const bucket = {
    async get(key: string) {
      const v = OBJECTS[key];
      return v === undefined ? null : { body: v, json: async () => JSON.parse(v) };
    },
  };
  return { CSV_BUCKET: bucket as unknown as R2Bucket, ...secrets } as Env;
}

const withKey = (key = KEY) => new Request('https://api.test/x', { headers: { Authorization: `Bearer ${key}` } });

async function kml(slug: string, request: Request, e = env()) {
  const res = await handleGetLeaderboardKml(e, slug, request);
  return { status: res.status, body: res.status === 200 ? await res.text() : null };
}

describe('service keys', () => {
  it("read a public board's KML, whichever server it's in", async () => {
    expect(await kml('dgg-board', withKey())).toEqual({ status: 200, body: '<kml>dgg</kml>' });
  });

  it('never read a private board', async () => {
    expect((await kml('secret', withKey())).status).toBe(404);
  });

  it('refuse a key that matches nothing, or was revoked', async () => {
    expect((await kml('dgg-board', withKey('tpgsk_guessed'))).status).toBe(401);
    expect((await kml('dgg-board', withKey(), env({}))).status).toBe(401);
  });

  it('ignore a stored value that is not a hash', async () => {
    expect((await kml('dgg-board', withKey(), env({ SERVICE_KEY_KML_DIGEST: KEY }))).status).toBe(401);
  });

  it('grant nothing beyond the KML', async () => {
    const res = await handleGetLeaderboard(env(), 'dgg-board', withKey());
    expect(res.status).toBe(401);
  });

  it('are never sent to Discord', async () => {
    expect(await validateBearer(KEY)).toBeNull();
    await handleGetLeaderboard(env(), 'dgg-board', withKey());
    await kml('dgg-board', withKey());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leave everyone else's way in as it was", async () => {
    const anonymous = new Request('https://api.test/x');
    expect((await kml('dgg-board', anonymous)).status).toBe(401);
  });
});
