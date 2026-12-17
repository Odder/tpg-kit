import { type Accessor, createDeferred, createEffect, createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { ExportFormatModal } from './ExportFormatModal';
import { FormulaModal } from './FormulaModal';
import { PairingsCard } from './PairingsCard';
import { EliminationsCard } from './EliminationsCard';
import { PublishModal } from './PublishModal';
import { KmlTrackerModal } from './KmlTrackerModal';
import { LiveBoardUpdateButton } from './LiveBoardUpdateButton';
import { NextStepBar } from './NextStepBar';
import { FlagName } from '@tpg-kit/ui';
import { ScoreAsIcon } from '@tpg-kit/ui';
import { describeScoreAs } from '@tpg-kit/scoring';
import { competitorKey } from '@tpg-kit/scoring';
import {
  working,
  exportFormat,
  activeExportFormatName,
  activeFormulaName,
  activeContext,
  competitionFormat,
  hostNow,
  lockedRounds,
  liveCurrentRound,
  teams,
  players,
  playerName,
  toggleHiddenBoardTab,
  setContextAccentColor,
  setContextDistanceUnit,
  setContextFiveKMeters,
  setContextPublished,
} from '../stores/host';
import { hostTargets } from '../stores/host';
import type { LeaderboardResult } from '@tpg-kit/scoring';
import type { HostLeaderboardRow } from '@tpg-kit/scoring';
import { hostLeaderboardKML } from '@tpg-kit/format';
import { downloadFile } from '@tpg-kit/browser';
import { hostLeaderboardCustom, exportFileMeta, defaultExportContext } from '@tpg-kit/format';
import { contextToYaml } from '@tpg-kit/scoring';
import { contextToStandardYaml } from '../lib/context-to-standard';
import { BOARD_TABS } from '@tpg-kit/board';
import { siteApi } from '@tpg-kit/shell/api';
import { ensureFreshToken } from '@tpg-kit/shell/auth';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatCoordinate } from '@tpg-kit/geo';
import { formatDistance, distanceUnit, type DistanceUnit } from '@tpg-kit/shell/settings';
import { SCORER_LABELS } from '@tpg-kit/scoring';
import { DEFAULT_FIVE_K_METERS, MIN_FIVE_K_METERS, MAX_FIVE_K_METERS } from '@tpg-kit/scoring';
import type { LeaderboardsApi } from '@tpg-kit/client';
import { link } from '@tpg-kit/shell';

/**
 * The site's boards (the site client's `leaderboards` member), looked up at each call.
 */
const leaderboardBackend: LeaderboardsApi = new Proxy({} as LeaderboardsApi, { get: (_target, name) => siteApi().leaderboards[name as keyof LeaderboardsApi] });

interface LeaderboardModeProps {
  leaderboard: Accessor<LeaderboardResult>;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'competition';

function rankPrefix(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
}

/**
 * Which pages the public board shows. Everything is on by default; hiding is
 * stored on the context and baked into the snapshot at the next (re)publish —
 * so a toggle here registers as board drift until the host pushes an update.
 */
function BoardPagesToggles() {
  const hidden = createMemo(() => new Set(working.hiddenBoardTabs ?? []));
  const visibleCount = createMemo(() => BOARD_TABS.length - hidden().size);
  const hasRules = () => {
    const r = working.rules;
    return !!(r && (r.mode === 'gdoc' ? r.gdocUrl?.trim() : r.markdown?.trim()));
  };

  return (
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-text-secondary">Board pages</span>
        <span class="text-[11px] text-text-muted">
          {hidden().size === 0 ? 'all shown' : `${hidden().size} hidden`}
        </span>
      </div>
      <div class="grid grid-cols-3 gap-1.5">
        <For each={BOARD_TABS}>
          {t => {
            const isOn = () => !hidden().has(t.id);
            // Never let the board go completely blank — the last visible page stays.
            const lastOne = () => isOn() && visibleCount() === 1;
            return (
              <button
                class={`px-2 py-1.5 rounded-lg text-xs border transition-colors text-center truncate ${
                  isOn()
                    ? 'bg-accent-blue/15 border-accent-blue/40 text-accent-blue'
                    : 'bg-bg-tertiary border-white/10 text-text-muted hover:text-text-secondary'
                } ${lastOne() ? 'opacity-60 cursor-not-allowed' : ''}`}
                onClick={() => !lastOne() && toggleHiddenBoardTab(t.id)}
                title={
                  lastOne()
                    ? 'The board needs at least one page'
                    : t.id === 'rules' && !hasRules()
                      ? 'Also needs rules — add them on the Setup page'
                      : isOn() ? `Hide the ${t.label} page` : `Show the ${t.label} page`
                }
              >
                {t.label}
              </button>
            );
          }}
        </For>
      </div>
      <p class="text-[11px] text-text-muted">
        Hidden pages leave the public board with the next publish or board update.
      </p>
    </div>
  );
}

/**
 * "Games page" row: request/withdraw a spot on the site-wide Games overview.
 * Approval-first — a request sits in my moderation queue (/admin) until I
 * approve it; the row reads the live state from the Worker (meta.listed +
 * whether the public directory actually carries the slug).
 */
function GamesListingRow(props: { slug: string }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [refresh, setRefresh] = createSignal(0);

  // The board's state on the Worker, asked again for another board and after each change here.
  // Nothing shows until it answers (the row has no loading line), and what it last answered stays
  // while it's asked again. A request that fails answers with nothing, and says so in the console.
  async function listingOf(slug: string) {
    try {
      const token = await ensureFreshToken();
      const meta = token ? await leaderboardBackend.getMeta(slug, token) : null;
      // The Worker tells the owner directly. (An older Worker doesn't; then the
      // directory, which only lists your own servers' boards, has to do.)
      const inDirectory =
        meta?.on_games ??
        (await leaderboardBackend.directory(token).catch(() => [])).some(e => e.slug === slug);
      return { meta, inDirectory };
    } catch (e) {
      console.warn("[host] the board's listing failed to load:", e);
      return null;
    }
  }
  const state = createDeferred<Awaited<ReturnType<typeof listingOf>>>(
    () => {
      refresh();
      return listingOf(props.slug);
    },
    { loadingValue: null },
  );

  // The server is the truth for live/final — an admin may have ended this game.
  // Only ever written onto the context that still owns this slug. It runs when the server answers:
  // the pointer is read from the engine as it is then (hostNow), so an answer from before a publish
  // made here is never set against the pointer that publish wrote.
  createEffect(
    () => {
      const meta = state()?.meta;
      return meta ? { slug: meta.slug, status: meta.status } : null;
    },
    (meta) => {
      const pub = hostNow.published();
      if (meta && pub && pub.slug === meta.slug && pub.status !== meta.status) setContextPublished({ ...pub, status: meta.status });
    },
  );

  const status = createMemo<'loading' | 'off' | 'pending' | 'listed' | 'private' | 'noServer'>(() => {
    const s = state();
    if (!s?.meta) return 'loading';
    if ((s.meta.visibility ?? 'public') !== 'public') return 'private';
    if (s.inDirectory) return 'listed';
    // The Games page is grouped by Discord server, and only that server's
    // members see a board there, so a board in no server can't be on it.
    if (!s.meta.server) return 'noServer';
    return s.meta.listed ? 'pending' : 'off';
  });

  async function setListed(next: boolean) {
    setBusy(true);
    setError(null);
    // `props.slug` tracks the active competition's board, so read it BEFORE the
    // await — switching context mid-request would otherwise list (or withdraw)
    // whichever board the host landed on instead of the one they clicked.
    const slug = props.slug;
    try {
      const token = await ensureFreshToken();
      if (!token) throw new Error('Your session expired — sign in again.');
      await leaderboardBackend.setListed(slug, next, token);
      setRefresh(n => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-text-secondary">Games page</span>
        <Switch>
          <Match when={status() === 'listed'}>
            <span class="text-[11px] text-accent-green">listed</span>
          </Match>
          <Match when={status() === 'pending'}>
            <span class="text-[11px] text-accent-orange">pending review</span>
          </Match>
          <Match when={status() === 'private'}>
            <span class="text-[11px] text-text-muted">private board</span>
          </Match>
        </Switch>
      </div>

      <Switch>
        <Match when={status() === 'off'}>
          <p class="text-[11px] text-text-muted">
            Want this board on the site's <a href={link('games:overview') ?? undefined} target="_blank" rel="noopener" class="text-accent-blue hover:underline">Games page</a>? Request a listing and I'll review it.
          </p>
          <Button fullWidth size="sm" variant="secondary" disabled={busy()} onClick={() => void setListed(true)}>
            {busy() ? 'Requesting…' : 'Request listing'}
          </Button>
        </Match>
        <Match when={status() === 'pending'}>
          <p class="text-[11px] text-text-muted">
            Requested — it appears once I've approved it. You can withdraw any time.
          </p>
          <Button fullWidth size="sm" variant="ghost" disabled={busy()} onClick={() => void setListed(false)}>
            {busy() ? 'Withdrawing…' : 'Withdraw request'}
          </Button>
        </Match>
        <Match when={status() === 'listed'}>
          <p class="text-[11px] text-text-muted">
            This board is on the <a href={link('games:overview') ?? undefined} target="_blank" rel="noopener" class="text-accent-blue hover:underline">Games page</a>.
          </p>
          <Button fullWidth size="sm" variant="ghost" disabled={busy()} onClick={() => void setListed(false)}>
            {busy() ? 'Removing…' : 'Remove from Games page'}
          </Button>
        </Match>
        <Match when={status() === 'private'}>
          <p class="text-[11px] text-text-muted">
            Only public boards can be listed — flip it to Public in Publish settings first.
          </p>
        </Match>
        <Match when={status() === 'noServer'}>
          <p class="text-[11px] text-text-muted">
            The Games page is grouped by Discord server, and this board isn't in one. Pick your
            Discord community on Setup, then update the board.
          </p>
          <Show when={state()?.meta?.listed}>
            <Button fullWidth size="sm" variant="ghost" disabled={busy()} onClick={() => void setListed(false)}>
              {busy() ? 'Withdrawing…' : 'Withdraw request'}
            </Button>
          </Show>
        </Match>
      </Switch>

      <Show when={error()}>
        <p class="text-[11px] text-accent-red">{error()}</p>
      </Show>
    </div>
  );
}

/**
 * Full-page Leaderboard: the round's results on the left (scoring formula,
 * leaderboard, matchups, per-round exports), the public board on the right
 * (publish + live updates, which pages it shows, KML tracker) plus the
 * whole-competition exports (YAML / TPG-STD).
 */
export function LeaderboardMode(props: LeaderboardModeProps) {
  const [copied, setCopied] = createSignal(false);
  const [formatOpen, setFormatOpen] = createSignal(false);
  const [scoringOpen, setScoringOpen] = createSignal(false);
  const [publishOpen, setPublishOpen] = createSignal(false);
  const [kmlTrackerOpen, setKmlTrackerOpen] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  // ─── Scoring summary ───

  const scoringMeta = () => {
    const dedupe = { last: 'last post', first: 'first post', best: 'best post', worst: 'worst post' };
    const tie = { standard: 'standard ties', dense: 'dense ties', none: 'no ties' };
    const s = working.scoring;
    const terms = s.formula.terms.filter(t => t.enabled).length;
    const dir = s.lowerWins ? ' · lower wins' : '';
    return `${SCORER_LABELS[s.scorer]} · ${dedupe[s.dedupe]} · ${tie[s.ties?.mode ?? 'standard']} · ${terms} term${terms === 1 ? '' : 's'}${dir}`;
  };

  // ─── Exports (round results in the custom format) ───

  async function copyExport() {
    if (await copyToClipboard(hostLeaderboardCustom(props.leaderboard().rows, exportFormat(), defaultExportContext({ unit: distanceUnit() })))) {
      setCopied(true);
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1500);
    }
  }

  function downloadExport() {
    const text = hostLeaderboardCustom(props.leaderboard().rows, exportFormat(), defaultExportContext({ unit: distanceUnit() }));
    const { ext, mime } = exportFileMeta(text);
    downloadFile(text, `tpg-results.${ext}`, mime);
  }

  const [mapExportNote, setMapExportNote] = createSignal<string | null>(null);
  const [kmlImages, setKmlImages] = createSignal(false);
  const hasExportImages = () => props.leaderboard().rows.some(r => r.imageUrls.length > 0);

  /** Names of the competitors a row was linked into a manual tie with. */
  const tiedNames = (row: HostLeaderboardRow): string[] => {
    const keys = new Set(row.scoreAs?.tiedWith ?? []);
    return props.leaderboard().rows.filter(r => keys.has(competitorKey(r.playerIds))).map(r => r.name);
  };

  /**
   * KML with the images as direct Discord links — nothing is copied or stored
   * anywhere (the photos are players' PII). Off by default; when enabled, note
   * that Discord's signed links expire after ~24h, so import into My Maps today.
   */
  function downloadMap() {
    const rows = props.leaderboard().rows;
    downloadFile(
      hostLeaderboardKML(
        rows,
        hostTargets.validTargets(),
        hostTargets.targetMode(),
        hostTargets.circleRadius(),
        working.scoring.scorer,
        kmlImages()
      ),
      'tpg-round.kml',
      'application/vnd.google-earth.kml+xml'
    );
    setMapExportNote(
      kmlImages() && hasExportImages()
        ? 'Images use Discord links that expire in ~24h — import into My Maps today.'
        : null
    );
  }

  // ─── Whole-competition exports (host YAML / TPG-STD) ───

  function exportYaml() {
    const ctx = activeContext();
    if (ctx) downloadFile(contextToYaml(ctx, players()), `tpg-${slug(ctx.name)}.yaml`, 'text/yaml');
  }

  // Export to the external TPG Game-State Standard. Folds in the live round (if
  // it has results) like the public board, so an in-progress comp exports too.
  function exportStandard() {
    const ctx = activeContext();
    if (!ctx) return;
    const live = liveCurrentRound();
    const yaml = contextToStandardYaml({
      id: ctx.id,
      title: ctx.name,
      format: competitionFormat(),
      teams: teams(),
      teamMode: working.scoring.teamMode ?? 'individual',
      nameOf: playerName,
      rounds: live ? [...lockedRounds(), live] : lockedRounds(),
      status: live ? 'live' : 'final',
      generatedAt: Date.now(),
    });
    downloadFile(yaml, `tpg-std-${slug(ctx.name)}.yaml`, 'text/yaml');
  }

  const published = () => working.published;

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-6xl mx-auto px-4 py-6 space-y-4">
        {/* Header */}
        <div class="min-w-0">
          <h1 class="text-lg font-semibold text-text-primary truncate">{working.name}</h1>
          <p class="text-sm text-text-muted mt-0.5">Round results, exports, and your public board.</p>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
          {/* ── Left: the round's results ── */}
          <div class="space-y-3 min-w-0">
            <NextStepBar />

            <Card title={`Leaderboard (${props.leaderboard().rows.length})`} collapsible standalone storageKey="host_sub_leaderboard">
              <div class="space-y-2">
                {/* Scoring — drives the table below */}
                <div class="px-3 py-2 rounded-lg bg-bg-tertiary/40 border border-white/10 space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-medium text-text-primary truncate">
                      {activeFormulaName() ?? 'Custom formula'}
                    </span>
                    <button
                      class="flex items-center gap-1 text-[11px] text-accent-blue hover:text-accent-blue/80 transition-colors flex-shrink-0"
                      onClick={() => setScoringOpen(true)}
                    >
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                      Edit formula
                    </button>
                  </div>
                  <div class="text-[11px] text-text-muted">{scoringMeta()}</div>
                </div>

                <Show when={props.leaderboard().warnings.length > 0}>
                  <div class="space-y-0.5">
                    <For each={props.leaderboard().warnings}>
                      {warning => <div class="text-[11px] text-accent-orange">{warning}</div>}
                    </For>
                  </div>
                </Show>

                <Show
                  when={props.leaderboard().rows.length > 0}
                  fallback={<div class="text-xs text-text-muted">Paste submissions (Submissions page) and set a target (Round page) to see results.</div>}
                >
                  <div class="space-y-1">
                    <For each={props.leaderboard().rows}>
                      {row => (
                        <details class="px-2.5 py-1.5 bg-bg-tertiary/50 rounded-lg">
                          <summary class="flex items-center justify-between gap-2 text-xs cursor-pointer list-none">
                            <span class="flex items-center gap-2 min-w-0">
                              <span class="flex-shrink-0 w-7">{rankPrefix(row.rank)}</span>
                              <span class="font-medium text-text-primary truncate"><FlagName text={row.name} /></span>
                            </span>
                            <span class="flex items-center gap-3 flex-shrink-0">
                              <Show
                                when={row.scoreAs}
                                fallback={<span class="text-text-secondary">{formatDistance(row.distanceKm)}</span>}
                              >
                                <span class="flex items-center gap-1 text-accent-cyan" title={describeScoreAs(row, tiedNames(row))}>
                                  <ScoreAsIcon class="w-3 h-3" />
                                  {formatDistance(row.distanceKm)}
                                </span>
                              </Show>
                              <span class="font-semibold text-accent-green">{row.points.toLocaleString('en-US')}</span>
                            </span>
                          </summary>
                          <div class="mt-1.5 pl-9 space-y-0.5">
                            <div class="text-[10px] font-mono text-text-muted">
                              <Show when={row.scoredAt} fallback={formatCoordinate(row.coord.lat, row.coord.lng, 5)}>
                                {at => <>submitted {formatCoordinate(row.coord.lat, row.coord.lng, 5)} · scored at {formatCoordinate(at().lat, at().lng, 5)}</>}
                              </Show>
                            </div>
                            <Show when={row.scoreAs}>
                              <div class="text-[10px] text-accent-cyan">{describeScoreAs(row, tiedNames(row))}</div>
                            </Show>
                            <For each={row.breakdown}>
                              {part => (
                                <div class="flex justify-between text-[10px] text-text-muted">
                                  <span>{part.label}</span>
                                  <span>{part.points.toLocaleString('en-US')}</span>
                                </div>
                              )}
                            </For>
                          </div>
                        </details>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Card>

            {/* ─── Who leaves this round (gauntlet) ─── */}
            <EliminationsCard />

            {/* ─── Round matchups (pairing formats) ─── */}
            <PairingsCard standalone />

            {/* ─── Round exports (custom format + KML) ─── */}
            <Show when={props.leaderboard().rows.length > 0}>
              <Card title="Export results" collapsible standalone storageKey="host_lb_export">
                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] text-text-muted">
                      Export {props.leaderboard().rows.length} players
                    </span>
                    <button
                      class="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-text-secondary
                             border border-white/10 hover:text-text-primary hover:bg-white/5 transition-colors"
                      title="Customize export format"
                      onClick={() => setFormatOpen(true)}
                    >
                      <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                      <span class="truncate max-w-[10rem]">{activeExportFormatName() ?? 'Custom format'}</span>
                    </button>
                  </div>
                  <div class="grid grid-cols-3 gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Copy to clipboard in your export format"
                      onClick={() => void copyExport()}
                    >
                      <Show when={copied()} fallback={<span>Copy</span>}>
                        <span class="text-accent-green">Copied!</span>
                      </Show>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Download as a file in your export format"
                      onClick={downloadExport}
                    >
                      Download
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="For Google My Maps: download, then My Maps → Create map → Import."
                      onClick={downloadMap}
                    >
                      KML
                    </Button>
                  </div>
                  <Show when={hasExportImages()}>
                    <label class="flex items-center gap-2 cursor-pointer text-[11px]">
                      <input
                        type="checkbox"
                        checked={kmlImages()}
                        onChange={e => setKmlImages(e.currentTarget.checked)}
                        class="w-3.5 h-3.5 rounded border-white/20 bg-bg-tertiary text-accent-blue"
                      />
                      <span class="text-text-secondary">Include player photos in the KML</span>
                    </label>
                  </Show>
                  <Show when={mapExportNote()}>
                    <div class="text-[11px] text-text-muted">{mapExportNote()}</div>
                  </Show>
                </div>
              </Card>
            </Show>
          </div>

          {/* ── Right: the public board ── */}
          <div class="space-y-3">
            <Card
              title="Public board"
              standalone
              headerRight={
                <Show when={published()}>
                  {pub => <span class="text-[11px] text-accent-green">{pub().status === 'final' ? 'published' : 'live'}</span>}
                </Show>
              }
            >
              <div class="space-y-3">
                <Show
                  when={published()}
                  fallback={
                    <div class="space-y-2">
                      <p class="text-[11px] text-text-muted">
                        Share a standalone leaderboard at a public link — standings, rounds, maps and player stats, updated whenever you push.
                      </p>
                      <Button fullWidth size="sm" onClick={() => setPublishOpen(true)} title="Publish a standalone public leaderboard">
                        Publish public board…
                      </Button>
                    </div>
                  }
                >
                  {pub => (
                  <div class="space-y-2">
                    <a
                      href={link('boards:board', { slug: pub().slug }) ?? undefined}
                      target="_blank"
                      rel="noopener"
                      class="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent-green/10 border border-accent-green/20 text-xs text-accent-green hover:bg-accent-green/15 transition-colors"
                    >
                      <span class="w-1.5 h-1.5 rounded-full bg-accent-green animate-pulse" />
                      <span class="font-medium">{pub().status === 'final' ? 'Final' : 'Live'}</span>
                      <span class="text-text-muted truncate">/leaderboard/{pub().slug}</span>
                    </a>
                    <LiveBoardUpdateButton />
                    <Button fullWidth size="sm" variant="secondary" onClick={() => setPublishOpen(true)} title="Title, URL, visibility, screenshots, final/live">
                      Publish settings…
                    </Button>
                  </div>
                  )}
                </Show>

                {/* Which pages the board shows */}
                <div class="pt-3 border-t border-white/10">
                  <BoardPagesToggles />
                </div>

                {/* Game colour — tints the game's card on the Games overview. */}
                <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <span class="text-xs font-medium text-text-secondary">Game colour</span>
                    <p class="text-[11px] text-text-muted mt-0.5">Tints your game's card on the Games page.</p>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <Show when={working.accentColor}>
                      <button
                        type="button"
                        class="text-[11px] text-text-muted hover:text-text-primary transition-colors"
                        onClick={() => setContextAccentColor(undefined)}
                      >
                        reset
                      </button>
                    </Show>
                    <input
                      type="color"
                      class="h-8 w-12 p-1 bg-bg-tertiary border border-white/10 rounded-lg cursor-pointer"
                      title={working.accentColor ? working.accentColor : 'Default — pick one to brand your game'}
                      value={working.accentColor ?? '#3b82f6'}
                      onInput={e => setContextAccentColor(e.currentTarget.value)}
                    />
                  </div>
                </div>

                {/* 5K distance — what earns the gold badge and a spot on the 5K page. */}
                <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <span class="text-xs font-medium text-text-secondary">5K distance</span>
                    <p class="text-[11px] text-text-muted mt-0.5">
                      How close counts as a 5K on your board. Points still follow your scoring formula.
                    </p>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <Show when={working.fiveKMeters}>
                      <button
                        type="button"
                        class="text-[11px] text-text-muted hover:text-text-primary transition-colors"
                        title={`Back to ${DEFAULT_FIVE_K_METERS} m`}
                        onClick={() => setContextFiveKMeters(undefined)}
                      >
                        reset
                      </button>
                    </Show>
                    <label class="flex items-center gap-1 h-8 px-2 bg-bg-tertiary border border-white/10 rounded-lg focus-within:border-accent-blue/50">
                      <input
                        type="number"
                        inputmode="numeric"
                        min={MIN_FIVE_K_METERS}
                        max={MAX_FIVE_K_METERS}
                        step="1"
                        class="w-14 bg-transparent text-xs text-text-primary text-right tabular-nums focus:outline-none"
                        value={working.fiveKMeters ?? DEFAULT_FIVE_K_METERS}
                        onChange={e => {
                          setContextFiveKMeters(e.currentTarget.value);
                          // a clamped or cleared entry shows what was actually kept
                          // (asked of the engine, which has the edit: the view shows it at the next flush)
                          e.currentTarget.value = String(hostNow.working().fiveKMeters ?? DEFAULT_FIVE_K_METERS);
                        }}
                      />
                      <span class="text-[11px] text-text-muted">m</span>
                    </label>
                  </div>
                </div>

                {/* Distance unit — what the board counts in, for anyone who hasn't picked their own. */}
                <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <span class="text-xs font-medium text-text-secondary">Distance unit</span>
                    <p class="text-[11px] text-text-muted mt-0.5">
                      What your board shows distances in. Anyone who has picked a unit in their own settings sees that one.
                    </p>
                  </div>
                  <select
                    class="h-8 px-2 shrink-0 bg-bg-tertiary border border-white/10 rounded-lg text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                    aria-label="Distance unit"
                    value={working.distanceUnit ?? 'km'}
                    onChange={e => setContextDistanceUnit(e.currentTarget.value as DistanceUnit)}
                  >
                    <option value="km">Kilometers</option>
                    <option value="miles">Miles</option>
                    <option value="smoots">Smoots</option>
                  </select>
                </div>

                {/* Site-wide Games page listing (request → my review) */}
                <Show when={published()}>
                  {pub => (
                    <div class="pt-3 border-t border-white/10">
                      <GamesListingRow slug={pub().slug} />
                    </div>
                  )}
                </Show>

                <Show when={published()}>
                  <button
                    onClick={() => setKmlTrackerOpen(true)}
                    class="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-text-secondary hover:text-text-primary hover:bg-white/[0.07] transition-colors"
                    title="Feed this board's submissions into the Tracker via its combined-rounds KML"
                  >
                    <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                    </svg>
                    <span class="font-medium text-text-primary">KML Tracker</span>
                    <span class="text-text-muted truncate">add to trackers sheet</span>
                  </button>
                </Show>
              </div>
            </Card>

            {/* ─── Whole-competition exports ─── */}
            <Card title="Whole competition" standalone>
              <div class="space-y-2">
                <div class="grid grid-cols-2 gap-2">
                  <Button size="sm" variant="secondary" onClick={exportYaml} title="Export this competition (host YAML — re-importable)">
                    YAML
                  </Button>
                  <Button size="sm" variant="secondary" onClick={exportStandard} title="Export to the TPG Game-State Standard (tpg-std.odder.dev)">
                    TPG-STD
                  </Button>
                </div>
                <p class="text-[11px] text-text-muted">
                  Every round in one file — YAML re-imports here, TPG-STD is the shared standard.
                </p>
              </div>
            </Card>
          </div>
        </div>
      </div>

      <PublishModal isOpen={publishOpen()} onClose={() => setPublishOpen(false)} />
      <Show when={published()}>
        {pub => <KmlTrackerModal isOpen={kmlTrackerOpen()} onClose={() => setKmlTrackerOpen(false)} slug={pub().slug} />}
      </Show>
      <ExportFormatModal
        open={formatOpen()}
        onClose={() => setFormatOpen(false)}
        rows={() => props.leaderboard().rows}
      />
      <FormulaModal open={scoringOpen()} onClose={() => setScoringOpen(false)} />
    </div>
  );
}
