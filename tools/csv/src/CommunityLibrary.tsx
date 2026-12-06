// Community Library — browse all user-uploaded CSVs.
//
// Browseable without login. Login is only required to manage your own CSV
// (over on the My CSV page).
//
// Phase 1 wires this against the mock backend. The "Use in analysis" button
// is wired up in Phase 4 when the DataSourcePicker learns about community
// CSVs as a third source type.

import { createDeferred, createEffect, createMemo, createSignal, For, Loading, Show } from 'solid-js';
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

/** The list as the Worker answered: its CSVs, or why it couldn't be read. */
interface Library {
  entries: CommunityCsvListEntry[];
  error: string | null;
}

/** A preview's points, and the CSV they're of. */
interface Preview {
  of: CommunityCsvListEntry | null;
  points: Point[];
}
const NO_PREVIEW: Preview = { of: null, points: [] };

export function CommunityLibrary() {
  const communityBackend = siteApi().community;
  usePageTitle('Community CSV Library', installedSite().name);
  const [search, setSearch] = createSignal('');
  const [sortKey, setSortKey] = createSignal<SortKey>('recent');
  const [previewEntry, setPreviewEntry] = createSignal<CommunityCsvListEntry | null>(null);

  // The list is asked for again whenever the auth state changes — anonymous and
  // authenticated requesters see different sets of CSVs. The answer says how it went (the page has
  // a line for a failure), and a failed one keeps the list that was there. It's read under the
  // <Loading> below, which shows its line again for each sign-in.
  const library = createMemo(async (last: Library | undefined): Promise<Library> => {
    const token = accessToken();
    try {
      return { entries: await communityBackend.listCsvs(token), error: null };
    } catch (e) {
      return { entries: last?.entries ?? [], error: e instanceof Error ? e.message : String(e) };
    }
  });
  // Warm the alias map so search can match owners' other spellings (offline-first): with each sign-in too.
  createEffect(
    () => accessToken(),
    () => {
      void ensureAliasMap();
    },
  );

  const filtered = createMemo(() => {
    const q = search().trim().toLowerCase();
    let list = library().entries;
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

  // The preview's points fill in: the map opens empty and gets them when they arrive. The answer
  // says which CSV it's of, so the map never shows the last preview's points under a new name. A
  // closed preview keeps the last answer.
  const preview = createDeferred<Preview>(
    (last) => {
      const entry = previewEntry();
      if (!entry) return last;
      return communityBackend.getCsv(entry.discord_id, accessToken()).then(
        (csv): Preview => ({ of: entry, points: csv ? parseCSV(csv) : [] }),
        (e): Preview => {
          console.warn('[community] the preview failed to load', e);
          return { of: entry, points: [] };
        },
      );
    },
    { loadingValue: NO_PREVIEW },
  );
  const previewPoints = () => {
    const entry = previewEntry();
    const answer = preview();
    return !entry || answer.of === entry ? answer.points : [];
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
        <Loading on={accessToken()} fallback={<div class="py-12 text-center text-text-muted text-sm">Loading…</div>}>
          <Show when={library().error}>
            {(error) => (
              <div class="px-4 py-3 rounded-md border border-accent-red/30 bg-accent-red/5 text-sm text-accent-red">Could not load library: {error()}</div>
            )}
          </Show>

          <Show when={!library().error && filtered().length === 0}>
            <div class="py-16 text-center">
              <div class="text-text-muted text-sm mb-2">{search() ? 'No CSVs match that search.' : 'No CSVs published yet.'}</div>
              <Show when={!search()}>
                <a href="/csv/mine" class="inline-block mt-2 text-sm font-medium text-accent-green hover:underline">
                  Be the first to share your dataset →
                </a>
              </Show>
            </div>
          </Show>

          <Show when={filtered().length > 0}>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              <For each={filtered()}>
                {(entry) => <CommunityCsvCard meta={entry} isOwn={entry.discord_id === currentUser()?.discord_id} onView={() => setPreviewEntry(entry)} />}
              </For>
            </div>
          </Show>
        </Loading>
      </div>

      <MapPreviewModal
        isOpen={previewEntry() !== null}
        onClose={() => setPreviewEntry(null)}
        title={previewEntry()?.display_name ?? 'Preview'}
        points={previewPoints()}
      />
    </div>
  );
}

export default CommunityLibrary;
