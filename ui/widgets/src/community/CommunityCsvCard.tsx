// Card representation of a community CSV — used in the Library list and on
// the My CSV page to show the user their own published file.

import { InternalLink } from '../InternalLink';
import { Show } from 'solid-js';
import { VisibilityBadge } from './VisibilityBadge';
import { useServices } from '../services';
import type { CommunityCsvMeta } from '@tpg-kit/client';

interface CommunityCsvCardProps {
  meta: CommunityCsvMeta;
  /** Optional onClick — fires the View action (open map preview). */
  onView?: () => void;
  /** Optional onUse — drops this CSV into the user's analysis. */
  onUse?: () => void;
  /** Highlight as "this is yours" if true. */
  isOwn?: boolean;
}

function formatRelative(ms: number): string {
  const delta = Date.now() - ms;
  const sec = Math.floor(delta / 1000);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const month = Math.floor(day / 30);
  if (month < 12) return `${month}mo ago`;
  return `${Math.floor(month / 12)}y ago`;
}

export function CommunityCsvCard(props: CommunityCsvCardProps) {
  const {
    auth: { isInServer },
    servers: { resolveServer },
    link,
  } = useServices();
  // The server this CSV is tagged with — the label chip. Only for a server
  // you're in: membership is a permission, and other communities aren't shown.
  const server = () => (isInServer(props.meta.server) ? resolveServer(props.meta.server) : undefined);
  return (
    <div
      class={`
        rounded-lg border bg-bg-secondary p-4 transition-colors
        ${props.isOwn ? 'border-accent-green/40 shadow-[0_0_0_1px_rgb(var(--tpg-accent-green)_/_0.1)]' : 'border-white/10 hover:border-white/20'}
      `}
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="text-base font-semibold text-text-primary truncate">{props.meta.display_name}</h3>
            <Show when={props.isOwn}>
              <span class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent-green/20 text-accent-green border border-accent-green/30">
                You
              </span>
            </Show>
            <VisibilityBadge visibility={props.meta.visibility} />
            <Show when={server()}>
              {(s) => (
                <span class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-text-secondary">{s().label}</span>
              )}
            </Show>
          </div>
          <p class="text-xs text-text-muted mt-0.5">Updated {formatRelative(props.meta.last_updated_ms)}</p>
        </div>
      </div>

      <div class="grid grid-cols-3 gap-2 mt-4">
        <Stat label="Points" value={props.meta.point_count.toLocaleString('en-US')} />
        <Stat label="Countries" value={props.meta.country_count.toString()} />
        <Stat label="Continents" value={props.meta.continent_count.toString()} />
      </div>

      <div class="flex items-center gap-2 mt-4">
        <Show when={props.onView}>
          <button
            class="flex-1 px-3 py-1.5 rounded-md text-xs font-medium bg-white/5 hover:bg-white/10 text-text-primary transition-colors"
            onClick={() => props.onView?.()}
          >
            View on map
          </button>
        </Show>
        <Show when={props.onUse}>
          <button
            class="flex-1 px-3 py-1.5 rounded-md text-xs font-medium bg-accent-green/20 hover:bg-accent-green/30 text-accent-green transition-colors"
            onClick={() => props.onUse?.()}
          >
            Use in analysis
          </button>
        </Show>
        <InternalLink
          href={link('csv:community', { id: props.meta.discord_id })}
          class="px-3 py-1.5 rounded-md text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
        >
          Details →
        </InternalLink>
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: string }) {
  return (
    <div class="rounded-md bg-bg-primary/50 px-2 py-1.5">
      <div class="text-[10px] uppercase tracking-wider text-text-muted">{props.label}</div>
      <div class="text-sm font-semibold text-text-primary">{props.value}</div>
    </div>
  );
}
