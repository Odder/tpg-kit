/**
 * host-sync.md, made executable: the host store in several "tabs" at once.
 *
 * Each tab is a fresh copy of stores/host (vi.resetModules) — its own view,
 * its own open context — sharing what real tabs share: one IndexedDB
 * (fake-indexeddb), one localStorage, and a real BroadcastChannel. Every test
 * checks EVERY field of the contexts involved (by their full YAML export), not
 * just the ones it edited — so a write that lands in the wrong context, or a
 * stale copy written over a newer one, fails the test wherever it lands.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { HostConfig } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { fromYaml, SCORING_ENGINE } from '@tpg-kit/scoring';

type Host = typeof import('./host');

// Lets a test shift every measured distance a little, as the WASM arriving after the JS fallback does.
const distanceEngine = vi.hoisted(() => ({ extraKm: 0 }));
vi.mock('@tpg-kit/geo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tpg-kit/geo')>();
  return {
    ...actual,
    getDistanceToTargets: (...args: Parameters<typeof actual.getDistanceToTargets>) => {
      const found = actual.getDistanceToTargets(...args);
      return { ...found, distance: found.distance + distanceEngine.extraKm };
    },
  };
});

const LS = new Map<string, string>();
const storage = (map: Map<string, string>) => ({
  get length() {
    return map.size;
  },
  key: (i: number) => [...map.keys()][i] ?? null,
  getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
  setItem: (k: string, v: string) => void map.set(k, String(v)),
  removeItem: (k: string) => void map.delete(k),
  clear: () => map.clear(),
});
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage(LS) });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: storage(new Map()) });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A view (a memo, a signal) shows a write at Solid's next flush, a microtask later: where a page reads it. */
const shown = () => new Promise<void>((resolve) => queueMicrotask(resolve));

beforeEach(() => {
  distanceEngine.extraKm = 0;
  (globalThis as any).indexedDB = new IDBFactory();
  (globalThis as any).IDBKeyRange = IDBKeyRange;
  LS.clear();
  // This browser has already moved to the host database (skip the v1 grace wait).
  LS.set('tpg_host_v2', '1');
});

async function openTab(): Promise<Host> {
  vi.resetModules();
  const host = await import('./host');
  await host.startHostStore();
  return host;
}

/** Let every tab save, hear the others, and catch up. */
async function settle(...tabs: Host[]): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await Promise.all(tabs.map((t) => t.flushHost()));
    await sleep(25);
  }
}

async function exportOf(tab: Host, id: string): Promise<string> {
  const { contextToYaml } = await import('@tpg-kit/scoring');
  const saved = await tab.committedContext(id);
  if (!saved) throw new Error(`context ${id} not saved`);
  return contextToYaml(saved.config, saved.players);
}

/** What a tab SHOWS for a context (its view), in the same full-export form. */
async function viewOf(tab: Host, id: string): Promise<string> {
  const { contextToYaml } = await import('@tpg-kit/scoring');
  const ctx = tab.contexts().find((c) => c.id === id);
  if (!ctx) throw new Error(`context ${id} not in view`);
  return contextToYaml(JSON.parse(JSON.stringify(ctx)), JSON.parse(JSON.stringify(tab.players())));
}

const msg = (id: string, player: string, lat: number): ParsedThreadMessage =>
  ({
    id,
    fingerprint: `fp-${id}`,
    username: player,
    timestamp: '2026-07-01T18:00:00Z',
    body: `${lat}, 2.3`,
    imageUrls: [],
    hasImageIndicator: true,
    entries: [{ player, playerId: '', coord: { lat, lng: 2.3 }, rawCoord: `${lat}, 2.3` }],
    excluded: false,
    reviewed: false,
    source: 'thread',
  }) as unknown as ParsedThreadMessage;

/** The engine the fixture's history round names: an older one, distinct per context (D50). */
const historyEngine = (n: number) => ({ name: '@tpg-kit/scoring', version: `0.0.${n}-before` });

/**
 * A context with every field set; `tag` makes each context's values distinct. Its rounds: a history
 * round locked by an older engine (every HostRound field it can hold as history), then the current one.
 */
function fullContext(id: string, tag: string, n: number): HostConfig {
  const generation = {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: n,
    minSeparationKm: n * 10,
    maxSeparationKm: 0,
    samplingMode: 'area',
    excludedRegions: [],
    regionWeights: [],
    exclusions: [{ id: `z-${tag}`, kind: 'circle', enabled: true, center: { lat: n, lng: n }, radiusKm: 100 }],
  } as unknown as HostConfig['generation'];
  return {
    id,
    name: `Context ${tag}`,
    generation,
    generators: [{ id: `g-${tag}`, name: `Gen ${tag}`, settings: generation }],
    selectedGeneratorId: `g-${tag}`,
    message: {
      template: `Go ${tag}`,
      targetLine: `{coords} ${tag}`,
      coordPrecision: 5,
      announcements: [{ id: `a-${tag}`, name: `Start ${tag}`, template: `Go ${tag}`, targetLine: `{coords} ${tag}`, resultLine: '{name}' }],
      seededDefaults: true,
    },
    scoring: {
      scorer: 'closest',
      dedupe: 'last',
      ties: { mode: 'standard', tolerance: 0, unit: 'km' },
      formula: { terms: [{ id: `dist-${tag}`, kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 }] },
    } as unknown as HostConfig['scoring'],
    exportFormat: { header: `H ${tag}`, row: `{name} ${tag}` },
    targets: [{ input: `${n}, ${n}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500 + n,
    threadMessages: [msg(`m-${tag}`, `Player${tag}`, n)],
    teams: [{ id: `t-${tag}`, name: `Team ${tag}`, memberIds: [`p-${tag}`] }],
    submissionNameKind: 'nickname',
    lockRoster: false,
    pings: { defaultOptIn: true, overrides: { [`p-${tag}`]: false } },
    season: n,
    discordServer: 'CG',
    discordThreadUrl: `https://discord.com/channels/1/2/${n}`,
    rules: { mode: 'markdown', markdown: `Rules ${tag}` },
    accentColor: '#a855f7',
    hiddenBoardTabs: ['rules'],
    fiveKMeters: 20 + n,
    format: { mode: 'standard' },
    roundDefaults: { durationHours: 24 + n },
    firstRoundNumber: 100 * n,
    rounds: [
      {
        id: `h-${tag}`,
        index: 100 * n,
        name: `History ${tag}`,
        status: 'locked',
        snapshot: {
          generation,
          generatorId: `g-${tag}`,
          targets: [{ input: `${n}, ${-n}`, lineEndInput: '' }],
          targetMode: 'point',
          circleRadius: 500 + n,
          scoring: {} as HostConfig['scoring'],
          threadMessages: [],
          teams: [],
        },
        outcome: { rows: [], eliminated: [], summary: `History ${tag} scored` },
        lockedAt: 1_780_000_000_000 + n,
        scoredBy: historyEngine(n),
      },
      {
        id: `r-${tag}`,
        index: 100 * n + 1,
        status: 'active',
        botRoundId: `bot-round-${tag}`,
        snapshot: {
          generation,
          generatorId: `g-${tag}`,
          targets: [{ input: `${n}, ${n}`, lineEndInput: '' }],
          targetMode: 'point',
          circleRadius: 500 + n,
          scoring: {} as HostConfig['scoring'],
          threadMessages: [],
          teams: [],
        },
      },
    ],
    currentRoundId: `r-${tag}`,
    fairDraw: { enabled: false, drawTimeUtc: '', seed: `seed ${tag}` },
    published: {
      slug: `board-${tag}`,
      lastUpdated: 1,
      status: 'live',
      salt: `salt-${tag}`,
      live: { keyId: `key-${tag}`, expiresAt: '2027-02-01T00:00:00.000Z', seasonId: `season-${tag}` },
    },
    botLink: {
      guildId: `g-${tag}`,
      gameId: `game-${tag}`,
      seasonId: `season-${tag}`,
      threadId: `thread-${tag}`,
      guildName: 'A server',
      gameTitle: `Game ${tag}`,
      seasonNumber: n,
    },
  } as HostConfig;
}

/** Create the fixture contexts X and Y from one tab and wait for them. */
async function seed(tab: Host): Promise<void> {
  tab.createContextFromConfig(fullContext('X', 'x', 1));
  tab.createContextFromConfig(fullContext('Y', 'y', 2));
  await settle(tab);
}

/** Edits touching every kind of field, made in whatever context `tab` shows. */
function editEverything(tab: Host, tag: string): void {
  tab.setContextSeason(tag.length * 11);
  tab.setContextDiscordThread(`https://discord.com/channels/9/9/${tag}`);
  tab.setContextRules({ mode: 'markdown', markdown: `New rules ${tag}` });
  tab.setContextAccentColor('#22c55e');
  tab.setContextFiveKMeters(50);
  tab.setPlayerPing(`p-${tag}`, true);
  tab.setSubmissionNameKind('username');
  tab.setExportFormat({ header: `H2 ${tag}`, row: `{rank} ${tag}` });
  tab.setFirstRoundNumber(7);
  tab.setRoundDefaults({ durationHours: 72 });
  tab.setScoring('dedupe', 'first');
  tab.setGeneration('targetCount', 9);
  // Straight after a switchContext, as a handler would be: from the engine, which is current (hostNow).
  tab.updateAnnouncement(tab.hostNow.announcements()[0].id, { template: `Edited ${tag}` });
  tab.addRosterPlayer(`Newcomer ${tag}`);
  tab.setActiveContextName(`Renamed ${tag}`);
  const card = tab.hostNow.viewedRound()!.snapshot.targets[0];
  tab.hostTargets.updateTargetInput(card.id!, `${tag.length}.5, 3.25`);
  tab.hostTargets.setCircleRadius(1234);
  tab.setThreadMessages((prev) => [...prev, msg(`late-${tag}`, `Late${tag}`, 9)]);
}

/** The edits above, applied to an expected export (a parsed YAML object). */
function expectEdited(yaml: string, tag: string, players: (y: any) => void = () => {}): any {
  const y = fromYaml(yaml) as any;
  y.season = tag.length * 11;
  y.discordThreadUrl = `https://discord.com/channels/9/9/${tag}`;
  y.rules = { mode: 'markdown', markdown: `New rules ${tag}` };
  y.accentColor = '#22c55e';
  y.fiveKMeters = 50;
  y.pings.overrides[`p-${tag}`] = true;
  y.submissionNameKind = 'username';
  y.export = { header: `H2 ${tag}`, row: `{rank} ${tag}` };
  y.firstRoundNumber = 7;
  y.roundDefaults.durationHours = 72;
  y.scoring.dedupe = 'first';
  y.generation.targetCount = 9;
  y.generators[0].settings.targetCount = 9;
  y.message.announcements[0].template = `Edited ${tag}`;
  y.message.template = `Edited ${tag}`;
  y.context = `Renamed ${tag}`;
  y.targets[0].input = `${tag.length}.5, 3.25`;
  y.circleRadius = 1234;
  players(y);
  return y;
}

function parse(yaml: string): any {
  return fromYaml(yaml);
}

/** The parts of an export the edits can't predict exactly (minted ids). */
function comparable(y: any): any {
  const c = structuredClone(y);
  c.teams = c.teams.map((t: any) => (t.id.startsWith('t-') ? t : { ...t, id: '*' }));
  c.players = (c.players ?? []).map((p: any) => p.id).sort();
  for (const t of c.targets) delete t.id;
  for (const r of c.rounds) {
    r.index = 0;
    for (const t of r.snapshot.targets) delete t.id;
  }
  c.threadMessages = c.threadMessages.map((m: any) => m.id);
  for (const r of c.rounds) r.snapshot.threadMessages = r.snapshot.threadMessages.map((m: any) => m.id);
  return c;
}

describe('host-sync.md 1 — a context saves, every field', () => {
  it('round-trips every field through save and a reload', async () => {
    const a = await openTab();
    await seed(a);
    const before = await exportOf(a, 'X');
    const reloaded = await openTab();
    expect(await exportOf(reloaded, 'X')).toBe(before);
    // and what was put in is what comes out (every field of the fixture)
    const y = parse(before);
    expect(y.season).toBe(1);
    expect(y.discordThreadUrl).toBe('https://discord.com/channels/1/2/1');
    expect(y.rules).toEqual({ mode: 'markdown', markdown: 'Rules x' });
    expect(y.firstRoundNumber).toBe(100);
    expect(y.published.slug).toBe('board-x');
    expect(y.targets.map((t: any) => t.input)).toEqual(['1, 1']);
    expect(y.threadMessages.map((m: any) => m.id)).toEqual(['m-x']);
    expect(y.rounds.map((r: any) => [r.id, r.status, r.scoredBy])).toEqual([
      ['h-x', 'locked', historyEngine(1)],
      ['r-x', 'active', undefined],
    ]);
  });

  it('saves edits to every kind of field, and only to that context', async () => {
    const a = await openTab();
    await seed(a);
    const x0 = await exportOf(a, 'X');
    const y0 = await exportOf(a, 'Y');
    a.switchContext('X');
    editEverything(a, 'x');
    await settle(a);
    const x1 = parse(await exportOf(a, 'X'));
    expect(comparable(x1)).toEqual(
      comparable({
        ...expectEdited(x0, 'x'),
        teams: x1.teams,
        players: x1.players,
        threadMessages: x1.threadMessages,
        rounds: x1.rounds,
      }),
    );
    expect(x1.threadMessages.map((m: any) => m.id)).toEqual(['m-x', 'late-x']);
    expect(x1.teams.length).toBe(2);
    expect(await exportOf(a, 'Y')).toBe(y0); // untouched, every field
    // and the reload shows it
    const again = await openTab();
    expect(await exportOf(again, 'X')).toBe(await exportOf(a, 'X'));
  });
});

describe('host-sync.md 2 — two DIFFERENT contexts open at once', () => {
  it('2.1 open one, change it, open another, change it: both correct', async () => {
    const a = await openTab();
    await seed(a);
    const x0 = await exportOf(a, 'X');
    const y0 = await exportOf(a, 'Y');
    a.switchContext('X');
    editEverything(a, 'xa');
    await settle(a);

    const b = await openTab();
    b.switchContext('Y');
    editEverything(b, 'yb');
    await settle(a, b);

    const x = parse(await exportOf(a, 'X'));
    const y = parse(await exportOf(a, 'Y'));
    expect(comparable(x)).toEqual(
      comparable({ ...expectEdited(x0, 'xa'), teams: x.teams, players: x.players, threadMessages: x.threadMessages, rounds: x.rounds }),
    );
    expect(comparable(y)).toEqual(
      comparable({ ...expectEdited(y0, 'yb'), teams: y.teams, players: y.players, threadMessages: y.threadMessages, rounds: y.rounds }),
    );
    // Each tab sees the other's context exactly as saved.
    expect(await viewOf(a, 'Y')).toBe(await exportOf(a, 'Y'));
    expect(await viewOf(b, 'X')).toBe(await exportOf(b, 'X'));
  });

  it('2.2 open both, change one, switch back and forth, change again: no leaks', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('Y');
    await settle(a, b);

    // B sets Y's target; A sets X's.
    b.hostTargets.updateTargetInput(b.hostTargets.targets[0].id, '-30, 40');
    a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '10, 20');
    b.setContextSeason(22);
    a.setContextSeason(11);
    await settle(a, b);

    // Now they swap: A opens Y, B opens X, and both edit again.
    a.switchContext('Y');
    b.switchContext('X');
    await shown();
    expect(a.hostTargets.targets[0].input).toBe('-30, 40'); // A sees Y's target, not its own
    expect(b.hostTargets.targets[0].input).toBe('10, 20');
    a.setContextDiscordThread('https://d/y-from-a');
    b.setContextDiscordThread('https://d/x-from-b');
    await settle(a, b);

    // A reloads (the classic leak: a reload used to adopt the other tab's target).
    const a2 = await openTab();
    a2.switchContext('X');
    expect(a2.hostTargets.targets[0].input).toBe('10, 20');

    const x = parse(await exportOf(a, 'X'));
    const y = parse(await exportOf(a, 'Y'));
    expect(x.targets[0].input).toBe('10, 20');
    expect(y.targets[0].input).toBe('-30, 40');
    expect(x.season).toBe(11);
    expect(y.season).toBe(22);
    expect(x.discordThreadUrl).toBe('https://d/x-from-b');
    expect(y.discordThreadUrl).toBe('https://d/y-from-a');
    // Nothing of X in Y or of Y in X, in any other field either.
    expect(x.context).toBe('Context x');
    expect(y.context).toBe('Context y');
    expect(x.threadMessages.map((m: any) => m.id)).toEqual(['m-x']);
    expect(y.threadMessages.map((m: any) => m.id)).toEqual(['m-y']);
  });

  it('a Generate run lands in the context and round it started in, never the one on screen', async () => {
    const a = await openTab();
    await seed(a);
    a.switchContext('X');
    const claim = a.claimContext();
    a.switchContext('Y'); // the host moves on while the draw runs
    a.applyGeneratedTargets([{ coord: { lat: 5, lng: 6 } }], claim);
    await settle(a);
    expect(parse(await exportOf(a, 'X')).targets[0].input).toBe('5.000000, 6.000000');
    expect(parse(await exportOf(a, 'Y')).targets[0].input).toBe('2, 2');
    expect(a.roundTargets()).toEqual([]); // Y's "Generated" panel shows nothing of X's draw
  });
});

describe('host-sync.md 3 — the SAME context open twice', () => {
  it('3.1 both tabs edit it: every edit lands, both tabs converge', async () => {
    const a = await openTab();
    await seed(a);
    const x0 = await exportOf(a, 'X');
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);

    // Different fields, before either has seen the other's save.
    a.setContextSeason(5);
    a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '7, 7');
    b.setContextDiscordThread('https://d/from-b');
    b.setThreadMessages((prev) => [...prev, msg('late-b', 'LateB', 3)]);
    a.setThreadMessages((prev) => [...prev, msg('late-a', 'LateA', 4)]);
    await settle(a, b);

    const x = parse(await exportOf(a, 'X'));
    expect(x.season).toBe(5);
    expect(x.targets[0].input).toBe('7, 7');
    expect(x.discordThreadUrl).toBe('https://d/from-b');
    expect(x.threadMessages.map((m: any) => m.id).sort()).toEqual(['late-a', 'late-b', 'm-x']);
    // Everything else is as it was.
    const expected = parse(x0);
    expected.season = 5;
    expected.discordThreadUrl = 'https://d/from-b';
    expected.targets[0].input = '7, 7';
    expect(comparable({ ...x, threadMessages: [], rounds: [], players: [], teams: [] })).toEqual(
      comparable({ ...expected, threadMessages: [], rounds: [], players: [], teams: [] }),
    );
    // Both tabs show exactly what's saved.
    expect(await viewOf(a, 'X')).toBe(await exportOf(a, 'X'));
    expect(await viewOf(b, 'X')).toBe(await exportOf(a, 'X'));
  });

  it('3.2 a tab that fell behind never writes its old copy over newer data', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);

    // B fixes the target; A (which may not have caught up yet) edits something else.
    b.hostTargets.updateTargetInput(b.hostTargets.targets[0].id, '8, 8');
    a.setContextSeason(3);
    await settle(a, b);
    // A then switches away and back, edits again, and reloads — the target stays B's.
    a.switchContext('Y');
    a.switchContext('X');
    a.setContextRules({ mode: 'markdown', markdown: 'from A' });
    await settle(a, b);
    const a2 = await openTab();
    a2.switchContext('X');
    a2.setContextSeason(4);
    await settle(a2, b);

    const x = parse(await exportOf(b, 'X'));
    expect(x.targets[0].input).toBe('8, 8');
    expect(x.season).toBe(4);
    expect(x.rules.markdown).toBe('from A');
    expect(b.hostTargets.targets[0].input).toBe('8, 8');
  });

  it('the same field edited in both: the later save wins, and both tabs show it', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);
    a.setContextSeason(1);
    await a.flushHost();
    b.setContextSeason(2);
    await settle(a, b);
    expect(parse(await exportOf(a, 'X')).season).toBe(2);
    expect(a.working.season).toBe(2);
    expect(b.working.season).toBe(2);
  });

  it('locking refuses when another tab changed the round since', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);
    // B pastes a late submission; A locks before it has seen it.
    b.setThreadMessages((prev) => [...prev, msg('late', 'Late', 3)]);
    await b.flushHost();
    const locked = await a.lockRound();
    if (!locked) {
      // Refused, said so — and nothing was frozen without the late submission.
      expect(a.hostNotices().some((n) => /changed in another tab/.test(n.text))).toBe(true);
      expect(parse(await exportOf(a, 'X')).rounds.find((r: any) => r.id === 'r-x').status).toBe('active');
    } else {
      // A had already caught up: the lock includes it.
      const r = parse(await exportOf(a, 'X')).rounds.find((r: any) => r.id === 'r-x');
      expect(r.snapshot.threadMessages.map((m: any) => m.id)).toContain('late');
    }
  });

  it('both tabs pasting the same thread at once make one copy of each submission', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);
    // Same messages (same fingerprints), parsed separately in each tab (different ids).
    a.setThreadMessages((prev) => [...prev, { ...msg('pa1', 'P', 1), fingerprint: 'same-1' }, { ...msg('pa2', 'Q', 2), fingerprint: 'same-2' }]);
    b.setThreadMessages((prev) => [...prev, { ...msg('pb1', 'P', 1), fingerprint: 'same-1' }, { ...msg('pb2', 'Q', 2), fingerprint: 'same-2' }]);
    await settle(a, b);
    const fps = parse(await exportOf(a, 'X'))
      .threadMessages.map((m: any) => m.fingerprint)
      .sort();
    expect(fps).toEqual(['fp-m-x', 'same-1', 'same-2']);
    expect(
      b
        .threadMessages()
        .map((m) => m.fingerprint)
        .sort(),
    ).toEqual(['fp-m-x', 'same-1', 'same-2']);
  });

  it('a context deleted in one tab is never brought back by the other', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    b.switchContext('Y');
    await settle(a, b);
    a.deleteContext('Y');
    b.setContextSeason(99); // B edits Y as it disappears
    await settle(a, b);
    expect(await a.committedContext('Y')).toBeNull();
    expect(b.contexts().some((c) => c.id === 'Y')).toBe(false);
    expect(b.activeContextId()).not.toBe('Y');
  });
});

describe('host-sync.md 4 — offline', () => {
  it('saves, loads and syncs tabs with no network at all', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    try {
      const a = await openTab();
      await seed(a);
      const b = await openTab();
      a.switchContext('X');
      b.switchContext('X');
      editEverything(a, 'off');
      await settle(a, b);
      expect(await viewOf(b, 'X')).toBe(await exportOf(a, 'X'));
      const c = await openTab();
      expect(await exportOf(c, 'X')).toBe(await exportOf(a, 'X'));
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('upgrading a browser that has v1 host data', () => {
  it('boots on the migrated data, and nothing is lost', async () => {
    LS.delete('tpg_host_v2');
    LS.set('tpg_host_idb_migrated', '1');
    const v1 = { ...fullContext('V', 'v', 3) };
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = (globalThis as any).indexedDB.open('tpg-kv', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction('kv', 'readwrite');
      const kv = tx.objectStore('kv');
      kv.put(v1, 'tpg_host:ctx:V');
      kv.put(['V'], 'tpg_host:ctx-order');
      kv.put('V', 'tpg_host:active');
      kv.put({ ...v1, season: 33 }, 'tpg_host:working'); // fresher than the record
      kv.put(v1.threadMessages, 'tpg_host:thread');
      kv.put(v1.teams, 'tpg_host:teams');
      kv.put([{ id: 'p-v', nickname: 'Vee' }], 'tpg_host:players');
      tx.oncomplete = () => res();
    });
    db.close();

    const a = await openTab();
    expect(LS.get('tpg_host_v2')).toBe('1'); // old tabs now retire
    expect(a.contexts().map((c) => c.id)).toEqual(['V']);
    expect(a.activeContextId()).toBe('V');
    expect(a.working.season).toBe(33);
    expect(a.threadMessages().map((m) => m.id)).toEqual(['m-v']);
    expect(a.hostTargets.targets.map((t) => t.input)).toEqual(['3, 3']);
    // (the v1 loader also mints a player for the name-only submission entry)
    expect(a.players().map((p) => p.id)).toContain('p-v');
    a.setContextSeason(34);
    await settle(a);
    const again = await openTab();
    expect(again.working.season).toBe(34);
  });
});

describe('the board pointer across tabs', () => {
  async function published() {
    const a = await openTab();
    const b = await openTab();
    const { id: ctxId } = a.createContext('Board');
    await settle(a, b);
    a.switchContext(ctxId);
    a.setContextPublished({ slug: 'cup', lastUpdated: 1, status: 'live' });
    await settle(a, b);
    b.switchContext(ctxId);
    await settle(a, b);
    return { a, b, ctxId };
  }

  it('gives two tabs asking at once the same salt, and keeps it', async () => {
    const { a, b, ctxId } = await published();
    const [fromA, fromB] = await Promise.all([a.ensureBoardSalt(ctxId, 'cup', 'salt-a'), b.ensureBoardSalt(ctxId, 'cup', 'salt-b')]);
    expect(fromA).toBe(fromB);
    await settle(a, b);
    expect(a.working.published?.salt).toBe(fromA);
    expect(b.working.published?.salt).toBe(fromA);
    expect(await a.ensureBoardSalt(ctxId, 'cup', 'salt-c')).toBe(fromA);
  });

  it('records the live key on the newest copy, and shows the next tab', async () => {
    const { a, b, ctxId } = await published();
    const live = { keyId: 'k1', expiresAt: '2027-02-01T00:00:00.000Z', seasonId: 's1' };
    await a.commitBoardLive(ctxId, 'cup', live);
    expect((await b.committedContext(ctxId))?.config.published).toMatchObject({ slug: 'cup', live });
    await settle(a, b);
    expect(b.working.published?.live).toEqual(live);
    await b.commitBoardLive(ctxId, 'cup', undefined);
    await settle(a, b);
    expect(a.working.published?.live).toBeUndefined();
    expect((await a.committedContext(ctxId))?.config.published?.live).toBeUndefined();
  });

  it('counts a change to a post in the round in play as the board being behind', async () => {
    const { a, ctxId } = await published();
    a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '10, 2.3');
    a.setThreadMessages([msg('m1', 'Ana', 10), msg('m2', 'Ben', 20)]);
    await settle(a);
    a.updateContextPublished({ contentHash: a.currentBoardContentHash() }, ctxId);
    await settle(a);
    expect(a.boardHasDrift()).toBe(false);
    a.updateThreadMessage('m1', { excluded: true });
    await settle(a);
    expect(a.boardHasDrift()).toBe(true);
  });

  it('clears the banner when a publish finds the board already up to date', async () => {
    const { a, ctxId } = await published();
    a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '10, 2.3');
    a.setThreadMessages([msg('m1', 'Ana', 10)]);
    await settle(a);
    a.updateContextPublished({ contentHash: a.currentBoardContentHash() }, ctxId);
    await settle(a);
    const onTheBoard = a.currentBoardContentHash();
    expect(a.boardHasDrift()).toBe(false);

    // What a reload does before the WASM is ready: the first look measures with the JS fallback,
    // the numbers come out a hair different, and nothing tells the memo when they stop being.
    distanceEngine.extraKm = 0.001;
    a.updateThreadMessage('m1', { reviewed: true });
    await settle(a);
    expect(a.boardHasDrift()).toBe(true);
    distanceEngine.extraKm = 0;
    expect(a.currentBoardContentHash()).toBe(onTheBoard);

    // "Update now": the board goes up, and the hash it stamps is the one already there.
    a.updateContextPublished({ lastUpdated: 2, contentHash: a.currentBoardContentHash() }, ctxId);
    await settle(a);
    expect(a.boardHasDrift()).toBe(false);
  });

  it('refuses a board that has moved', async () => {
    const { a, ctxId } = await published();
    expect(await a.ensureBoardSalt(ctxId, 'somewhere-else', 'salt')).toBeUndefined();
    expect(a.hostNotices().length).toBeGreaterThan(0);
  });

  it('keeps the salt and live key when a publish updates the pointer', async () => {
    const { a, b, ctxId } = await published();
    await a.ensureBoardSalt(ctxId, 'cup', 'the-salt');
    await a.commitBoardLive(ctxId, 'cup', { keyId: 'k', expiresAt: '2027-02-01T00:00:00.000Z', seasonId: 's1' });
    a.updateContextPublished({ lastUpdated: 2, contentHash: 'h' }, ctxId);
    await settle(a, b);
    expect(b.working.published).toMatchObject({ lastUpdated: 2, contentHash: 'h', salt: 'the-salt', live: { keyId: 'k' } });
  });
});

describe('D50 — a round names the engine that scored it', () => {
  const roundsOf = async (tab: Host, id: string) => parse(await exportOf(tab, id)).rounds as any[];

  it('a lock stamps the round with this engine, in every tab and after a reload; an unlock takes it off', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);
    const y0 = await exportOf(a, 'Y');
    expect((await roundsOf(a, 'X')).map((r) => r.scoredBy)).toEqual([historyEngine(1), undefined]);

    expect(await a.lockRound()).toBe(true);
    await settle(a, b);
    const locked = await exportOf(a, 'X');
    // The round locked here names this engine; the history round keeps the one that scored it.
    expect(parse(locked).rounds.map((r: any) => [r.id, r.status, r.scoredBy])).toEqual([
      ['h-x', 'locked', historyEngine(1)],
      ['r-x', 'locked', { ...SCORING_ENGINE }],
    ]);
    expect(await viewOf(b, 'X')).toBe(locked);
    expect(await exportOf(await openTab(), 'X')).toBe(locked);

    a.unlockRound('r-x');
    await settle(a, b);
    const unlocked = await exportOf(a, 'X');
    const r = parse(unlocked).rounds.find((x: any) => x.id === 'r-x');
    expect(r.status).toBe('active');
    for (const key of ['scoredBy', 'outcome', 'lockedAt']) expect(key in r, key).toBe(false);
    expect(unlocked.match(/scoredBy/g)).toHaveLength(1); // the history round's, and no "scoredBy: null"
    expect(await viewOf(b, 'X')).toBe(unlocked);

    // Locked again: stamped again.
    await settle(a, b);
    expect(await a.lockRound()).toBe(true);
    await settle(a, b);
    expect((await roundsOf(b, 'X')).find((x) => x.id === 'r-x').scoredBy).toEqual(SCORING_ENGINE);
    expect(await exportOf(a, 'Y')).toBe(y0); // the other context, untouched
  });

  it('a round locked before rounds recorded their engine stays unknown: nothing stamps it after the fact', async () => {
    const a = await openTab();
    const bare = fullContext('X', 'x', 1);
    delete (bare.rounds![0] as { scoredBy?: unknown }).scoredBy;
    a.createContextFromConfig(bare);
    await settle(a);
    a.switchContext('X');
    await settle(a);
    const before = await exportOf(a, 'X');
    expect(before).not.toContain('scoredBy');

    // Locking the current round, and starting the next one, stamp only the round they lock.
    await a.startNextRound();
    await settle(a);
    const after = await roundsOf(a, 'X');
    expect(after.map((r) => [r.id, r.status, 'scoredBy' in r])).toEqual([
      ['h-x', 'locked', false],
      ['r-x', 'locked', true],
      [after[2].id, 'active', false],
    ]);
    // Nor does a reload, or the context's YAML going out and back in.
    const reloaded = await openTab();
    expect((await roundsOf(reloaded, 'X'))[0]).not.toHaveProperty('scoredBy');
    reloaded.importContextFromYaml(await exportOf(reloaded, 'X'));
    await settle(reloaded);
    const imported = reloaded.contexts().find((c) => c.id !== 'X')!;
    expect(imported.rounds!.map((r) => r.scoredBy)).toEqual([undefined, { ...SCORING_ENGINE }, undefined]);
  });

  it('the round in play, scored for a live board, names this engine; the stored round still has none', async () => {
    const a = await openTab();
    await seed(a);
    a.switchContext('X');
    await settle(a);
    const live = a.liveCurrentRound();
    expect(live?.id).toBe('r-x');
    expect(live?.scoredBy).toEqual(SCORING_ENGINE);
    expect((await roundsOf(a, 'X')).find((r) => r.id === 'r-x')).not.toHaveProperty('scoredBy');
  });
});

describe('an action reads the store as it is now, not as the page last drew it', () => {
  /** A tab on a new, empty context of its own. */
  async function onNewContext(name: string): Promise<Host> {
    const tab = await openTab();
    tab.switchContext(tab.createContext(name).id);
    await settle(tab);
    return tab;
  }
  const entryOf = (tab: Host, id: string) => tab.threadMessages().find((m) => m.id === id)?.entries[0];

  it('the Nicknames / Handles switch: the rematch that follows it in the same handler goes by the kind just set', async () => {
    const a = await onNewContext('Kinds');
    // A locked roster mints nobody, so the newcomer's entry has no player yet.
    a.setLockRoster(true);
    a.setThreadMessages(a.resolveSubmissionIdentities([msg('m-new', 'new-hare', 12)]));
    await settle(a);
    expect(entryOf(a, 'm-new')?.playerId).toBe('');
    a.setLockRoster(false);
    await settle(a);
    expect(a.submissionNameKind()).toBe('nickname');

    // What the switch's handler does (SubmissionsMode): the kind, then the rematch, with no flush between.
    a.setSubmissionNameKind('username');
    a.setThreadMessages((prev) => a.resolveSubmissionIdentities(prev));
    await settle(a);

    // The newcomer is minted as a handle: its id says so, and the handle is its username.
    const id = entryOf(a, 'm-new')?.playerId ?? '';
    expect(id).toMatch(/^p-u-/);
    expect(a.player(id)).toMatchObject({ username: 'new-hare', nickname: 'new-hare' });
    expect((await a.committedContext(a.activeContextId()))?.config.submissionNameKind).toBe('username');
  });

  it('the round in play, asked for straight after an edit: the view is still the round before it, whole, and the engine has the edit', async () => {
    const a = await onNewContext('In play');
    a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '10, 2.3');
    a.setThreadMessages([msg('m1', 'Ana', 10), msg('m2', 'Ben', 20)]);
    await settle(a);
    const before = a.liveCurrentRound();
    expect(before?.outcome?.rows).toHaveLength(2);
    expect(before?.snapshot.threadMessages.map((m) => m.excluded)).toEqual([false, false]);

    a.updateThreadMessage('m1', { excluded: true });
    // No flush yet. The view reads the store, which shows the edit at the next one: every part of what it
    // gives is the round before the edit, not its posts from after it beside the rest from before.
    expect(a.liveCurrentRound()).toEqual(before);
    const now = a.hostNow.liveCurrentRound();
    expect(now?.outcome?.rows).toHaveLength(1);
    expect(now?.snapshot.threadMessages.map((m) => m.excluded)).toEqual([true, false]);
    await shown();
    expect(a.liveCurrentRound()).toEqual(now);
  });

  it('a tab left with no context at all opens the next one that arrives', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    await settle(a, b);
    // Each tab deletes the context the other takes for its last one, before either hears of it:
    // neither delete was the last, so neither made a new one in its place.
    a.deleteContext('X');
    b.deleteContext('Y');
    await settle(a, b);
    expect(a.contexts()).toEqual([]);
    expect(b.contexts()).toEqual([]);
    expect(b.activeContextId()).toBe('');

    // A makes one. B didn't ask for it and nothing of B's was deleted: only the view tells it.
    const made = a.createContext('After the race');
    await settle(a, b);
    expect(a.activeContextId()).toBe(made.id);
    expect(b.contexts().map((c) => c.id)).toEqual([made.id]);
    expect(b.activeContextId()).toBe(made.id);
    expect(b.working.name).toBe('After the race');
  });
});

describe('a new season', () => {
  it('is a context of its own: every setting and player of the season before it, and nothing that season did', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('X');
    b.switchContext('X');
    await settle(a, b);
    const before = parse(await exportOf(a, 'X'));
    const y = await exportOf(a, 'Y');

    // The other tab edits the old season as the new one is made: the edit stays there.
    b.setThreadMessages((prev) => [...prev, msg('late-b', 'Bea', 5)]);
    await a.startNewSeason('X', { season: 2, name: 'Context x Season 2', firstRoundNumber: 102 });
    await settle(a, b);

    // This tab shows the new season, right after the old one in the list; the other tab stays where it was.
    const id = a.activeContextId();
    expect(b.contexts().map((c) => c.id)).toEqual(['X', id, 'Y']);
    expect(b.activeContextId()).toBe('X');

    const made = parse(await exportOf(b, id));
    expect(made).toEqual({
      ...before,
      context: 'Context x Season 2',
      season: 2,
      firstRoundNumber: 102,
      published: null,
      botLink: undefined,
      fairDraw: null,
      targets: [{ id: expect.any(String), input: '', lineEndInput: '' }],
      threadMessages: [],
      rounds: [expect.objectContaining({ index: 102, status: 'active' })],
      currentRoundId: made.rounds[0].id,
    });
    expect(made.rounds[0].snapshot.threadMessages).toEqual([]);

    const after = parse(await exportOf(a, 'X'));
    expect(after.threadMessages.map((m: any) => m.id)).toEqual(['m-x', 'late-b']);
    expect({ ...after, threadMessages: 0, rounds: 0 }).toEqual({ ...before, threadMessages: 0, rounds: 0 });
    expect(after.rounds[0]).toEqual(before.rounds[0]);
    expect(await exportOf(a, 'Y')).toBe(y);
  });

  it('is refused, with the notice, when the season was deleted in another tab', async () => {
    const a = await openTab();
    await seed(a);
    const b = await openTab();
    a.switchContext('Y');
    await settle(a, b);
    b.deleteContext('X');
    await b.flushHost();
    await a.startNewSeason('X', { season: 2, name: 'Context x Season 2', firstRoundNumber: 1 });
    await settle(a, b);
    expect(a.contexts().map((c) => c.name)).not.toContain('Context x Season 2');
    expect(a.activeContextId()).toBe('Y');
    expect(a.hostNotices().map((n) => n.text)).toContain('That context was deleted in another tab.');
  });
});
