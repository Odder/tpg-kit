/**
 * "Add a point" — type (or paste) a coordinate instead of hunting for it with a
 * right-click. Opens on P, from the map's context menu, and from "Add a point
 * to…" when the roster is too long to list in the menu (that one arrives with
 * the clicked spot filled in).
 *
 * The input goes through the shared coordinate parser, so decimal, DMS and
 * Google Maps / OpenStreetMap links all work; the line under it shows where
 * the point will land before you commit.
 */
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { FlagText } from '@tpg-kit/ui';
import { formatCoordinate, parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate, Point } from '@tpg-kit/geo';

export interface AddPointDestination {
  id: string;
  label: string;
  color: string;
}

/** Past this many, destinations get a filter box and a scrolling list. */
const MAX_CHIPS = 6;

const INPUT = 'w-full bg-bg-tertiary border rounded-lg px-2.5 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none';

export function AddPointDialog(props: {
  /** The right-clicked spot, or null to start from an empty field. */
  initial: Coordinate | null;
  destinations: AddPointDestination[];
  /** Where the last point went — preselected so P → paste → Enter is the whole flow. */
  lastDestination: string | null;
  locate: (c: Coordinate) => string | undefined;
  prefetch: (c: Coordinate[]) => void;
  onAdd: (destinationId: string, point: Point) => void;
  onClose: () => void;
}) {
  const [text, setText] = createSignal(() => (props.initial ? formatCoordinate(props.initial.lat, props.initial.lng, 6) : ''));
  const [name, setName] = createSignal('');
  const [filter, setFilter] = createSignal('');

  const coord = createMemo(() => (text().trim() ? parseCoordinate(text()) : null));
  const failed = () => text().trim() !== '' && !coord();
  // maps.app.goo.gl / goo.gl/maps only redirect to the real link — there's no
  // coordinate in them to read, and the browser can't follow them for us.
  const shortLink = () => /(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/\w/i.test(text()) && !coord();

  createEffect(coord, (c) => {
    if (c) props.prefetch([c]);
  });

  const many = () => props.destinations.length > MAX_CHIPS;
  const shown = createMemo(() => {
    const q = filter().trim().toLowerCase();
    return q ? props.destinations.filter((d) => d.label.toLowerCase().includes(q)) : props.destinations;
  });
  // The choice starts on where the last point went (else the first), and a click sets it. Filtering
  // past the chosen one moves the choice to the first match.
  const [picked, setPicked] = createSignal<string | null>((chosen) => {
    const list = shown();
    const current = chosen === undefined ? (props.destinations.find((d) => d.id === props.lastDestination)?.id ?? props.destinations[0]?.id ?? null) : chosen;
    return list.length && !list.some((d) => d.id === current) ? list[0].id : current;
  });
  const destination = () => props.destinations.find((d) => d.id === picked()) ?? null;

  const canAdd = () => coord() !== null && destination() !== null && (!many() || shown().length > 0);

  /** Add to the chosen destination, or to `to`: the one a double click has just picked (the signal shows it only at the next flush). */
  function add(to?: string) {
    const c = coord();
    const d = to === undefined ? destination() : (props.destinations.find((x) => x.id === to) ?? null);
    if (!c || !d || !canAdd()) return;
    const description = name().trim();
    props.onAdd(d.id, { lat: c.lat, lng: c.lng, ...(description ? { description } : {}) });
  }

  const onEnter = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      add();
    }
  };

  return (
    <Modal isOpen={true} onClose={props.onClose} title="Add a point" size="sm">
      <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-4">
        <div class="space-y-1.5">
          <input
            type="text"
            class={`${INPUT} font-mono ${failed() ? 'border-accent-red/60' : 'border-white/10 focus:border-accent-blue/50'}`}
            placeholder="48.8584, 2.2945 — or a Google Maps link"
            value={text()}
            ref={(el) =>
              queueMicrotask(() => {
                el.focus();
                el.select();
              })
            }
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={onEnter}
            spellcheck="false"
            autocomplete="off"
          />
          <div class="min-h-[1.25rem] text-xs">
            <Show
              when={coord()}
              fallback={
                <Show when={failed()} fallback={<span class="text-text-muted">Decimal, degrees-minutes-seconds, or a Google Maps / OpenStreetMap link.</span>}>
                  <span class="text-accent-red">
                    <Show when={shortLink()} fallback={<>I can't find a coordinate in that.</>}>
                      Short links don't carry the coordinate — open it, then copy the full link from the address bar.
                    </Show>
                  </span>
                </Show>
              }
            >
              {(c) => (
                <span class="flex items-center gap-1.5 min-w-0">
                  <span class="w-1.5 h-1.5 rounded-full bg-accent-green shrink-0" />
                  <Show when={props.locate(c())}>
                    {(loc) => (
                      <span class="truncate text-text-secondary">
                        <FlagText text={loc()} />
                      </span>
                    )}
                  </Show>
                  <span class="font-mono text-text-muted shrink-0">{formatCoordinate(c().lat, c().lng, 5)}</span>
                </span>
              )}
            </Show>
          </div>
        </div>

        <input
          type="text"
          class={`${INPUT} border-white/10 focus:border-accent-blue/50`}
          placeholder="Name (optional)"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          onKeyDown={onEnter}
          autocomplete="off"
        />

        <Show
          when={props.destinations.length > 1}
          fallback={
            <Show when={destination()}>
              {(d) => (
                <p class="text-xs text-text-muted flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full shrink-0" style={{ background: d().color }} />
                  Goes to <span class="text-text-secondary">{d().label}</span>
                </p>
              )}
            </Show>
          }
        >
          <div class="space-y-1.5">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Add to</div>
            <Show when={many()}>
              <input
                type="text"
                class={`${INPUT} border-white/10 focus:border-accent-blue/50`}
                placeholder="Find a player or team member…"
                value={filter()}
                onInput={(e) => setFilter(e.currentTarget.value)}
                onKeyDown={onEnter}
                autocomplete="off"
              />
            </Show>
            <div class={many() ? 'max-h-[30vh] overflow-y-auto -mx-1 px-1 space-y-0.5' : 'flex flex-wrap gap-1.5'}>
              {/* A chip is a destination's, kept by its id: the page hands new objects for the same
                  players whenever its roster changes. */}
              <For each={shown()} keyed={(d) => d.id}>
                {(d) => (
                  <button
                    type="button"
                    class={`flex items-center gap-1.5 text-left text-sm transition-colors min-w-0 ${
                      many() ? 'w-full px-2.5 py-1.5 rounded-lg' : 'px-2.5 py-1.5 rounded-full border'
                    } ${
                      picked() === d().id
                        ? `text-text-primary bg-white/10 ${many() ? '' : 'border-white/25'}`
                        : `text-text-secondary hover:text-text-primary hover:bg-white/5 ${many() ? '' : 'border-white/10'}`
                    }`}
                    onClick={() => setPicked(d().id)}
                    onDblClick={() => {
                      setPicked(d().id);
                      add(d().id);
                    }}
                  >
                    <span class="w-2 h-2 rounded-full shrink-0" style={{ background: d().color }} />
                    <span class="truncate">{d().label}</span>
                  </button>
                )}
              </For>
              <Show when={many() && shown().length === 0}>
                <p class="px-2.5 py-2 text-xs text-text-muted">No one matches “{filter().trim()}”.</p>
              </Show>
            </div>
          </div>
        </Show>

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="text-xs px-3 py-2 md:py-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors mr-auto"
            onClick={() => props.onClose()}
          >
            Cancel
          </button>
          <button
            type="button"
            class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-accent-blue/20 text-accent-blue hover:bg-accent-blue/30 transition-colors disabled:opacity-40 disabled:pointer-events-none"
            disabled={!canAdd()}
            onClick={() => add()}
          >
            Add point
          </button>
        </div>
      </div>
    </Modal>
  );
}
