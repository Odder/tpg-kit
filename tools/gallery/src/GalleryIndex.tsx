// /gallery: every package's entries, grouped by package, with one search over them. "/" focuses the
// search. Once the entries are in, the page sets window.__gallery (what the browser run shoots) and
// data-gallery-ready on <html>.
import type { GalleryEntry } from '@tpg-kit/ui';
import { createDeferred, createEffect, createMemo, createSignal, For, Loading, onSettled, Show } from 'solid-js';
import { entryPath, loadAll, markError, markReady, PACKAGE_INFO, type PackageEntries, shotList } from './entries';
import { search } from './search';

const stateCount = (entries: readonly GalleryEntry[]) => entries.reduce((n, e) => n + e.states.length, 0);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The entries as they loaded, or why they didn't. */
type Loaded = { groups: PackageEntries[]; error: null } | { groups: null; error: unknown };

export default function GalleryIndex() {
  // The entries: one request, whose answer says how it went (the page has a line for a failure).
  // The list reads it under the <Loading> below, and the header's count reads a view of it that
  // never waits.
  const loaded = createMemo(
    (): Promise<Loaded> =>
      loadAll().then(
        (groups): Loaded => ({ groups, error: null }),
        (error): Loaded => ({ groups: null, error }),
      ),
  );
  const ready = createDeferred<Loaded | null>(() => loaded(), { loadingValue: null });
  const [query, setQuery] = createSignal('');
  const shown = createMemo(() => search(loaded().groups ?? [], query()));
  const totals = createMemo(() => {
    const entries = (ready()?.groups ?? []).flatMap((g) => g.entries);
    return `${plural(entries.length, 'entry', 'entries')}, ${plural(stateCount(entries), 'state', 'states')}`;
  });
  let input: HTMLInputElement | undefined;

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      e.preventDefault();
      input?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // The page says it's ready (or failed) once the answer is in: the effect waits for it.
  createEffect(
    () => loaded(),
    (answer) => {
      if (answer.groups) {
        window.__gallery = shotList(answer.groups);
        markReady();
      } else markError(answer.error);
    },
  );

  return (
    <div data-gallery-page class="h-full overflow-y-auto">
      <div class="max-w-5xl mx-auto px-4 py-6">
        <header class="mb-6 space-y-3">
          <div>
            <h1 class="text-2xl font-semibold text-text-primary">Gallery</h1>
            <p class="text-sm text-text-secondary">
              Every component of the kit in each of its states, at desktop and phone width.
              <Show when={ready()?.groups}> {totals()}.</Show>
            </p>
          </div>
          <input
            ref={input}
            type="search"
            aria-label="Search the gallery"
            placeholder="Search components, states and golden cases ( / )"
            class="w-full px-3 py-2 rounded-lg bg-bg-secondary border border-white/10 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue/50"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </header>

        <Loading fallback={<p class="text-sm text-text-muted">Loading the entries…</p>}>
          <Show when={loaded().groups} fallback={<p class="text-sm text-accent-red">I couldn't load the entries: {String(loaded().error)}</p>}>
            <Show when={shown().length > 0} fallback={<p class="text-sm text-text-muted">Nothing matches “{query().trim()}”.</p>}>
              <For each={shown()}>
                {(group) => (
                  <section class="mb-8">
                    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h2 class="text-lg font-semibold text-text-primary">{PACKAGE_INFO[group.pkg].name}</h2>
                      <span class="text-xs text-text-muted">
                        {plural(group.entries.length, 'entry', 'entries')} · {plural(stateCount(group.entries), 'state', 'states')}
                      </span>
                    </div>
                    <p class="mb-3 text-sm text-text-secondary">{PACKAGE_INFO[group.pkg].about}</p>
                    <div class="grid gap-2">
                      <For each={group.entries}>{(entry) => <EntryRow entry={entry} />}</For>
                    </div>
                  </section>
                )}
              </For>
            </Show>
          </Show>
        </Loading>
      </div>
    </div>
  );
}

function EntryRow(props: { entry: GalleryEntry }) {
  // What the coverage test counts it for, when that isn't just its title.
  const covers = () => {
    const c = props.entry.covers;
    if (c.length === 0) return 'Not one of the package’s exports';
    return c.length === 1 && c[0] === props.entry.title ? null : `Covers ${c.join(', ')}`;
  };
  return (
    <a href={entryPath(props.entry.id)} class="block rounded-lg border border-white/10 bg-bg-secondary px-4 py-3 transition-colors hover:border-accent-blue/40">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-medium text-text-primary">{props.entry.title}</span>
        <span class="font-mono text-xs text-text-muted">{props.entry.id}</span>
        <span class="ml-auto text-xs text-text-secondary">{plural(props.entry.states.length, 'state', 'states')}</span>
      </div>
      <Show when={props.entry.notes}>
        <p class="mt-1 text-sm text-text-secondary">{props.entry.notes}</p>
      </Show>
      <Show when={covers()}>{(text) => <p class="mt-1 text-xs text-text-muted">{text()}</p>}</Show>
    </a>
  );
}
