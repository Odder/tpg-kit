import { For, Show, createMemo } from 'solid-js';
import { InternalLink } from '../../InternalLink';
import { useServices } from '../../services';
import { Avatar } from './Avatar';
import { useCountUp } from './useCountUp';
import { formatPoints } from '@tpg-kit/board';
import type { SeasonStanding } from '@tpg-kit/board';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

interface StandingsTableProps {
  standings: SeasonStanding[];
  /** Podium ordering for the visual top-3 (2 · 1 · 3). */
  showPodium?: boolean;
  /** Points were reconstructed from the API, not the official sheet → prefix "~". */
  estimate?: boolean;
}

const MEDAL = ['#fcd34d', '#cbd5e1', '#d8a373'];

function CountUpPoints(props: { value: number; class?: string; prefix?: string }) {
  const v = useCountUp(() => props.value);
  return (
    <span class={props.class}>
      {props.prefix}
      {formatPoints(v())}
    </span>
  );
}

function PodiumCard(props: { s: SeasonStanding; height: string; estimate?: boolean }) {
  const { link } = useServices();
  const medal = () => MEDAL[props.s.rank - 1] ?? THEMES[DEFAULT_THEME]['text-muted'];
  return (
    <InternalLink as="div" href={link('games:player', { id: props.s.discordId })} class="group flex-1 flex flex-col items-center justify-end">
      <div class="flex flex-col items-center gap-1 mb-2">
        <div class="relative">
          <Avatar name={props.s.name} id={props.s.discordId} size={props.s.rank === 1 ? 64 : 52} />
          <div
            class="absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold text-bg-primary border-2 border-bg-primary"
            style={{ background: medal() }}
          >
            {props.s.rank}
          </div>
        </div>
        <div class="text-sm font-semibold text-text-primary text-center truncate max-w-[8rem] group-hover:text-accent-yellow transition-colors">
          {props.s.name}
        </div>
        <CountUpPoints value={props.s.totalPoints} prefix={props.estimate ? '~' : ''} class="text-xs font-mono text-text-secondary" />
      </div>
      <div
        class="w-full rounded-t-lg border-t-2 transition-all group-hover:brightness-125"
        style={{
          height: props.height,
          'border-color': medal(),
          background: `linear-gradient(to top, ${medal()}22, ${medal()}05)`,
        }}
      />
    </InternalLink>
  );
}

/**
 * Full season standings with a visual podium (top 3) and animated rows. Each
 * row links to the player profile and shows a relative-points bar.
 */
export function StandingsTable(props: StandingsTableProps) {
  const { link } = useServices();
  const maxPoints = createMemo(() => Math.max(1, ...props.standings.map((s) => s.totalPoints)));
  const podium = createMemo(() => props.standings.slice(0, 3));
  const rest = createMemo(() => props.standings.slice(props.showPodium === false ? 0 : 3));

  return (
    <div class="space-y-4">
      <Show when={props.showPodium !== false && podium().length >= 3}>
        <div class="flex items-end gap-3 px-2 pt-4 pb-1">
          {/* 2nd · 1st · 3rd */}
          <PodiumCard s={podium()[1]} height="48px" estimate={props.estimate} />
          <PodiumCard s={podium()[0]} height="72px" estimate={props.estimate} />
          <PodiumCard s={podium()[2]} height="32px" estimate={props.estimate} />
        </div>
      </Show>

      <div class="space-y-1">
        <div class="hidden sm:grid grid-cols-[2.5rem_1fr_auto] gap-3 px-3 pb-1 text-[10px] uppercase tracking-wider text-text-muted font-semibold">
          <span>#</span>
          <span>Player</span>
          <span class="text-right">Points · W · Pod · Avg · 5K</span>
        </div>
        <For each={rest()}>
          {(s, i) => (
            <InternalLink
              as="div"
              href={link('games:player', { id: s.discordId })}
              class="relative grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 px-3 py-2 rounded-lg overflow-hidden bg-white/[0.02] hover:bg-white/[0.06] border border-transparent hover:border-white/10 transition-all animate-fade-in"
              style={{ 'animation-delay': `${Math.min(i() * 25, 400)}ms` }}
            >
              {/* relative points bar */}
              <div class="absolute inset-y-0 left-0 bg-accent-yellow/[0.06] pointer-events-none" style={{ width: `${(s.totalPoints / maxPoints()) * 100}%` }} />
              <span class="relative font-bold text-sm tabular-nums" style={{ color: MEDAL[s.rank - 1] ?? 'rgb(var(--tpg-text-muted))' }}>
                {s.rank}
              </span>
              <div class="relative flex items-center gap-2.5 min-w-0">
                <Avatar name={s.name} id={s.discordId} size={32} />
                <div class="min-w-0">
                  <div class="text-sm font-medium text-text-primary truncate">{s.name}</div>
                  <div class="text-[11px] text-text-muted sm:hidden">
                    {props.estimate ? '~' : ''}
                    {formatPoints(s.totalPoints)} pts · {s.wins}W · avg {s.avgPlace.toFixed(1)}
                  </div>
                </div>
              </div>
              <div class="relative flex items-center gap-3 text-right">
                <CountUpPoints
                  value={s.totalPoints}
                  prefix={props.estimate ? '~' : ''}
                  class="text-sm font-mono font-semibold text-text-primary w-16 text-right"
                />
                <span class="hidden sm:flex items-center gap-3 text-xs text-text-muted tabular-nums">
                  <span class="w-6" title="Round wins">
                    {s.wins}
                  </span>
                  <span class="w-6" title="Podiums">
                    {s.podiums}
                  </span>
                  <span class="w-8" title="Average place">
                    {s.avgPlace.toFixed(1)}
                  </span>
                  <span class="w-6 text-accent-yellow" title="5Ks">
                    {s.fives}
                  </span>
                </span>
              </div>
            </InternalLink>
          )}
        </For>
      </div>
    </div>
  );
}
