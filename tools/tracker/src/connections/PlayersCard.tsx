// Who's in the graph: everyone in the tracker (with at least K points), or a
// hand-picked list built with the same player import the Mystery page uses —
// paste names or a Discord thread, or add one player from any dataset.

import { createSignal, For, onSettled, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { MAX_MIN_POINTS, useConnections } from './state';
import type { PlayerScope } from './roster';

export function PlayersCard() {
  const c = useConnections();
  const r = c.roster;
  const summary = () =>
    r.scope() === 'all'
      ? `Everyone in the tracker with ${c.minPoints()}+ points`
      : `My list · ${r.players().length} ${r.players().length === 1 ? 'player' : 'players'}`;

  return (
    <Card title="Players" collapsible storageKey="connections-players" collapsedContent={<p class="text-[11px] text-text-muted">{summary()}</p>}>
      <div class="flex gap-1 p-1 bg-bg-tertiary/50 rounded-lg">
        {(
          [
            ['all', 'All tracker players'],
            ['custom', 'My list'],
          ] as [PlayerScope, string][]
        ).map(([s, label]) => (
          <button
            class={`flex-1 px-2 py-1 rounded-md text-xs font-medium transition-colors ${
              r.scope() === s ? 'bg-accent-purple/80 text-white' : 'text-text-secondary hover:text-text-primary'
            }`}
            onClick={() => r.setScope(s)}
          >
            {label}
            <Show when={s === 'custom' && r.players().length}>
              <span class="ml-1 opacity-70 tabular-nums">{r.players().length}</span>
            </Show>
          </button>
        ))}
      </div>
      <div class="mt-3">
        <Show when={r.scope() === 'all'} fallback={<MyList />}>
          <MinPoints />
        </Show>
      </div>
    </Card>
  );
}

/**
 * Who counts as a player: anyone with at least K points (distinct guess
 * locations). Steppers apply at once; typing waits for a pause so "25" doesn't
 * rebuild at "2" first.
 */
function MinPoints() {
  const c = useConnections();
  const [draft, setDraft] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onSettled(() => () => clearTimeout(timer));

  const commit = (v: number) => {
    clearTimeout(timer);
    setDraft(null);
    if (Number.isFinite(v)) c.setMinPoints(v);
  };
  const type = (raw: string) => {
    setDraft(raw);
    clearTimeout(timer);
    timer = setTimeout(() => commit(Number(raw)), 400);
  };
  const excluded = () => c.people()?.excluded ?? 0;
  const stepBtn = 'w-6 h-6 rounded-md bg-bg-tertiary/60 text-text-secondary hover:text-text-primary disabled:opacity-30 leading-none';

  return (
    <div>
      <div class="flex items-center gap-1.5 text-[11px] text-text-secondary">
        <span>With at least</span>
        <button class={stepBtn} disabled={c.minPoints() <= 1} onClick={() => commit(c.minPoints() - 1)} aria-label="Fewer points">
          −
        </button>
        <input
          type="number"
          min={1}
          max={MAX_MIN_POINTS}
          value={draft() ?? c.minPoints()}
          onInput={(e) => type(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(Number(e.currentTarget.value));
          }}
          onBlur={(e) => {
            if (draft() !== null) commit(Number(e.currentTarget.value));
          }}
          class="w-12 bg-bg-tertiary border border-white/10 rounded-md px-1 py-0.5 text-center text-xs text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-accent-purple/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          aria-label="Minimum points a player needs to be included"
        />
        <button class={stepBtn} disabled={c.minPoints() >= MAX_MIN_POINTS} onClick={() => commit(c.minPoints() + 1)} aria-label="More points">
          +
        </button>
        <span>points</span>
      </div>
      <Show when={excluded()}>
        <p class="text-[11px] text-text-muted mt-1">
          {excluded().toLocaleString('en-US')} {excluded() === 1 ? 'player' : 'players'} with fewer left out.
        </p>
      </Show>
    </div>
  );
}

/** The hand-picked list: paste, add one, see who's in. */
function MyList() {
  const c = useConnections();
  const r = c.roster;
  const [text, setText] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [missed, setMissed] = createSignal<string[]>([]);
  const [pickerRun, setPickerRun] = createSignal(1);

  async function addPasted() {
    if (!text().trim() || busy()) return;
    setBusy(true);
    try {
      const unmatched = await r.addFromText(text());
      setMissed(unmatched);
      // Names that matched nobody stay in the box to fix up.
      setText(unmatched.join('\n'));
    } catch (err) {
      console.error('[connections] adding players failed', err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="space-y-2">
      <textarea
        class="w-full h-20 px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-purple/50 resize-none"
        placeholder="Player names, one per line — or paste a Discord thread to add everyone who posted"
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
      />
      <button
        class="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple/80 hover:bg-accent-purple text-white transition-colors disabled:opacity-40"
        disabled={!text().trim() || busy()}
        onClick={addPasted}
      >
        {busy() ? 'Loading their guesses…' : 'Add to my list'}
      </button>
      <Show when={missed().length}>
        <p class="text-[11px] text-accent-orange">
          No match for {missed().length === 1 ? 'this name' : `these ${missed().length} names`} — they're still in the box.
        </p>
      </Show>

      <details class="group">
        <summary class="text-[11px] text-text-secondary cursor-pointer hover:text-text-primary">+ Add one player from any dataset</summary>
        <div class="pt-2">
          {/* Remounted after each add: the picker holds one loaded dataset, a list wants the next. */}
          <Show when={pickerRun()} keyed>
            {(_run) => (
              <DataSourcePicker
                onDataLoaded={(points, source, name, id) => {
                  r.addFromPicker(points, source, name, id);
                  // The write lands once the picker's own handler is done, so it isn't taken away from under it.
                  if (name && points.length) setPickerRun((n) => n + 1);
                }}
              />
            )}
          </Show>
        </div>
      </details>

      <Show
        when={r.players().length}
        fallback={<p class="text-[11px] text-text-muted">Your list is empty — add a few players to see how they're connected.</p>}
      >
        <div class="pt-2 border-t border-white/5">
          <div class="flex items-center justify-between mb-1">
            <span class="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
              {r.players().length} {r.players().length === 1 ? 'player' : 'players'}
            </span>
            <button class="text-[11px] text-text-muted hover:text-accent-red" onClick={r.clear}>
              Clear list
            </button>
          </div>
          <div class="flex flex-wrap gap-1 max-h-40 overflow-y-auto">
            {/* A tracker player's points are read anew after an alias change: a chip is kept by its player's id. */}
            <For each={r.players()} keyed={(p) => p.id}>
              {(p) => (
                <span
                  class={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md text-[11px] bg-bg-tertiary/60 ${p().points.length ? 'text-text-secondary' : 'text-text-muted line-through'}`}
                  title={p().points.length ? `${p().points.length.toLocaleString('en-US')} points` : 'No points loaded — left out of the graph'}
                >
                  {p().name}
                  <span class="text-text-muted tabular-nums">{p().points.length.toLocaleString('en-US')}</span>
                  <button class="px-0.5 text-text-muted hover:text-accent-red" onClick={() => r.remove(p().id)} aria-label={`Remove ${p().name}`}>
                    ×
                  </button>
                </span>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
