import { createEffect, createMemo, createSignal, For, Show, untrack } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { botLink, hostNow, lockedRounds, liveCurrentRound, working, setContextPublished, updateContextPublished, ensureBoardSalt, claimContext, pushHostNotice } from '../stores/host';
import { buildSnapshot } from '@tpg-kit/board';
import { bakePoolSeeds } from '@tpg-kit/board';
import { bakeTargetLocator } from '../lib/leaderboard/target-locations';
import { bakePublicIds, mintBoardSalt } from '@tpg-kit/board';
import { boardServer, boardServerRule, roundHeldBack } from '../lib/leaderboard/republish';
import { seededVisibility, type PublishedBoardState } from '@tpg-kit/client';
import { botRoundStarted, ensureBoardLive, renewBoardLive, stopBoardLive } from '../lib/leaderboard/live-setup';
import { slugify, isValidSlug, type LeaderboardMeta, type LeaderboardsApi } from '@tpg-kit/client';
import { CommunityApiError } from '@tpg-kit/client';
import { siteApi } from '@tpg-kit/shell/api';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { currentUser, isAuthenticated, login, mockLogin, ensureFreshToken } from '@tpg-kit/shell/auth';
import { copyToClipboard } from '@tpg-kit/browser';
import type { Visibility } from '@tpg-kit/client';
import type { PublishedLeaderboard } from '@tpg-kit/scoring';

/**
 * The site's boards (the site client's `leaderboards` member, with its `kmlUrl` and
 * `readPublishedBoard`), looked up at each call.
 */
const leaderboardBackend: LeaderboardsApi = new Proxy({} as LeaderboardsApi, { get: (_target, name) => siteApi().leaderboards[name as keyof LeaderboardsApi] });
const leaderboardKmlUrl = (slug: string) => siteApi().leaderboards.kmlUrl(slug);
const readPublishedBoard = (slug: string | undefined): Promise<PublishedBoardState> => siteApi().leaderboards.readPublishedBoard(slug);

const VISIBILITIES: { id: Visibility; label: string; hint: string }[] = [
  { id: 'public', label: 'Public', hint: 'Anyone with the link can view' },
  { id: 'list', label: 'Allow-list', hint: 'Only the Discord IDs you list' },
  { id: 'private', label: 'Private', hint: 'Only you' },
];

/** Publish (or update) the active competition as a standalone public board. */
export function PublishModal(props: { isOpen: boolean; onClose: () => void }) {
  const already = () => working.published;

  // The form starts from the competition and its board as they are when the page mounts (the dialog
  // stays mounted with it): the name as the title, the board's own URL, photos and live/final. From
  // there it's the host's, so the seeds are read once and never follow their source (untrack). As
  // derived signals they took the source's value again at every change of it, after the host had
  // typed too: a name changed in another tab, or a late answer about the board's status, replaced
  // what was in the form, and publish() reads the form after its awaits.
  type BoardRead = 'reading' | 'known' | 'failed';
  const seed = untrack(() => {
    const pub = already();
    return {
      title: working.name || 'TPG Leaderboard',
      slug: pub?.slug ?? slugify(working.name || 'leaderboard'),
      slugTouched: !!pub,
      includeImages: !!pub?.includeImages,
      status: pub?.status ?? ('live' as const),
      boardRead: (pub ? 'reading' : 'known') as BoardRead,
    };
  });
  const [title, setTitle] = createSignal(seed.title);
  const [slug, setSlug] = createSignal(seed.slug);
  const [slugTouched, setSlugTouched] = createSignal(seed.slugTouched);
  const [visibility, setVisibility] = createSignal<Visibility>('public');
  const [allowList, setAllowList] = createSignal('');
  const [includeImages, setIncludeImages] = createSignal(seed.includeImages);
  const [status, setStatus] = createSignal<'live' | 'final'>(seed.status);
  // An admin can end a game from the Admin page. Start from what the server
  // says, so this dialog never offers to quietly reopen it.
  const [adminEnded, setAdminEnded] = createSignal(false);
  /** What the host chose this time the dialog is open. Until they touch the box it follows the saved state, which another tab can change. */
  const [liveChoice, setLiveChoice] = createSignal<boolean | null>(null);
  const liveOn = () => liveChoice() ?? !!already()?.live;
  /** Only the host ticking the box themselves can start a live round. */
  const liveTicked = () => liveChoice() === true;

  // The board as the server has it: who can see it, whether it's finished, the
  // community it's listed under. Until that's known, an existing board's button
  // stays off, or it would send the form's defaults over the board's own settings.
  const [boardRead, setBoardRead] = createSignal<BoardRead>(seed.boardRead);
  let existing: Promise<PublishedBoardState> = Promise.resolve({ known: true, meta: null });

  function readExisting() {
    // The board's pointer as the engine has it now: this runs from the effect below, where nothing tracks.
    const pub = hostNow.published();
    setBoardRead(pub ? 'reading' : 'known');
    setLiveChoice(null);
    setIncludeImages(!!pub?.includeImages);
    const reading = readPublishedBoard(pub?.slug);
    existing = reading;
    void reading.then(state => {
      if (reading !== existing) return;
      if (!state.known) {
        setBoardRead('failed');
        return;
      }
      setBoardRead('known');
      const meta = state.meta;
      if (!meta || meta.slug !== hostNow.published()?.slug) return;
      if (meta.status === 'final') setStatus('final');
      setAdminEnded(!!meta.admin_final);
      const seeded = seededVisibility(meta);
      setVisibility(seeded.visibility);
      setAllowList(seeded.allowList);
    });
  }

  // Every time it opens, and again once signing in makes the read possible.
  createEffect(
    () => (props.isOpen ? `${already()?.slug ?? ''}␟${isAuthenticated()}` : null),
    opened => {
      if (opened !== null) readExisting();
    },
  );

  const [publishing, setPublishing] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // The dialog stays mounted, so the success panel has to go when it closes or
  // the form could never be reached again without reloading the page. Only closing clears it: a
  // publish that finishes while the dialog is closed shows its panel when it opens again.
  const [result, setResult] = createSignal<LeaderboardMeta | null>((shown) => (props.isOpen ? (shown ?? null) : null));
  const [liveProblem, setLiveProblem] = createSignal<string | null>(null);

  // A game on the TPG bot belongs to its server, and the board with it.
  const link = () => (flagEnabled('botHook') ? botLink() : undefined);
  const serverRule = createMemo(() => boardServerRule(link()));
  const serverLabel = () => {
    const rule = serverRule();
    return rule.kind === 'linked' ? rule.label : null;
  };
  const refused = () => {
    const rule = serverRule();
    return rule.kind === 'refused' ? rule.message : null;
  };
  /** The current round can show live: a linked game, on its server, and a board still going. */
  const liveEligible = createMemo(() => serverRule().kind === 'linked' && status() === 'live');

  // Keep slug in sync with the title until the user edits the slug directly.
  const onTitle = (v: string) => {
    setTitle(v);
    if (!slugTouched()) setSlug(slugify(v));
  };

  const slugOk = createMemo(() => isValidSlug(slug()));
  const canPublish = createMemo(
    () => title().trim().length > 0 && slugOk() && !publishing() && boardRead() === 'known' && !refused()
  );
  /** Published already, and the URL field now differs → the action is a rename. */
  const slugChanged = createMemo(() => !!already() && already()!.slug !== slug());
  // What the board will show on publish: finalized rounds + the live one (if it
  // has results). Zero means an empty "results coming soon" board.
  const liveRound = createMemo(() => liveCurrentRound());
  /** Running on the bot with the live round on: members get its submissions from there, and only its target is stored on the board. */
  const roundHeld = createMemo(() => !!roundHeldBack(liveRound(), !!link() && serverRule().kind === 'linked' && liveOn()));
  const publishRoundCount = createMemo(() => lockedRounds().length + (liveRound() && !roundHeld() ? 1 : 0));
  const shareUrl = createMemo(() => `${window.location.origin}/leaderboard/${result()?.slug ?? slug()}`);
  // The combined-rounds KML endpoint (for external tools), available once published.
  const kmlUrl = createMemo(() => leaderboardKmlUrl(result()?.slug ?? slug()));

  function parsedAllowList(): string[] {
    return allowList()
      .split(/[\s,]+/)
      .map(s => s.trim())
      .filter(s => /^\d{17,20}$/.test(s));
  }

  async function publish() {
    setError(null);
    setLiveProblem(null);
    setPublishing(true);
    // Claim the competition and freeze everything the board will show BEFORE
    // the first await. The context switcher lives in the global nav, and these
    // stores are swapped wholesale on a switch — read them after the upload
    // round-trip and this board gets another competition's rounds. See the
    // note on republishLiveBoard: as there, it's all read from the engine as
    // it is now (hostNow), which has every edit made so far.
    const claim = claimContext();
    const working = hostNow.working();
    const inPlay = hostNow.liveCurrentRound();
    const locked = hostNow.lockedRounds();
    const upcoming = hostNow.pendingFairDraw();
    const previous: PublishedLeaderboard | undefined = working.published ? JSON.parse(JSON.stringify(working.published)) : undefined;
    const gameLink = link();
    const rule = boardServerRule(gameLink);
    const liveSwitchOn = !!gameLink && rule.kind === 'linked' && liveOn();
    const wantLive = liveSwitchOn && status() === 'live';
    // A box left as it opened only carries on what's saved: another tab may have switched it off since.
    const setUpLive = liveTicked() ? ensureBoardLive : renewBoardLive;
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
    // Matches what we're publishing, so later edits register as drift. Both ways
    // now, as whether the live round goes on is only known after the awaits.
    const hashWithFeed = hostNow.boardContentHash({ feedOn: true });
    const hashWithoutFeed = hostNow.boardContentHash({ feedOn: false });
    try {
      if (rule.kind === 'refused') {
        setError(rule.message);
        return;
      }
      const token = await ensureFreshToken();
      if (!token) {
        setError('Your session expired — please sign in again.');
        return;
      }
      // Only a server you're in; a context that never picked one keeps the
      // community its board is already listed under (see boardServer).
      const known = await existing;
      const listed = known.known ? known.meta : null;
      const boardExists = !!previous && !!listed && listed.slug === previous.slug;
      const server = rule.kind === 'linked' ? rule.label : boardServer(board.discordServer, boardExists ? listed.server : undefined);

      // One salt per board, for life. An existing board gets its first here.
      const salt = previous?.salt ?? (previous ? await ensureBoardSalt(claim.id, previous.slug, mintBoardSalt()) : mintBoardSalt());
      if (!salt) {
        setError("I couldn't save the board's details just now. Try again in a moment.");
        return;
      }
      const publicIds = await bakePublicIds(roster, inPlay ? [...locked, inPlay] : locked, board.teams, board.format, salt);

      // Publishing is the part that has to work. A board that's already on the
      // game's server gets the live round ready before it starts asking for it;
      // anything else has to be up there first (the board's server takes the key
      // only then). If the setup fails, the board goes up anyway.
      const liveTarget = wantLive ? { ctxId: claim.id, slug: previous?.slug ?? slug(), salt, link: gameLink } : null;
      const setUpFirst = !!liveTarget && boardExists && rule.kind === 'linked' && listed.server === rule.label;
      let feedBaked = wantLive;
      let feedProblem: string | null = null;
      if (liveTarget && setUpFirst) {
        const ready = await setUpLive(liveTarget);
        if (!ready.ok) {
          feedProblem = previous?.live
            ? `I couldn't renew what your board reads the live round with: ${ready.error} It keeps working for now.`
            : `Your board is up, but I couldn't switch on the live round: ${ready.error}`;
          feedBaked = !!previous?.live;
        } else if (!ready.live) {
          // It's off now (its key was revoked, or another tab switched it off), so the board mustn't ask for it.
          feedBaked = false;
        }
      }

      // Held back on the host's say-so, even if the switch-on above failed: a
      // key that wouldn't mint is no reason to store the posts on the board.
      const held = roundHeldBack(inPlay, liveSwitchOn);
      const live = held ? null : inPlay;
      const rounds = live ? [...locked, live] : locked;
      // Its target only once that's public in the thread.
      const heldRound = held && gameLink && (await botRoundStarted(gameLink, held.botRoundId)) ? held : null;

      // Sample the seed pool host-side so the snapshot ships coords, not the
      // generator's (possibly huge) GeoJSON. Undefined = land-pool fallback.
      // Only the draw's area: a held-back round still counts as round 1 here.
      const poolSeeds = await bakePoolSeeds(held ? [...locked, held] : rounds);
      // Label each round's target ("🇯🇵 Japan") so the board + Games card can
      // show where a round is without every viewer re-geocoding.
      const locateTarget = await bakeTargetLocator(heldRound ? [...rounds, heldRound] : rounds);
      const snapshot = buildSnapshot({
        title: title().trim(),
        rounds,
        format: board.format,
        teams: board.teams,
        nameOf: hostNow.playerName, // the player registry is global, not per-context
        scorer: board.scorer,
        lowerWins: board.lowerWins,
        status: status(),
        includeImages: includeImages(),
        generatedAt: Date.now(),
        season: board.season,
        discordServer: server,
        discordThreadUrl: board.discordThreadUrl,
        rules: board.rules,
        ...(board.accentColor ? { accent: board.accentColor } : {}),
        ...(board.hiddenBoardTabs?.length ? { hiddenTabs: board.hiddenBoardTabs } : {}),
        fiveKMeters: board.fiveKMeters,
        distanceUnit: board.distanceUnit,
        scoring: board.scoring,
        ...(live ? { liveRoundIndex: live.index } : {}),
        ...(upcoming ? { upcoming } : {}),
        ...(poolSeeds ? { poolSeeds } : {}),
        locateTarget,
        publicIds,
        ...(feedBaked ? { liveFeed: true } : {}),
        ...(held ? { inPlay: held } : {}),
        ...(heldRound ? { heldRound } : {}),
      });
      const meta = await leaderboardBackend.publish(
        slug(),
        {
          title: title().trim(),
          snapshot,
          status: status(),
          round_count: snapshot.rounds.length,
          competitor_count: snapshot.competitors.length,
          visibility: visibility(),
          ...(visibility() === 'list' ? { allowed_users: parsedAllowList() } : {}),
          // Card fields for the Games-page directory (the meta mirrors these so
          // the directory never has to open the snapshot).
          ...(snapshot.discordServer ? { server: snapshot.discordServer } : {}),
          ...(snapshot.accent ? { accent: snapshot.accent } : {}),
          format_label: snapshot.format.label,
          ...(snapshot.season != null ? { season: snapshot.season } : {}),
        },
        token
      );
      // A held-back round has only its target on the board either way, so the hash has to say so.
      const contentHash = feedBaked || held ? hashWithFeed : hashWithoutFeed;
      const stamp = { slug: meta.slug, lastUpdated: meta.last_updated_ms, status: meta.status, includeImages: includeImages(), contentHash, salt };
      if (boardExists) updateContextPublished(stamp, claim.id);
      else setContextPublished(stamp, claim.id);

      if (liveTarget && !setUpFirst) {
        const ready = await setUpLive({ ...liveTarget, slug: meta.slug });
        if (!ready.ok) feedProblem = `Your board is up, but I couldn't switch on the live round: ${ready.error}`;
      } else if (!wantLive && previous?.live && gameLink) {
        // Switched off, or the board finished. Only once the board stopped asking for it.
        const off = await stopBoardLive({ ctxId: claim.id, slug: meta.slug, guildId: gameLink.guildId, keyId: previous.live.keyId });
        if (!off.ok) feedProblem = `Your board is up, but I couldn't switch off the live round: ${off.error}`;
      }
      setLiveProblem(feedProblem);
      setResult(meta);
    } catch (e) {
      if (e instanceof CommunityApiError && e.status === 409) {
        setError('That URL is already taken by someone else — pick another.');
      } else if (e instanceof CommunityApiError && e.status === 429) {
        setError('Publishing too fast — wait a moment and try again.');
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setPublishing(false);
    }
  }

  /** Move the already-published board to the slug in the URL field (in place). */
  async function rename() {
    setError(null);
    setPublishing(true);
    // Pinned up front: `already()` reads the live context, so both the board
    // being renamed and the pointer being rewritten must be captured here.
    const claim = claimContext();
    const pub = already();
    if (!pub) { setPublishing(false); return; }
    try {
      const token = await ensureFreshToken();
      if (!token) {
        setError('Your session expired — please sign in again.');
        setPublishing(false);
        return;
      }
      const meta = await leaderboardBackend.rename(pub.slug, slug(), token);
      // The board's server moves the live round's key with it, so its details stay as they are.
      updateContextPublished({ slug: meta.slug, lastUpdated: meta.last_updated_ms, status: meta.status }, claim.id);
      setResult(meta);
    } catch (e) {
      if (e instanceof CommunityApiError && e.status === 409) {
        setError('That URL is already taken — pick another.');
      } else if (e instanceof CommunityApiError && e.status === 404) {
        setError('The board to rename no longer exists — re-publish it instead.');
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setPublishing(false);
    }
  }

  async function unpublish() {
    setError(null);
    setPublishing(true);
    const claim = claimContext();
    const pub = already();
    if (!pub) { setPublishing(false); return; }
    try {
      const token = await ensureFreshToken();
      const gameLink = link();
      if (pub.live && gameLink) {
        const off = await stopBoardLive({ ctxId: claim.id, slug: pub.slug, guildId: gameLink.guildId, keyId: pub.live.keyId, forget: true });
        if (!off.ok) pushHostNotice({ kind: 'error', text: `Your board is coming down, but I couldn't switch off its live round: ${off.error}` });
      }
      if (token) await leaderboardBackend.remove(pub.slug, token);
      setContextPublished(undefined, claim.id);
      props.onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPublishing(false);
    }
  }

  const [copied, setCopied] = createSignal(false);
  async function copyLink() {
    if (await copyToClipboard(shareUrl())) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Publish leaderboard" size="md">
      <div class="px-4 md:px-6 py-4 space-y-4">
        {/* Success state */}
        <Show when={result()}>
          <div class="space-y-3">
            <div class="flex items-center gap-2 text-accent-green text-sm font-medium">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
              </svg>
              Live! Your leaderboard is published.
            </div>
            <Show when={liveProblem()}>
              <div class="text-xs text-accent-orange bg-accent-orange/10 border border-accent-orange/20 rounded-lg px-3 py-2">{liveProblem()}</div>
            </Show>
            <div class="flex items-stretch gap-2">
              <input
                readonly
                value={shareUrl()}
                class="flex-1 min-w-0 px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 text-sm text-text-primary font-mono"
                onFocus={e => e.currentTarget.select()}
              />
              <Button variant="secondary" size="sm" onClick={copyLink}>{copied() ? 'Copied!' : 'Copy'}</Button>
              <a href={shareUrl()} target="_blank" rel="noopener">
                <Button variant="primary" size="sm">Open</Button>
              </a>
            </div>
            <p class="text-[11px] text-text-muted">
              Re-publish any time to push new rounds — the URL stays the same.
            </p>
            <Show when={siteApi().kind !== 'mock'}>
              <div class="flex items-center gap-2 pt-1">
                <span class="text-[11px] text-text-muted shrink-0">Combined-rounds KML:</span>
                <a
                  href={kmlUrl()}
                  target="_blank"
                  rel="noopener"
                  class="text-[11px] font-mono text-accent-blue hover:underline truncate"
                >
                  {kmlUrl()}
                </a>
              </div>
              <p class="text-[11px] text-text-muted -mt-2">
                One layer per round — for tools that read submission data.
              </p>
            </Show>
            <div class="flex justify-end pt-1">
              <Button variant="ghost" size="sm" onClick={props.onClose}>Done</Button>
            </div>
          </div>
        </Show>

        {/* Form state */}
        <Show when={!result()}>
          {/* Auth gate */}
          <Show
            when={isAuthenticated() && currentUser()}
            fallback={
              <div class="space-y-3 py-2">
                <p class="text-sm text-text-secondary">
                  Sign in with Discord to publish — it proves you own the URL so only you can update it.
                </p>
                <div class="flex gap-2">
                  <Button variant="primary" onClick={() => login()}>Sign in with Discord</Button>
                  <Show when={siteApi().kind === 'mock'}>
                    <Button
                      variant="secondary"
                      onClick={() => mockLogin({ discord_id: '100000' + '000000' + '000001', username: 'tester', global_name: 'Tester', avatar: null })}
                    >
                      Continue as Tester (dev)
                    </Button>
                  </Show>
                </div>
              </div>
            }
          >
            <>
              {/* What's going live — sets expectations before the first lock. */}
              <p class="text-[11px] text-text-muted -mb-1">
                <Show
                  when={publishRoundCount() > 0}
                  fallback={<>No results yet — this publishes an empty board you can share now; it fills in as rounds come.</>}
                >
                  Publishing {publishRoundCount()} round{publishRoundCount() === 1 ? '' : 's'}
                  <Show when={liveRound() && !roundHeld()}> (incl. the current round, live)</Show>.
                </Show>
                <Show when={roundHeld() && status() === 'live'}> The current round's target goes on the board once it has started, and members of {serverLabel()} see its submissions live.</Show>
              </p>

              {/* Title */}
              <label class="block space-y-1">
                <span class="text-xs font-medium text-text-secondary">Title</span>
                <input
                  value={title()}
                  onInput={e => onTitle(e.currentTarget.value)}
                  class="w-full px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 text-sm text-text-primary"
                  placeholder="Spring Cup 2026"
                />
              </label>

              {/* Slug */}
              <label class="block space-y-1">
                <span class="text-xs font-medium text-text-secondary">Public URL</span>
                <div class="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 focus-within:border-accent-blue/50">
                  <span class="text-xs text-text-muted shrink-0 font-mono">/leaderboard/</span>
                  <input
                    value={slug()}
                    onInput={e => { setSlugTouched(true); setSlug(e.currentTarget.value.toLowerCase()); }}
                    class="flex-1 min-w-0 bg-transparent text-sm text-text-primary font-mono focus:outline-none"
                    placeholder="spring-cup"
                  />
                </div>
                <Show when={!slugOk() && slug().length > 0}>
                  <span class="text-[11px] text-accent-orange">2–49 chars: lowercase letters, digits, hyphens; must start with a letter or digit.</span>
                </Show>
                <Show when={slugChanged()}>
                  <span class="text-[11px] text-text-muted">Renaming moves the board from <span class="font-mono">/{already()?.slug}</span> to the new URL — the old link stops working.</span>
                </Show>
              </label>

              {/* Status + screenshots */}
              <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
                <label
                  class={`flex items-center gap-2 text-sm text-text-secondary ${adminEnded() ? 'opacity-70' : 'cursor-pointer'}`}
                  title={adminEnded() ? 'An admin marked this game finished — ask them if it should be live again' : undefined}
                >
                  <input
                    type="checkbox"
                    checked={status() === 'final'}
                    disabled={adminEnded()}
                    onChange={e => setStatus(e.currentTarget.checked ? 'final' : 'live')}
                    class="accent-accent-blue"
                  />
                  {adminEnded() ? 'Finished (ended by an admin)' : 'Mark as finished (no longer live)'}
                </label>
                <label class="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
                  <input type="checkbox" checked={includeImages()} onChange={e => setIncludeImages(e.currentTarget.checked)} class="accent-accent-blue" />
                  Include submission screenshots
                </label>
              </div>
              <Show when={includeImages()}>
                <p class="text-[11px] text-accent-orange/90 -mt-2">
                  Screenshots are expiring Discord links and contain player content — they may break over time and become publicly visible.
                </p>
              </Show>

              {/* Visibility */}
              <div class="space-y-1.5">
                <span class="text-xs font-medium text-text-secondary">Who can see it</span>
                <div class="grid grid-cols-3 gap-1.5">
                  <For each={VISIBILITIES}>
                    {v => (
                      <button
                        class={`px-2 py-1.5 rounded-lg text-xs border transition-colors text-center ${
                          visibility() === v.id
                            ? 'bg-accent-blue/15 border-accent-blue/40 text-accent-blue'
                            : 'bg-bg-tertiary border-white/10 text-text-secondary hover:text-text-primary'
                        }`}
                        onClick={() => setVisibility(v.id)}
                        title={v.hint}
                      >
                        {v.label}
                      </button>
                    )}
                  </For>
                </div>
                <p class="text-[11px] text-text-muted">
                  <Show when={visibility() === 'public' && serverLabel()} fallback={VISIBILITIES.find(v => v.id === visibility())?.hint}>
                    {label => <>Only members of {label()} can open this board, because this game runs in that server. Anyone there with the link can view.</>}
                  </Show>
                </p>
              </div>
              <Show when={visibility() === 'list'}>
                <textarea
                  value={allowList()}
                  onInput={e => setAllowList(e.currentTarget.value)}
                  rows={2}
                  placeholder="Discord IDs, comma or space separated"
                  class="w-full px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 text-sm text-text-primary font-mono"
                />
              </Show>

              {/* Show the current round live */}
              <Show when={liveEligible()}>
                <label class="flex items-start gap-2 text-sm text-text-secondary cursor-pointer">
                  <input type="checkbox" checked={liveOn()} onChange={e => setLiveChoice(e.currentTarget.checked)} class="accent-accent-blue mt-0.5" />
                  <span>
                    Show the current round live
                    <span class="block text-[11px] text-text-muted leading-snug">
                      Members of {serverLabel()} see submissions on the board as they come in, with the ones you haven't checked marked as unverified. To do this I make a read-only key for this game, and your server's log channel gets a notice about it.
                    </span>
                  </span>
                </label>
              </Show>

              <Show when={refused()}>
                <div class="text-xs text-accent-orange bg-accent-orange/10 border border-accent-orange/20 rounded-lg px-3 py-2">{refused()}</div>
              </Show>
              <Show when={boardRead() === 'failed'}>
                <div class="text-xs text-accent-orange bg-accent-orange/10 border border-accent-orange/20 rounded-lg px-3 py-2">
                  I couldn't read this board's settings, so I've held the button back: updating without them could change who can see it.{' '}
                  <button type="button" class="underline hover:text-text-primary" onClick={readExisting}>Try again</button>
                </div>
              </Show>
              <Show when={error()}>
                <div class="text-xs text-accent-red bg-accent-red/10 border border-accent-red/20 rounded-lg px-3 py-2">{error()}</div>
              </Show>

              {/* Actions */}
              <div class="flex items-center justify-between gap-3 pt-1">
                <Show when={already()} fallback={<span />}>
                  <Button variant="ghost" size="sm" onClick={unpublish} disabled={publishing()}>Unpublish</Button>
                </Show>
                <Button variant="primary" onClick={() => (slugChanged() ? rename() : publish())} disabled={!canPublish()}>
                  {publishing()
                    ? (slugChanged() ? 'Renaming…' : 'Publishing…')
                    : slugChanged() ? 'Rename URL' : already() ? 'Update board' : 'Publish'}
                </Button>
              </div>
            </>
          </Show>
        </Show>
      </div>
    </Modal>
  );
}
