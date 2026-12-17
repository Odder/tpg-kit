// Table — every submission of the competition in one players × rounds matrix.
// Podium finishes and 5Ks are colour-coded, the player and total columns stay
// pinned while the rounds scroll horizontally, and the whole thing can take
// over the screen for competitions with many rounds.

import { Portal } from '@solidjs/web';
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { isTargetOnly, rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from '@tpg-kit/board';
import { FlagName } from '@tpg-kit/ui';
import { SectionLabel, UnverifiedMark } from './parts';
import { BreakdownTrigger } from './ScoreBreakdown';
import { breakdownFor, seasonBreakdown } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { isDistanceOnly } from '@tpg-kit/board';
import { fmtPts, is5K, fieldStandings, isGauntlet, gauntletLive, survivalOf } from '@tpg-kit/board';
import { fiveKLabel } from '@tpg-kit/scoring';
import { describeScoreAs } from '@tpg-kit/scoring';
import { fmtDist } from '../distances';
import { distanceUnit } from '@tpg-kit/shell/settings';

type Metric = 'pts' | 'dist' | 'rank';

export function TableTab(props: { snapshot: LeaderboardSnapshot; onPlayerClick: (key: string) => void; onRoundClick: (index: number) => void }) {
  const gauntlet = createMemo(() => isGauntlet(props.snapshot));
  const st = createMemo(() => fieldStandings(props.snapshot));
  // A round still in progress has only a provisional cut: those players are at
  // risk, not out, until the host closes it (the host's own picks excepted).
  const live = createMemo(() => {
    const s = st();
    return s ? gauntletLive(props.snapshot, s) : null;
  });
  // Points are meaningless under elimination, so a gauntlet leads with distance.
  const [metric, setMetric] = createSignal<Metric>(() => (gauntlet() ? 'dist' : 'pts'));
  const [fullscreen, setFullscreen] = createSignal(false);
  // Hovered round column (index into snapshot.rounds) — lights the whole
  // column so the crosshair with the row hover pins a cell visually.
  const [hoverCol, setHoverCol] = createSignal(-1);

  // Esc leaves fullscreen — the affordance everyone reaches for.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setFullscreen(false);
  };
  onSettled(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A round the board only has the target of has nothing for this table: a
  // column of "—" would say nobody had submitted.
  const rounds = createMemo(() => props.snapshot.rounds.filter((r) => !isTargetOnly(r)));
  // One key→row map per round, so the matrix fills in O(players × rounds).
  const byRound = createMemo(() => rounds().map((r) => new Map(r.rows.map((row) => [rowKey(row), row]))));

  const metrics = createMemo<{ id: Metric; label: string }[]>(() => [
    ...(gauntlet() ? [] : [{ id: 'pts' as Metric, label: 'Points' }]),
    { id: 'dist' as Metric, label: 'Distance' },
    { id: 'rank' as Metric, label: 'Rank' },
  ]);

  const cellValue = (row: SnapshotRow, round: SnapshotRound): string => {
    switch (metric()) {
      case 'pts':
        return isDistanceOnly(round) ? '—' : fmtPts(row.points);
      case 'dist':
        return fmtDist(row.distanceKm);
      case 'rank':
        return `#${row.rank}`;
    }
  };

  const table = () => (
    <div class={['lb-panel p-4', { 'lb-table-fs': fullscreen() }]}>
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <SectionLabel>
          Full results
          <span class="lb-label-soft">
            · {st()?.rows.length ?? 0} players × {rounds().length} rounds
          </span>
        </SectionLabel>
        <div class="flex items-center gap-2">
          <div class="flex items-center gap-1">
            <For each={metrics()}>
              {(m) => (
                <button class={['lb-seg', { 'lb-seg-on': metric() === m.id }]} onClick={() => setMetric(m.id)}>
                  {m.label}
                </button>
              )}
            </For>
          </div>
          <button
            class="lb-seg inline-flex items-center gap-1.5"
            onClick={() => setFullscreen((f) => !f)}
            title={fullscreen() ? 'Exit fullscreen (Esc)' : 'Fill the screen'}
          >
            <Show
              when={fullscreen()}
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
            {fullscreen() ? 'close' : 'fullscreen'}
          </button>
        </div>
      </div>

      <div class="lb-table-scroll" onMouseLeave={() => setHoverCol(-1)}>
        <table class="lb-table">
          <thead>
            <tr>
              <th class="lb-tcol-name">Player</th>
              <th class="lb-tcol-total">{gauntlet() ? 'Status' : 'Total'}</th>
              <For each={rounds()}>
                {(r, ri) => (
                  <th class={{ 'lb-col-hover': hoverCol() === ri() }} onMouseEnter={() => setHoverCol(ri())}>
                    <button
                      class="lb-th-round"
                      onClick={() => props.onRoundClick(r.index)}
                      title={`${r.name ?? `Round ${r.index}`}${r.targets[0]?.location ? ` · ${r.targets[0].location}` : ''} — view on map`}
                    >
                      R{r.index}
                      <Show when={r.live}>
                        <span class="lb-live lb-live-sm ml-1" />
                      </Show>
                    </button>
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={st()?.rows ?? []}>
              {(player) => {
                const status = () => survivalOf(player, live());
                const isOut = () => gauntlet() && status() === 'eliminated';
                return (
                  <tr class={{ 'lb-tr-out': isOut() }}>
                    {/* The name is clipped on phones to leave room for rounds, so
                        carry the whole thing in the tooltip. */}
                    <td class="lb-tcol-name" onMouseEnter={() => setHoverCol(-1)} title={player.name}>
                      <span class="lb-name-link truncate" onClick={() => props.onPlayerClick(player.key)}>
                        <FlagName text={player.name} />
                      </span>
                    </td>
                    <td class="lb-tcol-total tabular-nums" onMouseEnter={() => setHoverCol(-1)}>
                      <Show
                        when={!gauntlet()}
                        fallback={
                          isOut() ? (
                            <span class="lb-t-out">out R{player.eliminatedRound}</span>
                          ) : status() === 'at-risk' ? (
                            <span class="lb-t-risk">at risk</span>
                          ) : (
                            <span class="lb-t-in">in</span>
                          )
                        }
                      >
                        <BreakdownTrigger data={seasonBreakdown(props.snapshot, player.key, BOARD_SCORING)}>{fmtPts(player.total)}</BreakdownTrigger>
                      </Show>
                    </td>
                    <For each={rounds()}>
                      {(r, ri) => {
                        const cell = () => byRound()[ri()]?.get(player.key);
                        // Rounds after a gauntlet cut are structurally empty for
                        // that player — different from merely skipping a round.
                        // (eliminatedRound is the round's number, not its position.)
                        const out = () => isOut() && r.index > player.eliminatedRound!;
                        return (
                          <td
                            class={[
                              'tabular-nums',
                              {
                                'lb-tcell-5k': !!cell() && is5K(cell()!.distanceKm, props.snapshot.fiveKMeters),
                                'lb-tcell-p1': cell()?.rank === 1,
                                'lb-tcell-p2': cell()?.rank === 2,
                                'lb-tcell-p3': cell()?.rank === 3,
                                'lb-col-hover': hoverCol() === ri(),
                              },
                            ]}
                            onMouseEnter={() => setHoverCol(ri())}
                            title={
                              cell() && !(metric() === 'pts' && breakdownFor(props.snapshot, r.index, player.key, BOARD_SCORING))
                                ? `${player.name} — ${r.name ?? `Round ${r.index}`}: #${cell()!.rank} of ${r.rows.length} · ${fmtDist(cell()!.distanceKm)}${gauntlet() ? '' : ` · ${fmtPts(cell()!.points)} pts`}${is5K(cell()!.distanceKm, props.snapshot.fiveKMeters) ? ' · 5K!' : ''}${cell()!.scoreAs ? ` · ${describeScoreAs(cell()!, cell()!.scoreAs?.tiedWith ?? [])}` : ''}${cell()!.unverified ? ' · not yet verified' : ''}`
                                : undefined
                            }
                          >
                            <Show when={cell()} fallback={<span class="lb-t-miss">{out() ? '·' : '—'}</span>}>
                              {(c) => (
                                <span class="inline-flex items-center gap-1">
                                  <BreakdownTrigger data={metric() === 'pts' ? breakdownFor(props.snapshot, r.index, player.key, BOARD_SCORING) : null}>
                                    {cellValue(c(), r)}
                                  </BreakdownTrigger>
                                  <UnverifiedMark row={c()} />
                                  <Show when={is5K(c().distanceKm, props.snapshot.fiveKMeters)}>
                                    <span class="lb-t-5kdot" />
                                  </Show>
                                </span>
                              )}
                            </Show>
                          </td>
                        );
                      }}
                    </For>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>

      <div class="flex flex-wrap items-center gap-3 mt-2.5 text-[10px] text-text-muted">
        <span class="flex items-center gap-1">
          <span class="lb-t-swatch lb-tcell-p1" />
          1st
        </span>
        <span class="flex items-center gap-1">
          <span class="lb-t-swatch lb-tcell-p2" />
          2nd
        </span>
        <span class="flex items-center gap-1">
          <span class="lb-t-swatch lb-tcell-p3" />
          3rd
        </span>
        <span class="flex items-center gap-1">
          <span class="lb-t-swatch lb-tcell-5k" />
          5K (within {fiveKLabel(props.snapshot.fiveKMeters, distanceUnit())})
        </span>
        <span>— no submission{gauntlet() ? ' · dot = already out' : ''}</span>
      </div>
    </div>
  );

  return (
    <div class="lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <Show
        when={st()}
        fallback={
          <div class="lb-panel p-4 py-10 text-center text-sm text-text-muted">
            <p class="text-text-secondary mb-1">{props.snapshot.format.label}</p>
            <p>This format's results table is coming soon.</p>
          </div>
        }
      >
        {/* Fullscreen goes through a Portal: the tab's entrance animation leaves
            a transform on the ancestor, which would otherwise become the
            containing block for position:fixed and clip the takeover. */}
        <Show when={fullscreen()} fallback={table()}>
          <Portal>{table()}</Portal>
        </Show>
      </Show>
    </div>
  );
}
