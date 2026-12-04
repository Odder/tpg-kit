import { For, Show } from 'solid-js';
import { Avatar } from './Avatar';
import { Stat } from './GameCard';

interface PreGamePanelProps {
  /** Everyone on the roster — competitor key (stable id) + display name. */
  roster: { key: string; name: string }[];
}

/** How many faces fit before we start counting the rest. */
const FACES = 6;

/**
 * The strip a board shows before it has played anything. A leader, a round count
 * and standings would all be inventions at this point, so the card shows the one
 * thing that does exist yet: who has signed up. Same footprint as the 3-stat
 * strip, so a "Soon" card still sits level with its live neighbours.
 */
export function PreGamePanel(props: PreGamePanelProps) {
  const faces = () => props.roster.slice(0, FACES);
  const extra = () => Math.max(0, props.roster.length - FACES);

  return (
    <div class="flex items-center gap-3 py-3 px-3.5 rounded-xl bg-white/[0.03] border border-white/5">
      <Show
        when={props.roster.length > 0}
        fallback={
          <div class="flex-1 text-center">
            <div class="text-sm font-semibold text-text-primary">Signups are open</div>
            <div class="text-[10px] uppercase tracking-wide text-text-muted mt-1">Nobody signed up yet</div>
          </div>
        }
      >
        <Stat value={props.roster.length} label="Signed up" />
        <div class="w-px h-8 bg-white/10 shrink-0" />
        <div class="flex items-center min-w-0 flex-1">
          <For each={faces()}>{(c) => <Avatar name={c.name} id={c.key} size={24} class="-ml-1.5 first:ml-0" />}</For>
          <Show when={extra() > 0}>
            <span class="ml-2 text-[11px] text-text-muted tabular-nums">+{extra()}</span>
          </Show>
        </div>
      </Show>
    </div>
  );
}
