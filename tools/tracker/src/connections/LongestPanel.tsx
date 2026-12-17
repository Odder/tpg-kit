// The Longest tab: how far apart an island's players are — the longest
// shortest chains (its diameter), the spread of separations across every pair,
// and who sits at the centre and at the edges.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { useConnections } from './state';
import { IslandPicker } from './IslandPicker';
import { HopBars } from './HopBars';
import { rippleColor } from './paint';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function LongestPanel() {
  const c = useConnections();
  const [shown, setShown] = createSignal(8);

  const pairs = () => c.stats()?.histogram.reduce((a, b) => a + b, 0) ?? 0;
  const within = (h: number) => {
    const s = c.stats();
    if (!s || !pairs()) return 0;
    return (s.histogram.slice(1, h + 1).reduce((a, b) => a + b, 0) / pairs()) * 100;
  };

  /** Mean separation per member, for the centre / edge lists. */
  const ranked = createMemo(() => {
    const s = c.stats();
    if (!s || s.nodes.length < 2) return [];
    return [...s.nodes].map((p, i) => ({ p, mean: s.distSum[i] / (s.nodes.length - 1), ecc: s.eccentricity[i] }))
      .sort((a, b) => a.mean - b.mean);
  });

  function chain(a: number, b: number) {
    c.setFrom(a);
    c.setTo(b);
    c.setView('path');
  }

  return (
    <div class="space-y-2">
      <Card title="Furthest apart">
        <IslandPicker />
        <Show when={c.stats()} fallback={<p class="text-xs text-text-muted mt-3 animate-pulse">Measuring every pair…</p>}>
          {s => (
            <>
              <div class="flex items-baseline gap-3 mt-3">
                <div class="text-4xl font-semibold text-text-primary tabular-nums leading-none">{s().diameter}</div>
                <div class="text-xs text-text-secondary leading-snug">
                  hops between the two most distant players
                  <div class="text-text-muted">
                    {s().diameterPairCount === 1 ? 'just one pair is that far apart' : `${s().diameterPairCount.toLocaleString('en-US')} pairs are that far apart`}
                  </div>
                </div>
              </div>
              <div class="mt-3 space-y-0.5 -mx-1">
                <For each={s().diameterPairs.slice(0, shown())}>
                  {([a, b]) => (
                    <button
                      class="w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-left hover:bg-white/5"
                      onClick={() => chain(a, b)}
                      title="Show the chain"
                    >
                      <span class="text-text-primary truncate">{c.nameOf(a)}</span>
                      <span class="text-text-muted shrink-0">↔</span>
                      <span class="text-text-primary truncate">{c.nameOf(b)}</span>
                    </button>
                  )}
                </For>
              </div>
              <Show when={s().diameterPairs.length > shown()}>
                <button class="mt-1 text-[11px] text-accent-purple hover:underline" onClick={() => setShown(n => n + 20)}>
                  Show more
                </button>
              </Show>
            </>
          )}
        </Show>
      </Card>

      <Show when={c.stats()}>
        {s => (
          <>
            <Card title="Everyone, pair by pair">
              <p class="text-xs text-text-secondary leading-relaxed">
                Across all {pairs().toLocaleString('en-US')} pairs, players are{' '}
                <span class="text-text-primary font-medium">{s().meanDistance.toFixed(2)} hops</span> apart on average.{' '}
                {within(3).toFixed(0)}% are within 3 hops
                <Show when={s().diameter > 6}>, and {within(6).toFixed(1)}% within six degrees</Show>.
              </p>
              <div class="mt-3">
                <HopBars
                  unit="pairs"
                  rows={s().histogram.slice(1).map((v, i) => ({ label: plural(i + 1, 'hop'), value: v, color: rippleColor(i + 1) }))}
                />
              </div>
            </Card>

            <Card title="Centre and edges" collapsible storageKey="connections-centre">
              <div class="grid grid-cols-2 gap-3">
                <PeopleList title="Most central" people={ranked().slice(0, 5)} onPick={p => { c.setFrom(p); c.setTo(null); c.setView('path'); }} />
                <PeopleList title="Most remote" people={ranked().slice(-5).reverse()} onPick={p => { c.setFrom(p); c.setTo(null); c.setView('path'); }} />
              </div>
              <p class="text-[10px] text-text-muted mt-2">Average hops to everyone else on the island.</p>
            </Card>
          </>
        )}
      </Show>
    </div>
  );
}

function PeopleList(props: { title: string; people: { p: number; mean: number }[]; onPick: (p: number) => void }) {
  const c = useConnections();
  return (
    <div class="min-w-0">
      <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">{props.title}</div>
      <For each={props.people}>
        {x => (
          <button
            class="w-full flex items-center gap-1 text-left text-xs py-0.5 hover:text-text-primary text-text-secondary"
            onClick={() => props.onPick(x.p)}
            onMouseEnter={() => c.setHovered(x.p)}
            onMouseLeave={() => c.setHovered(null)}
          >
            <span class="truncate flex-1">{c.nameOf(x.p)}</span>
            <span class="tabular-nums text-text-muted shrink-0">{x.mean.toFixed(2)}</span>
          </button>
        )}
      </For>
    </div>
  );
}
