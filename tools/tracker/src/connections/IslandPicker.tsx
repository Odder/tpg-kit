// Which island the analysis tabs look at: the continent by default, or any
// island big enough to have a shape (three or more players).

import { createMemo, For } from 'solid-js';
import { useConnections } from './state';

export function IslandPicker() {
  const c = useConnections();
  const options = createMemo(() => {
    const b = c.graph();
    if (!b) return [];
    const first = new Map<number, number>();
    for (let v = 0; v < b.label.length; v++) if (!first.has(b.label[v])) first.set(b.label[v], v);
    return b.sizes
      .map((size, k) => ({ k, size, label: k === 0 ? `The continent (${size.toLocaleString('en-US')})` : `${c.nameOf(first.get(k)!)}'s island (${size})` }))
      .filter((o) => o.size >= 3);
  });

  return (
    <select
      class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent-purple/50"
      value={c.island()}
      onChange={(e) => c.setIsland(Number(e.currentTarget.value))}
    >
      <For each={options()}>{(o) => <option value={o.k}>{o.label}</option>}</For>
    </select>
  );
}
