// Map — the geography of the competition. A big map with a round switcher
// (All rounds + each locked round) and the selected round's field-by-distance
// list. Selection is bidirectional: click a player (list) or their point (map)
// to highlight them in both places. Each round links out to the TPG analysis
// tools via the standard share-URL format.

import { Portal } from '@solidjs/web';
import { type Accessor, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import type { LeaderboardSnapshot, SnapshotRound } from '@tpg-kit/board';
import { rowKey } from '@tpg-kit/board';
import { analyseRoundUrl, type AnalyseLinkOptions } from '@tpg-kit/board';
import { formatCoordinate } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import { FlagName } from '@tpg-kit/ui';
import { link, toolLinkOptions } from '@tpg-kit/shell';
import { LeaderboardMap } from './LeaderboardMap';
import { SectionLabel, PointChip, FiveKBadge, TargetsKmlButton, ScoreAsMark, UnverifiedMark } from './parts';
import { breakdownFor } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { isDistanceOnly } from '@tpg-kit/board';
import { is5K, fieldStandings, gauntletLive, survivalOf, survivalLabel, type Survival } from '@tpg-kit/board';
import { fmtDist } from '../distances';

/** Where the round links open: the analysisLinks flag (the shell's), from this site's origin. */
const linkOptions = (): AnalyseLinkOptions => ({ ...toolLinkOptions(), origin: window.location.origin });

/** The round's target(s), one per line; a line target reads "{coord} to {coord}". */
function targetsText(round: SnapshotRound): string {
  const fmt = (c: { lat: number; lng: number }) => formatCoordinate(c.lat, c.lng, 5);
  return round.targets.map((t) => (t.lineEnd ? `${fmt(t.coord)} to ${fmt(t.lineEnd)}` : fmt(t.coord))).join('\n');
}

/** The Map tab's round: its index, and what the latest round and the linked round were when it was set. */
interface RoundView {
  index: number;
  latest: number;
  asked: number | null;
}

export function MapTab(props: {
  snapshot: LeaderboardSnapshot;
  focusRound?: Accessor<number | null>;
  /** Map-in-focus mode, owned by the URL (/map/full) so it's linkable. */
  expanded?: Accessor<boolean>;
  onExpandedChange?: (full: boolean) => void;
}) {
  const rounds = () => props.snapshot.rounds;
  const latestIndex = () => (rounds().length ? rounds()[rounds().length - 1].index : 0);
  // The round on the map, with the latest round and the link's round as they stood when it was set. It
  // opens on the latest. Whoever is on "Current" stays there when a live round lands after this tab opened.
  // Deep-link: a round requested from elsewhere (e.g. player history) is jumped to as the link is followed.
  const [view, setView] = createSignal<RoundView>((was: RoundView | undefined) => {
    const latest = latestIndex();
    const asked = props.focusRound?.() ?? null;
    const linked = asked != null && asked !== was?.asked && rounds().some((rr) => rr.index === asked);
    return { index: linked ? asked : !was || was.index === was.latest ? latest : was.index, latest, asked };
  });
  const scope = createMemo(() => view().index);
  const setScope = (index: number) => setView((was) => ({ ...was, index }));
  const [hover, setHover] = createSignal<string | null>(null);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [copiedTargets, setCopiedTargets] = createSignal(false);

  // Map-in-focus mode (Portal — see TableTab for why fixed positioning needs
  // to escape the animated ancestor). The state lives in the URL (/map/full)
  // via the parent, so the view is linkable. MapLibre only re-measures on
  // window resize, so nudge it after the container jumps size.
  const expandedMap = () => props.expanded?.() ?? false;
  const setExpandedMap = (full: boolean) => props.onExpandedChange?.(full);
  createEffect(expandedMap, () => {
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && expandedMap()) setExpandedMap(false);
  };
  onSettled(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Keep the active round chip visible — with 20+ rounds the switcher scrolls
  // horizontally and the default selection (the current round) sits at the end.
  const segEls = new Map<number, HTMLElement>();
  createEffect(scope, (index) => {
    segEls.get(index)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  });
  async function copyTargets(round: SnapshotRound) {
    if (await copyToClipboard(targetsText(round))) {
      setCopiedTargets(true);
      setTimeout(() => setCopiedTargets(false), 1500);
    }
  }

  // Gauntlet elimination status (by competitor key) — drives the map halos and
  // the per-row tags so you can see who's out and who's on the chopping block.
  const gauntlet = createMemo(() => {
    const st = fieldStandings(props.snapshot);
    if (st?.kind !== 'gauntlet') return null;
    const lv = gauntletLive(props.snapshot, st);
    // The map's orange halo marks everyone in danger — the at-risk submitters
    // plus the no-shows (whose only visible points are from earlier rounds).
    const risk = new Set([...(lv?.atRisk ?? []), ...(lv?.notSubmitted ?? [])]);
    const eliminated = new Set(st.rows.filter((r) => survivalOf(r, lv) === 'eliminated').map((r) => r.key));
    const statusByKey = new Map(st.rows.map((r) => [r.key, survivalOf(r, lv)] as const));
    return { risk, eliminated, statusByKey };
  });
  const statusOf = (key: string): Survival | null => gauntlet()?.statusByKey.get(key) ?? null;

  // Hover previews; click pins. Either drives the map highlight.
  const highlight = createMemo(() => hover() ?? selected());

  // Flying is reserved for LIST clicks: picking a name means "take me there".
  // Clicking a point on the map means you're already looking at it — select
  // (dim the rest) without yanking the camera.
  const [flyKey, setFlyKey] = createSignal<string | null>(null);

  const rowEls = new Map<string, HTMLElement>();
  function pickFromMap(key: string) {
    setSelected(key);
    rowEls.get(key)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function pickFromList(key: string) {
    const next = selected() === key ? null : key;
    setSelected(next);
    setFlyKey(next);
  }
  function clearSelection() {
    setSelected(null);
    setFlyKey(null);
  }

  // Fullscreen keeps the standings at hand — a floating, collapsible panel.
  const [fsList, setFsList] = createSignal(true);

  const current = createMemo<SnapshotRound | null>(() => rounds().find((r) => r.index === scope()) ?? null);

  // Field list: the selected round's rows, by distance.
  const list = createMemo(() => (current()?.rows ?? []).map((row) => ({ ...row, roundIndex: current()!.index })));

  /** The field rows — shared by the sidebar and the fullscreen floating panel.
   *  Only the sidebar registers scroll targets (`registerEls`), so map-click
   *  scrolling keeps exactly one home. */
  const fieldRows = (registerEls: boolean) => (
    <For each={list()}>
      {(row) => {
        const key = rowKey(row);
        return (
          <button
            class={[
              'lb-fieldrow',
              {
                'lb-fieldrow-on': selected() === key,
                'lb-fieldrow-hover': hover() === key && selected() !== key,
                'opacity-50': statusOf(key) === 'eliminated',
              },
            ]}
            ref={(el) => {
              if (registerEls) rowEls.set(key, el);
            }}
            onClick={() => pickFromList(key)}
            onMouseEnter={() => setHover(key)}
            onMouseLeave={() => setHover(null)}
          >
            <span class="lb-rank lb-rank-sm">{row.rank}</span>
            <div class="min-w-0 flex-1 text-left">
              <FlagName class="text-sm text-text-primary truncate block" text={row.name} />
            </div>
            <Show when={statusOf(key)}>
              {(s) => (
                <span
                  class={[
                    'lb-tag',
                    {
                      'lb-tag-safe': s() === 'safe',
                      'lb-tag-risk': s() === 'at-risk',
                      'lb-tag-wait': s() === 'not-submitted',
                      'lb-tag-out': s() === 'eliminated',
                    },
                  ]}
                >
                  {survivalLabel(props.snapshot, s())}
                </span>
              )}
            </Show>
            <Show when={is5K(row.distanceKm, props.snapshot.fiveKMeters)}>
              <FiveKBadge />
            </Show>
            <UnverifiedMark row={row} />
            <ScoreAsMark row={row} />
            <span class="text-text-muted tabular-nums text-xs">{fmtDist(row.distanceKm)}</span>
            <Show when={!gauntlet() && !(current() && isDistanceOnly(current()!))}>
              <PointChip value={row.points} breakdown={breakdownFor(props.snapshot, row.roundIndex, key, BOARD_SCORING)} />
            </Show>
          </button>
        );
      }}
    </For>
  );

  const mapPanel = () => (
    <div class={['lb-panel overflow-hidden flex flex-col', { 'lb-map-fs': expandedMap() }]}>
      {/* Round switcher */}
      <div class="flex items-center gap-1.5 p-2.5 border-b border-white/5">
        <div class="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1">
          <For each={rounds()}>
            {(r, i) => (
              <button class={['lb-seg shrink-0', { 'lb-seg-on': scope() === r.index }]} ref={(el) => segEls.set(r.index, el)} onClick={() => setScope(r.index)}>
                {i() === rounds().length - 1 ? 'Current' : `R${r.index}`}
              </button>
            )}
          </For>
        </div>
        <button
          class="lb-seg shrink-0 inline-flex items-center gap-1.5"
          onClick={() => setExpandedMap(!expandedMap())}
          title={expandedMap() ? 'Exit map focus (Esc)' : 'Put the map in focus'}
        >
          <Show
            when={expandedMap()}
            fallback={
              <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
                />
              </svg>
            }
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </Show>
          {expandedMap() ? 'close' : 'expand'}
        </button>
      </div>

      <div class="lb-map-body relative flex-1 min-h-[440px]">
        <LeaderboardMap
          snapshot={props.snapshot}
          scope={scope()}
          highlightKey={highlight()}
          flyToKey={flyKey()}
          atRiskKeys={gauntlet()?.risk}
          eliminatedKeys={gauntlet()?.eliminated}
          onPointClick={pickFromMap}
          onBackgroundClick={clearSelection}
          class="absolute inset-0"
        />

        {/* Fullscreen keeps the standings at hand — floating & collapsible. */}
        <Show when={expandedMap()}>
          <Show
            when={fsList()}
            fallback={
              <button class="lb-map-float-pill" onClick={() => setFsList(true)} title="Show the field list">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h7" />
                </svg>
                Standings
              </button>
            }
          >
            <div class="lb-map-float">
              <div class="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0">
                <SectionLabel>Field · by distance</SectionLabel>
                <button class="ml-auto p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10" title="Collapse" onClick={() => setFsList(false)}>
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
              <div class="space-y-0.5 overflow-y-auto flex-1 min-h-0 px-1.5 py-1.5">{fieldRows(false)}</div>
            </div>
          </Show>
        </Show>
      </div>

      {/* Caption + three one-click actions with short labels. "Open round"
            lives on the Overview tab's round card, so it doesn't repeat here. */}
      <Show when={current()}>
        {(r) => (
          <div class="px-4 py-2.5 border-t border-white/5 flex items-center justify-between gap-3 text-xs">
            <div class="min-w-0 truncate">
              <span class="text-text-primary font-medium">{r().name ?? `Round ${r().index}`}</span>
              <Show when={r().targets[0]?.location}>{(loc) => <span class="text-text-muted"> · {loc()}</span>}</Show>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <Show when={r().targets.length > 0}>
                <button class="lb-analyse" title="Copy the target coordinates" onClick={() => copyTargets(r())}>
                  {copiedTargets() ? 'Copied!' : 'Copy'}
                </button>
              </Show>
              <TargetsKmlButton snapshot={props.snapshot} round={r()} />
              <a
                class="lb-analyse"
                title="Analyse this round in the TPG tools"
                href={analyseRoundUrl(props.snapshot, r(), linkOptions())}
                target="_blank"
                rel="noopener"
              >
                Analyse ↗
              </a>
              {/* Provably-fair rounds: a quiet pointer to the proof. */}
              <Show when={r().fairDraw}>
                {(fd) => (
                  <a
                    class="lb-analyse"
                    href={link('verify:verify', { c: fd().code, h: fd().specHash }) ?? undefined}
                    target="_blank"
                    rel="noopener"
                    title="This round was drawn from public randomness — check it yourself"
                  >
                    Verify ↗
                  </a>
                )}
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );

  return (
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-4 lg:h-[72vh] lb-reveal" style={{ '--lb-delay': '140ms' }}>
      {/* ── Map (portals out to fill the screen in focus mode) ── */}
      <Show when={expandedMap()} fallback={mapPanel()}>
        <Portal>{mapPanel()}</Portal>
      </Show>

      {/* ── Field list ── */}
      <div class="lb-panel p-4 flex flex-col min-h-0 max-h-[60vh] lg:max-h-none">
        <SectionLabel class="mb-2.5 shrink-0">Field · by distance</SectionLabel>
        <div class="space-y-0.5 overflow-y-auto flex-1 min-h-0 -mx-1 px-1">{fieldRows(true)}</div>
      </div>
    </div>
  );
}
