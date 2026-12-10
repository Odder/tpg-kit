import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

export interface EntityCardProps {
  name: string;
  color: string;
  /** Summary text shown in header (e.g., "5 pts" or "10×8") */
  summary?: string;
  isCollapsed: boolean;
  onToggle: () => void;
  onRemove: () => void;
  children: JSX.Element;
}

/**
 * Generic card for an entity (player or team) with collapsible body.
 * The body content (DataSourcePickers) is passed via children.
 */
export function EntityCard(props: EntityCardProps) {
  return (
    <div class="rounded-lg border-l-4 bg-bg-tertiary/30 overflow-hidden" style={{ 'border-left-color': props.color }}>
      {/* Header */}
      <div class="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-white/5" onClick={() => props.onToggle()}>
        {/* Collapse Toggle */}
        <svg
          class={`w-4 h-4 text-text-muted transition-transform ${props.isCollapsed ? '' : 'rotate-90'}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>

        {/* Color Dot */}
        <div class="w-3 h-3 rounded-full flex-shrink-0" style={{ background: props.color }} />

        {/* Name */}
        <span class="flex-1 text-sm font-medium text-text-primary truncate">{props.name}</span>

        {/* Summary */}
        <Show when={props.summary}>
          <span class="text-xs text-text-muted">{props.summary}</span>
        </Show>

        {/* Remove Button */}
        <button
          class="p-1 rounded text-text-muted hover:text-accent-red hover:bg-accent-red/10 transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            props.onRemove();
          }}
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body (collapsible) */}
      <div class={`px-3 pb-3 space-y-3 border-t border-white/5 pt-3 ${props.isCollapsed ? 'hidden' : ''}`}>{props.children}</div>
    </div>
  );
}
