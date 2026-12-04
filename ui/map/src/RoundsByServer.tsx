import { createMemo, createSignal, For, Show } from 'solid-js';
import type { PointOccurrence } from '@tpg-kit/import';
import { groupRoundsByServer } from '@tpg-kit/import';

/**
 * A point's rounds, grouped per server, one round a line — the one way rounds
 * are listed, in the map's context menu and the CSV editor alike. With
 * `limit`, the first rounds show (filling groups in order, so Official TPG
 * leads) and the rest wait behind "View all".
 */
export function RoundsByServer(props: { occurrences: PointOccurrence[]; limit?: number }) {
  const groups = createMemo(() => groupRoundsByServer(props.occurrences));
  const total = () => props.occurrences.length;
  const [expanded, setExpanded] = createSignal(false);
  const capped = () => props.limit !== undefined && !expanded() && total() > props.limit;

  const visible = () => {
    if (!capped()) return groups();
    let budget = props.limit!;
    const out: ReturnType<typeof groups> = [];
    for (const g of groups()) {
      if (budget <= 0) break;
      const rounds = g.rounds.slice(0, budget);
      budget -= rounds.length;
      out.push({ ...g, rounds });
    }
    return out;
  };

  return (
    <div class="space-y-1">
      <For each={visible()}>
        {(group) => (
          <div class="space-y-px">
            <Show when={!group.headless}>
              <div class="flex items-center gap-1.5 text-[11px] py-px">
                <span class={`flex-shrink-0 w-1.5 h-1.5 rounded-full ${group.isOfficial ? 'bg-accent-green' : 'bg-accent-blue'}`} />
                <span class="text-text-secondary font-medium truncate">{group.label}</span>
              </div>
            </Show>
            <For each={group.rounds}>
              {(text) => (
                <div class="flex items-center gap-1.5 text-[11px] py-px pl-3.5">
                  <span class="text-text-muted truncate min-w-0" title={text}>
                    {text}
                  </span>
                </div>
              )}
            </For>
          </div>
        )}
      </For>
      <Show when={capped()}>
        <button
          type="button"
          class="text-[11px] text-accent-blue hover:text-accent-blue/80 transition-colors pl-3.5 py-0.5"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
        >
          View all ({total()})
        </button>
      </Show>
    </div>
  );
}
