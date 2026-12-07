/**
 * Runs a competition's rounds on the TPG bot: keeps the round on screen in step with it, sends
 * review decisions back, links a context to a game, and starts, ends and reports rounds there.
 *
 * It follows the Host data rules: a tab polls only what it's showing, captures its
 * claim before the first await, and writes by those ids. A locked round is never
 * written to: it's compared, and any difference is only reported.
 *
 * What's said is decided here (the host's messages from Communications); how it goes out is
 * the bot's business. Scores, distances and rulings never go to the bot.
 */
import { createEffect, createRoot, createSignal, runWithOwner } from 'solid-js';
import { appMemo } from '@tpg-kit/solid';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { lockedDifferences, type LockedDifferences } from '../lib/bot/adapter';
import { BotApiError, type BotApi } from '@tpg-kit/client';
import type { BotGame, BotGameCreated, BotRoundOpened, BotSeason, BotSeasonCreated, BotSubmission } from '@tpg-kit/client';
import { BOT_DECISION } from '../lib/bot/adapter';
import {
  botRoundTitle,
  botTargets,
  discordThreadUrl,
  lastsMsUntil,
  listWords,
  mentionedUserIds,
  mentionsInWords,
  nameFromBot,
  parseThreadLink,
  pickAnnouncement,
  targetsFromBot,
} from '../lib/bot/rounds';
import {
  buildEndPlan,
  buildFinishPlan,
  buildResultsPlan,
  buildStartPlan,
  type BotEndPlan,
  type BotFinishPlan,
  type BotOwnPost,
  type BotResultsPlan,
  type BotStartPlan,
} from '../lib/bot/plans';
import { nextRoundStep, type RoundStep } from '../lib/next-step';
import { toDatetimeLocal } from '@tpg-kit/scoring';
import { messageHasImage } from '@tpg-kit/scoring';
import { keepBoardLiveFresh, stopBoardLive } from '../lib/leaderboard/live-setup';
import { boardServerRule, republishLiveBoard } from '../lib/leaderboard/republish';
import { siteApi, siteServers } from '@tpg-kit/shell/api';
import { parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';
import type { BotLink, HostRound } from '@tpg-kit/scoring';
import type { BotStatus, ParsedThreadMessage } from '@tpg-kit/import';
import { currentUser } from '@tpg-kit/shell/auth';
import {
  activeContextId,
  announcements,
  applyBotLink,
  applyBotRound,
  botLink,
  botLinkOf,
  boardHasDrift,
  botLockedRounds,
  botRoundEditable,
  botRoundsInUse,
  claimContext,
  contextNameOf,
  contexts,
  currentRound,
  dismissHostNoticeText,
  hostNow,
  hostTargets,
  importBotRoundSetup,
  lockClaimedRound,
  markBotResultsPosted,
  markBotStartPost,
  messageTargetsFor,
  patchBotLink,
  patchBotRow,
  playerName,
  players,
  publishedOf,
  pushHostNotice,
  renameContext,
  renderRoundAnnouncement,
  roundOf,
  rounds,
  setBotEditHooks,
  setBotLink,
  setBotRound,
  targetsOfRound,
  threadMessages,
  viewedRound,
  working,
  type BotRoundChange,
  type ContextClaim,
} from './host';

/**
 * The site's TPG bot (the site client's `bot` member) and its servers registry's `serverById`,
 * looked up at each call.
 */
const botApi: BotApi = new Proxy({} as BotApi, { get: (_target, name) => siteApi().bot[name as keyof BotApi] });
const serverById = (id: string | null | undefined) => siteServers().serverById(id);

const POLL_MS = 20_000;

export type BotSyncState =
  | { kind: 'off' }
  | { kind: 'waiting' }
  | { kind: 'synced'; at: number; posts: number; waiting: number }
  | { kind: 'locked'; differences: LockedDifferences | null }
  | { kind: 'problem'; message: string };

const [syncState, setSyncState] = createSignal<BotSyncState>({ kind: 'off' });
/**
 * The season this tab last asked about: its rounds, and when it's over there, when it ended. Kept
 * with its id, so another context's never show.
 */
const [seasonView, setSeasonView] = createSignal<{ seasonId: string; rounds: BotSeason['rounds']; ended: { at: string | null } | null }>({
  seasonId: '',
  rounds: [],
  ended: null,
});
const [syncing, setSyncing] = createSignal(false);
/** A slow clock for what depends on the time (a round's end passing). Ticks once the sync starts. */
const [now, setNow] = createSignal(Date.now());

/** The rounds of the open context's season on the bot, as of the last sync. */
const seasonRounds = (): BotSeason['rounds'] => {
  const link = botLink();
  const view = seasonView();
  return link && view.seasonId === link.seasonId ? view.rounds : [];
};

export { syncState as botSyncState, seasonRounds as botSeasonRounds, syncing as botSyncing };

/** The bot's limits are per minute, so a refusal only needs a pause. */
let pausedUntil = 0;
let running = false;
let again = false;
/** Rounds being opened from here. Until one is linked, a sync mustn't link it as if it was opened from Discord. */
let opening = 0;

/** The bot words its refusals for Discord. A notice here shows no Markdown. */
const describe = (error: unknown) => (error instanceof Error ? error.message.replace(/\*\*|`/g, '') : 'Something went wrong talking to the TPG bot.');

async function loadSeasonRounds(link: BotLink): Promise<BotSeason['rounds']> {
  const season = await botApi.season(link.guildId, link.seasonId);
  const ended = season.status && season.status !== 'active' ? { at: season.ended_at ?? null } : null;
  setSeasonView({ seasonId: link.seasonId, rounds: season.rounds, ended });
  return season.rounds;
}

// ─── When the link itself has nothing left to follow ─────────
// Its season ended on the bot, or its game has gone from there. Said plainly on Setup and in the
// round bar, with the fix there is: the next season, or letting go of the link.

export type BotLinkTrouble = { kind: 'seasonEnded'; number: number; endedAt: string | null } | { kind: 'gameGone' };

/** A game found gone from the bot, as guild and game. */
const [goneGame, setGoneGame] = createSignal('');
const gameKey = (game: { guildId: string; gameId: string }) => `${game.guildId}␟${game.gameId}`;

/** Only a 404 from the game itself says it's gone. Anything else (offline, a pause) says nothing. */
async function gameIsGone(link: BotLink): Promise<boolean> {
  try {
    await botApi.game(link.guildId, link.gameId);
    return false;
  } catch (error) {
    return error instanceof BotApiError && error.status === 404;
  }
}

/** What's wrong with the open context's link, as of the last sync. Null while it's fine, or not known. */
export function botLinkTrouble(): BotLinkTrouble | null {
  const link = flagEnabled('botHook') ? botLink() : undefined;
  if (!link) return null;
  if (goneGame() === gameKey(link)) return { kind: 'gameGone' };
  const view = seasonView();
  return view.seasonId === link.seasonId && view.ended ? { kind: 'seasonEnded', number: link.seasonNumber, endedAt: view.ended.at } : null;
}

/** Where a bot round stands, as of the last sync. Undefined when this tab doesn't know. */
function botStatusOf(link: BotLink, botRoundId: string): BotSeason['rounds'][number]['status'] | undefined {
  const view = seasonView();
  return view.seasonId === link.seasonId ? view.rounds.find((round) => round.id === botRoundId)?.status : undefined;
}

/** When a bot round closes by itself, as of the last sync. Null when it has no end, or this tab doesn't know. */
function botClosesAtOf(link: BotLink, botRoundId: string): string | null {
  const view = seasonView();
  return view.seasonId === link.seasonId ? (view.rounds.find((round) => round.id === botRoundId)?.closes_at ?? null) : null;
}

const whenOnDiscord = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The round being played takes the bot's open round, unless another round here already has it. */
function autoLink(claim: ContextClaim, rounds: BotSeason['rounds']): string | null {
  const open = rounds.find((round) => round.status === 'open' && !botRoundsInUse(claim.id).has(round.id));
  if (!open) return null;
  setBotRound(claim, open.id);
  return open.id;
}

/**
 * A round opened from Discord brings what it was opened with. Its targets come over if the
 * round here has none, its end time if it has none, and its title as the round's name if it has
 * none of its own (and the title is a name, not the bot's "Round N"): what the host already set
 * wins. From then on, the name here is what goes to the bot.
 */
async function pullOpenedRound(claim: ContextClaim, link: BotLink, botRoundId: string): Promise<void> {
  const index = roundOf(claim.id, claim.roundId ?? '')?.index;
  let view;
  try {
    view = await botApi.round(link.guildId, botRoundId);
  } catch {
    pushHostNotice({
      kind: 'info',
      text: `Round ${index} now takes its posts from the round open on Discord, but I couldn't fetch that round's targets just now.`,
    });
    return;
  }
  const targets = targetsFromBot(view.targets);
  const endTime = view.closes_at ? toDatetimeLocal(new Date(view.closes_at).getTime()) : undefined;
  const name = nameFromBot(view.title);
  const took = importBotRoundSetup(claim, { targets, endTime, name });
  const what = [took.targets && 'its targets', took.endTime && 'its end time', took.name && `its name (“${name}”)`].filter(Boolean) as string[];
  if (what.length === 0) return;
  if (took.targets) rememberSent(botRoundId, { targets: JSON.stringify(botTargets(targets.targets)) });
  if (took.name) rememberSent(botRoundId, { title: name });
  const left = took.targets && targets.ignored.length ? ` I left out ${listWords(targets.ignored)}, which this round can't hold.` : '';
  pushHostNotice({ kind: 'info', text: `Round ${index} is open on Discord, so I've brought ${listWords(what)} over from there.${left}` });
}

/**
 * Once per context per tab: a player can ask to be removed from a round nobody is
 * looking at any more. Results stay as they were until the host decides, so all this
 * does is tell them.
 */
const scannedContexts = new Set<string>();
async function reportGoneFromLockedRounds(claim: ContextClaim, link: BotLink): Promise<void> {
  if (scannedContexts.has(claim.id)) return;
  scannedContexts.add(claim.id);
  for (const round of botLockedRounds(claim.id)) {
    const { gone } = lockedDifferences(round.snapshot.threadMessages, await botApi.submissions(link.guildId, round.botRoundId!));
    if (gone > 0)
      pushHostNotice({
        kind: 'info',
        text: `${gone} post${gone === 1 ? ' has' : 's have'} gone from the bot since you locked Round ${round.index}: deleted, or the player asked to be removed. Open that round to take them out of its results.`,
      });
  }
}

async function syncOnce(hookOn: boolean): Promise<void> {
  // As the engine has them now: a sync starts from an effect, a timer, or straight after an edit.
  const link = hostNow.botLink();
  const viewed = hostNow.viewedRound();
  if (!hookOn || !link || !viewed) {
    setSyncState({ kind: 'off' });
    return;
  }
  const claim = claimContext();
  // The round as it is after each wait: it may have been linked, locked or filled meanwhile.
  const roundNow = () => roundOf(claim.id, viewed.id) ?? viewed;
  let rounds: BotSeason['rounds'];
  try {
    rounds = await loadSeasonRounds(link);
  } catch (error) {
    // No season there: when that's because the game itself has gone, it's said plainly (botLinkTrouble).
    if (error instanceof BotApiError && error.status === 404 && (await gameIsGone(link))) {
      setGoneGame(gameKey(link));
      if (claim.held()) setSyncState({ kind: 'off' });
      return;
    }
    throw error;
  }
  if (goneGame() === gameKey(link)) setGoneGame('');
  void reportGoneFromLockedRounds(claim, link).catch(() => scannedContexts.delete(claim.id));
  void keepBoardLiveFresh(claim.id, link);

  let round = roundNow();
  let botRoundId = round.botRoundId;
  if (!botRoundId && opening === 0 && round.status !== 'locked' && round.id === hostNow.currentRound()?.id) {
    botRoundId = autoLink(claim, rounds) ?? undefined;
    if (botRoundId) await pullOpenedRound(claim, link, botRoundId);
  }
  if (!botRoundId) {
    if (claim.held()) setSyncState({ kind: 'waiting' });
    return;
  }

  const subs = await botApi.submissions(link.guildId, botRoundId);
  round = roundNow();
  if (round.status === 'locked') {
    if (claim.held()) setSyncState({ kind: 'locked', differences: lockedDifferences(round.snapshot.threadMessages, subs) });
    return;
  }
  const applied = applyBotRound(claim, subs);
  if (applied === 'locked') {
    if (claim.held()) setSyncState({ kind: 'locked', differences: lockedDifferences(roundNow().snapshot.threadMessages, subs) });
    return;
  }
  if (claim.held())
    setSyncState({
      kind: 'synced',
      at: Date.now(),
      posts: postsIn(subs),
      waiting: subs.filter((sub) => sub.status === 'seen' || sub.status === 'incomplete').length,
    });
}

const postsIn = (subs: readonly BotSubmission[]) => subs.filter((sub) => sub.status !== 'withdrawn').length;

/** Runs one sync now, or one straight after whichever is running. */
export function syncBotNow(): Promise<void> {
  return syncWith(flagEnabled('botHook'));
}

/**
 * The same, with the botHook flag handed in. The sync's own effect starts it from its second half,
 * which reads nothing reactive: the flag comes from its first half. Everyone else (a timer, a
 * handler, the tail of another action) goes through syncBotNow, which reads it.
 */
async function syncWith(hookOn: boolean): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  if (Date.now() < pausedUntil) return;
  running = true;
  setSyncing(true);
  try {
    await syncOnce(hookOn);
  } catch (error) {
    if (error instanceof BotApiError && error.retryAfterSeconds) pausedUntil = Date.now() + error.retryAfterSeconds * 1000;
    setSyncState({ kind: 'problem', message: describe(error) });
  } finally {
    running = false;
    setSyncing(false);
    if (again) {
      again = false;
      void syncBotNow();
    }
  }
}

let started = false;

/** Once, for as long as the host tool is open. Quiet while the tab is hidden. */
export function startBotSync(): void {
  if (started) return;
  started = true;
  setInterval(() => {
    setNow(Date.now());
    if (!document.hidden) void syncBotNow();
  }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    // A change waiting to go mustn't wait on a tab that may not come back.
    if (document.hidden) void flushBotPushes();
    else void syncBotNow();
  });
  // With no owner: the sync outlives the page that started it.
  runWithOwner(null, () =>
    createRoot(() => {
      createEffect(
        // The flag, which the second half is handed, and what else a sync follows.
        () =>
          [
            flagEnabled('botHook'),
            `${botLink()?.seasonId ?? ''}␟${viewedRound()?.id ?? ''}␟${viewedRound()?.botRoundId ?? ''}␟${viewedRound()?.status ?? ''}`,
          ] as const,
        ([hookOn]) => void syncWith(hookOn),
      );
    }),
  );
}

// ─── Linking a context to a game ─────────────────────────────
// Either side can come first: a game already on the bot, or a thread that hasn't got one yet.

export type BotLinkResult = { ok: true; link: BotLink } | { ok: false; message: string };

/** The context fields a link decides. The UI shows them read-only while it holds. */
export type BotLinkedField = 'season' | 'discordServer' | 'discordThreadUrl';

/** Which of the context's fields the link fills in now. The server only when it's one this site knows. */
export function botLinkedFields(): BotLinkedField[] {
  const link = flagEnabled('botHook') ? botLink() : undefined;
  if (!link) return [];
  return serverById(link.guildId) ? ['season', 'discordServer', 'discordThreadUrl'] : ['season', 'discordThreadUrl'];
}

async function guildNameOf(guildId: string): Promise<string> {
  try {
    const me = await botApi.me();
    const name = me.servers.find((server) => server.id === guildId)?.name;
    if (name) return name;
  } catch {
    // Only shown to the host, so the registry's name will do.
  }
  return serverById(guildId)?.name ?? serverById(guildId)?.label ?? 'A server';
}

/**
 * Puts the link on the context that asked, with what it decides there. A new link tidies away
 * rounds still listening to rounds outside its season (another game's), unless `keepRounds`: the
 * same game's next season keeps everything here as it is.
 */
async function linkTo(
  claim: ContextClaim,
  guildId: string,
  guildName: string,
  game: { id: string; title: string },
  season: { id: string; number: number; thread_id: string },
  keepRounds = false,
): Promise<BotLink> {
  const link: BotLink = {
    guildId,
    gameId: game.id,
    seasonId: season.id,
    threadId: season.thread_id,
    guildName,
    gameTitle: game.title,
    seasonNumber: season.number,
  };
  let seasonRoundIds: Set<string> | undefined;
  try {
    const { rounds } = await botApi.season(guildId, season.id);
    if (!keepRounds) seasonRoundIds = new Set(rounds.map((round) => round.id));
    if (claim.held()) setSeasonView({ seasonId: season.id, rounds, ended: null });
  } catch {
    // The rounds are only to tidy up after an older link. The link stands without them.
  }
  const server = serverById(guildId);
  applyBotLink(
    claim.id,
    link,
    { season: season.number, ...(server ? { discordServer: server.label } : {}), discordThreadUrl: discordThreadUrl(guildId, season.thread_id) },
    seasonRoundIds,
  );
  void syncBotNow();
  return link;
}

/** A game's running season, with its next one started when it's between seasons. */
async function runningSeason(guildId: string, gameId: string): Promise<{ game: BotGame; season: BotGame['seasons'][number]; started: boolean }> {
  let game = await botApi.game(guildId, gameId);
  const running = [...game.seasons].reverse().find((each) => each.status === 'active');
  if (running) return { game, season: running, started: false };
  const created = await botApi.action<BotSeasonCreated>(guildId, 'season.create', { gameId });
  game = await botApi.game(guildId, gameId);
  const season = game.seasons.find((each) => each.id === created.seasonId) ?? {
    id: created.seasonId,
    number: created.number,
    title: null,
    status: 'active',
    thread_id: game.seasons.at(-1)?.thread_id ?? '',
  };
  return { game, season, started: true };
}

/**
 * The games on the bot other competitions in this browser are connected to, as guild and game,
 * with that competition's name. A game runs one competition: two would both send it their changes.
 */
export function botGamesInUse(exceptCtxId = activeContextId()): Map<string, string> {
  const used = new Map<string, string>();
  for (const context of contexts()) {
    if (context.id !== exceptCtxId && context.botLink) used.set(gameKey(context.botLink), context.name?.trim() || 'Untitled context');
  }
  return used;
}

/**
 * Links this context to a game already on the bot, in its running season. A game between
 * seasons gets its next one started here, rather than sending the host to Discord. When the
 * names differ, `nameFrom` says which wins: 'game' renames this context, 'context' renames the game.
 */
export async function botConnectGame(guildId: string, gameId: string, nameFrom: 'game' | 'context', guildName?: string): Promise<BotLinkResult> {
  const claim = claimContext();
  if (!claim.id) return { ok: false, message: 'Open a competition first.' };
  const usedBy = botGamesInUse(claim.id).get(gameKey({ guildId, gameId }));
  if (usedBy) return { ok: false, message: `“${usedBy}” is already connected to that game. A game can only run one competition here.` };
  try {
    const { game, season } = await runningSeason(guildId, gameId);
    const contextName = contextNameOf(claim.id)?.trim() ?? '';
    let title = game.title;
    if (nameFrom === 'context' && contextName && contextName !== game.title) {
      const renamed = await botApi.action<{ ok?: boolean; title?: string }>(guildId, 'game.rename', { gameId, title: contextName });
      title = renamed.title ?? contextName;
    }
    const link = await linkTo(claim, guildId, guildName ?? (await guildNameOf(guildId)), { id: gameId, title }, season);
    // After the link, so it's the new game the context's name already matches: nothing goes back.
    if (nameFrom === 'game' && contextName !== game.title) renameContext(claim.id, game.title);
    return { ok: true, link };
  } catch (error) {
    return { ok: false, message: describe(error) };
  }
}

/**
 * Starts a game on the bot in a Discord thread, named after this context, and links it. The
 * thread is its link (Copy Link in Discord), which says which server it's in. A bare thread id
 * needs `guildId` with it.
 */
export async function botCreateGame(threadLink: string, guildId?: string): Promise<BotLinkResult> {
  const thread = parseThreadLink(threadLink);
  if (!thread)
    return { ok: false, message: "That doesn't look like a Discord thread. In Discord, right-click the thread, then Copy Link, and paste that here." };
  const guild = thread.guildId ?? guildId;
  if (!guild) return { ok: false, message: "Paste the thread's link rather than its id, so I know which server it's in." };
  const claim = claimContext();
  if (!claim.id) return { ok: false, message: 'Open a competition first.' };
  const title = contextNameOf(claim.id)?.trim() || 'Untitled competition';
  try {
    const created = await botApi.action<BotGameCreated>(guild, 'game.create', { thread: threadLink.trim(), title });
    const link = await linkTo(
      claim,
      guild,
      await guildNameOf(guild),
      { id: created.gameId, title: created.title },
      { id: created.seasonId, number: created.seasonNumber, thread_id: created.threadId },
    );
    return { ok: true, link };
  } catch (error) {
    return { ok: false, message: describe(error) };
  }
}

/**
 * The linked season has ended on the bot: this starts the game's next one there and links to it,
 * keeping everything here as it is. If a new season is already running there, it links to that.
 */
export async function botStartNextSeason(): Promise<BotLinkResult> {
  const claim = claimContext();
  const link = botLinkOf(claim.id);
  if (!link) return { ok: false, message: "This competition isn't connected to the TPG bot." };
  try {
    const { game, season, started } = await runningSeason(link.guildId, link.gameId);
    const next = await linkTo(claim, link.guildId, link.guildName, { id: link.gameId, title: game.title }, season, true);
    if (!started && season.id !== link.seasonId)
      pushHostNotice({ kind: 'info', text: `Season ${season.number} was already running on the bot, so I've connected to that.` });
    return { ok: true, link: next };
  } catch (error) {
    return { ok: false, message: describe(error) };
  }
}

// ─── Keeping the bot round in step with edits made here ──────
// Only the tab that made an edit sends it: host.ts calls these hooks from the edit's own call
// path, never from an effect every tab would run. Edits coalesce per round for a moment, so a
// burst of typing goes as one update. Locked rounds never push.

export const BOT_PUSH_DEBOUNCE_MS = 2_000;

interface PendingRound {
  ctxId: string;
  roundId: string;
  what: Set<BotRoundChange>;
  timer: ReturnType<typeof setTimeout>;
}

const pendingRounds = new Map<string, PendingRound>();
const pendingRenames = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Set<Promise<void>>();

/**
 * The "still closes on Discord" notice each round has up, by context and round, so it goes once
 * it's no longer true: the bot took a new end time, or the end here is the one it has again.
 */
const stillCloses = new Map<string, string>();

function clearStillCloses(ctxId: string, roundId: string): void {
  const key = `${ctxId}␟${roundId}`;
  const text = stillCloses.get(key);
  if (text === undefined) return;
  stillCloses.delete(key);
  dismissHostNoticeText(text);
}

/** A datetime-local end and the bot's closing time are the same, to the minute the end is set in. */
function endsTogether(endTime: string | undefined, closesAt: string | null): boolean {
  if (!endTime || !closesAt) return false;
  return Math.abs(new Date(endTime).getTime() - new Date(closesAt).getTime()) < 60_000;
}

/** What each bot round was last sent, or opened with, so an edit that changes nothing there sends nothing. */
const sentToBot = new Map<string, { title?: string; targets?: string; endTime?: string }>();
const rememberSent = (botRoundId: string, sent: { title?: string; targets?: string; endTime?: string }) =>
  sentToBot.set(botRoundId, { ...sentToBot.get(botRoundId), ...sent });

const pushes = (ctxId: string) => flagEnabled('botHook') && !!botLinkOf(ctxId);

function track(work: Promise<void>): Promise<void> {
  inFlight.add(work);
  return work.finally(() => inFlight.delete(work));
}

function queueRoundPush(ctxId: string, roundId: string, what: Iterable<BotRoundChange>): void {
  const key = `${ctxId}␟${roundId}`;
  const pending = pendingRounds.get(key);
  if (pending) clearTimeout(pending.timer);
  const entry: PendingRound = pending ?? { ctxId, roundId, what: new Set(), timer: undefined as unknown as ReturnType<typeof setTimeout> };
  for (const each of what) entry.what.add(each);
  entry.timer = setTimeout(() => void runRoundPush(key), BOT_PUSH_DEBOUNCE_MS);
  pendingRounds.set(key, entry);
}

function runRoundPush(key: string): Promise<void> {
  const pending = pendingRounds.get(key);
  if (!pending) return Promise.resolve();
  pendingRounds.delete(key);
  clearTimeout(pending.timer);
  return track(pushRound(pending.ctxId, pending.roundId, pending.what));
}

/** Sends what changed about one round, read from the round as it is now. */
async function pushRound(ctxId: string, roundId: string, what: ReadonlySet<BotRoundChange>): Promise<void> {
  const link = botLinkOf(ctxId);
  const round = roundOf(ctxId, roundId);
  if (!flagEnabled('botHook') || !link || !round?.botRoundId || round.status === 'locked') return;
  const botRoundId = round.botRoundId;
  const sent = sentToBot.get(botRoundId) ?? {};
  const change: { title?: string; targets?: ReturnType<typeof botTargets>; lastsMs?: number } = {};
  const after: typeof sent = {};
  if (what.has('title')) {
    const title = botRoundTitle(round);
    if (title !== sent.title) change.title = after.title = title;
  }
  if (what.has('targets')) {
    const targets = botTargets(targetsOfRound(round));
    const shape = JSON.stringify(targets);
    // A round with targets doesn't go to none on the bot because of an edit halfway through.
    if (targets.length > 0 && shape !== sent.targets) {
      change.targets = targets;
      after.targets = shape;
    }
  }
  if (what.has('end')) {
    // The bot only takes a new end time for an open round, and only one still to come.
    const open = botStatusOf(link, botRoundId) === 'open';
    const lastsMs = open ? lastsMsUntil(round.endTime, Date.now()) : undefined;
    const closesAt = botClosesAtOf(link, botRoundId);
    if (lastsMs && round.endTime !== sent.endTime) {
      change.lastsMs = lastsMs;
      after.endTime = round.endTime;
    } else if (open && !lastsMs && round.endTime !== sent.endTime) {
      // Cleared, passed or more than a year off: the bot keeps the end it has, so the host hears it.
      if (closesAt) {
        const text = `Round ${round.index} still closes on Discord on ${whenOnDiscord(closesAt)}: the bot only takes an end time that's still to come, within a year. To close it now, end it from the round bar.`;
        clearStillCloses(ctxId, roundId);
        stillCloses.set(`${ctxId}␟${roundId}`, text);
        pushHostNotice({ kind: 'info', text });
      }
    } else if (endsTogether(round.endTime, closesAt)) {
      // Back to the end the bot has: nothing left to say.
      clearStillCloses(ctxId, roundId);
    }
  }
  if (Object.keys(change).length === 0) return;
  try {
    await botApi.action(link.guildId, 'round.update', { gameId: link.gameId, roundId: botRoundId, ...change });
    rememberSent(botRoundId, after);
    if (change.lastsMs) clearStillCloses(ctxId, roundId);
    // Players go by the start post, and it still shows the targets it went out with.
    if (change.targets && botStatusOf(link, botRoundId) === 'open') setStaleStart({ ctxId, roundId, botRoundId });
  } catch (error) {
    pushHostNotice({ kind: 'error', text: `I couldn't update Round ${round.index} on the bot: ${describe(error)}` });
  }
}

function runRename(ctxId: string): Promise<void> {
  clearTimeout(pendingRenames.get(ctxId));
  pendingRenames.delete(ctxId);
  return track(pushRename(ctxId));
}

async function pushRename(ctxId: string): Promise<void> {
  const link = botLinkOf(ctxId);
  const name = contextNameOf(ctxId)?.trim();
  if (!flagEnabled('botHook') || !link || !name || name === link.gameTitle) return;
  try {
    const renamed = await botApi.action<{ ok?: boolean; title?: string }>(link.guildId, 'game.rename', { gameId: link.gameId, title: name });
    patchBotLink(ctxId, { gameTitle: renamed.title ?? name });
  } catch (error) {
    pushHostNotice({ kind: 'error', text: `I couldn't rename the game on the bot: ${describe(error)}` });
  }
}

setBotEditHooks({
  contextRenamed(ctxId) {
    if (!pushes(ctxId)) return;
    clearTimeout(pendingRenames.get(ctxId));
    pendingRenames.set(
      ctxId,
      setTimeout(() => void runRename(ctxId), BOT_PUSH_DEBOUNCE_MS),
    );
  },
  roundEdited(ctxId, roundId, what) {
    const round = roundOf(ctxId, roundId);
    if (!pushes(ctxId) || !round?.botRoundId || round.status === 'locked') return;
    queueRoundPush(ctxId, roundId, [what]);
  },
});

/** Sends every change still waiting, now, and resolves once they've gone. Before a start or an end, so the bot has the latest. */
export async function flushBotPushes(): Promise<void> {
  const work = [...[...pendingRenames.keys()].map(runRename), ...[...pendingRounds.keys()].map(runRoundPush)];
  await Promise.all([...work, ...inFlight]);
}

// ─── Review decisions go to the bot, which owns them ─────────

export type BotDecision = 'verify' | 'reject' | 'ignore' | 'reopen' | 'request_edit';

const ACTION: Record<BotDecision, { name: string; status: Exclude<BotStatus, 'withdrawn'> }> = {
  verify: { name: 'submission.verify', status: 'verified' },
  reject: { name: 'submission.reject', status: 'rejected' },
  ignore: { name: 'submission.ignore', status: 'ignored' },
  reopen: { name: 'submission.reopen', status: 'seen' },
  // The player is told the reason. Until they edit it, the post doesn't count (BOT_DECISION).
  request_edit: { name: 'submission.request_edit', status: 'needs_edit' },
};

/** A decision can't be taken over one already made: it takes a Reopen first, as on Discord. */
export const botPostIsOpen = (message: ParsedThreadMessage) => message.bot?.status === 'seen' || message.bot?.status === 'incomplete';

async function send(claim: ContextClaim, link: BotLink, message: ParsedThreadMessage, name: string, body: object): Promise<boolean> {
  try {
    const result = await botApi.action(link.guildId, name, { submissionId: message.id, expected_version: message.bot!.version, ...body });
    if (result.version !== undefined) patchBotRow(claim, message.id, (row) => ({ bot: { ...row.bot!, version: result.version! } }));
    if (result.replySkipped) pushHostNotice({ kind: 'info', text: "It's done, but the bot is over its limit for replies, so it didn't say so in the thread." });
    return true;
  } catch (error) {
    pushHostNotice({ kind: error instanceof BotApiError && error.status === 409 ? 'conflict' : 'error', text: describe(error) });
    return false;
  } finally {
    void syncBotNow();
  }
}

/**
 * Shown at once, so going through a round stays quick. If the bot says no, the host is
 * told, and the sync that follows puts the row back. Reject and request_edit need a reason,
 * which the player is told.
 */
export function botDecide(message: ParsedThreadMessage, decision: BotDecision, reason?: string): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link || !message.bot) return Promise.resolve(false);
  const claim = claimContext();
  if (!botRoundEditable(claim)) return Promise.resolve(false);
  const { name, status } = ACTION[decision];
  patchBotRow(claim, message.id, (row) => ({ ...BOT_DECISION[status], bot: { ...row.bot!, status, ...(reason ? { reason } : {}) } }));
  return send(claim, link, message, name, reason ? { reason } : {});
}

/**
 * A player edited their post after the round closed, and the bot held the edit for the host.
 * 'accept' makes it count; 'dismiss' keeps the post as it was (the edit stays on Discord).
 */
export function botSettleEdit(message: ParsedThreadMessage, settle: 'accept' | 'dismiss'): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link || !message.bot) return Promise.resolve(false);
  const claim = claimContext();
  if (!botRoundEditable(claim)) return Promise.resolve(false);
  patchBotRow(claim, message.id, (row) => {
    const { heldEdit: _settled, ...bot } = row.bot!;
    return { bot };
  });
  return send(claim, link, message, settle === 'accept' ? 'submission.accept_edit' : 'submission.dismiss_edit', {});
}

/** `entryIndex` is null to add the first coordinate to a post that has none. */
export function botMoveCoordinate(message: ParsedThreadMessage, entryIndex: number | null, coord: Coordinate): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link || !message.bot) return Promise.resolve(false);
  const claim = claimContext();
  if (!botRoundEditable(claim)) return Promise.resolve(false);
  const entry = entryIndex === null ? undefined : message.entries[entryIndex];
  if (entryIndex !== null) {
    patchBotRow(claim, message.id, (row) => ({
      entries: row.entries.map((each, index) => (index === entryIndex ? { ...each, coord, corrected: true } : each)),
    }));
  }
  return send(claim, link, message, 'entry.correct', {
    lat: coord.lat,
    lon: coord.lng,
    ...(entry?.botEntryNumber ? { entryNumber: entry.botEntryNumber } : {}),
  });
}

// ─── Rounds and posts ────────────────────────────────────────
// The bot checks every limit and says no in plain words, so a refusal is only passed on.

async function attempt<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    pushHostNotice({ kind: 'error', text: describe(error) });
    return null;
  } finally {
    void syncBotNow();
  }
}

/**
 * Opens a round on the bot for the round on screen, with its targets and end time. The words are
 * the host's when they send some, from Communications. Otherwise it's quiet, unless they ask for
 * the bot's own start message.
 */
export async function botOpenRound(options: { announce?: boolean; text?: string }): Promise<boolean> {
  const link = hostNow.botLink();
  const round = hostNow.viewedRound();
  if (!link || !round) return false;
  const claim = claimContext();
  const lastsMs = lastsMsUntil(round.endTime, Date.now());
  opening++;
  try {
    const opened = await attempt(() =>
      botApi.action<BotRoundOpened>(link.guildId, 'round.open', {
        gameId: link.gameId,
        title: botRoundTitle(round),
        ...(lastsMs ? { lastsMs } : {}),
        targets: botTargets(targetsOfRound(round)),
        ...(options.text ? { text: options.text } : { quiet: !options.announce }),
      }),
    );
    if (!opened) return false;
    setBotRound(claim, opened.roundId);
    if (claim.roundId) markBotStartPost(claim.id, claim.roundId, opened.posted === 'ok' ? (options.text ? 'host' : 'bot') : undefined);
    return true;
  } finally {
    opening--;
  }
}

/** Closes the bot's open round. The round is closed either way, so words that didn't go are said here. */
async function closeOnBot(link: BotLink, text?: string): Promise<void> {
  const closed = await botApi.action<{ outcome: string }>(link.guildId, 'round.close', { gameId: link.gameId, ...(text ? { text } : {}) });
  if (text && closed.outcome !== 'posted') {
    pushHostNotice({
      kind: 'info',
      text:
        closed.outcome === 'none'
          ? "The round is closed, but it already has its closing post, so yours didn't go."
          : "The round is closed, but the bot couldn't post your message right now.",
    });
  }
}

/** Closes the bot's open round, with the host's words if they send some. */
export async function botCloseRound(text?: string): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link) return false;
  return (await attempt(() => closeOnBot(link, text).then(() => true))) ?? false;
}

const NO_ROUND_PLAN: BotStartPlan = {
  roundId: '',
  title: '',
  targets: [],
  endsAt: null,
  lastsMs: undefined,
  laterStart: null,
  text: null,
  textSource: 'none',
  closesFirst: null,
  board: null,
  problems: [],
  blocked: 'There is no round to start.',
};

/**
 * Exactly what starting the round on screen on Discord would do: its title, targets and end time,
 * the words that go with it (the host's "new round" message, else the bot's own if the game has
 * it on), and a round still open there that it closes first.
 *
 * `upcomingId` plans a round set up ahead instead, as the one about to be played: the round bar's
 * "Start round N" moves on to it and opens it on Discord in one go, and shows this first.
 */
export async function botStartPlan(upcomingId?: string): Promise<BotStartPlan> {
  const link = hostNow.botLink();
  const upcoming = upcomingId ? hostNow.rounds().find((each) => each.id === upcomingId) : undefined;
  if (upcomingId && !upcoming) return NO_ROUND_PLAN;
  const first = upcoming ?? hostNow.viewedRound();
  if (!first) return NO_ROUND_PLAN;
  const ctxId = hostNow.contextId();
  // The round as it is after each wait below, as the plan is of what starting it would do then.
  let round = first;
  const refreshed = () => roundOf(ctxId, first.id) ?? round;
  const isCurrent = !!upcoming || round.id === hostNow.currentRound()?.id;
  const targets = messageTargetsFor(round);
  const template = pickAnnouncement(hostNow.announcements(), 'start');
  const text = template ? renderRoundAnnouncement(round, template, { ping: true }) : null;
  const startedAt = Date.now();

  let season = seasonRounds();
  let botPost: BotOwnPost = null;
  if (link) {
    try {
      season = await loadSeasonRounds(link);
    } catch {
      // As of the last sync, then.
    }
    round = refreshed();
    if (!text?.trim()) {
      const lastsMs = lastsMsUntil(round.endTime, startedAt);
      const point = targets[0];
      try {
        botPost = (
          await botApi.roundPosts(link.guildId, link.gameId, {
            title: botRoundTitle(round),
            lastsMs,
            ...(point ? { lat: point.coord.lat, lon: point.coord.lng } : {}),
          })
        ).start;
      } catch {
        botPost = null;
      }
      round = refreshed();
    }
  }
  const status = round.botRoundId ? (season.find((each) => each.id === round.botRoundId)?.status ?? null) : null;
  const open = season.find((each) => each.status === 'open' && each.id !== round.botRoundId);
  const published = hostNow.published();
  const rule = boardServerRule(flagEnabled('botHook') ? link : undefined);
  return buildStartPlan({
    round,
    isCurrent,
    linked: !!link,
    targets,
    botRoundStatus: status,
    otherOpen: open ? { id: open.id, title: open.title } : null,
    template: text,
    botPost,
    board: published && published.status !== 'final' ? { slug: published.slug } : null,
    boardRefusal: published && published.status !== 'final' && rule.kind === 'refused' ? rule.message : null,
    now: startedAt,
  });
}

/**
 * A round that's just opened has a public target, so its board gets that without the host
 * pressing Update. An update goes to whichever competition is on screen, so only while that's
 * still this one. The round is open whatever happens here: a board left behind is only ever said.
 */
async function updateBoardAfterStart(claim: ContextClaim, plan: BotStartPlan, botRoundId: string): Promise<void> {
  if (!plan.board) return;
  if (!claim.held()) {
    pushHostNotice({
      kind: 'error',
      text: `${plan.title} is open on Discord, but you've moved on, so I didn't update its board. Go back to it to update the board from here.`,
    });
    return;
  }
  let problem: string | null = null;
  try {
    const updated = await republishLiveBoard({ startedBotRound: botRoundId });
    if (!updated.ok) problem = updated.error;
  } catch (error) {
    problem = describe(error);
  }
  if (problem)
    pushHostNotice({ kind: 'error', text: `${plan.title} is open on Discord, but your board didn't update: ${problem} You can update it from here.` });
}

/**
 * Starts the round on screen on Discord: closes a round still open there first (with the bot's
 * own closing line, if the game has one on), then opens this one with its targets, title, end
 * time and words, and links it. `plan` is what the host confirmed; without one it's worked out now.
 */
export async function botStartRound(plan?: BotStartPlan): Promise<boolean> {
  const link = hostNow.botLink();
  const claim = claimContext();
  if (!link || !claim.roundId) return false;
  const go = plan ?? (await botStartPlan());
  if (go.roundId !== claim.roundId) {
    pushHostNotice({ kind: 'info', text: "You've moved to another round since. Have another look, then start it again." });
    return false;
  }
  if (go.blocked) {
    pushHostNotice({ kind: 'info', text: go.blocked });
    return false;
  }
  await flushBotPushes();
  let botRoundId: string;
  opening++;
  try {
    if (go.closesFirst) {
      const closed = await attempt(() => botApi.action<{ outcome: string }>(link.guildId, 'round.close', { gameId: link.gameId }));
      if (!closed) return false;
    }
    const endTime = roundOf(claim.id, claim.roundId)?.endTime;
    const lastsMs = lastsMsUntil(go.endsAt ?? undefined, Date.now());
    const opened = await attempt(() =>
      botApi.action<BotRoundOpened>(link.guildId, 'round.open', {
        gameId: link.gameId,
        title: go.title,
        targets: go.targets,
        ...(lastsMs ? { lastsMs } : {}),
        // The bot's own words it writes itself, as the game has them set. Only the host's are sent.
        ...(go.textSource === 'template' && go.text ? { text: go.text } : {}),
      }),
    );
    if (!opened) return false;
    botRoundId = opened.roundId;
    setBotRound(claim, opened.roundId);
    // Whose words the start post went out in says what a fix can be, if its targets change.
    markBotStartPost(claim.id, claim.roundId, opened.posted === 'ok' ? (go.textSource === 'template' && go.text ? 'host' : 'bot') : undefined);
    rememberSent(opened.roundId, { title: go.title, targets: JSON.stringify(go.targets), ...(lastsMs && endTime ? { endTime } : {}) });
    // Anything changed since the plan was made follows straight after, as an update.
    queueRoundPush(claim.id, claim.roundId, ['title', 'targets', 'end']);
  } finally {
    opening--;
  }
  await updateBoardAfterStart(claim, go, botRoundId);
  return true;
}

/** Exactly what ending the round on Discord now would do, and with which words. */
export async function botEndPlan(): Promise<BotEndPlan> {
  const link = hostNow.botLink();
  const viewed = hostNow.viewedRound();
  const ctxId = hostNow.contextId();
  const template = pickAnnouncement(hostNow.announcements(), 'end');
  const text = template ? renderRoundAnnouncement(viewed, template, { ping: true }) : null;
  let season = seasonRounds();
  let botPost: BotOwnPost = null;
  if (link) {
    try {
      season = await loadSeasonRounds(link);
    } catch {
      // As of the last sync, then.
    }
  }
  const open = season.find((each) => each.status === 'open');
  if (link && open && !text?.trim()) {
    try {
      botPost = (await botApi.roundPosts(link.guildId, link.gameId, { title: open.title })).end;
    } catch {
      botPost = null;
    }
  }
  // The round as it is after the waits above.
  const round = viewed ? (roundOf(ctxId, viewed.id) ?? viewed) : null;
  return buildEndPlan({
    linked: !!link,
    botRoundId: round?.botRoundId,
    open: open ? { id: open.id, title: open.title } : null,
    template: text,
    botPost,
    submissions: (round?.snapshot.threadMessages ?? []).filter(countedByBot).length,
  });
}

/** The posts the bot counts in its own closing line: those still standing, decided or not. */
const countedByBot = (message: ParsedThreadMessage) =>
  message.bot?.status === 'seen' || message.bot?.status === 'verified' || message.bot?.status === 'needs_edit';

/**
 * Ends the round on Discord now. The words are `text` when given (an empty string: none of the
 * host's), else the host's end message from Communications if they have one, else the bot's own
 * closing line if the game has it on.
 */
export async function botEndRound(text?: string): Promise<boolean> {
  if (!hostNow.botLink()) return false;
  await flushBotPushes();
  let words = text;
  if (words === undefined) {
    const template = pickAnnouncement(hostNow.announcements(), 'end');
    words = template ? renderRoundAnnouncement(hostNow.viewedRound(), template, { ping: true }) : undefined;
  }
  return botCloseRound(words?.trim() ? words : undefined);
}

/** What posting the round on screen's results would do: its results message, rendered, and why it can't go if it can't. */
export function botResultsPlan(): BotResultsPlan {
  const round = viewedRound();
  const link = botLink();
  if (!round) return { roundId: '', botRoundId: null, title: '', text: null, posted: false, problems: [], blocked: 'There is no round on screen.' };
  const template = pickAnnouncement(announcements(), 'results');
  const status = link && round.botRoundId ? (botStatusOf(link, round.botRoundId) ?? null) : null;
  return buildResultsPlan({
    round,
    linked: !!link,
    botRoundStatus: status,
    template: template ? renderRoundAnnouncement(round, template, { ping: true }) : null,
  });
}

const postResultsOnBot = (link: BotLink, botRoundId: string, text: string) => {
  const userIds = mentionedUserIds(text);
  return botApi.action(link.guildId, 'round.post_results', {
    gameId: link.gameId,
    roundId: botRoundId,
    text,
    ...(userIds.length ? { userIds, confirmed: true } : {}),
  });
};

/** The round's results, as the host's template wrote them. A round only has one results post. */
export async function botPostResults(botRoundId: string, text: string): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link) return false;
  const ctxId = claimContext().id;
  const posted = await attempt(() => postResultsOnBot(link, botRoundId, text));
  if (!posted) return false;
  const round = hostNow.rounds().find((each) => each.botRoundId === botRoundId);
  if (round) markBotResultsPosted(ctxId, round.id);
  pushHostNotice({ kind: 'info', text: 'Your results are on their way to the thread.' });
  return true;
}

// ─── Finishing a round ───────────────────────────────────────
// The end of a round as one step: close it on Discord if it's still open, lock it, post the
// results, update the board. Parts run in order and stop at the first that fails, saying which,
// and everything after it stays where the round bar can pick it up.

/** The ids of posts nobody has decided on yet, in a round as it's stored. */
function waitingIds(round: HostRound): string[] {
  return round.snapshot.threadMessages.filter(waitingForReview).map((message) => message.id);
}

/** Exactly what finishing the round on screen would do. */
export async function botFinishPlan(): Promise<BotFinishPlan> {
  const link = flagEnabled('botHook') ? hostNow.botLink() : undefined;
  const viewed = hostNow.viewedRound();
  const ctxId = hostNow.contextId();
  if (!viewed)
    return buildFinishPlan({
      round: { id: '', index: 0, status: 'locked' },
      isCurrent: false,
      linked: false,
      close: null,
      template: null,
      waiting: [],
      board: null,
      boardRefusal: null,
    });
  // Fresh from the bot: only this round being open there makes closing it part of this.
  const endPlan = link && viewed.botRoundId ? await botEndPlan() : null;
  // The round as it is after that wait.
  const round = roundOf(ctxId, viewed.id) ?? viewed;
  const template = pickAnnouncement(hostNow.announcements(), 'results');
  const published = hostNow.published();
  const rule = boardServerRule(link);
  return buildFinishPlan({
    round,
    isCurrent: round.id === hostNow.currentRound()?.id,
    linked: !!link,
    close: endPlan?.closes?.id === round.botRoundId ? endPlan : null,
    template: template ? renderRoundAnnouncement(round, template, { ping: true }) : null,
    waiting: waitingIds(round),
    board: published && published.status !== 'final' ? { slug: published.slug } : null,
    boardRefusal: published && published.status !== 'final' && rule.kind === 'refused' ? rule.message : null,
  });
}

/**
 * Finishes the round the plan is for. Every part goes by the ids the host confirmed, and what
 * only makes sense on screen (rendering the results, the board's update) stops if the tab has
 * moved on. Each stop says what happened and where it's left.
 */
export async function finishRound(plan: BotFinishPlan): Promise<boolean> {
  const claim = claimContext();
  const name = `Round ${plan.index}`;
  if (!claim.roundId || claim.roundId !== plan.roundId) {
    pushHostNotice({ kind: 'info', text: "You've moved to another round since. Have another look, then finish it again." });
    return false;
  }
  if (plan.blocked) {
    pushHostNotice({ kind: 'info', text: plan.blocked });
    return false;
  }
  const stop = (text: string) => {
    pushHostNotice({ kind: 'error', text });
    void syncBotNow();
    return false;
  };
  const link = flagEnabled('botHook') ? botLinkOf(claim.id) : undefined;

  if (plan.close && link) {
    await flushBotPushes();
    try {
      await closeOnBot(link, plan.close.textSource === 'template' ? (plan.close.text ?? undefined) : undefined);
    } catch (error) {
      return stop(`I couldn't close ${name} on Discord, so nothing else happened: ${describe(error)}`);
    }
  }

  // Posts from the last few seconds before it closed. Anything new has to be seen before it's locked in.
  if (link && plan.botRoundId) {
    try {
      const applied = applyBotRound(claim, await botApi.submissions(link.guildId, plan.botRoundId));
      const round = applied === 'applied' ? roundOf(claim.id, plan.roundId) : undefined;
      const newcomers = round ? waitingIds(round).filter((id) => !plan.waiting.includes(id)).length : 0;
      if (newcomers > 0)
        return stop(`${newcomers === 1 ? 'Another post' : `${newcomers} more posts`} came in as ${name} closed. Have a look, then finish it from here.`);
    } catch (error) {
      return stop(`I couldn't get ${name}'s last posts from the bot, so I stopped before locking it: ${describe(error)}`);
    }
  }

  const locked = await lockClaimedRound(claim);
  if (!locked && roundOf(claim.id, plan.roundId)?.status !== 'locked') {
    return stop(`I couldn't lock ${name}, so I stopped there. Have a look, then finish it again.`);
  }

  const done = [plan.close ? 'closed on Discord' : null, 'locked'].filter((part): part is string => !!part);
  if (plan.results || plan.board) {
    if (!claim.held()) return stop(`${name} is locked, but you've moved on, so I stopped there. Go back to it to pick up the rest.`);
  }

  if (plan.results && link && plan.botRoundId) {
    // Exactly the words the host saw: posts or rulings may have moved things since the preview.
    const template = pickAnnouncement(hostNow.announcements(), 'results');
    const text = template ? renderRoundAnnouncement(roundOf(claim.id, plan.roundId) ?? null, template, { ping: true }) : '';
    if (text.trim() !== plan.results.text.trim()) {
      return stop(`${name} is locked, but its results changed as it closed, so I didn't post them. Look them over, then post them from here.`);
    }
    try {
      await postResultsOnBot(link, plan.botRoundId, text);
      markBotResultsPosted(claim.id, plan.roundId);
      done.push('results on their way to the thread');
    } catch (error) {
      return stop(`${name} is locked, but its results didn't go: ${describe(error)} You can post them from here.`);
    }
  }

  if (plan.board) {
    // The results post took a while, and an update goes to whichever competition is on screen.
    if (!claim.held())
      return stop(`${name} is ${listWords(done)}, but you've moved on, so I didn't update its board. Go back to it to update the board from here.`);
    const updated = await republishLiveBoard();
    if (!updated.ok) return stop(`${name} is ${listWords(done)}, but your board didn't update: ${updated.error} You can update it from here.`);
    done.push('board updated');
  }

  pushHostNotice({ kind: 'info', text: `${name} is finished: ${listWords(done)}.` });
  void syncBotNow();
  return true;
}

/**
 * Fixes the bot's post of that kind in the thread, with new words. It allows a few edits. With
 * `botRoundId` it's that round's post, and the bot says so if it hasn't one: without, it's the
 * latest round's, which may not be the round the host has on screen.
 */
export async function botEditPost(kind: 'start' | 'end' | 'results', text: string, botRoundId?: string): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link) return false;
  const edited = await attempt(() =>
    botApi.action(link.guildId, 'round.edit_post', { gameId: link.gameId, kind, text, ...(botRoundId ? { roundId: botRoundId } : {}) }),
  );
  if (edited) pushHostNotice({ kind: 'info', text: 'Your fix is on its way to the thread.' });
  return edited !== null;
}

// ─── A start post that shows old targets ─────────────────────
// Players go by the start post. Once a round open on Discord gets new targets, the bot has them,
// but the post still shows what it went out with. Only the tab that made the change hears it.

const [staleStart, setStaleStart] = createSignal<{ ctxId: string; roundId: string; botRoundId: string } | null>(null);

export interface BotStartPostStale {
  index: number;
  botRoundId: string;
  /** Whose words the start post went out in: the host's (which can be written again), the bot's own, or none from here. */
  words: 'host' | 'bot' | 'none';
}

/** The round on screen's start post on Discord still shows targets it no longer has, while the round is open there. */
export function botStartPostStale(): BotStartPostStale | null {
  const stale = staleStart();
  const link = botLink();
  const round = viewedRound();
  if (!stale || !link || !round || stale.ctxId !== activeContextId() || stale.roundId !== round.id || round.botRoundId !== stale.botRoundId) return null;
  if (botStatusOf(link, stale.botRoundId) !== 'open') return null;
  return { index: round.index, botRoundId: stale.botRoundId, words: round.botStartPost ?? 'none' };
}

export function dismissStartPostStale(): void {
  setStaleStart(null);
}

/** The start post written again for the round on screen, from the host's start message as it reads now. */
export function botStartPostFix(): { botRoundId: string; text: string | null; blocked: string | null } {
  const stale = botStartPostStale();
  const round = viewedRound();
  if (!stale || !round) return { botRoundId: '', text: null, blocked: 'There is nothing to update.' };
  const template = pickAnnouncement(announcements(), 'start');
  const text = template ? renderRoundAnnouncement(round, template, { ping: true }) : '';
  return text.trim()
    ? { botRoundId: stale.botRoundId, text, blocked: null }
    : { botRoundId: stale.botRoundId, text: null, blocked: "You don't have a start message any more. Add one in Communications first." };
}

/** Rewrites that round's start post. The bot allows 5 edits to a post, and says so when that's used up. */
export async function botUpdateStartPost(botRoundId: string, text: string): Promise<boolean> {
  const edited = await botEditPost('start', text, botRoundId);
  if (edited && staleStart()?.botRoundId === botRoundId) setStaleStart(null);
  return edited;
}

/** A reminder in the host's words, pinging these people. The bot leaves out anyone who's turned pings off with it. */
export async function botRemind(text: string, userIds: readonly string[]): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link) return false;
  const sent = await attempt(() => botApi.action<{ pinged: number }>(link.guildId, 'round.remind', { gameId: link.gameId, text, userIds, confirmed: true }));
  if (sent) pushHostNotice({ kind: 'info', text: `Reminder sent, pinging ${sent.pinged === 1 ? '1 person' : `${sent.pinged} people`}.` });
  return sent !== null;
}

/** Any other message, in the thread. A server admin has to allow these, and the bot says so if they haven't. */
export async function botAnnounce(text: string): Promise<boolean> {
  const link = hostNow.botLink();
  if (!link) return false;
  const posted = await attempt(() => botApi.action(link.guildId, 'round.announce', { gameId: link.gameId, text }));
  if (posted) pushHostNotice({ kind: 'info', text: 'Your message is on its way to the thread.' });
  return posted !== null;
}

/**
 * Lets go of the game on the bot. A board reading its round live stops: the link is what that
 * read went through, and it's the last chance to revoke the key.
 */
export function botDisconnect(): void {
  const claim = claimContext();
  const link = botLinkOf(claim.id);
  const pub = publishedOf(claim.id);
  setBotLink(undefined);
  if (!link || !pub?.live) return;
  void stopBoardLive({ ctxId: claim.id, slug: pub.slug, guildId: link.guildId, keyId: pub.live.keyId, forget: true }).then((result) => {
    if (!result.ok)
      pushHostNotice({ kind: 'error', text: `I've disconnected the game, but I couldn't switch off its live round on the board: ${result.error}` });
  });
}

/** Mentions in a preview as Discord shows them: you, or a player this tool knows, by name; anyone else as @someone. */
export function readableMentions(text: string): string {
  const me = currentUser();
  return mentionsInWords(text, (userId) => {
    if (me?.discord_id === userId) return me.global_name || me.username;
    const known = players().find((player) => player.discordUserId === userId);
    return known ? playerName(known.id) : undefined;
  });
}

// ─── What to do next with the round on screen ────────────────

const hasTargets = (round: HostRound) => round.snapshot.targets.some((target) => parseCoordinate(target.input));

/** A post nobody has decided on yet: what Review counts, plus a bot post still waiting there. */
const waitingForReview = (message: ParsedThreadMessage) =>
  !message.reviewed && (messageHasImage(message) || message.entries.length > 0 || message.source === 'bot');

/** The round bar's next step for the round on screen, with the bot or without it (lib/host/next-step). */
export const roundStep = appMemo<RoundStep>(() => {
  const round = viewedRound();
  const current = currentRound();
  const list = rounds();
  const link = flagEnabled('botHook') ? botLink() : undefined;
  const at = list.findIndex((each) => each.id === round?.id);
  const currentAt = list.findIndex((each) => each.id === current?.id);
  const upNext = list.slice(currentAt + 1).find((each) => each.status !== 'locked');
  const posts = threadMessages();
  return nextRoundStep({
    round: round
      ? {
          index: round.index,
          status: round.status,
          hasTargets: hostTargets.validTargets().length > 0,
          endTime: round.endTime,
          botRoundId: round.botRoundId,
          resultsPosted: !!round.botResultsPosted,
          place: round.id === current?.id ? 'current' : at < currentAt ? 'past' : 'future',
        }
      : null,
    currentIndex: current?.index ?? null,
    linked: !!link,
    botRoundStatus: link && round?.botRoundId ? (seasonRounds().find((each) => each.id === round.botRoundId)?.status ?? null) : null,
    posts: posts.length,
    postsWaiting: posts.filter(waitingForReview).length,
    next: upNext ? { index: upNext.index, hasTargets: hasTargets(upNext) } : { index: (current?.index ?? 0) + 1, hasTargets: false },
    boardPublished: !!working.published && working.published.status !== 'final',
    boardStale: boardHasDrift(),
    now: now(),
  });
});
