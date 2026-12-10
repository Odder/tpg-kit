/**
 * The TPG bot's posts, through the real host store: real IndexedDB (fake-indexeddb)
 * and tabs that are separate copies of the store, as in host-sync.solid.test.ts.
 * lib/host/bot/adapter.test.ts has the rules of a row. This has where they land.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { BotLink } from '@tpg-kit/scoring';
import type { BotSubmission } from '@tpg-kit/client';
import { contextToYaml } from '@tpg-kit/scoring';
import { toDatetimeLocal } from '@tpg-kit/scoring';
import { createServerRegistry, type TpgServer } from '@tpg-kit/base';

// The flags, from their overrides in localStorage (`tpg_flags`). The shell's come from the site install
// (startFlags), which no tab here runs.
vi.mock('@tpg-kit/shell/flags', async (original) => ({
  ...(await original<object>()),
  flagEnabled: (name: string) => (JSON.parse(localStorage.getItem('tpg_flags') ?? '{}') as Record<string, boolean>)[name] ?? false,
}));

/**
 * The site, signed in: the site's real client with a Discord token, over the global fetch the cases
 * stub, and a servers registry of `servers`. Each tab (a fresh module registry) gets its own client,
 * from that registry's @tpg-kit/client: the store's `instanceof BotApiError` reads the errors it throws.
 */
const signedInSite =
  (servers: TpgServer[] = []) =>
  async (original: () => Promise<object>) => {
    const { createApiClient } = await import('@tpg-kit/client');
    const client = createApiClient({
      baseUrl: 'https://worker.example.invalid',
      botUrl: 'https://bot.example.invalid',
      getToken: async () => 'a discord token',
      refresh: async () => false,
    });
    const registry = createServerRegistry(servers);
    return { ...(await original()), siteApi: () => client, siteServers: () => registry, siteOrigin: () => 'https://site.example.invalid' };
  };

type Host = typeof import('./host');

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

beforeEach(() => {
  (globalThis as any).indexedDB = new IDBFactory();
  (globalThis as any).IDBKeyRange = IDBKeyRange;
  LS.clear();
  LS.set('tpg_host_v2', '1');
});

async function openTab(): Promise<Host> {
  vi.resetModules();
  const host = await import('./host');
  await host.startHostStore();
  return host;
}

/** A view (a memo, a signal) shows a write at Solid's next flush, a microtask later: where a page reads it. */
const shown = () => new Promise<void>((resolve) => queueMicrotask(resolve));

async function settle(...tabs: Host[]): Promise<void> {
  await Promise.all(tabs.map((tab) => tab.flushHost()));
  await sleep(60);
}

const LINK: BotLink = { guildId: '900', gameId: 'g1', seasonId: 's1', threadId: '901', guildName: 'A server', gameTitle: 'A game', seasonNumber: 3 };
const SAM = { id: 'bp1', discordUserId: '111', username: 'sam_example', globalName: 'Sam', nick: null };

const sub = (overrides: Partial<BotSubmission> = {}): BotSubmission => ({
  id: 's1',
  history: 'first',
  print: 'abcd·ef01',
  messageId: 'm1',
  author: SAM,
  postedAt: '2027-01-01T10:00:00.000Z',
  timing: 'on_time',
  isForward: false,
  status: 'seen',
  reason: null,
  editedAfterReview: false,
  heldEdit: false,
  flood: false,
  version: 1,
  text: 'Here it is',
  entries: [
    { id: 'e1', position: 0, corrected: null, effective: { lat: 1.5, lon: 2.5, player: SAM }, observedName: null, viaMention: false, sourceLine: '1.5, 2.5' },
  ],
  photos: [{ id: 'ph1', isSpoiler: false, state: 'stored' }],
  ...overrides,
});

/** A tab on a new context linked to the bot, with its round taking posts from the bot's r1. */
async function linkedTab(): Promise<Host> {
  const tab = await openTab();
  tab.switchContext(tab.createContext('Linked').id);
  await settle(tab);
  tab.setBotLink(LINK);
  tab.setBotRound(tab.claimContext(), 'r1');
  await settle(tab);
  return tab;
}

async function yamlOf(tab: Host): Promise<string> {
  await tab.flushHost();
  const saved = await tab.committedContext(tab.claimContext().id);
  if (!saved) throw new Error('not saved');
  return contextToYaml(saved.config, saved.players);
}

describe('a linked round', () => {
  it('takes new posts, and they survive a reload', async () => {
    const tab = await linkedTab();
    expect(tab.applyBotRound(tab.claimContext(), [sub()])).toBe('applied');
    expect(tab.threadMessages().map((row) => row.id)).toEqual(['s1']);
    await settle(tab);
    const again = await openTab();
    again.switchContext(tab.claimContext().id);
    await settle(again);
    expect(again.threadMessages()[0]).toMatchObject({ source: 'bot', fingerprint: 'bot:m1', bot: { status: 'seen' } });
    expect(again.viewedRound()?.botRoundId).toBe('r1');
    expect(again.botLink()).toEqual(LINK);
  });

  it('writes nothing when nothing changed, so backup hashes hold', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    const before = await yamlOf(tab);
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    expect(await yamlOf(tab)).toBe(before);
  });

  it('keeps Discord ids out of the export', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    expect(tab.players().find((player) => player.discordUserId === '111')?.id).toMatch(/^p-b-/);
    expect(await yamlOf(tab)).not.toContain('discordUserId');
  });

  it("mentions a player by their real account once it's known, for what goes through the bot", async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    expect(tab.discordPingTags()['sam']).toBe('111');
    // What a host copies or previews stays as it was.
    expect(tab.discordTags()['sam']).toBe('sam_example');
  });

  it('makes one copy when two tabs poll the same round', async () => {
    const first = await linkedTab();
    const second = await openTab();
    second.switchContext(first.claimContext().id);
    await settle(first, second);
    first.applyBotRound(first.claimContext(), [sub()]);
    second.applyBotRound(second.claimContext(), [sub()]);
    await settle(first, second);
    expect(first.threadMessages()).toHaveLength(1);
    expect(second.threadMessages()).toHaveLength(1);
  });

  it('writes to the round that asked, even if the tab has moved on', async () => {
    const tab = await linkedTab();
    const claim = tab.claimContext();
    await tab.startNextRound();
    await settle(tab);
    expect(tab.viewedRound()?.id).not.toBe(claim.roundId);
    // That round is locked now, by moving on, so it's reported rather than written to.
    expect(tab.applyBotRound(claim, [sub()])).toBe('locked');
    expect(tab.threadMessages()).toEqual([]);
  });

  it('has nowhere to write once the context has gone', async () => {
    const tab = await linkedTab();
    const claim = tab.claimContext();
    expect(tab.applyBotRound({ ...claim, id: 'nothing' }, [sub()])).toBe('gone');
  });

  it('says so when a post goes', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    tab.applyBotRound(tab.claimContext(), []);
    await shown();
    expect(tab.threadMessages()).toEqual([]);
    expect(tab.hostNotices().some((notice) => notice.text.includes('has gone from the bot'))).toBe(true);
  });

  it('says so when an edit takes a ruling with it', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await shown();
    const row = tab.threadMessages()[0];
    tab.updateThreadMessage(row.id, { entries: [{ ...row.entries[0], scoreAs: { kind: 'spot', coord: { lat: 8, lng: 8 } } }] });
    await settle(tab);
    const edited = {
      id: 'e2',
      position: 0,
      corrected: null,
      effective: { lat: 5, lon: 5, player: SAM },
      observedName: null,
      viaMention: false,
      sourceLine: '5, 5',
    };
    tab.applyBotRound(tab.claimContext(), [sub({ entries: [edited], version: 2 })]);
    await shown();
    expect(tab.threadMessages()[0].entries[0].scoreAs).toBeUndefined();
    expect(tab.hostNotices().some((notice) => notice.text.includes('no longer applies'))).toBe(true);
  });

  it('keeps a ruling through any other update', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await shown();
    const row = tab.threadMessages()[0];
    const ruling = { kind: 'spot' as const, coord: { lat: 8, lng: 8 } };
    tab.updateThreadMessage(row.id, { entries: [{ ...row.entries[0], scoreAs: ruling }], bonuses: { photo: 1 } });
    await settle(tab);
    tab.applyBotRound(tab.claimContext(), [sub({ status: 'verified', version: 2 })]);
    await shown();
    const after = tab.threadMessages()[0];
    expect(after.reviewed).toBe(true);
    expect(after.entries[0].scoreAs).toEqual(ruling);
    expect(after.bonuses).toEqual({ photo: 1 });
  });

  it("leaves no review record for a bot post, which isn't pasted again", async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await shown();
    const row = tab.threadMessages()[0];
    tab.updateThreadMessage(row.id, { bonuses: { photo: 1 } });
    await settle(tab);
    expect(tab.applyReviewRecords([{ ...row, excluded: true }])[0].excluded).toBe(true);
  });
});

describe('a locked round', () => {
  it('is never written to, and is reported once, not with a notice every poll', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    await tab.lockRound();
    await settle(tab);
    expect(tab.viewedRound()?.status).toBe('locked');
    const before = await yamlOf(tab);
    const noticesBefore = tab.hostNotices().length;
    expect(tab.applyBotRound(tab.claimContext(), [sub({ status: 'rejected', version: 2 })])).toBe('locked');
    await settle(tab);
    expect(await yamlOf(tab)).toBe(before);
    expect(tab.hostNotices()).toHaveLength(noticesBefore);
  });

  it('takes a decision from nobody, and says why', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    await tab.lockRound();
    await settle(tab);
    expect(tab.botRoundEditable(tab.claimContext())).toBe(false);
    await shown();
    expect(tab.hostNotices().some((notice) => notice.text.includes('is locked'))).toBe(true);
  });

  it('can be unlocked, after which posts that have gone do go', async () => {
    const tab = await linkedTab();
    tab.applyBotRound(tab.claimContext(), [sub()]);
    await settle(tab);
    await tab.lockRound();
    await settle(tab);
    tab.unlockRound(tab.viewedRound()!.id);
    await settle(tab);
    expect(tab.applyBotRound(tab.claimContext(), [])).toBe('applied');
    expect(tab.threadMessages()).toEqual([]);
  });
});

describe('copies of a linked context', () => {
  it("don't listen to the same game", async () => {
    const tab = await linkedTab();
    const id = tab.claimContext().id;
    tab.duplicateContext(id);
    await settle(tab);
    const copy = tab.contexts().find((each) => each.id !== id && each.name.includes('(copy)'));
    expect(copy).toBeDefined();
    tab.switchContext(copy!.id);
    await settle(tab);
    expect(tab.botLink()).toBeUndefined();
    expect(tab.viewedRound()?.botRoundId).toBeUndefined();
  });

  it("don't either when they come back in from a file: its rounds lose their bot rounds with the link", async () => {
    const tab = await linkedTab();
    const original = tab.claimContext().id;
    tab.markBotResultsPosted(original, tab.viewedRound()!.id);
    tab.markBotStartPost(original, tab.viewedRound()!.id, 'host');
    const yaml = await yamlOf(tab);
    expect(yaml).toContain('botRoundId: "r1"');
    expect(yaml).toContain('botResultsPosted: true');
    expect(yaml).toContain('botStartPost: "host"');
    expect(tab.importContextFromYaml(yaml)).toBe(true);
    await settle(tab);
    const copy = tab.contexts().find((each) => each.id !== original && each.name === 'Linked');
    expect(copy).toBeDefined();
    tab.switchContext(copy!.id);
    await settle(tab);
    expect(tab.botLink()).toBeUndefined();
    expect(tab.rounds().length).toBeGreaterThan(0);
    expect(tab.rounds().some((round) => round.botRoundId || round.botResultsPosted || round.botStartPost)).toBe(false);
  });
});

describe('what goes through the bot', () => {
  const sent: { action: string; body: Record<string, unknown> }[] = [];
  let answers: Record<string, () => Response> = {};

  beforeEach(() => {
    sent.length = 0;
    answers = {};
    vi.doMock('@tpg-kit/shell/api', signedInSite());
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/discord-token')) return Response.json({ token: 'a session', expiresIn: 3600 });
      const action = pathname.match(/\/actions\/(.+)$/)?.[1];
      if (!action) return Response.json({ error: { code: 'not_found', message: 'Nothing here.' } }, { status: 404 });
      sent.push({ action, body: JSON.parse(String(init?.body)) });
      return answers[action]?.() ?? Response.json({ roundId: 'r2', outcome: 'posted', pinged: 1 });
    });
  });

  /** A tab linked to the bot, its round not on the bot yet, and the actions as that tab has them. */
  async function tabWithActions() {
    const tab = await openTab();
    tab.switchContext(tab.createContext('Linked').id);
    await settle(tab);
    tab.setBotLink(LINK);
    await settle(tab);
    return { tab, bot: await import('./host-bot') };
  }

  it('opens a round with the text, its targets, and no quiet flag', async () => {
    const { tab, bot } = await tabWithActions();
    expect(await bot.botOpenRound({ text: 'Round 1 is on!' })).toBe(true);
    const { action, body } = sent[0];
    expect(action).toBe('round.open');
    expect(body).toMatchObject({ gameId: LINK.gameId, text: 'Round 1 is on!' });
    expect(body).toHaveProperty('targets');
    expect(body).not.toHaveProperty('quiet');
    expect(tab.viewedRound()?.botRoundId).toBe('r2');
  });

  it("opens quietly with no text, unless asked for the bot's own start message", async () => {
    const { bot } = await tabWithActions();
    await bot.botOpenRound({ announce: false });
    await bot.botOpenRound({ announce: true });
    expect(sent.map(({ body }) => body.quiet)).toEqual([true, false]);
    expect(sent.every(({ body }) => !('text' in body))).toBe(true);
  });

  it('closes a round with the text, or without', async () => {
    const { bot } = await tabWithActions();
    await bot.botCloseRound('That was round 1.');
    await bot.botCloseRound();
    expect(sent.map(({ action, body }) => [action, body.text])).toEqual([
      ['round.close', 'That was round 1.'],
      ['round.close', undefined],
    ]);
  });

  it("tells the host when a round closed but their words didn't go", async () => {
    const { tab, bot } = await tabWithActions();
    answers['round.close'] = () => Response.json({ outcome: 'none' });
    expect(await bot.botCloseRound('That was round 1.')).toBe(true);
    expect(tab.hostNotices().some((notice) => notice.text.includes("yours didn't go"))).toBe(true);
  });

  it("doesn't mention it when nothing was to be said", async () => {
    const { tab, bot } = await tabWithActions();
    answers['round.close'] = () => Response.json({ outcome: 'none' });
    const before = tab.hostNotices().length;
    await bot.botCloseRound();
    expect(tab.hostNotices()).toHaveLength(before);
  });

  it('sends a reminder with its text and who to ping', async () => {
    const { bot } = await tabWithActions();
    await bot.botRemind('Still waiting on <@111>', ['111']);
    expect(sent[0]).toMatchObject({ action: 'round.remind', body: { text: 'Still waiting on <@111>', userIds: ['111'], confirmed: true } });
  });

  it('sends anything else as a post', async () => {
    const { bot } = await tabWithActions();
    await bot.botAnnounce('A hint for you all');
    expect(sent[0]).toMatchObject({ action: 'round.announce', body: { gameId: LINK.gameId, text: 'A hint for you all' } });
  });

  it("shows the host the bot's own words when it refuses", async () => {
    const { tab, bot } = await tabWithActions();
    answers['round.announce'] = () => Response.json({ error: { code: 'forbidden', message: 'Custom posts are off in this server.' } }, { status: 403 });
    expect(await bot.botAnnounce('A hint')).toBe(false);
    expect(tab.hostNotices().some((notice) => notice.text.includes('Custom posts are off'))).toBe(true);
  });
});

describe('running a game on the bot', () => {
  /** A server this site knows, and a thread in it (D18: made-up ids, in groups of six). */
  const CG = '900000' + '000000' + '000001';
  const THREAD = '900000' + '000000' + '000002';
  type Round = { id: string; ordinal: number; title: string; status: 'scheduled' | 'open' | 'closed' };
  const sent: { action: string; body: Record<string, any> }[] = [];
  let answers: Record<string, (body: Record<string, any>) => Response> = {};
  /** The bot's rounds this season, as GET /seasons/:id has them. */
  let season: Round[] = [];
  /** More about a season, by its id: its status once it has ended. */
  let seasonInfo: Record<string, Record<string, unknown>> = {};
  /** The season (and with it, unless `games` says otherwise, the game) isn't there any more. */
  let seasonGone = false;
  let games: Record<string, Record<string, unknown>> = {};
  let botRounds: Record<string, object> = {};
  let posts: BotSubmission[] = [];

  beforeEach(() => {
    LS.set('tpg_flags', JSON.stringify({ botHook: true }));
    sent.length = 0;
    answers = {};
    season = [];
    seasonInfo = {};
    seasonGone = false;
    games = {};
    botRounds = {};
    posts = [];
    vi.doMock('@tpg-kit/shell/api', signedInSite([{ id: CG, label: 'CG', name: 'The CG server', aliases: [] }]));
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url);
      const not = () => Response.json({ error: { code: 'not_found', message: "I can't find that." } }, { status: 404 });
      if (pathname.endsWith('/auth/discord-token')) return Response.json({ token: 'a session', expiresIn: 3600 });
      const action = pathname.match(/\/actions\/(.+)$/)?.[1];
      if (action) {
        const body = JSON.parse(String(init?.body));
        sent.push({ action, body });
        return answers[action]?.(body) ?? Response.json({ ok: true });
      }
      if (pathname.endsWith('/v1/me'))
        return Response.json({ userId: 'u1', servers: [{ id: CG, name: 'The CG server', admin: false, canHost: true, games: [] }] });
      let match: RegExpMatchArray | null;
      if ((match = pathname.match(/\/seasons\/([^/]+)$/)))
        return seasonGone ? not() : Response.json({ id: match[1], number: 3, status: 'active', ended_at: null, ...seasonInfo[match[1]], rounds: season });
      if (pathname.match(/\/rounds\/[^/]+\/submissions$/)) return Response.json({ submissions: posts, nextCursor: null });
      if ((match = pathname.match(/\/rounds\/([^/]+)$/))) return botRounds[match[1]] ? Response.json(botRounds[match[1]]) : not();
      if (pathname.endsWith('/round-posts'))
        return Response.json({ start: { on: true, text: 'Round 2 has started.' }, end: { on: true, text: 'Round 2 is over.' } });
      if ((match = pathname.match(/\/games\/([^/]+)$/))) return games[match[1]] ? Response.json(games[match[1]]) : not();
      return not();
    });
  });

  async function tabNamed(name = 'Linked') {
    const tab = await openTab();
    tab.switchContext(tab.createContext(name).id);
    await settle(tab);
    return { tab, bot: await import('./host-bot') };
  }

  /** A linked tab whose round takes its posts from the bot's r1, open there, and known to be. */
  async function playing() {
    const { tab, bot } = await tabNamed();
    tab.setBotLink(LINK);
    tab.setBotRound(tab.claimContext(), 'r1');
    season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'open' }];
    await settle(tab);
    await bot.syncBotNow();
    return { tab, bot };
  }

  const inHours = (hours: number) => toDatetimeLocal(Date.now() + hours * 3_600_000);

  describe('linking a context', () => {
    it('to a game already on the bot, named after the game, in its running season', async () => {
      games.g1 = {
        id: 'g1',
        title: 'Big Game',
        status: 'active',
        seasons: [
          { id: 's0', number: 2, title: null, status: 'ended', thread_id: '901' },
          { id: 's1', number: 3, title: null, status: 'active', thread_id: '901' },
        ],
      };
      const { tab, bot } = await tabNamed('Linked');
      // A round still listening to a round of some other game.
      tab.setBotRound(tab.claimContext(), 'elsewhere');
      const result = await bot.botConnectGame(CG, 'g1', 'game');
      await bot.flushBotPushes();
      await settle(tab);
      const link = { guildId: CG, gameId: 'g1', seasonId: 's1', threadId: '901', guildName: 'The CG server', gameTitle: 'Big Game', seasonNumber: 3 };
      expect(result).toEqual({ ok: true, link });
      expect(tab.botLink()).toEqual(link);
      expect(tab.activeContextName()).toBe('Big Game');
      expect([tab.working.season, tab.working.discordServer, tab.working.discordThreadUrl]).toEqual([3, 'CG', `https://discord.com/channels/${CG}/901`]);
      expect(bot.botLinkedFields()).toEqual(['season', 'discordServer', 'discordThreadUrl']);
      expect(tab.viewedRound()?.botRoundId).toBeUndefined();
      // Renaming this context to the game's name sends nothing back.
      expect(sent).toEqual([]);
    });

    it('to a game between seasons, starting its next one, and naming the game after the context', async () => {
      const ended = { id: 's1', number: 3, title: null, status: 'ended', thread_id: '901' };
      games.g1 = { id: 'g1', title: 'Big Game', status: 'active', seasons: [ended] };
      answers['season.create'] = () => {
        games.g1 = { ...games.g1, seasons: [ended, { id: 's2', number: 4, title: 'Autumn', status: 'active', thread_id: '901' }] };
        return Response.json({ ok: true, seasonId: 's2', number: 4, gameTitle: 'Big Game' });
      };
      answers['game.rename'] = (body) => Response.json({ ok: true, title: String(body.title).trim() });
      const { tab, bot } = await tabNamed('My Comp');
      const result = await bot.botConnectGame('900', 'g1', 'context');
      await bot.flushBotPushes();
      await settle(tab);
      expect(sent).toEqual([
        { action: 'season.create', body: { gameId: 'g1' } },
        { action: 'game.rename', body: { gameId: 'g1', title: 'My Comp' } },
      ]);
      expect(result.ok && result.link).toMatchObject({ seasonId: 's2', seasonNumber: 4, gameTitle: 'My Comp', threadId: '901' });
      expect(tab.activeContextName()).toBe('My Comp');
      expect(tab.working.season).toBe(4);
      // Not a server this site knows, so the board's server stays the host's to set.
      expect(tab.working.discordServer).toBeUndefined();
      expect(bot.botLinkedFields()).toEqual(['season', 'discordThreadUrl']);
    });

    it('by starting a game in a thread, named after the context', async () => {
      const thread = `https://discord.com/channels/${CG}/${THREAD}`;
      answers['game.create'] = (body) => Response.json({ ok: true, gameId: 'g9', title: body.title, seasonId: 's9', seasonNumber: 1, threadId: THREAD });
      const { tab, bot } = await tabNamed('Linked');
      const result = await bot.botCreateGame(thread);
      await settle(tab);
      expect(sent).toEqual([{ action: 'game.create', body: { thread, title: 'Linked' } }]);
      expect(result).toEqual({
        ok: true,
        link: { guildId: CG, gameId: 'g9', seasonId: 's9', threadId: THREAD, guildName: 'The CG server', gameTitle: 'Linked', seasonNumber: 1 },
      });
      expect([tab.working.season, tab.working.discordServer, tab.working.discordThreadUrl]).toEqual([1, 'CG', thread]);
    });

    it("shows a game another competition here runs as taken, and won't connect it twice", async () => {
      games.g1 = { id: 'g1', title: 'A game', status: 'active', seasons: [{ id: 's1', number: 3, title: null, status: 'active', thread_id: '901' }] };
      const { tab, bot } = await tabNamed('First');
      const first = tab.claimContext().id;
      tab.setBotLink(LINK);
      tab.switchContext(tab.createContext('Second').id);
      await settle(tab);
      expect(tab.activeContextName()).toBe('Second');
      expect(bot.botGamesInUse()).toEqual(new Map([['900␟g1', 'First']]));
      expect(await bot.botConnectGame('900', 'g1', 'game')).toEqual({
        ok: false,
        message: expect.stringContaining('“First” is already connected to that game'),
      });
      await settle(tab);
      expect(sent).toEqual([]);
      expect(tab.botLink()).toBeUndefined();
      // Its own game isn't taken from where it's connected.
      tab.switchContext(first);
      await shown();
      expect(bot.botGamesInUse().size).toBe(0);
    });

    it("says why a game couldn't start, in the bot's words when they're the bot's", async () => {
      const { tab, bot } = await tabNamed('Linked');
      expect(await bot.botCreateGame('the thread')).toMatchObject({ ok: false });
      expect(await bot.botCreateGame(THREAD)).toEqual({ ok: false, message: expect.stringContaining('which server') });
      expect(sent).toEqual([]);
      answers['game.create'] = () => Response.json({ error: { code: 'invalid', message: 'That thread already has a game.' } }, { status: 422 });
      expect(await bot.botCreateGame(`https://discord.com/channels/${CG}/${THREAD}`)).toEqual({ ok: false, message: 'That thread already has a game.' });
      await settle(tab);
      expect(tab.botLink()).toBeUndefined();
    });
  });

  describe('keeping the bot in step', () => {
    it('renames the game when the context is renamed here, once the typing stops', async () => {
      answers['game.rename'] = (body) => Response.json({ ok: true, title: String(body.title).trim() });
      const { tab, bot } = await playing();
      tab.setActiveContextName('R');
      tab.setActiveContextName('Re');
      tab.setActiveContextName('Renamed ');
      expect(sent).toEqual([]);
      await bot.flushBotPushes();
      await settle(tab);
      expect(sent).toEqual([{ action: 'game.rename', body: { gameId: 'g1', title: 'Renamed' } }]);
      expect(tab.botLink()?.gameTitle).toBe('Renamed');
      tab.setActiveContextName('Renamed');
      await bot.flushBotPushes();
      expect(sent).toHaveLength(1);
    });

    it('sends a burst of target and end-time edits as one update, a moment later', async () => {
      const { tab, bot } = await playing();
      const id = tab.hostTargets.targets[0].id;
      tab.hostTargets.updateTargetInput(id, '1.5, 2');
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: inHours(3) });
      tab.hostTargets.updateTargetInput(id, '1.5, 2.5');
      expect(sent).toEqual([]);
      await sleep(bot.BOT_PUSH_DEBOUNCE_MS + 400);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        action: 'round.update',
        body: { gameId: 'g1', roundId: 'r1', targets: [{ type: 'point', at: { lat: 1.5, lon: 2.5 } }] },
      });
      expect(Object.keys(sent[0].body).sort()).toEqual(['gameId', 'lastsMs', 'roundId', 'targets']);
      // The end time drops its seconds (up to 60 s) and the update goes a debounce later.
      expect(sent[0].body.lastsMs).toBeGreaterThan(3 * 3_600_000 - 60_000 - bot.BOT_PUSH_DEBOUNCE_MS - 5_000);
      expect(sent[0].body.lastsMs).toBeLessThanOrEqual(3 * 3_600_000);
      // The same again changes nothing there, so nothing goes.
      tab.hostTargets.updateTargetInput(id, '1.5, 2.5');
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: tab.viewedRound()!.endTime });
      await bot.flushBotPushes();
      expect(sent).toHaveLength(1);
    });

    it('sends only from the tab that made the change', async () => {
      const { tab, bot } = await playing();
      const other = await openTab();
      other.switchContext(tab.claimContext().id);
      const otherBot = await import('./host-bot');
      await settle(tab, other);
      tab.renameRound(tab.viewedRound()!.id, 'The opener');
      await settle(tab, other);
      expect(other.viewedRound()?.name).toBe('The opener');
      await otherBot.flushBotPushes();
      expect(sent).toEqual([]);
      await bot.flushBotPushes();
      expect(sent).toEqual([{ action: 'round.update', body: { gameId: 'g1', roundId: 'r1', title: 'The opener' } }]);
    });

    it('never sends a locked round, nor an end time to a round that has closed', async () => {
      const { tab, bot } = await playing();
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'closed' }];
      await bot.syncBotNow();
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: inHours(3) });
      await bot.flushBotPushes();
      await tab.lockRound();
      await settle(tab);
      tab.renameRound(tab.viewedRound()!.id, 'Too late');
      await bot.flushBotPushes();
      expect(sent).toEqual([]);
    });

    it("tells the host when an end time can't go to the bot, which keeps the one it has", async () => {
      const { tab, bot } = await playing();
      season = [
        { id: 'r1', ordinal: 1, title: 'Round 1', status: 'open', closes_at: new Date(Date.now() + 5 * 3_600_000).toISOString() } as (typeof season)[number],
      ];
      await bot.syncBotNow();
      const still = () => tab.hostNotices().filter((notice) => notice.text.startsWith('Round 1 still closes on Discord on '));
      // One the bot takes goes, with nothing said.
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: inHours(5) });
      await bot.flushBotPushes();
      expect(sent.map((each) => each.action)).toEqual(['round.update']);
      expect(still()).toHaveLength(0);

      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: '' });
      await bot.flushBotPushes();
      expect(still()).toHaveLength(1);
      tab.dismissHostNotice(still()[0].id);
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: toDatetimeLocal(Date.now() - 3_600_000) });
      await bot.flushBotPushes();
      expect(still()).toHaveLength(1);
      expect(sent).toHaveLength(1);
    });

    it('takes that notice down once the end here is the one the bot has again, or the bot takes a new one', async () => {
      const { tab, bot } = await playing();
      const closes = Date.now() + 5 * 3_600_000;
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'open', closes_at: new Date(closes).toISOString() } as (typeof season)[number]];
      await bot.syncBotNow();
      const id = tab.viewedRound()!.id;
      const still = () => tab.hostNotices().filter((notice) => notice.text.startsWith('Round 1 still closes on Discord on '));
      const theBots = toDatetimeLocal(closes);
      tab.setRoundTimes(id, { endTime: theBots });
      await bot.flushBotPushes();
      expect(sent).toHaveLength(1);

      // Cleared, then put back as it was: nothing to send, and nothing left to say.
      tab.setRoundTimes(id, { endTime: '' });
      await bot.flushBotPushes();
      expect(still()).toHaveLength(1);
      tab.setRoundTimes(id, { endTime: theBots });
      await bot.flushBotPushes();
      expect(sent).toHaveLength(1);
      expect(still()).toHaveLength(0);

      // Cleared again, then a new end the bot takes.
      tab.setRoundTimes(id, { endTime: '' });
      await bot.flushBotPushes();
      expect(still()).toHaveLength(1);
      tab.setRoundTimes(id, { endTime: inHours(7) });
      await bot.flushBotPushes();
      expect(sent).toHaveLength(2);
      expect(still()).toHaveLength(0);
    });

    it("tells the host when the bot won't take a change", async () => {
      answers['round.update'] = () => Response.json({ error: { code: 'invalid', message: 'That season has ended.' } }, { status: 422 });
      const { tab, bot } = await playing();
      tab.renameRound(tab.viewedRound()!.id, 'The opener');
      await bot.flushBotPushes();
      expect(tab.hostNotices().some((notice) => notice.text === "I couldn't update Round 1 on the bot: That season has ended.")).toBe(true);
    });
  });

  describe('a round opened from Discord', () => {
    const area = {
      type: 'area',
      area: [
        { lat: 0, lon: 0 },
        { lat: 0, lon: 1 },
        { lat: 1, lon: 1 },
      ],
    };

    function openOnDiscord(hoursLeft: number, title = 'Round 5'): Date {
      const closes = new Date(Date.now() + hoursLeft * 3_600_000);
      closes.setSeconds(0, 0);
      season = [{ id: 'r5', ordinal: 5, title, status: 'open' }];
      botRounds.r5 = {
        id: 'r5',
        ordinal: 5,
        title,
        status: 'open',
        opens_at: new Date().toISOString(),
        closes_at: closes.toISOString(),
        targets: [
          { id: 't1', position: 1, geometry: { type: 'point', at: { lat: 1.5, lon: 2.5 } }, visibility: 'hidden', ext: { shape: 'circle', radiusKm: 3 } },
          { id: 't2', position: 2, geometry: area, visibility: 'public', ext: null },
        ],
      };
      return closes;
    }

    it('brings its targets and end time over to the round being played, and says what it left out', async () => {
      const { tab, bot } = await tabNamed();
      tab.setBotLink(LINK);
      await settle(tab);
      const closes = openOnDiscord(5);
      await bot.syncBotNow();
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r5');
      expect(tab.liveTargets()).toEqual([{ coord: { lat: 1.5, lng: 2.5 }, radius: 3 }]);
      expect(tab.hostTargets.targetMode()).toBe('circle');
      expect(tab.viewedRound()?.endTime).toBe(toDatetimeLocal(closes.getTime()));
      expect(tab.hostNotices().some((notice) => notice.text.includes('left out an area'))).toBe(true);
      // Taking them sends nothing back.
      await bot.flushBotPushes();
      expect(sent).toEqual([]);
    });

    it('keeps what the host already set', async () => {
      const { tab, bot } = await tabNamed();
      tab.setBotLink(LINK);
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '7, 8');
      const mine = inHours(30);
      tab.setRoundTimes(tab.viewedRound()!.id, { endTime: mine });
      tab.renameRound(tab.viewedRound()!.id, 'My round');
      await settle(tab);
      openOnDiscord(5, 'Bonus round');
      await bot.syncBotNow();
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r5');
      expect(tab.liveTargets()).toEqual([{ coord: { lat: 7, lng: 8 } }]);
      expect(tab.viewedRound()?.endTime).toBe(mine);
      expect(tab.viewedRound()?.name).toBe('My round');
    });

    it("takes the bot's title as the round's name, once: from then on the name here goes to the bot", async () => {
      const { tab, bot } = await tabNamed();
      tab.setBotLink(LINK);
      await settle(tab);
      openOnDiscord(5, 'Bonus round');
      await bot.syncBotNow();
      await settle(tab);
      expect(tab.viewedRound()?.name).toBe('Bonus round');
      expect(tab.hostNotices().some((notice) => notice.text.includes('its name (“Bonus round”)'))).toBe(true);
      await bot.flushBotPushes();
      expect(sent).toEqual([]);
      tab.renameRound(tab.viewedRound()!.id, 'Bonus round, again');
      await bot.flushBotPushes();
      expect(sent).toEqual([{ action: 'round.update', body: { gameId: 'g1', roundId: 'r5', title: 'Bonus round, again' } }]);
    });

    it("doesn't take the bot's own \"Round N\" as a name: its numbers needn't be this competition's", async () => {
      const { tab, bot } = await tabNamed();
      tab.setBotLink(LINK);
      await settle(tab);
      openOnDiscord(5);
      await bot.syncBotNow();
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r5');
      expect(tab.viewedRound()?.name).toBeUndefined();
    });
  });

  describe('starting and ending rounds', () => {
    it("closes the round left open, then opens the next with its targets, end time and the host's words", async () => {
      const { tab, bot } = await playing();
      await tab.startNextRound();
      await settle(tab);
      const round = tab.viewedRound()!;
      expect(round.index).toBe(2);
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      tab.setRoundTimes(round.id, { endTime: inHours(3) });
      await settle(tab);
      expect(bot.roundStep().primary).toMatchObject({ id: 'start', label: 'Start round 2' });
      // Nothing to keep in step while it isn't on the bot.
      await bot.flushBotPushes();
      expect(sent).toEqual([]);

      const plan = await bot.botStartPlan();
      expect(plan).toMatchObject({
        roundId: round.id,
        title: 'Round 2',
        targets: [{ type: 'point', at: { lat: 10, lon: 20 } }],
        textSource: 'template',
        closesFirst: { id: 'r1', title: 'Round 1' },
        problems: [],
        blocked: null,
      });
      expect(plan.text).toContain('New TPG round');
      expect(plan.text).toContain('10');

      answers['round.close'] = () => {
        season = season.map((each) => ({ ...each, status: 'closed' as const }));
        return Response.json({ outcome: 'posted' });
      };
      answers['round.open'] = () => {
        season = [...season, { id: 'r2', ordinal: 2, title: 'Round 2', status: 'open' }];
        return Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      };
      expect(await bot.botStartRound(plan)).toBe(true);
      expect(sent.map((each) => each.action)).toEqual(['round.close', 'round.open']);
      // Closed with the bot's own line, if the game has it on: none of the host's words.
      expect(sent[0].body).toEqual({ gameId: 'g1' });
      expect(sent[1].body).toMatchObject({ gameId: 'g1', title: 'Round 2', targets: plan.targets, text: plan.text });
      expect(sent[1].body).not.toHaveProperty('quiet');
      expect(sent[1].body.lastsMs).toBeGreaterThan(3 * 3_600_000 - 61_000);
      expect(sent[1].body.lastsMs).toBeLessThanOrEqual(3 * 3_600_000);
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r2');

      await bot.syncBotNow();
      expect(bot.roundStep().primary).toMatchObject({ id: 'finish', parts: ['close', 'lock', 'post'] });
      expect(bot.roundStep().secondary).toMatchObject({ id: 'end', endsAt: tab.viewedRound()!.endTime });
      // What was opened is what's here, so nothing follows it.
      await bot.flushBotPushes();
      expect(sent).toHaveLength(2);
    });

    it('leaves the words to the bot when the host has no start message', async () => {
      const { tab, bot } = await playing();
      await tab.startNextRound();
      await settle(tab);
      tab.setAnnouncements(tab.announcements().filter((each) => !each.template.includes('{targets}')));
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      await settle(tab);
      const plan = await bot.botStartPlan();
      expect([plan.text, plan.textSource]).toEqual(['Round 2 has started.', 'bot']);
      expect(plan.problems).toEqual(['No end time: it stays open until you end it.']);
      answers['round.open'] = () => Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      await bot.botStartRound(plan);
      const open = sent.find((each) => each.action === 'round.open')!;
      expect(open.body).not.toHaveProperty('text');
      expect(open.body).not.toHaveProperty('lastsMs');
      await bot.flushBotPushes();
    });

    it('plans a round set up ahead as the next one, so moving on and opening it is one step', async () => {
      const { tab, bot } = await playing();
      const ahead = tab.addRound();
      await settle(tab);
      tab.selectRound(ahead.id);
      await shown();
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      tab.backToCurrent();
      await settle(tab);
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'closed' }];
      expect(await tab.lockRound()).toBe(true);
      await settle(tab);
      await bot.syncBotNow();
      expect(bot.roundStep().secondary).toMatchObject({ id: 'next', round: 2, opensOnBot: true });

      // Planned from round 1, before anything moves: what the round bar's one confirm shows.
      const plan = await bot.botStartPlan(ahead.id);
      expect(plan).toMatchObject({
        roundId: ahead.id,
        title: 'Round 2',
        targets: [{ type: 'point', at: { lat: 10, lon: 20 } }],
        closesFirst: null,
        blocked: null,
      });
      expect(tab.viewedRound()?.index).toBe(1);
      expect(sent).toEqual([]);

      await tab.startNextRound();
      await settle(tab);
      expect(tab.currentRound()?.id).toBe(ahead.id);
      answers['round.open'] = () => Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      expect(await bot.botStartRound(plan)).toBe(true);
      expect(sent.map((each) => each.action)).toEqual(['round.open']);
      expect(sent[0].body).toMatchObject({ title: 'Round 2', targets: plan.targets });
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r2');
      await bot.flushBotPushes();
    });

    it("plans nothing for a round that isn't there", async () => {
      const { bot } = await playing();
      expect((await bot.botStartPlan('gone')).blocked).toBe('There is no round to start.');
    });

    it("won't start a round that's already on the bot", async () => {
      const { tab, bot } = await playing();
      expect(await bot.botStartRound()).toBe(false);
      expect(sent).toEqual([]);
      expect(tab.hostNotices().some((notice) => notice.text === 'Round 1 is already open on Discord.')).toBe(true);
    });

    it("ends a round with the host's end message, sending any change still waiting first", async () => {
      const { tab, bot } = await playing();
      tab.addAnnouncement({ id: 'over', name: 'Round over', template: "Time's up for round {round}!", targetLine: '', resultLine: '' });
      tab.renameRound(tab.viewedRound()!.id, 'The opener');
      await settle(tab);
      const plan = await bot.botEndPlan();
      expect(plan).toMatchObject({ closes: { id: 'r1', title: 'Round 1' }, text: "Time's up for round 1!", textSource: 'template', blocked: null });
      answers['round.close'] = () => Response.json({ outcome: 'posted' });
      expect(await bot.botEndRound()).toBe(true);
      expect(sent.map((each) => [each.action, each.body.text])).toEqual([
        ['round.update', undefined],
        ['round.close', "Time's up for round 1!"],
      ]);
    });
  });

  describe('finishing a round in one step', () => {
    const closes = () => {
      answers['round.close'] = () => {
        season = season.map((each) => ({ ...each, status: 'closed' as const }));
        return Response.json({ outcome: 'posted' });
      };
    };
    /** A linked tab with a round to finish: open on the bot, with a verified post and a results message. */
    async function ready(results = true) {
      const { tab, bot } = await tabNamed();
      // Set up before it's on the bot, so nothing is left waiting to go there.
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      if (!results) tab.setAnnouncements(tab.announcements().filter((each) => !/\{(podium|results|winner)/.test(each.template)));
      await settle(tab);
      tab.setBotLink(LINK);
      tab.setBotRound(tab.claimContext(), 'r1');
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'open' }];
      posts = [sub({ status: 'verified' })];
      await settle(tab);
      await bot.syncBotNow();
      await settle(tab);
      closes();
      return { tab, bot };
    }

    it('closes it on Discord, locks it and posts the results, in that order', async () => {
      const { tab, bot } = await ready();
      expect(bot.roundStep().primary).toMatchObject({ id: 'finish', label: 'Finish round', parts: ['close', 'lock', 'post'] });

      const plan = await bot.botFinishPlan();
      expect(plan.close?.closes?.id).toBe('r1');
      expect(plan.results?.text).toContain('Round 1 podium');
      expect(plan.board).toBeNull();
      expect(plan.problems).toEqual([]);

      expect(await bot.finishRound(plan)).toBe(true);
      await settle(tab);
      expect(sent.map((each) => each.action)).toEqual(['round.close', 'round.post_results']);
      expect(sent[1].body.text).toBe(plan.results!.text);
      expect(tab.viewedRound()).toMatchObject({ status: 'locked', botResultsPosted: true });
      await vi.waitFor(() => expect(bot.roundStep().primary?.id).toBe('next'));
    });

    it('warns about posts waiting for a look, and goes on what the host confirmed', async () => {
      const { tab, bot } = await ready();
      posts = [sub()];
      await bot.syncBotNow();
      await settle(tab);
      const plan = await bot.botFinishPlan();
      expect(plan.problems.join(' ')).toContain('1 post is still waiting');
      expect(await bot.finishRound(plan)).toBe(true);
      expect(tab.viewedRound()?.status).toBe('locked');
    });

    it('plans from the round as it is once the bot has answered, not as it was when asked', async () => {
      const { tab, bot } = await ready();
      const planning = bot.botFinishPlan();
      // The plan is out asking the bot whether the round is still open. Meanwhile a post comes in, as the sync brings one.
      posts = [...posts, sub({ id: 's2', messageId: 'm2', status: 'seen', text: 'Just in time' })];
      expect(tab.applyBotRound(tab.claimContext(), posts)).toBe('applied');
      const plan = await planning;
      expect(plan.waiting).toEqual(['s2']);
      expect(plan.problems.join(' ')).toContain('1 post is still waiting');
    });

    it('stops before the lock when another post came in as it closed', async () => {
      const { tab, bot } = await ready();
      const plan = await bot.botFinishPlan();
      posts = [...posts, sub({ id: 's2', messageId: 'm2', status: 'seen', text: 'Just in time' })];
      expect(await bot.finishRound(plan)).toBe(false);
      await settle(tab);
      expect(tab.viewedRound()?.status).toBe('active');
      expect(sent.map((each) => each.action)).toEqual(['round.close']);
      expect(tab.hostNotices().some((notice) => notice.text.includes('Another post came in'))).toBe(true);
      // It's closed now, so the bar goes to review, then the rest.
      await vi.waitFor(() => expect(bot.roundStep().primary).toMatchObject({ id: 'review', count: 1 }));
      expect(bot.roundStep().secondary).toMatchObject({ id: 'finish', parts: ['lock', 'post'] });
    });

    it("stops and says so when it can't close on Discord, with nothing else done", async () => {
      const { tab, bot } = await ready();
      const plan = await bot.botFinishPlan();
      answers['round.close'] = () => Response.json({ error: { code: 'internal', message: 'Hold on.' } }, { status: 500 });
      expect(await bot.finishRound(plan)).toBe(false);
      expect(tab.viewedRound()?.status).toBe('active');
      expect(sent.map((each) => each.action)).toEqual(['round.close']);
      expect(tab.hostNotices().some((notice) => notice.text.includes("couldn't close") && notice.text.includes('Hold on'))).toBe(true);
      await vi.waitFor(() => expect(bot.roundStep().primary?.id).toBe('finish'));
    });

    it('leaves a results post that failed for the bar to pick up', async () => {
      const { tab, bot } = await ready();
      const plan = await bot.botFinishPlan();
      answers['round.post_results'] = () => Response.json({ error: { code: 'internal', message: 'Slow down.' } }, { status: 500 });
      expect(await bot.finishRound(plan)).toBe(false);
      await settle(tab);
      expect(tab.viewedRound()?.status).toBe('locked');
      expect(tab.viewedRound()?.botResultsPosted).toBeUndefined();
      expect(tab.hostNotices().some((notice) => notice.text.includes("results didn't go"))).toBe(true);
      await vi.waitFor(() => expect(bot.roundStep().primary?.id).toBe('postResults'));
    });

    it("tells the host when the results changed from what they saw, and doesn't post them", async () => {
      const { tab, bot } = await ready();
      const plan = await bot.botFinishPlan();
      expect(await bot.finishRound({ ...plan, results: { ...plan.results!, text: 'Something else' } })).toBe(false);
      await settle(tab);
      expect(tab.viewedRound()?.status).toBe('locked');
      expect(sent.map((each) => each.action)).toEqual(['round.close']);
      expect(tab.hostNotices().some((notice) => notice.text.includes("didn't post them"))).toBe(true);
    });

    it('says what was missing when there is no results message, and still locks', async () => {
      const { tab, bot } = await ready(false);
      const plan = await bot.botFinishPlan();
      expect(plan.results).toBeNull();
      expect(plan.problems.join(' ')).toContain("don't have a results message");
      expect(await bot.finishRound(plan)).toBe(true);
      expect(sent.map((each) => each.action)).toEqual(['round.close']);
      expect(tab.viewedRound()?.status).toBe('locked');
    });

    it('refuses once the tab has moved to another round', async () => {
      const { tab, bot } = await ready();
      const plan = await bot.botFinishPlan();
      expect(await bot.finishRound({ ...plan, roundId: 'not-this-one' })).toBe(false);
      expect(sent).toEqual([]);
      expect(tab.viewedRound()?.status).toBe('active');
    });

    describe('with a board to update', () => {
      const republish = vi.fn(async () => ({ ok: true as const, lastUpdated: 1 }));

      beforeEach(() => {
        republish.mockClear();
        vi.doMock('../lib/leaderboard/republish', async (original) => ({ ...(await original<object>()), republishLiveBoard: republish }));
      });

      afterEach(() => {
        vi.doUnmock('../lib/leaderboard/republish');
      });

      it('updates it once the results are out', async () => {
        const { tab, bot } = await ready();
        const plan = await bot.botFinishPlan();
        expect(await bot.finishRound({ ...plan, board: { slug: 'cup' } })).toBe(true);
        expect(republish).toHaveBeenCalledTimes(1);
        expect(tab.hostNotices().some((notice) => notice.text.includes('board updated'))).toBe(true);
      });

      it("stops and says so if the host switched competition during the results post, as the update would go to that one's board", async () => {
        const { tab, bot } = await ready();
        const finishing = tab.claimContext();
        // Making a competition opens it, so come back to the one being finished.
        const other = tab.createContext('Another competition').id;
        await settle(tab);
        tab.switchContext(finishing.id);
        await settle(tab);
        const plan = await bot.botFinishPlan();
        answers['round.post_results'] = () => {
          tab.switchContext(other);
          return Response.json({ outcome: 'posted' });
        };
        expect(await bot.finishRound({ ...plan, board: { slug: 'cup' } })).toBe(false);
        await settle(tab);
        expect(republish).not.toHaveBeenCalled();
        expect(tab.claimContext().id).toBe(other);
        expect(sent.map((each) => each.action)).toEqual(['round.close', 'round.post_results']);

        const notices = tab.hostNotices().map((notice) => notice.text);
        expect(notices.some((text) => text.includes("you've moved on, so I didn't update its board"))).toBe(true);
        expect(notices.some((text) => text.includes('is finished') || text.includes('board updated'))).toBe(false);

        // What it did do stays with the round it was for.
        tab.switchContext(finishing.id);
        await settle(tab);
        expect(tab.viewedRound()).toMatchObject({ status: 'locked', botResultsPosted: true });
      });
    });
  });

  describe('starting a round with a published board', () => {
    const republish = vi.fn(async (_options?: { startedBotRound?: string }) => ({ ok: true as const, lastUpdated: 1 }));
    /** A game in a server this site knows, as a board needs. */
    const ON_CG: BotLink = { ...LINK, guildId: CG };
    let lastBot: typeof import('./host-bot') | undefined;

    beforeEach(() => {
      republish.mockReset();
      republish.mockImplementation(async () => ({ ok: true as const, lastUpdated: 1 }));
      vi.doMock('../lib/leaderboard/republish', async (original) => ({ ...(await original<object>()), republishLiveBoard: republish }));
    });

    afterEach(async () => {
      await lastBot?.flushBotPushes();
      lastBot = undefined;
      vi.doUnmock('../lib/leaderboard/republish');
    });

    /** Round 2 ready to start on the bot, with round 1 still open there. */
    async function startable(board: 'live' | 'final' | null = 'live', link: BotLink = ON_CG) {
      const { tab, bot } = await playing();
      lastBot = bot;
      tab.setBotLink(link);
      await tab.startNextRound();
      await settle(tab);
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      if (board) tab.setContextPublished({ slug: 'cup', lastUpdated: 1, status: board });
      await settle(tab);
      answers['round.close'] = () => Response.json({ outcome: 'posted' });
      answers['round.open'] = () => Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      return { tab, bot };
    }

    it('updates the board once the round is open, and says so first', async () => {
      const { tab, bot } = await startable();
      const plan = await bot.botStartPlan();
      expect(plan.board).toEqual({ slug: 'cup' });
      republish.mockImplementation(async () => {
        // The board is built from the round as it is now (the engine's, which a publish reads): already on the bot.
        expect(tab.hostNow.currentRound()?.botRoundId).toBe('r2');
        return { ok: true as const, lastUpdated: 1 };
      });
      expect(await bot.botStartRound(plan)).toBe(true);
      expect(republish).toHaveBeenCalledTimes(1);
      expect(republish).toHaveBeenCalledWith({ startedBotRound: 'r2' });
      expect(tab.hostNotices().some((notice) => notice.text.includes('board'))).toBe(false);
    });

    it('also on the one-click start of a round set up ahead', async () => {
      const { tab, bot } = await tabNamed();
      lastBot = bot;
      tab.setBotLink(ON_CG);
      await settle(tab);
      const ahead = tab.addRound();
      await settle(tab);
      tab.selectRound(ahead.id);
      await shown();
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      tab.backToCurrent();
      tab.setContextPublished({ slug: 'cup', lastUpdated: 1, status: 'live' });
      await settle(tab);
      const plan = await bot.botStartPlan(ahead.id);
      expect(plan.board).toEqual({ slug: 'cup' });
      await tab.startNextRound();
      await settle(tab);
      answers['round.open'] = () => Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      expect(await bot.botStartRound(plan)).toBe(true);
      expect(republish).toHaveBeenCalledTimes(1);
    });

    it("says so up front when the game's server can't have a board, and doesn't try", async () => {
      const { bot } = await startable('live', LINK);
      const plan = await bot.botStartPlan();
      expect(plan.board).toBeNull();
      expect(plan.problems.some((problem) => problem.includes("isn't set up for boards"))).toBe(true);
      expect(await bot.botStartRound(plan)).toBe(true);
      expect(republish).not.toHaveBeenCalled();
    });

    it('leaves a finished board alone, and has nothing to update without one', async () => {
      for (const board of ['final', null] as const) {
        const { bot } = await startable(board);
        const plan = await bot.botStartPlan();
        expect(plan.board).toBeNull();
        expect(await bot.botStartRound(plan)).toBe(true);
      }
      expect(republish).not.toHaveBeenCalled();
    });

    it('still counts as started when the board fails to update, and says so once', async () => {
      const { tab, bot } = await startable();
      republish.mockImplementation(async () => ({ ok: false as const, error: 'Updating too fast — wait a moment and try again.' }) as never);
      expect(await bot.botStartRound(await bot.botStartPlan())).toBe(true);
      await settle(tab);
      expect(tab.viewedRound()?.botRoundId).toBe('r2');
      const notices = tab.hostNotices().filter((notice) => notice.text.includes("didn't update"));
      expect(notices.map((notice) => notice.text)).toEqual([
        "Round 2 is open on Discord, but your board didn't update: Updating too fast — wait a moment and try again. You can update it from here.",
      ]);
    });

    it('still counts as started if the update throws', async () => {
      const { tab, bot } = await startable();
      republish.mockImplementation(async () => {
        throw new Error('Boom.');
      });
      expect(await bot.botStartRound(await bot.botStartPlan())).toBe(true);
      expect(tab.hostNotices().filter((notice) => notice.text.includes("didn't update"))).toHaveLength(1);
    });

    it("won't touch another competition's board if the host switched while it opened", async () => {
      const { tab, bot } = await startable();
      const starting = tab.claimContext();
      const other = tab.createContext('Another competition').id;
      await settle(tab);
      tab.switchContext(starting.id);
      await settle(tab);
      const plan = await bot.botStartPlan();
      answers['round.open'] = () => {
        tab.switchContext(other);
        return Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null });
      };
      expect(await bot.botStartRound(plan)).toBe(true);
      await settle(tab);
      expect(republish).not.toHaveBeenCalled();
      expect(tab.claimContext().id).toBe(other);
      expect(tab.hostNotices().some((notice) => notice.text.includes("you've moved on, so I didn't update its board"))).toBe(true);
    });

    it("doesn't touch the board when the round didn't open", async () => {
      const { bot } = await startable();
      answers['round.open'] = () => Response.json({ error: { code: 'forbidden', message: 'No.' } }, { status: 403 });
      expect(await bot.botStartRound(await bot.botStartPlan())).toBe(false);
      expect(republish).not.toHaveBeenCalled();
    });
  });

  describe('a board with the round in play on the feed', () => {
    async function onTheFeed() {
      const { tab, bot } = await playing();
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      await settle(tab);
      const ctxId = tab.claimContext().id;
      tab.setContextPublished({ slug: 'cup', lastUpdated: 1, status: 'live' });
      await tab.commitBoardLive(ctxId, 'cup', { keyId: 'k', expiresAt: '2030-01-01T00:00:00.000Z', seasonId: 's1' });
      await settle(tab);
      await bot.flushBotPushes();
      tab.updateContextPublished({ contentHash: tab.currentBoardContentHash() }, ctxId);
      await settle(tab);
      expect(tab.boardHasDrift()).toBe(false);
      return { tab, bot };
    }

    it('is behind once its target changes', async () => {
      const { tab, bot } = await onTheFeed();
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '11, 21');
      await settle(tab);
      expect(tab.boardHasDrift()).toBe(true);
      await bot.flushBotPushes();
    });

    it('is not behind because a post came in', async () => {
      const { tab } = await onTheFeed();
      expect(tab.applyBotRound(tab.claimContext(), [sub()])).toBe('applied');
      await settle(tab);
      expect(tab.threadMessages()).toHaveLength(1);
      expect(tab.boardHasDrift()).toBe(false);
    });
  });

  describe('a round locked while still open on Discord', () => {
    it('ends it there first, then its results can go', async () => {
      const { tab, bot } = await playing();
      await tab.lockRound();
      await settle(tab);
      await bot.syncBotNow();
      expect(bot.roundStep().primary).toMatchObject({ id: 'end', label: 'End round on Discord' });
      expect(bot.botResultsPlan().blocked).toContain('End it first');
      answers['round.close'] = () => {
        season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'closed' }];
        return Response.json({ outcome: 'posted' });
      };
      expect(await bot.botEndRound('')).toBe(true);
      expect(sent.map((each) => each.action)).toEqual(['round.close']);
      await vi.waitFor(() => expect(bot.roundStep().primary?.id).toBe('postResults'));
    });
  });

  describe('a start post that shows old targets', () => {
    /** Round 2 started on the bot from here, its start post in the host's words or the bot's own. */
    async function started(words: 'host' | 'bot') {
      const { tab, bot } = await playing();
      await tab.startNextRound();
      await settle(tab);
      if (words === 'bot') tab.setAnnouncements(tab.announcements().filter((each) => !each.template.includes('{targets}')));
      tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '10, 20');
      await settle(tab);
      answers['round.close'] = () => {
        season = season.map((each) => ({ ...each, status: 'closed' as const }));
        return Response.json({ outcome: 'posted' });
      };
      answers['round.open'] = () => {
        season = [...season, { id: 'r2', ordinal: 2, title: 'Round 2', status: 'open' }];
        return Response.json({ roundId: 'r2', title: 'Round 2', closesAt: null, posted: 'ok' });
      };
      expect(await bot.botStartRound(await bot.botStartPlan())).toBe(true);
      await settle(tab);
      await bot.syncBotNow();
      await bot.flushBotPushes();
      sent.length = 0;
      return { tab, bot };
    }

    const moveTarget = (tab: Host) => tab.hostTargets.updateTargetInput(tab.hostTargets.targets[0].id, '11, 22');

    it('tells the host once the targets change, and writes their start post again with the new ones', async () => {
      const { tab, bot } = await started('host');
      expect(tab.viewedRound()?.botStartPost).toBe('host');
      expect(bot.botStartPostStale()).toBeNull();
      moveTarget(tab);
      await bot.flushBotPushes();
      expect(sent.map((each) => each.action)).toEqual(['round.update']);
      expect(bot.botStartPostStale()).toEqual({ index: 2, botRoundId: 'r2', words: 'host' });

      const fix = bot.botStartPostFix();
      expect(fix).toMatchObject({ botRoundId: 'r2', blocked: null });
      expect(fix.text).toContain('11');
      expect(await bot.botUpdateStartPost(fix.botRoundId, fix.text!)).toBe(true);
      expect(sent[1]).toEqual({ action: 'round.edit_post', body: { gameId: 'g1', kind: 'start', text: fix.text, roundId: 'r2' } });
      expect(bot.botStartPostStale()).toBeNull();
    });

    it("shows the bot's refusal as it is, and keeps asking", async () => {
      const { tab, bot } = await started('host');
      moveTarget(tab);
      await bot.flushBotPushes();
      answers['round.edit_post'] = () => Response.json({ error: { code: 'invalid', message: 'That message has had its 5 edits.' } }, { status: 422 });
      const fix = bot.botStartPostFix();
      expect(await bot.botUpdateStartPost(fix.botRoundId, fix.text!)).toBe(false);
      expect(tab.hostNotices().some((notice) => notice.text === 'That message has had its 5 edits.')).toBe(true);
      expect(bot.botStartPostStale()).not.toBeNull();
    });

    it("says it was the bot's own words when they were, with nothing of the host's to write it again with", async () => {
      const { tab, bot } = await started('bot');
      expect(tab.viewedRound()?.botStartPost).toBe('bot');
      moveTarget(tab);
      await bot.flushBotPushes();
      expect(bot.botStartPostStale()).toEqual({ index: 2, botRoundId: 'r2', words: 'bot' });
      expect(bot.botStartPostFix().blocked).toContain("don't have a start message");
    });

    it('says none went from here for a round opened on Discord', async () => {
      const { tab, bot } = await playing();
      moveTarget(tab);
      await bot.flushBotPushes();
      expect(bot.botStartPostStale()).toEqual({ index: 1, botRoundId: 'r1', words: 'none' });
    });
  });

  describe('when the link has nothing left to follow', () => {
    it('says the season ended on the bot, and starts the next one there, keeping everything here', async () => {
      const { tab, bot } = await playing();
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'closed' }];
      seasonInfo.s1 = { status: 'ended', ended_at: '2027-01-02T10:00:00.000Z' };
      await bot.syncBotNow();
      expect(bot.botLinkTrouble()).toEqual({ kind: 'seasonEnded', number: 3, endedAt: '2027-01-02T10:00:00.000Z' });

      const ended = { id: 's1', number: 3, title: null, status: 'ended', thread_id: '901' };
      games.g1 = { id: 'g1', title: 'A game', status: 'active', seasons: [ended] };
      answers['season.create'] = () => {
        games.g1 = { ...games.g1, seasons: [ended, { id: 's2', number: 4, title: null, status: 'active', thread_id: '901' }] };
        return Response.json({ ok: true, seasonId: 's2', number: 4, gameTitle: 'A game' });
      };
      const result = await bot.botStartNextSeason();
      await settle(tab);
      expect(sent).toEqual([{ action: 'season.create', body: { gameId: 'g1' } }]);
      expect(result).toMatchObject({ ok: true, link: { gameId: 'g1', seasonId: 's2', seasonNumber: 4 } });
      expect(tab.botLink()).toMatchObject({ seasonId: 's2', seasonNumber: 4 });
      expect(tab.working.season).toBe(4);
      // The round keeps the posts it took in season 3.
      expect(tab.viewedRound()?.botRoundId).toBe('r1');
      await bot.syncBotNow();
      expect(bot.botLinkTrouble()).toBeNull();
    });

    it("shows the bot's refusal when there's no next season to start", async () => {
      const { bot } = await playing();
      games.g1 = { id: 'g1', title: 'A game', status: 'ended', seasons: [{ id: 's1', number: 3, title: null, status: 'ended', thread_id: '901' }] };
      answers['season.create'] = () => Response.json({ error: { code: 'invalid', message: 'That game has ended.' } }, { status: 422 });
      expect(await bot.botStartNextSeason()).toEqual({ ok: false, message: 'That game has ended.' });
    });

    it('says the game has gone from the bot', async () => {
      const { bot } = await playing();
      seasonGone = true;
      await bot.syncBotNow();
      expect(bot.botLinkTrouble()).toEqual({ kind: 'gameGone' });
      expect(bot.botSyncState()).toEqual({ kind: 'off' });
    });

    it("doesn't call a game gone when only its season can't be found", async () => {
      const { bot } = await playing();
      seasonGone = true;
      games.g1 = { id: 'g1', title: 'A game', status: 'active', seasons: [] };
      await bot.syncBotNow();
      expect(bot.botLinkTrouble()).toBeNull();
      expect(bot.botSyncState()).toMatchObject({ kind: 'problem' });
    });
  });

  describe('what used to take a trip to Discord', () => {
    it('asks a player to edit their post, with the reason', async () => {
      const { tab, bot } = await playing();
      posts = [sub()];
      await bot.syncBotNow();
      answers['submission.request_edit'] = (body) => {
        posts = [sub({ status: 'needs_edit', reason: body.reason, version: 2 })];
        return Response.json({ version: 2, replySkipped: false });
      };
      expect(await bot.botDecide(tab.threadMessages()[0], 'request_edit', 'Please add the photo')).toBe(true);
      expect(sent).toEqual([{ action: 'submission.request_edit', body: { submissionId: 's1', expected_version: 1, reason: 'Please add the photo' } }]);
      expect(tab.threadMessages()[0]).toMatchObject({
        reviewed: true,
        excluded: true,
        bot: { status: 'needs_edit', version: 2, reason: 'Please add the photo' },
      });
    });

    it('settles an edit made after the round closed', async () => {
      const { tab, bot } = await playing();
      posts = [sub({ heldEdit: true })];
      await bot.syncBotNow();
      expect(tab.threadMessages()[0].bot?.heldEdit).toBe(true);
      answers['submission.dismiss_edit'] = () => {
        posts = [sub({ version: 2 })];
        return Response.json({ version: 2, replySkipped: false });
      };
      expect(await bot.botSettleEdit(tab.threadMessages()[0], 'dismiss')).toBe(true);
      expect(sent).toEqual([{ action: 'submission.dismiss_edit', body: { submissionId: 's1', expected_version: 1 } }]);
      expect(tab.threadMessages()[0].bot).not.toHaveProperty('heldEdit');
      await bot.botSettleEdit({ ...tab.threadMessages()[0] }, 'accept');
      expect(sent[1].action).toBe('submission.accept_edit');
    });

    it("fixes one of the bot's posts: the round's own, when it says which", async () => {
      const { bot } = await playing();
      expect(await bot.botEditPost('results', 'Corrected results')).toBe(true);
      // The bot's latest start post may be another round's, so Communications names the round.
      expect(await bot.botEditPost('start', 'Corrected start', 'r1')).toBe(true);
      expect(sent).toEqual([
        { action: 'round.edit_post', body: { gameId: 'g1', kind: 'results', text: 'Corrected results' } },
        { action: 'round.edit_post', body: { gameId: 'g1', kind: 'start', text: 'Corrected start', roundId: 'r1' } },
      ]);
    });

    it('remembers that a round has had its results posted', async () => {
      const { tab, bot } = await playing();
      season = [{ id: 'r1', ordinal: 1, title: 'Round 1', status: 'closed' }];
      await tab.lockRound();
      await settle(tab);
      await bot.syncBotNow();
      const plan = bot.botResultsPlan();
      expect(plan).toMatchObject({ botRoundId: 'r1', posted: false, blocked: null });
      expect(bot.roundStep().primary?.id).toBe('postResults');
      expect(await bot.botPostResults('r1', plan.text!)).toBe(true);
      await settle(tab);
      expect(sent.map((each) => each.action)).toEqual(['round.post_results']);
      expect(tab.viewedRound()?.botResultsPosted).toBe(true);
      expect(bot.botResultsPlan()).toMatchObject({ posted: true, blocked: expect.stringContaining('already') });
      expect(bot.roundStep().primary?.id).toBe('next');
    });
  });
});
