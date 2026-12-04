// Community Library — browse all user-uploaded CSVs.
//
// Browseable without login. Login is only required to manage your own CSV
// (over on the My CSV page).
//
// Phase 1 wires this against the mock backend. The "Use in analysis" button
// is wired up in Phase 4 when the DataSourcePicker learns about community
// CSVs as a third source type.

import { Show, For, createSignal, createMemo, createEffect } from 'solid-js';
import { siteApi } from '@tpg-kit/shell/api';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import { CommunityCsvCard } from '@tpg-kit/widgets';
import { ShareLinkButton } from '@tpg-kit/widgets';
import { DisclaimerBanner } from '@tpg-kit/widgets';
import { MapPreviewModal } from '@tpg-kit/widgets';
import { parseCSV } from '@tpg-kit/import';
import { currentUser, accessToken, hasGuildData, userGuildIds } from '@tpg-kit/shell/auth';
import { ensureAliasMap, allNamesFor } from '@tpg-kit/shell/aliases';
import type { Point } from '@tpg-kit/geo';

type SortKey = 'recent' | 'points' | 'name';

export function CommunityLibrary() {
  const communityBackend = siteApi().community;
  usePageTitle('Community CSV Library', installedSite().name);
  const [entries, setEntries] = createSignal<CommunityCsvListEntry[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [search, setSearch] = createSignal('');
  const [sortKey, setSortKey] = createSignal<SortKey>('recent');
  const [previewEntry, setPreviewEntry] = createSignal<CommunityCsvListEntry | null>(null);
  const [previewPoints, setPreviewPoints] = createSignal<Point[]>([]);
  const [previewLoading, setPreviewLoading] = createSignal(false);

  // Re-fetch the list whenever the auth state changes — anonymous and
  // authenticated requesters see different sets of CSVs.
  createEffect(() => {
    const token = accessToken();
    setLoading(true);
    setLoadError(null);
    // Warm the alias map so search can match owners' other spellings (offline-first).
    void ensureAliasMap();
    void (async () => {
      try {
        const list = await communityBackend.listCsvs(token);
        setEntries(list);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    })();
  });

  const filtered = createMemo(() => {
    const q = search().trim().toLowerCase();
    let list = entries();
    if (q) {
      // Match the display name, username OR any alias, so searching one spelling
      // (an alias) finds a CSV published under another (its owner's username).
      list = list.filter((e) => allNamesFor(e.display_name, e.username).some((n) => n.toLowerCase().includes(q)));
    }
    const key = sortKey();
    if (key === 'recent') {
      list = [...list].sort((a, b) => b.last_updated_ms - a.last_updated_ms);
    } else if (key === 'points') {
      list = [...list].sort((a, b) => b.point_count - a.point_count);
    } else {
      list = [...list].sort((a, b) => a.display_name.localeCompare(b.display_name));
    }
    // "Yours first, nothing hidden": once we know the viewer's servers, float
    // CSVs tagged with a server they're in to the top (stable within the chosen
    // sort). Nothing is filtered out.
    if (hasGuildData()) {
      const mine = userGuildIds();
      const inMine = (e: CommunityCsvListEntry) => !!e.server && mine.has(e.server);
      list = [...list].sort((a, b) => Number(inMine(b)) - Number(inMine(a)));
    }
    return list;
  });

  const handleView = async (entry: CommunityCsvListEntry) => {
    setPreviewEntry(entry);
    setPreviewLoading(true);
    setPreviewPoints([]);
    try {
      const csv = await communityBackend.getCsv(entry.discord_id, accessToken());
      if (csv) setPreviewPoints(parseCSV(csv));
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div class="h-full overflow-y-auto px-4 md:px-6 py-6 md:py-8">
      <div class="max-w-5xl mx-auto">
        <header class="mb-6 flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h1 class="text-2xl font-semibold text-text-primary">Community</h1>
            <p class="text-text-secondary text-sm mt-1">
              CSVs other players have shared. Pick one, peek at it on the map, or drop it straight into your own analysis.
            </p>
          </div>
          {/* No address bar to copy from when the app is installed, so the
              link to the library gets its own button. */}
          <ShareLinkButton class="shrink-0 mt-1" title="TPG community CSV library" />
        </header>

        <div class="mb-5">
          <DisclaimerBanner />
        </div>

        {/* Filters row */}
        <div class="flex flex-col sm:flex-row gap-2 mb-5">
          <input
            type="text"
            placeholder="Search by name…"
            class="flex-1 px-3 py-2 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-green/40"
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <select
            class="px-3 py-2 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary focus:outline-none focus:border-accent-green/40"
            value={sortKey()}
            onChange={(e) => setSortKey(e.currentTarget.value as SortKey)}
          >
            <option value="recent">Recently updated</option>
            <option value="points">Most points</option>
            <option value="name">Name (A → Z)</option>
          </select>
        </div>

        {/* Content */}
        <Show when={loading()}>
          <div class="py-12 text-center text-text-muted text-sm">Loading…</div>
        </Show>

        <Show when={loadError()}>
          <div class="px-4 py-3 rounded-md border border-accent-red/30 bg-accent-red/5 text-sm text-accent-red">Could not load library: {loadError()}</div>
        </Show>

        <Show when={!loading() && !loadError() && filtered().length === 0}>
          <div class="py-16 text-center">
            <div class="text-text-muted text-sm mb-2">{search() ? 'No CSVs match that search.' : 'No CSVs published yet.'}</div>
            <Show when={!search()}>
              <a href="/csv/mine" class="inline-block mt-2 text-sm font-medium text-accent-green hover:underline">
                Be the first to share your dataset →
              </a>
            </Show>
          </div>
        </Show>

        <Show when={!loading() && filtered().length > 0}>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <For each={filtered()}>
              {(entry) => <CommunityCsvCard meta={entry} isOwn={entry.discord_id === currentUser()?.discord_id} onView={() => handleView(entry)} />}
            </For>
          </div>
        </Show>
      </div>

      <MapPreviewModal
        isOpen={previewEntry() !== null}
        onClose={() => setPreviewEntry(null)}
        title={previewEntry()?.display_name ?? 'Preview'}
        points={previewLoading() ? [] : previewPoints()}
      />
    </div>
  );
}

export default CommunityLibrary;
