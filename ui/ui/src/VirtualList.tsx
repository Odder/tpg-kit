import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled } from 'solid-js';

/**
 * Fixed-row-height virtual list: renders only the rows in view (plus a little
 * overscan), so 200k rows cost the same as 30.
 */
export function VirtualList(props: {
  count: number;
  rowHeight: number;
  children: (index: number) => JSX.Element;
  class?: string;
  style?: JSX.CSSProperties;
  overscan?: number;
  /** Scroll so this index is visible when it changes. */
  scrollToIndex?: number | null;
  onRange?: (start: number, end: number) => void;
  ref?: (el: HTMLDivElement) => void;
}) {
  let el!: HTMLDivElement;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [height, setHeight] = createSignal(600);

  onSettled(() => {
    setHeight(el.clientHeight || 600);
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  });

  const range = createMemo(() => {
    const over = props.overscan ?? 6;
    const start = Math.max(0, Math.floor(scrollTop() / props.rowHeight) - over);
    const end = Math.min(props.count, Math.ceil((scrollTop() + height()) / props.rowHeight) + over);
    return { start, end };
  });

  const indices = createMemo(() => {
    const { start, end } = range();
    const out: number[] = [];
    for (let i = start; i < end; i++) out.push(i);
    return out;
  });

  createEffect(
    () => [range(), props.onRange] as const,
    ([{ start, end }, onRange]) => {
      onRange?.(start, end);
    },
  );

  createEffect(
    () => [props.scrollToIndex, props.rowHeight] as const,
    ([i, rowHeight]) => {
      if (i == null || i < 0 || !el) return;
      const top = i * rowHeight;
      const bottom = top + rowHeight;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    },
  );

  return (
    <div
      ref={(r) => {
        el = r;
        props.ref?.(r);
      }}
      class={props.class}
      data-virtual-list
      style={{ 'overflow-y': 'auto', position: 'relative', ...props.style }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: `${props.count * props.rowHeight}px`, position: 'relative' }}>
        <For each={indices()}>
          {(i) => (
            <div style={{ position: 'absolute', top: `${i * props.rowHeight}px`, left: 0, right: 0, height: `${props.rowHeight}px` }}>{props.children(i)}</div>
          )}
        </For>
      </div>
    </div>
  );
}
