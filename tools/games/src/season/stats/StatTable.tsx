// One sortable stat table: click a column to sort (the sort goes into the URL
// so a sorted table can be linked), pinned name columns while the rest scrolls
// sideways, and a CSV of exactly what's shown. Styled as the public board's
// results table (.lb-table) so the two read as one family.

import type { JSX } from '@solidjs/web';
import { createMemo, createSignal, For, Show, untrack } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
import { toCsv } from '@tpg-kit/import';
import { downloadFile } from '@tpg-kit/browser';

export type Dir = 'asc' | 'desc';

export interface Col<T> {
  key: string;
  label: string;
  /** Hover explanation of the column. */
  title?: string;
  align?: 'left' | 'right';
  /** What the column sorts by and exports; null and undefined sort last. */
  value: (row: T) => number | string | null | undefined;
  /** What the cell shows (defaults to the value). */
  cell?: (row: T) => JSX.Element;
  /** The CSV's heading when it needs more than the label: distances are in km there, whatever the page shows. */
  csvLabel?: string;
  /** CSV value when it differs from the sort value. */
  csv?: (row: T) => string | number | boolean | null | undefined;
  /** First direction when the column is picked (numbers default to high first). */
  first?: Dir;
  noSort?: boolean;
  /** Pin to the left edge while the table scrolls sideways (pinned columns come first). */
  pin?: boolean;
  /** The last pinned column carries the edge shadow. */
  pinEdge?: boolean;
  /** Fixed content width; a pinned column needs one unless it's the last pinned. */
  width?: string;
}

const PIN_BG = '#10101b';
/** .lb-table's horizontal cell padding, both sides. */
const CELL_PAD = '1.3rem';
const PIN_HEAD_BG = '#12121d';

export function StatTable<T>(props: {
  id: string;
  title: string;
  /** One line under the title: what the table is and how it's worked out. */
  about?: JSX.Element;
  cols: Col<T>[];
  rows: T[];
  sort: { key: string; dir: Dir };
  /** File stem for the CSV, e.g. "mystery-gauntlet-s1-standings". */
  csvName: string;
  rowStyle?: (row: T) => JSX.CSSProperties | undefined;
  /** Filters, shown beside the CSV button. */
  toolbar?: JSX.Element;
  empty?: string;
}) {
  const [params, setParams] = useSearchParams();
  // A linked sort (?sort=<table>.<column>.<dir>) wins over the default once, on open.
  const linked = () => {
    const raw = typeof params.sort === 'string' ? params.sort.split('.') : [];
    return raw[0] === props.id && props.cols.some((c) => c.key === raw[1] && !c.noSort) && (raw[2] === 'asc' || raw[2] === 'desc')
      ? { key: raw[1], dir: raw[2] as Dir }
      : null;
  };
  // Read once, never followed: after that the sort is kept here (it is written to the URL, never read back).
  const [sort, setSort] = createSignal(untrack(() => linked() ?? props.sort));

  const pick = (col: Col<T>) => {
    if (col.noSort) return;
    const cur = sort();
    const dir: Dir = cur.key === col.key ? (cur.dir === 'asc' ? 'desc' : 'asc') : (col.first ?? 'desc');
    setSort({ key: col.key, dir });
    setParams({ sort: `${props.id}.${col.key}.${dir}` }, { replace: true });
  };

  const sorted = createMemo(() => {
    const { key, dir } = sort();
    const col = props.cols.find((c) => c.key === key);
    if (!col) return props.rows;
    const sign = dir === 'asc' ? 1 : -1;
    return props.rows
      .map((row, i) => ({ row, i, v: col.value(row) }))
      .sort((a, b) => {
        const an = a.v == null || a.v === '',
          bn = b.v == null || b.v === '';
        if (an || bn) return an === bn ? a.i - b.i : an ? 1 : -1;
        const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v));
        return c * sign || a.i - b.i;
      })
      .map((x) => x.row);
  });

  const exportCsv = () => {
    const cols = props.cols.map((c) =>
      sorted().map((r) => {
        const v = c.csv ? c.csv(r) : c.value(r);
        return v == null ? '' : typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v);
      }),
    );
    downloadFile(
      toCsv(
        props.cols.map((c) => c.csvLabel ?? c.label),
        cols,
      ),
      `${props.csvName}.csv`,
      'text/csv;charset=utf-8',
    );
  };

  // Each pinned column sits right after the ones before it: their fixed widths plus padding.
  const pinLeft = createMemo(() => {
    const out = new Map<string, string>();
    let left = '0px';
    for (const c of props.cols) {
      if (!c.pin) continue;
      out.set(c.key, left);
      if (c.width) left = `calc(${left} + ${c.width} + ${CELL_PAD})`;
    }
    return out;
  });

  const pinStyle = (col: Col<T>, head: boolean): JSX.CSSProperties => ({
    'text-align': col.align ?? 'right',
    ...(col.pin
      ? {
          position: 'sticky',
          left: pinLeft().get(col.key),
          'z-index': head ? 30 : 10,
          'background-color': head ? PIN_HEAD_BG : PIN_BG,
          ...(col.pinEdge ? { 'box-shadow': '6px 0 12px -8px rgba(0,0,0,0.8)' } : {}),
        }
      : {}),
  });

  return (
    <section class="space-y-2" aria-labelledby={`${props.id}-title`}>
      <div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div class="min-w-0 space-y-0.5">
          <h3 id={`${props.id}-title`} class="text-sm font-semibold text-text-primary">
            {props.title} <span class="font-normal text-text-muted">· {props.rows.length}</span>
          </h3>
          <Show when={props.about}>
            <p class="text-xs text-text-secondary max-w-3xl leading-relaxed">{props.about}</p>
          </Show>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {props.toolbar}
          <button
            type="button"
            onClick={exportCsv}
            title={`Download this table as it's sorted${props.toolbar ? ' and filtered' : ''}`}
            class="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-xs text-text-secondary hover:text-text-primary hover:border-white/20"
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" />
            </svg>
            CSV
          </button>
        </div>
      </div>
      <div class="lb-table-scroll">
        <table class="lb-table">
          <thead>
            <tr>
              <For each={props.cols}>
                {(col) => {
                  const on = () => sort().key === col.key;
                  return (
                    <th
                      scope="col"
                      style={pinStyle(col, true)}
                      aria-sort={on() ? (sort().dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      title={col.title}
                    >
                      <Fixed width={col.width}>
                        <Show when={!col.noSort} fallback={col.label}>
                          <button
                            type="button"
                            onClick={() => pick(col)}
                            class={[
                              `inline-flex items-center gap-1 uppercase tracking-[0.12em] hover:text-text-primary ${on() ? 'text-accent-yellow' : ''}`,
                              { 'underline decoration-dotted underline-offset-4 decoration-white/30': !!col.title && !on() },
                            ]}
                          >
                            {col.label}
                            <Show when={on()}>
                              <span aria-hidden="true">{sort().dir === 'asc' ? '▲' : '▼'}</span>
                            </Show>
                          </button>
                        </Show>
                      </Fixed>
                    </th>
                  );
                }}
              </For>
            </tr>
          </thead>
          <tbody>
            <For
              each={sorted()}
              fallback={
                <tr>
                  <td colspan={props.cols.length} style={{ 'text-align': 'left' }} class="text-text-muted">
                    {props.empty ?? 'Nothing to show.'}
                  </td>
                </tr>
              }
            >
              {(row) => (
                <tr style={props.rowStyle?.(row)}>
                  <For each={props.cols}>
                    {(col) => (
                      <td class="tabular-nums" style={pinStyle(col, false)}>
                        <Fixed width={col.width}>{col.cell ? col.cell(row) : (col.value(row) ?? '–')}</Fixed>
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Table cells ignore widths; a block inside them doesn't. */
function Fixed(props: { width?: string; children: JSX.Element }) {
  return (
    <Show when={props.width} fallback={props.children}>
      <div style={{ width: props.width }}>{props.children}</div>
    </Show>
  );
}
