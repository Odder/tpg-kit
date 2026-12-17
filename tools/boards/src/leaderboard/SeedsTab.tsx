// Seeds — the format-aware power ranking, projected from each competitor's
// coverage. Standard projects total points under the competition's scoring
// curve; gauntlet projects the average finishing position from a survival
// simulation. (Strength, shown alongside, is a single round vs the field.)

import { type Accessor, createMemo, For, Show } from 'solid-js';
import type { LeaderboardSnapshot } from '@tpg-kit/board';
import { strengthOf, type FieldState, type FieldStrength } from '@tpg-kit/board';
import { fmtStrength } from '@tpg-kit/widgets';
import { FlagName } from '@tpg-kit/ui';
import { SectionLabel, StrengthBar } from './parts';
import { fieldStandings, gauntletLive, survivalOf, survivalLabel } from '@tpg-kit/board';

export function SeedsTab(props: { snapshot: LeaderboardSnapshot; field: Accessor<FieldState>; onPlayerClick: (key: string) => void }) {
  const f = () => props.field();
  const fs = (): FieldStrength | null => {
    const x = f();
    return x.status === 'ready' ? x.fs : null;
  };
  const nameByKey = createMemo(() => new Map(props.snapshot.competitors.map((c) => [c.key, c.name])));
  const rankByKey = createMemo(() => new Map((fieldStandings(props.snapshot)?.rows ?? []).map((r) => [r.key, r.rank])));

  const isGauntlet = () => fieldStandings(props.snapshot)?.kind === 'gauntlet';
  // Gauntlet has no meaningful running rank (ranks aren't locked until players
  // are cut) — show survival status in the trailing column instead.
  const statusByKey = createMemo(() => {
    const st = fieldStandings(props.snapshot);
    if (st?.kind !== 'gauntlet') return null;
    const lv = gauntletLive(props.snapshot, st);
    return new Map(st.rows.map((r) => [r.key, survivalOf(r, lv)] as const));
  });

  const ordered = createMemo(() => {
    const x = fs();
    if (!x) return [];
    return [...x.seedByKey.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([key, seed]) => ({
        key,
        seed,
        name: nameByKey().get(key) ?? key,
        strength: strengthOf(x, key) ?? 0,
        metric: x.seedMetric.get(key) ?? 0,
        rank: rankByKey().get(key),
      }));
  });
  const kind = () => fs()?.seedKind ?? 'points';
  const fmtMetric = (m: number) => (kind() === 'survival' ? m.toFixed(2) : `${Math.round(m).toLocaleString('en-US')} pts`);

  return (
    <div class="space-y-4 lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <div class="lb-panel p-4 md:p-5">
        <div class="flex items-center justify-between gap-3 mb-1">
          <SectionLabel>Power seeds</SectionLabel>
          <SectionLabel class="lb-label-soft">{kind() === 'survival' ? 'projected survival · gauntlet' : 'projected points · standard'}</SectionLabel>
        </div>
        <p class="text-xs text-text-muted mb-4 leading-relaxed">
          Each competitor's whole-competition projection from their map coverage, under this format's rules —
          {kind() === 'survival'
            ? ' their average finishing position across simulated gauntlets (lower is better).'
            : ' expected total points across the rounds.'}{' '}
          Strength is the single-round expectation behind it.
        </p>

        <Show when={f().status === 'loading'}>
          <div class="flex items-center gap-2.5 text-xs text-text-secondary py-6 justify-center">
            <span class="animate-spin w-3.5 h-3.5 border-2 border-accent-blue border-t-transparent rounded-full shrink-0" />
            Rating the field from public coverage… <span class="text-text-muted truncate">{(f() as { phase: string }).phase}</span>
          </div>
        </Show>
        <Show when={f().status === 'empty'}>
          <p class="text-sm text-text-muted py-6 text-center">Seeds unavailable — no public sheets matched these players (or no player source is loaded).</p>
        </Show>

        <Show when={ordered().length > 0}>
          <div class="grid grid-cols-[2rem_1fr_minmax(7rem,9rem)_5rem_4rem] items-center gap-3 px-1 pb-2 lb-label">
            <span>#</span>
            <span>Player</span>
            <span class="hidden sm:block">Strength</span>
            <span class="text-right">{kind() === 'survival' ? 'Finish' : 'Points'}</span>
            <span class="text-right">{isGauntlet() ? 'Status' : 'Now'}</span>
          </div>
          <div class="space-y-0.5">
            {/* The rows are worked out anew with the board (a post that lands on a live board): a row is kept by
                its player. */}
            <For each={ordered()} keyed={(r) => r.key}>
              {(row) => (
                <div class="grid grid-cols-[2rem_1fr_minmax(7rem,9rem)_5rem_4rem] items-center gap-3 px-1 py-1.5 rounded-lg hover:bg-white/[0.03]">
                  <span class={['lb-rank', { 'lb-rank-1': row().seed === 1, 'lb-rank-2': row().seed === 2, 'lb-rank-3': row().seed === 3 }]}>{row().seed}</span>
                  <span class="truncate text-sm font-medium text-text-primary lb-name-link" onClick={() => props.onPlayerClick(row().key)}>
                    <FlagName text={row().name} />
                  </span>
                  <div class="hidden sm:flex items-center gap-2">
                    <StrengthBar value={row().strength} />
                    <span class="text-[10px] text-text-muted tabular-nums w-7 text-right">{fmtStrength(row().strength)}</span>
                  </div>
                  <span class="text-right text-sm tabular-nums text-text-secondary">{fmtMetric(row().metric)}</span>
                  <span class="text-right text-xs tabular-nums">
                    <Show
                      when={statusByKey()}
                      fallback={
                        <Show when={row().rank} fallback={<span class="text-text-muted">—</span>}>
                          {(r) => <SeedDelta seed={row().seed} rank={r()} />}
                        </Show>
                      }
                    >
                      {(sb) => {
                        const s = () => sb().get(row().key) ?? 'safe';
                        return (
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
                        );
                      }}
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

/** Current standings rank, tinted by how it compares to the projected seed. */
function SeedDelta(props: { seed: number; rank: number }) {
  const diff = () => props.seed - props.rank; // positive = doing better than seeded
  return <span class={{ 'text-accent-green': diff() > 0, 'text-accent-red': diff() < 0, 'text-text-muted': diff() === 0 }}>#{props.rank}</span>;
}
