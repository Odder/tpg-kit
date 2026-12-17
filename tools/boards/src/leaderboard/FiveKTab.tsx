// 5K — the hall of fame. Every submission that landed within 100 m of its
// target (a "5K"), plotted on a world map and ranked closest-first. Hover or
// click a hit to spotlight it on the map (and vice-versa).

import { Portal } from '@solidjs/web';
import { type Accessor, createDeferred, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { colorMapOf, type LeaderboardSnapshot } from '@tpg-kit/board';
import { Map as MapView } from '@tpg-kit/map';
import { BatchedCircleLayer, type CircleGroup } from '@tpg-kit/map';
import { MarkerLayer } from '@tpg-kit/map';
import { FlagName, CountryFlag, stripFlagEmojis } from '@tpg-kit/ui';
import { identifyLocationsBatch, type LocationInfo } from '@tpg-kit/import';
import { SectionLabel, FiveKBadge, RankBadge, ScoreAsMark, UnverifiedMark } from './parts';
import { fiveKHits, fiveKLeaders, fiveKCountriesFrom, type FiveKLeader, type FiveKCountry, type FiveKHit } from '@tpg-kit/board';
import { fiveKLabel } from '@tpg-kit/scoring';
import { frameOf } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';
import { distanceUnit } from '@tpg-kit/shell/settings';
import { fmtSmallDist } from '../distances';

const coordKey = (c: Coordinate) => `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;

const GOLD = '#f59e0b';
const GOLD_BRIGHT = '#fde047';

/** Where the hits landed: the countries they fall in, and each hit's own place by its coordinate. */
interface Places {
  countries: FiveKCountry[];
  byCoord: Map<string, LocationInfo | null>;
}
/** Before the places are known, and for a board with no 5Ks. */
const NO_PLACES: Places = { countries: [], byCoord: new Map() };

export function FiveKTab(props: {
  snapshot: LeaderboardSnapshot;
  onPlayerClick: (key: string) => void;
  /** Map-in-focus mode, owned by the URL (/fivek/full) so it's linkable. */
  expanded?: Accessor<boolean>;
  onExpandedChange?: (full: boolean) => void;
}) {
  const hits = createMemo(() => fiveKHits(props.snapshot));
  const leaders = createMemo(() => fiveKLeaders(props.snapshot));
  const colors = createMemo(() => colorMapOf(props.snapshot));

  // Countries are reverse-geocoded from where each 5K *landed* (the submission's
  // own coordinate), not the target it aimed at — boards rarely bake a per-row
  // location, so we resolve it client-side from row.coord. Async (loads country
  // boundaries), so the panel simply appears once it resolves. We keep the raw
  // coord→country map too, so a chip can filter the map + list by country.
  // Nothing on the tab waits for it: no places until the first answer, and the
  // last answer while another set of hits is looked up. A lookup that fails is
  // warned about and reads as no places (the list keeps its baked locations).
  const geo = createDeferred<Places>(
    () => {
      const hs = hits();
      if (hs.length === 0) return NO_PLACES;
      return identifyLocationsBatch(hs.map((h) => h.coord)).then(
        (byCoord) => ({ countries: fiveKCountriesFrom(hs, (c) => byCoord.get(coordKey(c)) ?? null), byCoord }),
        (e) => {
          console.warn('[boards] the 5Ks’ places failed to load:', e);
          return NO_PLACES;
        },
      );
    },
    { loadingValue: NO_PLACES },
  );
  const countries = () => geo().countries;

  // Country filter — a chip's key is its ISO code, or 'water' for the ocean
  // bucket. Null shows every 5K. A hit's key comes from the same geocode.
  const [activeCountry, setActiveCountry] = createSignal<string | null>(null);
  const hitCountryKey = (h: FiveKHit) => geo().byCoord.get(coordKey(h.coord))?.countryCode || 'water';
  const visibleHits = createMemo(() => {
    const key = activeCountry();
    return key ? hits().filter((h) => hitCountryKey(h) === key) : hits();
  });
  const activeCountryInfo = () => {
    const key = activeCountry();
    return key ? (countries().find((c) => (c.code ?? 'water') === key) ?? null) : null;
  };

  // Picking another country re-indexes the list, so any selection/hover starts
  // over with it: each follows the country picked (to nothing) until it's set again.
  const nothing = () => {
    activeCountry();
    return null;
  };
  const [selected, setSelected] = createSignal<number | null>(nothing);
  const [hover, setHover] = createSignal<number | null>(nothing);
  const active = () => hover() ?? selected();
  /** The hit in the spotlight, when there is one. */
  const activeHit = () => {
    const i = active();
    return i != null ? visibleHits()[i] : undefined;
  };

  // When a country is picked, bring the map (above the chips) back into view so
  // the change can be seen — the chips sit at the bottom of a tall page.
  let gridEl: HTMLDivElement | undefined;
  createEffect(activeCountry, (key) => {
    if (key) gridEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Map-in-focus mode — mirrors the Map tab: state lives in the URL (/fivek/full)
  // via the parent, so the view is linkable and Esc is a history step back.
  // MapLibre only re-measures on window resize, so nudge it after the resize.
  const expandedMap = () => props.expanded?.() ?? false;
  const setExpandedMap = (full: boolean) => props.onExpandedChange?.(full);
  createEffect(expandedMap, () => {
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && expandedMap()) setExpandedMap(false);
  };
  onSettled(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const rowEls = new Map<number, HTMLElement>();
  function pick(i: number) {
    setSelected((prev) => (prev === i ? null : i));
    rowEls.get(i)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Gold dots for every visible hit; the focused one stays bright, the rest fade.
  const groups = createMemo<CircleGroup[]>(() =>
    visibleHits().map((h, i) => ({
      id: String(i),
      color: GOLD,
      points: [{ ...h.coord, description: stripFlagEmojis(h.name) }],
      opacity: active() == null || active() === i ? 0.92 : 0.32,
    })),
  );

  // Camera: fly to the *selected* hit; else, when a country is filtered, frame
  // its hits (a single country never spans far enough to trip the antimeridian
  // heuristic that a fit over all hits would); else show the whole earth. We use
  // a center+zoom for points and flyToBounds only for the country frame, so the
  // two camera effects never fight. (Hover only highlights — no re-framing.)
  const WORLD: { center: Coordinate; zoom: number } = { center: { lat: 25, lng: 0 }, zoom: 1.4 };
  // A country filter frames its 5Ks — the short way round the antimeridian
  // (Russia, the US with Alaska), or the whole world when they span it.
  const filterFrame = createMemo(() => {
    if (!activeCountry() || selected() != null) return null;
    const hs = visibleHits();
    return hs.length ? frameOf(hs.map((h) => h.coord)) : null;
  });
  const filterBounds = () => filterFrame()?.bounds ?? null;

  const camera = createMemo<{ center: Coordinate; zoom: number } | null>(() => {
    const sel = selected();
    const h = sel != null ? visibleHits()[sel] : null;
    if (h) return { center: h.coord, zoom: 7 };
    return activeCountry() ? (filterFrame()?.flyTo ?? null) : WORLD; // filtered: framed by filterFrame
  });
  // Where the 5K *landed* (its own reverse-geocoded country), so the subtitle
  // agrees with the country filter. Falls back to any baked row/target location
  // until the geocode resolves (or for open-water hits it can't place).
  const placeOf = (i: number) => {
    const h = visibleHits()[i];
    return geo().byCoord.get(coordKey(h.coord))?.formatted ?? h.row.location ?? h.round.targets[0]?.location ?? '';
  };

  // The map panel — portals out to fill the screen in focus mode (fixed
  // positioning has to escape the animated ancestor). The 5K map has no toolbar,
  // so the expand/close toggle floats top-right.
  const mapPanel = () => (
    <div class={['lb-panel overflow-hidden min-h-[440px]', { relative: !expandedMap(), 'lb-map-fs': expandedMap() }]}>
      <div class="absolute inset-0">
        <MapView center={WORLD.center} zoom={WORLD.zoom} flyTo={camera()} flyToBounds={filterBounds()} flyToMaxZoom={7} showNavigationControl={false}>
          <BatchedCircleLayer id="fk-hits" groups={groups()} minPixelRadius={6} strokeWidth={1.5} onClick={(_p, gid) => pick(Number(gid))} />
          <Show when={activeHit()}>{(hit) => <MarkerLayer id="fk-active" points={[hit().coord]} color={GOLD_BRIGHT} size={12} strokeWidth={3} />}</Show>
        </MapView>
      </div>
      <button class="lb-map-float-pill" onClick={() => setExpandedMap(!expandedMap())} title={expandedMap() ? 'Exit map focus (Esc)' : 'Put the map in focus'}>
        <Show
          when={expandedMap()}
          fallback={
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
              />
            </svg>
          }
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </Show>
        {expandedMap() ? 'close' : 'expand'}
      </button>
    </div>
  );

  return (
    <Show when={hits().length > 0} fallback={<EmptyFiveK meters={props.snapshot.fiveKMeters} />}>
      <div class="space-y-4">
        <div ref={(el) => (gridEl = el)} class="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 lg:h-[72vh] lb-reveal" style={{ '--lb-delay': '140ms' }}>
          {/* ── Map (portals out to fill the screen in focus mode) ── */}
          <Show when={expandedMap()} fallback={mapPanel()}>
            <Portal>{mapPanel()}</Portal>
          </Show>

          {/* ── Hall of fame ── */}
          <div class="lb-panel p-4 flex flex-col min-h-0 max-h-[60vh] lg:max-h-none">
            <div class="flex items-center justify-between mb-3 shrink-0 gap-2">
              <SectionLabel>5Ks (within {fiveKLabel(props.snapshot.fiveKMeters, distanceUnit())})</SectionLabel>
              {/* Active country filter — a clearable pill; else the "within N m" note. */}
              <Show
                when={activeCountryInfo()}
                fallback={<SectionLabel class="lb-label-soft">within {fiveKLabel(props.snapshot.fiveKMeters, distanceUnit())}</SectionLabel>}
              >
                {(info) => (
                  <button class="lb-5k-filter-clear" onClick={() => setActiveCountry(null)} title="Clear country filter">
                    <Show when={info().code} fallback={<span>🌊</span>}>
                      <CountryFlag code={info().code!} class="lb-5k-geo-flag" />
                    </Show>
                    <span class="truncate max-w-[9rem]">{info().label}</span>
                    <span class="tabular-nums opacity-70">{visibleHits().length}</span>
                    <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </Show>
            </div>
            <div class="space-y-1.5 overflow-y-auto flex-1 min-h-0 -mx-1 px-1">
              <For each={visibleHits()}>
                {(h, i) => (
                  <div
                    ref={(el) => rowEls.set(i(), el)}
                    class="lb-fk-card p-2.5 flex items-center gap-3"
                    data-on={String(active() === i())}
                    onMouseEnter={() => setHover(i())}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => pick(i())}
                  >
                    <div class="lb-fk-rank text-2xl w-7 text-center shrink-0">{i() + 1}</div>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5">
                        <span class="w-2 h-2 rounded-full shrink-0" style={{ background: colors().get(h.key) ?? GOLD }} />
                        <span
                          class="text-sm font-semibold text-text-primary truncate lb-name-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onPlayerClick(h.key);
                          }}
                        >
                          <FlagName text={h.name} />
                        </span>
                      </div>
                      <div class="text-[11px] text-text-muted truncate mt-0.5">
                        R{h.round.index}
                        {h.round.name ? ` · ${h.round.name}` : ''}
                        {placeOf(i()) ? ` · ${placeOf(i())}` : ''}
                      </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <UnverifiedMark row={h.row} />
                      <ScoreAsMark row={h.row} />
                      <span class="lb-fk-dist text-sm tabular-nums">{fmtSmallDist(h.distanceKm)}</span>
                      <FiveKBadge />
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </div>

        {/* ── Where the 5Ks land — unique countries, by submission (tap to filter) ── */}
        <FiveKCountries countries={countries()} active={activeCountry()} onToggle={(key) => setActiveCountry((prev) => (prev === key ? null : key))} />

        {/* ── Most 5Ks — the celebration ── */}
        <FiveKBoard leaders={leaders()} colors={colors()} total={hits().length} onPlayerClick={props.onPlayerClick} />
      </div>
    </Show>
  );
}

/**
 * The geography of the 5Ks: every country a 5K has been landed in, ranked by
 * how many. Country is where the *submission* fell (the row's location), not
 * the target it was aiming at — so it reads as "where people nailed it". Each
 * chip is a filter: tapping one narrows the map + hall of fame to that country.
 */
function FiveKCountries(props: { countries: FiveKCountry[]; active: string | null; onToggle: (key: string) => void }) {
  const total = () => props.countries.reduce((n, c) => n + c.count, 0);
  const keyOf = (c: FiveKCountry) => c.code ?? 'water';
  return (
    <Show when={props.countries.length > 0}>
      <div class="lb-panel p-4 md:p-5 lb-reveal" style={{ '--lb-delay': '150ms' }}>
        <div class="flex items-center justify-between mb-3">
          <SectionLabel>Where the 5Ks land</SectionLabel>
          <SectionLabel class="lb-label-soft">
            {props.countries.length} countr{props.countries.length === 1 ? 'y' : 'ies'} · by submission
          </SectionLabel>
        </div>
        <div class="flex flex-wrap gap-2">
          <For each={props.countries}>
            {(c) => (
              <button
                class={[
                  'lb-5k-geo',
                  {
                    'lb-5k-geo-on': props.active === keyOf(c),
                    'lb-5k-geo-dim': props.active != null && props.active !== keyOf(c),
                  },
                ]}
                aria-pressed={props.active === keyOf(c) ? 'true' : 'false'}
                onClick={() => props.onToggle(keyOf(c))}
                title={`${c.label} — ${c.count} 5K${c.count === 1 ? '' : 's'} · best ${fmtSmallDist(c.closestKm)}\nTap to filter the map & list`}
              >
                <Show when={c.code} fallback={<span class="lb-5k-geo-flag">🌊</span>}>
                  <CountryFlag code={c.code!} class="lb-5k-geo-flag" />
                </Show>
                <span class="lb-5k-geo-name">{c.label}</span>
                <span class="lb-5k-geo-count">{c.count}</span>
              </button>
            )}
          </For>
        </div>
        <p class="text-[11px] text-text-muted mt-3">
          {total()} 5K{total() === 1 ? '' : 's'} in all — tap a country to filter the map and list.
        </p>
      </div>
    </Show>
  );
}

/**
 * "Most 5Ks" — a celebratory ranking of who's landed the most 5Ks. The
 * top three get a gold/silver/bronze podium (with a crown on the leader); the
 * rest form a chasing pack with count bars relative to the leader.
 */
function FiveKBoard(props: { leaders: FiveKLeader[]; colors: Map<string, string>; total: number; onPlayerClick: (key: string) => void }) {
  const podium = () => props.leaders.slice(0, 3);
  const pack = () => props.leaders.slice(3);
  const leadCount = () => props.leaders[0]?.count ?? 1;
  const cols = () => Math.min(3, props.leaders.length);

  return (
    <div class="lb-panel p-4 md:p-5 lb-reveal" style={{ '--lb-delay': '120ms' }}>
      {/* Podium — top three */}
      <div class={['grid gap-2.5', { 'grid-cols-1': cols() === 1, 'grid-cols-2': cols() === 2, 'grid-cols-3': cols() === 3 }]}>
        <For each={podium()}>
          {(l, i) => (
            <div
              class={`lb-5k-champ lb-5k-champ-${i() + 1} lb-reveal`}
              style={{ '--lb-delay': `${160 + i() * 90}ms` }}
              onClick={() => props.onPlayerClick(l.key)}
              title={`${l.name} — ${l.count} 5K${l.count === 1 ? '' : 's'}`}
            >
              <Show when={i() === 0}>
                <span class="lb-5k-crown">👑</span>
              </Show>
              <RankBadge rank={i() + 1} />
              <div class="flex items-baseline gap-1.5">
                <span class={`lb-5k-count ${i() === 0 ? 'lb-5k-count-glow text-6xl' : 'text-5xl'}`}>{l.count}</span>
                <span class="lb-bigtotal-unit">5Ks</span>
              </div>
              <div class="flex items-center gap-1.5 min-w-0 max-w-full">
                <span class="w-2 h-2 rounded-full shrink-0" style={{ background: props.colors.get(l.key) ?? GOLD }} />
                <FlagName class="text-sm font-semibold text-text-primary truncate" text={l.name} />
              </div>
              <div class="flex items-center gap-1.5 text-[11px] text-text-muted">
                <FiveKBadge /> <span class="tabular-nums">best {fmtSmallDist(l.closestKm)}</span>
              </div>
            </div>
          )}
        </For>
      </div>

      {/* Chasing pack — everyone else, by count */}
      <Show when={pack().length > 0}>
        <div class="mt-3 space-y-1.5">
          <For each={pack()}>
            {(l, i) => (
              <div class="lb-5k-row" onClick={() => props.onPlayerClick(l.key)} title={`${l.name} — ${l.count} 5Ks`}>
                <span class="lb-rank w-6 text-center shrink-0">{i() + 4}</span>
                <span class="w-2 h-2 rounded-full shrink-0" style={{ background: props.colors.get(l.key) ?? GOLD }} />
                <div class="min-w-0 flex-1">
                  <FlagName class="text-sm font-medium text-text-primary truncate lb-name-link block" text={l.name} />
                  <div class="lb-5k-rowbar mt-1.5">
                    <span style={{ width: `${Math.max(8, Math.round((100 * l.count) / leadCount()))}%` }} />
                  </div>
                </div>
                <span class="lb-fk-dist text-sm tabular-nums shrink-0">{l.count}</span>
                <FiveKBadge />
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function EmptyFiveK(props: { meters: number | undefined }) {
  return (
    <div class="lb-panel py-20 text-center lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <div class="text-3xl mb-3">🎯</div>
      <p class="text-text-secondary text-sm font-medium mb-1">No 5Ks yet</p>
      <p class="text-text-muted text-xs max-w-sm mx-auto">
        Nobody has landed within {fiveKLabel(props.meters, distanceUnit())} of a target so far. The first 5K shows up here the moment it happens.
      </p>
    </div>
  );
}
