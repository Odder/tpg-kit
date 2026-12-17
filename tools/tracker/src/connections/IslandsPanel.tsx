// The Islands tab: the community split into groups that are linked among
// themselves but never to anyone outside — one big continent, a scattering of
// islands, and the loners who haven't crossed anyone's path yet.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { useConnections } from './state';
import { islandColor } from './paint';

const PAGE = 25;

export function IslandsPanel() {
  const c = useConnections();
  const [shown, setShown] = createSignal(PAGE);

  /** Members of every island, biggest first (people already sorted by activity). */
  const members = createMemo(() => {
    const b = c.graph();
    if (!b) return [];
    const out: number[][] = b.sizes.map(() => []);
    for (let v = 0; v < b.label.length; v++) out[b.label[v]].push(v);
    return out;
  });
  const islands = createMemo(() =>
    members()
      .map((m, k) => ({ k, m }))
      .filter((x) => x.k > 0 && x.m.length > 1),
  );
  const loners = createMemo(() =>
    members()
      .filter((m) => m.length === 1)
      .map((m) => m[0]),
  );
  const total = () => c.people()?.count ?? 1;

  const toggle = (k: number) => c.setSpotlight(c.spotlight() === k ? null : k);
  const preview = (m: number[]) => {
    const names = m.slice(0, 3).map(c.nameOf).join(', ');
    return m.length > 3 ? `${names} +${m.length - 3}` : names;
  };

  return (
    <Show when={c.graph()}>
      {(b) => (
        <div class="space-y-2">
          <Card title="Islands">
            <p class="text-xs text-text-secondary leading-relaxed">
              Everyone on an island can reach everyone else on it through a chain of meetings — but nobody beyond.
            </p>
            <div class="grid grid-cols-3 gap-2 mt-3">
              <Stat value={1} label="continent" />
              <Stat value={islands().length} label={islands().length === 1 ? 'island' : 'islands'} />
              <Stat value={loners().length} label={loners().length === 1 ? 'loner' : 'loners'} />
            </div>

            <button
              class={`w-full mt-3 text-left px-3 py-2 rounded-lg border transition-colors ${
                c.spotlight() === 0 ? 'border-white/30 bg-white/5' : 'border-white/10 hover:bg-white/5'
              }`}
              onClick={() => toggle(0)}
            >
              <div class="flex items-center gap-2">
                <span class="w-2.5 h-2.5 rounded-full" style={{ 'background-color': islandColor(0, b().sizes[0]) }} />
                <span class="text-sm text-text-primary font-medium">The continent</span>
                <span class="ml-auto text-xs text-text-secondary tabular-nums">
                  {b().sizes[0].toLocaleString('en-US')} · {Math.round((b().sizes[0] / total()) * 100)}%
                </span>
              </div>
              <div class="mt-1.5 h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                <div class="h-full rounded-full" style={{ width: `${(b().sizes[0] / total()) * 100}%`, 'background-color': islandColor(0, b().sizes[0]) }} />
              </div>
            </button>
          </Card>

          <Show when={islands().length}>
            <Card title={`Islands (${islands().length})`}>
              <div class="space-y-0.5 -mx-1">
                <For each={islands().slice(0, shown())}>
                  {(isl) => (
                    <button
                      class={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors ${
                        c.spotlight() === isl.k ? 'bg-white/10' : 'hover:bg-white/5'
                      }`}
                      onClick={() => toggle(isl.k)}
                    >
                      <span class="w-2 h-2 rounded-full shrink-0" style={{ 'background-color': islandColor(isl.k, isl.m.length) }} />
                      <span class="text-xs text-text-secondary truncate flex-1">{preview(isl.m)}</span>
                      <span class="text-xs text-text-primary tabular-nums shrink-0">{isl.m.length}</span>
                    </button>
                  )}
                </For>
              </div>
              <Show when={islands().length > shown()}>
                <button class="mt-1 text-[11px] text-accent-purple hover:underline" onClick={() => setShown((s) => s + PAGE)}>
                  Show more
                </button>
              </Show>
            </Card>
          </Show>

          <Show when={loners().length}>
            <Card
              title={`Loners (${loners().length})`}
              collapsible
              defaultCollapsed
              storageKey="connections-loners"
              collapsedContent={<p class="text-[11px] text-text-muted">Haven't crossed anyone's path at this radius.</p>}
            >
              <div class="flex flex-wrap gap-1 max-h-48 overflow-y-auto">
                <For each={loners()}>
                  {(p) => (
                    <button class="px-2 py-0.5 rounded-md text-[11px] bg-bg-tertiary/60 text-text-secondary hover:text-text-primary" onClick={() => c.pick(p)}>
                      {c.nameOf(p)}
                    </button>
                  )}
                </For>
              </div>
            </Card>
          </Show>
        </div>
      )}
    </Show>
  );
}

function Stat(props: { value: number; label: string }) {
  return (
    <div class="rounded-lg bg-bg-tertiary/40 px-2 py-2 text-center">
      <div class="text-lg font-semibold text-text-primary tabular-nums leading-tight">{props.value.toLocaleString('en-US')}</div>
      <div class="text-[10px] text-text-muted uppercase tracking-wider">{props.label}</div>
    </div>
  );
}
