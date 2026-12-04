import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardLive, BotLink } from '@tpg-kit/scoring';

// The live round's key, end to end, with the bot and the board's server faked.
// The order matters (mint, hand over, revoke the old) and so does what's never
// kept (the key itself, which the Worker route gets and nothing else does).

const LINK: BotLink = { guildId: '900', gameId: 'g1', seasonId: 's1', threadId: 't1', guildName: 'A server', gameTitle: 'A game', seasonNumber: 1 };
const KEY = 'tpgb_this_is_the_secret_key';
const DAY = 86_400_000;
const soon = (days: number) => new Date(Date.now() + days * DAY).toISOString();

type Published = { slug: string; salt?: string; live?: BoardLive; status?: string };

const calls: string[] = [];
let saved: Published | undefined;
/** This tab's own view, when it's behind what's saved. */
let tabView: Published | undefined;
let mintFails: Error | null = null;
let putFails: Error | null = null;
let revokeFails: Error | null = null;
let clearFails: Error | null = null;
let keysFail: Error | null = null;
let notices: string[] = [];
let mints = 0;
/** The bot's list of this game's keys. Minting and revoking keep it up to date, as the real one does. */
let botKeys: { id: string; expires_at: string; revoked_at: string | null }[] = [];
/** Everything that was passed to the board's server or written to the store. */
const sentKeys: string[] = [];
const sentSalts: string[] = [];

vi.mock('@tpg-kit/shell/flags', () => ({ flagEnabled: () => true }));
vi.mock('@tpg-kit/shell/auth', () => ({ ensureFreshToken: async () => 'token' }));
vi.mock('../../stores/host', () => ({
  publishedOf: () => tabView ?? saved,
  committedContext: async () => ({ config: { published: saved } }),
  commitBoardLive: async (_ctxId: string, _slug: string, live: BoardLive | undefined) => {
    sentKeys.push(JSON.stringify(live ?? null));
    if (saved) {
      if (live) saved = { ...saved, live };
      else {
        const { live: _gone, ...rest } = saved;
        saved = rest;
      }
    }
    return true;
  },
  pushHostNotice: (notice: { text: string }) => notices.push(notice.text),
}));
// The error classes are @tpg-kit/client's (BotApiError, and CommunityApiError, below); the bot and the
// boards are the site client's members (@tpg-kit/shell/api).
vi.mock('@tpg-kit/client', () => {
  class BotApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    BotApiError,
    CommunityApiError: class extends Error {
      constructor(
        message: string,
        readonly status: number,
      ) {
        super(message);
      }
    },
    botApi: {
      createGameKey: async (guildId: string, gameId: string, ask: { scopes: string[]; days: number }) => {
        calls.push(`mint ${guildId}/${gameId} ${ask.scopes.join(',')} ${ask.days}`);
        if (mintFails) throw mintFails;
        mints++;
        const id = `key-${mints}`;
        botKeys.push({ id, expires_at: soon(90), revoked_at: null });
        return { id, key: KEY, prefix: 'tpgb_', scopes: ask.scopes, expiresAt: soon(90) };
      },
      gameKeys: async (guildId: string, gameId: string) => {
        calls.push(`keys ${guildId}/${gameId}`);
        if (keysFail) throw keysFail;
        return botKeys;
      },
      revokeKey: async (guildId: string, keyId: string) => {
        calls.push(`revoke ${guildId}/${keyId}`);
        if (revokeFails) throw revokeFails;
        botKeys = botKeys.map((key) => (key.id === keyId ? { ...key, revoked_at: new Date().toISOString() } : key));
        return { ok: true };
      },
    },
  };
});
vi.mock('@tpg-kit/shell/api', async () => {
  const { botApi } = (await import('@tpg-kit/client')) as unknown as { botApi: object };
  return { siteApi: () => ({ bot: botApi, leaderboards: leaderboardBackend }) };
});
const leaderboardBackend = {
  setLive: async (slug: string, setup: { key: string; salt: string; seasonId: string; guildId: string; gameId: string }) => {
    calls.push(`put ${slug} ${setup.guildId}/${setup.gameId}/${setup.seasonId}`);
    sentKeys.push(setup.key);
    sentSalts.push(setup.salt);
    if (putFails) throw putFails;
  },
  clearLive: async (slug: string) => {
    calls.push(`clear ${slug}`);
    if (clearFails) throw clearFails;
  },
};

const { _resetLiveSetup, ensureBoardLive, keepBoardLiveFresh, liveKeyDue, renewBoardLive, saltTagOf, stopBoardLive } = await import('./live-setup');
const { BotApiError } = await import('@tpg-kit/client');

const SALT = 'c2FsdA';
const TAG = await saltTagOf(SALT);
const TARGET = { ctxId: 'c1', slug: 'cup', salt: SALT, link: LINK };
const LIVE: BoardLive = { keyId: 'old', expiresAt: soon(60), seasonId: 's1', saltTag: TAG };
const OFF = { ctxId: 'c1', slug: 'cup', guildId: '900', keyId: 'old' };

const minted = () => calls.filter((call) => call.startsWith('mint'));
const asked = () => calls.filter((call) => call.startsWith('keys'));

/** A Web Lock like the browser's: one holder at a time, the rest queue or are told no. */
function fakeLocks() {
  let chain: Promise<unknown> = Promise.resolve();
  let held = false;
  vi.stubGlobal('navigator', {
    locks: {
      request: (_name: string, options: { ifAvailable?: boolean }, fn: (lock: object | null) => Promise<unknown>) => {
        if (options.ifAvailable && held) return Promise.resolve(fn(null));
        const run = chain.then(async () => {
          held = true;
          try {
            return await fn({});
          } finally {
            held = false;
          }
        });
        chain = run.catch(() => undefined);
        return run;
      },
    },
  });
}

beforeEach(() => {
  calls.length = 0;
  sentKeys.length = 0;
  sentSalts.length = 0;
  notices = [];
  mints = 0;
  mintFails = putFails = revokeFails = clearFails = keysFail = null;
  saved = { slug: 'cup', salt: SALT };
  tabView = undefined;
  botKeys = [{ id: 'old', expires_at: soon(60), revoked_at: null }];
  _resetLiveSetup();
  vi.unstubAllGlobals();
});

describe('when a key is due', () => {
  it('is due with under 30 days to go, and not before', () => {
    expect(liveKeyDue({ ...LIVE, expiresAt: soon(29) }, LINK, Date.now())).toBe(true);
    expect(liveKeyDue({ ...LIVE, expiresAt: soon(31) }, LINK, Date.now())).toBe(false);
  });

  it('is due when the season moved on', () => {
    expect(liveKeyDue(LIVE, { ...LINK, seasonId: 's2' }, Date.now())).toBe(true);
  });

  it('is due when the date is unreadable', () => {
    expect(liveKeyDue({ ...LIVE, expiresAt: 'soonish' }, LINK, Date.now())).toBe(true);
  });

  it('is due when it was set up with a different salt from the one the board has now', async () => {
    expect(liveKeyDue(LIVE, LINK, Date.now(), TAG)).toBe(false);
    expect(liveKeyDue(LIVE, LINK, Date.now(), await saltTagOf('bmV3LXNhbHQ'))).toBe(true);
  });

  it("is due when it can't say which salt it was set up with", () => {
    const { saltTag: _tag, ...untagged } = LIVE;
    expect(liveKeyDue(untagged, LINK, Date.now(), TAG)).toBe(true);
  });
});

describe('switching the live round on', () => {
  it('mints a read-only key for this game, hands it over and records only its id', async () => {
    const result = await ensureBoardLive(TARGET);
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['mint 900/g1 read:submissions 90', 'put cup 900/g1/s1']);
    expect(saved?.live?.keyId).toBe('key-1');
    expect(saved?.live?.seasonId).toBe('s1');
    expect(saved?.live?.saltTag).toBe(TAG);
    // The Worker got the key. Nothing the tool stores has it.
    expect(sentKeys).toContain(KEY);
    expect(JSON.stringify(saved)).not.toContain(KEY);
  });

  it('leaves a fresh key alone, once the bot says it still works', async () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
    const result = await ensureBoardLive(TARGET);
    expect(result).toEqual({ ok: true, live: LIVE });
    expect(calls).toEqual(['keys 900/g1']);
  });

  it('says what went wrong and leaves no key behind when the board refuses it', async () => {
    putFails = new Error('the board said no');
    const result = await ensureBoardLive(TARGET);
    expect(result).toEqual({ ok: false, error: 'the board said no' });
    expect(calls).toEqual(['mint 900/g1 read:submissions 90', 'put cup 900/g1/s1', 'revoke 900/key-1']);
    expect(saved?.live).toBeUndefined();
  });

  it("passes on the board server's own words when it refuses the setup", async () => {
    const { CommunityApiError } = await import('@tpg-kit/client');
    putFails = new CommunityApiError('This board is published to CG but that game runs in DGG.', 400);
    const result = await ensureBoardLive(TARGET);
    expect(result).toEqual({ ok: false, error: 'This board is published to CG but that game runs in DGG.' });
  });

  it("passes on the bot's own words when it refuses", async () => {
    mintFails = new BotApiError(403, 'forbidden', "Only this **game's** hosts can do that.");
    const result = await ensureBoardLive(TARGET);
    expect(result).toEqual({ ok: false, error: "Only this game's hosts can do that." });
  });
});

describe('renewing', () => {
  const due: BoardLive = { keyId: 'old', expiresAt: soon(10), seasonId: 's1' };

  it('mints the new key, hands it over, then revokes the old one', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: due };
    await ensureBoardLive(TARGET);
    expect(calls).toEqual(['keys 900/g1', 'mint 900/g1 read:submissions 90', 'put cup 900/g1/s1', 'revoke 900/old']);
    expect(saved?.live?.keyId).toBe('key-1');
  });

  it('keeps the old key when the new one cannot be handed over', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: due };
    putFails = new Error('nope');
    await ensureBoardLive(TARGET);
    expect(saved?.live?.keyId).toBe('old');
    expect(calls).toEqual(['keys 900/g1', 'mint 900/g1 read:submissions 90', 'put cup 900/g1/s1', 'revoke 900/key-1']);
  });

  it('does it from the sync, and only when due', async () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
    await keepBoardLiveFresh('c1', LINK);
    expect(minted()).toEqual([]);
    saved = { slug: 'cup', salt: SALT, live: due };
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toContain('revoke 900/old');
  });

  it('asks the bot before replacing a key that is only due, as a revoked one has to stay revoked', async () => {
    saved = { slug: 'cup', salt: SALT, live: due };
    await renewBoardLive(TARGET);
    expect(asked()).toHaveLength(1);
  });

  it("doesn't replace a due key on a maybe, and says why", async () => {
    saved = { slug: 'cup', salt: SALT, live: due };
    keysFail = new BotApiError(0, 'offline', "I can't reach the TPG bot right now.");
    expect(await renewBoardLive(TARGET)).toEqual({ ok: false, error: "the TPG bot couldn't tell me about it just now." });
    expect(minted()).toEqual([]);
    expect(saved?.live).toEqual(due);
  });

  it('asks from the sync too, even after the once-per-open question has been asked', async () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
    await keepBoardLiveFresh('c1', LINK);
    botKeys = [];
    saved = { slug: 'cup', salt: SALT, live: due };
    await keepBoardLiveFresh('c1', LINK);
    expect(minted()).toEqual([]);
    expect(saved?.live).toBeUndefined();
  });

  it('sets it up again, new key and all, when the board has a different salt from the setup', async () => {
    const before = await saltTagOf('b2xkLXNhbHQ');
    saved = { slug: 'cup', salt: SALT, live: { ...LIVE, saltTag: before } };
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual(['keys 900/g1', 'mint 900/g1 read:submissions 90', 'put cup 900/g1/s1', 'revoke 900/old']);
    expect(sentSalts).toEqual([SALT]);
    expect(saved?.live?.saltTag).toBe(TAG);
    // The record says which salt, without being one.
    expect(JSON.stringify(saved?.live)).not.toContain(SALT);
  });

  it('tells the host once and does not retry on every sync', async () => {
    saved = { slug: 'other-board', salt: 'c2FsdA', live: { ...due } };
    putFails = new Error('nope');
    await keepBoardLiveFresh('c1', LINK);
    await keepBoardLiveFresh('c1', LINK);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('nope');
    expect(calls.filter((call) => call.startsWith('mint'))).toHaveLength(1);
  });

  it('leaves a finished board alone', async () => {
    saved = { slug: 'done-board', salt: 'c2FsdA', status: 'final', live: due };
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual([]);
  });
});

describe('a key someone revoked', () => {
  const REVOKED_NOTICE =
    "The key your board reads the live round with was revoked on the bot, so I've switched the live round off. You can switch it on again in Publish.";
  const revoked = () => {
    botKeys = botKeys.map((key) => ({ ...key, revoked_at: new Date().toISOString() }));
  };
  const onBoard = () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
  };

  it('stays revoked from the sync: the live round goes off and the host hears once', async () => {
    onBoard();
    revoked();
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual(['keys 900/g1', 'clear cup']);
    expect(saved?.live).toBeUndefined();
    expect(notices).toEqual([REVOKED_NOTICE]);
    _resetLiveSetup();
    await keepBoardLiveFresh('c1', LINK);
    expect(minted()).toEqual([]);
    expect(notices).toHaveLength(1);
  });

  it('stays gone when the bot no longer lists it', async () => {
    onBoard();
    botKeys = [];
    await keepBoardLiveFresh('c1', LINK);
    expect(minted()).toEqual([]);
    expect(saved?.live).toBeUndefined();
    expect(notices).toEqual([REVOKED_NOTICE]);
  });

  it("isn't replaced by a publish that only carries on what's saved", async () => {
    onBoard();
    revoked();
    expect(await renewBoardLive(TARGET)).toEqual({ ok: true, live: null });
    expect(minted()).toEqual([]);
    expect(saved?.live).toBeUndefined();
    expect(notices).toEqual([REVOKED_NOTICE]);
  });

  it('even when it was due anyway', async () => {
    saved = { slug: 'cup', salt: SALT, live: { ...LIVE, expiresAt: soon(5) } };
    revoked();
    await renewBoardLive(TARGET);
    expect(minted()).toEqual([]);
    expect(saved?.live).toBeUndefined();
  });

  it('comes back on when the host ticks the box, with nothing left to revoke and nothing to announce', async () => {
    onBoard();
    revoked();
    expect(await ensureBoardLive(TARGET)).toMatchObject({ ok: true, live: { keyId: 'key-1' } });
    expect(calls).toEqual(['keys 900/g1', 'mint 900/g1 read:submissions 90', 'put cup 900/g1/s1']);
    expect(notices).toEqual([]);
  });

  it('still goes off when the board can not be reached to clear the route', async () => {
    onBoard();
    revoked();
    clearFails = new Error('offline');
    expect(await renewBoardLive(TARGET)).toEqual({ ok: true, live: null });
    expect(saved?.live).toBeUndefined();
    expect(notices).toEqual([REVOKED_NOTICE]);
  });

  it('finishes a switch-off that revoked the key but could not clear the route', async () => {
    onBoard();
    clearFails = new Error('offline');
    expect((await stopBoardLive(OFF)).ok).toBe(false);
    expect(saved?.live).toEqual(LIVE);
    clearFails = null;
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual(['clear cup', 'revoke 900/old', 'keys 900/g1', 'clear cup']);
    expect(minted()).toEqual([]);
    expect(saved?.live).toBeUndefined();
  });

  it('goes off once between two tabs, and only one of them says so', async () => {
    fakeLocks();
    onBoard();
    revoked();
    await Promise.all([renewBoardLive(TARGET), renewBoardLive(TARGET)]);
    expect(minted()).toEqual([]);
    expect(notices).toEqual([REVOKED_NOTICE]);
  });
});

describe('a box left as the dialog opened', () => {
  it("can't start a live round that another tab has switched off", async () => {
    saved = { slug: 'cup', salt: SALT };
    expect(await renewBoardLive(TARGET)).toEqual({ ok: true, live: null });
    expect(calls).toEqual([]);
  });

  it('carries on one that is still on', async () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
    expect(await renewBoardLive(TARGET)).toEqual({ ok: true, live: LIVE });
    expect(minted()).toEqual([]);
  });
});

describe('a key that has run out', () => {
  const runOut = () => {
    botKeys = botKeys.map((key) => ({ ...key, expires_at: soon(-1) }));
  };
  const onBoard = () => {
    saved = { slug: 'cup', salt: SALT, live: LIVE };
  };

  it('is replaced from the sync, whatever date is saved here, with nothing left to revoke', async () => {
    onBoard();
    runOut();
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual(['keys 900/g1', 'mint 900/g1 read:submissions 90', 'put cup 900/g1/s1']);
    expect(saved?.live?.keyId).toBe('key-1');
    expect(notices).toEqual(["The key your board reads the live round with had run out, so I made a new one. The live round's back on."]);
  });

  it('is replaced at a publish too, on the renew-only path as well, and says so once', async () => {
    onBoard();
    runOut();
    expect(await renewBoardLive(TARGET)).toMatchObject({ ok: true, live: { keyId: 'key-1' } });
    expect(notices).toHaveLength(1);
  });

  it('asks the bot once per tool open from the sync, however often it runs', async () => {
    onBoard();
    await keepBoardLiveFresh('c1', LINK);
    await keepBoardLiveFresh('c1', LINK);
    await keepBoardLiveFresh('c1', LINK);
    expect(asked()).toHaveLength(1);
    expect(minted()).toEqual([]);
    _resetLiveSetup();
    await keepBoardLiveFresh('c1', LINK);
    expect(asked()).toHaveLength(2);
  });

  it('asks again at each publish', async () => {
    onBoard();
    await keepBoardLiveFresh('c1', LINK);
    await ensureBoardLive(TARGET);
    await ensureBoardLive(TARGET);
    expect(asked()).toHaveLength(3);
  });

  it("leaves the key alone and says nothing when the bot can't be asked", async () => {
    onBoard();
    keysFail = new BotApiError(0, 'offline', "I can't reach the TPG bot right now.");
    await keepBoardLiveFresh('c1', LINK);
    expect(await ensureBoardLive(TARGET)).toEqual({ ok: true, live: LIVE });
    expect(minted()).toEqual([]);
    expect(notices).toEqual([]);
    expect(saved?.live).toEqual(LIVE);
  });

  it("says so plainly when it can't be replaced, once, and tries again later without asking again", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      onBoard();
      runOut();
      mintFails = new BotApiError(403, 'forbidden', "Only this game's hosts can do that.");
      await keepBoardLiveFresh('c1', LINK);
      await keepBoardLiveFresh('c1', LINK);
      expect(notices).toEqual([
        "The key your board reads the live round with has run out, and I couldn't make a new one: Only this game's hosts can do that. I'll try again later.",
      ]);
      expect(minted()).toHaveLength(1);

      vi.setSystemTime(Date.now() + 7 * 3_600_000);
      mintFails = null;
      await keepBoardLiveFresh('c1', LINK);
      expect(asked()).toHaveLength(1);
      expect(saved?.live?.keyId).toBe('key-1');
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't tell a publish it can't renew a key that has already stopped: one notice, and the board still goes up", async () => {
    onBoard();
    runOut();
    putFails = new Error('the board said no');
    // Still on as far as the board goes, so it keeps asking and picks up the replacement.
    expect(await ensureBoardLive(TARGET)).toEqual({ ok: true, live: LIVE });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('has run out');
    expect(notices[0]).toContain('the board said no');
    // And the sync doesn't straight away try again and say it twice.
    await keepBoardLiveFresh('c1', LINK);
    expect(notices).toHaveLength(1);
    expect(minted()).toHaveLength(1);
  });

  it('replaces it once between two tabs, and only one of them says so', async () => {
    fakeLocks();
    onBoard();
    runOut();
    await Promise.all([ensureBoardLive(TARGET), ensureBoardLive(TARGET)]);
    expect(minted()).toHaveLength(1);
    expect(notices).toHaveLength(1);
  });
});

describe('a renewal and a switch-off in two tabs', () => {
  it('leaves it off when the renewal gets the lock after the switch-off', async () => {
    fakeLocks();
    saved = { slug: 'cup', salt: SALT, live: { ...LIVE, expiresAt: soon(5) } };
    // A has the lock, and B's Update (which saw it on) is queued behind it.
    const off = stopBoardLive({ ...OFF });
    const renewal = renewBoardLive(TARGET);
    expect((await off).ok).toBe(true);
    expect(await renewal).toEqual({ ok: true, live: null });
    expect(calls).toEqual(['clear cup', 'revoke 900/old']);
    expect(saved?.live).toBeUndefined();
  });

  it('leaves it off from the sync as well, in a tab still showing it on', async () => {
    fakeLocks();
    saved = { slug: 'cup', salt: SALT };
    tabView = { slug: 'cup', salt: SALT, live: { ...LIVE, expiresAt: soon(5) } };
    await keepBoardLiveFresh('c1', LINK);
    expect(calls).toEqual([]);
    expect(notices).toEqual([]);
    expect(saved?.live).toBeUndefined();
  });

  it('still renews what is there', async () => {
    saved = { slug: 'cup', salt: SALT, live: { ...LIVE, expiresAt: soon(5) } };
    expect(await renewBoardLive(TARGET)).toMatchObject({ ok: true, live: { keyId: 'key-1' } });
  });

  it('still leaves a switch-on to switch on', async () => {
    expect(await ensureBoardLive(TARGET)).toMatchObject({ ok: true, live: { keyId: 'key-1' } });
  });

  it('does nothing for a board that has been renamed or replaced since', async () => {
    saved = { slug: 'another-board', salt: SALT, live: LIVE };
    expect(await renewBoardLive(TARGET)).toEqual({ ok: true, live: null });
    expect(calls).toEqual([]);
  });
});

describe('two tabs', () => {
  it('mints one key between them', async () => {
    fakeLocks();
    saved = { slug: 'cup', salt: 'c2FsdA', live: { keyId: 'old', expiresAt: soon(5), seasonId: 's1' } };
    await Promise.all([ensureBoardLive(TARGET), ensureBoardLive(TARGET)]);
    expect(calls.filter((call) => call.startsWith('mint'))).toHaveLength(1);
    expect(saved?.live?.keyId).toBe('key-1');
  });

  it('skips the sync in a tab that finds the lock taken', async () => {
    fakeLocks();
    saved = { slug: 'busy-board', salt: 'c2FsdA', live: { keyId: 'old', expiresAt: soon(5), seasonId: 's1' } };
    const first = keepBoardLiveFresh('c1', LINK);
    await keepBoardLiveFresh('c1', LINK);
    await first;
    expect(calls.filter((call) => call.startsWith('mint'))).toHaveLength(1);
  });
});

describe('switching it off', () => {
  const off = OFF;

  it('stops the board reading it and revokes the key', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: LIVE };
    const result = await stopBoardLive(off);
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['clear cup', 'revoke 900/old']);
    expect(saved?.live).toBeUndefined();
  });

  it('counts a key that has already gone as gone', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: LIVE };
    revokeFails = new BotApiError(404, 'not_found', 'not found');
    expect((await stopBoardLive(off)).ok).toBe(true);
    expect(saved?.live).toBeUndefined();
  });

  it('keeps it on when it could not be undone, so it can be tried again', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: LIVE };
    revokeFails = new BotApiError(500, 'internal', 'bot down');
    const result = await stopBoardLive(off);
    expect(result).toEqual({ ok: false, error: 'bot down' });
    expect(saved?.live).toEqual(LIVE);
  });

  it('forgets it anyway when the link is going, saying what was not undone', async () => {
    saved = { slug: 'cup', salt: 'c2FsdA', live: LIVE };
    clearFails = new Error('offline');
    const result = await stopBoardLive({ ...off, forget: true });
    expect(result.ok).toBe(false);
    expect(saved?.live).toBeUndefined();
    expect(calls).toEqual(['clear cup', 'revoke 900/old']);
  });
});
