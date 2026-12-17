// Rounds — the competition round by round, built for quick scanning: who won
// each round and how close it was, the podium, 5Ks, and a line of context.
// Latest round first; every name links to the profile, every round to the map.
// A card unfolds into the round's top 25 for a closer look without leaving.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { isTargetOnly, rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from '@tpg-kit/board';
import { analyseRoundUrl, openRoundUrl, predictRoundUrl, canPredict, type AnalyseLinkOptions } from '@tpg-kit/board';
import { FlagName } from '@tpg-kit/ui';
import { link, toolLinkOptions } from '@tpg-kit/shell';
import { SectionLabel, PointChip, FiveKBadge, ScoreAsMark, UnverifiedMark } from './parts';
import { breakdownFor } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { isDistanceOnly } from '@tpg-kit/board';
import { is5K, isGauntlet, fieldStandings, liveRoundOrdinal, TARGET_ONLY_NOTE } from '@tpg-kit/board';
import { fmtDist } from '../distances';

const EXPAND_LIMIT = 25;

/** Where the round links open: the analysisLinks flag (the shell's), from this site's origin. */
const linkOptions = (): AnalyseLinkOptions => ({ ...toolLinkOptions(), origin: window.location.origin });

export function RoundsTab(props: {
  snapshot: LeaderboardSnapshot;
  onPlayerClick: (key: string) => void;
  onRoundClick: (index: number) => void;
}) {
  const gauntlet = () => isGauntlet(props.snapshot);
  // Latest first — in a live competition the newest round is the story.
  const rounds = createMemo(() => [...props.snapshot.rounds].reverse());
  // Which round is unfolded into its full results (one at a time).
  const [expanded, setExpanded] = createSignal<number | null>(null);

  return (
    <div class="space-y-3 lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <For each={rounds()}>
        {round => (
          <RoundCard
            round={round}
            snapshot={props.snapshot}
            gauntlet={gauntlet()}
            expanded={expanded() === round.index}
            onToggle={() => setExpanded(e => (e === round.index ? null : round.index))}
            onPlayerClick={props.onPlayerClick}
            onRoundClick={props.onRoundClick}
          />
        )}
      </For>
    </div>
  );
}

function RoundCard(props: {
  round: SnapshotRound;
  snapshot: LeaderboardSnapshot;
  gauntlet: boolean;
  expanded: boolean;
  onToggle: () => void;
  onPlayerClick: (key: string) => void;
  onRoundClick: (index: number) => void;
}) {
  const r = () => props.round;
  // The podium honours the baked ranks, ties included: one card per rank value
  // 1–3, holding everyone who shares it. Works for dense ranking (1,1,2,3) and
  // competition ranking (1,1,3 — no second place, so no silver card) alike.
  const podiumGroups = createMemo<{ rank: number; rows: SnapshotRow[] }[]>(() => {
    const groups: { rank: number; rows: SnapshotRow[] }[] = [];
    for (const row of r().rows) {
      if (row.rank > 3) break;
      const g = groups[groups.length - 1];
      if (g && g.rank === row.rank) g.rows.push(row);
      else groups.push({ rank: row.rank, rows: [row] });
    }
    return groups;
  });
  const fiveKs = () => r().rows.filter(row => is5K(row.distanceKm, props.snapshot.fiveKMeters)).length;
  const top = () => r().rows.slice(0, EXPAND_LIMIT);
  const showPoints = () => !props.gauntlet && !isDistanceOnly(r());

  // Gauntlet: who this round cut. Cuts in the still-live round are provisional
  // (the hot seat, not out), so they present as "at risk" instead — except for
  // anyone the host took out by hand, whose exit is already settled.
  const manualOut = createMemo(() => new Set(r().manualEliminated ?? []));
  const eliminated = createMemo(() => {
    if (!props.gauntlet) return [];
    const st = fieldStandings(props.snapshot);
    if (st?.kind !== 'gauntlet') return [];
    return st.rows
      .filter(row => row.eliminatedRound === r().index) // the round's NUMBER, as the standings keep it
      .map(row => ({
        key: row.key,
        name: row.name,
        settled: manualOut().has(row.key),
        distanceKm: r().rows.find(rr => rowKey(rr) === row.key)?.distanceKm ?? null,
      }));
  });
  const provisional = () => liveRoundOrdinal(props.snapshot) === r().index;
  /** Everyone in this group is only provisionally out (nobody was hand-picked). */
  const allPending = () => provisional() && eliminated().every(p => !p.settled);

  return (
    <div class="lb-panel p-4">
      {/* Header: which round, where, and the ways out of here */}
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <SectionLabel>
          <Show when={r().live}><span class="lb-live lb-live-sm" /></Show>
          {r().name ?? `Round ${r().index}`}
          <Show when={r().name}><span class="lb-label-soft">· R{r().index}</span></Show>
          <Show when={r().live}><span class="lb-label-soft">· live</span></Show>
          <Show when={r().targets[0]?.location}>
            {loc => <span class="lb-label-soft normal-case tracking-normal">· {loc()}</span>}
          </Show>
        </SectionLabel>
        <div class="flex items-center gap-2">
          <Show when={r().fairDraw}>
            {fd => (
              <a
                class="lb-link"
                href={link('verify:verify', { c: fd().code, h: fd().specHash }) ?? undefined}
                target="_blank" rel="noopener"
                title="This round was drawn from public randomness — check it yourself"
              >
                verify draw ↗
              </a>
            )}
          </Show>
          <a class="lb-link" href={analyseRoundUrl(props.snapshot, r(), linkOptions())} target="_blank" rel="noopener">analyse ↗</a>
          <a class="lb-link" href={openRoundUrl(props.snapshot, r(), linkOptions())} target="_blank" rel="noopener">open ↗</a>
          <Show when={canPredict(props.snapshot)}>
            <a
              class="lb-link"
              href={predictRoundUrl(props.snapshot, r(), linkOptions())}
              target="_blank" rel="noopener"
              title="Every player's whole dataset against this round's targets: who'd win if everyone played their best"
            >
              predict ↗
            </a>
          </Show>
          <button class="lb-link lb-map-jump" onClick={() => props.onRoundClick(r().index)}>map →</button>
        </div>
      </div>

      <Show
        when={r().rows.length > 0}
        fallback={<p class="text-xs text-text-muted italic">{isTargetOnly(r()) ? TARGET_ONLY_NOTE : 'No submissions yet — waiting on the first entry.'}</p>}
      >
        {/* Podium — one card per place; a tied place lists everyone who shares it. */}
        <div
          class={[
            'grid grid-cols-1 gap-2',
            {
              'sm:grid-cols-3': podiumGroups().length >= 3,
              'sm:grid-cols-2': podiumGroups().length === 2,
            },
          ]}
        >
          <For each={podiumGroups()}>
            {g => (
              <div
                class={[
                  'lb-podium',
                  {
                    'lb-podium-1': g.rank === 1,
                    'lb-podium-2': g.rank === 2,
                    'lb-podium-3': g.rank === 3,
                    'lb-podium-multi': g.rows.length > 1,
                  },
                ]}
              >
                <span class="lb-podium-rank" title={g.rows.length > 1 ? `${g.rows.length}-way tie for place ${g.rank}` : undefined}>{g.rank}</span>
                <div class="min-w-0 flex-1 space-y-1">
                  <For each={g.rows.slice(0, 4)}>
                    {row => (
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="text-sm font-semibold text-text-primary truncate lb-name-link flex-1" onClick={() => props.onPlayerClick(rowKey(row))}>
                          <FlagName text={row.name} />
                        </span>
                        <span class="text-[11px] text-text-muted tabular-nums flex items-center gap-1.5 shrink-0">
                          <UnverifiedMark row={row} />
                          <ScoreAsMark row={row} />
                          {fmtDist(row.distanceKm)}
                          <Show when={is5K(row.distanceKm, props.snapshot.fiveKMeters)}><FiveKBadge /></Show>
                        </span>
                        <Show when={showPoints()}>
                          <PointChip value={row.points} breakdown={breakdownFor(props.snapshot, r().index, rowKey(row), BOARD_SCORING)} />
                        </Show>
                      </div>
                    )}
                  </For>
                  <Show when={g.rows.length > 4}>
                    <div class="text-[10px] text-text-muted">+{g.rows.length - 4} more tied</div>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>

        {/* Quick facts + fold control */}
        <div class="flex flex-wrap items-center gap-2 mt-3 text-[11px] text-text-secondary">
          <span class="lb-chip">{r().rows.length} submission{r().rows.length === 1 ? '' : 's'}</span>
          <Show when={fiveKs() > 0}>
            <span class="lb-chip lb-chip-gold">{fiveKs()}× 5K</span>
          </Show>
          <button class="lb-chip lb-chip-btn ml-auto inline-flex items-center gap-1" onClick={() => props.onToggle()}>
            {props.expanded ? 'hide' : r().rows.length > EXPAND_LIMIT ? `top ${EXPAND_LIMIT}` : 'results'}
            <svg class={['lb-caret w-3 h-3', { 'lb-caret-open': props.expanded }]} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        {/* Gauntlet: the round's other half of the story — who it cut. */}
        <Show when={eliminated().length > 0}>
          <div class="flex flex-wrap items-center gap-1.5 mt-2.5">
            <SectionLabel class="lb-label-soft">{allPending() ? 'At risk' : 'Eliminated'}</SectionLabel>
            <For each={eliminated()}>
              {p => {
                // Only the rules' cut is provisional while the round runs; a
                // hand-picked exit is already decided, so it reads as out.
                const pending = () => provisional() && !p.settled;
                return (
                  <button
                    class={['lb-tag lb-tag-click', { 'lb-tag-risk': pending(), 'lb-tag-out': !pending() }]}
                    onClick={() => props.onPlayerClick(p.key)}
                    title="Open profile"
                  >
                    <FlagName text={p.name} />{p.distanceKm != null ? ` · ${fmtDist(p.distanceKm)}` : ' · no submission'}
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Unfolded: the round's top 25 */}
        <Show when={props.expanded}>
          <div class="lb-expand lb-expand-flush mt-3">
            <div class="space-y-0.5">
              <For each={top()}>
                {row => (
                  <div class="flex items-center gap-2.5 text-xs py-1 px-1.5 rounded-md">
                    <span
                      class={['lb-rank lb-rank-sm', { 'lb-rank-1': row.rank === 1, 'lb-rank-2': row.rank === 2, 'lb-rank-3': row.rank === 3 }]}
                    >{row.rank}</span>
                    <span class="flex-1 truncate text-text-secondary lb-name-link" onClick={() => props.onPlayerClick(rowKey(row))}><FlagName text={row.name} /></span>
                    <span class="w-8 shrink-0 flex justify-center">
                      <Show when={is5K(row.distanceKm, props.snapshot.fiveKMeters)}><FiveKBadge /></Show>
                    </span>
                    <span class="text-text-muted tabular-nums w-24 text-right shrink-0 inline-flex items-center justify-end gap-1"><UnverifiedMark row={row} /><ScoreAsMark row={row} />{fmtDist(row.distanceKm)}</span>
                    <Show when={showPoints()}>
                      <span class="w-16 shrink-0 flex justify-end"><PointChip value={row.points} breakdown={breakdownFor(props.snapshot, r().index, rowKey(row), BOARD_SCORING)} /></span>
                    </Show>
                  </div>
                )}
              </For>
            </div>
            <div class="flex items-center justify-between mt-2 pt-2 border-t border-white/5">
              <span class="text-[10px] text-text-muted">
                <Show when={r().rows.length > EXPAND_LIMIT}>showing {EXPAND_LIMIT} of {r().rows.length} · </Show>
              </span>
              <button class="lb-link lb-map-jump" onClick={() => props.onRoundClick(r().index)}>see the full round on the map →</button>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
