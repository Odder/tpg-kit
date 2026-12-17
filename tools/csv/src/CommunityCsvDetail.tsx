// Community CSV detail — deep-link target for stable share links.
//
// URL: /csv/community/:id where :id is the uploader's Discord user ID.
// This is the page that "Copy share link" on My CSV produces, so it must
// stay browseable without login.

import { createDeferred, createMemo, createSignal, For, Loading, onCleanup, onSettled, Show } from 'solid-js';
import { useParams } from '@solidjs/router';
import { siteApi } from '@tpg-kit/shell/api';
import { ensureAliasMap, allNamesFor } from '@tpg-kit/shell/aliases';
import type { CommunityCsvMeta } from '@tpg-kit/client';
import { parseCSV } from '@tpg-kit/import';
import { CommunityMap } from '@tpg-kit/widgets';
import { MapPreviewModal } from '@tpg-kit/widgets';
import { VisibilityBadge } from '@tpg-kit/widgets';
import { CONTINENT_NAMES, type ContinentCode } from '@tpg-kit/geo';
import { getCountryName } from '@tpg-kit/geo';
import { CountryFlag } from '@tpg-kit/ui';
import { accessToken, isAuthenticated } from '@tpg-kit/shell/auth';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { ShareLinkButton } from '@tpg-kit/widgets';
import type { Point } from '@tpg-kit/geo';

function formatRelative(ms: number): string {
  const delta = Date.now() - ms;
  const sec = Math.floor(delta / 1000);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const month = Math.floor(day / 30);
  if (month < 12) return `${month}mo ago`;
  return `${Math.floor(month / 12)}y ago`;
}

/** What the Worker answered for a CSV: its card and its points, or neither (it isn't there, or isn't shared with the visitor). */
interface Answer {
  meta: CommunityCsvMeta | null;
  points: Point[];
}
const NOTHING: Answer = { meta: null, points: [] };

export function CommunityCsvDetail() {
  const communityBackend = siteApi().community;
  const params = useParams<{ id: string }>();
  const [previewOpen, setPreviewOpen] = createSignal(false);

  // The CSV: one request per page and session, read under the <Loading> below. A request that fails answers
  // like a CSV that isn't there, which the page has its own words for.
  const csv = createMemo((): Promise<Answer> => {
    const id = params.id;
    // Forward the user's token if they're logged in — required for them
    // to view their own private CSVs or any list-restricted CSVs they're
    // allowed on. The page follows the session: signing in (or out) here asks again, so a CSV
    // that's only for some people shows as soon as one of them has signed in.
    const token = accessToken();
    return Promise.all([communityBackend.getMeta(id, token), communityBackend.getCsv(id, token)]).then(
      ([meta, text]): Answer => ({ meta, points: text ? parseCSV(text) : [] }),
      (e): Answer => {
        console.warn('[community] the CSV failed to load', e);
        return NOTHING;
      },
    );
  });
  // The same answer for what never waits for it: the tab's title, the share button, the preview.
  const shown = createDeferred(() => csv(), { loadingValue: NOTHING });

  usePageTitle(() => {
    const m = shown().meta;
    return m ? `${m.display_name}'s CSV` : 'Community CSV';
  }, installedSite().name);

  // The canonical link to this CSV — same shape as the one "Share my CSV"
  // hands out on My CSV, so both point at exactly the same page.
  const shareUrl = () => `${window.location.origin}/csv/community/${params.id}`;

  // The owner's other known spellings (from the Discord alias map), minus the
  // name already shown. Empty when the map isn't loaded / user is signed out.
  const otherAliases = createMemo(() => {
    const m = csv().meta;
    if (!m) return [];
    const self = m.display_name.trim().toLowerCase();
    // allNamesFor puts the display name first; drop it, keep username + aliases.
    return allNamesFor(m.display_name, m.username).filter(n => n.trim().toLowerCase() !== self);
  });

  // The alias map, for the owner's other spellings: asked for as the page opens.
  onSettled(() => {
    void ensureAliasMap();
  });

  // A blob URL for the Download button, made from each answer. Its onCleanup revokes it when the
  // next answer replaces it or the page goes — otherwise we'd leak one blob URL per answer.
  const downloadUrl = createMemo(() => {
    const { meta, points } = csv();
    if (!meta || points.length === 0) return null;
    const url = URL.createObjectURL(new Blob([pointsToCsv(points)], { type: 'text/csv' }));
    onCleanup(() => URL.revokeObjectURL(url));
    return url;
  });

  return (
    <div class="h-full overflow-y-auto px-4 md:px-6 py-6 md:py-8">
      <div class="max-w-3xl mx-auto">
        {/* Top row: back out, or pass this CSV on. The share button lives
            outside the loading/error states because the link is good either
            way — and installed as a PWA there's no address bar to copy from. */}
        <div class="flex items-center justify-between gap-3 mb-3">
          <a
            href="/csv/community"
            class="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary"
          >
            ← Back to library
          </a>
          <ShareLinkButton
            class="shrink-0"
            url={shareUrl()}
            title={shown().meta ? `${shown().meta?.display_name}'s CSV` : 'A TPG community CSV'}
          />
        </div>

        <Loading on={[params.id, accessToken()]} fallback={<div class="py-12 text-center text-text-muted text-sm">Loading…</div>}>
          <Show when={!csv().meta}>
            <div class="p-6 rounded-lg border border-white/10 bg-bg-secondary text-center">
              <h1 class="text-lg font-semibold text-text-primary">Can't open this CSV</h1>
              <p class="text-sm text-text-secondary mt-1">
                <Show
                  when={isAuthenticated()}
                  fallback={
                    <>
                      Either it doesn't exist, or its uploader has restricted who
                      can see it. If you've been added to the allow list, sign in
                      with Discord to view it.
                    </>
                  }
                >
                  Either it doesn't exist or its uploader hasn't shared it with you.
                </Show>
              </p>
              <div class="mt-4 flex items-center justify-center gap-3">
                <a
                  href="/csv/community"
                  class="text-sm font-medium text-accent-green hover:underline"
                >
                  Browse the library →
                </a>
                <Show when={!isAuthenticated()}>
                  <a
                    href="/csv/mine"
                    class="text-sm font-medium text-text-secondary hover:text-text-primary"
                  >
                    Sign in
                  </a>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={csv().meta}>
            {meta => (
              <>
                <header class="mb-6">
                  <div class="flex items-center gap-3 flex-wrap">
                    <h1 class="text-2xl font-semibold text-text-primary">
                      {meta().display_name}
                    </h1>
                    <VisibilityBadge visibility={meta().visibility} size="md" />
                  </div>
                  <p class="text-xs text-text-muted mt-1">
                    Updated {formatRelative(meta().last_updated_ms)}
                  </p>
                  <Show when={otherAliases().length > 0}>
                    <p class="text-xs text-text-muted mt-1">
                      also known as{' '}
                      <span class="text-text-secondary">{otherAliases().join(', ')}</span>
                    </p>
                  </Show>
                </header>

                {/* Stats grid */}
                <div class="grid grid-cols-3 gap-3 mb-6">
                  <DetailStat
                    label="Points"
                    value={meta().point_count.toLocaleString('en-US')}
                  />
                  <DetailStat
                    label="Countries"
                    value={meta().country_count.toString()}
                  />
                  <DetailStat
                    label="Continents"
                    value={meta().continent_count.toString()}
                  />
                </div>

                {/* Inline map preview */}
                <Show when={csv().points.length > 0}>
                  <div class="mb-6">
                    <CommunityMap points={csv().points} class="h-96 w-full" showCountBadge />
                  </div>
                </Show>

                {/* Continents */}
                <Show when={meta().continents.length > 0}>
                  <div class="mb-5">
                    <h2 class="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
                      Continents
                    </h2>
                    <div class="flex flex-wrap gap-1.5">
                      <For each={meta().continents as ContinentCode[]}>
                        {code => (
                          <span class="px-2 py-0.5 rounded-md text-xs bg-white/5 border border-white/10 text-text-secondary">
                            {CONTINENT_NAMES[code] ?? code}
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                {/* Countries (with flag emojis) */}
                <Show when={meta().countries.length > 0}>
                  <div class="mb-6">
                    <h2 class="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
                      Countries
                    </h2>
                    <div class="flex flex-wrap gap-1.5">
                      <For each={meta().countries}>
                        {code => (
                          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs bg-white/5 border border-white/10 text-text-secondary">
                            <CountryFlag code={code} />
                            {getCountryName(code)}
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                {/* Actions */}
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-6">
                  <button
                    class="px-3 py-2 rounded-md text-sm font-medium border border-white/10 bg-bg-secondary hover:bg-white/5 text-text-primary transition-colors"
                    onClick={() => setPreviewOpen(true)}
                    disabled={csv().points.length === 0}
                  >
                    View fullscreen
                  </button>
                  <Show when={downloadUrl()}>
                    {url => (
                    <a
                      href={url()}
                      download={`${meta().display_name}.csv`}
                      class="px-3 py-2 rounded-md text-sm font-medium border border-white/10 bg-bg-secondary hover:bg-white/5 text-text-primary text-center transition-colors"
                    >
                      Download CSV
                    </a>
                    )}
                  </Show>
                </div>

                {/* Report: to the site's contact (D61), when it has one */}
                <Show when={installedSite().contact}>
                  {contact => (
                    <div class="p-3 rounded-lg border border-white/5 bg-bg-secondary/50 text-xs text-text-muted">
                      See a problem with this CSV? Hit up{' '}
                      <span class="text-accent-green font-mono">{contact()}</span>.
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>
        </Loading>
      </div>

      <Show when={shown().meta}>
        {meta => (
          <MapPreviewModal
            isOpen={previewOpen()}
            onClose={() => setPreviewOpen(false)}
            title={meta().display_name}
            points={shown().points}
          />
        )}
      </Show>
    </div>
  );
}

function DetailStat(props: { label: string; value: string }) {
  return (
    <div class="rounded-lg bg-bg-secondary border border-white/10 p-3">
      <div class="text-[11px] uppercase tracking-wider text-text-muted">
        {props.label}
      </div>
      <div class="text-xl font-semibold text-text-primary mt-0.5">{props.value}</div>
    </div>
  );
}

/** Re-emit Point[] back to CSV for download. Mirrors the helper in MyCsv. */
function pointsToCsv(points: Point[]): string {
  if (points.length === 0) return 'lat,lng\n';
  const metaKeys = new Set<string>();
  for (const p of points) {
    if (p.metadata) for (const k of Object.keys(p.metadata)) metaKeys.add(k);
  }
  const sortedMetaKeys = [...metaKeys].sort();

  const headers = ['lat', 'lng'];
  if (points.some(p => p.description)) headers.push('description');
  if (points.some(p => p.radius != null)) headers.push('radius');
  for (const k of sortedMetaKeys) headers.push(k);

  const escape = (value: string): string =>
    /[",\n\r]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

  const lines: string[] = [headers.join(',')];
  for (const p of points) {
    const row: string[] = [String(p.lat), String(p.lng)];
    if (headers.includes('description')) row.push(escape(p.description ?? ''));
    if (headers.includes('radius')) row.push(p.radius != null ? String(p.radius) : '');
    for (const k of sortedMetaKeys) {
      const v = p.metadata?.[k];
      row.push(v == null ? '' : escape(String(v)));
    }
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

export default CommunityCsvDetail;
