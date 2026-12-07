// The bracket itself.
//
// Eighty players over seven rounds is far too wide to read as one wall, so it's
// broken the way a big bracket always is: four quarters, then the final four.
// Each slot shows what's actually known — the two names when a match is set
// (with the odds for it), the likeliest occupants when it isn't.

import { type Accessor, createEffect, createMemo, For, Show } from 'solid-js';
import type { Bracket, Forecast, TMatch } from '@tpg-kit/bracket';
import { knownEntrants } from '@tpg-kit/bracket';
import { Panel, PlayerName, SlotCandidates, fmtPct, type TTNav, type TTViewProps } from './shared';

interface BracketTabProps extends TTViewProps {
  highlight: Accessor<number | null>;
  setHighlight: (index: number | null) => void;
}

export function BracketTab(props: BracketTabProps) {
  const quarterEls: (HTMLElement | undefined)[] = [];

  /** Every match on the highlighted player's route, so the boxes can light up. */
  const pathMatches = createMemo(() => {
    const b = props.bracket();
    const idx = props.highlight();
    if (!b || idx === null) return new Set<number>();
    const p = b.participants[idx];
    return new Set(p ? (b.pathOf.get(p.id) ?? []) : []);
  });

  const champions = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    if (!b || !f) return [];
    return b.participants
      .map((_, i) => ({ index: i, p: f.champion[i] }))
      .filter((c) => c.p > 0)
      .sort((a, z) => z.p - a.p)
      .slice(0, 6);
  });

  const decided = createMemo(() => {
    const c = champions();
    return c.length === 1 || (c.length > 0 && c[0].p > 0.9995);
  });

  // Tracing a player is useless if you then have to hunt for their quarter —
  // bring it on screen.
  createEffect(
    () => {
      const b = props.bracket();
      const idx = props.highlight();
      if (!b || idx === null) return -1;
      const pid = b.participants[idx]?.id;
      return b.quadrants.findIndex((q) => q.participants.some((p) => p.id === pid));
    },
    (quarter) => {
      if (quarter < 0) return;
      queueMicrotask(() => quarterEls[quarter]?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    },
  );

  return (
    <div class="space-y-4">
      <Show
        when={props.bracket() && props.forecast()}
        fallback={
          <Panel>
            <p class="text-sm text-text-muted">Working out the bracket…</p>
          </Panel>
        }
      >
        {/* Final four + the trophy */}
        <Panel
          title={decided() ? 'How it ended' : 'The last eight'}
          delay={0}
          info="Quarterfinals through the final. A name here is only certain once the match feeding it has actually been played — until then these are the players most likely to be standing in each slot. The quarterfinals show up again at the end of each quarter below, where they're what that section is playing for."
          headerRight={
            <div class="flex items-center gap-2">
              <select
                class="bg-bg-primary border border-white/10 rounded-lg px-2 py-1 text-[11px] text-text-secondary
                       focus:outline-none focus:border-accent-blue/50 max-w-[190px]"
                value={props.highlight() ?? ''}
                onChange={(e) => props.setHighlight(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}
              >
                <option value="">Trace a player's route…</option>
                {/* An option is kept by its player: the bracket read again is new objects for the same players. */}
                <For each={props.bracket()!.participants} keyed={(p) => p.id}>
                  {(p, i) => (
                    <option value={i()}>
                      {p().seed}. {p().name}
                    </option>
                  )}
                </For>
              </select>
            </div>
          }
        >
          <div class="flex flex-wrap items-stretch gap-4">
            <div class="flex gap-4 flex-1 min-w-[420px]">
              <For each={finalStageColumns(props.bracket()!)}>
                {(col) => (
                  <div class="tt-col flex-1 flex flex-col">
                    <ColumnHeader label={col.label} />
                    <div class="flex-1 flex flex-col justify-around gap-2">
                      <For each={col.matches}>
                        {(m) => (
                          <MatchBox
                            match={m}
                            bracket={props.bracket()!}
                            forecast={props.forecast()!}
                            winProb={props.winProb()}
                            nav={props.nav}
                            onPath={pathMatches().has(m.id)}
                            final={m.round === props.bracket()!.finalRound}
                          />
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <div class="w-52 flex flex-col">
              <ColumnHeader label={decided() ? 'Champion' : 'Title odds'} gold />
              <div class="flex-1 flex flex-col justify-center">
                <div class="tt-crown bg-gradient-to-br from-accent-yellow/15 to-accent-orange/5 border border-accent-yellow/40 rounded-lg p-3 space-y-1.5">
                  <For each={champions()} keyed={(c) => c.index}>
                    {(c, i) => (
                      <div class="flex justify-between gap-2 text-xs">
                        <PlayerName
                          bracket={props.bracket()!}
                          index={c().index}
                          nav={props.nav}
                          class={i() === 0 ? 'tt-gold-text font-bold' : 'text-text-secondary'}
                        />
                        <span class="font-mono tabular-nums text-text-primary shrink-0">{fmtPct(c().p)}</span>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </div>
        </Panel>

        {/* The four quarters */}
        <For each={props.bracket()!.quadrants}>
          {(q, qi) => {
            const share = createMemo(() => {
              const f = props.forecast()!;
              const b = props.bracket()!;
              return q.participants.reduce((acc, p) => acc + f.champion[b.indexById.get(p.id)!], 0);
            });
            return (
              <div
                ref={(el) => (quarterEls[qi()] = el)}
                class="wc-panel wc-reveal bg-bg-secondary border border-white/10 rounded-xl overflow-hidden scroll-mt-4"
                style={{ '--wc-delay': `${80 + qi() * 60}ms` }}
              >
                <div class="w-full flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/5 bg-white/[0.04]">
                  <h3 class="wc-panel-title text-text-primary flex items-center min-w-0">
                    <span class="wc-tick" />
                    <span class="truncate">{q.name}</span>
                    <Show when={props.me() && q.participants.some((p) => p.id === props.me()!.participant.id)}>
                      <span class="ml-2 text-[10px] font-normal normal-case tracking-normal text-accent-blue">you're in here</span>
                    </Show>
                  </h3>
                  <div class="flex items-center gap-3 text-[10px] text-text-muted shrink-0">
                    <span>{q.participants.length} players</span>
                    <span
                      class="text-text-secondary font-mono"
                      title="Combined title odds still alive in this quarter. Before a ball is kicked an even draw sits at 25% each; by the end one quarter holds all of it."
                    >
                      {share() > 0 ? fmtPct(share()) : '0%'} of the trophy
                    </span>
                  </div>
                </div>
                <div class="p-4 overflow-x-auto">
                  <div class="flex gap-3 min-w-[900px] items-stretch">
                    <For each={q.rounds}>
                      {(round) => (
                        <div class="tt-col flex-1 flex flex-col min-w-[150px]">
                          <ColumnHeader label={props.bracket()!.rounds.find((r) => r.round === round.round)?.label ?? `Round ${round.round}`} />
                          <div class="flex-1 flex flex-col justify-around gap-1.5">
                            <For each={round.matches}>
                              {(m) => (
                                <MatchBox
                                  match={m}
                                  bracket={props.bracket()!}
                                  forecast={props.forecast()!}
                                  winProb={props.winProb()}
                                  nav={props.nav}
                                  onPath={pathMatches().has(m.id)}
                                />
                              )}
                            </For>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </div>
            );
          }}
        </For>
      </Show>
    </div>
  );
}

function ColumnHeader(props: { label: string; gold?: boolean }) {
  return (
    <div
      class={`text-[10px] font-bold uppercase tracking-wider text-center border-b border-white/10 pb-1.5 mb-2 ${
        props.gold ? 'tt-display tt-gold-text tracking-[0.2em]' : 'text-text-muted'
      }`}
    >
      {props.label}
    </div>
  );
}

/**
 * Quarterfinals through the final, as columns. The quarters appear here *and*
 * at the end of their own section — deliberately: this block is the whole
 * endgame in one view, and each section needs to show what it's playing for.
 */
function finalStageColumns(bracket: Bracket): { label: string; matches: TMatch[] }[] {
  const from = Math.max(bracket.rounds[0].round, bracket.finalRound - 2);
  return bracket.rounds.filter((r) => r.round >= from).map((r) => ({ label: r.label, matches: r.matches }));
}

function MatchBox(props: { match: TMatch; bracket: Bracket; forecast: Forecast; winProb: Float64Array | null; nav: TTNav; onPath: boolean; final?: boolean }) {
  const sides = () => props.forecast.arrive.get(props.match.id);

  const candidates = (side: 0 | 1) => {
    const vec = sides()?.[side];
    if (!vec) return [];
    const out: { index: number; p: number }[] = [];
    for (let i = 0; i < vec.length; i++) if (vec[i] > 0.004) out.push({ index: i, p: vec[i] });
    return out.sort((a, b) => b.p - a.p);
  };

  const certain = (side: 0 | 1) => {
    const c = candidates(side);
    return c.length === 1 && c[0].p > 0.9995 ? c[0].index : null;
  };

  /** Both players known: show the odds for the match rather than for the slot. */
  const matchOdds = createMemo(() => {
    const a = certain(0);
    const b = certain(1);
    const w = props.winProb;
    if (a === null || b === null || !w) return null;
    const n = props.bracket.participants.length;
    return [w[a * n + b], w[b * n + a]] as [number, number];
  });

  const winnerIndex = () => (props.match.winnerId !== null ? (props.bracket.indexById.get(props.match.winnerId) ?? null) : null);

  const ready = () => {
    if (props.match.state === 'complete') return false;
    const [a, b] = knownEntrants(props.bracket, props.match);
    return a !== null && b !== null;
  };

  return (
    <div
      class={[
        'tt-box p-1.5 cursor-pointer',
        {
          'tt-box-done': props.match.state === 'complete',
          'tt-box-open': ready(),
          'tt-box-path': props.onPath,
          'tt-box-final': props.final,
        },
      ]}
      onClick={() => props.nav.toMatch(props.match.id)}
      title="Open in Matches"
    >
      <div class="flex items-center justify-between text-[9px] text-text-muted mb-1 leading-none">
        <span class="font-semibold">{props.match.label}</span>
        <Show when={ready()}>
          <span class="text-accent-green">ready</span>
        </Show>
      </div>
      <Side
        match={props.match}
        bracket={props.bracket}
        nav={props.nav}
        certain={certain(0)}
        candidates={candidates(0)}
        odds={matchOdds()?.[0] ?? null}
        winnerIndex={winnerIndex()}
      />
      <div class="border-t border-white/5 my-1" />
      <Side
        match={props.match}
        bracket={props.bracket}
        nav={props.nav}
        certain={certain(1)}
        candidates={candidates(1)}
        odds={matchOdds()?.[1] ?? null}
        winnerIndex={winnerIndex()}
      />
    </div>
  );
}

function Side(props: {
  match: TMatch;
  bracket: Bracket;
  nav: TTNav;
  certain: number | null;
  candidates: { index: number; p: number }[];
  odds: number | null;
  winnerIndex: number | null;
}) {
  const lost = () => props.match.state === 'complete' && props.winnerIndex !== null && props.certain !== null && props.certain !== props.winnerIndex;

  return (
    <Show
      when={props.certain !== null}
      fallback={
        <Show when={props.candidates.length > 0} fallback={<div class="text-[10px] text-text-muted px-1">bye</div>}>
          <SlotCandidates bracket={props.bracket} candidates={props.candidates} nav={props.nav} />
        </Show>
      }
    >
      <div
        class="tt-oddsbar flex items-center justify-between gap-2 text-[11px] px-1 rounded"
        style={{ '--tt-p': `${Math.min(100, (props.odds ?? 0) * 100)}%` }}
        title={
          props.odds === null
            ? undefined
            : props.match.state === 'complete'
              ? `The model gave them ${(props.odds * 100).toFixed(0)}% going in`
              : `${(props.odds * 100).toFixed(0)}% to win this match`
        }
      >
        <PlayerName
          bracket={props.bracket}
          index={props.certain!}
          nav={props.nav}
          class={
            lost()
              ? 'text-text-muted line-through decoration-white/25'
              : props.match.state === 'complete'
                ? 'text-accent-green font-semibold'
                : 'text-text-primary font-medium'
          }
        />
        <Show when={props.odds !== null && props.match.state !== 'complete'}>
          <span class="font-mono tabular-nums text-text-muted shrink-0">{(props.odds! * 100).toFixed(0)}%</span>
        </Show>
      </div>
    </Show>
  );
}
