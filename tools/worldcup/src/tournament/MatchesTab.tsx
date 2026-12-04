// Every match in the tournament, in one filterable table.
//
// A match is in one of three states and each wants a different number: played
// matches want the result and how likely it was, matches with both players
// known want the odds and what they'd do to the title race, and everything
// else wants its most likely occupants.

import { For, Show, createMemo, createSignal } from 'solid-js';
import type { Accessor } from 'solid-js';
import type { TMatch } from '@tpg-kit/bracket';
import { knownEntrants } from '@tpg-kit/bracket';
import { Panel, PlayerName, SlotCandidates, Badge, NoDataIcon, fmtPct, fmtPP, COLOR_A, COLOR_B, type TTViewProps } from './shared';

interface MatchesTabProps extends TTViewProps {
  focusMatch: Accessor<number | null>;
  setFocusMatch: (id: number | null) => void;
}

type Filter = 'all' | 'ready' | 'played' | 'later';

interface Row {
  match: TMatch;
  roundLabel: string;
  /** Certain entrant per side, or null while it's still being decided. */
  known: [number | null, number | null];
  candidates: [{ index: number; p: number }[], { index: number; p: number }[]];
  /** Odds for this match, once both players are known. */
  odds: [number, number] | null;
  swing: number | null;
  winnerIndex: number | null;
  winnerProb: number | null;
  state: Filter;
}

export function MatchesTab(props: MatchesTabProps) {
  const [filter, setFilter] = createSignal<Filter>('all');
  const [round, setRound] = createSignal<number | 'all'>('all');
  const [query, setQuery] = createSignal('');

  const rows = createMemo<Row[]>(() => {
    const b = props.bracket();
    const f = props.forecast();
    const w = props.winProb();
    if (!b || !f || !w) return [];
    const n = b.participants.length;
    const swingByMatch = new Map(props.leverage().map((l) => [l.matchId, l.swing]));

    return b.rounds.flatMap((info) =>
      info.matches.map((match) => {
        const sides = f.arrive.get(match.id);
        const candidates = ([0, 1] as const).map((side) => {
          const vec = sides?.[side];
          if (!vec) return [];
          const out: { index: number; p: number }[] = [];
          for (let i = 0; i < n; i++) if (vec[i] > 0.004) out.push({ index: i, p: vec[i] });
          return out.sort((x, y) => y.p - x.p);
        }) as Row['candidates'];

        const known = candidates.map((c) => (c.length === 1 && c[0].p > 0.9995 ? c[0].index : null)) as [number | null, number | null];

        const odds = known[0] !== null && known[1] !== null ? ([w[known[0] * n + known[1]], w[known[1] * n + known[0]]] as [number, number]) : null;

        const winnerIndex = match.winnerId !== null ? (b.indexById.get(match.winnerId) ?? null) : null;
        const loserIndex = winnerIndex !== null ? (known[0] === winnerIndex ? known[1] : known[0]) : null;

        const [ea, eb] = knownEntrants(b, match);
        const state: Filter = match.state === 'complete' ? 'played' : ea !== null && eb !== null ? 'ready' : 'later';

        return {
          match,
          roundLabel: info.shortLabel,
          known,
          candidates,
          odds,
          swing: swingByMatch.get(match.id) ?? null,
          winnerIndex,
          winnerProb: winnerIndex !== null && loserIndex !== null ? w[winnerIndex * n + loserIndex] : null,
          state,
        };
      }),
    );
  });

  const filtered = createMemo(() => {
    const b = props.bracket();
    const q = query().trim().toLowerCase();
    const f = filter();
    const r = round();
    return rows().filter((row) => {
      if (f !== 'all' && row.state !== f) return false;
      if (r !== 'all' && row.match.round !== r) return false;
      if (!q) return true;
      const names = [...row.candidates[0], ...row.candidates[1]].map((c) => b?.participants[c.index].name.toLowerCase() ?? '').join(' ');
      return names.includes(q) || row.match.label.toLowerCase() === q;
    });
  });

  const counts = createMemo(() => {
    const all = rows();
    return {
      all: all.length,
      played: all.filter((r) => r.state === 'played').length,
      ready: all.filter((r) => r.state === 'ready').length,
      later: all.filter((r) => r.state === 'later').length,
    };
  });

  const filterButton = (id: Filter, label: string, count: number) => (
    <button
      class={`px-2.5 py-1 rounded-lg text-[11px] transition-colors ${
        filter() === id ? 'bg-accent-blue/25 text-text-primary' : 'text-text-muted hover:text-text-secondary hover:bg-white/5'
      }`}
      onClick={() => setFilter(id)}
    >
      {label} <span class="font-mono">{count}</span>
    </button>
  );

  return (
    <div class="space-y-4">
      <Panel
        title="All matches"
        delay={0}
        info="Percentages next to two known players are the odds for that match, over every possible target on land. Where the players aren't known yet, the names are whoever is most likely to end up in the slot. Click any row to open the matchup."
        headerRight={
          <div class="flex flex-wrap items-center gap-1.5">
            {filterButton('all', 'All', counts().all)}
            {filterButton('ready', 'Ready', counts().ready)}
            {filterButton('played', 'Played', counts().played)}
            {filterButton('later', 'Later', counts().later)}
          </div>
        }
      >
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <select
            class="bg-bg-primary border border-white/10 rounded-lg px-2 py-1.5 text-xs text-text-secondary
                   focus:outline-none focus:border-accent-blue/50"
            value={String(round())}
            onChange={(e) => setRound(e.currentTarget.value === 'all' ? 'all' : Number(e.currentTarget.value))}
          >
            <option value="all">Every round</option>
            <For each={props.bracket()?.rounds ?? []}>{(r) => <option value={r.round}>{r.label}</option>}</For>
          </select>
          <input
            type="text"
            placeholder="Find a player or a match code…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            class="flex-1 min-w-[180px] bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs
                   text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
          />
          <Show when={props.focusMatch() !== null}>
            <button class="text-[11px] text-text-muted hover:text-text-primary underline" onClick={() => props.setFocusMatch(null)}>
              clear highlight
            </button>
          </Show>
        </div>

        <Show when={filtered().length > 0} fallback={<p class="text-sm text-text-muted">Nothing matches that.</p>}>
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse">
              <thead>
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-1.5 px-2 text-left w-12">Match</th>
                  <th class="py-1.5 px-2 text-left w-16">Round</th>
                  <th class="py-1.5 px-2 text-right">Top side</th>
                  <th class="py-1.5 px-2 text-center w-28">Odds</th>
                  <th class="py-1.5 px-2 text-left">Bottom side</th>
                  <th class="py-1.5 px-2 text-right w-20" title="How much the result moves the title race">
                    Swing
                  </th>
                  <th class="py-1.5 px-2 text-left w-32">Result</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                <For each={filtered()}>
                  {(row) => (
                    <tr
                      class="hover:bg-white/[0.03] transition-colors cursor-pointer"
                      classList={{ 'bg-accent-blue/10': props.focusMatch() === row.match.id }}
                      onClick={() => props.nav.toMatch(row.match.id)}
                      title="Open the matchup"
                    >
                      <td class="py-1.5 px-2 font-mono text-text-muted">{row.match.label}</td>
                      <td class="py-1.5 px-2 text-text-muted">{row.roundLabel}</td>
                      <td class="py-1.5 px-2 text-right">
                        <SideCell row={row} side={0} {...props} />
                      </td>
                      <td class="py-1.5 px-2">
                        <Show when={row.odds} fallback={<div class="text-center text-[10px] text-text-muted">—</div>}>
                          <div class="flex items-center gap-1.5">
                            <span class="font-mono tabular-nums text-[10px] text-text-secondary w-8 text-right">{(row.odds![0] * 100).toFixed(0)}</span>
                            <div class="flex-1 flex h-1.5 rounded-full overflow-hidden bg-bg-tertiary">
                              <div style={{ width: `${row.odds![0] * 100}%`, background: COLOR_A }} />
                              <div style={{ width: `${row.odds![1] * 100}%`, background: COLOR_B }} />
                            </div>
                            <span class="font-mono tabular-nums text-[10px] text-text-secondary w-8">{(row.odds![1] * 100).toFixed(0)}</span>
                          </div>
                        </Show>
                      </td>
                      <td class="py-1.5 px-2">
                        <SideCell row={row} side={1} {...props} />
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">{row.swing !== null ? fmtPP(row.swing) : '—'}</td>
                      <td class="py-1.5 px-2">
                        <Show
                          when={row.winnerIndex !== null}
                          fallback={<span class="text-[10px] text-text-muted">{row.state === 'ready' ? 'ready to play' : 'waiting'}</span>}
                        >
                          <div class="flex items-center gap-1.5">
                            <PlayerName bracket={props.bracket()!} index={row.winnerIndex!} nav={props.nav} seed={false} class="text-accent-green truncate" />
                            <Show when={row.winnerProb !== null}>
                              <span title="What the model gave the winner going in" class="shrink-0">
                                <Badge color={row.winnerProb! >= 0.6 ? 'green' : row.winnerProb! >= 0.4 ? 'yellow' : 'red'}>{fmtPct(row.winnerProb!)}</Badge>
                              </span>
                            </Show>
                          </div>
                        </Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </Panel>
    </div>
  );
}

function SideCell(props: { row: Row; side: 0 | 1 } & TTViewProps) {
  const known = () => props.row.known[props.side];
  return (
    <Show
      when={known() !== null}
      fallback={
        <Show when={props.row.candidates[props.side].length > 0} fallback={<span class="text-[10px] text-text-muted">bye</span>}>
          <div class={props.side === 0 ? 'flex justify-end' : ''}>
            <div class="max-w-[150px] w-full">
              <SlotCandidates bracket={props.bracket()} candidates={props.row.candidates[props.side]} nav={props.nav} limit={1} />
            </div>
          </div>
        </Show>
      }
    >
      <div class={`flex items-center gap-1 ${props.side === 0 ? 'justify-end' : ''}`}>
        <Show when={props.side === 1 && !props.hasData()[known()!]}>
          <span title="No tracker coverage — the model has to score them as losing everything">
            <NoDataIcon class="w-3 h-3 text-accent-red inline-block shrink-0" />
          </span>
        </Show>
        <PlayerName
          bracket={props.bracket()}
          index={known()!}
          nav={props.nav}
          class={props.row.winnerIndex !== null && props.row.winnerIndex !== known() ? 'text-text-muted' : 'text-text-primary'}
        />
        <Show when={props.side === 0 && !props.hasData()[known()!]}>
          <span title="No tracker coverage — the model has to score them as losing everything">
            <NoDataIcon class="w-3 h-3 text-accent-red inline-block shrink-0" />
          </span>
        </Show>
      </div>
    </Show>
  );
}
