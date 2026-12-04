import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';

// A season's tracker KML is its Discord server's data: CG's members (and the
// moderators) get it, everyone else is refused the way a CG board refuses
// them. A service key reads it like any public board's KML.

const CG = 'guild-a';
const DGG = 'guild-b';

const KEY = 'tpgsk_test-key-for-the-kml-digest-service-000000';
const HASH = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY)))].map((b) => b.toString(16).padStart(2, '0')).join('');

const users: Record<string, { discord_id: string; username: string; global_name: null; avatar: null }> = {};
const guildAnswers: Record<string, ReadonlySet<string> | 'no-scope' | 'unavailable'> = {};

vi.mock('../lib/auth', () => ({
  extractBearer: (request: Request) => request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null,
  validateBearer: async (token: string | null) => (token && !token.startsWith('tpgsk_') ? (users[token] ?? null) : null),
}));
vi.mock('../lib/guilds', () => ({
  tpgGuildIds: async (token: string) => guildAnswers[token] ?? new Set(),
}));
// The known TPG servers are the mock's (D24: no real guild id in a test), and the season is a
// synthetic one in the bucket (D68), named as the real season was, in SERVER-A (CG above).
vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: [] },
    { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  ],
}));

// The fields seasonToKML reads: two rounds, the last numbered 53, as the real season's last was.
const result = (p: string, rank: number, ll: [number, number] | null) => ({ p, rank, km: 10 * rank, ll });
const SEASON = {
  v: 1,
  id: 'mystery-gauntlet-season-1',
  title: 'Mystery Gauntlet',
  season: 1,
  community: 'SERVER-A',
  players: [],
  rounds: [
    { n: 52, label: 'Lisbon', target: [38.7, -9.1], results: [result('player-a', 1, [38.8, -9.2]), result('player-b', 2, null)] },
    { n: 53, label: 'Final', target: [41.9, 12.5], results: [result('player-a', 2, [42, 12.4]), result('player-b', 1, [41.8, 12.6])] },
  ],
};

/** The bucket: the season's file at its key, enough of get for seasons/get.ts. */
const objects: Record<string, string> = { 'data/seasons/mystery-gauntlet-season-1.json': JSON.stringify(SEASON) };
const bucket = {
  async get(key: string, options?: { onlyIf?: { etagDoesNotMatch?: string } }) {
    if (!(key in objects)) return null;
    const etag = `etag-${objects[key].length}`;
    if (options?.onlyIf?.etagDoesNotMatch === etag) return { key, etag };
    return { key, etag, body: objects[key], json: async () => JSON.parse(objects[key]) };
  },
};

function user(token: string, id: string, guilds: ReadonlySet<string> | 'no-scope' | 'unavailable') {
  users[token] = { discord_id: id, username: id, global_name: null, avatar: null };
  guildAnswers[token] = guilds;
}

const env = { ADMIN_DISCORD_IDS: 'admin', SERVICE_KEY_KML_DIGEST: HASH, CSV_BUCKET: bucket } as unknown as Env;

async function get(token?: string, id = 'mystery-gauntlet-season-1') {
  const { handleGetSeasonKml } = await import('./get');
  const request = new Request(`https://api.test/seasons/${id}.kml`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  return handleGetSeasonKml(env, id, request);
}

async function outcome(token?: string): Promise<string> {
  const res = await get(token);
  if (res.ok) return 'ok';
  const body = (await res.json()) as { code: string };
  return `${res.status} ${body.code}`;
}

beforeEach(() => {
  user('cg-member', 'm1', new Set([CG]));
  user('dgg-member', 'm2', new Set([DGG]));
  user('admin', 'admin', new Set());
  user('legacy', 'm3', 'no-scope');
  user('flaky', 'm4', 'unavailable');
});

describe('GET /seasons/:id.kml', () => {
  it("serves CG's members the season as KML", async () => {
    const res = await get('cg-member');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/vnd.google-earth.kml+xml');
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const kml = await res.text();
    expect(kml).toContain('<name>Mystery Gauntlet — Season 1</name>');
    expect(kml).toContain('<name>Round 53 — ');
  });

  it('lets the moderators in', async () => {
    expect(await outcome('admin')).toBe('ok');
  });

  it('refuses everyone else, the way a CG board does', async () => {
    expect(await outcome(undefined)).toBe('401 sign_in');
    expect(await outcome('dgg-member')).toBe('403 not_member');
    expect(await outcome('legacy')).toBe('403 reconnect');
    expect(await outcome('flaky')).toBe('503 unavailable');
    expect(await outcome('not-a-token')).toBe('401 sign_in');
  });

  it('serves a service key, and turns away a key it does not know', async () => {
    expect((await get(KEY)).status).toBe(200);
    const res = await get('tpgsk_revoked-or-made-up');
    expect(res.status).toBe(401);
  });

  it("404s a season it doesn't have", async () => {
    expect((await get('cg-member', 'nope')).status).toBe(404);
    expect((await get('cg-member', '__proto__')).status).toBe(404);
  });
});
