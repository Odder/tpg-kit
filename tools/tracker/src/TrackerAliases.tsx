import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { Button, Card } from '@tpg-kit/ui';
import { installedSite } from '@tpg-kit/shell';
import { usePageTitle } from '@tpg-kit/solid';
import type { AliasSuggestion } from '@tpg-kit/tracker';
import {
  trackerAliases,
  trackerByHandle,
  trackerReady,
  removeTrackerAlias,
  removeTrackerGroup,
  detectTrackerAliases,
  applyAliasSuggestion,
  initTracker,
} from '@tpg-kit/shell/tracker';

export function TrackerAliases() {
  usePageTitle('Tracker · Aliases', installedSite().name);
  onSettled(() => {
    void initTracker();
  });

  // Auto-detect state
  const [scanning, setScanning] = createSignal(false);
  const [scanned, setScanned] = createSignal(false);
  const [suggestions, setSuggestions] = createSignal<AliasSuggestion[]>([]);

  function scan() {
    setScanning(true);
    // Defer so the "Scanning…" state paints before the (synchronous) scan runs.
    setTimeout(() => {
      setSuggestions(detectTrackerAliases());
      setScanned(true);
      setScanning(false);
    }, 0);
  }

  function applySuggestion(s: AliasSuggestion) {
    void applyAliasSuggestion(
      s.canonical,
      s.members.map((m) => m.h),
    );
    setSuggestions((prev) => prev.filter((x) => x.canonical !== s.canonical));
  }

  function dismissSuggestion(s: AliasSuggestion) {
    setSuggestions((prev) => prev.filter((x) => x.canonical !== s.canonical));
  }

  function applyAll() {
    for (const s of suggestions())
      void applyAliasSuggestion(
        s.canonical,
        s.members.map((m) => m.h),
      );
    setSuggestions([]);
  }

  // Display name for a handle (falls back to the raw handle when not indexed).
  const nameOf = (handle: string) => trackerByHandle().get(handle)?.d ?? handle;
  const countOf = (handle: string) => trackerByHandle().get(handle)?.n ?? 0;

  const groups = createMemo(() =>
    Object.entries(trackerAliases())
      .map(([c, members]) => ({ canonical: c, members }))
      .sort((a, b) => nameOf(a.canonical).localeCompare(nameOf(b.canonical))),
  );

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-2xl mx-auto px-4 py-6 space-y-4">
        <div>
          <h1 class="text-lg font-semibold text-text-primary">User Aliases</h1>
          <p class="text-sm text-text-muted mt-1">
            Merge handle variants (typos, flag emoji, renames) into one person. Aliased handles' guesses are combined wherever a player is searched or plotted.
          </p>
        </div>

        <Card title="Auto-detect aliases" level={1}>
          <div class="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={scan} disabled={!trackerReady() || scanning()}>
              <Show when={scanning()} fallback="Scan for likely aliases">
                Scanning…
              </Show>
            </Button>
            <Show when={suggestions().length > 0}>
              <Button size="sm" class="!bg-accent-purple hover:!bg-accent-purple/80" onClick={applyAll}>
                Merge all ({suggestions().length})
              </Button>
            </Show>
          </div>

          <Show when={!trackerReady()}>
            <p class="text-sm text-text-muted mt-3">Import a dataset first to scan for aliases.</p>
          </Show>

          <Show when={scanned() && !scanning() && suggestions().length === 0 && trackerReady()}>
            <p class="text-sm text-text-muted mt-3">No likely alias groups found among ungrouped players.</p>
          </Show>

          <Show when={suggestions().length > 0}>
            <div class="mt-3 space-y-2">
              {/* A suggestion is kept by its primary handle, and a handle in it by itself: another scan finds the same ones as new objects. */}
              <For each={suggestions()} keyed={(s) => s.canonical}>
                {(s) => (
                  <div class="rounded-lg border border-white/10 bg-bg-tertiary/40 p-3">
                    <div class="flex items-center justify-between gap-2 mb-2">
                      <div class="text-sm font-medium text-text-primary truncate min-w-0">
                        {s().members[0].d}
                        <span class="text-[11px] text-text-muted font-normal">
                          {' '}
                          · {s().members.length} handles · {s().totalPoints.toLocaleString('en-US')} guesses
                        </span>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <button class="text-xs text-accent-purple hover:underline" onClick={() => applySuggestion(s())}>
                          Merge
                        </button>
                        <button class="text-xs text-text-muted hover:text-text-primary" onClick={() => dismissSuggestion(s())}>
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <div class="flex flex-wrap gap-1.5">
                      <For each={s().members} keyed={(m) => m.h}>
                        {(m, i) => (
                          <span
                            class={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
                              i() === 0 ? 'bg-accent-purple/20 border-accent-purple/40 text-text-primary' : 'bg-bg-tertiary border-white/10 text-text-secondary'
                            }`}
                          >
                            {m().d}
                            <span class="text-[10px] text-text-muted">{m().n.toLocaleString('en-US')}</span>
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <p class="text-xs text-text-muted mt-3">
            Groups likely variants of one person — digit suffixes, flag emoji, and typos. Review each before merging; the highlighted handle (most guesses)
            becomes the primary.
          </p>
        </Card>

        <Card title={`Alias groups (${groups().length})`} level={1}>
          <Show
            when={groups().length > 0}
            fallback={
              <p class="text-sm text-text-muted">
                No aliases yet.
                <Show when={trackerReady()}> Run a scan above to find likely groups, or merge suggestions from the Explore tab.</Show>
              </p>
            }
          >
            <div class="space-y-3">
              {/* The groups are listed anew at every change to the aliases: a group is kept by its primary handle,
                  so removing one alias leaves every group's card, and the buttons in it, where they were. */}
              <For each={groups()} keyed={(g) => g.canonical}>
                {(g) => (
                  <div class="rounded-lg border border-white/10 bg-bg-tertiary/40 p-3">
                    <div class="flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <div class="text-sm font-medium text-text-primary truncate">{nameOf(g().canonical)}</div>
                        <Show when={trackerReady() && countOf(g().canonical) > 0}>
                          <div class="text-[11px] text-text-muted">{countOf(g().canonical).toLocaleString('en-US')} guesses</div>
                        </Show>
                      </div>
                      <button
                        class="text-xs text-text-muted hover:text-accent-red transition-colors shrink-0"
                        onClick={() => removeTrackerGroup(g().canonical)}
                        title="Remove the whole group"
                      >
                        Remove group
                      </button>
                    </div>
                    <div class="mt-2 flex flex-wrap gap-1.5">
                      <For each={g().members}>
                        {(member) => (
                          <span class="inline-flex items-center gap-1 rounded-full bg-accent-purple/15 border border-accent-purple/30 pl-2.5 pr-1 py-0.5 text-xs text-text-secondary">
                            {nameOf(member)}
                            <button
                              class="w-4 h-4 inline-flex items-center justify-center rounded-full hover:bg-white/10 text-text-muted hover:text-text-primary"
                              onClick={() => removeTrackerAlias(g().canonical, member)}
                              title="Remove this alias"
                            >
                              ×
                            </button>
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Card>
      </div>
    </div>
  );
}

export default TrackerAliases;
