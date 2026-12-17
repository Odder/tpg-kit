// The Bacon-number tab: pick two players and get the shortest chain of people
// who crossed paths between them — or pick one and see their ripple through
// the community.

import { createDeferred, createMemo, createSignal, For, Show } from 'solid-js';
import { Card, FlagText } from '@tpg-kit/ui';
import { identifyLocation } from '@tpg-kit/import';
import { useConnections, type Hop } from './state';
import { PlayerPicker } from './PlayerPicker';
import { HopBars, type HopRow } from './HopBars';
import { FROM_COLOR, TO_COLOR, LONER, rippleColor } from './paint';
import { formatMeters, joiningWithin } from './WithinCard';
import { ChainExplorer } from './ChainExplorer';
import { plural, formatCount } from './format';

export function PathPanel() {
  const c = useConnections();

  function surprise() {
    const b = c.graph();
    if (!b) return;
    const continent: number[] = [];
    for (let v = 0; v < b.label.length; v++) if (b.label[v] === 0) continent.push(v);
    if (continent.length < 2) return;
    const a = continent[Math.floor(Math.random() * continent.length)];
    let z = a;
    while (z === a) z = continent[Math.floor(Math.random() * continent.length)];
    c.setFrom(a);
    c.setTo(z);
  }

  return (
    <div class="space-y-2">
      <Card title="Degrees of separation">
        <div class="space-y-2">
          <PlayerPicker label="From" value={c.from()} color={FROM_COLOR} onChange={c.setFrom} exclude={c.to()} />
          <div class="flex items-center justify-between">
            <button
              class="flex items-center gap-1 text-[11px] text-text-muted hover:text-text-primary disabled:opacity-40"
              disabled={c.from() === null && c.to() === null}
              onClick={c.swap}
              title="Swap the two ends"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
              </svg>
              swap
            </button>
            <button class="text-[11px] text-accent-purple hover:underline" onClick={surprise}>
              Surprise me
            </button>
          </div>
          <PlayerPicker label="To" value={c.to()} color={TO_COLOR} onChange={c.setTo} exclude={c.from()} />
        </div>
      </Card>

      <Show when={c.from() === null && c.to() === null}>
        <div class="px-1 text-xs text-text-muted leading-relaxed space-y-2">
          <p>
            Every guess is a place someone has actually stood. When two players have stood in the same spot,
            they're linked — and links chain together, Kevin Bacon style.
          </p>
          <p>Pick two players to find the shortest chain between them, or just one to see how far their ripple reaches. You can also click anyone on the map.</p>
        </div>
      </Show>

      <Show when={c.from() !== null && c.to() === null}>
        <Ripple />
      </Show>

      <Show when={c.from() !== null && c.to() !== null}>
        <Show when={c.space()} fallback={<NoChain />}>
          <Chain />
          <ChainExplorer />
        </Show>
      </Show>
    </div>
  );
}

// ─── One player: how their connections ripple out ───────────────────────────

function Ripple() {
  const c = useConnections();
  const [showAll, setShowAll] = createSignal(false);

  const summary = createMemo(() => {
    const r = c.ripple(), from = c.from();
    if (!r || from === null) return null;
    const byHop: number[] = [];
    let out = 0, sum = 0, reach = 0, far = 0;
    for (let v = 0; v < r.length; v++) {
      const h = r[v];
      if (h < 0) { out++; continue; }
      if (h === 0) continue;
      byHop[h] = (byHop[h] ?? 0) + 1;
      sum += h; reach++;
      if (h > far) far = h;
    }
    const furthest: number[] = [];
    for (let v = 0; v < r.length && furthest.length < 4; v++) if (far && r[v] === far) furthest.push(v);
    return { byHop, out, mean: reach ? sum / reach : 0, reach, far, furthest };
  });

  const contacts = createMemo(() => {
    const g = c.g(), from = c.from();
    if (!g || from === null) return [];
    return [...g.adj.subarray(g.offsets[from], g.offsets[from + 1])].sort((a, b) => c.degree(b) - c.degree(a));
  });

  const rows = (): HopRow[] => {
    const s = summary();
    if (!s) return [];
    const rows: HopRow[] = [];
    for (let h = 1; h < s.byHop.length; h++) {
      rows.push({ label: plural(h, 'hop'), value: s.byHop[h] ?? 0, color: rippleColor(h) });
    }
    if (s.out) rows.push({ label: 'out of reach', value: s.out, color: LONER });
    return rows;
  };

  return (
    <Show when={summary()}>
      {s => (
        <Card title={`${c.nameOf(c.from()!)}'s ripple`}>
          <p class="text-xs text-text-secondary leading-relaxed">
            Has crossed paths with <span class="text-text-primary font-medium">{plural(contacts().length, 'player')}</span>
            <Show when={s().reach}>
              {' '}and reaches {plural(s().reach, 'player')} in at most {plural(s().far, 'hop')} —{' '}
              <span class="text-text-primary font-medium">{s().mean.toFixed(2)}</span> on average.
            </Show>
            <Show when={!s().reach}> — nobody yet. A bigger radius might help.</Show>
          </p>
          <Show when={rows().length}>
            <div class="mt-3">
              <HopBars rows={rows()} unit="players" />
            </div>
          </Show>
          <Show when={s().furthest.length}>
            <p class="text-[11px] text-text-muted mt-3">
              Furthest away:{' '}
              <For each={s().furthest}>
                {(p, i) => (
                  <>
                    {i() > 0 && ', '}
                    <button class="text-text-secondary hover:text-text-primary hover:underline" onClick={() => c.setTo(p)}>
                      {c.nameOf(p)}
                    </button>
                  </>
                )}
              </For>
            </p>
          </Show>
          <Show when={contacts().length}>
            <div class="mt-3 pt-2 border-t border-white/5">
              <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">Crossed paths with</div>
              <div class="flex flex-wrap gap-1">
                <For each={showAll() ? contacts() : contacts().slice(0, 18)}>
                  {p => (
                    <button
                      class="px-2 py-0.5 rounded-md text-[11px] bg-bg-tertiary/60 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary"
                      onClick={() => c.setTo(p)}
                      onMouseEnter={() => c.setHovered(p)}
                      onMouseLeave={() => c.setHovered(null)}
                      title={`Chain to ${c.nameOf(p)}`}
                    >
                      {c.nameOf(p)}
                    </button>
                  )}
                </For>
                <Show when={!showAll() && contacts().length > 18}>
                  <button class="px-2 py-0.5 text-[11px] text-accent-purple hover:underline" onClick={() => setShowAll(true)}>
                    +{contacts().length - 18} more
                  </button>
                </Show>
              </div>
            </div>
          </Show>
        </Card>
      )}
    </Show>
  );
}

// ─── Two players, no chain ──────────────────────────────────────────────────

function NoChain() {
  const c = useConnections();
  const where = (p: number) => {
    const k = c.islandOf(p);
    const size = c.islandSize(k);
    return size <= 1 ? "hasn't crossed anyone's path yet" : k === 0 ? 'is on the main continent' : `is on an island of ${size}`;
  };
  return (
    <Show when={c.graph() && c.from() !== c.to()}>
      <Card title="No chain">
        <p class="text-xs text-text-secondary leading-relaxed">
          These two have never been linked, however long the chain. {c.nameOf(c.from()!)} {where(c.from()!)},{' '}
          {c.nameOf(c.to()!)} {where(c.to()!)}.
        </p>
        <p class="text-[11px] text-text-muted mt-2">Try a bigger radius — islands tend to join the continent at around {formatMeters(joiningWithin())}.</p>
      </Card>
    </Show>
  );
}

// ─── The chain on show ──────────────────────────────────────────────────────

function Chain() {
  const c = useConnections();
  const count = () => c.space()?.count ?? 0;
  const rank = () => Math.min(c.chainRank(), Math.max(0, count() - 1));
  const step = (d: number) => c.setChainRank((rank() + d + count()) % count());
  const hopAt = (k: number): Hop | undefined => c.hops()?.[k];

  return (
    <Show when={c.space()}>
      {sp => (
        <Card title="The chain">
          <div class="flex items-baseline gap-3">
            <div class="text-4xl font-semibold text-text-primary tabular-nums leading-none">{sp().hops}</div>
            <div class="text-xs text-text-secondary leading-snug">
              {sp().hops === 1 ? 'hop — they crossed paths directly' : 'hops apart'}
              <Show when={c.allChains() > 1}>
                <div class="text-text-muted" title="Distinct by the people in them: two players who met at several spots are still one link">
                  {formatCount(c.allChains())} different chains
                </div>
              </Show>
            </div>
          </div>

          <Show when={count() > 1}>
            <div class="flex items-center gap-1 mt-3 text-[11px] text-text-secondary">
              <button class="p-1 rounded hover:bg-white/5 hover:text-text-primary" onClick={() => step(-1)} title="Previous chain">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <span class="tabular-nums">
                Chain {(rank() + 1).toLocaleString('en-US')} of {formatCount(count())}
                <Show when={c.pins().size}> pinned</Show>
              </span>
              <button class="p-1 rounded hover:bg-white/5 hover:text-text-primary" onClick={() => step(1)} title="Next chain">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                </svg>
              </button>
              <button
                class="ml-auto px-1.5 py-0.5 rounded hover:bg-white/5 hover:text-text-primary"
                onClick={() => c.setChainRank(Math.floor(Math.random() * count()))}
                title="Show a random one"
              >
                shuffle
              </button>
            </div>
          </Show>

          <ol class="mt-3">
            <For each={c.chain() ?? []}>
              {(p, k) => {
                const last = () => k() === (c.chain()?.length ?? 0) - 1;
                const pinned = () => c.pins().get(k()) === p;
                // Pinning someone every chain already passes through changes nothing.
                const pinnable = () => k() > 0 && !last() && (sp().layers[k()]?.length ?? 0) > 1;
                const dot = () => (k() === 0 ? FROM_COLOR : last() ? TO_COLOR : '#e2e8f0');
                return (
                  <li class="relative pl-5">
                    {/* Spine */}
                    <Show when={!last()}>
                      <span class="absolute left-[5px] top-3 bottom-0 w-px bg-white/15" />
                    </Show>
                    <span
                      class="absolute left-0 top-1 w-[11px] h-[11px] rounded-full border-2 border-bg-secondary"
                      style={{ 'background-color': dot() }}
                    />
                    <div class="group flex items-center gap-2 min-h-[20px]">
                      <span
                        class="text-sm text-text-primary truncate"
                        onMouseEnter={() => c.setHovered(p)}
                        onMouseLeave={() => c.setHovered(null)}
                      >
                        {c.nameOf(p)}
                      </span>
                      <Show when={pinnable() || pinned()}>
                        <button
                          class={`text-[10px] shrink-0 transition-opacity ${
                            pinned() ? 'text-accent-purple' : 'text-text-muted hover:text-accent-purple opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                          onClick={() => c.togglePin(k(), p)}
                          title={pinned() ? 'Unpin' : `Only show chains through ${c.nameOf(p)} here`}
                        >
                          {pinned() ? 'pinned ×' : 'pin'}
                        </button>
                      </Show>
                    </div>
                    <Show when={!last()}>
                      <HopDetail hop={hopAt(k())} />
                    </Show>
                  </li>
                );
              }}
            </For>
          </ol>
        </Card>
      )}
    </Show>
  );
}

/** One hop's line under the chain (exported for its test, which hands it a new hop straight after another). */
export function HopDetail(props: { hop: Hop | undefined }) {
  const c = useConnections();
  // Where they met, by name. It fills in after the rest of the hop, so the request never waits at a
  // boundary, and its answer says which hop it names: a new hop shows no name until its own is in.
  // A lookup that fails reads as no name (the line stays as it is without one), with a warning.
  const named = createDeferred<{ hop: Hop | undefined; name: string | null }>(
    () => {
      const hop = props.hop;
      if (!hop) return { hop, name: null };
      return identifyLocation(hop.at[0].lat, hop.at[0].lng).then(
        info => ({ hop, name: info?.formatted ?? null }),
        err => {
          console.warn('[connections] naming a meeting place failed', err);
          return { hop, name: null };
        },
      );
    },
    { loadingValue: { hop: undefined, name: null } },
  );
  const place = () => {
    const n = named();
    return n.hop === props.hop ? n.name : null;
  };

  return (
    <div class="pb-3 pt-0.5 text-[11px] text-text-muted leading-relaxed">
      <Show when={props.hop} fallback={<span class="animate-pulse">finding where they met…</span>}>
        {hop => (
          <>
            <button
              class="group inline-flex items-center gap-1 text-text-secondary hover:text-text-primary"
              title="Show on the map"
              onClick={() => c.setFlyTo({ center: { lat: (hop().at[0].lat + hop().at[1].lat) / 2, lng: (hop().at[0].lng + hop().at[1].lng) / 2 }, zoom: 16 })}
            >
              <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span>
                {hop().meters < 1 ? 'same spot' : `${formatMeters(hop().meters)} apart`}
                <Show when={place()}>
                  {name => (
                    <>
                      {' · '}
                      <FlagText text={name()} />
                    </>
                  )}
                </Show>
              </span>
            </button>
            <div class="truncate" title={`${hop().at[0].rounds.join(', ')} ↔ ${hop().at[1].rounds.join(', ')}`}>
              {hop().at[0].rounds[0] ?? '?'} ↔ {hop().at[1].rounds[0] ?? '?'}
            </div>
            <Show when={hop().more > 0}>
              <div>+ crossed paths in {plural(hop().more, 'other spot')}</div>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}
