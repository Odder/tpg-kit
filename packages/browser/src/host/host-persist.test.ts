import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * Migration + persistence-shape tests. There is no IndexedDB in the node test
 * environment, so the KV layer falls back to localStorage with the SAME key
 * names — which lets these tests inspect exactly what lands where. The module
 * captures globals at import time, so install the mock first, then import.
 */

function installLocalStorage(opts: { failKeys?: string[] } = {}) {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (opts.failKeys?.includes(k)) throw new Error('QuotaExceededError');
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

async function freshModule() {
  vi.resetModules();
  return { ...(await import('./host-persist')), ...(await import('./host-read')) };
}

afterEach(() => {
  delete (globalThis as any).localStorage;
});

/** A minimal legacy competition as the pre-IndexedDB store wrote it. */
function seedLegacy(store: Map<string, string>) {
  const ctx = {
    id: 'ctx-1',
    name: 'Season 3',
    generation: { area: 'land', countryCodes: [], customGeoJson: '', exclusions: [] },
    message: { template: 't', targetLine: 'l', coordPrecision: 5 },
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] }, ties: { mode: 'standard', tolerance: 0, unit: 'km' } },
    rounds: [{ id: 'r1', index: 1, status: 'locked', snapshot: { targets: [], threadMessages: [], teams: [] } }],
    currentRoundId: 'r1',
  };
  store.set('tpg_host_configs', JSON.stringify([ctx]));
  store.set('tpg_host_active_config', 'ctx-1');
  store.set('tpg_host_working', JSON.stringify({ ...ctx }));
  store.set('tpg_host_thread', JSON.stringify([{ id: 'm1', fingerprint: 'f1', entries: [] }]));
  store.set('tpg_host_roster', JSON.stringify(['alice', 'bob']));
  store.set('tpg_host_teams', JSON.stringify([{ id: 't1', name: 'alice', members: ['alice', 'bob'] }]));
  store.set('tpg_host_reviews', JSON.stringify({ f1: { reviewed: true, excluded: false, entries: null, at: 1 } }));
  store.set('tpg_host_viewing', 'r1');
  return ctx;
}

describe('host state migration (legacy localStorage → KV)', () => {
  it('moves everything on first load, deletes the legacy keys, and sets the marker', async () => {
    const store = installLocalStorage();
    seedLegacy(store);
    const m = await freshModule();

    const state = await m.loadHostState();
    expect(state.configs).toHaveLength(1);
    expect(state.configs[0].name).toBe('Season 3');
    expect(state.activeId).toBe('ctx-1');
    expect(state.working.id).toBe('ctx-1');
    expect(state.thread).toHaveLength(1);
    // The flat roster now derives from teams (memberIds → the id-keyed registry).
    const nameOf = (id: string) => state.players.find((p) => p.id === id)?.nickname;
    expect(
      state.teams
        .flatMap((t) => t.memberIds)
        .map(nameOf)
        .sort(),
    ).toEqual(['alice', 'bob']);
    expect(state.reviews.f1?.reviewed).toBe(true);
    expect(state.viewing).toBe('r1');

    // Bulky legacy keys are gone; the data lives under the new keys.
    expect(store.has('tpg_host_configs')).toBe(false);
    expect(store.has('tpg_host_working')).toBe(false);
    expect(store.has('tpg_host_thread')).toBe(false);
    expect(store.get('tpg_host_idb_migrated')).toBe('1');
    expect(store.has('tpg_host:ctx:ctx-1')).toBe(true);
    expect(JSON.parse(store.get('tpg_host:ctx-order')!)).toEqual(['ctx-1']);

    // A second load reads back the same state from the KV keys.
    const again = await m.loadHostState();
    expect(again.configs[0].id).toBe('ctx-1');
    expect(again.activeId).toBe('ctx-1');
    expect(again.thread).toHaveLength(1);
  });

  it('keeps legacy data intact when any migration write fails', async () => {
    const store = installLocalStorage({ failKeys: ['tpg_host:thread'] });
    seedLegacy(store);
    const m = await freshModule();

    const state = await m.loadHostState();
    // The load still works (served from legacy)…
    expect(state.configs[0].id).toBe('ctx-1');
    // …but nothing was deleted and the marker is NOT set, so it retries later.
    expect(store.has('tpg_host_configs')).toBe(true);
    expect(store.has('tpg_host_idb_migrated')).toBe(false);
  });

  it('a fresh browser gets defaults and just marks itself migrated', async () => {
    const store = installLocalStorage();
    const m = await freshModule();
    const state = await m.loadHostState();
    expect(state.configs).toHaveLength(1);
    expect(state.configs[0].name).toBe('Main TPG');
    expect(state.activeId).toBe(state.configs[0].id);
    expect(store.get('tpg_host_idb_migrated')).toBe('1');
    // The seeded default is an onboarding PLACEHOLDER, not the user's TPG.
    expect(state.freshPlaceholderId).toBe(state.configs[0].id);
  });

  it('legacy users are never marked as onboarding placeholders', async () => {
    const store = installLocalStorage();
    seedLegacy(store);
    const m = await freshModule();
    const state = await m.loadHostState();
    expect(state.configs[0].id).toBe('ctx-1');
    expect(state.freshPlaceholderId).toBeNull();
  });
});

describe('round id repair (normalizeConfig) — the corrupt-round-2 bug', () => {
  const round = (id: any, index: number, status = 'locked') => ({
    id,
    index,
    status,
    snapshot: { generation: {}, targets: [], targetMode: 'point', circleRadius: 500, scoring: {}, threadMessages: [], teams: [] },
    outcome: { rows: [], eliminated: [], summary: `r${index}` },
  });
  const withRounds = (m: any, rounds: any[], currentRoundId?: string) =>
    m.normalizeConfig({ ...m.defaultContext('Japan'), id: 'japan', rounds, currentRoundId });

  it('gives duplicate round ids fresh ids so each round is addressable', async () => {
    installLocalStorage();
    const m = await freshModule();
    // Round 2 shares round 3's id — the exact corruption: reviewing r2 would
    // overwrite r3 via `rounds.map(r => r.id === target.id ? … : r)`.
    const n = withRounds(m, [round('a', 1), round('dup', 2), round('dup', 3)], 'dup');
    const ids = n.rounds.map((r: any) => r.id);
    expect(new Set(ids).size).toBe(3); // all unique now
    expect(ids[0]).toBe('a');
    expect(ids[1]).toBe('dup'); // first occurrence keeps it
    expect(ids[2]).not.toBe('dup'); // the collision got a fresh id
    // Each round's own summary stays put — no clobber.
    expect(n.rounds.map((r: any) => r.outcome.summary)).toEqual(['r1', 'r2', 'r3']);
  });

  it('mints ids for empty/missing round ids', async () => {
    installLocalStorage();
    const m = await freshModule();
    const n = withRounds(m, [round('', 1), round(undefined, 2), round(null, 3)]);
    const ids = n.rounds.map((r: any) => r.id);
    expect(ids.every((x: string) => typeof x === 'string' && x.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(3);
  });

  it('repoints currentRoundId when it was ambiguous, to the active round', async () => {
    installLocalStorage();
    const m = await freshModule();
    // currentRoundId 'dup' matched two rounds → resolve to the last unlocked one.
    const n = withRounds(m, [round('dup', 1), round('dup', 2), round('x', 3, 'active')], 'dup');
    expect(n.rounds.filter((r: any) => r.id === n.currentRoundId)).toHaveLength(1);
    expect(n.currentRoundId).toBe('x'); // the active round
  });

  it('leaves a healthy timeline untouched and is idempotent', async () => {
    installLocalStorage();
    const m = await freshModule();
    const once = withRounds(m, [round('r1', 1), round('r2', 2), round('r3', 3, 'active')], 'r3');
    expect(once.rounds.map((r: any) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(once.currentRoundId).toBe('r3');
    const twice = m.normalizeConfig(once);
    expect(twice.rounds!.map((r: any) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(twice.currentRoundId).toBe('r3');
  });
});

describe('generator library migration (normalizeConfig)', () => {
  it('wraps a pre-library config as one generator with a STABLE id', async () => {
    installLocalStorage();
    const m = await freshModule();
    const legacy: any = { ...m.defaultContext('Old'), id: 'old' };
    delete legacy.generators;
    delete legacy.selectedGeneratorId;

    const once = m.normalizeConfig(legacy);
    expect(once.generators).toHaveLength(1);
    expect(once.generators![0].id).toBe('legacy');
    expect(once.generators![0].settings).toEqual(legacy.generation);
    expect(once.selectedGeneratorId).toBe('legacy');
    // Re-normalizing before the first persist must mint the SAME id, so
    // follower tabs and round generatorId tags can't drift.
    expect(m.normalizeConfig({ ...legacy }).generators![0].id).toBe('legacy');
  });

  it('the generation buffer wins over the selected entry copy', async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = m.defaultContext('X');
    ctx.generation = { ...ctx.generation, targetCount: 7 };
    const n = m.normalizeConfig(ctx);
    expect(n.generators!.find((g) => g.id === n.selectedGeneratorId)!.settings.targetCount).toBe(7);
    // Unselected entries are left alone.
    expect(n.generators).toHaveLength(1);
  });

  it('falls back to the first generator when selectedGeneratorId dangles', async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = m.defaultContext('X');
    ctx.selectedGeneratorId = 'gone';
    const n = m.normalizeConfig(ctx);
    expect(n.selectedGeneratorId).toBe(n.generators![0].id);
  });

  it('migrates legacy-loaded contexts during loadHostState', async () => {
    const store = installLocalStorage();
    seedLegacy(store);
    const m = await freshModule();
    const state = await m.loadHostState();
    expect(state.configs[0].generators).toHaveLength(1);
    expect(state.configs[0].selectedGeneratorId).toBe('legacy');
    expect(state.working.generators).toHaveLength(1);
  });
});

describe('round timeline normalization (normalizeConfig)', () => {
  const snap = { targets: [], threadMessages: [], teams: [] } as any;
  const round = (over: Record<string, unknown>) => ({ id: 'r', index: 1, status: 'active', snapshot: snap, ...over });

  it('collapses legacy planned rounds into active and roundEnd into endTime', async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = {
      ...m.defaultContext('X'),
      rounds: [
        round({ id: 'r1', index: 1, status: 'locked' }),
        round({ id: 'r2', index: 2 }),
        round({ id: 'r3', index: 5, status: 'planned', roundEnd: '2030-06-01T18:00' }),
      ] as any,
      currentRoundId: 'r2',
    };
    const n = m.normalizeConfig(ctx);
    const r3 = n.rounds!.find((r) => r.id === 'r3')!;
    expect(r3.status).toBe('active');
    expect(r3.endTime).toBe('2030-06-01T18:00');
    expect((r3 as any).roundEnd).toBeUndefined();
    // Unlocked rounds follow their timeline position: 1 (locked), 2, 3.
    expect(n.rounds!.map((r) => r.index)).toEqual([1, 2, 3]);
  });

  it('locked rounds keep their stored number; unlocked continue from it', async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = {
      ...m.defaultContext('X'),
      rounds: [
        round({ id: 'a', index: 3, status: 'locked' }), // e.g. rounds 1–2 were deleted history
        round({ id: 'b', index: 9 }),
      ] as any,
      currentRoundId: 'b',
    };
    const n = m.normalizeConfig(ctx);
    expect(n.rounds!.map((r) => r.index)).toEqual([3, 4]);
  });

  it('starts numbering at firstRoundNumber (a season continuing a community count)', async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = {
      ...m.defaultContext('X'),
      firstRoundNumber: 326,
      rounds: [round({ id: 'a', index: 1 }), round({ id: 'b', index: 2 })] as any,
      currentRoundId: 'a',
    };
    const n = m.normalizeConfig(ctx);
    expect(n.rounds!.map((r) => r.index)).toEqual([326, 327]);
    // A garbage value falls back to 1.
    const bad = m.normalizeConfig({ ...ctx, firstRoundNumber: -5 } as any);
    expect(bad.rounds!.map((r) => r.index)).toEqual([1, 2]);
  });

  it("migrates message.roundEnd into the current round's endTime", async () => {
    installLocalStorage();
    const m = await freshModule();
    const ctx = {
      ...m.defaultContext('X'),
      rounds: [round({ id: 'cur', index: 1 })] as any,
      currentRoundId: 'cur',
    };
    ctx.message = { ...ctx.message, roundEnd: '2030-01-02T12:00' };
    const n = m.normalizeConfig(ctx);
    expect(n.rounds![0].endTime).toBe('2030-01-02T12:00');
    // The legacy mirror stays for older builds reading exported YAML.
    expect(n.message.roundEnd).toBe('2030-01-02T12:00');
  });
});

describe('readKvState assembly', () => {
  it('orders contexts by the order record and appends orphaned records', async () => {
    installLocalStorage();
    const m = await freshModule();
    const mk = (id: string) => ({
      ...m.defaultContext(id),
      id,
      name: id,
    });
    await m.writeKvState({
      ...(await m.loadHostState()),
      configs: [mk('a'), mk('b')],
      activeId: 'a',
    });
    // Simulate an orphan: a context record that fell out of the order key.
    const { kvSet } = await import('../storage/kv');
    await kvSet('tpg_host:ctx:orphan', mk('orphan'));

    const state = await m.readKvState();
    expect(state.configs.map((c) => c.id)).toEqual(['a', 'b', 'orphan']);
  });

  it('falls back to the active context when the working blob is for another context', async () => {
    installLocalStorage();
    const m = await freshModule();
    const base = await m.loadHostState();
    const a = { ...m.defaultContext('A'), id: 'a' };
    const b = { ...m.defaultContext('B'), id: 'b' };
    await m.writeKvState({
      ...base,
      configs: [a, b],
      activeId: 'a',
      working: { ...b }, // stale blob from a tab that was editing 'b'
    });
    const state = await m.readKvState();
    expect(state.working.id).toBe('a');
    expect(state.liveMismatch).toBe(true);
  });

  /**
   * The workspace records (thread, teams, round targets, export format) carry
   * no context id — they describe whatever `working` described. Rejecting the
   * working blob but keeping them would fold one competition's submissions and
   * roster into another on the very next save.
   */
  it('rejects the whole live workspace, not just working, on a context mismatch', async () => {
    installLocalStorage();
    const m = await freshModule();
    const base = await m.loadHostState();
    const a = {
      ...m.defaultContext('A'),
      id: 'a',
      teams: [{ id: 't-a', name: 'A team', memberIds: ['p-a'] }],
      threadMessages: [],
      exportFormat: { ...base.exportFormat, header: 'A header' },
    };
    const b = { ...m.defaultContext('B'), id: 'b' };
    await m.writeKvState({
      ...base,
      configs: [a, b],
      activeId: 'a',
      // Everything below belongs to 'b' — the other tab's workspace.
      working: { ...b },
      teams: [{ id: 't-b', name: 'B team', memberIds: ['p-b'] }],
      thread: [{ id: 'msg-b', author: 'someone', entries: [], fingerprint: 'fp-b' }] as never,
      roundTargets: [{ coord: { lat: 1, lng: 2 } }] as never,
      exportFormat: { ...base.exportFormat, header: 'B header' },
    });

    const state = await m.readKvState();
    expect(state.liveMismatch).toBe(true);
    // B's workspace is gone; A's own saved copies take its place.
    expect(state.teams.map((t) => t.id)).toEqual(['t-a']);
    expect(state.thread).toEqual([]);
    expect(state.roundTargets).toEqual([]);
    expect(state.exportFormat.header).toBe('A header');
    expect(state.viewing).toBeNull();
  });

  it('keeps the live workspace when working matches the active context', async () => {
    installLocalStorage();
    const m = await freshModule();
    const base = await m.loadHostState();
    const a = { ...m.defaultContext('A'), id: 'a' };
    await m.writeKvState({
      ...base,
      configs: [a],
      activeId: 'a',
      working: { ...a },
      teams: [{ id: 't-live', name: 'Live', memberIds: ['p-1'] }],
      exportFormat: { ...base.exportFormat, header: 'Live header' },
    });

    const state = await m.readKvState();
    expect(state.liveMismatch).toBe(false);
    expect(state.teams.map((t) => t.id)).toEqual(['t-live']);
    expect(state.exportFormat.header).toBe('Live header');
  });
});
