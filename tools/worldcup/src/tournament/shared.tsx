// Shared bits for the Tournament page.
//
// The presentational kit (Panel, TriBar, WinMap, TerritoryMap…) is the World
// Cup's — it's already the app's house style for this sort of analysis page,
// and the tournament re-tints it rather than reinventing it. Everything here
// is what a *bracket* needs and groups don't: seeds, routes, round labels.

import type { JSX } from '@solidjs/web';
import { type Accessor, Show } from 'solid-js';
import type { Coordinate } from '@tpg-kit/base';
import type { Bracket, DrawLuck, Forecast, MatchLeverage, MeGuess, PlayedMatch, PlayerForm, RosterMatch, TMatch, TournamentData } from '@tpg-kit/bracket';

export {
  Panel,
  InfoTip,
  Badge,
  TriBar,
  PctCell,
  WinMap,
  TerritoryMap,
  NoDataIcon,
  fmtPct,
  fmtStrength,
  COLOR_A,
  COLOR_B,
  COLOR_DRAW,
} from '../pieces';

/** Cross-tab navigation. Everything addressable is addressed by index or id. */
export interface TTNav {
  /** Open the player explorer on this participant index. */
  toPlayer: (index: number) => void;
  /** Jump to the Matches tab, focused on one match. */
  toMatch: (matchId: number) => void;
  /** Open Head to Head with this pairing. */
  toMatchup: (a: number, b: number) => void;
  /** Show a player's route through the bracket. */
  toBracket: (index: number) => void;
  /** Jump to the Matches table, scrolled to one row. */
  toMatchList: (matchId: number) => void;
}

/** What every tab gets from the page. */
export interface TTViewProps {
  data: Accessor<TournamentData | null>;
  bracket: Accessor<Bracket | null>;
  forecast: Accessor<Forecast | null>;
  /** The same solve with results ignored — for questions about the draw itself. */
  forecastBlind: Accessor<Forecast | null>;
  /** Expected score against the whole field, 0..1, per participant index. */
  strength: Accessor<Float64Array | null>;
  /** n×n P(i beats j), ties already split. */
  winProb: Accessor<Float64Array | null>;
  /** Closest-distance rows per participant index (null = no tracker data). */
  rows: Accessor<(Float64Array | null)[]>;
  seeds: Accessor<Coordinate[]>;
  /** Participant name → tracker match. */
  roster: Accessor<Map<string, RosterMatch>>;
  /** Whether the model has any coverage for each participant. */
  hasData: Accessor<boolean[]>;
  /** Which entrant the signed-in user is, if we could work it out. */
  me: Accessor<MeGuess | null>;
  /** Correct the guess (null = "I'm not in this one"). */
  mePick: (participantName: string | null) => void;
  leverage: Accessor<MatchLeverage[]>;
  drawLuck: Accessor<DrawLuck[] | null>;
  played: Accessor<PlayedMatch[]>;
  /** Played matches the model could see both sides of. */
  rated: Accessor<PlayedMatch[]>;
  form: Accessor<Map<number, PlayerForm>>;
  nav: TTNav;
}

// ─────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────

/** "+4" / "−12" / "±0", for seed and rank deltas. */
export function fmtSigned(n: number, decimals = 0): string {
  const rounded = Number(n.toFixed(decimals));
  if (rounded === 0) return '±0';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(decimals)}`;
}

/** Percentage points, for probability swings ("+3.4pp"). */
export function fmtPP(delta: number): string {
  const pp = delta * 100;
  if (Math.abs(pp) < 0.05) return '±0.0pp';
  return `${pp > 0 ? '+' : '−'}${Math.abs(pp).toFixed(1)}pp`;
}

/** "top 2.1%" / "btm 0.7%" for a luck percentile. */
export function luckChip(pct: number, redraws = 2000): string {
  const floor = 100 / (2 * redraws);
  return pct >= 0.5 ? `top ${Math.max(100 - pct * 100, floor).toFixed(1)}%` : `btm ${Math.max(pct * 100, floor).toFixed(1)}%`;
}

/** Round label for a match, short form ("QF"), from the bracket. */
export function roundLabelOf(bracket: Bracket | null, match: TMatch | undefined, short = false): string {
  if (!bracket || !match) return '';
  const info = bracket.rounds.find((r) => r.round === match.round);
  if (!info) return `R${match?.round ?? ''}`;
  return short ? info.shortLabel : info.label;
}

// ─────────────────────────────────────────────────────────────────────────
// Player rendering
// ─────────────────────────────────────────────────────────────────────────

/** A player's name, clickable into the explorer, with their official seed. */
export function PlayerName(props: {
  bracket: Bracket | null;
  index: number;
  nav: TTNav;
  /** Show the "(12)" seed after the name. */
  seed?: boolean;
  class?: string;
}) {
  const participant = () => props.bracket?.participants[props.index];
  return (
    <Show when={participant()} fallback={<span class="text-text-muted">—</span>}>
      {(p) => (
        <span class="inline-flex items-baseline gap-1 min-w-0">
          <span
            class={`wc-link truncate ${props.class ?? ''}`}
            title="Open in the player explorer"
            onClick={(e) => {
              e.stopPropagation();
              props.nav.toPlayer(props.index);
            }}
          >
            {p().name}
          </span>
          <Show when={props.seed !== false}>
            <SeedTag seed={p().seed} />
          </Show>
        </span>
      )}
    </Show>
  );
}

/** The official seed, in the muted "(12)" form used everywhere. */
export function SeedTag(props: { seed: number; class?: string }) {
  return (
    <span class={`text-[10px] font-mono text-text-muted shrink-0 ${props.class ?? ''}`} title="Official seed">
      ({props.seed})
    </span>
  );
}

/**
 * A short line of candidates for a bracket slot that isn't decided yet —
 * the two or three names most likely to be standing there.
 */
export function SlotCandidates(props: { bracket: Bracket | null; candidates: { index: number; p: number }[]; nav: TTNav; limit?: number }) {
  const shown = () => props.candidates.slice(0, props.limit ?? 2);
  const restP = () => props.candidates.slice(props.limit ?? 2).reduce((acc, c) => acc + c.p, 0);
  return (
    <div class="space-y-0.5">
      {shown().map((c, i) => (
        <div class="tt-oddsbar flex justify-between gap-2 text-[11px] leading-tight px-1 rounded" style={{ '--tt-p': `${Math.min(100, c.p * 100)}%` }}>
          <PlayerName bracket={props.bracket} index={c.index} nav={props.nav} class={i === 0 ? 'text-text-primary font-semibold' : 'text-text-secondary'} />
          <span class="font-mono tabular-nums text-text-muted shrink-0">{(c.p * 100).toFixed(0)}%</span>
        </div>
      ))}
      <Show when={restP() > 0.005}>
        <div class="text-[9px] text-text-muted px-1">
          +{props.candidates.length - shown().length} others · {(restP() * 100).toFixed(0)}%
        </div>
      </Show>
    </div>
  );
}

/** Sortable column header — click to sort, click again to flip. */
export function SortHeader(props: {
  label: string;
  field: string;
  sort: Accessor<{ field: string; desc: boolean }>;
  setSort: (s: { field: string; desc: boolean }) => void;
  title?: string;
  class?: string;
  children?: JSX.Element;
}) {
  const active = () => props.sort().field === props.field;
  return (
    <th
      class={`py-1.5 px-2 cursor-pointer select-none hover:text-text-secondary transition-colors ${active() ? 'text-text-primary' : ''} ${props.class ?? ''}`}
      title={props.title}
      onClick={() =>
        props.setSort({
          field: props.field,
          desc: active() ? !props.sort().desc : true,
        })
      }
    >
      {props.label}
      <Show when={active()}>
        <span class="ml-0.5 text-[9px]">{props.sort().desc ? '▾' : '▴'}</span>
      </Show>
      {props.children}
    </th>
  );
}

/** Compare two rows by the active sort field, with a stable name tiebreak. */
export function bySort<T extends Record<string, unknown>>(sort: { field: string; desc: boolean }, nameOf: (row: T) => string) {
  return (a: T, b: T) => {
    const av = a[sort.field];
    const bv = b[sort.field];
    let cmp: number;
    if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
    else cmp = String(av ?? '').localeCompare(String(bv ?? ''));
    if (cmp === 0) return nameOf(a).localeCompare(nameOf(b));
    return sort.desc ? -cmp : cmp;
  };
}
