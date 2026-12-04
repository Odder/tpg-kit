// mockR2Objects: the mock's world in the Worker's R2 key layout, which the contract
// subject seeds a real Worker's bucket with.
import { describe, expect, it } from 'vitest';
import { createMockApi, type MockState, mockR2Objects } from './index';

function world(): MockState {
  const { control } = createMockApi();
  let state: MockState | undefined;
  control.edit((s) => {
    state = s;
  });
  return state!;
}

/** The Worker's unsealing (its leaderboard/live-config.ts). */
async function openLive(config: { iv: string; sealed: string }, secret: string): Promise<unknown> {
  const bytes = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode('tpg-csv live key v1') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(config.iv) }, key, bytes(config.sealed));
  return JSON.parse(new TextDecoder().decode(plain));
}

describe('mockR2Objects', () => {
  it("lays the world out at the Worker's keys, in key order, each key once", async () => {
    const state = world();
    const objects = await mockR2Objects(state);
    const keys = objects.map((o) => o.key);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
    for (const [id, { meta, csv }] of state.csvs) {
      expect(objects.find((o) => o.key === `csvs/${id}.csv`)).toEqual({ key: `csvs/${id}.csv`, body: csv, contentType: 'text/csv; charset=utf-8' });
      expect(JSON.parse(objects.find((o) => o.key === `csvs/${id}.meta.json`)!.body)).toEqual(meta);
    }
    for (const [slug, board] of state.boards) {
      expect(objects.find((o) => o.key === `leaderboards/${slug}.json`)?.body).toBe(board.snapshot);
      expect(JSON.parse(objects.find((o) => o.key === `leaderboards/${slug}.meta.json`)!.body)).toEqual(board.meta);
      expect(objects.some((o) => o.key === `leaderboards/${slug}.kml`)).toBe(board.kml !== null);
    }
    const prefixes = new Set(
      keys.map((k) =>
        k
          .split('/')
          .slice(0, k.startsWith('data/') ? 2 : 1)
          .join('/'),
      ),
    );
    expect([...prefixes].sort()).toEqual(
      [
        'backups',
        'csvs',
        'data/aliases.json',
        'data/seasons',
        'data/tournaments',
        'data/worldcup',
        'fairdraw',
        'games-directory',
        'leaderboards',
        'short',
      ].sort(),
    );
  });

  it('writes the moderation file even when it holds nothing, so the Worker never falls back to its seed list', async () => {
    const state = world();
    state.moderation.clear();
    const objects = await mockR2Objects(state);
    expect(objects.find((o) => o.key === 'games-directory/moderation.json')?.body).toBe('{}');
  });

  it("keeps the backups at each user's keys: latest, the versions and the blobs", async () => {
    const state = world();
    const objects = await mockR2Objects(state);
    for (const [id, mine] of state.backups) {
      for (const [ctx, context] of mine.contexts) {
        expect(objects.find((o) => o.key === `backups/${id}/contexts/${ctx}/latest.json`)?.body).toBe(context.latest);
        for (const at of context.versions.keys()) expect(objects.some((o) => o.key === `backups/${id}/contexts/${ctx}/v/${at}.json`)).toBe(true);
      }
      for (const hash of mine.blobs.keys()) expect(objects.some((o) => o.key === `backups/${id}/blobs/${hash}`)).toBe(true);
    }
  });

  it('gives the alias map without ids, the R2 data and the season files their own types', async () => {
    const state = world();
    const objects = await mockR2Objects(state);
    expect(JSON.parse(objects.find((o) => o.key === 'data/aliases.json')!.body)).toEqual({ players: state.aliases });
    for (const [id, files] of state.seasonFiles) {
      expect(JSON.parse(objects.find((o) => o.key === `data/seasons/${id}/files.json`)!.body)).toEqual({ files: files.files });
      for (const [name, file] of files.bodies) {
        expect(objects.find((o) => o.key === `data/seasons/${id}/files/${name}`)).toEqual({
          key: `data/seasons/${id}/files/${name}`,
          body: file.body,
          contentType: file.type,
        });
      }
    }
  });

  it("seals each board's live round as the Worker does, and writes none without the secret", async () => {
    const state = world();
    const live = [...state.boards].filter(([, b]) => b.live);
    expect(live.length).toBeGreaterThan(0);
    expect((await mockR2Objects(state)).some((o) => o.key.endsWith('.live.json'))).toBe(false);
    const sealed = await mockR2Objects(state, { liveKeySecret: 'test-live-secret' });
    for (const [slug, board] of live) {
      const config = JSON.parse(sealed.find((o) => o.key === `leaderboards/${slug}.live.json`)!.body);
      expect(Object.keys(config).sort()).toEqual(['gameId', 'guildId', 'iv', 'sealed', 'seasonId']);
      expect([config.guildId, config.gameId, config.seasonId]).toEqual([board.live!.guildId, board.live!.gameId, board.live!.seasonId]);
      expect(await openLive(config, 'test-live-secret')).toEqual({ key: board.live!.key, salt: board.live!.salt });
      await expect(openLive(config, 'another secret')).rejects.toThrow();
    }
    // The same world seeds the same bytes.
    expect(await mockR2Objects(state, { liveKeySecret: 'test-live-secret' })).toEqual(sealed);
  });
});
