// The strip under the map for a picked submission: whose it is, where, the
// round, and how it placed.

import { Show, createMemo, createSignal } from 'solid-js';
import { copyToClipboard } from '@tpg-kit/browser';
import { usesOf } from '@tpg-kit/explorer';
import type { Explorer } from './state';
import { ClearButton, Country, PANEL, km, ordinal, roundTitle } from './ui';

export function DetailStrip(props: { ex: Explorer; row: number; onClose: () => void; onOpenRound: (r: number) => void; onLookAt: (row: number) => void }) {
  const ex = props.ex;
  const t = () => ex.table()!;
  const [copied, setCopied] = createSignal(false);
  const r = () => t().round[props.row];

  /** Other rounds the same spot was used in. */
  const others = createMemo(() => usesOf(t(), props.row).length - 1);

  const copy = () => {
    void copyToClipboard(`${t().lat[props.row]}, ${t().lng[props.row]}`).then((ok) => {
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    });
  };

  return (
    <div class={`${PANEL} flex items-center gap-3 pl-4 pr-2 py-2 text-sm max-w-full`}>
      <span class="w-2 h-2 rounded-full shrink-0" style={{ background: ex.rowColour(props.row) }} />
      <span class="text-text-primary font-medium truncate max-w-[10rem]">{t().persons[t().person[props.row]].name}</span>
      <Country places={ex.places()} id={ex.places()?.loc[t().loc[props.row]] ?? -1} short class="text-xs text-text-muted shrink-0" />
      <button
        type="button"
        class="text-xs text-text-secondary hover:text-text-primary truncate min-w-0"
        title="Open this round"
        onClick={() => props.onOpenRound(r())}
      >
        {roundTitle(t(), r())}
      </button>
      <Show when={!Number.isNaN(t().placing[props.row])}>
        <span class="text-xs text-text-secondary shrink-0">{ordinal(t().placing[props.row])}</span>
      </Show>
      <Show when={!Number.isNaN(t().dist[props.row])}>
        <span class="text-xs font-mono text-text-primary shrink-0">{km(t().dist[props.row])}</span>
      </Show>
      <Show when={others() > 0}>
        <button
          type="button"
          class="text-[11px] text-accent-purple hover:underline shrink-0"
          title="Every round this spot was used in"
          onClick={() => props.onLookAt(props.row)}
        >
          +{others()} other round{others() === 1 ? '' : 's'}
        </button>
      </Show>
      <button
        type="button"
        class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
        onClick={copy}
      >
        {copied() ? 'Copied' : 'Copy'}
      </button>
      <ClearButton onClick={props.onClose} title="Close" />
    </div>
  );
}
