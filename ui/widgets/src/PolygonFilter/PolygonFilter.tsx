/**
 * PolygonFilter — a compact, expandable row that filters the datasets above
 * it (keep points inside/outside uploaded polygons).
 *
 * Renders as one line ("Polygon filter · inside 3 polygons · 214/1,204 pts")
 * that expands to the controls: GeoJSON/KML upload, an inline Google My Maps
 * URL field, the inside/outside toggle and clear. Designed to sit inside a
 * Datasets/Players/Teams card as a subordinate row — it modifies the data
 * above it, it isn't a data source itself.
 */
import { type Accessor, createSignal, For, Show } from 'solid-js';
import { isMyMapsUrl } from '@tpg-kit/browser/datasets';
import type { PolygonFilterState } from '@tpg-kit/map';

/**
 * The page's polygon filter, as its store exports it: @tpg-kit/map's
 * PolygonFilterState (what the Layers panel reads, D46), and the mode and the My Maps import.
 */
export interface PolygonFilterWidgetState extends PolygonFilterState {
  polygonFilterMode: Accessor<'inside' | 'outside'>;
  setPolygonFilterMode(mode: 'inside' | 'outside'): void;
  loadPolygonFilterFromMyMaps(url: string): Promise<void>;
}

export interface PolygonFilterProps {
  /** Kept for call-site compatibility — expansion state is ephemeral now. */
  storageKey?: string;
  totalPoints?: Accessor<number>;
  filteredPoints?: Accessor<number>;
  /** The page's polygon filter (was the polygon-filter store). */
  filter: PolygonFilterWidgetState;
}

export function PolygonFilter(props: PolygonFilterProps) {
  const {
    polygonFilterData,
    polygonFilterFileName,
    polygonFilterMode,
    setPolygonFilterMode,
    polygonFilterActive,
    polygonFilterLoading,
    promptPolygonFilterUpload,
    loadPolygonFilterFromMyMaps,
    clearPolygonFilter,
  } = props.filter;
  const [expanded, setExpanded] = createSignal(false);
  const [myMapsUrl, setMyMapsUrl] = createSignal('');
  const [myMapsError, setMyMapsError] = createSignal<string | null>(null);

  const polygonCount = () => polygonFilterData()?.features.length ?? 0;
  const filtering = () => polygonFilterActive() && !!polygonFilterData();
  const showCounts = () => filtering() && props.totalPoints && props.filteredPoints && props.totalPoints!() > 0;

  async function importMyMaps() {
    const url = myMapsUrl().trim();
    setMyMapsError(null);
    if (!isMyMapsUrl(url)) {
      setMyMapsError('Not a My Maps URL — expected google.com/maps/d/…');
      return;
    }
    try {
      await loadPolygonFilterFromMyMaps(url);
      setMyMapsUrl('');
    } catch (e) {
      console.error('[PolygonFilter] My Maps import failed:', e);
      setMyMapsError(e instanceof Error ? e.message : 'Import failed');
    }
  }

  return (
    // Quiet by default — a filter is a modifier, not a headline. The frame
    // only appears while the controls are open.
    <div class={`rounded-lg ${expanded() ? 'border border-white/5 bg-bg-tertiary/30' : ''}`}>
      <button type="button" class="w-full flex items-center gap-1.5 px-1 py-1 text-left group" onClick={() => setExpanded((v) => !v)}>
        <svg class={`w-3 h-3 flex-shrink-0 ${filtering() ? 'text-accent-green' : 'text-text-muted'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
          />
        </svg>
        <span class="text-[11px] text-text-muted group-hover:text-text-secondary transition-colors">Polygon filter</span>
        <span class="ml-auto text-[10px] text-text-muted flex items-center gap-1.5">
          <Show when={polygonFilterLoading()}>loading…</Show>
          <Show when={!polygonFilterLoading()}>
            <Show when={filtering()} fallback="off">
              <span class="text-accent-green">
                {polygonFilterMode() === 'inside' ? 'inside' : 'outside'} {polygonCount()} polygon{polygonCount() !== 1 ? 's' : ''}
              </span>
              <Show when={showCounts()}>
                <span>
                  · {props.filteredPoints!().toLocaleString('en-US')}/{props.totalPoints!().toLocaleString('en-US')} pts
                </span>
              </Show>
            </Show>
          </Show>
        </span>
        <svg
          class={`w-2.5 h-2.5 text-text-muted transition-transform flex-shrink-0 ${expanded() ? 'rotate-90' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </button>

      <Show when={expanded()}>
        <div class="px-2.5 pb-2.5 space-y-2 border-t border-white/5 pt-2">
          <div class="flex gap-1.5">
            <button
              type="button"
              class="flex-1 py-1.5 rounded-lg text-xs font-medium bg-bg-tertiary text-text-secondary hover:text-text-primary transition-colors"
              onClick={promptPolygonFilterUpload}
            >
              {polygonFilterData() ? 'Replace GeoJSON / KML' : 'Upload GeoJSON / KML'}
            </button>
            <Show when={polygonFilterData()}>
              <button
                type="button"
                class="px-2.5 py-1.5 rounded-lg text-xs text-text-muted hover:text-accent-red hover:bg-accent-red/10 transition-colors"
                onClick={clearPolygonFilter}
              >
                Clear
              </button>
            </Show>
          </div>
          <div class="flex gap-1.5">
            <input
              type="text"
              class="flex-1 min-w-0 px-2.5 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-green/50"
              placeholder="…or paste a Google My Maps URL"
              value={myMapsUrl()}
              onInput={(e) => setMyMapsUrl(e.currentTarget.value)}
              onKeyDown={(e) => e.key === 'Enter' && void importMyMaps()}
            />
            <button
              type="button"
              class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-accent-green/15 text-accent-green border border-accent-green/30 hover:bg-accent-green/25 transition-colors"
              onClick={() => void importMyMaps()}
            >
              Import
            </button>
          </div>
          <Show when={myMapsError()}>
            <p class="text-[11px] text-accent-red">{myMapsError()}</p>
          </Show>
          <Show when={polygonFilterData()}>
            <div class="text-[10px] text-text-muted truncate" title={polygonFilterFileName() ?? undefined}>
              {polygonFilterFileName()} · {polygonCount()} polygon{polygonCount() !== 1 ? 's' : ''}
            </div>
            <div class="flex rounded-lg bg-bg-tertiary p-0.5 gap-0.5">
              <For each={['inside', 'outside'] as const}>
                {(m) => (
                  <button
                    type="button"
                    class={`flex-1 text-xs px-2 py-1 rounded-md transition-all ${
                      polygonFilterMode() === m ? 'bg-accent-green/20 text-accent-green font-medium' : 'text-text-muted hover:text-text-secondary'
                    }`}
                    onClick={() => setPolygonFilterMode(m)}
                  >
                    Keep {m}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
