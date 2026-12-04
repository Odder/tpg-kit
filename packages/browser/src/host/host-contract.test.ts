// The host storage stack's stored-format contract: every key, database, object store, record key
// and lock name it reads or writes, written out as literals. A changed name loses a host's
// competitions, so each one is spelled here rather than read from the code. They are the names the
// site has stored under all along, and host.golden.test.ts holds the values next to them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPlatform, installPlatform } from '../golden.test-utils';

async function fresh() {
  vi.resetModules();
  return {
    persist: await import('./host-persist'),
    migrate: await import('./host-migrate'),
    db: await import('@tpg-kit/host-db'),
  };
}

afterEach(() => {
  clearPlatform();
  vi.restoreAllMocks();
});

describe('the host storage stack keeps its stored names', () => {
  it('v1 KV records (IndexedDB tpg-kv, store kv, or localStorage under the same keys)', async () => {
    installPlatform('idb');
    const { persist } = await fresh();
    expect({ ...persist.HK, ctx: persist.HK.ctx('c1') }).toEqual({
      prefix: 'tpg_host:',
      ctxOrder: 'tpg_host:ctx-order',
      ctx: 'tpg_host:ctx:c1',
      ctxPrefix: 'tpg_host:ctx:',
      active: 'tpg_host:active',
      working: 'tpg_host:working',
      roundTargets: 'tpg_host:round-targets',
      thread: 'tpg_host:thread',
      roster: 'tpg_host:roster',
      teams: 'tpg_host:teams',
      players: 'tpg_host:players',
      viewing: 'tpg_host:viewing',
      reviews: 'tpg_host:reviews',
      exportFormat: 'tpg_host:export-format',
      exportSaved: 'tpg_host:export-saved',
      formulas: 'tpg_host:formulas',
      fresh: 'tpg_host:fresh',
    });
  });

  it('the pre-IndexedDB localStorage keys, and the mark set once they moved', async () => {
    const p = installPlatform('idb');
    const { persist } = await fresh();
    expect(Object.keys(persist.legacyLocalStorageRaw())).toEqual([
      'tpg_host_configs',
      'tpg_host_active_config',
      'tpg_host_working',
      'tpg_host_round_targets',
      'tpg_host_thread',
      'tpg_host_roster',
      'tpg_host_teams',
      'tpg_host_viewing',
      'tpg_host_reviews',
      'tpg_host_export_format',
      'tpg_host_export_saved',
      'tpg_host_formulas',
    ]);
    await persist.loadHostState();
    expect([...(p.storage?.map ?? [])]).toEqual([['tpg_host_idb_migrated', '1']]);
  });

  it('the v2 marker and the v1 target card in localStorage', async () => {
    const p = installPlatform('idb');
    const { migrate } = await fresh();
    expect(migrate.V2_MARKER).toBe('tpg_host_v2');
    expect(migrate.setMarker()).toBe(true);
    expect(p.storage?.getItem('tpg_host_v2')).toBe('1');
    p.storage?.setItem('tpg_host_targets', JSON.stringify([{ input: '1, 2', lineEndInput: '' }]));
    p.storage?.setItem('tpg_host_target_mode', JSON.stringify({ mode: 'circle', circleRadius: 9 }));
    p.storage?.setItem('tpg_host_targets_owner', JSON.stringify({ ctx: 'c1', round: 'r1' }));
    expect(migrate.readV1Card()).toEqual({
      targets: [{ input: '1, 2', lineEndInput: '' }],
      targetMode: 'circle',
      circleRadius: 9,
      owner: { ctx: 'c1', round: 'r1' },
    });
  });

  it('the host database: tpg-host v1, store records, keys ctx:<id>, global, index and meta; the lock tpg-host-migrate', async () => {
    const p = installPlatform('idb');
    const { migrate, db } = await fresh();
    const request = vi.spyOn(navigator.locks, 'request');
    const backend = await db.openIdbBackend(p.factory as IDBFactory);
    if (!backend) throw new Error('no backend');
    expect((await migrate.migrateIfNeeded(backend, { graceMs: 0 })).migrated).toBe(true);
    const keys = [...(await backend.readAll()).keys()].sort();
    backend.close();
    expect(keys).toHaveLength(4);
    expect(keys[0]).toMatch(/^ctx:./);
    expect(keys.slice(1)).toEqual(['global', 'index', 'meta']);
    expect(request.mock.calls.map((c) => c[0])).toEqual(['tpg-host-migrate']);
    const factory = p.factory as IDBFactory;
    const names = (await factory.databases()).map((d) => [d.name, d.version]).sort();
    expect(names).toEqual([
      ['tpg-host', 1],
      ['tpg-kv', 1],
    ]);
    const conn = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open('tpg-host');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect([...conn.objectStoreNames]).toEqual(['records']);
    conn.close();
  });
});
