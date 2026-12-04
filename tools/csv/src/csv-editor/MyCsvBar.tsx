import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { loadLiveLink } from '../live-link';
import type { DatasetEditor } from './editor';

/**
 * The bottom of the rail with the CSV workshop on: where this dataset stands
 * with My CSV. Live → say so. Arrived from My CSV and not live yet → one
 * button to publish it. Otherwise nothing: most datasets never go to My CSV.
 */
export function MyCsvBar(props: { ed: DatasetEditor; forMyCsv: boolean }) {
  const ed = props.ed;
  const navigate = useNavigate();
  // Re-checked when you come back to the tab (My CSV may have changed the link).
  const [check, setCheck] = createSignal(0);
  onMount(() => {
    const recheck = () => setCheck(n => n + 1);
    window.addEventListener('focus', recheck);
    onCleanup(() => window.removeEventListener('focus', recheck));
  });
  const ds = () => ed.ds();
  const live = () => {
    check();
    ed.index();
    const id = ds()?.id;
    return !!id && loadLiveLink()?.datasetId === id;
  };

  return (
    <Show when={ds()}>
      {d => (
        <Show
          when={live()}
          fallback={
            <Show when={props.forMyCsv}>
              <div class="px-3 py-2.5 border-t border-white/10 shrink-0 flex items-center gap-2 bg-accent-green/[0.06]">
                <div class="min-w-0 flex-1">
                  <div class="text-xs text-text-primary">Happy with the columns?</div>
                  <div class="text-[11px] text-text-muted truncate">The title column is what players see on each point.</div>
                </div>
                <button
                  type="button"
                  class="shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-green text-bg-primary hover:brightness-110"
                  onClick={() => {
                    ed.flushSaves();
                    navigate(`/csv/mine?dataset=${d().id}&publish=1`);
                  }}
                >
                  Publish to My CSV
                </button>
              </div>
            </Show>
          }
        >
          <div
            class="px-3 py-2 border-t border-white/10 shrink-0 flex items-center gap-2 text-xs"
            title="Edits here publish while My CSV is open"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-accent-green shrink-0" />
            <span class="text-text-secondary">
              Live on <a href="/csv/mine" class="text-accent-green hover:underline">My CSV</a>
            </span>
          </div>
        </Show>
      )}
    </Show>
  );
}
