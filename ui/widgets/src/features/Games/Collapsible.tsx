import type { JSX } from '@solidjs/web';
import { createSignal, Show, untrack } from 'solid-js';
import { useServices, type WidgetStorage } from '../../services';

function load(key: string | undefined, dflt: boolean, storage: WidgetStorage): boolean {
  if (!key) return dflt;
  try {
    const v = storage.getItem(key);
    if (v !== null) return v === '1';
  } catch {}
  return dflt;
}

interface CollapsibleProps {
  /** Left-of-chevron header content (rendered inside the toggle button). */
  header: JSX.Element;
  children: JSX.Element;
  defaultOpen?: boolean;
  storageKey?: string;
  /** Accent color — a left border stripe and a soft header gradient. */
  accent?: string;
  class?: string;
}

/**
 * A self-persisting collapsible card with an accent stripe + header glow. Used
 * to nest game → season → rounds on the player profile.
 */
export function Collapsible(props: CollapsibleProps) {
  const { storage } = useServices();
  // `defaultOpen` is a default: read once, as the card is made, and never followed, so a caller's
  // computed default (the player page opens its first game) can't fold or open the card under the
  // person who toggled it. A new `storageKey` is another thing to remember and takes its own state.
  const fallback = untrack(() => props.defaultOpen ?? false);
  const [open, setOpen] = createSignal(() => load(props.storageKey, fallback, storage));
  const toggle = () => {
    const next = !open();
    setOpen(next);
    if (props.storageKey) {
      try {
        storage.setItem(props.storageKey, next ? '1' : '0');
      } catch {}
    }
  };

  return (
    <div
      class={`rounded-xl border border-white/10 overflow-hidden ${props.class ?? ''}`}
      style={props.accent ? { 'border-left': `3px solid ${props.accent}` } : undefined}
    >
      <button
        type="button"
        onClick={toggle}
        class="w-full flex items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.04]"
        style={props.accent ? { background: `linear-gradient(90deg, ${props.accent}1f, transparent 65%)` } : undefined}
      >
        <div class="flex-1 min-w-0">{props.header}</div>
        <svg
          class={`w-4 h-4 text-text-muted transition-transform shrink-0 ${open() ? '' : '-rotate-90'}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      <Show when={open()}>{props.children}</Show>
    </div>
  );
}
