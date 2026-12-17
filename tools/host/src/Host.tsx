import { createDeferred, createEffect, createMemo, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js';
import { useLocation, useSearchParams } from '@solidjs/router';
import { CollapsibleSidebar } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { GeneratorsMode, type GenPreview } from './host/GeneratorsMode';
import { RoundMode } from './host/RoundMode';
import { CommunicationsMode } from './host/CommunicationsMode';
import { SubmissionsMode } from './host/SubmissionsMode';
import { LeaderboardMode } from './host/LeaderboardMode';
import { ConfigurationsMode } from './host/ConfigurationsMode';
import { SetupMode } from './host/SetupMode';
import { ScoreboardMode } from './host/ScoreboardMode';
import { NextStepBar } from './host/NextStepBar';
import { HostMap } from './host/HostMap';
import {
  working,
  threadMessages,
  teams,
  playerName,
  addCircleExclusion,
  addPolygonMask,
  addLineAnchorPoint,
  selectCountries,
  toggleCountryMembership,
  toggleRegionActive,
  focusedRegion,
  setFocusedRegion,
  storageFull,
  hostOutdated,
  hostStorageMode,
  hostLoadError,
  hostNotices,
  dismissHostNotice,
  activeContextId,
  hostNow,
  switchContext,
  startHostStore,
  hostTargets,
  hostHydrated,
  hostOnboardingActive,
  lockedRounds,
  resolvedGeneration,
  backfillUsernamesFromAliases,
} from './stores/host';
import { isAuthenticated } from '@tpg-kit/shell/auth';
import { ensureAliasMap } from '@tpg-kit/shell/aliases';
import { HostOnboarding } from './host/HostOnboarding';
import { LeaderboardDriftBar } from './host/LeaderboardDriftBar';
import { startBackupScheduler, requestBackupSoon } from './lib/backup/scheduler';
import { startBotSync } from './stores/host-bot';
import { computeLeaderboard } from '@tpg-kit/scoring';
// The land check every scoring here passes: the shell settings' isPointOnLand.
import { HOST_SCORING } from './stores/scoring-options';
import { computeRegionWeights } from '@tpg-kit/targets';
import { fieldFeatures, regionPenaltyFeature, type FieldZone } from '@tpg-kit/targets';
import { parseCustomGeoJson, regionsForGeneration, regionAt, countryRegion, regionsIntersectingPolygon } from '@tpg-kit/targets';
import { loadCountryAreas, type CountryArea } from '@tpg-kit/targets';
import { preloadBoundaries } from '@tpg-kit/import';
import { metricByKey } from '@tpg-kit/targets';
import { isValidCoordinate } from '@tpg-kit/geo';
import type { ContextMenuExtraOption, CoordinateStat } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/geo';

type HostMode = 'generators' | 'round' | 'communications' | 'submissions' | 'leaderboard' | 'configurations' | 'setup' | 'scoreboard';

/** Modes shown full-page (no sidebar/map). */
const FULL_PAGE: HostMode[] = ['configurations', 'setup', 'scoreboard', 'communications', 'leaderboard'];

export function Host() {
  const location = useLocation();
  // Open (and on first run, migrate) the host database. Idempotent.
  void startHostStore();

  // This tab's context lives in the URL (?ctx=…): reload, back/forward and a
  // middle-click into a new tab all keep it. Links that drop it get it back.
  // Whichever moved wins: a new ?ctx= opens that context, and a context opened
  // here (the switcher, a new one from the wizard) goes into the URL. Never the
  // URL's old ?ctx= over a context the tab has just opened.
  const [search, setSearch] = useSearchParams();
  createEffect(
    () => [hostHydrated(), activeContextId(), typeof search.ctx === 'string' ? search.ctx : undefined] as const,
    ([ready, id, fromUrl], before) => {
      if (!ready) return;
      // Whether the switch took is asked of the store as it is now (hostNow): the signal shows it at the next flush.
      if (fromUrl && fromUrl !== id && fromUrl !== before?.[2]) {
        switchContext(fromUrl);
        if (hostNow.contextId() === fromUrl) return;
      }
      const open = hostNow.contextId();
      if (open && fromUrl !== open) setSearch({ ctx: open }, { replace: true });
    },
  );

  const mode = createMemo((): HostMode => {
    if (location.pathname.startsWith('/host/generators')) return 'generators';
    if (location.pathname.startsWith('/host/communications')) return 'communications';
    if (location.pathname.startsWith('/host/submissions')) return 'submissions';
    if (location.pathname.startsWith('/host/leaderboard')) return 'leaderboard';
    if (location.pathname.startsWith('/host/configurations')) return 'configurations';
    if (location.pathname.startsWith('/host/setup')) return 'setup';
    if (location.pathname.startsWith('/host/scoreboard')) return 'scoreboard';
    return 'round';
  });

  usePageTitle(() => {
    const labels: Record<HostMode, string> = {
      generators: 'Generators',
      round: 'Round',
      communications: 'Communications',
      submissions: 'Submissions',
      leaderboard: 'Leaderboard',
      configurations: 'Contexts',
      setup: 'Setup',
      scoreboard: 'Standings',
    };
    return `Host · ${labels[mode()]}`;
  }, installedSite().name);

  const [flyToBounds, setFlyToBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  // The country outlines fill in when they arrive: nothing waits for them, and the map is the same
  // without them. A load that fails leaves them out (and says so in the console).
  const countryLoad = createDeferred<{ areas: CountryArea[] | null; loading: boolean }>(
    () =>
      loadCountryAreas().then(
        (areas) => ({ areas, loading: false }),
        (e) => {
          console.warn('[host] the country outlines failed to load:', e);
          return { areas: null, loading: false };
        },
      ),
    { loadingValue: { areas: null, loading: true } },
  );
  const countries = () => countryLoad().areas;
  const countriesLoading = () => countryLoad().loading;

  // Ephemeral generator preview (Generators page) — shown on the map, never
  // committed to a round. Cleared whenever we leave the Generators page.
  const onGenerators = createMemo(() => mode() === 'generators');
  const [genPreview, setGenPreview] = createSignal<GenPreview | null>(() => {
    onGenerators();
    return null;
  });
  const sampleTargets = () => { const p = genPreview(); return p?.kind === 'round' ? p.targets : []; };
  const sampleCloud = () => { const p = genPreview(); return p?.kind === 'cloud' ? p.points : []; };
  const simulation = () => { const p = genPreview(); return p?.kind === 'simulation' ? p.result : null; };

  // Pick-target-from-map state (drives TargetCard on the Round page).
  const [pickTargetId, setPickTargetId] = createSignal<string | null>(null);
  const [pickField, setPickField] = createSignal<'coord' | 'lineEnd' | null>(null);

  /** Regions (countries / custom shapes) for the current generation area. */
  const genRegions = createMemo(() =>
    regionsForGeneration(
      working.generation.area,
      working.generation.countryCodes,
      working.generation.customGeoJson,
      countries()
    )
  );

  /** All countries as regions — the faint, clickable base for the Countries dataset. */
  const allCountryRegions = createMemo(() => (countries() ?? []).map(countryRegion));

  function handleMapClick(coord: Coordinate) {
    // On the Generators page a left-click does the SAME thing as the list row.
    if (mode() === 'generators') {
      const area = working.generation.area;
      if (area === 'land' || area === 'countries') {
        // Countries: hit-test every country and toggle its membership.
        const all = allCountryRegions();
        const region = regionAt(coord, all);
        if (region) { toggleCountryMembership(region.key, all.map(r => r.key)); setFocusedRegion(region.key); }
      } else if (area === 'custom') {
        const region = regionAt(coord, genRegions());
        if (region) { toggleRegionActive(region.key); setFocusedRegion(region.key); }
      }
      return;
    }
    const id = pickTargetId();
    const field = pickField();
    if (!id || !field) return;
    if (field === 'lineEnd') {
      hostTargets.setTargetLineEndCoord(id, coord);
    } else {
      hostTargets.setTargetCoord(id, coord);
    }
    setPickTargetId(null);
    setPickField(null);
  }

  // Warm reverse geocoding for the generated-target location labels. Once the page has settled, not
  // in the body: the first load asks the site which source the user's settings name, and a
  // component's body reads nothing reactive.
  onSettled(() => {
    preloadBoundaries();
  });

  // Edits save themselves (stores/host); there is nothing to mirror here.

  // Cloud backup: a 15-min loop (one tab at a time, changed contexts only),
  // plus a nudge whenever a round gets locked — the highest-value moment.
  startBackupScheduler();
  startBotSync();
  createEffect(
    () => lockedRounds().length,
    () => requestBackupSoon(),
  );

  // Alias map: fetch once (offline-first) when signed in, then non-destructively
  // fill any missing Discord handles from it. New players get filled at mint
  // time; this covers players already in the roster when the map lands.
  createEffect(
    () => isAuthenticated(),
    (signedIn) => {
      if (signedIn) void ensureAliasMap().then(backfillUsernamesFromAliases);
    },
  );

  const collectFeatures = (keep: (key: string) => boolean): GeoJSON.FeatureCollection | null => {
    const feats = genRegions().filter(r => keep(r.key)).map(r => r.feature);
    return feats.length ? { type: 'FeatureCollection', features: feats } : null;
  };

  /** Outline of the area targets can land in — included regions only. */
  const areaGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const excluded = new Set(working.generation.excludedRegions ?? []);
    return collectFeatures(key => !excluded.has(key));
  });

  /** Regions the host has switched off (shown dimmed in red). */
  const excludedAreaGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const excluded = new Set(working.generation.excludedRegions ?? []);
    return excluded.size ? collectFeatures(key => excluded.has(key)) : null;
  });

  /** Circular no-pick zones (only the sized, enabled ones reach the map). */
  const exclusionCircles = createMemo(() =>
    (working.generation.exclusions ?? [])
      .filter(z => z.kind === 'circle' && z.enabled && z.center && (z.radiusKm ?? 0) > 0)
      .map(z => ({ id: z.id, center: z.center!, radiusKm: z.radiusKm! }))
  );

  /**
   * Zones carried in from earlier rounds — derived, never editable, so they get
   * their own legend row rather than sitting silently among the host's own
   * no-pick list. Read off the RESOLVED settings, which is the same thing a
   * draw will run with.
   */
  const carriedZones = createMemo((): FieldZone[] =>
    (resolvedGeneration().exclusions ?? [])
      .filter(z => z.source === 'carryOver' && z.enabled && z.center && (z.radiusKm ?? 0) > 0)
      .map(z => ({
        center: z.center!,
        radiusKm: z.radiusKm!,
        weight: z.mode === 'discourage' ? (z.weight ?? 0.2) : 0,
        ...(z.falloff ? { falloff: z.falloff } : {}),
      }))
  );

  /** Outlines for those zones (the fill is in the penalty field below). */
  const carriedCircles = createMemo(() =>
    (resolvedGeneration().exclusions ?? [])
      .filter(z => z.source === 'carryOver' && z.enabled && z.center && (z.radiusKm ?? 0) > 0)
      .map(z => ({
        id: z.id,
        center: z.center!,
        radiusKm: z.radiusKm!,
        soft: z.mode === 'discourage',
      }))
  );

  /** Those zones as red fill — how hard each one pushes, and where it fades. */
  const zoneField = createMemo(() => fieldFeatures(carriedZones()));

  /** Fixed line-anchor points — a visual cue on the generator/round maps only
   *  (the submissions/leaderboard maps stay clean). */
  const lineAnchorMarkers = createMemo(() => {
    if (mode() !== 'generators' && mode() !== 'round') return [];
    const g = working.generation;
    const a = g.lineAnchor ?? 'endpoints';
    if (g.targetMode !== 'line' || (a !== 'fixed' && a !== 'pairs' && a !== 'intersect')) return [];
    return (g.lineAnchorPoints ?? []).filter(p => isValidCoordinate(p.lat, p.lng));
  });

  const pathToPolygon = (path: Coordinate[]): GeoJSON.Feature => {
    const ring = path.map(p => [p.lng, p.lat]);
    ring.push(ring[0]);
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
  };

  /** GeoJSON + drawn-polygon no-pick overlays merged into one FeatureCollection. */
  const exclusionGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const feats: GeoJSON.Feature[] = [];
    for (const z of working.generation.exclusions ?? []) {
      if (!z.enabled || (z.mode ?? 'exclude') !== 'exclude') continue;
      if (z.kind === 'geojson' && z.geoJson?.trim()) {
        try { feats.push(...parseCustomGeoJson(z.geoJson)); } catch { /* ignore bad zone */ }
      } else if (z.kind === 'polygon' && z.path && z.path.length >= 3) {
        feats.push(pathToPolygon(z.path));
      }
    }
    return feats.length ? { type: 'FeatureCollection', features: feats } : null;
  });

  /** Drawn "include" areas (green) — generation is clipped to inside these. */
  const includeMaskGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const feats = (working.generation.exclusions ?? [])
      .filter(z => z.kind === 'polygon' && z.enabled && (z.mode ?? 'exclude') === 'include' && z.path && z.path.length >= 3)
      .map(z => pathToPolygon(z.path!));
    return feats.length ? { type: 'FeatureCollection', features: feats } : null;
  });

  /**
   * Region weights as red: the less likely a region is, the more of it shows.
   * One direction for the whole map — red always means "less likely here", so
   * a damped region, a no-pick zone and a round carried forward all read the
   * same way instead of the heatmap saying red for "most likely" while the
   * zone beside it says red for "never".
   *
   * Only shown when weights actually vary — a uniform map carries no
   * information, so the default "all selected, no bias" stays clean.
   */
  const regionField = createMemo<GeoJSON.Feature[]>(() => {
    const regions = genRegions();
    if (regions.length === 0) return [];
    // Resolved, so a region carried over from a recent round shows up red here
    // too — the same weights the draw will use.
    const weighted = computeRegionWeights(regions, resolvedGeneration());
    const norms = weighted.map(w => w.norm);
    const varies = norms.length > 1 && Math.max(...norms) - Math.min(...norms) > 1e-6;
    if (!varies) return [];
    return weighted
      .map(w => regionPenaltyFeature(w.feature, w.norm))
      .filter((f): f is GeoJSON.Feature => f !== null);
  });

  /** Faint, clickable base of every country (Countries dataset only). */
  const allCountriesGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const area = working.generation.area;
    if (area !== 'land' && area !== 'countries') return null;
    const list = countries();
    return list ? { type: 'FeatureCollection', features: list.map(c => c.feature) } : null;
  });

  /** The region highlighted across the sidebar + map (hover/click). */
  const focusedGeoJson = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const key = focusedRegion();
    if (!key || mode() !== 'generators') return null;
    const regions = working.generation.area === 'custom' ? genRegions() : allCountryRegions();
    const f = regions.find(r => r.key === key)?.feature;
    return f ? { type: 'FeatureCollection', features: [f] } : null;
  });

  // ─── Draw include/exclude areas (lasso) ───
  const [drawRequest, setDrawRequest] = createSignal<{ tag: string; id: number } | null>(null);
  let drawId = 0;
  const startDraw = (tag: 'include' | 'exclude') => setDrawRequest({ tag, id: ++drawId });

  function handleLassoComplete(path: Coordinate[], tag: string) {
    addPolygonMask(path, tag === 'include' ? 'include' : 'exclude');
    // Drawing an include area also selects every country it covers.
    if (tag === 'include') selectCountries(regionsIntersectingPolygon(path, allCountryRegions()));
  }

  /** Right-click actions for the generators map: no-pick zones, and line anchors. */
  const extraContextOptions = createMemo<ContextMenuExtraOption[]>(() => {
    if (mode() !== 'generators') return [];
    const opts: ContextMenuExtraOption[] = [
      { label: 'Add no-pick zone here', icon: '⛔', action: (coord: Coordinate) => addCircleExclusion(coord, 0) },
    ];
    const g = working.generation;
    if (g.targetMode === 'line' && (g.lineAnchor === 'fixed' || g.lineAnchor === 'pairs' || g.lineAnchor === 'intersect')) {
      opts.push({ label: 'Add line anchor here', icon: '📍', action: (coord: Coordinate) => addLineAnchorPoint(coord) });
    }
    return opts;
  });

  /**
   * The selected auto-weight metric's value for the region under the cursor —
   * shown in the right-click menu so the host can sanity-check the bias without
   * hunting through the sidebar. Null unless a metric is actually selected.
   */
  const coordinateInfo = (coord: Coordinate): CoordinateStat | null => {
    const g = working.generation;
    if (mode() !== 'generators' || (g.biasMode ?? 'none') !== 'property' || !g.biasProperty) return null;
    const region = regionAt(coord, genRegions());
    const raw = region?.feature.properties?.[g.biasProperty];
    const num = Number(raw);
    if (raw == null || !Number.isFinite(num)) return null;
    const m = metricByKey(g.biasProperty);
    const value = Math.abs(num) >= 10_000
      ? num.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 })
      : num.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return { label: m?.label ?? g.biasProperty, value: m?.unit ? `${value} ${m.unit}` : value };
  };

  const leaderboard = createMemo(() =>
    computeLeaderboard(
      threadMessages(),
      hostTargets.validTargets(),
      working.scoring,
      hostTargets.targetMode(),
      hostTargets.circleRadius(),
      teams(),
      playerName,
      HOST_SCORING
    )
  );

  function handleSetTarget(coord: Coordinate) {
    const first = hostTargets.targets[0];
    if (first) hostTargets.setTargetCoord(first.id, coord);
  }

  return (
    // Host state hydrates asynchronously from IndexedDB; hold the page until
    // it lands so nothing renders (or edits) the boot defaults.
    <>
    {/* The saved data couldn't be read: show nothing editable, ask for a reload. */}
    <Show when={hostLoadError()}>
      {msg => (
        <div class="h-full flex items-center justify-center px-4">
          <div class="max-w-md w-full">
          <div class="flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-accent-red/50 bg-[#2a1212] text-sm">
            <svg class="w-5 h-5 flex-shrink-0 text-accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.33 16a2 2 0 001.74 3z" />
            </svg>
            <div class="min-w-0 flex-1">
              <p class="text-text-primary font-medium leading-tight">Couldn't open your host data</p>
              <p class="text-text-muted text-xs mt-0.5">{msg()}</p>
            </div>
            <button
              class="flex-shrink-0 px-2.5 py-1 rounded-md text-xs font-medium bg-accent-orange text-white hover:bg-accent-orange/80 transition-colors"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
          </div>
        </div>
      )}
    </Show>
    <Show when={hostHydrated()} fallback={<div class="h-full" />}>
      <div class="fixed top-3 left-1/2 -translate-x-1/2 z-50 max-w-lg w-[calc(100%-1.5rem)] space-y-2 pointer-events-none [&>*]:pointer-events-auto">
        <Show when={hostOutdated()}>
          <div class="flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-accent-orange/40 bg-[#2a1d10] text-sm">
            <svg class="w-5 h-5 flex-shrink-0 text-accent-orange" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <div class="min-w-0 flex-1">
              <p class="text-text-primary font-medium leading-tight">The host tool was updated in another tab</p>
              <p class="text-text-muted text-xs mt-0.5">This tab is out of date, so changes made here are not saved. Reload to keep going — your data is safe.</p>
            </div>
            <button
              class="flex-shrink-0 px-2.5 py-1 rounded-md text-xs font-medium bg-accent-orange text-white hover:bg-accent-orange/80 transition-colors"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </Show>
        <Show when={storageFull() && !hostOutdated()}>
          <div class="flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-accent-red/50 bg-[#2a1212] text-sm">
            <svg class="w-5 h-5 flex-shrink-0 text-accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.33 16a2 2 0 001.74 3z" />
            </svg>
            <div class="min-w-0 flex-1">
              <p class="text-text-primary font-medium leading-tight">Storage full — your latest changes aren't saved yet</p>
              <p class="text-text-muted text-xs mt-0.5">They are kept in this tab and saved as soon as there is room. Free some space in <span class="text-text-secondary font-medium">Settings → Storage</span>, and keep this tab open until this goes away.</p>
            </div>
          </div>
        </Show>
        <Show when={hostStorageMode() === 'memory'}>
          <div class="flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-accent-orange/40 bg-[#2a1d10] text-sm">
            <svg class="w-5 h-5 flex-shrink-0 text-accent-orange" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.33 16a2 2 0 001.74 3z" />
            </svg>
            <div class="min-w-0 flex-1">
              <p class="text-text-primary font-medium leading-tight">This browser isn't letting the host tool save</p>
              <p class="text-text-muted text-xs mt-0.5">Changes last until you close this tab (a private window?). Export a context from the Contexts page to keep it.</p>
            </div>
          </div>
        </Show>
        {/* What happened to an edit that couldn't be kept (another tab deleted
            or restored what it changed, a lock that was refused, …). */}
        <For each={hostNotices()}>
          {n => (
            <div class="flex items-start gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-white/10 bg-bg-secondary text-sm">
              <svg class={`w-4 h-4 mt-0.5 flex-shrink-0 ${n.kind === 'info' ? 'text-accent-blue' : 'text-accent-orange'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p class="min-w-0 flex-1 text-text-secondary text-xs leading-relaxed">{n.text}</p>
              <button class="flex-shrink-0 text-text-muted hover:text-text-primary" title="Dismiss" onClick={() => dismissHostNotice(n.id)}>
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}
        </For>
      </div>
      {/* Nudge when the published board no longer matches the current edits. */}
      <LeaderboardDriftBar />
      {/* Brand-new host (only the auto-seeded placeholder context): show the
          onboarding splash instead of dropping them into the deep end. It
          retires itself the moment a real context arrives. */}
      <Show when={!hostOnboardingActive()} fallback={<HostOnboarding />}>
      <Show
        when={!FULL_PAGE.includes(mode())}
        fallback={
        // Keyed on the context: a switch remounts the page, so no draft
        // (a publish form, a half-typed roster entry) can carry over into
        // the next competition.
        <Show when={activeContextId()} keyed>
          {_ctxId => (
            <Switch fallback={<ConfigurationsMode />}>
              <Match when={mode() === 'setup'}><SetupMode /></Match>
              <Match when={mode() === 'scoreboard'}><ScoreboardMode /></Match>
              <Match when={mode() === 'communications'}><CommunicationsMode /></Match>
              <Match when={mode() === 'leaderboard'}><LeaderboardMode leaderboard={leaderboard} /></Match>
            </Switch>
          )}
        </Show>
      }
    >
      <div class="h-full flex">
        <CollapsibleSidebar storageKey="host">
          <Show when={activeContextId()} keyed>
          {_ctxId => (
          <div class="px-4 py-3 space-y-2">
            {/* Generators is context-level config — the round pager only makes
                sense on the round-scoped pages. */}
            <Show when={mode() !== 'generators'}>
              <NextStepBar />
            </Show>
            <Show when={mode() === 'generators'}>
              <GeneratorsMode countries={countries} countriesLoading={countriesLoading} onDraw={startDraw} onPreview={setGenPreview} onFlyTo={setFlyToBounds} />
            </Show>
            <Show when={mode() === 'round'}>
              <RoundMode
                onFlyTo={setFlyToBounds}
                pickTargetId={pickTargetId}
                pickField={pickField}
                onPickTarget={(id, field) => { setPickTargetId(id); setPickField(field); }}
                onCancelPick={() => { setPickTargetId(null); setPickField(null); }}
              />
            </Show>
            <Show when={mode() === 'submissions'}>
              <SubmissionsMode areaGeoJson={areaGeoJson} regions={genRegions} />
            </Show>
          </div>
          )}
          </Show>
        </CollapsibleSidebar>

        <HostMap
          areaGeoJson={areaGeoJson}
          excludedAreaGeoJson={excludedAreaGeoJson}
          exclusionCircles={exclusionCircles}
          exclusionGeoJson={exclusionGeoJson}
          carriedCircles={carriedCircles}
          regionField={regionField}
          zoneField={zoneField}
          allCountriesGeoJson={allCountriesGeoJson}
          focusedGeoJson={focusedGeoJson}
          includeMaskGeoJson={includeMaskGeoJson}
          lineAnchorPoints={lineAnchorMarkers}
          rows={() => (mode() === 'submissions' ? leaderboard().rows : [])}
          sampleTargets={sampleTargets}
          sampleCloud={sampleCloud}
          simulation={simulation}
          flyToBounds={flyToBounds}
          onMapClick={handleMapClick}
          onSetTarget={handleSetTarget}
          extraContextOptions={extraContextOptions()}
          coordinateInfo={coordinateInfo}
          drawRequest={drawRequest}
          onLassoComplete={handleLassoComplete}
        />
      </div>
      </Show>
      </Show>
    </Show>
    </>
  );
}

export default Host;
