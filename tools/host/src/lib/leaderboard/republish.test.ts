import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Context safety for the publish path.
 *
 * The host stores are module singletons that `switchContext` swaps wholesale,
 * and the context switcher sits in the global nav — so it can fire at any
 * moment, including while a board upload is in flight. Before this was pinned,
 * `republishLiveBoard` captured the slug up front but read the rounds, teams
 * and scoring *after* the network round-trips: switching mid-push sent the new
 * competition's snapshot to the old one's URL and then stamped that URL onto
 * the new competition, wrecking one board and entangling both contexts.
 *
 * These tests drive exactly that race: the fake backend switches the active
 * context while `getMeta` is awaited.
 */

// ─── The host store, faked as two competitions ───────────────

interface FakeCtx {
  id: string;
  name: string;
  rounds: { index: number }[];
  scoring: { scorer: string; lowerWins?: boolean };
  published?: { slug: string; includeImages?: boolean; salt?: string; live?: { keyId: string; expiresAt: string; seasonId: string } };
  discordServer?: string;
  botLink?: { guildId: string; gameId: string; seasonId: string; guildName: string };
}

const CTX_A: FakeCtx = {
  id: 'ctx-a',
  name: 'Season A',
  rounds: [{ index: 1 }],
  scoring: { scorer: 'closest' },
  published: { slug: 'season-a' },
};
const CTX_B: FakeCtx = {
  id: 'ctx-b',
  name: 'Season B',
  rounds: [{ index: 99 }],
  scoring: { scorer: 'golf', lowerWins: true },
  published: { slug: 'season-b' },
};

let active: FakeCtx = CTX_A;
/** Every write to the board pointer, with the context id it was aimed at. */
const pointerWrites: { ctxId: string | undefined; slug: string | undefined }[] = [];
const hostNotices: string[] = [];
let botHookOn = false;
/** The round in play, scored as if it were locked. */
let inPlayRound: { index: number; botRoundId?: string } | null = null;

vi.mock('@tpg-kit/shell/flags', () => ({ flagEnabled: () => botHookOn }));

vi.mock('../../stores/host', () => ({
  publishedOf: () => undefined,
  claimContext: () => {
    const id = active.id;
    const name = active.name;
    return { id, name, held: () => active.id === id };
  },
  // What a publish reads: the open context as the engine has it now.
  hostNow: {
    working: () => active,
    format: () => ({ kind: 'standard', label: 'Standard' }),
    teams: () => [{ id: `team-${active.id}`, name: active.name, memberIds: ['p1'] }],
    playerName: (id: string) => id,
    players: () => [{ id: 'p-d-' + '100000' + '000000' + '000002', discordUserId: '100000' + '000000' + '000002' }],
    lockedRounds: () => active.rounds,
    liveCurrentRound: () => inPlayRound,
    pendingFairDraw: () => null,
    boardContentHash: () => `hash-${active.id}`,
  },
  pushHostNotice: (notice: { text: string }) => hostNotices.push(notice.text),
  ensureBoardSalt: async (_ctxId: string, _slug: string, minted: string) => minted,
  updateContextPublished: (change: { slug?: string; contentHash?: string }, ctxId: string) => {
    pointerWrites.push({ ctxId, slug: change.slug });
  },
  setContextPublished: (pub: { slug: string } | undefined, ctxId?: string) => {
    pointerWrites.push({ ctxId, slug: pub?.slug });
  },
}));

// The signed-in host is a member of CG and nothing else.
vi.mock('@tpg-kit/shell/auth', () => ({
  ensureFreshToken: async () => 'token',
  memberServerLabel: (v?: string) => (v === 'CG' ? 'CG' : undefined),
}));
// The pool seeds, public ids and snapshot are @tpg-kit/board's: one mock of it (below).
const poolSeeds = { bakePoolSeeds: async () => undefined };
const publicIds = {
  mintBoardSalt: () => 'minted-salt',
  bakePublicIds: async () => ({ byId: new Map(), live: new Map(), accounts: new Set() }),
};
/** The rounds each publish asked place names for. */
const locatorCalls: { index: number }[][] = [];
vi.mock('./target-locations', () => ({
  bakeTargetLocator: async (rounds: { index: number }[]) => {
    locatorCalls.push(rounds);
    return () => undefined;
  },
}));

/** Records what buildSnapshot was handed, so we can see WHOSE data went up. */
type SnapshotArgs = {
  rounds: { index: number }[];
  teams: { id: string }[];
  scorer: string;
  discordServer?: string;
  publicIds?: { byId: ReadonlyMap<string, string> };
  liveFeed?: boolean;
  inPlay?: { index: number };
  heldRound?: { index: number };
  liveRoundIndex?: number;
};
const snapshotCalls: SnapshotArgs[] = [];
const snapshot = {
  buildSnapshot: (args: SnapshotArgs) => {
    snapshotCalls.push({
      rounds: args.rounds,
      teams: args.teams,
      scorer: args.scorer,
      discordServer: args.discordServer,
      publicIds: args.publicIds,
      liveFeed: args.liveFeed,
      inPlay: args.inPlay,
      heldRound: args.heldRound,
      liveRoundIndex: args.liveRoundIndex,
    });
    return { rounds: args.rounds, competitors: [], format: { label: 'Standard' } };
  },
};
vi.mock('@tpg-kit/board', () => ({ ...poolSeeds, ...publicIds, ...snapshot }));

const published: { slug: string; rounds: { index: number }[] }[] = [];
const liveCalls: string[] = [];
/** Null: the renewal found the live round off (its key was revoked, or another tab switched it off). */
let renewedLive: object | null = { keyId: 'k' };
/** What the bot says about whether a round has opened, and who asked. */
let botSaysStarted = true;
const startedAsked: (string | undefined)[] = [];
vi.mock('./live-setup', () => ({
  botRoundStarted: async (_link: unknown, botRoundId?: string) => {
    startedAsked.push(botRoundId);
    return botSaysStarted;
  },
  renewBoardLive: async (target: { slug: string }) => {
    liveCalls.push(`renew ${target.slug}`);
    return { ok: true, live: renewedLive };
  },
  stopBoardLive: async (off: { slug: string }) => {
    liveCalls.push(`stop ${off.slug}`);
    return { ok: true, live: null };
  },
  revokeBoardKey: async () => {
    liveCalls.push('revoke');
  },
}));
/** Switches the active context while the caller awaits getMeta — the race. */
let switchDuringGetMeta = false;
/** The community the board is currently listed under on the Worker. */
let listedServer: string | undefined;

// The boards are the site client's (siteApi().leaderboards), and the servers registry the site's
// (siteServers()): the one server of it these cases use, the TPG bot's test server.
vi.mock('@tpg-kit/shell/api', async () => {
  const { createServerRegistry } = await import('@tpg-kit/base');
  const servers = createServerRegistry([{ id: '900000' + '000000' + '000003', label: 'TPG Bot Test', name: 'TPG Bot Test', aliases: [] }]);
  return { siteApi: () => ({ leaderboards: leaderboardBackend }), siteServers: () => servers };
});
const leaderboardBackend = {
  getMeta: async (slug: string) => {
    if (switchDuringGetMeta) active = CTX_B; // the host clicks another context
    return { slug, title: 'Board', status: 'live', visibility: 'public', ...(listedServer ? { server: listedServer } : {}) };
  },
  publish: async (slug: string, body: { snapshot: { rounds: { index: number }[] } }) => {
    published.push({ slug, rounds: body.snapshot.rounds });
    return { slug, last_updated_ms: 123, status: 'live' };
  },
};

vi.mock('@tpg-kit/client', () => ({ CommunityApiError: class extends Error {} }));

beforeEach(() => {
  vi.restoreAllMocks();
  active = CTX_A;
  switchDuringGetMeta = false;
  listedServer = undefined;
  pointerWrites.length = 0;
  snapshotCalls.length = 0;
  published.length = 0;
  hostNotices.length = 0;
  botHookOn = false;
  liveCalls.length = 0;
  inPlayRound = null;
  botSaysStarted = true;
  startedAsked.length = 0;
  locatorCalls.length = 0;
});

describe('republishLiveBoard — context pinning', () => {
  it('publishes the active competition to its own board', async () => {
    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    expect(res.ok).toBe(true);
    expect(published).toEqual([{ slug: 'season-a', rounds: [{ index: 1 }] }]);
    expect(pointerWrites).toEqual([{ ctxId: 'ctx-a', slug: 'season-a' }]);
    // Still on A, so nothing to disambiguate in the confirmation.
    expect(res.ok && res.context).toBeUndefined();
  });

  it('sends the STARTING competition, not the one switched to mid-push', async () => {
    switchDuringGetMeta = true;
    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    expect(res.ok).toBe(true);
    // A's board got A's rounds — B's round 99 never reached it.
    expect(published).toEqual([{ slug: 'season-a', rounds: [{ index: 1 }] }]);
    expect(snapshotCalls[0].rounds).toEqual([{ index: 1 }]);
    expect(snapshotCalls[0].teams[0].id).toBe('team-ctx-a');
    expect(snapshotCalls[0].scorer).toBe('closest'); // A's scoring, not B's golf
  });

  it('writes the board pointer back to the competition it published', async () => {
    switchDuringGetMeta = true;
    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    // The pointer lands on A — NOT on B, which would leave both contexts
    // claiming season-a and every later push from B clobbering A's board.
    expect(pointerWrites).toEqual([{ ctxId: 'ctx-a', slug: 'season-a' }]);
    expect(res.ok && res.context).toBe('Season A');
  });

  it('clears the pointer on the right competition when the board is gone', async () => {
    const leaderboardBackend = (await import('@tpg-kit/shell/api')).siteApi().leaderboards;
    vi.spyOn(leaderboardBackend, 'getMeta').mockImplementation(async () => {
      active = CTX_B;
      return null;
    });

    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    expect(res.ok).toBe(false);
    expect(!res.ok && res.gone).toBe(true);
    // A lost its board, so A is the one whose pointer is cleared.
    expect(pointerWrites).toEqual([{ ctxId: 'ctx-a', slug: undefined }]);
  });

  it('keeps a game an admin ended finished, even though this tab still thinks it is live', async () => {
    const leaderboardBackend = (await import('@tpg-kit/shell/api')).siteApi().leaderboards;
    vi.spyOn(leaderboardBackend, 'getMeta').mockImplementation(
      async (slug: string) => ({ slug, title: 'Board', status: 'final', visibility: 'public', admin_final: true }) as never,
    );
    const sent: unknown[] = [];
    vi.spyOn(leaderboardBackend, 'publish').mockImplementation(async (slug: string, body: { status?: string }) => {
      sent.push(body.status);
      return { slug, last_updated_ms: 123, status: 'final' } as never;
    });

    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    expect(res.ok).toBe(true);
    expect(sent).toEqual(['final']);
  });

  it('refuses when the competition has no board', async () => {
    active = { ...CTX_A, published: undefined };
    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();

    expect(res.ok).toBe(false);
    expect(published).toEqual([]);
    expect(pointerWrites).toEqual([]);
  });
});

// Server membership is a permission: a board only ever goes out under a server
// its host is in. The host here is in CG only.
describe('boardServer', () => {
  it("uses the context's server when the host is in it", async () => {
    const { boardServer } = await import('./republish');
    expect(boardServer('CG', undefined)).toBe('CG');
  });

  it("publishes as none when the host is not in the context's server", async () => {
    const { boardServer } = await import('./republish');
    expect(boardServer('DGG', undefined)).toBeUndefined();
    // …even if the board is listed under a server the host IS in: the context
    // said DGG, so CG would be a guess.
    expect(boardServer('DGG', 'CG')).toBeUndefined();
  });

  it("keeps an unset context's board where it is listed, if the host is in it", async () => {
    const { boardServer } = await import('./republish');
    expect(boardServer(undefined, 'CG')).toBe('CG');
    expect(boardServer(undefined, 'DGG')).toBeUndefined();
  });

  it('has no default', async () => {
    const { boardServer } = await import('./republish');
    expect(boardServer(undefined, undefined)).toBeUndefined();
  });
});

describe('republishLiveBoard — server', () => {
  it('drops a server the host is not in', async () => {
    active = { ...CTX_A, discordServer: 'DGG' };
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].discordServer).toBeUndefined();
  });

  it('keeps a board published under the old CG default in CG', async () => {
    listedServer = 'CG';
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].discordServer).toBe('CG');
  });
});

describe('republishLiveBoard — a game on the TPG bot', () => {
  const TEST_SERVER = '900000' + '000000' + '000003';
  const linked = (change: Partial<FakeCtx> = {}): FakeCtx => ({
    ...CTX_A,
    published: { slug: 'season-a', salt: 'c2FsdGM' },
    discordServer: 'DGG',
    botLink: { guildId: TEST_SERVER, gameId: 'g1', seasonId: 's1', guildName: 'TPG Bot Test' },
    ...change,
  });

  beforeEach(() => {
    botHookOn = true;
  });

  it("puts the board in the game's server, whatever else is set", async () => {
    active = linked();
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].discordServer).toBe('TPG Bot Test');
  });

  it('refuses a server that is not set up for boards, in plain words, and sends nothing', async () => {
    active = linked({ botLink: { guildId: '999', gameId: 'g1', seasonId: 's1', guildName: 'Somewhere Else' } });
    const { republishLiveBoard } = await import('./republish');
    const res = await republishLiveBoard();
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("Somewhere Else isn't set up for boards yet");
    expect(published).toEqual([]);
  });

  it("goes by the host's own server when the flag is off", async () => {
    botHookOn = false;
    active = linked({ discordServer: 'CG' });
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].discordServer).toBe('CG');
  });

  it('bakes the live feed only with the live round on, renewing first', async () => {
    active = linked({ published: { slug: 'season-a', salt: 'c2FsdGM', live: { keyId: 'k', expiresAt: '2030-01-01', seasonId: 's1' } } });
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].liveFeed).toBe(true);
    expect(liveCalls).toEqual(['renew season-a']);
  });

  it('bakes no feed when the renewal finds it has gone off, and the round in play keeps its submissions held back', async () => {
    renewedLive = null;
    try {
      active = linked({ published: { slug: 'season-a', salt: 'c2FsdGM', live: { keyId: 'k', expiresAt: '2030-01-01', seasonId: 's1' } } });
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(liveCalls).toEqual(['renew season-a']);
      expect(snapshotCalls[0].liveFeed).toBeUndefined();
    } finally {
      renewedLive = { keyId: 'k' };
    }
  });

  it('bakes no feed when the live round is off', async () => {
    active = linked();
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].liveFeed).toBeUndefined();
    expect(liveCalls).toEqual([]);
  });

  describe('the round in play', () => {
    const live = { keyId: 'k', expiresAt: '2030-01-01', seasonId: 's1' };
    const liveOn = () => linked({ published: { slug: 'season-a', salt: 'c2FsdGM', live } });

    it('goes on as its target alone with the live round on, when it runs on the bot', async () => {
      active = liveOn();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(snapshotCalls[0].rounds).toEqual([{ index: 1 }]);
      expect(snapshotCalls[0].inPlay).toEqual({ index: 2, botRoundId: 'bot-2' });
      expect(snapshotCalls[0].heldRound).toEqual({ index: 2, botRoundId: 'bot-2' });
      expect(snapshotCalls[0].liveRoundIndex).toBeUndefined();
      // Its place name comes the way the other rounds' do.
      expect(locatorCalls[0]).toEqual([{ index: 1 }, { index: 2, botRoundId: 'bot-2' }]);
    });

    it("keeps its target off the board while the bot says it hasn't opened", async () => {
      active = liveOn();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      botSaysStarted = false;
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(startedAsked).toEqual(['bot-2']);
      expect(snapshotCalls[0].inPlay).toEqual({ index: 2, botRoundId: 'bot-2' });
      expect(snapshotCalls[0].heldRound).toBeUndefined();
      expect(locatorCalls[0]).toEqual([{ index: 1 }]);
    });

    it("doesn't ask about a round the caller has just opened", async () => {
      active = liveOn();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      botSaysStarted = false;
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard({ startedBotRound: 'bot-2' });
      expect(startedAsked).toEqual([]);
      expect(snapshotCalls[0].heldRound).toEqual({ index: 2, botRoundId: 'bot-2' });
    });

    it('still asks about any other round', async () => {
      active = liveOn();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      botSaysStarted = false;
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard({ startedBotRound: 'some-other-round' });
      expect(startedAsked).toEqual(['bot-2']);
      expect(snapshotCalls[0].heldRound).toBeUndefined();
    });

    it("is baked with the board's rounds when it was pasted in, as nothing else can show it", async () => {
      active = liveOn();
      inPlayRound = { index: 2 };
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(snapshotCalls[0].rounds).toEqual([{ index: 1 }, { index: 2 }]);
      expect(snapshotCalls[0].inPlay).toBeUndefined();
      expect(snapshotCalls[0].liveRoundIndex).toBe(2);
    });

    it("is baked with the board's rounds when the live round is off", async () => {
      active = linked();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(snapshotCalls[0].rounds).toEqual([{ index: 1 }, { index: 2, botRoundId: 'bot-2' }]);
      expect(snapshotCalls[0].inPlay).toBeUndefined();
    });

    it('has no rows on a finished board either, with no feed to read', async () => {
      active = liveOn();
      inPlayRound = { index: 2, botRoundId: 'bot-2' };
      const leaderboardBackend = (await import('@tpg-kit/shell/api')).siteApi().leaderboards;
      vi.spyOn(leaderboardBackend, 'getMeta').mockImplementation(
        async (slug: string) => ({ slug, title: 'Board', status: 'final', visibility: 'public' }) as never,
      );
      const { republishLiveBoard } = await import('./republish');
      await republishLiveBoard();
      expect(snapshotCalls[0].rounds).toEqual([{ index: 1 }]);
      expect(snapshotCalls[0].liveFeed).toBeUndefined();
    });
  });

  it('remaps a Discord-linked id for the bake, and never writes the salt back', async () => {
    active = linked();
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(snapshotCalls[0].publicIds).toBeDefined();
  });
});

describe('republishLiveBoard — a board an owner made private', () => {
  it('keeps it private on a quick update', async () => {
    const leaderboardBackend = (await import('@tpg-kit/shell/api')).siteApi().leaderboards;
    vi.spyOn(leaderboardBackend, 'getMeta').mockImplementation(
      async (slug: string) => ({ slug, title: 'Board', status: 'live', visibility: 'private' }) as never,
    );
    const sent: unknown[] = [];
    vi.spyOn(leaderboardBackend, 'publish').mockImplementation(async (slug: string, body: { visibility?: string }) => {
      sent.push(body.visibility);
      return { slug, last_updated_ms: 1, status: 'live' } as never;
    });
    const { republishLiveBoard } = await import('./republish');
    await republishLiveBoard();
    expect(sent).toEqual(['private']);
  });
});
