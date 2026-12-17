import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { Button, Card } from '@tpg-kit/ui';
import { RequireAuth, installedSite } from '@tpg-kit/shell';
import { TrackerPausedNotice } from '@tpg-kit/widgets';
import { settings, setSettings, autoUpdateTracker } from '@tpg-kit/shell/settings';
import { usePageTitle } from '@tpg-kit/solid';
import type { Facet } from '@tpg-kit/tracker';
import { exportZip, exportGeoJson, exportGameStateZip } from '@tpg-kit/tracker';
import {
  trackerIndex,
  trackerAliases,
  trackerSheetUrl,
  setTrackerSheetUrl,
  trackerMeta,
  trackerProgress,
  trackerImporting,
  startImport,
  cancelImport,
  clearTrackerData,
  initTracker,
  trackerFacets,
  trackerLoadingFacets,
  trackerFacetError,
  loadFacets,
  selectedTrackerCount,
  scopedServerFacets,
  isServerEnabled,
  isGameEnabled,
  toggleServer,
  toggleGame,
  setAllServers,
  setAllGames,
  visibleGameFacets,
  trackerOfficialGames,
  isOfficialGameEnabled,
  toggleOfficialGame,
  setAllOfficialGames,
  officialSelectedCount,
} from '@tpg-kit/shell/tracker';

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

/** YYYY-MM-DD stamp for export filenames, derived from the import date. */
function dateStamp(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function fmtDuration(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

export function TrackerSettings() {
  usePageTitle('Tracker · Settings', installedSite().name);
  onSettled(() => { void initTracker(); void loadFacets(); });

  const progress = trackerProgress;
  const pct = createMemo(() => {
    const p = progress();
    if (!p || p.total === 0) return 0;
    return Math.min(100, Math.round((p.completed / p.total) * 100));
  });

  const phaseLabel = createMemo(() => {
    const p = progress();
    if (!p) return '';
    switch (p.phase) {
      case 'trackers': return 'Reading trackers sheet…';
      case 'fetching': return p.message ?? `Fetching maps — ${p.completed.toLocaleString('en-US')} / ${p.total.toLocaleString('en-US')}`;
      case 'building': return 'Building player index…';
      case 'saving': return 'Saving locally…';
      case 'done': return 'Import complete';
      case 'error': return p.message ?? 'Import failed';
      case 'idle': return p.message ?? '';
      default: return '';
    }
  });

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-2xl mx-auto px-4 py-6 space-y-4">
        <div>
          <h1 class="text-lg font-semibold text-text-primary">Tracker Import</h1>
          <p class="text-sm text-text-muted mt-1">
            Build a player dataset from the community trackers sheet and the official TPG API,
            merged into one searchable set. Everything runs in your browser and is stored only on
            this device — nothing is uploaded.
          </p>
        </div>

        {/* Source */}
        <Card title="Trackers sheet" level={1}>
          <label class="block text-xs font-medium text-text-secondary mb-1.5">
            Public Google Sheet URL
          </label>
          <input
            type="text"
            class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-purple/50"
            value={trackerSheetUrl()}
            onInput={e => setTrackerSheetUrl(e.currentTarget.value)}
            placeholder="https://docs.google.com/spreadsheets/d/.../edit?gid=0"
          />
          <p class="text-xs text-text-muted mt-1.5">
            The sheet lists each game's Google My Maps link. It must be viewable by anyone with the link.
          </p>
        </Card>

        {/* What to import */}
        <Card title="What to import" level={1}>
          <Show
            when={trackerFacets()}
            fallback={
              <div class="space-y-2">
                <Show when={trackerLoadingFacets()} fallback={
                  <Button variant="secondary" size="sm" onClick={() => loadFacets(true)}>
                    Load servers &amp; games
                  </Button>
                }>
                  <p class="text-sm text-text-muted">Loading servers &amp; games…</p>
                </Show>
                <Show when={trackerFacetError()}>
                  <p class="text-xs text-accent-red">{trackerFacetError()}</p>
                </Show>
              </div>
            }
          >
            {(f) => (
              <div class="space-y-4">
                {/* The community trackers belong to their Discord servers, so this
                    whole section waits until we know which ones are yours. */}
                <RequireAuth
                  variant="inline"
                  needsServers
                  title="Sign in to import community trackers"
                  description="The trackers sheet is organised by Discord server, and you only get the ones you're in — so I need to know which servers those are."
                >
                  <div class="space-y-4">
                    <div class="flex items-center justify-between">
                      <p class="text-sm text-text-secondary">
                        Importing <span class="text-text-primary font-medium">{selectedTrackerCount().toLocaleString('en-US')}</span> of {f().total.toLocaleString('en-US')} trackers
                      </p>
                      <button
                        class="text-xs text-text-muted hover:text-text-primary transition-colors"
                        onClick={() => loadFacets(true)}
                        disabled={trackerLoadingFacets()}
                      >
                        Reload
                      </button>
                    </div>

                    <Show
                      when={scopedServerFacets().length > 0}
                      fallback={
                        <div class="rounded-lg border border-white/10 bg-bg-tertiary/30 p-3">
                          <p class="text-sm text-text-secondary">No trackers from your Discord servers.</p>
                          <p class="text-xs text-text-muted mt-1">
                            The sheet only covers servers you're not in, so there's nothing here to
                            import. You can still pull in the official TPG games below.
                          </p>
                        </div>
                      }
                    >
                      <FacetList
                        title="Discord servers"
                        facets={scopedServerFacets()}
                        isEnabled={isServerEnabled}
                        onToggle={toggleServer}
                        onAll={setAllServers}
                      />
                    </Show>
                    <FacetList
                      title="Games"
                      facets={visibleGameFacets()}
                      isEnabled={isGameEnabled}
                      onToggle={toggleGame}
                      onAll={setAllGames}
                      searchable
                    />
                  </div>
                </RequireAuth>

                {/* Official TPG games are public and never server-scoped, so they
                    stay importable whether or not you're signed in. */}
                <Show when={(trackerOfficialGames() ?? []).length > 0}>
                  <OfficialGameList />
                </Show>
              </div>
            )}
          </Show>
        </Card>

        {/* Import */}
        <Card title="Run import" level={1}>
          <div class="flex items-center gap-2">
            <Button
              onClick={() => startImport()}
              disabled={trackerImporting() || (trackerFacets() != null && selectedTrackerCount() === 0 && officialSelectedCount() === 0)}
              class="!bg-accent-purple hover:!bg-accent-purple/80"
            >
              <Show when={trackerImporting()} fallback={trackerMeta() ? 'Re-import' : 'Start import'}>
                Importing…
              </Show>
            </Button>
            <Show when={trackerImporting()}>
              <Button variant="secondary" onClick={cancelImport}>Cancel</Button>
            </Show>
          </div>

          <Show when={progress()}>
            {(p) => (
              <div class="mt-4 space-y-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-text-secondary">{phaseLabel()}</span>
                  <Show when={p().phase === 'fetching'}>
                    <span class="text-text-muted">{pct()}%</span>
                  </Show>
                </div>
                <Show when={p().total > 0 && p().phase !== 'error'}>
                  <div class="h-2 rounded-full bg-bg-tertiary overflow-hidden">
                    <div
                      class="h-full bg-accent-purple transition-[width] duration-200"
                      style={{ width: `${pct()}%` }}
                    />
                  </div>
                </Show>
                <Show when={p().phase === 'fetching' || p().phase === 'building'}>
                  <div class="text-xs text-text-muted">
                    {p().rows.toLocaleString('en-US')} rows
                    <Show when={p().failed > 0}>
                      {' · '}<span class="text-accent-orange">{p().failed} failed</span>
                    </Show>
                  </div>
                </Show>
                <Show when={p().phase === 'error'}>
                  <p class="text-xs text-accent-red">{p().message}</p>
                </Show>
              </div>
            )}
          </Show>

          <p class="text-xs text-text-muted mt-3">
            A full import fetches a couple thousand maps and takes around a minute. You can keep
            using the app while it runs.
          </p>

          <label class="flex items-start gap-2 mt-3 pt-3 border-t border-white/5 cursor-pointer">
            <input
              type="checkbox"
              class="accent-accent-purple mt-0.5"
              checked={autoUpdateTracker()}
              onChange={e => setSettings({ autoUpdateTracker: e.currentTarget.checked })}
            />
            <span class="text-xs text-text-secondary">
              Keep this up to date automatically
              <span class="block text-text-muted">
                When you open the app and your dataset is more than a day old, I'll re-import it in
                the background using your current selection.
              </span>
            </span>
          </label>
        </Card>

        {/* Current dataset */}
        <Card title="Current dataset" level={1}>
          <Show
            when={trackerMeta()}
            fallback={<p class="text-sm text-text-muted">No dataset imported yet.</p>}
          >
            {(m) => (
              <div class="space-y-3">
                <TrackerPausedNotice />
                <div class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                  <Stat label="Players" value={m().userCount.toLocaleString('en-US')} />
                  <Stat label="Games" value={m().gameCount.toLocaleString('en-US')} />
                  <Stat label="Submissions" value={m().guessCount.toLocaleString('en-US')} />
                  <Stat label="Answers" value={m().answerCount.toLocaleString('en-US')} />
                  <Stat label="Maps fetched" value={`${m().fetchedCount.toLocaleString('en-US')} / ${m().trackerCount.toLocaleString('en-US')}`} />
                  <Show when={m().failedCount > 0}>
                    <Stat label="Maps failed" value={m().failedCount.toLocaleString('en-US')} warn />
                  </Show>
                </div>

                <Show when={m().official}>
                  {(o) => (
                    <div class="rounded-lg border border-white/10 bg-bg-tertiary/30 p-2.5">
                      <p class="text-xs font-semibold text-text-secondary mb-1.5">Official TPG API</p>
                      <div class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                        <Stat label="Games" value={o().games.toLocaleString('en-US')} />
                        <Stat label="Rounds" value={o().rounds.toLocaleString('en-US')} />
                        <Stat label="Guesses" value={o().guesses.toLocaleString('en-US')} />
                        <Show when={o().failedRounds > 0}>
                          <Stat label="Rounds failed" value={o().failedRounds.toLocaleString('en-US')} warn />
                        </Show>
                      </div>
                    </div>
                  )}
                </Show>
                <p class="text-xs text-text-muted">
                  Imported {fmtDate(m().importedAt)}
                  <Show when={fmtDuration(m().durationMs)}> · took {fmtDuration(m().durationMs)}</Show>
                </p>

                <Show
                  when={settings().playerSource === 'tracker'}
                  fallback={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setSettings({ playerSource: 'tracker' })}
                    >
                      Use this dataset for player search
                    </Button>
                  }
                >
                  <p class="text-xs text-accent-green">
                    ✓ This dataset is the active player-search source.
                  </p>
                </Show>

                <div class="pt-2 border-t border-white/5 space-y-2">
                  <p class="text-xs font-semibold text-text-secondary">Export</p>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const idx = trackerIndex();
                        if (idx) triggerDownload(exportZip(idx, trackerAliases(), m()), `tpg-tracker-${dateStamp(m().importedAt)}.zip`);
                      }}
                    >
                      Export CSVs (.zip)
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const idx = trackerIndex();
                        if (idx) triggerDownload(exportGeoJson(idx), `tpg-tracker-${dateStamp(m().importedAt)}.geojson`);
                      }}
                    >
                      Export GeoJSON
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const idx = trackerIndex();
                        if (idx) triggerDownload(exportGameStateZip(idx, new Date().toISOString()), `tpg-std-${dateStamp(m().importedAt)}.zip`);
                      }}
                    >
                      Export TPG STD (.zip)
                    </Button>
                  </div>
                  <p class="text-xs text-text-muted">
                    The CSV ZIP holds <span class="text-text-secondary">guesses.csv</span>,{' '}
                    <span class="text-text-secondary">answers.csv</span>,{' '}
                    <span class="text-text-secondary">aliases.csv</span> and a meta manifest. GeoJSON is one
                    point per guess &amp; answer. <span class="text-text-secondary">TPG STD</span> is one
                    standard game-state document per game + season (the format the Game State viewer reads).
                  </p>
                </div>

                <div class="pt-2 border-t border-white/5">
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => { if (confirm('Delete the imported tracker dataset from this device?')) void clearTrackerData(); }}
                  >
                    Clear dataset
                  </Button>
                </div>
              </div>
            )}
          </Show>
        </Card>
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: string; warn?: boolean }) {
  return (
    <div class="flex items-center justify-between">
      <span class="text-text-muted">{props.label}</span>
      <span class={props.warn ? 'text-accent-orange font-medium' : 'text-text-primary font-medium'}>
        {props.value}
      </span>
    </div>
  );
}

/** Checklist of official TPG API games (no per-game counts available upfront). */
function OfficialGameList() {
  const games = createMemo(() => trackerOfficialGames() ?? []);
  const enabledCount = createMemo(() => games().filter(g => isOfficialGameEnabled(g.name)).length);

  return (
    <div>
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-xs font-semibold text-text-secondary">
          Official TPG API{' '}
          <span class="text-text-muted font-normal">({enabledCount()}/{games().length})</span>
        </span>
        <div class="flex items-center gap-2 text-xs">
          <button class="text-text-muted hover:text-text-primary" onClick={() => setAllOfficialGames(true)}>All</button>
          <span class="text-white/10">|</span>
          <button class="text-text-muted hover:text-text-primary" onClick={() => setAllOfficialGames(false)}>None</button>
        </div>
      </div>
      <div class="max-h-44 overflow-y-auto rounded-lg border border-white/10 bg-bg-tertiary/30 divide-y divide-white/5">
        <For each={games()}>
          {(g) => (
            <label class="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-white/5">
              <input
                type="checkbox"
                class="accent-accent-purple"
                checked={isOfficialGameEnabled(g.name)}
                onChange={() => toggleOfficialGame(g.name)}
              />
              <span class="text-sm text-text-primary truncate flex-1">{g.name}</span>
            </label>
          )}
        </For>
      </div>
      <p class="text-xs text-text-muted mt-1.5">
        Pulls every player's guesses for the selected games and merges them with the tracker data.
        Adds a few hundred to a couple thousand round fetches to the import.
      </p>
    </div>
  );
}

function FacetList(props: {
  title: string;
  facets: Facet[];
  isEnabled: (value: string) => boolean;
  onToggle: (value: string) => void;
  onAll: (enabled: boolean) => void;
  searchable?: boolean;
}) {
  const [filter, setFilter] = createSignal('');
  const label = (v: string) => v || '(no server)';
  const shown = createMemo(() => {
    const q = filter().toLowerCase().trim();
    return q ? props.facets.filter(f => label(f.value).toLowerCase().includes(q)) : props.facets;
  });
  const enabledCount = createMemo(() => props.facets.filter(f => props.isEnabled(f.value)).length);

  return (
    <div>
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-xs font-semibold text-text-secondary">
          {props.title}{' '}
          <span class="text-text-muted font-normal">
            ({enabledCount()}/{props.facets.length})
          </span>
        </span>
        <div class="flex items-center gap-2 text-xs">
          <button class="text-text-muted hover:text-text-primary" onClick={() => props.onAll(true)}>All</button>
          <span class="text-white/10">|</span>
          <button class="text-text-muted hover:text-text-primary" onClick={() => props.onAll(false)}>None</button>
        </div>
      </div>

      <Show when={props.searchable}>
        <input
          type="text"
          class="w-full mb-2 bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-purple/50"
          placeholder={`Filter ${props.title.toLowerCase()}…`}
          value={filter()}
          onInput={e => setFilter(e.currentTarget.value)}
        />
      </Show>

      <div class="max-h-44 overflow-y-auto rounded-lg border border-white/10 bg-bg-tertiary/30 divide-y divide-white/5">
        <For each={shown()}>
          {(f) => (
            <label class="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-white/5">
              <input
                type="checkbox"
                class="accent-accent-purple"
                checked={props.isEnabled(f.value)}
                onChange={() => props.onToggle(f.value)}
              />
              <span class="text-sm text-text-primary truncate flex-1">{label(f.value)}</span>
              <span class="text-[11px] text-text-muted shrink-0">{f.count.toLocaleString('en-US')}</span>
            </label>
          )}
        </For>
        <Show when={shown().length === 0}>
          <p class="px-2.5 py-2 text-xs text-text-muted">No matches.</p>
        </Show>
      </div>
    </div>
  );
}

export default TrackerSettings;
