import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import { Avatar } from './Avatar';
import { LiveBadge } from './LiveBadge';
import { formatPoints } from '@tpg-kit/board';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

export interface SeasonWinner {
  name: string;
  discordId: string;
  points: number;
}

interface SeasonCardProps {
  href: string;
  season: number;
  rounds: number;
  active: boolean;
  /** undefined = still computing, null = no data. */
  winner: SeasonWinner | null | undefined;
  /** Points reconstructed from the API, not the official sheet → "~". */
  estimate?: boolean;
  /** Per-card accent color (set by the parent so the grid reads color-coded). */
  accent?: string;
}

/**
 * Game-page card for one season. Completed seasons crown a winner; an ongoing
 * season only shows who's currently in the lead (we can't declare a winner yet).
 */
export function SeasonCard(props: SeasonCardProps) {
  const accent = () => props.accent ?? THEMES[DEFAULT_THEME]['accent-yellow'];

  return (
    <A
      href={props.href}
      class="group relative block rounded-2xl border border-white/10 bg-bg-secondary/60 overflow-hidden hover:-translate-y-0.5 hover:border-white/20 transition-all duration-200"
      style={{ 'border-left': `3px solid ${accent()}` }}
    >
      {/* ambient accent glow */}
      <div
        class="absolute inset-0 pointer-events-none opacity-80 group-hover:opacity-100 transition-opacity"
        style={{ background: `linear-gradient(135deg, ${accent()}24, transparent 55%)` }}
      />
      <div class="relative p-5">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-baseline gap-2">
            <span class="text-[11px] uppercase tracking-wider text-text-muted">Season</span>
            <span class="text-2xl font-bold text-text-primary">{props.season}</span>
          </div>
          <Show when={props.active} fallback={<span class="text-xs text-text-muted">{props.rounds} rounds</span>}>
            <LiveBadge />
          </Show>
        </div>

        <div class="rounded-xl bg-white/[0.03] border border-white/5 px-3 py-2.5">
          <div class="text-[10px] uppercase tracking-wide text-text-muted mb-1.5 flex items-center gap-1.5">
            <Show when={props.active} fallback={<span>Winner</span>}>
              <span class="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: accent() }} />
              <span style={{ color: accent() }}>In the lead</span>
            </Show>
          </div>
          <Show
            when={props.winner !== undefined}
            fallback={
              <div class="flex items-center gap-2 text-text-muted">
                <div class="w-4 h-4 border-2 border-accent-yellow/60 border-t-transparent rounded-full animate-spin" />
                <span class="text-xs">Computing standings…</span>
              </div>
            }
          >
            <Show when={props.winner} fallback={<div class="text-xs text-text-muted italic">No submissions yet</div>}>
              <div class="flex items-center gap-2.5">
                <Avatar name={props.winner!.name} id={props.winner!.discordId} size={32} />
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-semibold text-text-primary truncate flex items-center gap-1.5">
                    <Show when={props.active} fallback={<span class="text-accent-yellow">🏆</span>}>
                      <svg class="w-3.5 h-3.5 shrink-0" style={{ color: accent() }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                      </svg>
                    </Show>
                    {props.winner!.name}
                  </div>
                  <div class="text-[11px] text-text-muted font-mono">
                    {props.estimate ? '~' : ''}
                    {formatPoints(props.winner!.points)} pts
                    <Show when={props.active}>
                      <span class="text-text-muted/70"> · leading</span>
                    </Show>
                  </div>
                </div>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </A>
  );
}
