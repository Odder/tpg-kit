import { For, Show } from 'solid-js';
import { InternalLink } from '../../InternalLink';
import { useServices } from '../../services';
import { Avatar } from './Avatar';
import { formatPoints } from '@tpg-kit/board';
import type { ScoredSubmission } from '@tpg-kit/board';

interface RoundLeaderboardProps {
  field: ScoredSubmission[];
  /** discord_id → display name. */
  names: Map<string, string> | undefined;
  /** Marks the round as live (places/points are provisional, distance-derived). */
  live?: boolean;
  /** Points were reconstructed from the API, not the official sheet → prefix "~". */
  estimate?: boolean;
}

const MEDAL = ['#fcd34d', '#cbd5e1', '#d8a373'];

/**
 * Per-round results: each submission's place, distance and computed points.
 * Sorted by place; the points breakdown is on the row title for the curious.
 */
export function RoundLeaderboard(props: RoundLeaderboardProps) {
  const { link } = useServices();
  const name = (id: string) => props.names?.get(id) || id;

  return (
    <div class="space-y-1">
      <div class="grid grid-cols-[2.5rem_1fr_5rem_5rem] gap-3 px-3 pb-1 text-[10px] uppercase tracking-wider text-text-muted font-semibold">
        <span>#</span>
        <span>Player</span>
        <span class="text-right">Distance</span>
        <span class="text-right">Points</span>
      </div>
      <For each={props.field}>
        {(s, i) => (
          <InternalLink
            as="div"
            href={link('games:player', { id: s.discordId })}
            class={[
              'grid grid-cols-[2.5rem_1fr_5rem_5rem] items-center gap-3 px-3 py-2 rounded-lg border border-transparent hover:border-white/10 transition-all animate-fade-in',
              {
                'bg-accent-orange/[0.06] hover:bg-accent-orange/[0.1]': s.pending,
                'bg-white/[0.02] hover:bg-white/[0.06]': !s.pending,
              },
            ]}
            style={{ 'animation-delay': `${Math.min(i() * 20, 360)}ms` }}
            title={
              !s.pending && s.points.distance > 0
                ? `distance ${Math.round(s.points.distance)} + ranking ${Math.round(s.points.ranking)} + bonus ${Math.round(s.points.bonus)}`
                : undefined
            }
          >
            <span class="font-bold text-sm tabular-nums" style={{ color: MEDAL[s.place - 1] ?? 'rgb(var(--tpg-text-muted))' }}>
              <Show when={!s.pending} fallback={<span class="text-accent-orange">•</span>}>
                {s.place}
              </Show>
            </span>
            <div class="flex items-center gap-2.5 min-w-0">
              <Avatar name={name(s.discordId)} id={s.discordId} size={30} />
              <span class="text-sm font-medium text-text-primary truncate">{name(s.discordId)}</span>
              <Show when={s.is5k || s.isAntipode5k}>
                <span class="text-accent-yellow text-xs" title="5K">
                  ●
                </span>
              </Show>
            </div>
            <span class="text-xs text-text-secondary text-right tabular-nums">
              {s.distanceKm < 10 ? s.distanceKm.toFixed(1) : Math.round(s.distanceKm).toLocaleString()} km
            </span>
            <Show when={!s.pending} fallback={<span class="text-xs text-accent-orange text-right">pending</span>}>
              <span class="text-sm font-mono font-semibold text-text-primary text-right tabular-nums">
                {props.estimate ? '~' : ''}
                {formatPoints(s.points.total)}
              </span>
            </Show>
          </InternalLink>
        )}
      </For>
      <Show when={props.live}>
        <p class="text-[11px] text-text-muted px-1 pt-1">Live round — places and points are provisional (derived from distance until scored).</p>
      </Show>
    </div>
  );
}
