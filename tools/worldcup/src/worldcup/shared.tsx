// Shared bits for the World Cup analysis tab.

import type { JSX } from '@solidjs/web';
import { type Accessor, createEffect, Show } from 'solid-js';
import type { Coordinate } from '@tpg-kit/base';
import { matchStartMs } from '@tpg-kit/worldcup';
import { formatDate } from '@tpg-kit/shell/settings';
import type { WCData, SimResults, PlayerMatch, WCAnalytics, DrawLuckResult } from '@tpg-kit/worldcup';
import { fmtPct, fmtStrength, TerritoryMap } from '@tpg-kit/widgets';

// D59: TerritoryMap, fmtPct and fmtStrength are @tpg-kit/widgets', which the public board's tabs use
// too. The tabs import them from here.
export { fmtPct, fmtStrength, TerritoryMap };

/** Cross-tab navigation: every name, group and matchup is a link. */
export interface WCNav {
  /** Open the player explorer on this player. */
  toPlayer: (name: string) => void;
  /** Jump to the Groups tab and flash this group's card. */
  toGroup: (group: string) => void;
  /** Open Head to Head with this pairing selected. */
  toMatchup: (a: string, b: string) => void;
}

/** Props every tab receives from the WorldCup page. */
export interface WCViewProps {
  data: Accessor<WCData | null>;
  odds: Accessor<SimResults | null>;
  /** WC name → distance row (null = no tracker data). */
  rowByName: Accessor<Map<string, Float64Array | null>>;
  seeds: Accessor<Coordinate[]>;
  playerMatches: Accessor<Map<string, PlayerMatch>>;
  /** Exact pairwise strength / performance / upset analytics. */
  analytics: Accessor<WCAnalytics | null>;
  /** Monte Carlo draw-luck percentiles (null until the lottery stage ran). */
  drawLuck: Accessor<DrawLuckResult[] | null>;
  nav: WCNav;
}

/** Player name that links into the explorer. */
export function PlayerLink(props: { name: string; nav: WCNav; class?: string }) {
  return (
    <span
      class={`wc-link ${props.class ?? ''}`}
      onClick={(e) => {
        e.stopPropagation();
        props.nav.toPlayer(props.name);
      }}
      title="Open in player explorer"
    >
      {props.name}
    </span>
  );
}

/**
 * Power-seed suffix shown after a player's name ("#42"). Renders nothing until
 * the analytics pass has seeded everyone.
 */
export function SeedTag(props: { name: string; analytics: Accessor<WCAnalytics | null>; class?: string }) {
  const seed = () => props.analytics()?.seedByName.get(props.name);
  return (
    <Show when={seed() !== undefined}>
      <span
        class={`ml-1 text-[10px] text-text-muted font-normal font-mono ${props.class ?? ''}`}
        title="Power-ranking seed (raw coverage strength vs the whole field)"
      >
        #{seed()}
      </span>
    </Show>
  );
}

/** Small hoverable "i" with a native tooltip — where explainer text now lives. */
export function InfoTip(props: { text: string }) {
  return (
    <span class="inline-flex ml-1.5 align-[-10%] text-text-muted hover:text-accent-yellow cursor-help transition-colors" title={props.text}>
      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </span>
  );
}

/** "top 2.1%" / "btm 0.7%" chip text for a luck percentile. */
export function luckChip(pct: number, redraws = 150): string {
  const floor = 100 / (2 * redraws);
  return pct >= 0.5 ? `top ${Math.max(100 - pct * 100, floor).toFixed(1)}%` : `btm ${Math.max(pct * 100, floor).toFixed(1)}%`;
}

/** Signed points delta vs model expectation ("+2.3", "−1.1"). */
export function fmtDelta(d: number): string {
  if (Math.abs(d) < 0.05) return '±0.0';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}`;
}

/**
 * Format a match's date with the user's chosen format, anchored to the real
 * 18:00 Copenhagen kick-off so relative mode can say "in 5 hours". Empty input
 * stays empty so callers' "Date TBD" fallbacks keep working.
 */
export function fmtMatchDate(date: string): string {
  return formatDate(date, matchStartMs(date) ?? undefined);
}

// Match colors used across the app: List A blue, List B purple.
export const COLOR_A = '#3b82f6';
export const COLOR_B = '#a855f7';
export const COLOR_DRAW = '#64748b';

/** A table cell value with a subtle proportional background bar. */
export function PctCell(props: { value: number; color?: string }) {
  return (
    <div
      class="px-2 py-1 rounded text-right tabular-nums"
      style={{
        background: `linear-gradient(to right, ${props.color ?? COLOR_A}26 ${Math.min(
          100,
          props.value * 100,
        )}%, transparent ${Math.min(100, props.value * 100)}%)`,
      }}
    >
      {fmtPct(props.value)}
    </div>
  );
}

/** Win / draw / loss split bar — sweeps in from zero. */
export function TriBar(props: { win: number; draw: number; loss: number; class?: string }) {
  return (
    <div class={`wc-grow flex h-2 rounded-full overflow-hidden bg-bg-tertiary ${props.class ?? ''}`}>
      <div style={{ width: `${props.win * 100}%`, background: COLOR_A }} />
      <div style={{ width: `${props.draw * 100}%`, background: COLOR_DRAW }} />
      <div style={{ width: `${props.loss * 100}%`, background: COLOR_B }} />
    </div>
  );
}

/**
 * Section panel — broadcast styling: staggered entrance (set `delay` per
 * panel), gold tick in the header, lift + gold edge on hover.
 */
export function Panel(props: {
  title?: string;
  headerRight?: JSX.Element;
  class?: string;
  /** Entrance stagger in ms. */
  delay?: number;
  /** Explainer text shown as an "i" tooltip next to the title. */
  info?: string;
  children: JSX.Element;
}) {
  return (
    <div
      class={`wc-panel wc-reveal bg-bg-secondary border border-white/10 rounded-xl overflow-hidden ${props.class ?? ''}`}
      style={props.delay ? { '--wc-delay': `${props.delay}ms` } : undefined}
    >
      <Show when={props.title}>
        <div class="flex items-center justify-between px-4 py-2.5 border-b border-white/5 bg-white/[0.04]">
          <h3 class="wc-panel-title text-text-primary">
            <span class="wc-tick" />
            {props.title}
            <Show when={props.info}>
              <InfoTip text={props.info!} />
            </Show>
          </h3>
          {props.headerRight}
        </div>
      </Show>
      <div class="p-4">{props.children}</div>
    </div>
  );
}

/** Small colored badge for match-confidence / round labels. */
export function Badge(props: { color: 'green' | 'yellow' | 'blue' | 'red' | 'gray'; children: JSX.Element }) {
  const classes: Record<string, string> = {
    green: 'bg-accent-green/15 text-accent-green border-accent-green/30',
    yellow: 'bg-accent-yellow/15 text-accent-yellow border-accent-yellow/30',
    blue: 'bg-accent-blue/15 text-accent-blue border-accent-blue/30',
    red: 'bg-accent-red/15 text-accent-red border-accent-red/30',
    gray: 'bg-white/5 text-text-secondary border-white/10',
  };
  return <span class={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${classes[props.color]}`}>{props.children}</span>;
}

/**
 * Finished-match chip showing the winner's pre-match shot, colored by how
 * expected the result was: green ≥60% (favorite held), yellow for a coin flip,
 * red <40% (an upset). `prob` is the winner's pre-match win probability.
 */
export function OutcomeBadge(props: { prob: number }) {
  const color = (): 'green' | 'yellow' | 'red' => (props.prob >= 0.6 ? 'green' : props.prob >= 0.4 ? 'yellow' : 'red');
  return (
    <span title="Winner's pre-match chance — green expected, yellow coin flip, red upset">
      <Badge color={color()}>{fmtPct(props.prob)}</Badge>
    </span>
  );
}

/**
 * Canvas world map of the land-seed pool, colored per seed by match outcome
 * (0 = A wins, 1 = draw, 2 = B wins). The seeds themselves trace the
 * continents, so no basemap is needed.
 */
export function WinMap(props: { seeds: Accessor<Coordinate[]>; perSeed: Accessor<Uint8Array | null> }) {
  let canvas: HTMLCanvasElement | undefined;
  const W = 1000;
  const H = 500;

  createEffect(
    () => ({ seeds: props.seeds(), outcomes: props.perSeed() }),
    ({ seeds, outcomes }) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#0f0f1a';
      ctx.fillRect(0, 0, W, H);
      if (!outcomes) return;
      const colors = [COLOR_A, COLOR_DRAW, COLOR_B];
      const n = Math.min(seeds.length, outcomes.length);
      for (let i = 0; i < n; i++) {
        const s = seeds[i];
        const x = ((s.lng + 180) / 360) * W;
        const y = ((90 - s.lat) / 180) * H;
        ctx.fillStyle = colors[outcomes[i]];
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
    },
  );

  return <canvas ref={canvas} width={W} height={H} class="w-full rounded-lg border border-white/10" style={{ 'aspect-ratio': '2 / 1' }} />;
}

/** Inline SVG warning triangle for players without tracker data. */
export function NoDataIcon(props: { class?: string }) {
  return (
    <svg class={props.class ?? 'w-3.5 h-3.5 text-accent-red inline-block'} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
      />
    </svg>
  );
}

/** Group letter from a full group name ("Group A" → "A"). */
export function groupLetter(group: string): string {
  return group.replace('Group', '').trim();
}
