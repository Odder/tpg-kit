import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import type { ComboOption } from '@tpg-kit/widgets';
import { ordinal } from '@tpg-kit/format';
import type { SeasonFile } from '@tpg-kit/board';

/** Small uppercase eyebrow. */
export function Label(props: { children: JSX.Element; accent?: boolean }) {
  return (
    <div class={`text-[11px] font-semibold uppercase tracking-[0.16em] ${props.accent ? 'text-accent-yellow' : 'text-text-secondary'}`}>{props.children}</div>
  );
}

export function Section(props: { label: string; accent?: boolean; children: JSX.Element }) {
  return (
    <section class="space-y-2">
      <Label accent={props.accent}>{props.label}</Label>
      {props.children}
    </section>
  );
}

export function StatTile(props: { label: string; value: JSX.Element; note?: string }) {
  return (
    <div class="rounded-lg bg-white/[0.04] px-3 py-2 min-w-0">
      <div class="text-[10px] uppercase tracking-[0.14em] text-text-secondary">{props.label}</div>
      <div class="text-lg font-semibold text-text-primary leading-tight">
        {props.value}
        <Show when={props.note}>
          <span class="ml-1 text-xs font-normal text-text-secondary">{props.note}</span>
        </Show>
      </div>
    </div>
  );
}

/** A plain-language finding with an optional small visual. */
export function Finding(props: { label: string; title: string; children?: JSX.Element; accent?: boolean }) {
  return (
    <section
      class={`rounded-xl border p-3.5 space-y-2 ${props.accent ? 'border-accent-yellow/25 bg-accent-yellow/[0.04]' : 'border-white/10 bg-white/[0.02]'}`}
    >
      <Label accent={props.accent}>{props.label}</Label>
      <div class="text-sm font-semibold text-text-primary leading-snug">{props.title}</div>
      {props.children}
    </section>
  );
}

/** The player picker's options: everyone, with how they finished and their Discord name. */
export function playerOptions(season: SeasonFile): ComboOption[] {
  return season.players.map((p) => {
    const status =
      season.winner === p.name
        ? 'winner'
        : p.status === 'alive'
          ? 'still in'
          : p.place
            ? `${ordinal(p.place)} · ${p.status === 'left' ? 'left' : 'out'} R${p.outRound}`
            : `${p.status === 'left' ? 'left' : 'out'} R${p.outRound}`;
    return {
      key: p.name,
      label: p.name,
      hint: p.aka ? `${p.aka} · ${status}` : status,
      ...(p.aka ? { aliases: [p.aka] } : {}),
    };
  });
}
