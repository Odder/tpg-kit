// The Connectors tab: who holds an island together. Each candidate is taken
// out in turn and every pair is re-measured; the list ranks people by how much
// further apart everyone else would end up. Exact, streamed as it settles.

import { createMemo, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { CONNECTOR_TOP, useConnections } from './state';
import { IslandPicker } from './IslandPicker';
import { STRANDED_COLOR, CONNECTOR_COLOR } from './paint';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const fmtDelta = (d: number) => (Number.isFinite(d) ? `+${d < 0.01 ? d.toFixed(3) : d.toFixed(2)}` : '∞');

export function ConnectorsPanel() {
  const c = useConnections();
  const progress = () => c.connectors();
  const ranked = () => progress()?.ranked ?? [];
  const top = () => {
    const r = ranked()[0];
    return r ? Math.max(1e-9, Number.isFinite(r.after - r.before) ? r.after - r.before : 1) : 1;
  };
  const selected = createMemo(() => ranked().find(r => r.person === c.connector()) ?? null);

  return (
    <div class="space-y-2">
      <Card title="Who holds it together">
        <IslandPicker />
        <p class="text-xs text-text-secondary leading-relaxed mt-3">
          I take each player out in turn and re-measure every chain. The ones at the top are the bridges: without
          them, everyone else ends up furthest apart.
        </p>
        <div class="mt-2 text-[11px] text-text-muted">
          <Show
            when={progress()?.phase === 'ranking' ? progress() : null}
            fallback={<span class="animate-pulse">Counting who sits on whose chains…</span>}
          >
            {ranking => (
              <Show
                when={ranking().done}
                fallback={<span class="animate-pulse">Re-measured {ranking().evaluated} players so far…</span>}
              >
                Exact — only {ranking().evaluated} of {ranking().candidates.toLocaleString('en-US')} could have made the top {CONNECTOR_TOP}, so those were all I had to re-measure.
              </Show>
            )}
          </Show>
        </div>
      </Card>

      <Show when={ranked().length}>
        <Card title="Key connectors">
          <div class="space-y-0.5 -mx-1">
            {/* The ranking arrives anew as it settles, several times a second: a row is kept by its person, so
                the one under the pointer stays the element it was. */}
            <For each={ranked()} keyed={(r) => r.person}>
              {(r, i) => {
                const delta = () => r().after - r().before;
                const active = () => c.connector() === r().person;
                return (
                  <button
                    class={`w-full text-left px-2 py-1.5 rounded-md transition-colors ${active() ? 'bg-white/10' : 'hover:bg-white/5'}`}
                    onClick={() => c.setConnector(active() ? null : r().person)}
                    onMouseEnter={() => c.setHovered(r().person)}
                    onMouseLeave={() => c.setHovered(null)}
                  >
                    <div class="flex items-center gap-2">
                      <span class="w-4 text-[11px] text-text-muted tabular-nums shrink-0">{i() + 1}</span>
                      <span class="text-sm text-text-primary truncate flex-1">{c.nameOf(r().person)}</span>
                      <Show when={r().cutOff > 0}>
                        <span
                          class="px-1.5 py-px rounded text-[10px] shrink-0"
                          style={{ color: STRANDED_COLOR, 'background-color': `${STRANDED_COLOR}22` }}
                          title="Players who'd lose touch with the rest of the island"
                        >
                          cuts off {r().cutOff}
                        </span>
                      </Show>
                      <span class="text-xs text-text-secondary tabular-nums shrink-0 w-12 text-right">{fmtDelta(delta())}</span>
                    </div>
                    <div class="ml-6 mt-1 h-1 rounded-full bg-bg-tertiary overflow-hidden">
                      <div
                        class="h-full rounded-full"
                        style={{ width: `${Math.min(100, (Number.isFinite(delta()) ? delta() / top() : 1) * 100)}%`, 'background-color': CONNECTOR_COLOR }}
                      />
                    </div>
                  </button>
                );
              }}
            </For>
          </div>
          <p class="text-[10px] text-text-muted mt-2 leading-relaxed">
            The number is how many hops the average separation grows without them. Anyone who'd lose touch entirely
            counts as infinitely far, so it's a harmonic average — a plain one would perversely shrink when a remote
            group drops off.
          </p>
        </Card>
      </Show>

      <Show when={selected()}>
        {r => (
          <Card title={`Without ${c.nameOf(r().person)}`}>
            <ul class="text-xs text-text-secondary space-y-1 leading-relaxed">
              <li>
                Separation grows from {r().before.toFixed(2)} to{' '}
                <span class="text-text-primary">{Number.isFinite(r().after) ? r().after.toFixed(2) : '∞'}</span> hops (harmonic average).
              </li>
              <li>
                Among those still linked, the plain average goes {r().meanBefore.toFixed(2)} → {r().meanAfter.toFixed(2)}.
              </li>
              <Show
                when={r().cutOff > 0}
                fallback={<li>Nobody gets cut off — there's always a way around, just a longer one.</li>}
              >
                <li>
                  <span style={{ color: STRANDED_COLOR }}>{plural(r().cutOff, 'player')}</span> would lose touch with the rest
                  ({plural(r().pairsLost, 'pair')} of players no longer linked at all).
                </li>
              </Show>
              <li>Sits on {Math.round(r().through).toLocaleString('en-US')} shortest chains between other players.</li>
            </ul>
            <Show when={c.stranded().size}>
              <div class="flex flex-wrap gap-1 mt-2 max-h-32 overflow-y-auto">
                <For each={[...c.stranded()]}>
                  {p => (
                    <span class="px-2 py-0.5 rounded-md text-[11px] bg-bg-tertiary/60 text-text-secondary">{c.nameOf(p)}</span>
                  )}
                </For>
              </div>
            </Show>
          </Card>
        )}
      </Show>
    </div>
  );
}
