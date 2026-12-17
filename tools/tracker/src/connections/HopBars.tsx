// A small horizontal bar chart: one row per hop count, the bar's colour
// doubling as the legend for the map's ripple. Every row is labelled — with a
// handful of rows it reads as a table with bars, which is what it is.

import { For } from 'solid-js';

export interface HopRow {
  label: string;
  value: number;
  color: string;
  /** Hover text (falls back to the value). */
  title?: string;
  onClick?: () => void;
}

export function HopBars(props: { rows: HopRow[]; unit?: string }) {
  const max = () => Math.max(1, ...props.rows.map((r) => r.value));
  const total = () => props.rows.reduce((s, r) => s + r.value, 0) || 1;
  return (
    <div class="space-y-0.5">
      <For each={props.rows}>
        {(row) => (
          <div
            class={`group flex items-center gap-2 text-[11px] rounded px-1 -mx-1 py-0.5 ${row.onClick ? 'cursor-pointer hover:bg-white/5' : ''}`}
            title={row.title ?? `${row.value.toLocaleString('en-US')} ${props.unit ?? ''} (${((row.value / total()) * 100).toFixed(1)}%)`}
            onClick={() => row.onClick?.()}
          >
            <span class="w-16 shrink-0 text-text-secondary tabular-nums">{row.label}</span>
            <div class="flex-1 h-3 flex items-center">
              <div
                class="h-full rounded-r-[4px] transition-[width] duration-300 min-w-[2px]"
                style={{ width: `${(row.value / max()) * 100}%`, 'background-color': row.color }}
              />
            </div>
            <span class="w-14 shrink-0 text-right text-text-primary tabular-nums">{row.value.toLocaleString('en-US')}</span>
          </div>
        )}
      </For>
    </div>
  );
}
