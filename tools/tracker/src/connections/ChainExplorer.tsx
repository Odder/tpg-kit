// Every equally short chain between two players, browsable. Chains are
// distinct by the people in them — two players who met at several spots are
// still one link. Per hop: who could stand there and how many chains run
// through them (pin to narrow); below, the chains themselves, a page at a time.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { useConnections } from './state';
import { formatCount } from './format';

const PAGE = 10;
const CHIPS = 6;

export function ChainExplorer() {
  const c = useConnections();
  // Follow the chain on show — stepping through chains above moves the list too. The pager below sets it in between.
  const [page, setPage] = createSignal(() => Math.floor(c.chainRank() / PAGE));
  // Folded again for each new set of chains.
  const [expanded, setExpanded] = createSignal<ReadonlySet<number>>(() => {
    c.space();
    return new Set<number>();
  });

  const count = () => c.space()?.count ?? 0;
  const pages = () => Math.ceil(count() / PAGE);
  const rows = createMemo(() => {
    const sp = c.space();
    if (!sp) return [];
    const start = page() * PAGE;
    const n = Math.min(PAGE, Math.max(0, count() - start));
    return Array.from({ length: n }, (_, i) => ({ rank: start + i, chain: sp.chainAt(start + i) }));
  });
  const middleHops = () => Array.from({ length: Math.max(0, (c.space()?.hops ?? 0) - 1) }, (_, i) => i + 1);

  return (
    <Show when={c.allChains() > 1}>
      <Card title={`All ${formatCount(c.allChains())} chains`}>
        <p class="text-[11px] text-text-muted leading-relaxed">
          Every equally short chain, each a different line-up of people. Pin someone to keep only the chains through them.
        </p>

        <div class="mt-2 space-y-2">
          <For each={middleHops()}>
            {(k) => {
              const options = () => c.space()?.alternativesAt(k) ?? [];
              const open = () => expanded().has(k);
              const shown = () => (open() ? options() : options().slice(0, CHIPS));
              const forced = () => options().length === 1;
              return (
                <div>
                  <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                    Hop {k}
                    <Show when={forced()}>
                      <span class="normal-case font-normal tracking-normal"> · every chain goes through here</span>
                    </Show>
                  </div>
                  <div class="flex flex-wrap gap-1">
                    {/* The people at a hop are listed anew for every set of chains, a pin among what changes it: a
                        chip is kept by its person, so the one just pinned stays, with the focus on it. */}
                    <For each={shown()} keyed={(o) => o.person}>
                      {(o) => {
                        const pinned = () => c.pins().get(k) === o().person;
                        return (
                          <button
                            class={`px-2 py-0.5 rounded-md text-[11px] transition-colors ${
                              pinned()
                                ? 'bg-accent-purple/30 text-text-primary ring-1 ring-accent-purple/60'
                                : 'bg-bg-tertiary/60 text-text-secondary enabled:hover:text-text-primary enabled:hover:bg-bg-tertiary'
                            }`}
                            disabled={forced()}
                            onClick={() => c.togglePin(k, o().person)}
                            onMouseEnter={() => c.setHovered(o().person)}
                            onMouseLeave={() => c.setHovered(null)}
                            title={pinned() ? 'Unpin' : `${formatCount(o().chains)} chains go through ${c.nameOf(o().person)} here`}
                          >
                            {c.nameOf(o().person)}
                            <span class="ml-1 text-text-muted tabular-nums">{formatCount(o().chains)}</span>
                            <Show when={pinned()}>
                              <span class="ml-1">×</span>
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                    <Show when={!open() && options().length > CHIPS}>
                      <button class="px-2 py-0.5 text-[11px] text-accent-purple hover:underline" onClick={() => setExpanded((s) => new Set([...s, k]))}>
                        +{options().length - CHIPS} more
                      </button>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </div>

        <Show when={c.pins().size}>
          <div class="mt-2 flex items-center gap-2 text-[11px] text-text-secondary">
            <span>
              {formatCount(count())} of {formatCount(c.allChains())} go through the pinned {c.pins().size === 1 ? 'player' : 'players'}
            </span>
            <button class="ml-auto text-accent-purple hover:underline" onClick={c.clearPins}>
              clear
            </button>
          </div>
        </Show>

        <div class="mt-3 pt-2 border-t border-white/5 space-y-0.5 -mx-1">
          {/* A page's chains are listed anew with every set of chains: a row is kept by its rank. */}
          <For each={rows()} keyed={(row) => row.rank}>
            {(row) => {
              const active = () => row().rank === c.chainRank();
              return (
                <button
                  class={`w-full flex items-baseline gap-2 px-2 py-1 rounded-md text-left text-xs transition-colors ${active() ? 'bg-white/10' : 'hover:bg-white/5'}`}
                  onClick={() => c.setChainRank(row().rank)}
                  title={row().chain.map(c.nameOf).join(' → ')}
                >
                  <span class="w-8 shrink-0 text-[10px] text-text-muted tabular-nums text-right">{(row().rank + 1).toLocaleString('en-US')}</span>
                  {/* Wrap rather than truncate: where two chains differ may be at the end. */}
                  <span class={`leading-snug break-words min-w-0 ${active() ? 'text-text-primary' : 'text-text-secondary'}`}>
                    {row().chain.slice(1, -1).map(c.nameOf).join(' → ')}
                  </span>
                </button>
              );
            }}
          </For>
        </div>
        <Show when={pages() > 1}>
          <div class="flex items-center justify-between mt-1.5 text-[11px] text-text-muted">
            <button class="hover:text-text-primary disabled:opacity-30" disabled={page() === 0} onClick={() => setPage((p) => p - 1)}>
              ‹ prev
            </button>
            <span class="tabular-nums">
              {(page() * PAGE + 1).toLocaleString('en-US')}–{Math.min(count(), (page() + 1) * PAGE).toLocaleString('en-US')} of {formatCount(count())}
            </span>
            <button class="hover:text-text-primary disabled:opacity-30" disabled={page() >= pages() - 1} onClick={() => setPage((p) => p + 1)}>
              next ›
            </button>
          </div>
        </Show>
      </Card>
    </Show>
  );
}
