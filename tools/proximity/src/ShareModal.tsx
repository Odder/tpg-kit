import type * as maplibregl from 'maplibre-gl';
import { Portal } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { useLocation } from '@solidjs/router';
import { useIsMobile } from '@tpg-kit/solid';
import { encodeURLState, type URLState } from '@tpg-kit/links';
import { siteApi } from '@tpg-kit/shell/api';
import { shortLinkOrigin } from '@tpg-kit/shell';
import { getShareableSections, type ShareableSection } from './share-sections';
import { mode as closestMode, players as closestPlayers, singlePlayerData } from './stores/closest';
import { teams as midpointTeams } from './stores/analysis';

/** shortenUrl: the site's short links (its client's). */
const shortenUrl = (url: string) => siteApi().shortLinks.shorten(url);
/** The Shorten button's tooltip: where the site's short links live ("tpg.odder.dev" on Cellery). */
const shortenTitle = () => {
  const origin = shortLinkOrigin();
  return origin ? `Replace the long link with a short ${new URL(origin).host}/s/… URL` : 'Replace the long link with a short URL';
};

const toCoords = (pts: Array<{ lat: number; lng: number }>) => pts.map((p) => ({ lat: p.lat, lng: p.lng }));

/**
 * Shareable sections for the loaded players/datasets — the `pl=` (points) and
 * `pn=` (load-by-name) link capabilities. Reads the live page store so it
 * reflects whatever's currently loaded (round import, picked user, teams…).
 */
function buildPlayerSections(store: 'closest' | 'midpoint'): ShareableSection[] {
  if (store === 'closest') {
    const m = closestMode();
    if (m === 'multi') {
      const roster = closestPlayers.filter((p) => p.data.points.length > 0);
      if (roster.length === 0) return [];
      // A roster of picked users shares more usefully by name (full datasets,
      // compact link); anything else (a round import, CSVs) shares its points.
      if (roster.every((p) => p.data.source === 'user' && !!p.data.discordId)) {
        const names = roster.map((p) => p.name);
        return [
          {
            id: 'players',
            label: 'Players (by name)',
            group: 'Players',
            description: `${names.length} player${names.length !== 1 ? 's' : ''} — loads their full datasets`,
            available: true,
            state: { playerNames: names },
          },
        ];
      }
      const urlPlayers = roster.map((p) => ({ name: p.name, points: toCoords(p.data.points) }));
      const subs = urlPlayers.reduce((s, p) => s + p.points.length, 0);
      return [
        {
          id: 'players',
          label: 'Players',
          group: 'Players',
          description: `${roster.length} player${roster.length !== 1 ? 's' : ''}${subs > roster.length ? ` · ${subs} points` : ''}`,
          available: true,
          state: { players: urlPlayers },
        },
      ];
    }
    if (m === 'single') {
      const d = singlePlayerData();
      if (!d || d.points.length === 0) return [];
      if (d.source === 'user' && d.discordId && d.name) {
        return [
          {
            id: 'player',
            label: 'Player dataset',
            group: 'Players',
            description: `Load "${d.name}" by name (full dataset)`,
            available: true,
            state: { playerNames: [d.name] },
          },
        ];
      }
      return [
        {
          id: 'player',
          label: 'Dataset',
          group: 'Players',
          description: `${d.points.length} point${d.points.length !== 1 ? 's' : ''}`,
          available: true,
          state: { players: [{ name: d.name || 'Dataset', points: toCoords(d.points) }] },
        },
      ];
    }
    return [];
  }

  // Midpoint: share teams as a flat roster (the importer pairs each consecutive
  // two players back into a team).
  const active = midpointTeams.filter((t) => t.playerA.points.length > 0 && t.playerB.points.length > 0);
  if (active.length === 0) return [];
  const urlPlayers = active.flatMap((t) => [
    { name: t.playerA.name || `${t.name} · A`, points: toCoords(t.playerA.points) },
    { name: t.playerB.name || `${t.name} · B`, points: toCoords(t.playerB.points) },
  ]);
  const subs = urlPlayers.reduce((s, p) => s + p.points.length, 0);
  return [
    {
      id: 'players',
      label: 'Teams',
      group: 'Players',
      description: `${active.length} team${active.length !== 1 ? 's' : ''} · ${subs} points`,
      available: true,
      state: { players: urlPlayers },
    },
  ];
}

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  mapRef?: maplibregl.Map | null;
}

export function ShareModal(props: ShareModalProps) {
  const location = useLocation();
  // Determine which target store based on current page path
  const targetStore = () => (location.pathname.startsWith('/closest') ? ('closest' as const) : ('midpoint' as const));

  // Gather shareable sections when modal opens
  const sections = createMemo(() => {
    if (!props.isOpen) return [];
    return [...getShareableSections(targetStore(), props.mapRef), ...buildPlayerSections(targetStore())];
  });

  // The modal's own state starts over with the sections (on open, and when what's shareable
  // changes), and the handlers below write over it.
  /** A value that starts over as `initial` whenever the sections are gathered again. */
  const perOpening = <T,>(initial: () => T) =>
    createSignal<T>(() => {
      sections();
      return initial();
    });
  // Auto-check all available sections on open
  const [checked, setChecked] = createSignal<Set<string>>(() => new Set(sections().map((sec) => sec.id)));
  const [copied, setCopied] = perOpening(() => false);
  // The shortened URL, once minted. Cleared whenever the underlying link
  // changes (toggling a section, reopening) so we never show a stale short link.
  const [shortUrl, setShortUrl] = perOpening(() => '');
  const [shortening, setShortening] = perOpening(() => false);
  const [shortError, setShortError] = perOpening(() => '');

  // Group sections
  const groups = createMemo(() => {
    const map = new Map<string, ShareableSection[]>();
    for (const s of sections()) {
      const group = map.get(s.group) || [];
      group.push(s);
      map.set(s.group, group);
    }
    return Array.from(map.entries());
  });

  // Build URL from checked sections
  const shareUrl = createMemo(() => {
    const active = checked();
    const state: URLState = {};
    for (const section of sections()) {
      if (!active.has(section.id)) continue;
      Object.assign(state, section.state);
    }
    const query = encodeURLState(state);
    if (!query) return '';
    const base = `${window.location.origin}${location.pathname}`;
    return `${base}${query}`;
  });

  // What the user sees / copies: the short link once minted, else the full one.
  const displayUrl = createMemo(() => shortUrl() || shareUrl());

  function resetShort() {
    setShortUrl('');
    setShortError('');
    setShortening(false);
  }

  function toggleSection(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setCopied(false);
    // The link just changed — any existing short link no longer matches it.
    resetShort();
  }

  async function shortenLink() {
    const url = shareUrl();
    if (!url || shortening()) return;
    setShortening(true);
    setShortError('');
    try {
      setShortUrl(await shortenUrl(url));
    } catch (e) {
      setShortError(e instanceof Error ? e.message : 'Could not shorten link');
    } finally {
      setShortening(false);
    }
  }

  async function copyLink() {
    const url = displayUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const isMobile = useIsMobile();

  const handleBackdropClick = (e: MouseEvent) => {
    if (e.target === e.currentTarget) props.onClose();
  };

  createEffect(
    () => props.isOpen,
    (open) => {
      if (!open) return;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = '';
      };
    },
  );

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div
          class={`fixed inset-0 z-50 flex bg-black/60 backdrop-blur-sm ${isMobile() ? 'items-end' : 'items-center justify-center'}`}
          onClick={handleBackdropClick}
        >
          <div
            class={`bg-bg-secondary border border-white/10 shadow-2xl w-full overflow-hidden ${
              isMobile() ? 'rounded-t-2xl max-h-[90vh] animate-slide-up' : 'rounded-xl max-w-lg mx-4'
            }`}
          >
            {/* Handle for mobile */}
            <Show when={isMobile()}>
              <div class="flex justify-center pt-2">
                <div class="w-10 h-1 rounded-full bg-white/20" />
              </div>
            </Show>

            {/* Header */}
            <div class="flex items-center justify-between px-4 md:px-5 py-3 md:py-4 border-b border-white/10">
              <div class="flex items-center gap-2.5">
                <svg class="w-5 h-5 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
                  />
                </svg>
                <h2 class="text-lg font-semibold text-text-primary">Share View</h2>
              </div>
              <button class="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors" onClick={() => props.onClose()}>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Content */}
            <div class="px-5 py-4 max-h-[60vh] overflow-y-auto">
              <Show
                when={sections().length > 0}
                fallback={<p class="text-sm text-text-muted text-center py-6">Nothing to share — set a target, load players, or add an overlay first.</p>}
              >
                <p class="text-xs text-text-muted mb-4">Select what to include in the link:</p>

                <div class="space-y-4">
                  <For each={groups()}>
                    {([groupName, groupSections]) => (
                      <div>
                        <div class="text-[10px] font-medium text-text-muted uppercase tracking-wider mb-1.5">{groupName}</div>
                        <div class="space-y-1">
                          <For each={groupSections}>
                            {(section) => (
                              <label class="flex items-start gap-3 px-3 py-2 rounded-lg hover:bg-white/[0.03] cursor-pointer transition-colors">
                                <input
                                  type="checkbox"
                                  checked={checked().has(section.id)}
                                  onChange={() => toggleSection(section.id)}
                                  class="mt-0.5 rounded border-white/20"
                                />
                                <div class="min-w-0">
                                  <div class="text-sm text-text-primary">{section.label}</div>
                                  <div class="text-xs text-text-muted truncate">{section.description}</div>
                                </div>
                              </label>
                            )}
                          </For>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>

            {/* URL preview + actions */}
            <Show when={shareUrl()}>
              <div class="px-4 md:px-5 pt-4 border-t border-white/5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <div class="text-[10px] text-text-muted font-mono bg-bg-primary/50 rounded-lg px-3 py-2 truncate" title={displayUrl()}>
                  {displayUrl()}
                </div>
                <div class="flex items-center justify-between min-h-[16px] mt-2 mb-4">
                  <Show
                    when={shortError()}
                    fallback={<span class="text-[10px] text-text-muted">{shortUrl() ? 'Short link ready' : `${shareUrl().length} characters`}</span>}
                  >
                    <span class="text-[10px] text-accent-orange">{shortError()}</span>
                  </Show>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <button
                      class={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                        copied() ? 'bg-accent-green/20 text-accent-green' : 'bg-accent-blue text-white hover:bg-accent-blue/80'
                      }`}
                      onClick={copyLink}
                    >
                      <Show
                        when={copied()}
                        fallback={
                          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              stroke-width="2"
                              d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
                            />
                          </svg>
                        }
                      >
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                        </svg>
                      </Show>
                      {copied() ? 'Copied!' : 'Copy Link'}
                    </button>
                    <button
                      class="px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 disabled:opacity-50 disabled:cursor-default"
                      onClick={shortenLink}
                      disabled={shortening() || !!shortUrl()}
                      title={shortenTitle()}
                    >
                      <Show
                        when={shortUrl()}
                        fallback={
                          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              stroke-width="2"
                              d="M13.828 10.172a4 4 0 010 5.656l-3 3a4 4 0 01-5.656-5.656l1.5-1.5m6.656-1.828a4 4 0 010-5.656l3-3a4 4 0 015.656 5.656l-1.5 1.5"
                            />
                          </svg>
                        }
                      >
                        <svg class="w-4 h-4 text-accent-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                        </svg>
                      </Show>
                      {shortening() ? 'Shortening…' : shortUrl() ? 'Shortened' : 'Shorten'}
                    </button>
                  </div>
                  <button
                    class="px-4 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                    onClick={() => props.onClose()}
                  >
                    Close
                  </button>
                </div>
              </div>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

// The site's shareFallback slot (tool.ts) loads the default export: the nav's Share button opens it on a
// page that has no share of its own.
export default ShareModal;
