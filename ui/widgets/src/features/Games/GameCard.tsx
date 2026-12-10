import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { InternalLink } from '../../InternalLink';
import { useServices } from '../../services';
import { CountryFlag } from '@tpg-kit/ui';
import { LiveBadge } from './LiveBadge';
import { SubmissionTag, type SubStatus } from './SubmissionTag';
import { flagCode } from '@tpg-kit/board';
import type { Game, Round } from '@tpg-kit/board';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

interface GameCardProps {
  game: Game;
  seasons: number;
  rounds: number;
  active: Round | null;
  /** Distinct players across the game (lazy; undefined while loading). */
  players?: number;
  /** Per-card accent color (set by the parent so the grid reads color-coded). */
  accent?: string;
  /** Game format label, e.g. "Standard". */
  format?: string;
  /** Latest/current season number — shown next to the mode in the subtitle. */
  season?: number;
  /** The user's submission status for the current round (My games view). */
  submission?: SubStatus;
}

/** A small uppercase pill labelling the game's format/mode. */
export function FormatChip(props: { label: string }) {
  return <span class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-text-secondary">{props.label}</span>;
}

/** One segment of the 3-stat strip. Truncates so a long value (a leader's
 *  name on community boards) can't blow the card width. */
export function Stat(props: { value: string | number | JSX.Element; label: string }) {
  return (
    <div class="text-center min-w-0">
      <div class="text-lg font-bold text-text-primary tabular-nums leading-none truncate px-1">{props.value}</div>
      <div class="text-[10px] uppercase tracking-wide text-text-muted mt-1">{props.label}</div>
    </div>
  );
}

/**
 * Shared overview-card shell so every entry (games + World Cup) reads as one
 * family: accent stripe + glow, title row, a format-chip line, a 3-segment
 * strip, and a footer line.
 */
export function OverviewCard(props: {
  /** null: the site doesn't ship the page (D45's amendment): the card without a link. */
  href: string | null;
  accent: string;
  title: string;
  format: string;
  /** Optional secondary text next to the format chip (e.g. scope). */
  meta?: string;
  badge?: JSX.Element;
  strip: JSX.Element;
  footer?: JSX.Element;
}) {
  const cardClass =
    'group relative block rounded-2xl border border-white/10 bg-bg-secondary/60 overflow-hidden hover:border-white/20 hover:-translate-y-0.5 transition-all duration-200';
  const cardStyle = () => ({ 'border-left': `3px solid ${props.accent}` });
  const inner = () => (
    <>
      <div
        class="absolute inset-0 opacity-80 group-hover:opacity-100 transition-opacity pointer-events-none"
        style={{ background: `linear-gradient(135deg, ${props.accent}24, transparent 55%)` }}
      />
      <div class="relative p-5">
        <div class="flex items-start justify-between gap-2 mb-1">
          <h3 class="text-lg font-bold text-text-primary truncate">{props.title}</h3>
          <Show when={props.badge}>{props.badge}</Show>
        </div>
        <div class="flex items-center gap-2 mb-4">
          <FormatChip label={props.format} />
          <Show when={props.meta}>
            <span class="text-xs text-text-muted truncate">{props.meta}</span>
          </Show>
        </div>
        {props.strip}
        <Show when={props.footer}>{props.footer}</Show>
      </div>
    </>
  );

  // External links (other sites) get a real anchor that opens in a new tab;
  // internal routes use the SPA router so navigation stays client-side.
  return (
    <Show
      when={/^https?:\/\//i.test(props.href ?? '')}
      fallback={
        <InternalLink as="div" href={props.href} class={cardClass} style={cardStyle()}>
          {inner()}
        </InternalLink>
      }
    >
      <a href={props.href!} target="_blank" rel="noopener noreferrer" class={cardClass} style={cardStyle()}>
        {inner()}
      </a>
    </Show>
  );
}

/** Overview-grid card for a single game. */
export function GameCard(props: GameCardProps) {
  const { link } = useServices();
  return (
    <OverviewCard
      href={link('games:game', { id: props.game.id })}
      accent={props.accent ?? THEMES[DEFAULT_THEME]['accent-yellow']}
      title={props.game.name}
      format={props.format ?? 'Standard'}
      meta={props.season != null ? `Season ${props.season}` : (props.game.admDivisionName ?? undefined)}
      badge={
        props.active || (props.submission && props.submission !== 'none') ? (
          <div class="flex items-center gap-1.5">
            <Show when={props.submission}>
              <SubmissionTag status={props.submission!} />
            </Show>
            <Show when={props.active}>
              <LiveBadge />
            </Show>
          </div>
        ) : undefined
      }
      strip={
        <div class="flex items-center justify-around py-3 rounded-xl bg-white/[0.03] border border-white/5">
          <Stat value={props.seasons} label="Seasons" />
          <div class="w-px h-8 bg-white/10" />
          <Stat value={props.rounds} label="Rounds" />
          <div class="w-px h-8 bg-white/10" />
          <Stat value={props.players ?? '—'} label={props.active ? 'Playing' : 'Players'} />
        </div>
      }
      footer={
        props.active ? (
          <div class="mt-4 flex items-center gap-2 text-xs text-text-secondary">
            <span class="text-text-muted">Now playing</span>
            <span class="font-medium text-text-primary flex items-center gap-1.5">
              Round {props.active.number} <CountryFlag code={flagCode(props.active.country)} />
            </span>
          </div>
        ) : undefined
      }
    />
  );
}
