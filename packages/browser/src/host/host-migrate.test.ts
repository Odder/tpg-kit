/**
 * Moving v1 host data into the host database without losing any of it.
 * Each test builds a realistic v1 browser (records in `tpg-kv`, the target card
 * in localStorage), migrates it, and checks what the host database holds.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { HostConfig, HostRound } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

const LS = new Map<string, string>();
(globalThis as any).localStorage = {
  get length() {
    return LS.size;
  },
  key: (i: number) => [...LS.keys()][i] ?? null,
  getItem: (k: string) => (LS.has(k) ? LS.get(k)! : null),
  setItem: (k: string, v: string) => void LS.set(k, String(v)),
  removeItem: (k: string) => void LS.delete(k),
  clear: () => LS.clear(),
};

let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  (globalThis as any).indexedDB = factory;
  (globalThis as any).IDBKeyRange = IDBKeyRange;
  LS.clear();
  LS.set('tpg_host_idb_migrated', '1'); // v1 data lives in tpg-kv
});

async function writeV1(records: Record<string, unknown>): Promise<void> {
  const db = await new Promise<IDBDatabase>((res, rej) => {
    const r = factory.open('tpg-kv', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  await new Promise<void>((res, rej) => {
    const tx = db.transaction('kv', 'readwrite');
    for (const [k, v] of Object.entries(records)) tx.objectStore('kv').put(v, k);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

async function readV1(): Promise<Map<string, unknown>> {
  const { readV1Raw } = await import('./host-migrate');
  return readV1Raw(factory);
}

async function migrate(opts: Parameters<typeof import('./host-migrate')['migrateIfNeeded']>[1] = {}) {
  const { migrateIfNeeded } = await import('./host-migrate');
  const { openIdbBackend } = await import('@tpg-kit/host-db');
  const backend = (await openIdbBackend(factory))!;
  const res = await migrateIfNeeded(backend, { graceMs: 0, ...opts });
  const all = await backend.readAll();
  backend.close();
  return { res, all };
}

const gen = (area: string) =>
  ({
    area,
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: 1,
    minSeparationKm: 0,
    maxSeparationKm: 0,
    samplingMode: 'area',
    excludedRegions: [],
    regionWeights: [],
    exclusions: [],
  }) as unknown as HostConfig['generation'];

const msg = (id: string, playerId: string, lat: number): ParsedThreadMessage =>
  ({
    id,
    fingerprint: `fp-${id}`,
    username: playerId,
    timestamp: 't',
    body: '',
    imageUrls: [],
    hasImageIndicator: false,
    entries: [{ player: playerId, playerId, coord: { lat, lng: 1 }, rawCoord: '' }],
    excluded: false,
    reviewed: true,
    source: 'thread',
  }) as unknown as ParsedThreadMessage;

const round = (id: string, status: 'active' | 'locked', thread: ParsedThreadMessage[], target: string): HostRound =>
  ({
    id,
    index: 1,
    status,
    snapshot: {
      generation: gen('land'),
      generatorId: 'legacy',
      targets: [{ input: target, lineEndInput: '' }],
      targetMode: 'point',
      circleRadius: 500,
      scoring: { scorer: 'closest', dedupe: 'last' } as HostConfig['scoring'],
      threadMessages: thread,
      teams: [],
    },
  }) as HostRound;

/** A v1 context record (with its generation buffer and live bundle). */
function v1Ctx(id: string, over: Partial<HostConfig> = {}): HostConfig {
  return {
    id,
    name: `Ctx ${id}`,
    generation: gen('land'),
    message: {
      template: 't',
      targetLine: 'l',
      coordPrecision: 6,
      seededDefaults: true,
      announcements: [{ id: 'a1', name: 'A', template: 't', targetLine: 'l', resultLine: 'r' }],
    },
    scoring: { scorer: 'closest', dedupe: 'last' } as HostConfig['scoring'],
    targets: [{ input: `${id}-record-target`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: [],
    teams: [],
    rounds: [round(`${id}-r1`, 'active', [], `${id}-stale-snapshot`)],
    currentRoundId: `${id}-r1`,
    ...over,
  } as HostConfig;
}

const ctxOf = (all: Map<string, unknown>, id: string) => all.get(`ctx:${id}`) as { config: HostConfig; side: { reviews: Record<string, unknown> } } | undefined;
const cur = (c: HostConfig) => c.rounds!.find((r) => r.id === c.currentRoundId)!;

describe('migration: v1 → host database', () => {
  it('keeps every context, in order, and the global data', async () => {
    await writeV1({
      'tpg_host:ctx:A': v1Ctx('A'),
      'tpg_host:ctx:B': v1Ctx('B', { season: 4 }),
      'tpg_host:ctx-order': ['B', 'A'],
      'tpg_host:active': 'A',
      'tpg_host:working': v1Ctx('A'),
      'tpg_host:players': [{ id: 'p1', nickname: 'Al' }],
      'tpg_host:formulas': [{ id: 'f1', name: 'Mine', formula: { terms: [] } }],
      'tpg_host:export-saved': [{ id: 'e1', name: 'Sheet', format: { header: 'h', row: 'r' } }],
    });
    const { res, all } = await migrate();
    expect(res.migrated).toBe(true);
    expect((all.get('index') as { order: string[] }).order).toEqual(['B', 'A']);
    expect(ctxOf(all, 'B')!.config.season).toBe(4);
    const g = all.get('global') as { players: unknown[]; formulas: unknown[]; exportSaved: unknown[]; fresh: unknown };
    expect(g.players).toEqual([{ id: 'p1', nickname: 'Al' }]);
    expect(g.formulas).toHaveLength(1);
    expect(g.exportSaved).toHaveLength(1);
    expect(g.fresh).toBeNull();
  });

  it('the active context gets what the host was looking at: working, the live slots and the card', async () => {
    LS.set('tpg_host_targets', JSON.stringify([{ id: 'x', input: 'CARD 1, 2', lineEndInput: '' }]));
    LS.set('tpg_host_target_mode', JSON.stringify({ mode: 'circle', circleRadius: 777 }));
    LS.set('tpg_host_targets_owner', JSON.stringify({ ctx: 'A', round: 'A-r1' }));
    await writeV1({
      'tpg_host:ctx:A': v1Ctx('A'),
      'tpg_host:ctx-order': ['A'],
      'tpg_host:active': 'A',
      // working is fresher than the record (the record lags by up to 300 ms)
      'tpg_host:working': v1Ctx('A', { season: 9, discordThreadUrl: 'https://d/live' }),
      'tpg_host:thread': [msg('m1', 'p1', 5)],
      'tpg_host:teams': [{ id: 't1', memberIds: ['p1'] }],
      'tpg_host:players': [{ id: 'p1', nickname: 'Al' }],
      'tpg_host:export-format': { header: 'live h', row: 'live r' },
      'tpg_host:reviews': {
        'A-r1␟fp-m1': { reviewed: true, excluded: false, entries: null, at: 1 },
        'other-round␟fp': { reviewed: true, excluded: false, entries: null, at: 1 },
      },
    });
    const { all } = await migrate();
    const c = ctxOf(all, 'A')!;
    expect(c.config.season).toBe(9);
    expect(c.config.discordThreadUrl).toBe('https://d/live');
    expect(c.config.teams).toEqual([{ id: 't1', memberIds: ['p1'] }]);
    expect(c.config.exportFormat).toEqual({ header: 'live h', row: 'live r' });
    const snap = cur(c.config).snapshot;
    expect(snap.threadMessages.map((m) => m.id)).toEqual(['m1']);
    expect(snap.targets.map((t) => t.input)).toEqual(['CARD 1, 2']);
    expect(snap.targetMode).toBe('circle');
    expect(snap.circleRadius).toBe(777);
    // Stored shape: no live fields on the context, no generation buffer.
    expect(c.config.threadMessages).toBeUndefined();
    expect(c.config.targets).toBeUndefined();
    expect(c.config.generation).toBeUndefined();
    // Reviews follow their round's context.
    expect(Object.keys(c.side.reviews)).toEqual(['A-r1␟fp-m1']);
  });

  it('never trusts an untagged card (an older build let other tabs write it)', async () => {
    LS.set('tpg_host_targets', JSON.stringify([{ input: 'LEAKED FROM ANOTHER TAB', lineEndInput: '' }]));
    await writeV1({
      'tpg_host:ctx:A': v1Ctx('A'),
      'tpg_host:active': 'A',
      'tpg_host:working': v1Ctx('A'),
    });
    const { all } = await migrate();
    expect(cur(ctxOf(all, 'A')!.config).snapshot.targets.map((t) => t.input)).toEqual(['A-record-target']);
  });

  it('a card tagged for another context or round is ignored', async () => {
    LS.set('tpg_host_targets', JSON.stringify([{ input: 'B TARGET', lineEndInput: '' }]));
    LS.set('tpg_host_targets_owner', JSON.stringify({ ctx: 'B', round: 'B-r1' }));
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
    const { all } = await migrate();
    expect(cur(ctxOf(all, 'A')!.config).snapshot.targets.map((t) => t.input)).toEqual(['A-record-target']);
  });

  it('while another round was on screen, its data goes into THAT round, not the current one', async () => {
    const r1 = round('A-r1', 'locked', [msg('old', 'p1', 1)], 'r1 target');
    const r2 = round('A-r2', 'active', [], 'r2 stale');
    const r3 = round('A-r3', 'active', [], 'r3 stale');
    const record = v1Ctx('A', {
      rounds: [r1, r2, r3],
      currentRoundId: 'A-r2',
      targets: [{ input: 'CURRENT (r2) TARGET', lineEndInput: '' }],
      threadMessages: [msg('cur', 'p1', 2)],
    });
    LS.set('tpg_host_targets', JSON.stringify([{ input: 'R3 CARD', lineEndInput: '' }]));
    LS.set('tpg_host_targets_owner', JSON.stringify({ ctx: 'A', round: 'A-r3' }));
    await writeV1({
      'tpg_host:ctx:A': record,
      'tpg_host:active': 'A',
      // While viewing r3, the workspace held r3's settings and the slots r3's data.
      'tpg_host:working': { ...record, scoring: { scorer: 'furthest', dedupe: 'last' }, season: 3 },
      'tpg_host:viewing': 'A-r3',
      'tpg_host:thread': [msg('r3-sub', 'p1', 3)],
      'tpg_host:teams': [{ id: 't-r3', memberIds: ['p1'] }],
    });
    const { all } = await migrate();
    const c = ctxOf(all, 'A')!.config;
    const byId = (id: string) => c.rounds!.find((r) => r.id === id)!;
    expect(byId('A-r3').snapshot.threadMessages.map((m) => m.id)).toEqual(['r3-sub']);
    expect(byId('A-r3').snapshot.targets.map((t) => t.input)).toEqual(['R3 CARD']);
    expect(byId('A-r3').snapshot.teams).toEqual([{ id: 't-r3', memberIds: ['p1'] }]);
    expect(byId('A-r3').snapshot.scoring.scorer).toBe('furthest');
    // The current round keeps its own inputs (from the record), and the
    // context its own scoring — none of r3's leaked into them.
    expect(byId('A-r2').snapshot.threadMessages.map((m) => m.id)).toEqual(['cur']);
    expect(byId('A-r2').snapshot.targets.map((t) => t.input)).toEqual(['CURRENT (r2) TARGET']);
    expect(c.scoring.scorer).toBe('closest');
    expect(c.season).toBe(3); // context-level edits made while viewing are kept
    expect(byId('A-r1').snapshot.threadMessages.map((m) => m.id)).toEqual(['old']); // locked untouched
  });

  it('migrates the pre-IndexedDB localStorage data too', async () => {
    LS.delete('tpg_host_idb_migrated');
    LS.set('tpg_host_configs', JSON.stringify([v1Ctx('L', { season: 2 })]));
    LS.set('tpg_host_active_config', 'L');
    LS.set('tpg_host_working', JSON.stringify(v1Ctx('L', { season: 2 })));
    const { all } = await migrate();
    expect(ctxOf(all, 'L')!.config.season).toBe(2);
    expect(LS.get('tpg_host_configs')).toBeDefined(); // v1 data is left as it was
  });

  it('a brand-new browser gets the onboarding placeholder', async () => {
    const { all } = await migrate();
    const index = all.get('index') as { order: string[] };
    expect(index.order).toHaveLength(1);
    expect((all.get('global') as { fresh: string }).fresh).toBe(index.order[0]);
    expect((all.get('meta') as { from: string }).from).toBe('fresh');
  });

  it('runs once, even with two tabs booting at the same moment', async () => {
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
    const [one, two] = await Promise.all([migrate(), migrate()]);
    expect([one.res.migrated, two.res.migrated].filter(Boolean)).toHaveLength(1);
    expect((two.all.get('index') as { order: string[] }).order).toEqual(['A']);
    const again = await migrate();
    expect(again.res.migrated).toBe(false);
  });

  it('a read error stops it — it never mistakes an unreadable store for an empty one', async () => {
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A') });
    await expect(migrate({ readRaw: () => Promise.reject(new Error('disk on fire')) })).rejects.toThrow('disk on fire');
    const { openIdbBackend } = await import('@tpg-kit/host-db');
    const backend = (await openIdbBackend(factory))!;
    expect((await backend.read(['meta'])).get('meta')).toBeUndefined();
    backend.close();
  });

  it('leaves the v1 store exactly as it was', async () => {
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
    const before = await readV1();
    await migrate();
    expect(await readV1()).toEqual(before);
  });

  it('a localStorage copy with MORE in it than IndexedDB is kept as "(recovered)"', async () => {
    const richer = v1Ctx('A', {
      rounds: [round('A-r1', 'locked', [msg('a', 'p', 1), msg('b', 'p', 2)], 'x'), round('A-r2', 'active', [], 'y')],
      currentRoundId: 'A-r2',
    });
    LS.set('tpg_host:ctx:A', JSON.stringify(richer));
    LS.set('tpg_host:ctx:Z', JSON.stringify(v1Ctx('Z')));
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
    const { res, all } = await migrate();
    expect(res.recovered.sort()).toEqual(['Ctx A (recovered from local storage)', 'Ctx Z (recovered from local storage)']);
    expect((all.get('index') as { order: string[] }).order).toHaveLength(3);
  });

  it('an old tab that saves AFTER the migration: its changes come back as a copy, once', async () => {
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:ctx:B': v1Ctx('B'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
    await migrate();
    const { recoverLateV1Writes } = await import('./host-migrate');
    const { openIdbBackend } = await import('@tpg-kit/host-db');
    const backend = (await openIdbBackend(factory))!;
    expect(await recoverLateV1Writes(backend)).toEqual([]); // nothing changed yet
    await writeV1({ 'tpg_host:ctx:B': v1Ctx('B', { season: 42 }) }); // an old tab saved B
    expect(await recoverLateV1Writes(backend)).toEqual(['Ctx B (recovered from an older tab)']);
    expect(await recoverLateV1Writes(backend)).toEqual([]); // not again
    const all = await backend.readAll();
    const copy = [...all.entries()].find(([k, v]) => k.startsWith('ctx:') && (v as any).config.name.includes('older tab'))![1] as any;
    expect(copy.config.season).toBe(42);
    expect(copy.config.id).not.toBe('B');
    expect(copy.config.published).toBeUndefined();
    backend.close();
  });

  it('the result is in the stored shape and exports byte-identically through YAML', async () => {
    await writeV1({ 'tpg_host:ctx:A': v1Ctx('A', { season: 1 }), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A', { season: 1 }) });
    const { all } = await migrate();
    const { legacyView, toStored } = await import('./host-model');
    const { contextToYaml, contextFromYaml } = await import('@tpg-kit/scoring');
    const stored = ctxOf(all, 'A')!.config;
    const y1 = contextToYaml(legacyView(stored));
    const back = toStored({ ...contextFromYaml(y1)!, id: 'A' });
    expect(contextToYaml(legacyView(back))).toBe(y1);
  });
});
