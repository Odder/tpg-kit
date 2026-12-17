// One-click "keep the live board fresh".
//
// The full publish flow lives in the PublishModal (title, slug, visibility,
// screenshots…). But once a competition is already published, a host scoring a
// live round just wants to push the latest submissions to the same URL without
// re-walking that form. This rebuilds the public snapshot from the current
// competition state and PUTs it to the existing slug, reusing the board's title,
// visibility and allow-list verbatim — fetched from the server so a quick update
// can never silently flip a private board public.

import { hostNow, publishedOf, setContextPublished, updateContextPublished, ensureBoardSalt, claimContext, pushHostNotice } from '../../stores/host';
import { buildSnapshot } from '@tpg-kit/board';
import { bakePoolSeeds } from '@tpg-kit/board';
import { bakeTargetLocator } from './target-locations';
import { siteApi } from '@tpg-kit/shell/api';
import { botRoundStarted, renewBoardLive, revokeBoardKey, stopBoardLive } from './live-setup';
import { bakePublicIds, mintBoardSalt } from '@tpg-kit/board';
import { ensureFreshToken, memberServerLabel } from '@tpg-kit/shell/auth';
import { CommunityApiError, type LeaderboardsApi } from '@tpg-kit/client';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { siteServers } from '@tpg-kit/shell/api';
import type { BotLink, HostRound } from '@tpg-kit/scoring';

/**
 * The site's boards (the site client's `leaderboards` member) and its servers registry's `serverById`,
 * looked up at each call.
 */
const leaderboardBackend: LeaderboardsApi = new Proxy({} as LeaderboardsApi, { get: (_target, name) => siteApi().leaderboards[name as keyof LeaderboardsApi] });
const serverById = (id: string | null | undefined) => siteServers().serverById(id);

/**
 * The community a board is published under: the context's server or, for a
 * context that never picked one, the server the board is already listed under
 * (boards published under the old CG default stay put). Either way, only a
 * server the host is a member of — anything else publishes as none.
 */
export function boardServer(contextServer: string | undefined, listedServer: string | undefined): string | undefined {
  return memberServerLabel(contextServer ?? listedServer);
}

/**
 * Which server a board goes out under. A game linked to the TPG bot belongs to that game's server
 * and only that one: the members see it, and it's what the live round is checked against. There's
 * no choosing or clearing it, and a server this site doesn't know can't have a board at all.
 * Anything else stays the host's choice (`boardServer`).
 */
export type BoardServerRule = { kind: 'free' } | { kind: 'linked'; label: string } | { kind: 'refused'; message: string };

export function boardServerRule(link: BotLink | undefined): BoardServerRule {
  if (!link) return { kind: 'free' };
  const server = serverById(link.guildId);
  if (server) return { kind: 'linked', label: server.label };
  return {
    kind: 'refused',
    message: `${link.guildName || 'That Discord server'} isn't set up for boards yet, so I can't publish this one. Ask me and I'll add it.`,
  };
}

/**
 * The round in play, if its submissions stay off the board. With the live round
 * switched on, a round running on the bot gets its posts to members through the
 * feed and nowhere else: baked, they would sit in the stored board, readable by
 * people who aren't in the server and still there after a post is erased. Its
 * target is another matter, as that's public in the thread once it has started
 * (`botRoundStarted`, then `heldRound`). A round pasted in by hand has no feed,
 * so baking it is still the only way it can show.
 */
export function roundHeldBack(inPlay: HostRound | null, liveSwitchOn: boolean): HostRound | null {
  return liveSwitchOn && inPlay?.botRoundId ? inPlay : null;
}

export type RepublishResult =
  | { ok: true; lastUpdated: number /** Named when the host switched away mid-push. */; context?: string }
  /** `gone` = the board no longer exists server-side (local pointer was cleared). */
  | { ok: false; error: string; gone?: boolean };

/**
 * Push the current competition state to the already-published board. Assumes the
 * active context is published (`working.published`); returns a friendly error
 * otherwise instead of throwing, so callers can surface it inline.
 *
 * Everything this sends is read SYNCHRONOUSLY before the first await, from the
 * engine as it is now (`hostNow`): a caller may have edited a moment ago (a round
 * just opened on the bot has its bot round, which decides whether its posts are
 * held back), and the views only show that at Solid's next flush. The
 * result is written back by context id. The host stores are singletons that
 * `switchContext` swaps wholesale, and the switcher is in the global nav — so
 * reading the rounds, teams or scoring *after* a network round-trip would put
 * another competition's data on this board's URL, and stamp this board's slug
 * onto that competition. Both boards are then corrupt. Capture, then upload.
 *
 * `startedBotRound`: the caller has just opened this bot round, so there's no
 * need to ask whether its target is public yet.
 */
export async function republishLiveBoard(options?: { startedBotRound?: string }): Promise<RepublishResult> {
  const claim = claimContext();
  const working = hostNow.working();
  const first = working.published;
  if (!first) return { ok: false, error: 'This competition isn’t published yet.' };
  // The board's pointer as it is at each read: its live key and its salt can change during the awaits below.
  const published = () => publishedOf(claim.id) ?? first;
  let pub = first;
  const link = flagEnabled('botHook') ? working.botLink : undefined;
  const rule = boardServerRule(link);
  if (rule.kind === 'refused') return { ok: false, error: rule.message };

  // ── Everything below this line is a frozen copy of ONE competition. ──
  const feedOn = !!pub.live && rule.kind === 'linked';
  const live = hostNow.liveCurrentRound();
  const locked = hostNow.lockedRounds();
  const upcoming = hostNow.pendingFairDraw();
  const roster = hostNow.players().map(({ id, discordUserId, username }) => ({ id, discordUserId, username }));
  const board = {
    format: hostNow.format(),
    teams: hostNow.teams(),
    scorer: working.scoring.scorer,
    lowerWins: working.scoring.lowerWins ?? false,
    season: working.season,
    discordServer: working.discordServer,
    discordThreadUrl: working.discordThreadUrl,
    rules: working.rules,
    accentColor: working.accentColor,
    hiddenBoardTabs: working.hiddenBoardTabs,
    fiveKMeters: working.fiveKMeters,
    distanceUnit: working.distanceUnit,
    // A frozen copy: the awaits below must not see a different competition's rules.
    scoring: JSON.parse(JSON.stringify(working.scoring)) as typeof working.scoring,
  };
  // Hashed now, against the state actually being published — not after the
  // awaits, when it could describe a different competition entirely.
  const contentHash = hostNow.boardContentHash({ feedOn });

  try {
    const token = await ensureFreshToken();
    if (!token) return { ok: false, error: 'Your session expired — sign in again to update.' };

    // Reuse the board's current settings so a quick update preserves them exactly
    // (title, visibility, allow-list). Fetching beats trusting a local copy: it
    // reflects any change made from another tab and guards the privacy setting.
    const meta = await leaderboardBackend.getMeta(pub.slug, token);
    pub = published();
    if (!meta) {
      if (pub.live && link) void revokeBoardKey(link.guildId, pub.live.keyId);
      setContextPublished(undefined, claim.id);
      return { ok: false, gone: true, error: 'That board no longer exists — re-publish it from the Leaderboard tab.' };
    }

    // One salt per board, for life. An existing board gets its first here.
    const salt = pub.salt ?? (await ensureBoardSalt(claim.id, pub.slug, mintBoardSalt()));
    if (!salt) return { ok: false, error: 'I couldn’t save the board’s details just now. Try again in a moment.' };
    const publicIds = await bakePublicIds(roster, live ? [...locked, live] : locked, board.teams, board.format, salt);

    // A finished board has no round in play. Otherwise a key that's nearly out is renewed before
    // the board goes up. If that fails the old key still works, so the board isn't held back.
    const finished = meta.status === 'final';
    let showsLive = feedOn && !finished;
    if (showsLive && link) {
      const renewed = await renewBoardLive({ ctxId: claim.id, slug: pub.slug, salt, link });
      if (!renewed.ok) pushHostNotice({ kind: 'error', text: `I couldn't renew what your board reads the live round with: ${renewed.error}` });
      // It's off now (its key was revoked, or another tab switched it off), so the board mustn't ask for it.
      else if (!renewed.live) showsLive = false;
      pub = published();
    }

    const inPlay = roundHeldBack(live, feedOn);
    const rounds = live && !inPlay ? [...locked, live] : locked;
    const heldRound = inPlay && link && (options?.startedBotRound === inPlay.botRoundId || (await botRoundStarted(link, inPlay.botRoundId))) ? inPlay : null;

    // Sample the seed pool host-side so the snapshot ships coords, not the
    // generator's (possibly huge) GeoJSON. Undefined = land-pool fallback.
    // Only the draw's area: a held-back round still counts as round 1 here.
    const poolSeeds = await bakePoolSeeds(inPlay ? [...locked, inPlay] : rounds);
    // Label each round's target ("🇯🇵 Japan") for the board + Games card.
    const locateTarget = await bakeTargetLocator(heldRound ? [...rounds, heldRound] : rounds);
    const snapshot = buildSnapshot({
      title: meta.title,
      rounds,
      format: board.format,
      teams: board.teams,
      nameOf: hostNow.playerName, // the player registry is global, not per-context
      scorer: board.scorer,
      lowerWins: board.lowerWins,
      status: meta.status,
      includeImages: pub.includeImages ?? false,
      generatedAt: Date.now(),
      season: board.season,
      discordServer: rule.kind === 'linked' ? rule.label : boardServer(board.discordServer, meta.server),
      discordThreadUrl: board.discordThreadUrl,
      rules: board.rules,
      ...(board.accentColor ? { accent: board.accentColor } : {}),
      ...(board.hiddenBoardTabs?.length ? { hiddenTabs: board.hiddenBoardTabs } : {}),
      fiveKMeters: board.fiveKMeters,
      distanceUnit: board.distanceUnit,
      scoring: board.scoring,
      ...(live && !inPlay ? { liveRoundIndex: live.index } : {}),
      ...(upcoming ? { upcoming } : {}),
      ...(poolSeeds ? { poolSeeds } : {}),
      locateTarget,
      publicIds,
      ...(showsLive ? { liveFeed: true } : {}),
      ...(inPlay ? { inPlay } : {}),
      ...(heldRound ? { heldRound } : {}),
    });

    const updated = await leaderboardBackend.publish(
      pub.slug,
      {
        title: meta.title,
        snapshot,
        status: meta.status,
        round_count: snapshot.rounds.length,
        competitor_count: snapshot.competitors.length,
        visibility: meta.visibility ?? 'public',
        ...(meta.visibility === 'list' && meta.allowed_users ? { allowed_users: meta.allowed_users } : {}),
        // Card fields for the Games-page directory.
        ...(snapshot.discordServer ? { server: snapshot.discordServer } : {}),
        ...(snapshot.accent ? { accent: snapshot.accent } : {}),
        format_label: snapshot.format.label,
        ...(snapshot.season != null ? { season: snapshot.season } : {}),
      },
      token,
    );
    pub = published();

    updateContextPublished(
      {
        slug: updated.slug,
        lastUpdated: updated.last_updated_ms,
        status: updated.status,
        includeImages: pub.includeImages,
        contentHash,
      },
      claim.id,
    );
    if (finished && pub.live && link) {
      const off = await stopBoardLive({ ctxId: claim.id, slug: pub.slug, guildId: link.guildId, keyId: pub.live.keyId });
      if (!off.ok) pushHostNotice({ kind: 'error', text: `This board has finished, but I couldn't switch off its live round: ${off.error}` });
    }
    return {
      ok: true,
      lastUpdated: updated.last_updated_ms,
      // Tell the caller when the push finished for a competition the host is
      // no longer looking at, so the confirmation can name it.
      ...(claim.held() ? {} : { context: claim.name }),
    };
  } catch (e) {
    if (e instanceof CommunityApiError && e.status === 429) {
      return { ok: false, error: 'Updating too fast — wait a moment and try again.' };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
