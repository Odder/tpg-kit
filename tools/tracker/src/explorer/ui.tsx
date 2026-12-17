// Shared bits for the Explorer's panel: Proximity's glass panel and micro-caps
// label, one row style for every list, a view header, a stats line, country
// and round names, and the small icons.

import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { countryCodeToFlag } from '@tpg-kit/geo';
import { FlagText } from '@tpg-kit/ui';
import { formatDistance } from '@tpg-kit/shell/settings';
import { shortRound, shortSeason, type Places, type Table } from '@tpg-kit/explorer';

export const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';
export const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';
/** Every clickable list row. */
export const ROW = 'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.06] transition-colors';
/** Numbers in rows. */
export const NUM = 'text-[11px] font-mono tabular-nums text-text-secondary shrink-0';

export const km = (d: number) => (Number.isNaN(d) ? '—' : formatDistance(d));

/** "TPG Gauntlet · S3 · R7" */
export const roundTitle = (t: Table, r: number) => {
  const R = t.rounds[r];
  return `${t.games[R.game]} · ${shortSeason(R.season)} · ${shortRound(R.round)}`;
};

export const ordinal = (n: number) => {
  if (Number.isNaN(n)) return '';
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
};

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A country (by id in `places`) with its flag; nothing for the sea or before countries load. */
export function Country(props: { places: Places | null; id: number; class?: string; short?: boolean }) {
  const code = () => (props.places && props.id >= 0 ? props.places.codes[props.id] : '');
  const name = () => (props.places && props.id >= 0 ? props.places.names[props.id] : '');
  return (
    <Show when={code()}>
      <FlagText class={props.class} text={`${countryCodeToFlag(code())} ${props.short ? code() : name()}`} />
    </Show>
  );
}

/** The top of a view: what you're looking at, and its actions. */
export function ViewHeader(props: { title: JSX.Element; sub?: JSX.Element; dot?: string | null; right?: JSX.Element }) {
  return (
    <div class="flex items-start gap-2 px-3.5 pt-3 pb-1">
      <Show when={props.dot}>
        <span class="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: props.dot! }} />
      </Show>
      <div class="flex-1 min-w-0">
        <div class="text-sm font-semibold text-text-primary leading-snug">{props.title}</div>
        <Show when={props.sub}>
          <div class="text-xs text-text-muted mt-0.5">{props.sub}</div>
        </Show>
      </div>
      <Show when={props.right}>
        <div class="flex items-center gap-1 shrink-0">{props.right}</div>
      </Show>
    </div>
  );
}

/** "75 submissions · 75 rounds · 10 wins" */
export function Stats(props: { items: (string | false | null | undefined)[] }) {
  return <div class="px-3.5 pb-2 text-xs text-text-secondary">{props.items.filter(Boolean).join(' · ')}</div>;
}

/** A labelled block of rows. */
export function Section(props: { label: string; right?: JSX.Element; children: JSX.Element }) {
  return (
    <div class="pt-2">
      <div class="flex items-center gap-2 px-3.5 pb-1">
        <span class={SECTION_LABEL}>{props.label}</span>
        <Show when={props.right}>
          <span class="ml-auto">{props.right}</span>
        </Show>
      </div>
      <div class="px-1.5 space-y-px">{props.children}</div>
    </div>
  );
}

/** "Show 150 more" under a long list. */
export function MoreButton(props: { left: number; onClick: () => void }) {
  return (
    <Show when={props.left > 0}>
      <button type="button" class="w-full text-[11px] text-text-muted hover:text-text-primary py-2" onClick={() => props.onClick()}>
        Show more ({props.left.toLocaleString('en-US')} left)
      </button>
    </Show>
  );
}

export function Icon(props: { d: string; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class ?? 'w-3.5 h-3.5'}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      viewBox="0 0 24 24"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.d} />
    </svg>
  );
}

export const ICONS = {
  close: 'M6 18L18 6M6 6l12 12',
  back: 'M15 19l-7-7 7-7',
  chevronRight: 'M9 5l7 7-7 7',
  chevronLeft: 'M15 19l-7-7 7-7',
  chevronDown: 'M19 9l-7 7-7-7',
  chevronUp: 'M5 15l7-7 7 7',
  plus: 'M12 5v14M5 12h14',
  share: 'M8.6 13.5l6.8 3.9M15.4 6.6L8.6 10.5M21 5a3 3 0 11-6 0 3 3 0 016 0zM9 12a3 3 0 11-6 0 3 3 0 016 0zM21 19a3 3 0 11-6 0 3 3 0 016 0z',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 1114 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
  copy: 'M8 8h11v11H8zM5 16V5h11',
  download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14',
};

/** A small square icon button. */
export function IconButton(props: { d: string; title: string; onClick?: () => void; href?: string; disabled?: boolean }) {
  const cls = 'p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors disabled:opacity-30 disabled:pointer-events-none';
  return (
    <Show
      when={props.href}
      fallback={
        <button
          type="button"
          class={cls}
          title={props.title}
          aria-label={props.title}
          disabled={props.disabled}
          onClick={(e) => {
            e.stopPropagation();
            props.onClick?.();
          }}
        >
          <Icon d={props.d} />
        </button>
      }
    >
      {(href) => (
        <a class={cls} href={href()} title={props.title} aria-label={props.title}>
          <Icon d={props.d} />
        </a>
      )}
    </Show>
  );
}

/** A small round × button. */
export function ClearButton(props: { onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      class="p-1 rounded-full text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
      title={props.title}
      aria-label={props.title}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
    >
      <Icon d={ICONS.close} class="w-3 h-3" />
    </button>
  );
}

/** Who's ahead: the score at each end of a bar split in their colours. */
export function SplitBar(props: { a: number; b: number; colourA: string; colourB: string }) {
  const total = () => props.a + props.b;
  return (
    <Show when={total()}>
      <div class="mx-3.5 mb-2 flex items-center gap-2">
        <span class="text-sm font-mono font-semibold tabular-nums" style={{ color: props.colourA }}>
          {props.a}
        </span>
        <div class="flex-1 flex h-1.5 rounded-full overflow-hidden" aria-hidden="true">
          <span style={{ width: `${(100 * props.a) / total()}%`, background: props.colourA }} />
          <span style={{ width: `${(100 * props.b) / total()}%`, background: props.colourB }} />
        </div>
        <span class="text-sm font-mono font-semibold tabular-nums" style={{ color: props.colourB }}>
          {props.b}
        </span>
      </div>
    </Show>
  );
}
