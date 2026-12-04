import { For, Show, createMemo } from 'solid-js';
import { R32_TEMPLATE, type SlotCandidate, type WCMatch } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import { type WCViewProps, Panel, PlayerLink, fmtPct, type WCNav } from './shared';

// Official dashboard numbering: the knockout starts at Match 103.
const ROUND_META = [
  { round: 'R32', label: 'Round of 32', firstMatch: 103 },
  { round: 'R16', label: 'Round of 16', firstMatch: 119 },
  { round: 'QF', label: 'Quarterfinals', firstMatch: 127 },
  { round: 'SF', label: 'Semifinals', firstMatch: 131 },
  { round: 'F', label: 'Final', firstMatch: 133 },
];

/** Probabilistic bracket: who's likely to stand in every knockout slot. */
export function BracketTab(props: WCViewProps) {
  const rounds = createMemo(() => props.odds()?.bracket ?? []);

  // Played knockout matches keyed by round + pairing, so finished bracket
  // boxes can show the real result instead of just a checkmark.
  const resultByPair = createMemo(() => {
    const map = new Map<string, WCMatch>();
    for (const m of props.data()?.matches ?? []) {
      if (m.round === 'Group' || m.s1 === null || m.s2 === null) continue;
      map.set(`${m.round}|${[m.p1, m.p2].sort().join('|')}`, m);
    }
    return map;
  });

  const champions = createMemo(() => {
    const o = props.odds();
    if (!o) return [];
    return [...o.players]
      .filter((p) => p.pChampion > 0)
      .sort((a, b) => b.pChampion - a.pChampion)
      .slice(0, 4)
      .map((p) => ({ name: p.name, p: p.pChampion }));
  });

  /** Static description of where a slot's occupant comes from. */
  const slotSource = (roundIdx: number, matchIdx: number, side: 0 | 1): string => {
    if (roundIdx === 0) {
      const slot = side === 0 ? R32_TEMPLATE[matchIdx].p1 : R32_TEMPLATE[matchIdx].p2;
      return slot.type === 'winner' ? `Winner Group ${slot.group}` : `2nd place #${slot.rank}`;
    }
    const feeder = ROUND_META[roundIdx - 1].firstMatch + matchIdx * 2 + side;
    return `Winner M${feeder}`;
  };

  return (
    <Panel
      title="Projected bracket"
      info="Each slot lists who's most likely to be standing there, from the tournament simulations. As real results lock in, slots collapse to actual names automatically — a checkmark means it's decided, and finished matches show each player's distance with the winner in green."
      headerRight={<span class="text-[10px] text-text-muted uppercase tracking-wider">% = chance of reaching that slot</span>}
    >
      <Show when={rounds().length > 0} fallback={<p class="text-sm text-text-muted">Waiting for the first forecast run…</p>}>
        <div class="overflow-x-auto pb-2">
          <div class="flex gap-4 min-w-[1280px] items-stretch">
            <For each={rounds()}>
              {(round, r) => (
                <div class="flex-1 flex flex-col">
                  <div class="text-[10px] font-bold uppercase tracking-wider text-text-muted text-center border-b border-white/10 pb-1.5 mb-2">
                    {ROUND_META[r()].label}
                  </div>
                  <div class="flex-1 flex flex-col justify-around gap-2">
                    <For each={round.matches}>
                      {(match, m) => {
                        const played = () => {
                          const a = match.p1[0];
                          const b = match.p2[0];
                          if (!a || !b || a.p < 0.9995 || b.p < 0.9995) return null;
                          const key = `${round.round}|${[a.name, b.name].sort().join('|')}`;
                          return resultByPair().get(key) ?? null;
                        };
                        const slotResult = (side: 0 | 1) => {
                          const res = played();
                          if (!res) return null;
                          const name = (side === 0 ? match.p1 : match.p2)[0].name;
                          const mine = name === res.p1 ? res.s1! : res.s2!;
                          const theirs = name === res.p1 ? res.s2! : res.s1!;
                          return { score: mine, won: mine < theirs };
                        };
                        return (
                          <div class="bg-bg-primary/60 border border-white/5 rounded-lg p-2">
                            <div class="text-[9px] text-text-muted font-semibold mb-1">Match {ROUND_META[r()].firstMatch + m()}</div>
                            <SlotBox candidates={match.p1} source={slotSource(r(), m(), 0)} nav={props.nav} result={slotResult(0)} />
                            <div class="border-t border-white/5 my-1.5" />
                            <SlotBox candidates={match.p2} source={slotSource(r(), m(), 1)} nav={props.nav} result={slotResult(1)} />
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              )}
            </For>

            {/* Champion */}
            <div class="w-44 flex flex-col">
              <div class="wc-display text-xs font-bold uppercase tracking-[0.2em] wc-gold-text text-center border-b border-white/10 pb-1.5 mb-2">Champion</div>
              <div class="flex-1 flex flex-col justify-center">
                <div class="wc-champion bg-gradient-to-br from-accent-yellow/15 to-accent-orange/5 border border-accent-yellow/40 rounded-lg p-3">
                  <div class="space-y-1.5">
                    <For each={champions()}>
                      {(c, i) => (
                        <div class="flex justify-between gap-2 text-xs">
                          <PlayerLink name={c.name} nav={props.nav} class={`truncate ${i() === 0 ? 'text-accent-yellow font-bold' : 'text-text-secondary'}`} />
                          <span class="font-mono tabular-nums text-text-primary">{fmtPct(c.p)}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </Panel>
  );
}

function SlotBox(props: {
  candidates: SlotCandidate[];
  source: string;
  nav: WCNav;
  /** The player's real distance once the match is played (won = advanced). */
  result?: { score: number; won: boolean } | null;
}) {
  const top = () => props.candidates.slice(0, 3);
  const locked = () => props.candidates.length > 0 && props.candidates[0].p >= 0.9995;
  const restP = () => props.candidates.slice(3).reduce((acc, c) => acc + c.p, 0);

  return (
    <div>
      <div class="text-[9px] text-text-muted truncate">{props.source}</div>
      <Show
        when={!locked()}
        fallback={
          <div class="flex items-center justify-between gap-2 text-xs">
            <Show when={props.candidates[0]}>
              <PlayerLink
                name={props.candidates[0].name}
                nav={props.nav}
                class={`truncate font-bold ${props.result && !props.result.won ? 'text-text-muted' : 'text-text-primary'}`}
              />
            </Show>
            <Show
              when={props.result}
              fallback={
                <svg class="w-3.5 h-3.5 text-accent-green shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                </svg>
              }
            >
              <span
                class={`shrink-0 font-mono tabular-nums text-[10px] ${props.result!.won ? 'text-accent-green font-semibold' : 'text-text-muted'}`}
                title="Distance to the target"
              >
                {formatDistance(props.result!.score)}
              </span>
            </Show>
          </div>
        }
      >
        <div class="space-y-0.5">
          <For each={top()}>
            {(c, i) => (
              <div class="flex justify-between gap-2 text-[11px] leading-tight">
                <PlayerLink name={c.name} nav={props.nav} class={`truncate ${i() === 0 ? 'text-text-primary font-semibold' : 'text-text-secondary'}`} />
                <span class="font-mono tabular-nums text-text-muted">{fmtPct(c.p, 0)}</span>
              </div>
            )}
          </For>
          <Show when={restP() > 0.005}>
            <div class="text-[9px] text-text-muted">
              +{props.candidates.length - 3} others · {fmtPct(restP(), 0)}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
