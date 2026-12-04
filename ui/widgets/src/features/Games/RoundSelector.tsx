import { For } from 'solid-js';
import { CountryFlag } from '@tpg-kit/ui';
import { flagCode } from '@tpg-kit/board';
import { isLiveRound } from '@tpg-kit/client';
import type { Round } from '@tpg-kit/board';

export type RoundSelection = number | 'all';

interface RoundSelectorProps {
  rounds: Round[];
  selected: RoundSelection;
  onSelect: (value: RoundSelection) => void;
}

const chipBase = 'shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all flex items-center gap-1.5';
const active = 'bg-accent-yellow/20 text-accent-yellow border-accent-yellow/40';
const idle = 'bg-white/[0.03] text-text-secondary border-white/10 hover:bg-white/[0.07] hover:text-text-primary';

/** Wrapping list of round chips, with an "All" (season aggregate) option. */
export function RoundSelector(props: RoundSelectorProps) {
  return (
    <div class="flex flex-wrap gap-1.5">
      <button type="button" onClick={() => props.onSelect('all')} class={`${chipBase} ${props.selected === 'all' ? active : idle}`}>
        All
      </button>
      <For each={props.rounds}>
        {(round) => (
          <button
            type="button"
            onClick={() => props.onSelect(round.number)}
            class={`${chipBase} ${props.selected === round.number ? active : idle}`}
            title={round.country ?? undefined}
          >
            <span>R{round.number}</span>
            <CountryFlag code={flagCode(round.country)} />
            {isLiveRound(round) && (
              <span class="relative flex h-1.5 w-1.5">
                <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-red opacity-75" />
                <span class="relative inline-flex rounded-full h-1.5 w-1.5 bg-accent-red" />
              </span>
            )}
          </button>
        )}
      </For>
    </div>
  );
}
