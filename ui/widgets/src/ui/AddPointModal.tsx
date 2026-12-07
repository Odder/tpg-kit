import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { formatCoordinate, parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';

export interface AddPointModalProps {
  /** Preset coordinate to add (e.g. from a map click). Null when typing manually. */
  coordinate: Coordinate | null;
  /** When true, the modal opens in manual-entry mode and prompts for a typed coordinate. */
  manualEntry?: boolean;
  /** Called when user saves the point */
  onSave: (coordinate: Coordinate, description: string, listType?: 'A' | 'B') => void;
  /** Called when user cancels */
  onCancel: () => void;
  /** Whether to show list selection (for MidpointSingle) */
  showListSelection?: boolean;
  /** Name for List A */
  listAName?: string;
  /** Name for List B */
  listBName?: string;
}

export function AddPointModal(props: AddPointModalProps) {
  let coordRef: HTMLInputElement | undefined;
  let descRef: HTMLInputElement | undefined;

  // Modal is open when a coordinate is preset or we're in manual-entry mode
  const isOpen = createMemo(() => props.coordinate != null || !!props.manualEntry);

  // Manual entry shows an editable coordinate field
  const isManual = createMemo(() => props.coordinate == null);

  // One opening of the modal, and which field it starts in: new whenever it opens (or changes
  // between a preset and a typed coordinate while open).
  const opening = createMemo(() => (isOpen() ? { manual: isManual() } : null));

  // The form's state starts over with each opening.
  const [description, setDescription] = createSignal<string>(() => (opening(), ''));
  const [selectedList, setSelectedList] = createSignal<'A' | 'B'>(() => (opening(), 'A' as const));
  const [coordInput, setCoordInput] = createSignal<string>(() => (opening(), ''));
  const [coordError, setCoordError] = createSignal<boolean>(() => (opening(), false));

  // The coordinate that will be saved (preset, or parsed from the typed input)
  const resolvedCoordinate = createMemo<Coordinate | null>(() => {
    if (props.coordinate) return props.coordinate;
    const str = coordInput().trim();
    if (!str) return null;
    return parseCoordinate(str);
  });

  // Focus the right field when the modal opens
  createEffect(opening, (o) => {
    if (o) setTimeout(() => (o.manual ? coordRef : descRef)?.focus(), 50);
  });

  // Handle keyboard
  createEffect(isOpen, (open) => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onCancel();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSave();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  function handleSave() {
    const coord = resolvedCoordinate();
    if (!coord) {
      setCoordError(true);
      coordRef?.focus();
      return;
    }
    props.onSave(coord, description().trim(), props.showListSelection ? selectedList() : undefined);
  }

  return (
    <Show when={isOpen()}>
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        {/* Backdrop */}
        <div class="absolute inset-0 bg-black/50" onClick={() => props.onCancel()} />

        {/* Modal */}
        <div class="relative bg-bg-secondary border border-white/10 rounded-xl shadow-2xl w-80 max-w-[90vw]">
          {/* Header */}
          <div class="px-4 py-3 border-b border-white/10">
            <h3 class="text-sm font-semibold text-text-primary">Add Point</h3>
            <Show when={props.coordinate}>
              <p class="text-xs text-text-muted font-mono mt-1">{formatCoordinate(props.coordinate!.lat, props.coordinate!.lng, 6)}</p>
            </Show>
          </div>

          {/* Body */}
          <div class="px-4 py-4 space-y-4">
            {/* Coordinate input (manual entry) */}
            <Show when={isManual()}>
              <div class="space-y-2">
                <label class="text-xs text-text-secondary">Coordinates</label>
                <input
                  ref={coordRef}
                  type="text"
                  value={coordInput()}
                  onInput={(e) => {
                    setCoordInput(e.currentTarget.value);
                    if (coordError()) setCoordError(false);
                  }}
                  placeholder="40.7128, -74.0060 or paste from clipboard"
                  class={`w-full px-3 py-2 text-sm rounded-lg bg-bg-tertiary border text-text-primary placeholder-text-muted font-mono focus:outline-none ${
                    coordError() ? 'border-accent-red' : 'border-white/10 focus:border-accent-blue'
                  }`}
                />
                <Show when={coordError()}>
                  <p class="text-xs text-accent-red">Couldn't read that. Try "40.7128, -74.0060".</p>
                </Show>
              </div>
            </Show>

            {/* List selection */}
            <Show when={props.showListSelection}>
              <div class="space-y-2">
                <label class="text-xs text-text-secondary">Add to</label>
                <div class="flex gap-2">
                  <button
                    type="button"
                    class={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      selectedList() === 'A' ? 'bg-accent-blue text-white' : 'bg-bg-tertiary text-text-secondary hover:bg-bg-tertiary/80'
                    }`}
                    onClick={() => setSelectedList('A')}
                  >
                    {props.listAName || 'List A'}
                  </button>
                  <button
                    type="button"
                    class={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      selectedList() === 'B' ? 'bg-accent-purple text-white' : 'bg-bg-tertiary text-text-secondary hover:bg-bg-tertiary/80'
                    }`}
                    onClick={() => setSelectedList('B')}
                  >
                    {props.listBName || 'List B'}
                  </button>
                </div>
              </div>
            </Show>

            {/* Description input */}
            <div class="space-y-2">
              <label class="text-xs text-text-secondary">
                Description <span class="text-text-muted">(optional)</span>
              </label>
              <input
                ref={descRef}
                type="text"
                value={description()}
                onInput={(e) => setDescription(e.currentTarget.value)}
                placeholder="e.g., Home, Work, Favorite spot..."
                class="w-full px-3 py-2 text-sm rounded-lg bg-bg-tertiary border border-white/10 text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue"
              />
            </div>
          </div>

          {/* Footer */}
          <div class="px-4 py-3 border-t border-white/10 flex gap-2 justify-end">
            <button type="button" class="px-4 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors" onClick={() => props.onCancel()}>
              Cancel
            </button>
            <button
              type="button"
              class={`px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors ${
                props.showListSelection
                  ? selectedList() === 'A'
                    ? 'bg-accent-blue hover:bg-accent-blue/80'
                    : 'bg-accent-purple hover:bg-accent-purple/80'
                  : 'bg-accent-blue hover:bg-accent-blue/80'
              }`}
              onClick={handleSave}
            >
              Add Point
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}
