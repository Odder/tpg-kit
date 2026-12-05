import type { JSX } from '@solidjs/web';
import { onCleanup, onMount, Show } from 'solid-js';

/** The Analysis Lab's glass panel and micro-caps label — same look, same numbers. */
export const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';
export const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';

const PATHS = {
  search: 'M21 21l-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v11m0 0l-4-4m4 4l4-4M5 20h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  chevron: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3',
  copy: 'M9 9h11v11H9zM5 15V5a2 2 0 012-2h10',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
  upload: 'M12 16V4m0 0L7 9m5-5l5 5M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3',
  back: 'M15 6l-6 6 6 6',
  columns: 'M4 5h16v14H4zM10 5v14M15 5v14',
  swap: 'M7 16V4m0 0L3 8m4-4l4 4M17 8v12m0 0l4-4m-4 4l-4-4',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0',
  file: 'M14 3v5h5M6 3h8l5 5v13a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2z',
  paste: 'M9 4h6v3H9zM8 5H6a1 1 0 00-1 1v14a1 1 0 001 1h12a1 1 0 001-1V6a1 1 0 00-1-1h-2',
  pencil: 'M15.2 5.2l3.6 3.6M4 20h4L19 9a2.5 2.5 0 00-3.6-3.6L4 16.4V20z',
  duplicate: 'M8 8h12v12H8zM4 16V4h12',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  sheet: 'M5 3h14a1 1 0 011 1v16a1 1 0 01-1 1H5a1 1 0 01-1-1V4a1 1 0 011-1zM4 9h16M4 15h16M10 3v18',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon(props: { name: IconName; class?: string }) {
  return (
    <svg
      class={props.class ?? 'w-3.5 h-3.5'}
      fill="none"
      stroke="currentColor"
      stroke-width={props.name === 'more' ? 3 : 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      viewBox="0 0 24 24"
    >
      <path d={PATHS[props.name]} />
    </svg>
  );
}

export function IconButton(props: {
  icon: IconName;
  title: string;
  onClick: (e: MouseEvent) => void;
  tone?: 'default' | 'danger';
  active?: boolean;
  class?: string;
}) {
  return (
    <button
      type="button"
      title={props.title}
      aria-label={props.title}
      onClick={(e) => props.onClick(e)}
      class={`p-1.5 md:p-1 rounded-md transition-colors shrink-0 ${
        props.tone === 'danger'
          ? 'text-text-muted hover:text-accent-red hover:bg-accent-red/10'
          : props.active
            ? 'text-text-primary bg-white/10'
            : 'text-text-muted hover:text-text-primary hover:bg-white/10'
      } ${props.class ?? ''}`}
    >
      <Icon name={props.icon} class="w-4 h-4 md:w-3.5 md:h-3.5" />
    </button>
  );
}

/**
 * A small popover anchored inside a relative wrapper that also holds its
 * trigger (clicks inside that wrapper don't count as "outside", so the trigger
 * can toggle). Closes on outside click / Esc.
 */
export function Popover(props: { open: boolean; onClose: () => void; class?: string; children: JSX.Element }) {
  let el: HTMLDivElement | undefined;
  onMount(() => {
    const down = (e: PointerEvent) => {
      const scope = el?.parentElement ?? el;
      if (props.open && scope && !scope.contains(e.target as Node)) props.onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (props.open && e.key === 'Escape') {
        e.stopPropagation();
        props.onClose();
      }
    };
    // capture so the click that opened it (bubbling) has already happened
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    });
  });
  return (
    <Show when={props.open}>
      <div ref={el} class={`absolute z-40 bg-[#1f1f36] border border-white/15 rounded-xl shadow-2xl p-1 text-sm ${props.class ?? ''}`}>
        {props.children}
      </div>
    </Show>
  );
}

export function MenuItem(props: { icon?: IconName; label: string; hint?: string; onClick: () => void; tone?: 'danger' }) {
  return (
    <button
      type="button"
      class={`w-full flex items-center gap-2.5 px-2.5 py-2 md:py-1.5 rounded-lg text-left transition-colors ${
        props.tone === 'danger' ? 'text-accent-red hover:bg-accent-red/10' : 'text-text-primary hover:bg-white/10'
      }`}
      onClick={() => props.onClick()}
    >
      <Show when={props.icon}>
        <Icon name={props.icon!} class="w-3.5 h-3.5 text-text-muted shrink-0" />
      </Show>
      <span class="flex-1 min-w-0 truncate">{props.label}</span>
      <Show when={props.hint}>
        <span class="text-[11px] text-text-muted shrink-0">{props.hint}</span>
      </Show>
    </button>
  );
}

export function Kbd(props: { children: JSX.Element }) {
  return <kbd class="px-1 py-px rounded border border-white/10 border-b-2 bg-white/5 font-mono text-[10px] text-text-secondary">{props.children}</kbd>;
}

export function relativeTime(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(ts).toLocaleDateString();
}
