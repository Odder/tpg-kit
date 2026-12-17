import { createSignal, For, onSettled, Show } from 'solid-js';
import { CountryFlag } from '@tpg-kit/ui';
import { VirtualList } from '@tpg-kit/ui';
import { formatCoordinate, getDistance } from '@tpg-kit/geo';
import { formatDistance } from '@tpg-kit/shell/settings';
import { isPlaced, nameAt } from '@tpg-kit/import';
import { rowSpotKey } from '@tpg-kit/import';
import { rowSheetKey } from '@tpg-kit/import';
import { NEAREST_SHOWN, type DatasetEditor, type Filter } from './editor';
import { Icon, SECTION_LABEL } from './ui';

/** Search, problem filters, the last import's summary, and the virtualized point list. */
export function PointsBrowser(props: { ed: DatasetEditor; rowHeight: number; listClass?: string }) {
  const ed = props.ed;

  const chips = () => {
    const c = ed.counts();
    const dup = ed.dupes().members.size;
    const out: { id: Filter; label: string; n: number; warn?: boolean }[] = [{ id: 'all', label: 'All', n: c.rows }];
    if (ed.ds()?.roles.name != null && c.unnamed > 0) out.push({ id: 'unnamed', label: 'Unnamed', n: c.unnamed });
    if (c.noLocation > 0) out.push({ id: 'nolocation', label: 'No location', n: c.noLocation, warn: true });
    if (dup > 0) out.push({ id: 'duplicates', label: 'Duplicates', n: dup });
    if (ed.ds()?.link && c.untracked > 0) out.push({ id: 'untracked', label: 'Not in tracker', n: c.untracked });
    else if (ed.ds()?.sheet && c.untracked > 0) out.push({ id: 'untracked', label: 'Added by you', n: c.untracked });
    return out;
  };

  // A filter whose rows were all fixed/deleted falls back to All.
  const activeFilter = () => (chips().some((c) => c.id === ed.filter()) ? ed.filter() : 'all');

  // ── drag to reorder ──
  // Pointer events, not HTML5 drag-and-drop: they work for touch too, and the
  // list is virtualized, so the drop slot comes from the pointer's Y and the
  // row height — rows scrolled out of view don't exist to be dropped on.
  // The drag, for the rows that show it, and as it is now (`dragging`) for the pointer's own
  // handlers: a move and the release can come in one turn, before the signal shows the move.
  const [drag, showDrag] = createSignal<Drag | null>(null);
  let dragging: Drag | null = null;
  const setDrag = (next: Drag | null) => {
    dragging = next;
    showDrag(next);
  };
  let listEl: HTMLElement | null = null;
  let lastY = 0;
  let scrollFrame = 0;
  let stopDrag: (() => void) | null = null;
  onSettled(() => () => stopDrag?.());

  const slotAt = (clientY: number) => {
    if (!listEl) return 0;
    const y = clientY - listEl.getBoundingClientRect().top + listEl.scrollTop;
    return Math.max(0, Math.min(ed.view().length, Math.round(y / props.rowHeight)));
  };

  function startDrag(e: PointerEvent, id: number, viewIndex: number) {
    if (e.button !== 0 || !ed.canReorder()) return;
    e.preventDefault();
    e.stopPropagation();
    listEl = (e.currentTarget as HTMLElement).closest('[data-virtual-list]');
    lastY = e.clientY;
    setDrag({ id, from: viewIndex, slot: viewIndex });

    const move = (ev: PointerEvent) => {
      lastY = ev.clientY;
      if (dragging) setDrag({ ...dragging, slot: slotAt(ev.clientY) });
    };
    // Near the top or bottom edge, scroll — faster the closer the pointer gets.
    const edgeScroll = () => {
      if (listEl && dragging) {
        const box = listEl.getBoundingClientRect();
        const edge = 48;
        const dy = lastY < box.top + edge ? lastY - (box.top + edge) : lastY > box.bottom - edge ? lastY - (box.bottom - edge) : 0;
        if (dy) {
          listEl.scrollTop += Math.max(-24, Math.min(24, dy / 2));
          setDrag({ ...dragging, slot: slotAt(lastY) });
        }
      }
      scrollFrame = requestAnimationFrame(edgeScroll);
    };
    scrollFrame = requestAnimationFrame(edgeScroll);

    const end = (commit: boolean) => {
      const d = dragging;
      cleanup();
      if (!commit || !d) return;
      // slot k = "before row k"; past the row's own slot it lands one higher
      const to = d.slot > d.from ? d.slot - 1 : d.slot;
      const row = ed.view()[to];
      if (to !== d.from && row !== undefined) ed.reorderPoint(d.id, row);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        end(false);
      }
    };
    const cleanup = () => {
      cancelAnimationFrame(scrollFrame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      stopDrag = null;
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    stopDrag = cleanup;
  }

  const importNotice = () => {
    const imp = ed.lastImport();
    return imp && imp.datasetId === ed.ds()?.id && !ed.columnsOpen() ? imp : null;
  };

  return (
    <div class="flex flex-col min-h-0 flex-1">
      <div class="px-3 pb-2 space-y-2 shrink-0">
        <label class="flex items-center gap-2 bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-2 md:py-1.5 focus-within:border-accent-green/60">
          <Icon name="search" class="w-3.5 h-3.5 text-text-muted shrink-0" />
          <input
            class="flex-1 min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
            placeholder={`Search ${ed.counts().rows.toLocaleString('en-US')} points`}
            value={ed.query()}
            onInput={(e) => ed.setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                ed.setQuery('');
                e.currentTarget.blur();
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.currentTarget.blur();
                ed.stepSelection(1);
              }
            }}
            aria-label="Search points"
          />
          <Show when={ed.query()}>
            <button type="button" class="text-text-muted hover:text-text-primary" title="Clear search" onClick={() => ed.setQuery('')}>
              <Icon name="close" class="w-3.5 h-3.5" />
            </button>
          </Show>
        </label>
        <div class="flex flex-wrap gap-1.5">
          {/* The chips are made anew whenever a count changes: a chip is kept by its id, so its button stays (and the focus on it). */}
          <For each={chips()} keyed={(c) => c.id}>
            {(c) => (
              <button
                type="button"
                class={`text-[11px] px-2 py-1 md:py-0.5 rounded-full border transition-colors ${
                  activeFilter() === c().id
                    ? c().warn
                      ? 'bg-accent-orange/15 border-accent-orange/40 text-accent-orange'
                      : 'bg-accent-green/15 border-accent-green/40 text-accent-green'
                    : c().warn
                      ? 'border-accent-orange/30 text-accent-orange/90 hover:bg-accent-orange/10'
                      : 'border-white/10 text-text-secondary hover:bg-white/5'
                }`}
                onClick={() => ed.setFilter(activeFilter() === c().id && c().id !== 'all' ? 'all' : c().id)}
              >
                {c().label} <span class="font-mono text-[10px] opacity-80">{c().n.toLocaleString('en-US')}</span>
              </button>
            )}
          </For>
        </div>
        <Show when={importNotice()}>
          {(imp) => (
            <div
              class={`rounded-lg border px-2.5 py-2 text-xs ${
                imp().report.confidence === 'unsure' ? 'border-accent-orange/30 bg-accent-orange/5' : 'border-accent-green/25 bg-accent-green/5'
              }`}
            >
              <div class="text-text-secondary">
                <span class="text-text-primary">From {imp().filename}:</span> {imp().text}.
              </div>
              <div class="flex gap-3 mt-1">
                <button type="button" class="text-accent-green hover:underline" onClick={() => ed.setColumnsOpen(true)}>
                  Change columns
                </button>
                <button type="button" class="text-text-muted hover:text-text-primary" onClick={() => ed.setLastImport(null)}>
                  Looks right
                </button>
              </div>
            </div>
          )}
        </Show>
      </div>

      <div class="flex items-center px-3 pb-1 shrink-0">
        <span class={SECTION_LABEL}>
          <Show when={ed.searchCoord()} fallback={activeFilter() === 'all' && !ed.query() ? 'Points' : `${ed.view().length.toLocaleString('en-US')} shown`}>
            {(c) => (
              <>
                Nearest to {formatCoordinate(c().lat, c().lng, 4)}
                <Show when={ed.view().length >= NEAREST_SHOWN}> · closest {NEAREST_SHOWN}</Show>
              </>
            )}
          </Show>
        </span>
        <Show when={ed.bulk()}>
          {(b) => (
            <button
              type="button"
              class="ml-2 text-[11px] text-accent-red hover:underline"
              onClick={() => {
                ed.deletePoints(
                  b().ids,
                  b()
                    .label.replace(/^Delete these/, 'Deleted')
                    .replace(/^Remove/, 'Removed'),
                );
                ed.setFilter('all');
                ed.setQuery('');
              }}
            >
              {b().label}
            </button>
          )}
        </Show>
        <Show when={ed.ds()?.roles.name != null && activeFilter() !== 'duplicates' && !ed.searchCoord()}>
          <button
            type="button"
            class={`ml-auto ${SECTION_LABEL} hover:text-text-primary`}
            title="Change the order"
            onClick={() => ed.setSort(ed.sort() === 'file' ? 'name' : 'file')}
          >
            {ed.sort() === 'file' ? 'File order' : 'Name A–Z'}
          </button>
        </Show>
      </div>

      <Show
        when={ed.counts().rows > 0}
        fallback={
          <div class="px-4 py-6 text-sm text-text-secondary space-y-1.5">
            <p class="text-text-primary">No points yet.</p>
            <p>Right-click the map to add one, or paste a coordinate or a Google Maps link with Ctrl+V.</p>
          </div>
        }
      >
        <Show
          when={ed.view().length > 0}
          fallback={
            <div class="px-4 py-6 text-sm text-text-muted">
              {ed.searchCoord()
                ? 'No points with a location to measure from.'
                : ed.query()
                  ? `Nothing matches “${ed.query()}”.`
                  : 'Nothing left under this filter.'}
            </div>
          }
        >
          <VirtualList
            count={ed.view().length}
            rowHeight={props.rowHeight}
            class={`flex-1 min-h-0 px-1.5 pb-2 ${props.listClass ?? ''}`}
            scrollToIndex={ed.selectedViewIndex()}
            onRange={(start, end) => ed.requestPlaces(start, end)}
          >
            {(i) => <PointRow ed={ed} viewIndex={i} height={props.rowHeight} drag={drag()} onGrip={startDrag} />}
          </VirtualList>
        </Show>
      </Show>
    </div>
  );
}

interface Drag {
  id: number;
  /** View index the row started at. */
  from: number;
  /** Insertion slot under the pointer: k = before view row k. */
  slot: number;
}

function PointRow(props: {
  ed: DatasetEditor;
  viewIndex: number;
  height: number;
  drag: Drag | null;
  onGrip: (e: PointerEvent, id: number, viewIndex: number) => void;
}) {
  const ed = props.ed;
  const row = () => {
    ed.version();
    const w = ed.current();
    const r = ed.view()[props.viewIndex];
    if (!w || r === undefined) return null;
    const placed = isPlaced(w, r);
    return {
      id: w.ids[r],
      r,
      name: nameAt(w, r),
      placed,
      lat: w.lat[r],
      lng: w.lng[r],
      tracked: !!w.ds.link && !!rowSpotKey(w, r),
      fromSheet: !!w.ds.sheet && !!rowSheetKey(w, r),
    };
  };

  return (
    <Show when={row()}>
      {(p) => {
        const place = () => (p().placed ? ed.placeOf(p().lat, p().lng) : null);
        const selected = () => ed.selectedId() === p().id;
        const dragging = () => props.drag?.id === p().id;
        // A drop line where the row would land — none on the row's own two edges.
        const lineAt = () => {
          const d = props.drag;
          if (!d || d.slot === d.from || d.slot === d.from + 1) return null;
          if (d.slot === props.viewIndex) return 'top';
          if (d.slot === props.viewIndex + 1 && d.slot === ed.view().length) return 'bottom';
          return null;
        };
        return (
          <div
            class={`group/row relative w-full h-full flex items-center rounded-lg transition-colors ${
              selected() ? 'bg-accent-blue/15 ring-1 ring-inset ring-accent-blue/45' : props.drag ? '' : 'hover:bg-white/5'
            } ${dragging() ? 'opacity-40' : ''}`}
          >
            <Show when={lineAt()}>
              {(side) => (
                <span class={`pointer-events-none absolute left-1 right-1 h-0.5 rounded-full bg-accent-blue ${side() === 'top' ? '-top-px' : '-bottom-px'}`} />
              )}
            </Show>
            <Show when={ed.canReorder()}>
              <span
                class={`shrink-0 self-stretch flex items-center pl-1 -mr-1.5 touch-none select-none ${
                  props.drag ? 'cursor-grabbing' : 'cursor-grab'
                } ${dragging() ? 'text-text-secondary' : 'text-text-muted/40 md:text-transparent md:group-hover/row:text-text-muted'}`}
                title="Drag to reorder (or Alt+↑/↓)"
                onPointerDown={(e) => props.onGrip(e, p().id, props.viewIndex)}
              >
                <svg class="w-3 h-4" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
                  <circle cx="4" cy="3" r="1.25" />
                  <circle cx="8" cy="3" r="1.25" />
                  <circle cx="4" cy="8" r="1.25" />
                  <circle cx="8" cy="8" r="1.25" />
                  <circle cx="4" cy="13" r="1.25" />
                  <circle cx="8" cy="13" r="1.25" />
                </svg>
              </span>
            </Show>
            <button
              type="button"
              class="flex-1 min-w-0 h-full flex items-center gap-2.5 px-2 rounded-lg text-left"
              onClick={() => ed.select(p().id, { fly: true })}
              onDblClick={() => ed.select(p().id, { focusName: true })}
            >
              <span class="w-5 shrink-0 flex justify-center text-sm">
                <CountryFlag code={place()?.countryCode} />
              </span>
              <span class="flex-1 min-w-0">
                <span class={`block truncate ${p().name ? 'text-sm text-text-primary' : 'text-xs font-mono text-text-secondary'}`}>
                  {p().name || (p().placed ? formatCoordinate(p().lat, p().lng, 4) : `Row ${p().r + 1}`)}
                </span>
                <span class="block truncate text-[11px] text-text-muted">
                  <Show when={p().placed} fallback={<span class="text-accent-orange">No location</span>}>
                    <Show when={place()?.countryName}>{(country) => <>{country()} · </>}</Show>
                    <span class="font-mono">{formatCoordinate(p().lat, p().lng, 4)}</span>
                  </Show>
                </span>
              </span>
              <Show when={p().placed && ed.searchCoord()}>
                {(near) => (
                  <span class="shrink-0 text-[11px] font-mono text-text-secondary">{formatDistance(getDistance(near(), { lat: p().lat, lng: p().lng }))}</span>
                )}
              </Show>
              <Show when={p().tracked}>
                <span class="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-accent-cyan" title="This spot is in the tracker">
                  tracker
                </span>
              </Show>
              <Show when={p().fromSheet}>
                <span
                  class="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-accent-green"
                  title="From the Google Sheet — a cell you change here keeps your value"
                >
                  sheet
                </span>
              </Show>
            </button>
          </div>
        );
      }}
    </Show>
  );
}
