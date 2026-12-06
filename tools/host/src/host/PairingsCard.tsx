import { createMemo, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { competitionFormat, currentPairings, pairingProgress, viewedRound, teams, working } from '../stores/host';
import { isPairingMode } from '@tpg-kit/scoring';
import { formatCompetitors, nameMap } from '@tpg-kit/scoring';
import type { RoundMatch } from '@tpg-kit/scoring';
import { FlagName } from '@tpg-kit/ui';

/** This round's head-to-head matchups (pairing formats only). */
export function PairingsCard(props: { standalone?: boolean }) {
  const active = () => isPairingMode(competitionFormat().mode);

  const names = createMemo(() => {
    const teamMode = working.scoring.teamMode ?? 'individual';
    return nameMap(formatCompetitors(competitionFormat(), teams(), teamMode));
  });
  const nameOf = (k: string) => names().get(k) ?? k;

  // Show the viewed round's resolved matches, else the live round's pairings.
  const matches = createMemo<RoundMatch[]>(() => {
    const m = viewedRound()?.outcome?.matches;
    return m && m.length ? m : currentPairings();
  });

  const progress = pairingProgress;

  return (
    <Show when={active()}>
      <Card title="Matchups" collapsible storageKey="host_pairings" standalone={props.standalone}>
        <Show when={matches().length > 0} fallback={<div class="text-xs text-text-muted">This format has concluded — see the standings.</div>}>
          <div class="space-y-2">
            <Show when={progress()}>
              {(at) => (
                <div class="text-[11px] text-text-muted">
                  Round {at().current} of {at().total}
                </div>
              )}
            </Show>
            <div class="space-y-1">
              <For each={matches()}>
                {(m) => {
                  const resolved = () => !!m.winner;
                  const won = (k: string) => m.winner === k;
                  return (
                    <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-bg-tertiary/50 rounded-lg text-xs">
                      <span class="flex items-center gap-1.5 min-w-0">
                        <Show when={m.group}>
                          <span class="px-1 py-0.5 text-[9px] rounded bg-accent-blue/15 text-accent-blue flex-shrink-0">{m.group}</span>
                        </Show>
                        <Show
                          when={m.b !== null}
                          fallback={
                            <span class="text-text-secondary truncate">
                              <FlagName text={nameOf(m.a)} /> <span class="text-text-muted">— bye</span>
                            </span>
                          }
                        >
                          <span
                            class={`truncate ${resolved() ? (won(m.a) ? 'text-accent-green font-semibold' : 'text-text-muted line-through') : 'text-text-primary'}`}
                          >
                            <FlagName text={nameOf(m.a)} />
                          </span>
                          <span class="text-text-muted flex-shrink-0">vs</span>
                          <span
                            class={`truncate ${resolved() ? (won(m.b!) ? 'text-accent-green font-semibold' : 'text-text-muted line-through') : 'text-text-primary'}`}
                          >
                            <FlagName text={nameOf(m.b!)} />
                          </span>
                        </Show>
                      </span>
                      <Show when={resolved() && m.b !== null}>
                        <span class="text-[10px] text-text-muted flex-shrink-0">
                          {m.aPoints ?? 0}–{m.bPoints ?? 0}
                        </span>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>
      </Card>
    </Show>
  );
}
