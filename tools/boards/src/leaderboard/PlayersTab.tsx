// Players — individual stats plus the World-Cup strength + coverage analysis
// (shared `field` analysis is computed once at the page level and passed in).

import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import type { LeaderboardSnapshot } from '@tpg-kit/board';
import { territoryFor, matchupsFor, strengthOf, poolBounds, type FieldState, type FieldStrength } from '@tpg-kit/board';
import { TerritoryMap, fmtStrength } from '@tpg-kit/widgets';
import { TERRITORY_GOLD } from '@tpg-kit/worldcup';
import { FlagName } from '@tpg-kit/ui';
import { SectionLabel, PointChip, StrengthBar, FiveKBadge, ScoreAsMark, UnverifiedMark } from './parts';
import { BreakdownTrigger } from './ScoreBreakdown';
import { breakdownFor, seasonBreakdown } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { PlayerCombobox, type ComboOption } from '@tpg-kit/widgets';
import { is5K, fmtPts, fieldStandings, isGauntlet, gauntletLive, survivalOf, playerHistory, type PlayerRoundLine } from '@tpg-kit/board';
import { fmtDist } from '../distances';

export function PlayersTab(props: { snapshot: LeaderboardSnapshot; field: Accessor<FieldState>; focusKey: Accessor<string | null>; onRoundClick: (index: number) => void }) {
  const st = createMemo(() => fieldStandings(props.snapshot));
  const rows = () => st()?.rows ?? [];
  // Players cut only in the in-progress round are in the hot seat, not out.
  const live = createMemo(() => { const s = st(); return s ? gauntletLive(props.snapshot, s) : null; });
  // The player on show: the one another tab asked for (its names link here), else the leader as the tab
  // opens. They stay on show as posts land and the lead changes, until another is picked here. If they
  // leave the board, the leader as it stands then takes over, and stays in turn.
  const [selected, setSelected] = createSignal<string>(shown => {
    const key = shown || props.focusKey();
    return (rows().find(r => r.key === key) ?? rows()[0])?.key ?? '';
  });
  const selectedRow = createMemo(() => rows().find(r => r.key === selected()) ?? rows()[0]);
  const nameByKey = createMemo(() => new Map(props.snapshot.competitors.map(c => [c.key, c.name])));

  const fs = (): FieldStrength | null => { const f = props.field(); return f.status === 'ready' ? f.fs : null; };
  const seedOf = (key: string) => fs()?.seedByKey.get(key);
  const strength = (key: string) => { const f = fs(); return f ? strengthOf(f, key) : undefined; };
  const territory = createMemo(() => { const f = fs(); return f ? territoryFor(f, selected()) : null; });
  const matchups = createMemo(() => { const f = fs(); return f ? matchupsFor(f, selected()) : null; });

  // When the pool is the competition's own draw area (not world land), zoom the
  // coverage map to the pool's bounding box — a Japan-only game shows Japan.
  const mapBounds = createMemo<[number, number, number, number] | null>(() => {
    const f = fs();
    return f ? poolBounds(f) : null;
  });

  const history = createMemo<PlayerRoundLine[]>(() => playerHistory(props.snapshot, selected()));

  const options = createMemo<ComboOption[]>(() => rows().map(r => {
    const seed = seedOf(r.key);
    const out = survivalOf(r, live()) === 'eliminated';
    const hint = [seed ? `#${seed}` : '', out ? '(out)' : ''].filter(Boolean).join(' ');
    return { key: r.key, label: r.name, ...(hint ? { hint } : {}) };
  }));

  const stats = createMemo(() => {
    const h = history();
    if (!h.length) return null;
    const dists = h.map(x => x.distanceKm);
    return { played: h.length, best: Math.min(...dists), avg: dists.reduce((a, b) => a + b, 0) / dists.length, wins: h.filter(x => x.rank === 1).length };
  });

  return (
    <div class="space-y-4 lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <Show when={selectedRow()}>
        {row => (
          <>
            {/* Header: picker + standing + strength */}
            <div class="lb-panel p-4 md:p-5">
              <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div class="min-w-0">
                  <SectionLabel class="mb-1.5">Player</SectionLabel>
                  <div class="w-80 max-w-full">
                    <PlayerCombobox options={options()} value={selected()} onChange={setSelected} ariaLabel="Select a player" />
                  </div>
                  <p class="lb-label mt-2">
                    Rank #{row().rank} of {rows().length}
                    <Show when={survivalOf(row(), live()) === 'eliminated'}>
                      <span class="text-accent-red"> · eliminated R{row().eliminatedRound}</span>
                    </Show>
                    <Show when={survivalOf(row(), live()) === 'at-risk'}>
                      <span class="text-accent-orange"> · in the hot seat</span>
                    </Show>
                    <Show when={survivalOf(row(), live()) === 'not-submitted'}>
                      <span> · yet to submit this round</span>
                    </Show>
                  </p>
                </div>
                {/* Gauntlet hides the points total (meaningless under elimination)
                    and leads with the player's closest round instead. */}
                <Show when={!isGauntlet(props.snapshot)} fallback={
                  <Show when={stats()}>
                    {sx => <div class="lb-bigtotal tabular-nums shrink-0">{fmtDist(sx().best)}<span class="lb-bigtotal-unit">closest</span></div>}
                  </Show>
                }>
                  <BreakdownTrigger data={seasonBreakdown(props.snapshot, row().key, BOARD_SCORING)} class="shrink-0">
                    <div class="lb-bigtotal tabular-nums">{fmtPts(row().total)}<span class="lb-bigtotal-unit">pts</span></div>
                  </BreakdownTrigger>
                </Show>
              </div>

              <Show when={stats()}>
                {sx => (
                  <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    <Show when={strength(selected()) !== undefined} fallback={<Metric label="Strength" value="—" />}>
                      <Metric label="Strength" value={fmtStrength(strength(selected())!)} />
                    </Show>
                    <Show when={seedOf(selected())} fallback={<Metric label="Power seed" value="—" />}>
                      {s => <Metric label="Power seed" value={`#${s()}`} />}
                    </Show>
                    <Metric label="Rounds" value={`${sx().played}`} />
                    <Metric label="Round wins" value={`${sx().wins}`} />
                    {/* Best dist. is the gauntlet hero already — don't repeat it here. */}
                    <Show when={!isGauntlet(props.snapshot)}>
                      <Metric label="Best dist." value={fmtDist(sx().best)} />
                    </Show>
                    <Metric label="Avg dist." value={fmtDist(sx().avg, 0)} />
                  </div>
                )}
              </Show>

              <Show when={strength(selected()) !== undefined}>
                <div class="mt-3">
                  <SectionLabel class="lb-label-soft mb-1.5">Strength · expected score for a single round vs the whole field</SectionLabel>
                  <StrengthBar value={strength(selected())!} showLabel />
                </div>
              </Show>
            </div>

            {/* Analysis status */}
            <Show when={props.field().status === 'loading'}>
              <div class="lb-panel px-4 py-2.5 flex items-center gap-2.5 text-xs text-text-secondary">
                <span class="animate-spin w-3.5 h-3.5 border-2 border-accent-blue border-t-transparent rounded-full shrink-0" />
                Rating players from their public coverage… <span class="text-text-muted truncate">{(props.field() as { phase: string }).phase}</span>
              </div>
            </Show>
            <Show when={props.field().status === 'empty'}>
              <div class="lb-panel px-4 py-2.5 text-xs text-text-muted">
                Coverage analysis unavailable — no public sheets matched these players (or no player source is loaded).
              </div>
            </Show>

            {/* Coverage territory — full width */}
            <Show when={territory()}>
              {t => (
                <div class="lb-panel p-4">
                  <div class="flex items-center justify-between mb-2.5 flex-wrap gap-2">
                    <SectionLabel>Coverage · where <FlagName text={row().name} /> wins</SectionLabel>
                    <div class="flex items-center gap-2 text-[9px] text-text-muted">
                      <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm" style={{ background: TERRITORY_GOLD }} />top 3</span>
                      <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-accent-green" />top 25%</span>
                      <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-accent-blue" />mid</span>
                      <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-accent-red" />btm</span>
                    </div>
                  </div>
                  <TerritoryMap seeds={() => fs()?.seeds ?? []} colors={() => t().colors} bounds={mapBounds} />
                  <p class="text-[10px] text-text-muted mt-2">
                    Beats the rest of the field on <span class="text-text-secondary tabular-nums">{Math.round(t().goldenShare * 100)}%</span> of {fs()?.poolSource === 'area' ? "this game's target area" : "the world's land"}.
                  </p>
                </div>
              )}
            </Show>

            {/* Round history + matchups */}
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div class="lb-panel p-4">
                <SectionLabel class="mb-2.5">Round history <span class="lb-label-soft lb-map-jump">· tap to view on map</span></SectionLabel>
                <div class="space-y-0.5">
                  {/* The lines are worked out anew for every snapshot and every player: a row is kept by its round. */}
                  <For each={history()} keyed={h => h.index}>
                    {h => (
                      <button class="lb-roundrow w-full flex items-center gap-2.5 text-sm py-1.5 px-1.5 -mx-0.5 rounded-lg text-left" onClick={() => props.onRoundClick(h().index)}>
                        <span class="lb-rank lb-rank-sm">{h().index}</span>
                        <span class="flex-1 truncate text-text-secondary">{h().name}</span>
                        <span class="text-[11px] text-text-muted">#{h().rank}/{h().fieldSize}</span>
                        <Show when={is5K(h().distanceKm, props.snapshot.fiveKMeters)}><FiveKBadge /></Show>
                        <span class="text-text-muted tabular-nums text-xs w-24 text-right inline-flex items-center justify-end gap-1"><UnverifiedMark row={h()} /><ScoreAsMark row={h()} />{fmtDist(h().distanceKm)}</span>
                        <Show when={!isGauntlet(props.snapshot) && !h().distanceOnly}><PointChip value={h().points} breakdown={breakdownFor(props.snapshot, h().index, selected(), BOARD_SCORING)} /></Show>
                        <svg class="w-3.5 h-3.5 text-text-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
                      </button>
                    )}
                  </For>
                  <Show when={!history().length}><p class="text-sm text-text-muted py-3 text-center">No submissions.</p></Show>
                </div>
              </div>

              <Show when={matchups()} fallback={<div class="lb-panel p-4 flex items-center justify-center text-xs text-text-muted">Coverage matchups appear once the analysis runs.</div>}>
                {mu => (
                  <div class="lb-panel p-4">
                    <SectionLabel class="mb-2.5">Coverage matchups</SectionLabel>
                    <div class="grid grid-cols-2 gap-3">
                      <Ladder title="Strongest vs" entries={mu().strongest} nameByKey={nameByKey()} tone="green" onPick={setSelected} />
                      <Ladder title="Weakest vs" entries={mu().weakest} nameByKey={nameByKey()} tone="red" onPick={setSelected} />
                    </div>
                  </div>
                )}
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}

function Ladder(props: { title: string; entries: { key: string; win: number }[]; nameByKey: Map<string, string>; tone: 'green' | 'red'; onPick: (key: string) => void }) {
  return (
    <div>
      <div class="lb-label lb-label-soft mb-1.5">{props.title}</div>
      <div class="space-y-1">
        <For each={props.entries}>
          {e => (
            <div class="flex items-center gap-2 text-xs">
              <span class="flex-1 truncate text-text-secondary lb-name-link" onClick={() => props.onPick(e.key)}><FlagName text={props.nameByKey.get(e.key) ?? e.key} /></span>
              <span class={['tabular-nums font-mono', { 'text-accent-green': props.tone === 'green', 'text-accent-red': props.tone === 'red' }]}>
                {Math.round(e.win * 100)}%
              </span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

function Metric(props: { label: string; value: string }) {
  return (
    <div class="lb-metric">
      <div class="lb-label lb-label-soft mb-1">{props.label}</div>
      <div class="text-lg font-bold text-text-primary tabular-nums leading-none">{props.value}</div>
    </div>
  );
}
