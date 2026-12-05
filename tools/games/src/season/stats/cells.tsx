// Small cell pieces the stat tables share.

import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import { FlagName } from '@tpg-kit/ui';
import { continentColor } from '@tpg-kit/board';
import { FINDER_COLOR } from '../state';

/** Where names and round numbers lead: a player's game log, a round on the map. */
export interface StatsLinks {
  player: (name: string) => string;
  round: (n: number) => string;
}

export function PlayerLink(props: { name: string; links: StatsLinks; aka?: string }) {
  return (
    <span class="inline-flex items-baseline gap-1.5 max-w-[9rem] sm:max-w-[13rem] min-w-0">
      <A
        href={props.links.player(props.name)}
        class="truncate text-text-primary font-medium hover:text-accent-yellow hover:underline underline-offset-2"
        title={props.aka ? `${props.name} (${props.aka})` : props.name}
      >
        <FlagName text={props.name} />
      </A>
      <Show when={props.aka}>
        <span class="truncate text-[11px] text-text-muted hidden sm:inline">{props.aka}</span>
      </Show>
    </span>
  );
}

export function RoundLink(props: { n: number; links: StatsLinks; label?: string }) {
  return (
    <A
      href={props.links.round(props.n)}
      class="font-semibold text-yellow-200 hover:underline underline-offset-2"
      title={props.label ? `Round ${props.n} · ${props.label} · open on the map` : `Round ${props.n} on the map`}
    >
      R{props.n}
    </A>
  );
}

/** A 0–1 share as a short bar plus its number. */
export function RateBar(props: { value: number; text?: string; tick?: number; width?: number }) {
  const w = () => props.width ?? 56;
  return (
    <span class="inline-flex items-center gap-2 justify-end">
      <span class="relative inline-block h-1.5 rounded-full bg-white/[0.08]" style={{ width: `${w()}px` }} aria-hidden="true">
        <span class="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(1, Math.max(0, props.value)) * 100}%`, background: FINDER_COLOR }} />
        <Show when={props.tick != null}>
          <span class="absolute -top-[3px] w-px h-3 bg-slate-400" style={{ left: `${props.tick! * 100}%` }} />
        </Show>
      </span>
      <span class="w-10 text-right text-text-primary">{props.text ?? `${Math.round(props.value * 100)}%`}</span>
    </span>
  );
}

export function ContinentDot(props: { name: string }) {
  return <span class="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: continentColor(props.name) }} aria-hidden="true" />;
}

const TAG: Record<string, string> = {
  hot: 'bg-orange-500/15 text-orange-200',
  pole: 'bg-green-500/15 text-green-200',
  fivek: 'bg-accent-yellow/20 text-yellow-100',
  found: 'bg-accent-yellow/15 text-yellow-200',
  out: 'bg-red-500/15 text-red-200',
  muted: 'bg-white/10 text-text-secondary',
};

export function Tag(props: { kind: keyof typeof TAG; children: JSX.Element }) {
  return <span class={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${TAG[props.kind]}`}>{props.children}</span>;
}

/** A section's heading and its one-paragraph intro. */
export function SectionHead(props: { title: string; children?: JSX.Element }) {
  return (
    <div class="space-y-1.5">
      <h2 class="text-2xl font-bold text-text-primary">{props.title}</h2>
      <Show when={props.children}>
        <p class="text-sm text-text-secondary max-w-3xl leading-relaxed">{props.children}</p>
      </Show>
    </div>
  );
}
