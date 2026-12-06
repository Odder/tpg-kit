import { createMemo, createSignal, Show } from 'solid-js';
import { formatCoordinate } from '@tpg-kit/geo';
import { coordinatesIn } from '@tpg-kit/import';
import type { DatasetEditor } from './editor';
import { Icon, Kbd } from './ui';

/**
 * Add a point by typing or pasting a coordinate — the replacement for the old
 * editor's "P" modal. P focuses it; Enter adds and moves straight on to naming.
 */
export function AddPointBar(props: { ed: DatasetEditor; showShortcut?: boolean }) {
  const ed = props.ed;
  const [text, setText] = createSignal('');
  const [error, setError] = createSignal(false);

  const parsed = createMemo(() => coordinatesIn(text()));

  /** Enter: what the field holds, read from the field (the keystroke before it may not have flushed). */
  function submit(input: HTMLInputElement) {
    const coords = coordinatesIn(input.value);
    if (coords.length === 0) {
      if (input.value.trim()) {
        setError(true);
        setTimeout(() => setError(false), 1800);
      }
      return;
    }
    // emptied by hand as well: a signal set back to what it last showed rewrites nothing
    input.value = '';
    setText('');
    input.blur();
    ed.addPoints(coords, { fly: true });
  }

  return (
    <div class="space-y-1">
      <label
        class={`flex items-center gap-2 bg-bg-tertiary border rounded-lg px-2.5 py-2 md:py-1.5 transition-colors ${
          error() ? 'border-accent-red/60' : 'border-white/10 focus-within:border-accent-green/60'
        }`}
      >
        <Icon name="plus" class="w-3.5 h-3.5 text-text-muted shrink-0" />
        <input
          ref={ed.addField.ref()}
          class="flex-1 min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
          placeholder="Add a point: paste coordinates or a Maps link"
          value={text()}
          aria-label="Add a point from coordinates"
          onInput={(e) => {
            setText(e.currentTarget.value);
            setError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit(e.currentTarget);
            if (e.key === 'Escape') {
              setText('');
              e.currentTarget.blur();
            }
          }}
        />
        <Show
          when={parsed().length > 0}
          fallback={
            <Show when={props.showShortcut && !text()}>
              <Kbd>P</Kbd>
            </Show>
          }
        >
          <span class="text-[11px] text-accent-green shrink-0 font-mono">
            {parsed().length === 1 ? formatCoordinate(parsed()[0].lat, parsed()[0].lng, 4) : `${parsed().length} points`} ↵
          </span>
        </Show>
      </label>
      <Show when={error()}>
        <p class="text-[11px] text-accent-red px-1">I couldn't find a coordinate in that. Try “48.8584, 2.2945” or a Google Maps link.</p>
      </Show>
    </div>
  );
}
