// The bot store's golden cases: host-bot.ts with the host store, against the mock's fake TPG bot.
// bot.golden.test.ts plays them and compares with their recording, __fixtures__/bot-goldens.json.
//
// The case: a context linked to the mock's game, its round taking the bot's open round with its
// targets, end time and posts; the next round planned (what starting it on Discord would do) and
// started there, which closes the open one first; and posts arriving on the new round, synced in.
// After each step: the host database's records, every request the mock saw, and the bot's side (its
// rounds of the season and every action it was asked, with its body and answer). The platform:
// ../site-cases.test-utils.ts.
//
// The second case has a published board, so the bot store takes lib/leaderboard's published-board
// paths (republish.ts and live-setup.ts): the
// board's live round switched on (ensureBoardLive, as the Publish dialog's box does), the board updated
// (republishLiveBoard) and updated again as a round starts on the bot and finishes, the live round's key renewed
// by the sync when it's nearly out (keepBoardLiveFresh), switched off when someone revokes it on the bot (a fresh
// tab's sync asks), switched on again, and stopped as the host lets go of the game (botDisconnect: stopBoardLive).
// Its world adds the board as the mock's Worker stores it (its meta; its snapshot as JSON, without the scoring
// engine a new board names, D48, which the golden leaves out, and with its seed pool by its hash; its live setup, the
// key by its length) and the bot's keys (never a key itself). Its context draws anywhere in the world, so the
// board's seed pool is sampled without the coastline, which the tests don't load; any request
// with the global fetch is written down (none).
//
// The fixtures are synthetic (D24): the mock's cast, its server and game.

import type { BotSubmission } from '@tpg-kit/client';
import { CAST, type MockControl } from '@tpg-kit/client/mock';
import { createHash } from 'node:crypto';
import { defaultContext } from '@tpg-kit/browser/host';
import type { HostConfig } from '@tpg-kit/scoring';
import type * as Bot from './host-bot';
import type * as LiveSetup from '../lib/leaderboard/live-setup';
import type * as Republish from '../lib/leaderboard/republish';
import { unstampSnapshot } from '../engine-stamps.test-utils';
import { type SiteCase, caseSite } from '../site-cases.test-utils';
import { type HostStore, show, sleep } from './store.cases.test-utils';

/** A tab's modules. */
export interface BotModules {
  host: HostStore;
  bot: typeof Bot;
  /** The board's live round and its quick update (the second case). */
  live: typeof LiveSetup;
  republish: typeof Republish;
}

/** A post on the bot, by one of the cast (a made-up post of the mock's shape). */
function post(n: number, who: 'member' | 'owner', lat: number, lon: number, status: BotSubmission['status'] = 'seen'): BotSubmission {
  const user = CAST[who];
  const author = { id: `bp-${who}`, discordUserId: user.id, username: user.username, globalName: user.global_name ?? null, nick: null };
  return {
    id: `post-${n}`,
    history: `hist-${n}`,
    print: `print-${n}`,
    messageId: `message-${n}`,
    author,
    postedAt: '2030-03-14T12:30:00.000Z',
    timing: 'on_time',
    isForward: false,
    status,
    reason: null,
    editedAfterReview: false,
    heldEdit: false,
    flood: false,
    version: 1,
    text: `Here: ${lat}, ${lon}`,
    entries: [
      {
        id: `entry-${n}`,
        position: 0,
        corrected: null,
        effective: { lat, lon, player: author },
        observedName: null,
        viaMention: false,
        sourceLine: `${lat}, ${lon}`,
      },
    ],
    photos: [],
  } as unknown as BotSubmission;
}

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The bot's side: its season's rounds (when they change) and every action asked of it since the last step; and
 * each board and the bot's keys, when they changed since the case began (none in the first case).
 */
export function botWorld(): (control: MockControl) => string[] {
  let rounds = '';
  let actions = 0;
  let boards: Map<string, string> | null = null;
  let keys: string | null = null;
  return (control) => {
    const lines: string[] = [];
    control.edit((state) => {
      const first = boards === null;
      boards ??= new Map();
      for (const [slug, board] of state.boards) {
        const snapshot = JSON.parse(board.snapshot) as Record<string, unknown>;
        delete snapshot.engine;
        unstampSnapshot(snapshot);
        if (Array.isArray(snapshot.poolSeeds)) snapshot.poolSeeds = `${snapshot.poolSeeds.length} numbers, sha256 ${sha(JSON.stringify(snapshot.poolSeeds))}`;
        const { last_updated_ms: updated, ...meta } = board.meta;
        const live = board.live ? { ...board.live, key: `${board.live.key.length} chars` } : null;
        const text = `board ${slug} = ${show({ meta: { ...meta, last_updated: updated }, snapshot, live })}`;
        if (boards.get(slug) !== text && !first) lines.push(text);
        boards.set(slug, text);
      }
      const nowKeys = show(
        [...state.bot.keys.values()].map((k) => ({ id: k.id, gameId: k.gameId, scopes: k.scopes, expiresAt: k.expiresAt, revokedAt: k.revokedAt })),
      );
      if (keys !== null && nowKeys !== keys) lines.push(`bot keys = ${nowKeys}`);
      keys = nowKeys;
      const now = show(
        [...state.bot.rounds.values()]
          .filter((r) => r.seasonId === 'season-1')
          .map((r) => ({ ...r, posts: (state.bot.submissions.get(r.id) ?? []).map((p) => p.id) })),
      );
      if (now !== rounds) lines.push(`bot rounds = ${now}`);
      rounds = now;
      const asked = [...state.bot.actions.values()];
      for (const a of asked.slice(actions)) lines.push(`bot action ${a.name} ${show(a.body)} -> ${show(a.answer)}`);
      actions = asked.length;
    });
    return lines;
  };
}

/** A made-up context drawn anywhere in the world (no coastline needed for its board's seed pool). */
function worldContext(name: string): HostConfig {
  const c = defaultContext(name);
  return {
    ...c,
    generation: { ...c.generation, area: 'world' },
    generators: c.generators?.map((g) => ({ ...g, settings: { ...g.settings, area: 'world' } })),
  } as HostConfig;
}

/** The board's salt, as a publish mints one (base64url, 26 bytes; made up). */
const SALT = 'YSBtYWRlLXVwIHNhbHQsIGZvciBhIHRlc3Q';

/** Both clocks (this side's and the mock's) a step on. */
function later(t: { advance(ms: number): void }, ms = 61_000): void {
  caseSite().control.advance(ms);
  t.advance(ms);
}

/** Until the tab's sync (and the one it may have queued) is done. */
async function synced(t: BotModules): Promise<void> {
  for (let i = 0; i < 400 && t.bot.botSyncing(); i++) await sleep(5);
}

export function botCases(): SiteCase<BotModules>[] {
  return [
    {
      name: 'a round planned, opened and synced on the bot',
      as: 'host',
      flags: { botHook: true },
      async run(t) {
        const a = await t.tab('a');
        a.host.switchContext(a.host.createContext('Our game').id);
        await t.step('a context');
        t.out('in use', [...a.bot.botGamesInUse()]);
        await t.call('botConnectGame (named after the game)', () => a.bot.botConnectGame('guild-a', 'game-1', 'game'));
        await synced(a);
        await t.step('linked to the game, in its running season');
        t.out('link', a.host.botLink());
        t.out('fields', [a.host.working.name, a.host.working.season, a.host.working.discordServer, a.host.working.discordThreadUrl]);
        t.out('linked fields', a.bot.botLinkedFields());
        await a.bot.syncBotNow();
        await synced(a);
        await t.step("synced: the round takes the bot's open round, its targets, end and posts");
        t.out('sync', a.bot.botSyncState());
        t.out('round', [
          a.host.viewedRound()?.index,
          a.host.viewedRound()?.botRoundId,
          a.host.viewedRound()?.endTime,
          a.host.hostTargets.targets.map((x) => x.input),
        ]);
        t.out(
          'posts',
          a.host.threadMessages().map((m) => `${m.id} ${m.bot?.status} ${m.entries.map((e) => `${e.coord?.lat},${e.coord?.lng}`).join(' ')}`),
        );
        t.out('next step', a.bot.roundStep());
        await t.call('startNextRound', () => a.host.startNextRound());
        a.host.hostTargets.updateTargetInput(a.host.hostTargets.targets[0].id, '10, 20');
        a.host.setRoundTimes(a.host.currentRound()?.id ?? '', { endTime: '2026-01-02T00:00' });
        await t.step('the next round here, with a target and an end');
        const plan = (await t.call('botStartPlan', () => a.bot.botStartPlan())) as Awaited<ReturnType<typeof a.bot.botStartPlan>>;
        await t.step('planned: what starting it on Discord would do');
        caseSite().control.edit((state) => {
          state.bot.submissions.set('round-2', [...(state.bot.submissions.get('round-2') ?? []), post(9, 'owner', 1, 1)]);
        });
        await t.call('botStartRound (the plan)', () => a.bot.botStartRound(plan));
        await a.bot.flushBotPushes();
        await synced(a);
        await t.step('started: the open round closed first, then this one opened there');
        t.out('round', [a.host.viewedRound()?.index, a.host.viewedRound()?.botRoundId, a.host.viewedRound()?.botStartPost]);
        const opened = a.host.viewedRound()?.botRoundId ?? '';
        caseSite().control.edit((state) => {
          state.bot.submissions.set(opened, [post(1, 'member', 10.5, 20.5), post(2, 'owner', 9, 19, 'incomplete')]);
        });
        await a.bot.syncBotNow();
        await synced(a);
        await t.step('posts on the new round, synced in');
        t.out('sync', a.bot.botSyncState());
        t.out(
          'posts',
          a.host.threadMessages().map((m) => `${m.id} ${m.bot?.status} ${m.entries.map((e) => `${e.coord?.lat},${e.coord?.lng}`).join(' ')}`),
        );
        t.out('next step', a.bot.roundStep());
        t.out('end plan', await a.bot.botEndPlan());
      },
    },
    {
      name: 'a published board on the bot: its live round on, updated as rounds start and finish, its key renewed, revoked, on again, let go',
      as: 'host',
      flags: { botHook: true },
      async run(t) {
        const g = globalThis as Record<string, unknown>;
        const fetch = g.fetch;
        g.fetch = (input: unknown) => {
          t.out('off-site', String(input instanceof Request ? input.url : input));
          return Promise.reject(new TypeError('Failed to fetch'));
        };
        try {
          const a = await t.tab('a');
          const ctx = a.host.createContextFromConfig(worldContext('Board game'));
          await t.step('a context, drawn anywhere in the world');
          a.host.switchContext(ctx.id);
          await t.call('botConnectGame', () => a.bot.botConnectGame('guild-a', 'game-1', 'game'));
          await synced(a);
          await a.bot.syncBotNow();
          await synced(a);
          await t.step('a context linked to the game, synced');
          const token = (await caseSite().control.getToken()) ?? '';
          await t.call('the board, published', async () => {
            // A first board with nothing on it yet (the update below bakes the real one).
            const snapshot = {
              schemaVersion: 1,
              title: 'Board game',
              format: { mode: 'standard', label: 'Standard' },
              status: 'live',
              generatedAt: 0,
              rounds: [],
              competitors: [],
              standings: { kind: 'standard', rows: [], roundCount: 0 },
              stats: [],
            };
            const api = caseSite().api;
            if (!api) throw new Error('no site');
            const meta = await api.leaderboards.publish(
              'board-game',
              {
                title: 'Board game',
                snapshot: snapshot as never,
                status: 'live',
                round_count: 0,
                competitor_count: 0,
                visibility: 'public',
                server: 'SERVER-A',
                format_label: 'Standard',
              },
              token,
            );
            a.host.setContextPublished({ slug: meta.slug, lastUpdated: meta.last_updated_ms, status: 'live', salt: SALT });
            return meta.slug;
          });
          await t.step('its board on the Worker');
          const link = a.host.botLink();
          if (!link) throw new Error('not linked');
          const target = { ctxId: ctx.id, slug: 'board-game', salt: SALT, link };
          await t.call('ensureBoardLive (the box ticked)', () => a.live.ensureBoardLive(target));
          await t.step('the live round on: a read-only key minted, handed to the board');
          t.out('published', a.host.working.published);
          later(t);
          await t.call('republishLiveBoard', () => a.republish.republishLiveBoard());
          await t.step('the board updated: the round in play held back, read live');
          later(t);
          await t.call('startNextRound', () => a.host.startNextRound());
          a.host.hostTargets.updateTargetInput(a.host.hostTargets.targets[0].id, '10, 20');
          a.host.setRoundTimes(a.host.currentRound()?.id ?? '', { endTime: '2026-01-02T00:00' });
          await t.step('the next round here');
          const plan = (await t.call('botStartPlan', () => a.bot.botStartPlan())) as Awaited<ReturnType<typeof a.bot.botStartPlan>>;
          await t.call('botStartRound (the plan)', () => a.bot.botStartRound(plan));
          await a.bot.flushBotPushes();
          await synced(a);
          await t.step('started on the bot: the board updated with its target');
          later(t);
          const finish = (await t.call('botFinishPlan', () => a.bot.botFinishPlan())) as Awaited<ReturnType<typeof a.bot.botFinishPlan>>;
          // The mock's bot has no results post; the board's update after the lock is what's asked here.
          await t.call('finishRound (the plan, its results not posted)', () => a.bot.finishRound({ ...finish, results: null }));
          await a.bot.flushBotPushes();
          await synced(a);
          await t.step('finished: the board updated');
          later(t, 65 * 86_400_000);
          await a.bot.syncBotNow();
          await synced(a);
          for (let i = 0; i < 20; i++) await sleep(5);
          await t.step('65 days on, the sync: the key renewed');
          t.out('published', a.host.working.published);
          const live = a.host.working.published?.live;
          caseSite().control.edit((state) => {
            const key = live ? state.bot.keys.get(live.keyId) : undefined;
            if (key) key.revokedAt = '2030-05-20T00:00:00.000Z';
          });
          await t.step('someone revokes it on the bot');
          const b = await t.tab('b (the tool opened again)');
          b.host.switchContext(ctx.id);
          await b.bot.syncBotNow();
          await synced(b);
          for (let i = 0; i < 20; i++) await sleep(5);
          await t.step("b's sync asks the bot: the live round off, the host told");
          t.out('published in b', b.host.working.published);
          await t.call('ensureBoardLive in b (the box ticked again)', () => b.live.ensureBoardLive(target));
          await t.step('on again: a new key');
          await t.call('botDisconnect in b', () => b.bot.botDisconnect());
          for (let i = 0; i < 20; i++) await sleep(5);
          await t.step('let go of the game: the live round off, its key revoked');
          t.out('published in b', b.host.working.published);
        } finally {
          g.fetch = fetch;
        }
      },
    },
  ];
}
