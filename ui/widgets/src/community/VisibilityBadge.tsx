// Tiny inline badge for community CSV visibility. Renders nothing for
// public CSVs (the default), a lock icon for private, a group icon for
// list-restricted. Used on CommunityCsvCard and the detail page header so
// owners (and allow-listed users for list visibility) can tell at a glance
// which CSVs are restricted.
//
// Non-public CSVs only ever appear in the UI to viewers who are allowed to
// see them, so the badge is informational, not a gatekeeper.

import { Show } from 'solid-js';
import type { Visibility } from '@tpg-kit/client';

interface VisibilityBadgeProps {
  visibility?: Visibility;
  /** Optional size override (defaults to small for cards). */
  size?: 'sm' | 'md';
}

const ICON_SIZE = { sm: 'w-3 h-3', md: 'w-4 h-4' } as const;
const PADDING = { sm: 'px-1.5 py-0.5 text-[10px]', md: 'px-2 py-0.5 text-xs' } as const;

export function VisibilityBadge(props: VisibilityBadgeProps) {
  const visibility = () => props.visibility ?? 'public';
  const size = () => props.size ?? 'sm';

  return (
    <Show when={visibility() !== 'public'}>
      <Show when={visibility() === 'private'}>
        <span
          class={`inline-flex items-center gap-1 ${PADDING[size()]} rounded font-semibold uppercase tracking-wider bg-accent-orange/15 text-accent-orange border border-accent-orange/30`}
          title="Private — only you can see this"
        >
          <svg class={ICON_SIZE[size()]} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2.5"
              d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
            />
          </svg>
          Private
        </span>
      </Show>
      <Show when={visibility() === 'list'}>
        <span
          class={`inline-flex items-center gap-1 ${PADDING[size()]} rounded font-semibold uppercase tracking-wider bg-accent-blue/15 text-accent-blue border border-accent-blue/30`}
          title="Shared with specific people"
        >
          <svg class={ICON_SIZE[size()]} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2.5"
              d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
            />
          </svg>
          Shared
        </span>
      </Show>
    </Show>
  );
}
