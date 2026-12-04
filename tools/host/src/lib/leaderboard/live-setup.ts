// The live round's key: what switches a board's live feed on, keeps it going
// and switches it off.
//
// The host publishes the scored rounds; the round in play is read from the TPG
// bot by the Worker, with a read-only key for that one game. That key only ever
// passes through here on its way from the bot to the Worker. It's never kept,
// logged or written anywhere in the tool; `published.live` holds its id.
//
// Keys run out, so one is renewed with under 30 days to go: mint the new one,
// hand it over, revoke the old. Two tabs must not both mint, and a tab can't
// trust its own view of what another just did, so the check and the mint happen
// inside a Web Lock, against what's actually saved.
//
// A key can also stop early, and only the people reading the board would see
// that. So the tool asks the bot about the saved key: at each publish, once per
// tool open from the sync, and before anything replaces it. One that has run out
// is only time passing, so it's replaced and the host hears about it once. One
// that was revoked, or has gone from the bot's list, is someone saying stop: the
// live round goes off, the host hears about it once, and only the host ticking
// the box in Publish starts it again.

import { CommunityApiError, type LeaderboardsApi } from '@tpg-kit/client';
import { type BotApi, BotApiError } from '@tpg-kit/client';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { ensureFreshToken } from '@tpg-kit/shell/auth';
import { commitBoardLive, committedContext, publishedOf, pushHostNotice } from '../../stores/host';
import type { BoardLive, BotLink } from '@tpg-kit/scoring';
import { siteApi } from '@tpg-kit/shell/api';
import { livePlayerId } from '@tpg-kit/board';

/**
 * The site's TPG bot and boards (the site client's `bot` and `leaderboards` members), looked up at
 * each call.
 */
const botApi: BotApi = new Proxy({} as BotApi, { get: (_target, name) => siteApi().bot[name as keyof BotApi] });
const leaderboardBackend: LeaderboardsApi = new Proxy({} as LeaderboardsApi, { get: (_target, name) => siteApi().leaderboards[name as keyof LeaderboardsApi] });

const DAY_MS = 86_400_000;
export const LIVE_KEY_DAYS = 90;
export const LIVE_RENEW_WITHIN_MS = 30 * DAY_MS;
/** After a failed renewal: it's quiet about it, and doesn't try on every sync. */
const RETRY_MS = 6 * 3_600_000;

export interface LiveBoardTarget {
  ctxId: string;
  slug: string;
  salt: string;
  link: BotLink;
}

/** `live` is null when the board has no live round after this: nothing to carry on, or the key was revoked. */
export type LiveResult = { ok: true; live: BoardLive | null } | { ok: false; error: string };

/** What came of it inside the lock. `runOut`: the saved setup, whose key has expired and couldn't be replaced. */
type Attempt = { ok: true; live: BoardLive | null } | { ok: false; error: string; runOut?: BoardLive };

/**
 * Has this round opened on the bot? Only then is its target public in the thread.
 * A round here can be linked to one still set to open by itself, so this asks the
 * bot rather than going by the link. If the bot can't say, the answer is no: a
 * board missing a target is put right by the next update, a leaked one isn't.
 */
export async function botRoundStarted(link: BotLink, botRoundId: string | undefined): Promise<boolean> {
  if (!botRoundId) return false;
  try {
    const { rounds } = await botApi.season(link.guildId, link.seasonId);
    const status = rounds.find((round) => round.id === botRoundId)?.status;
    return status === 'open' || status === 'closed';
  } catch {
    return false;
  }
}

/** Says which salt a setup was handed, without being usable as the salt. */
export const saltTagOf = (salt: string): Promise<string> => livePlayerId('tpg-live-setup', salt);

/**
 * The setup needs doing again: its key's nearly out, it's for an older season, or it was handed a
 * different salt from the board's (a restored context can end up with a new one). A setup with no
 * tag can't say which it was handed, so it counts as different.
 */
export function liveKeyDue(live: BoardLive, link: BotLink, now: number, saltTag?: string): boolean {
  if (live.seasonId !== link.seasonId) return true;
  if (saltTag !== undefined && live.saltTag !== saltTag) return true;
  return !(new Date(live.expiresAt).getTime() - now >= LIVE_RENEW_WITHIN_MS);
}

/** Why it didn't work, in words a host can use. */
function said(error: unknown): string {
  if (error instanceof BotApiError) return error.message.replace(/\*\*|`/g, '');
  // The board's server says why it won't take a key in words of its own.
  if (error instanceof CommunityApiError) return error.status === 400 || error.status === 503 ? error.message : 'the board didn’t accept it just now.';
  return error instanceof Error ? error.message : 'something went wrong on the way.';
}

/** Run `fn` holding this board's lock. `wait: false` skips it if another tab has the lock. */
async function withBoardLock<T>(slug: string, wait: boolean, fn: () => Promise<T>, skipped: T): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return fn();
  return locks.request(`tpg-board-live:${slug}`, { ifAvailable: !wait }, async (lock) => (lock ? fn() : skipped));
}

/** Mint, hand over, record, revoke the old one. A key that never reached the board is revoked again. */
async function mintAndHandOver(target: LiveBoardTarget, previous: BoardLive | undefined, saltTag: string): Promise<BoardLive> {
  const { link } = target;
  const created = await botApi.createGameKey(link.guildId, link.gameId, { scopes: ['read:submissions'], days: LIVE_KEY_DAYS });
  try {
    const token = await ensureFreshToken();
    if (!token) throw new Error('your session has run out, so sign in again.');
    await leaderboardBackend.setLive(
      target.slug,
      { guildId: link.guildId, gameId: link.gameId, seasonId: link.seasonId, key: created.key, salt: target.salt },
      token,
    );
  } catch (error) {
    await botApi.revokeKey(link.guildId, created.id).catch(() => undefined);
    throw error;
  }
  const live: BoardLive = { keyId: created.id, expiresAt: new Date(created.expiresAt).toISOString(), seasonId: link.seasonId, saltTag };
  // Saved before the lock lets go, so the next tab in sees it.
  await commitBoardLive(target.ctxId, target.slug, live);
  // The old key has nowhere left to be used. If this fails it runs out by itself.
  if (previous && previous.keyId !== live.keyId) await botApi.revokeKey(link.guildId, previous.keyId).catch(() => undefined);
  return live;
}

/** Keys this tab has found run out and not yet replaced, so a retry needn't ask the bot again. */
const deadKeys = new Set<string>();

type KeyState = 'fine' | 'expired' | 'revoked' | 'unknown';

/** What the bot says about this key. Couldn't tell is its own answer: nothing is replaced or switched off on a maybe. */
async function keyStateOnBot(link: BotLink, keyId: string): Promise<KeyState> {
  try {
    const key = (await botApi.gameKeys(link.guildId, link.gameId)).find((each) => each.id === keyId);
    if (!key || key.revoked_at) return 'revoked';
    return new Date(key.expires_at).getTime() <= Date.now() ? 'expired' : 'fine';
  } catch {
    return 'unknown';
  }
}

const runOutProblem = (error: string) =>
  `The key your board reads the live round with has run out, and I couldn't make a new one: ${error} I'll try again later.`;

/**
 * Someone revoked the key, and that stands. The board's server is told as best it can be: a route
 * left behind holds a key that no longer works, and it's the saved state that says this is off.
 */
async function switchOffRevoked(target: LiveBoardTarget): Promise<Attempt> {
  try {
    const token = await ensureFreshToken();
    if (token) await leaderboardBackend.clearLive(target.slug, token);
  } catch {
    // Only ever answers "paused" now, and nothing publishes a board that asks for it.
  }
  await commitBoardLive(target.ctxId, target.slug, undefined);
  pushHostNotice({
    kind: 'info',
    text: "The key your board reads the live round with was revoked on the bot, so I've switched the live round off. You can switch it on again in Publish.",
  });
  return { ok: true, live: null };
}

interface Ask {
  /** Only carry on what's saved. Starting the live round from nothing is the host's call. */
  renewOnly: boolean;
  /** Ask the bot whether the saved key still works. */
  askBot: boolean;
}

async function ensureInLock(target: LiveBoardTarget, ask: Ask): Promise<Attempt> {
  // What's actually saved, past this tab's own view: what another tab just wrote.
  const saved = (await committedContext(target.ctxId))?.config.published;
  const current = saved?.slug === target.slug ? saved.live : undefined;
  // Nothing saved means another tab switched it off after this one looked.
  if (!current && ask.renewOnly) return { ok: true, live: null };

  const saltTag = await saltTagOf(target.salt);
  let runOut = false;
  let revoked = false;
  if (current) {
    const due = liveKeyDue(current, target.link, Date.now(), saltTag);
    // Asked before anything replaces it, as a key someone revoked has to stay revoked.
    const state: KeyState = deadKeys.has(current.keyId) ? 'expired' : ask.askBot || due ? await keyStateOnBot(target.link, current.keyId) : 'fine';
    if (state === 'revoked') {
      if (ask.renewOnly) return switchOffRevoked(target);
      // Only a host ticking the box gets here, and that starts it afresh.
      revoked = true;
    } else if (state === 'expired') {
      deadKeys.add(current.keyId);
      runOut = true;
    } else if (state === 'unknown' && due) {
      return { ok: false, error: "the TPG bot couldn't tell me about it just now." };
    } else if (!due) {
      return { ok: true, live: current };
    }
  }

  try {
    // A key that has stopped has nothing left to revoke.
    const live = await mintAndHandOver(target, runOut || revoked ? undefined : current, saltTag);
    if (runOut) {
      deadKeys.delete(current!.keyId);
      pushHostNotice({ kind: 'info', text: "The key your board reads the live round with had run out, so I made a new one. The live round's back on." });
    }
    return { ok: true, live };
  } catch (error) {
    return { ok: false, error: said(error), ...(runOut ? { runOut: current! } : {}) };
  }
}

const nextTry = new Map<string, number>();
/** Boards the sync has asked the bot about. Once per tool open: each publish asks for itself. */
const askedBot = new Set<string>();

/** From a publish: waits its turn behind another tab, and always asks the bot about the key. */
async function forPublish(target: LiveBoardTarget, renewOnly: boolean): Promise<LiveResult> {
  const result = await withBoardLock<Attempt>(target.slug, true, () => ensureInLock(target, { renewOnly, askBot: true }), { ok: true, live: null });
  if (result.ok || !result.runOut) return result;
  // Said here, and once: a caller's "couldn't renew it, it keeps working for now" isn't true of
  // this key. The board can still go up, and the sync leaves it a while before trying again.
  nextTry.set(target.slug, Date.now() + RETRY_MS);
  pushHostNotice({ kind: 'error', text: runOutProblem(result.error) });
  return { ok: true, live: result.runOut };
}

/** Switches the live round on, or renews its key if it's due. Only for a box the host has actually ticked. */
export function ensureBoardLive(target: LiveBoardTarget): Promise<LiveResult> {
  return forPublish(target, false);
}

/**
 * Renews the key of a board with the live round on, if it's due. Never switches it on: with
 * nothing saved another tab has switched it off since this one looked, and that stands.
 */
export function renewBoardLive(target: LiveBoardTarget): Promise<LiveResult> {
  return forPublish(target, true);
}

/**
 * The same for the sync, with the host here: quiet when there's nothing to do, skipped if
 * another tab is on it.
 */
export async function keepBoardLiveFresh(ctxId: string, link: BotLink): Promise<void> {
  const pub = publishedOf(ctxId);
  if (!flagEnabled('botHook') || !pub?.live || !pub.salt || pub.status === 'final') return;
  const saltTag = await saltTagOf(pub.salt);
  // No awaits from here to the claim on `nextTry`, so one tab can't start this twice.
  const now = Date.now();
  const due = liveKeyDue(pub.live, link, now, saltTag) || deadKeys.has(pub.live.keyId);
  const askBot = !askedBot.has(pub.slug);
  if ((!due && !askBot) || now < (nextTry.get(pub.slug) ?? 0)) return;
  nextTry.set(pub.slug, now + RETRY_MS);
  const target = { ctxId, slug: pub.slug, salt: pub.salt, link };
  const result = await withBoardLock<Attempt>(
    pub.slug,
    false,
    () => {
      askedBot.add(pub.slug);
      return ensureInLock(target, { renewOnly: true, askBot });
    },
    { ok: true, live: null },
  );
  if (result.ok) {
    nextTry.delete(pub.slug);
    return;
  }
  if (result.runOut) {
    pushHostNotice({ kind: 'error', text: runOutProblem(result.error) });
    return;
  }
  const until = new Date(pub.live.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  pushHostNotice({
    kind: 'error',
    text: `I couldn't renew what your board reads the live round with: ${result.error} It keeps working until ${until}, and I'll try again later.`,
  });
}

export interface LiveOff {
  ctxId: string;
  slug: string;
  guildId: string;
  keyId: string;
  /** Forget it even if it couldn't all be undone: the link or the board is going, so there's no second try. */
  forget?: boolean;
}

/** Switches the live round off: the board stops reading it, and the key stops working. */
export function stopBoardLive(off: LiveOff): Promise<LiveResult> {
  return withBoardLock<LiveResult>(
    off.slug,
    true,
    async () => {
      let problem: string | null = null;
      try {
        const token = await ensureFreshToken();
        if (!token) throw new Error('your session has run out, so sign in again.');
        await leaderboardBackend.clearLive(off.slug, token);
      } catch (error) {
        problem = said(error);
      }
      try {
        await botApi.revokeKey(off.guildId, off.keyId);
      } catch (error) {
        // Already gone is what was asked for.
        if (!(error instanceof BotApiError && error.status === 404)) problem = said(error);
      }
      if (problem && !off.forget) return { ok: false, error: problem };
      await commitBoardLive(off.ctxId, off.slug, undefined);
      return problem ? { ok: false, error: problem } : { ok: true, live: null };
    },
    { ok: true, live: null },
  );
}

/** When the board itself has gone: the key is all that's left to stop. */
export function revokeBoardKey(guildId: string, keyId: string): Promise<void> {
  return botApi.revokeKey(guildId, keyId).then(
    () => undefined,
    () => undefined,
  );
}

/** Test hook: a new tool open. */
export function _resetLiveSetup(): void {
  nextTry.clear();
  askedBot.clear();
  deadKeys.clear();
}
