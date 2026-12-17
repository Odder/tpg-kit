/**
 * /analysis/proximity ("Proximity" in the nav) — the default analysis tool:
 * ONE map-first page, two scoring modes.
 *
 * It replaces Closest Single/Multi/Group and Midpoint Single/Multi as the
 * default; those stay reachable as "Classic" pages (nav → Analysis → Classic)
 * at their original URLs. Its state lives under its own keys (the
 * `tpg_labs_analysis*` names date from its Labs days) and never touches the
 * classic pages' stores.
 *
 * Closest and Midpoint are the same page wearing different math: a target,
 * data, and a ranking function. The SETUP rail carries a "Closest | Midpoint"
 * scoring selector; Closest ranks your points by distance to the target,
 * Midpoint ranks A×B pair midpoints — switching modes just adds the second
 * dataset and swaps the ranking. Everything else (map-first layout, standings
 * rail, selection, context menus, layers, mobile bottom sheet) is shared.
 *
 * Only Classic has (hence "Open in Classic" in the setup menu): Midpoint
 * simulations + coverage quality, KML overlays, "top pairs through this point".
 * Links: reads its own `?s=` setup shares AND the classic link format (`t=`,
 * `pl=`, `pn=`, `f=`, `v=`, `l=`, `sc=`) — see ./link-import.ts.
 * Cardinality rule (owner-confirmed): a roster of exactly ONE player presents
 * as the flat solo view — competitor standings start at 2 players, and
 * dropping back to 1 down-converts immediately.
 * Design record: the gap-fill plan lives in the session scratchpad
 * (lab-gapfill-design.md) and the project memory.
 *
 * SETUPS: the page is mounted once per named setup (one per TPG) — see
 * ./setups.ts. Everything that belongs to a TPG (targets, scoring mode, game
 * rules, polygon filter, pickers, roster) is keyed by the setup; layer
 * toggles and ignored points stay global.
 */
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js';
import { TargetCard } from '@tpg-kit/widgets';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { AddPointDialog, type AddPointDestination } from './analysis/AddPointDialog';
import { PolygonFilter } from '@tpg-kit/widgets';
import { FlagText } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { PointDetailRow } from '@tpg-kit/widgets';
import { Map as MapComponent, MapDisplayOptions, LayerIcons, createLayerPlace, useMapContext, type ClickedPoint, type ClickedMidpoint, type ContextMenuExtraOption, type TargetLabel, type LayerOption } from '@tpg-kit/map';
import type { LayerSubSetting } from '@tpg-kit/map';
import { MarkerLayer, CircleLayer, ArcLayer, BatchedArcLayer, BatchedCircleLayer, BatchedMarkerLayer, PinLayer, VoronoiLayer, PlayerVoronoiLayer, ContourLayer, RadiusLayer, type CircleGroup, type MarkerDefinition } from '@tpg-kit/map';
import { AntipodeZoneCircle } from './closest/ClosestMap';
import { VoronoiWarningModal } from '@tpg-kit/widgets';
import { useVoronoiGate } from '@tpg-kit/widgets';
import { useRadiusContours } from './analysis/useRadiusContours';
import { createDeadzones, DeadzonesLayer, DEADZONE_STYLES, type DeadzoneStyle } from './analysis/Deadzones';
import { generateClosestContours } from '@tpg-kit/geo';
import { generateMergedContours } from './midpoint/tools';
import { mapTheme, defaultMapTheme } from '@tpg-kit/shell/settings';
import { createTargetStore } from '@tpg-kit/widgets';
import {
  applyPolygonFilter,
  polygonFilterActive,
  polygonFilterData,
  polygonFilterFileName,
  polygonFilterMode,
  setPolygonFilterMode,
  loadPolygonFilterFromMyMaps,
  clearPolygonFilter,
} from './stores/polygon-filter';
import * as polygonFilter from './stores/polygon-filter';
import { getAntipode } from './stores/closest';
import { useLocationCache } from '@tpg-kit/widgets';
import { useIsMobile } from '@tpg-kit/solid';
import { getDistanceToTarget, getDistance, findTopMidpoints, calculateReflection, ANTIPODAL_THRESHOLD_KM } from '@tpg-kit/geo';
import { initWasm, isWasmReady } from '@tpg-kit/geo-wasm';
import { formatCoordinate, googleMapsUrl } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel, distanceFormat } from '@tpg-kit/shell/settings';
import { wasmFindTopMidpoints } from '@tpg-kit/geo-wasm';
import {
  closestSingleDiscord,
  closestSingleTSV,
  closestMultiDiscord,
  closestMultiTSV,
  midpointSingleDiscord,
  midpointSingleTSV,
  midpointMultiDiscord,
  midpointMultiTSV,
} from '@tpg-kit/format';
import { downloadTSV } from '@tpg-kit/browser';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { Modal } from '@tpg-kit/ui';
import { createPanels } from './analysis/panels';
import { createLabRoster, singleCompetitor, nextColor, enabledMembers, memberTargets, type LabCompetitor, type LabMember } from './analysis/roster';
import { decodeLabState, labShareUrl, type LabShareState, type ShareCompetitor, type ShareMemberRef, type ShareProvenance } from './analysis/share';
import { readLinkImport, isFieldLink, linkRoster, linkToShareState, classicPath, missingPlayersNotice, type LinkImport, type LinkPlayer, type ClassicInput, type ClassicMember } from './analysis/link-import';
import { usePageShare } from '@tpg-kit/solid';
import { useLocation, useNavigate } from '@solidjs/router';
import {
  activeSetupId,
  activeSetup,
  setups,
  createSetup,
  takeSetupEntry,
  setupPrefix,
  pickerKey,
  rosterKvKey,
  LEGACY_ROSTER_KEY,
  DEFAULT_SETUP_ID,
  readSetupRules,
  writeSetupRules,
  updateSetupSummary,
  queueForNextMount,
  takeQueued,
  headerName,
  type SetupPolygon,
  type SetupRules,
} from './analysis/setups';
import { SetupSwitcher } from './analysis/SetupSwitcher';
import { siteApi } from '@tpg-kit/shell/api';
import { newerFollowedRound, resolveRoundPayload, type RoundImportPayload, type RoundRef } from '@tpg-kit/widgets';
import { sigOfEntries } from '@tpg-kit/widgets';
import { parseCoordinate } from '@tpg-kit/geo';
import type { RoundProvenance } from '@tpg-kit/widgets';
import { classifyRosterPaste, searchDatasetSources } from '@tpg-kit/import';
import { parseExcelPlayers, matchPlayersToUsers, loadMatchedPlayers, isValidPlayerMatch, parseExcelTeams, matchTeamsToUsers, loadMatchedTeams, isValidTeamMatch, type MatchedPlayerRow, type MatchedTeamRow } from '@tpg-kit/import';
import { fetchPlayers, fetchPlayerData, findPlayerByName, fetchUserList, fetchUserPoints } from '@tpg-kit/shell/sources';
import { parseCSV, type User } from '@tpg-kit/import';
import { deduplicateByProximity } from '@tpg-kit/geo';
import { accessToken } from '@tpg-kit/shell/auth';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import { loadEditorFiles, type EditorFile } from '@tpg-kit/browser/datasets';
import { loadEditorFilePoints } from '@tpg-kit/shell/sources';
import type { Coordinate, Point, ClosestPointResult, CombinationResult, PlayerLeaderboardResult, TeamLeaderboardResult } from '@tpg-kit/geo';

const MAX_ROWS = 150;
const MID_TOP_N = 100;

type ScoringMode = 'closest' | 'midpoint';

interface RankedResult extends ClosestPointResult {
  /** Nearest point ON the target geometry (line/circle aware) — arc endpoint. */
  nearestPoint: Coordinate;
}

const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';
const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';

// ── Map styling comes from Settings → Appearance, with the classic pages'
//    meaning: the dataset (closest) / List A is Colour A, List B is Colour B,
//    midpoints are AB Derived, ideal positions A/B Derived, targets Target. ──
const listColor = (list: 'A' | 'B') => (list === 'A' ? mapTheme().colorA : mapTheme().colorB);
/** This page's own tuned size, scaled by how far the user moved that setting
 *  off its default — so the defaults look exactly as designed, and the
 *  sliders still grow and shrink everything in proportion. */
const themed = (base: number, key: 'pointSize' | 'highlightSize' | 'targetSize') =>
  (base * mapTheme()[key]) / defaultMapTheme[key];

// One-time key migration from the page's PoC era — early testers (and the
// author) keep their state.
(() => {
  try {
    const renames: [string, string][] = [
      ['tpg_poc_closest_targets', 'tpg_labs_analysis_targets'],
      ['tpg_poc_closest_target_mode', 'tpg_labs_analysis_target_mode'],
      ['tpg_poc_closest_target_prov', 'tpg_labs_analysis_target_prov'],
      ['tpg_poc_closest_display', 'tpg_labs_analysis_display'],
      ['tpg_selection_poc_closest_dataset', 'tpg_selection_labs_analysis_dataset'],
      ['tpg_selection_poc_closest_dataset_b', 'tpg_selection_labs_analysis_dataset_b'],
      ['tpg_csv_poc_closest_dataset', 'tpg_csv_labs_analysis_dataset'],
      ['tpg_csv_poc_closest_dataset_b', 'tpg_csv_labs_analysis_dataset_b'],
    ];
    for (const [from, to] of renames) {
      const v = localStorage.getItem(from);
      if (v !== null && localStorage.getItem(to) === null) localStorage.setItem(to, v);
    }
  } catch {}
})();

/** Where the last mounted setup left the camera — a switch rebuilds the map,
 *  and it should pick up where the eye was instead of snapping to the world. */
let lastCamera: { center: Coordinate; zoom: number } | null = null;

function CameraMemo() {
  const { map, isReady } = useMapContext();
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? m : null;
    },
    m => {
      if (!m) return;
      const save = () => {
        const c = m.getCenter();
        lastCamera = { center: { lat: c.lat, lng: c.lng }, zoom: m.getZoom() };
      };
      m.on('moveend', save);
      return () => m.off('moveend', save);
    }
  );
  return null;
}

/**
 * Route entry — one mount per SETUP. Each setup owns its own storage slots
 * (./setups.ts), so switching simply remounts the page against the new ones:
 * every load path runs as on a fresh visit, and in-flight work from the old
 * setup can only land in the old setup's slots.
 */
export function Analysis() {
  return (
    <Show when={activeSetupId()} keyed>
      {id => <AnalysisSetup setupId={id} />}
    </Show>
  );
}

function AnalysisSetup(props: { setupId: string }) {
  // One mount per setup (the <Show keyed> above): the id is this mount's for good, and never
  // follows the prop, hence untrack.
  const SETUP_ID = untrack(() => props.setupId);
  const PICK_A = pickerKey(SETUP_ID, 'a');
  const PICK_B = pickerKey(SETUP_ID, 'b');
  const entryHow = takeSetupEntry();
  const location = useLocation();
  const navigate = useNavigate();
  const initialCamera = lastCamera;
  const store = createTargetStore(setupPrefix(SETUP_ID), localStorage);
  const [wasmReady, setWasmReady] = createSignal(isWasmReady());
  const roster = createLabRoster(
    rosterKvKey(SETUP_ID),
    SETUP_ID === DEFAULT_SETUP_ID ? LEGACY_ROSTER_KEY : undefined
  );
  // The page has opened: what was stored shows, and an inbound link has put its targets in. The
  // newest-round check (below, beside applyRoundPayload) waits for this.
  const [opened, setOpened] = createSignal(false);
  onSettled(() => {
    store.loadTargets();
    store.loadTargetModeSettings();
    applySetupPolygon();
    void roster.load();
    void initWasm().then(() => setWasmReady(isWasmReady()));
    // A shared link opened as a NEW setup arrives here, in its own slots.
    const queued = takeQueued<PendingImport>();
    if (queued) {
      applyShared(queued.state);
      applyLinkExtras(queued.extras);
    }
    // Inbound links — our own `?s=` setup shares, and the classic format the
    // rest of the ecosystem speaks. Read once, then strip the query so a
    // reload doesn't re-apply it. Via the ROUTER's location: on an in-app
    // navigation the browser URL only updates after this mount.
    const search = location.search;
    let link: LinkImport | null = null;
    if (search) {
      navigate(location.pathname, { replace: true });
      const s = new URLSearchParams(search).get('s');
      if (s) {
        const state = decodeLabState(s);
        if (state) setPendingShare({ state, from: 'share' });
      } else link = readLinkImport(search);
    }
    // A link reads the setup it lands in (its undo keeps the targets as they were), and the targets
    // loaded above show at Solid's next flush: the microtask runs after it. The page has opened once
    // the link has had its say, so what waits for `opened` sees the targets the link left.
    queueMicrotask(() => {
      if (link) void receiveLink(link);
      setOpened(true);
    });
  });

  /** A setup waiting on "open as new / replace this one". */
  interface PendingImport {
    state: LabShareState;
    extras?: LinkExtras;
    from: 'share' | 'link';
  }
  type LinkExtras = Pick<LinkImport, 'filter' | 'view' | 'voronoi'>;
  const [pendingShare, setPendingShare] = createSignal<PendingImport | null>(null);

  // Escape disarms pick mode — from anywhere, not just the pick button.
  // P types a point in (not while typing, and not over another dialog).
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pickingTargetId()) {
        setPickingTargetId(null);
        setPickingField(null);
        return;
      }
      if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        const t = e.target;
        const typing =
          t instanceof HTMLInputElement ||
          t instanceof HTMLTextAreaElement ||
          t instanceof HTMLSelectElement ||
          (t instanceof HTMLElement && t.isContentEditable);
        if (typing || addPoint() || document.querySelector('[aria-modal="true"]')) return;
        e.preventDefault();
        setAddPoint({ initial: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const { getLocation, prefetchLocations } = useLocationCache();

  // ── setup state ──
  const [pickingTargetId, setPickingTargetId] = createSignal<string | null>(null);
  const [pickingField, setPickingField] = createSignal<'coord' | 'lineEnd' | null>(null);
  const [rawPointsA, setRawPointsA] = createSignal<Point[]>([]);
  const [datasetNameA, setDatasetNameA] = createSignal('');
  const [rawPointsB, setRawPointsB] = createSignal<Point[]>([]);
  const [datasetNameB, setDatasetNameB] = createSignal('');

  // ── ignored points — persisted, scoped by dataset name so one dataset's
  //    exclusions never leak into another. A visible chip in the data section
  //    keeps the filter honest (no invisible permanent state). ──
  const IGNORED_KEY = 'tpg_labs_analysis_ignored';
  const [ignoredMap, setIgnoredMap] = createSignal<Record<string, string[]>>(
    (() => {
      try {
        const parsed = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? '{}');
        return typeof parsed === 'object' && parsed !== null ? parsed : {};
      } catch {
        return {};
      }
    })()
  );
  // Scoring mode is declared before the data memos below — they branch on it
  // and Solid memos evaluate eagerly at creation.
  // Display toggles are GLOBAL (how you like to look at the map); scoring and
  // game rules belong to the SETUP. Before setups, both lived in the display
  // blob — the default setup inherits its rules from there once.
  const DISPLAY_KEY = 'tpg_labs_analysis_display';
  const storedDisplay = (() => {
    try {
      return JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? '{}');
    } catch {
      return {} as Record<string, unknown>;
    }
  })();
  const storedRules: Partial<SetupRules> =
    readSetupRules(SETUP_ID) ??
    (SETUP_ID === DEFAULT_SETUP_ID
      ? { mode: storedDisplay.mode, antipodeRadius: storedDisplay.radius, midMinPairKm: storedDisplay.midMinPair }
      : {});
  const [scoringMode, setScoringMode] = createSignal<ScoringMode>(
    storedRules.mode === 'midpoint' ? 'midpoint' : 'closest'
  );

  const coordKey = (p: Coordinate) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  // A coordinate as plain data: what an effect's compute hands its apply, which must not read a store.
  const plain = (c: Coordinate): Coordinate => ({ lat: c.lat, lng: c.lng });
  // A roster of exactly ONE competitor collapses back to single behavior:
  // flat standings, solo map — the competitor IS the data. Multi starts at 2.
  const soloCompetitor = () =>
    scoringMode() === 'closest' && roster.competitors.length === 1 ? roster.competitors[0] : null;
  // Midpoint twin: one team whose two enabled members become List A × List B.
  const soloMidTeam = () =>
    scoringMode() === 'midpoint' && roster.competitors.length === 1 ? roster.competitors[0] : null;
  const soloMidMembers = (): [LabMember, LabMember] | null => {
    const t = soloMidTeam();
    if (!t) return null;
    const en = enabledMembers(t);
    return en.length === 2 ? [en[0], en[1]] : null;
  };
  // Scope key = the picker's stored selection REF (stable identity), never the
  // display name — two datasets sharing a name must not share exclusions.
  const selectionScope = (pickerKey: string, fallbackName: string) => {
    try {
      const s = JSON.parse(localStorage.getItem(`tpg_selection_${pickerKey}`) ?? 'null');
      if (s && typeof s === 'object') {
        if (s.mode === 'user') return `user:${s.discordId ?? s.userName ?? ''}`;
        if (s.mode === 'community') return `community:${s.communityId ?? ''}`;
        if (s.mode === 'csv')
          return s.csvSourceType === 'editor' ? `file:${s.editorFileId ?? ''}` : `upload:${s.filename ?? ''}`;
      }
    } catch {}
    return `name:${fallbackName || '(unnamed)'}`;
  };
  const scopeA = createMemo(() => {
    rawPointsA(); // re-read the stored selection whenever a load lands
    return selectionScope(PICK_A, datasetNameA());
  });
  const scopeB = createMemo(() => {
    rawPointsB();
    return selectionScope(PICK_B, datasetNameB());
  });
  const ignoredSetA = createMemo(() => new Set(ignoredMap()[scopeA()] ?? []));
  const ignoredSetB = createMemo(() => new Set(ignoredMap()[scopeB()] ?? []));

  // ── member-level data: every roster point flows through here. Ignores are
  //    scoped per MEMBER (roster:<memberId>) — Phase-2 player scopes survive
  //    because the migration keeps the old id as the member id. ──
  const rosterScope = (memberId: string) => `roster:${memberId}`;
  const memberPoints = (m: LabMember): Point[] => {
    const base = polygonFilterActive() ? applyPolygonFilter(m.points) : m.points;
    const ig = ignoredMap()[rosterScope(m.id)];
    if (!ig?.length) return base;
    const set = new Set(ig);
    return base.filter(pt => !set.has(coordKey(pt)));
  };
  const competitorPoints = (c: LabCompetitor): Point[] =>
    enabledMembers(c).flatMap(m => memberPoints(m));
  const memberOwningCoord = (c: LabCompetitor, pt: Coordinate): LabMember | undefined => {
    const key = coordKey(pt);
    return c.members.find(m => m.points.some(p => coordKey(p) === key));
  };
  /** Benched roster points across ALL competitors — rendered faded, right-click restores. */
  const rosterIgnoredPoints = createMemo<{ point: Point; compId: string; memberId: string }[]>(() => {
    if (roster.competitors.length === 0) return [];
    const out: { point: Point; compId: string; memberId: string }[] = [];
    for (const c of roster.competitors) {
      for (const m of c.members) {
        if (!m.enabled) continue;
        const ig = ignoredMap()[rosterScope(m.id)];
        if (!ig?.length) continue;
        const set = new Set(ig);
        const base = polygonFilterActive() ? applyPolygonFilter(m.points) : m.points;
        for (const pt of base) if (set.has(coordKey(pt))) out.push({ point: pt, compId: c.id, memberId: m.id });
      }
    }
    return out;
  });

  function setIgnoredKey(scope: string, key: string, on: boolean) {
    setIgnoredMap(m => {
      const cur = new Set(m[scope] ?? []);
      if (on) cur.add(key);
      else cur.delete(key);
      const next = { ...m };
      if (cur.size) next[scope] = [...cur];
      else delete next[scope];
      try {
        localStorage.setItem(IGNORED_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  // The context menu carries the clicked MEMBER's id, so an ignore lands in
  // that member's scope — never the hidden picker dataset's. Solo paths
  // resolve the owning member from the coordinate.
  const [menuMemberId, setMenuMemberId] = createSignal<string | null>(null);
  const ignoreScopeForPoint = (pt: Coordinate, list: 'A' | 'B') => {
    const mid = menuMemberId();
    if (mid !== null) return rosterScope(mid);
    const solo = soloCompetitor();
    if (solo) {
      const m = memberOwningCoord(solo, pt);
      if (m) return rosterScope(m.id);
    }
    const pair = soloMidMembers();
    if (pair) return rosterScope(pair[list === 'A' ? 0 : 1].id);
    return list === 'A' ? scopeA() : scopeB();
  };
  const ignorePoint = (pt: Coordinate, list: 'A' | 'B') =>
    setIgnoredKey(ignoreScopeForPoint(pt, list), coordKey(pt), true);
  const unignorePoint = (pt: Coordinate, list: 'A' | 'B') =>
    setIgnoredKey(ignoreScopeForPoint(pt, list), coordKey(pt), false);
  function clearIgnored() {
    // Only the VISIBLE scopes — with a roster, every member scope; without,
    // the picker scopes that are actually shown in the current mode.
    setIgnoredMap(m => {
      const next = { ...m };
      if (roster.competitors.length > 0) {
        for (const c of roster.competitors) for (const mem of c.members) delete next[rosterScope(mem.id)];
      } else {
        delete next[scopeA()];
        if (!isClosest()) delete next[scopeB()];
      }
      try {
        localStorage.setItem(IGNORED_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  const filteredA = createMemo(() => {
    // A one-competitor roster IS the data: closest → the whole competitor,
    // midpoint → its first enabled member as List A.
    const solo = soloCompetitor();
    if (solo) return competitorPoints(solo); // polygon + member ignores applied
    const pair = soloMidMembers();
    if (pair) return memberPoints(pair[0]);
    return polygonFilterActive() ? applyPolygonFilter(rawPointsA()) : rawPointsA();
  });
  const filteredB = createMemo(() => {
    const pair = soloMidMembers();
    if (pair) return memberPoints(pair[1]);
    return polygonFilterActive() ? applyPolygonFilter(rawPointsB()) : rawPointsB();
  });
  const rosterFeedsSolo = () => soloCompetitor() !== null || soloMidMembers() !== null;
  const pointsA = createMemo(() => {
    if (rosterFeedsSolo()) return filteredA(); // member-scoped already
    const ig = ignoredSetA();
    return ig.size ? filteredA().filter(p => !ig.has(coordKey(p))) : filteredA();
  });
  const pointsB = createMemo(() => {
    if (rosterFeedsSolo()) return filteredB();
    const ig = ignoredSetB();
    return ig.size ? filteredB().filter(p => !ig.has(coordKey(p))) : filteredB();
  });
  const ignoredPointsA = createMemo(() => {
    if (rosterFeedsSolo()) return [];
    const ig = ignoredSetA();
    return ig.size ? filteredA().filter(p => ig.has(coordKey(p))) : [];
  });
  const ignoredPointsB = createMemo(() => {
    if (rosterFeedsSolo()) return [];
    const ig = ignoredSetB();
    return ig.size ? filteredB().filter(p => ig.has(coordKey(p))) : [];
  });
  const ignoredVisibleCount = () =>
    roster.competitors.length > 0
      ? rosterIgnoredPoints().length
      : ignoredPointsA().length + (isClosest() ? 0 : ignoredPointsB().length);

  // ── display options — persisted (scoring mode declared above the data memos) ──
  const [showPoints, setShowPoints] = createSignal(storedDisplay.points ?? true);
  const [showPointsB, setShowPointsB] = createSignal(storedDisplay.pointsB ?? true);
  const [showMidpoints, setShowMidpoints] = createSignal(storedDisplay.midpoints ?? true);
  const [showTopArcs, setShowTopArcs] = createSignal(storedDisplay.arcs ?? true);
  // Off by default. Stored under a new name: the old `zone` key always held
  // the old default (`true`), so reading it would keep the circle on for everyone.
  const [showZone, setShowZone] = createSignal<boolean>(storedDisplay.antipodeZone ?? false);
  const [showTargets, setShowTargets] = createSignal<boolean>(storedDisplay.targets ?? true);
  // Players/teams whose points are hidden on the map. Per SETUP — the ids
  // belong to its roster — so each TPG's setup keeps its own decluttering.
  const HIDDEN_KEY = `${setupPrefix(SETUP_ID)}_hidden`;
  const [hiddenComps, setHiddenComps] = createSignal<ReadonlySet<string>>(
    new Set(
      (() => {
        try {
          const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
          return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
        } catch {
          return [];
        }
      })()
    )
  );
  const compShown = (id: string) => !hiddenComps().has(id);
  /** Takes the ids to SHOW; everyone else on the roster is hidden (stale ids drop out). */
  function showOnlyComps(visibleIds: string[]) {
    const visible = new Set(visibleIds);
    const hidden = roster.competitors.filter(c => !visible.has(c.id)).map(c => c.id);
    setHiddenComps(new Set(hidden));
    try {
      if (hidden.length) localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
      else localStorage.removeItem(HIDDEN_KEY);
    } catch {}
  }
  const [antipodeRadius, setAntipodeRadius] = createSignal(storedRules.antipodeRadius ?? 5);
  const [showIgnoredPts, setShowIgnoredPts] = createSignal(storedDisplay.showIgnored ?? true);
  const [showAllPaths, setShowAllPaths] = createSignal(storedDisplay.allPaths ?? false);
  const [showVoronoi, setShowVoronoi] = createSignal(storedDisplay.voronoi ?? false);
  const [voronoiOpacity, setVoronoiOpacity] = createSignal(storedDisplay.voronoiOpacity ?? 15);
  const [showRings, setShowRings] = createSignal(storedDisplay.rings ?? false);
  const [ringsMode, setRingsMode] = createSignal<'auto' | 'manual'>(
    storedDisplay.ringsMode === 'manual' ? 'manual' : 'auto'
  );
  const [ringsManualDist, setRingsManualDist] = createSignal(storedDisplay.ringsDist ?? 500);
  // Default to ONE source family in midpoint — both at once is legible only
  // on sparse data; 'both' stays a click away.
  const [ringsSources, setRingsSources] = createSignal<'both' | 'a' | 'b'>(
    storedDisplay.ringsSources === 'both' || storedDisplay.ringsSources === 'b'
      ? storedDisplay.ringsSources
      : 'a'
  );
  const [showIdeal, setShowIdeal] = createSignal(storedDisplay.ideal ?? false);
  // "Radius" layer. Its keys steer clear of `radius`, which pre-setups storage
  // used for the antipode radius (see storedRules above).
  const [showPointRadius, setShowPointRadius] = createSignal(storedDisplay.pointRadius ?? false);
  const [pointRadiusKm, setPointRadiusKm] = createSignal<number>(storedDisplay.pointRadiusKm ?? 100);
  const [pointRadiusSources, setPointRadiusSources] = createSignal<'both' | 'a' | 'b'>(
    storedDisplay.pointRadiusSources === 'a' || storedDisplay.pointRadiusSources === 'b'
      ? storedDisplay.pointRadiusSources
      : 'both'
  );
  // "Deadzones" layer (./Deadzones.tsx)
  const [showDeadzones, setShowDeadzones] = createSignal<boolean>(storedDisplay.deadzones ?? false);
  // Where the deadzones' own marks stack: its mark is written last among the map's layers, below.
  const deadzoneMarks = createLayerPlace();
  const [deadzoneStyle, setDeadzoneStyle] = createSignal<DeadzoneStyle>(
    DEADZONE_STYLES.includes(storedDisplay.deadzoneStyle) ? storedDisplay.deadzoneStyle : 'peaks'
  );
  const [deadzoneScope, setDeadzoneScope] = createSignal<'world' | 'view'>(storedDisplay.deadzoneScope === 'world' ? 'world' : 'view');
  const [deadzoneCount, setDeadzoneCount] = createSignal<number>(storedDisplay.deadzoneCount ?? 25);
  const [deadzoneLand, setDeadzoneLand] = createSignal<boolean>(storedDisplay.deadzoneLand ?? true);
  // Gradient style: clear below "from", black past "to"
  const [deadzoneFromKm, setDeadzoneFromKm] = createSignal<number>(storedDisplay.deadzoneFromKm ?? 50);
  const [deadzoneToKm, setDeadzoneToKm] = createSignal<number>(storedDisplay.deadzoneToKm ?? 500);
  // …or black from the worst deadzone in scope (Of / Land only)
  const [deadzoneToWorst, setDeadzoneToWorst] = createSignal<boolean>(storedDisplay.deadzoneToWorst ?? true);
  const [deadzoneOpacity, setDeadzoneOpacity] = createSignal<number>(storedDisplay.deadzoneOpacity ?? 45);
  const [midTopN, setMidTopN] = createSignal(storedDisplay.midTopN ?? MID_TOP_N);
  const [midMinPairKm, setMidMinPairKm] = createSignal(storedRules.midMinPairKm ?? 0);
  createEffect(
    () =>
        JSON.stringify({
          points: showPoints(),
          pointsB: showPointsB(),
          midpoints: showMidpoints(),
          arcs: showTopArcs(),
          antipodeZone: showZone(),
          targets: showTargets(),
          showIgnored: showIgnoredPts(),
          allPaths: showAllPaths(),
          voronoi: showVoronoi(),
          voronoiOpacity: voronoiOpacity(),
          rings: showRings(),
          ringsMode: ringsMode(),
          ringsDist: ringsManualDist(),
          ringsSources: ringsSources(),
          ideal: showIdeal(),
          pointRadius: showPointRadius(),
          pointRadiusKm: pointRadiusKm(),
          pointRadiusSources: pointRadiusSources(),
          deadzones: showDeadzones(),
          deadzoneStyle: deadzoneStyle(),
          deadzoneCount: deadzoneCount(),
          deadzoneScope: deadzoneScope(),
          deadzoneLand: deadzoneLand(),
          deadzoneFromKm: deadzoneFromKm(),
          deadzoneToKm: deadzoneToKm(),
          deadzoneToWorst: deadzoneToWorst(),
          deadzoneOpacity: deadzoneOpacity(),
          midTopN: midTopN(),
        }),
    display => {
      try {
        localStorage.setItem(DISPLAY_KEY, display);
      } catch {}
    }
  );

  // ── the setup's own polygon filter. The filter store is one app-wide
  //    singleton (production pages read it too), so a setup RECORDS its
  //    filter and re-applies it on mount; only My Maps URLs survive, exactly
  //    as across a reload. ──
  const POLYGON_URL_KEY = 'tpg_polygon_filter_url';
  const [polygonTracked, setPolygonTracked] = createSignal(false);
  const [polygonRecord, setPolygonRecord] = createSignal<SetupPolygon | undefined>(storedRules.polygon);
  const liveUrl = () => {
    try {
      return localStorage.getItem(POLYGON_URL_KEY);
    } catch {
      return null;
    }
  };
  function applySetupPolygon() {
    // Never recorded: a new setup starts clean; the pre-setups state adopts
    // whatever filter was already saved.
    const rec: SetupPolygon =
      storedRules.polygon ??
      (entryHow === 'new' ? { url: null, mode: 'inside' } : { url: liveUrl(), mode: polygonFilterMode() });
    setPolygonRecord(rec); // recorded now — a switch mid-load must not lose it
    setPolygonFilterMode(rec.mode);
    const current = polygonFilterActive() && polygonFilterFileName() === 'My Maps' ? liveUrl() : null;
    if (rec.url && rec.url !== current) {
      clearPolygonFilter();
      void loadPolygonFilterFromMyMaps(rec.url)
        .catch(e => console.warn('[analysis] setup polygon failed to load:', e))
        .finally(() => setPolygonTracked(true));
      return;
    }
    if (!rec.url && polygonFilterActive()) clearPolygonFilter();
    setPolygonTracked(true);
  }
  // Follow the live filter once this setup's own is in place. The store sets its signals and writes
  // its URL in one tick, and this half runs at the flush after, so the URL is already the new one.
  // The record is then written a microtask later, in a flush of its own.
  createEffect(
    () => {
      if (!polygonTracked()) return null;
      polygonFilterData();
      return { active: polygonFilterActive(), isUrl: polygonFilterFileName() === 'My Maps', mode: polygonFilterMode() };
    },
    live => {
      if (!live) return;
      queueMicrotask(() => setPolygonRecord({ url: live.active && live.isUrl ? liveUrl() : null, mode: live.mode }));
    }
  );

  createEffect(
    (): SetupRules => {
      const polygon = polygonRecord();
      return {
        mode: scoringMode(),
        antipodeRadius: antipodeRadius(),
        midMinPairKm: midMinPairKm(),
        ...(polygon ? { polygon } : {}),
      };
    },
    rules => writeSetupRules(SETUP_ID, rules)
  );

  const isClosest = () => scoringMode() === 'closest';

  // Antipode of the FIRST target — closest-mode instant-win zone.
  const antipode = createMemo(() => {
    if (!isClosest()) return null;
    const t = store.validTargets();
    return t.length > 0 ? getAntipode(t[0].coord) : null;
  });

  // ── ranking: closest mode ──
  // One scoring pipeline for any point set — min-over-targets, antipode-zone
  // priority. The solo dataset and every roster player rank through this.
  function rankPoints(points: Point[]): RankedResult[] {
    const targets = store.validTargets();
    if (targets.length === 0 || points.length === 0) return [];
    const mode = store.targetMode();
    const radius = store.circleRadius();
    const anti = antipode();
    const zoneKm = antipodeRadius();
    const ranked = points.map(point => {
      let best: { distance: number; nearestPoint: Coordinate; targetIndex: number } | null = null;
      targets.forEach((t, i) => {
        const r = getDistanceToTarget(point, t.coord, mode, t.lineEnd, radius);
        if (!best || r.distance < best.distance) {
          best = { distance: r.distance, nearestPoint: r.nearestPoint, targetIndex: i };
        }
      });
      const distanceToAntipode = anti ? getDistance(point, anti) : Infinity;
      return {
        point,
        distanceToTarget: best!.distance,
        distanceToAntipode,
        isInAntipodeZone: anti ? distanceToAntipode <= zoneKm : false,
        matchedTargetIndex: best!.targetIndex,
        nearestPoint: best!.nearestPoint,
      };
    });
    ranked.sort((a, b) => {
      if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
      if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
      return a.distanceToTarget - b.distanceToTarget;
    });
    return ranked;
  }

  // ── the competitor model: N entries, each a player (1 member) or a team.
  //    Cardinality drives presentation: 1 competitor = the flat solo view,
  //    competitor standings start at 2. ──
  const rosterActive = () => isClosest() && roster.competitors.length >= 2;
  /** "Teams" when any competitor has members; "Roster" for a mixed field. */
  const rosterNoun = () => {
    const teams = roster.competitors.some(c => c.members.length > 1);
    const players = roster.competitors.some(c => c.members.length === 1);
    if (teams && players) return 'Roster';
    return teams ? 'Teams' : 'Players';
  };
  /** Honest count line — "2 teams · 5 players" when mixed. */
  const rosterBreakdown = () => {
    const teams = roster.competitors.filter(c => c.members.length > 1).length;
    const players = roster.competitors.length - teams;
    if (teams > 0 && players > 0)
      return `${teams} team${teams === 1 ? '' : 's'} · ${players} player${players === 1 ? '' : 's'}`;
    return `${roster.competitors.length} ${rosterNoun().toLowerCase()}`;
  };

  interface CompetitorStanding {
    competitor: LabCompetitor;
    color: string;
    /** The competitor's own FULL ranking, member-attributed. */
    results: (RankedResult & { member?: LabMember })[];
    best: (RankedResult & { member?: LabMember }) | null;
  }

  /** Display cap for the expansion list — selection resolves against the FULL ranking. */
  const PLACEMENTS_PER_PLAYER = 10;

  /** Rank a competitor's enabled points, remembering which member owns each. */
  function rankCompetitor(c: LabCompetitor): (RankedResult & { member?: LabMember })[] {
    const owner = new Map<Point, LabMember>();
    const pts: Point[] = [];
    for (const m of enabledMembers(c)) {
      for (const pt of memberPoints(m)) {
        owner.set(pt, m);
        pts.push(pt);
      }
    }
    return rankPoints(pts).map(r => ({ ...r, member: owner.get(r.point) }));
  }

  const competitorStandings = createMemo<CompetitorStanding[]>(() => {
    if (!rosterActive()) return [];
    if (store.validTargets().length === 0) return [];
    const standings = roster.competitors.map(c => {
      const results = rankCompetitor(c);
      return { competitor: c, color: c.color, results, best: results[0] ?? null };
    });
    standings.sort((a, b) => {
      if (!a.best && !b.best) return 0;
      if (!a.best) return 1;
      if (!b.best) return -1;
      if (a.best.isInAntipodeZone !== b.best.isInAntipodeZone) return a.best.isInAntipodeZone ? -1 : 1;
      return a.best.distanceToTarget - b.best.distanceToTarget;
    });
    return standings;
  });

  // Production-formatter adapter — the multi exports speak ClosestPlayer.
  const playerResults = (): PlayerLeaderboardResult[] =>
    competitorStandings()
      .filter(s => s.best)
      .map(s => ({
        player: {
          id: s.competitor.id,
          name: s.competitor.name,
          color: s.color,
          data: {
            source: s.best!.member?.source ?? null,
            name: s.competitor.name,
            discordId: s.best!.member?.discordId,
            points: [],
          },
        },
        closestPoint: s.best!.point,
        distanceToTarget: s.best!.distanceToTarget,
        distanceToAntipode: s.best!.distanceToAntipode,
        isInAntipodeZone: s.best!.isInAntipodeZone,
        matchedTargetIndex: s.best!.matchedTargetIndex,
      }));

  // Solo flat view — when the lone competitor is a TEAM, placements keep
  // their member attribution for the row suffix.
  const soloTagged = createMemo<(RankedResult & { member?: LabMember })[]>(() => {
    const solo = soloCompetitor();
    if (!solo) return [];
    return rankCompetitor(solo).slice(0, MAX_ROWS);
  });

  const closestResults = createMemo<(RankedResult & { member?: LabMember })[]>(() => {
    if (!isClosest() || rosterActive()) return [];
    const solo = soloCompetitor();
    if (solo) return soloTagged();
    return rankPoints(pointsA()).slice(0, MAX_ROWS);
  });

  // ── ranking: midpoint mode (WASM fast path, JS fallback) ──
  // Min-over-targets, like closest: each pair scores against its nearest
  // target. A pair in the global top-N is necessarily in its matched target's
  // top-N, so a per-target search + best-per-pair merge is exact.
  function findPairs(listA: Point[], listB: Point[], topN: number, minKm: number): CombinationResult[] {
    const targets = store.validTargets();
    if (targets.length === 0 || listA.length === 0 || listB.length === 0) return [];
    wasmReady(); // recompute when the fast path arrives
    const finder = (t: Coordinate): CombinationResult[] => {
      try {
        if (isWasmReady()) return wasmFindTopMidpoints(listA, listB, t, topN, minKm);
      } catch (e) {
        console.warn('[analysis] WASM midpoints failed, JS fallback:', e);
      }
      return findTopMidpoints(listA, listB, t, topN, minKm);
    };
    if (targets.length === 1) {
      return finder(targets[0].coord).map(r => ({ ...r, matchedTargetIndex: 0 }));
    }
    const byPair = new Map<string, CombinationResult>();
    targets.forEach((t, ti) => {
      for (const r of finder(t.coord)) {
        const k = `${r.pointA.lat},${r.pointA.lng}|${r.pointB.lat},${r.pointB.lng}`;
        const prev = byPair.get(k);
        if (!prev || (r.distanceToTarget ?? Infinity) < (prev.distanceToTarget ?? Infinity)) {
          byPair.set(k, { ...r, matchedTargetIndex: ti });
        }
      }
    });
    return [...byPair.values()]
      .sort((a, b) => (a.distanceToTarget ?? Infinity) - (b.distanceToTarget ?? Infinity))
      .slice(0, topN);
  }

  // Midpoint team standings — competitors with exactly two enabled members
  // are scorable; the rest sink with a "pick 2" badge in the rail.
  const midRosterActive = () => !isClosest() && roster.competitors.length >= 2;

  interface MidTeamStanding {
    competitor: LabCompetitor;
    color: string;
    membersAB: [LabMember, LabMember] | null;
    /** The team's own top pairs (full list up to topN). */
    results: CombinationResult[];
    best: CombinationResult | null;
  }

  const midTeamStandings = createMemo<MidTeamStanding[]>(() => {
    if (!midRosterActive()) return [];
    if (store.validTargets().length === 0) return [];
    const topN = midTopN();
    const minKm = midMinPairKm();
    const standings = roster.competitors.map(c => {
      const en = enabledMembers(c);
      if (en.length !== 2) {
        return { competitor: c, color: c.color, membersAB: null, results: [], best: null };
      }
      const results = findPairs(memberPoints(en[0]), memberPoints(en[1]), topN, minKm);
      return {
        competitor: c,
        color: c.color,
        membersAB: [en[0], en[1]] as [LabMember, LabMember],
        results,
        best: results[0] ?? null,
      };
    });
    standings.sort((a, b) => {
      if (!a.best && !b.best) return 0;
      if (!a.best) return 1;
      if (!b.best) return -1;
      return (a.best.distanceToTarget ?? Infinity) - (b.best.distanceToTarget ?? Infinity);
    });
    return standings;
  });

  const midResults = createMemo<CombinationResult[]>(() => {
    if (isClosest() || midRosterActive()) return [];
    // A lone team without exactly two enabled members is NOT scorable — never
    // fall through to the hidden pickers' stale datasets.
    if (soloMidTeam() && !soloMidMembers()) return [];
    return findPairs(pointsA(), pointsB(), midTopN(), midMinPairKm());
  });

  // Production-formatter adapter for the team standings.
  const teamResults = (): TeamLeaderboardResult[] =>
    midTeamStandings()
      .filter(s => s.best && s.membersAB)
      .map(s => ({
        team: {
          id: s.competitor.id,
          name: s.competitor.name,
          color: s.color,
          playerA: {
            source: s.membersAB![0].source,
            name: s.membersAB![0].name,
            discordId: s.membersAB![0].discordId,
            points: [],
          },
          playerB: {
            source: s.membersAB![1].source,
            name: s.membersAB![1].name,
            discordId: s.membersAB![1].discordId,
            points: [],
          },
        },
        pointA: s.best!.pointA,
        pointB: s.best!.pointB,
        midpoint: s.best!.midpoint,
        distanceToTarget: s.best!.distanceToTarget ?? 0,
        distanceAB: s.best!.distanceAB,
        matchedTargetIndex: s.best!.matchedTargetIndex,
      }));

  const anyRosterActive = () => rosterActive() || midRosterActive();

  const rankedCount = () =>
    rosterActive()
      ? competitorStandings().filter(s => s.best).length
      : midRosterActive()
        ? midTeamStandings().filter(s => s.best).length
        : isClosest()
          ? closestResults().length
          : midResults().length;
  const hasResults = () => rankedCount() > 0;

  createEffect(
    (): Coordinate[] =>
      (rosterActive()
        ? competitorStandings().flatMap(s => (s.best ? [s.best.point] : []))
        : midRosterActive()
          ? midTeamStandings().flatMap(s => (s.best ? [s.best.midpoint, s.best.pointA, s.best.pointB] : []))
          : isClosest()
            ? closestResults().slice(0, 30).map(r => r.point)
            : midResults().slice(0, 30).flatMap(r => [r.midpoint, r.pointA, r.pointB])
      ).map(plain),
    coords => {
      if (coords.length) prefetchLocations(coords);
    }
  );

  // The ranking by its content, not its identity: panel remounts re-emit identical
  // datasets, and those must not count as a change.
  const resultsSig = createMemo(() =>
    rosterActive()
      ? 'r|' + competitorStandings().map(s => `${s.competitor.id},${s.best?.distanceToTarget.toFixed(1) ?? 'x'}`).join('|')
      : midRosterActive()
        ? 'mt|' + midTeamStandings().map(s => `${s.competitor.id},${s.best?.distanceToTarget?.toFixed(1) ?? 'x'}`).join('|')
        : isClosest()
          ? 'c|' + closestResults().map(r => `${r.point.lat},${r.point.lng},${r.distanceToTarget.toFixed(1)}`).join('|')
          : 'm|' + midResults().map(r => `${r.midpoint.lat.toFixed(4)},${r.midpoint.lng.toFixed(4)}`).join('|')
  );
  /** Selection state: cleared when the ranking MEANINGFULLY changes, and written by the handlers. */
  const perRanking = <T,>() =>
    createSignal<T | null>(() => {
      resultsSig();
      return null;
    });

  // ── selection: hover previews, click pins; list clicks fly, map clicks don't ──
  const [hoverIdx, setHoverIdx] = perRanking<number>();
  const [selectedIdx, setSelectedIdx] = perRanking<number>();
  // Where the map is told to fly. A row or a spot picked sets it, and a change of the target (set)
  // frames the story: the flight is kept with the targets it was last worked out for, so it moves
  // when they do, in the flush they do, and is what a click made it in between.
  const [flight, setFlight] = createSignal<{ to: { center: Coordinate; zoom: number } | null; targets: string }>(held => {
    const was = held ?? { to: null, targets: '' };
    const coords = store.validTargets().map(t => plain(t.coord));
    if (coords.length === 0) return was;
    const targets = coords.map(c => `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`).join('|');
    return targets === was.targets ? was : { to: { center: coords[0], zoom: 4 }, targets };
  });
  const flyTo = () => flight().to;
  const setFlyTo = (to: { center: Coordinate; zoom: number } | null) => setFlight(f => ({ to, targets: f.targets }));
  const [flyBounds, setFlyBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  /** The lat/lng box around a set of coordinates — for pair-arc framing. */
  const boundsOf = (coords: Coordinate[]): [Coordinate, Coordinate] => {
    const lats = coords.map(c => c.lat);
    const lngs = coords.map(c => c.lng);
    return [
      { lat: Math.min(...lats), lng: Math.min(...lngs) },
      { lat: Math.max(...lats), lng: Math.max(...lngs) },
    ];
  };
  const activeIdx = () => hoverIdx() ?? selectedIdx();
  const selectedClosest = () => (isClosest() && selectedIdx() !== null ? closestResults()[selectedIdx()!] : undefined);
  const activeClosest = () => (isClosest() && activeIdx() !== null ? closestResults()[activeIdx()!] : undefined);
  const selectedMid = () => (!isClosest() && selectedIdx() !== null ? midResults()[selectedIdx()!] : undefined);
  const activeMid = () => (!isClosest() && activeIdx() !== null ? midResults()[activeIdx()!] : undefined);

  const rowEls = new Map<number, HTMLElement>();

  // Resolve the expanded row's places (pair endpoints in midpoint mode).
  createEffect(
    () => {
      const mid = selectedMid();
      const pt = selectedClosest();
      return { mid: mid ? [mid.pointA, mid.pointB, mid.midpoint].map(plain) : null, pt: pt ? plain(pt.point) : null };
    },
    ({ mid, pt }) => {
      if (mid) prefetchLocations(mid);
      if (pt) prefetchLocations([pt]);
    }
  );

  function pickFromList(i: number) {
    setInspected(null);
    const next = selectedIdx() === i ? null : i;
    setSelectedIdx(next);
    if (next !== null) {
      const center = isClosest() ? closestResults()[next].point : midResults()[next].midpoint;
      setFlyTo({ center, zoom: isClosest() ? 6 : 4 });
      prefetchLocations([center]);
    }
  }

  function selectByCoords(coord: Coordinate, list: Coordinate[]): boolean {
    const i = list.findIndex(c => c.lat === coord.lat && c.lng === coord.lng);
    if (i === -1) return false;
    selectRow(i);
    return true;
  }

  function selectRow(i: number) {
    setInspected(null);
    setSelectedIdx(i);
    setResultsCollapsed(false);
    setSheetOpen(true);
    queueMicrotask(() => rowEls.get(i)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  function pickFromMap(point: Point) {
    // A click during pick mode always means "the target goes here" — even
    // when it lands on a ranked point. And if the background handler already
    // completed the pick this event, stand down entirely.
    if (pickingTargetId()) {
      handleMapClick(point);
      return;
    }
    if (pickJustCompleted) return;
    setInspected(null);
    if (isClosest()) selectByCoords(point, closestResults().map(r => r.point));
    else selectByCoords(point, midResults().map(r => r.midpoint));
  }

  // ── competitor selection: (playerId, placementIdx|null) + row hover ──
  // A vanished competitor drops the selection; a reshuffle keeps it.
  const [selComp, setSelComp] = createSignal<string | null>(selected => {
    resultsSig();
    if (selected == null) return null;
    const ids = rosterActive()
      ? competitorStandings().map(s => s.competitor.id)
      : midRosterActive()
        ? midTeamStandings().map(s => s.competitor.id)
        : [];
    return ids.includes(selected) ? selected : null;
  });
  // A placement index into ONE ranking means nothing in another (mode
  // switches keep competitor ids but reorder everything under them).
  const [selPlace, setSelPlace] = perRanking<number>();
  const [hoverComp, setHoverComp] = createSignal<string | null>(null);
  const compRowEls = new Map<string, HTMLElement>();

  const selectedStanding = () =>
    selComp() !== null ? competitorStandings().find(s => s.competitor.id === selComp()) : undefined;
  /** The placement driving the map highlight — an explicit pick, else the best. */
  const selectedPlacement = () => {
    const s = selectedStanding();
    if (!s) return null;
    const i = selPlace();
    return (i !== null ? s.results[i] : s.best) ?? null;
  };
  // Midpoint-team twins of the two above.
  const selectedMidStanding = () =>
    midRosterActive() && selComp() !== null
      ? midTeamStandings().find(s => s.competitor.id === selComp())
      : undefined;
  const selectedMidPair = () => {
    const s = selectedMidStanding();
    if (!s) return null;
    const i = selPlace();
    return (i !== null ? s.results[i] : s.best) ?? null;
  };

  function selectCompetitor(id: string | null, opts: { fly?: boolean; placement?: number | null } = {}) {
    setInspected(null);
    setSelectedIdx(null);
    if (id === null || (selComp() === id && opts.placement === undefined)) {
      setSelComp(null);
      setSelPlace(null);
      return;
    }
    setSelComp(id);
    setSelPlace(opts.placement ?? null);
    setResultsCollapsed(false);
    setSheetOpen(true);
    if (opts.fly) {
      if (rosterActive()) {
        const best = competitorStandings().find(x => x.competitor.id === id)?.best;
        if (best) {
          setFlyBounds(null);
          setFlyTo({ center: best.point, zoom: 5 });
          prefetchLocations([best.point]);
        }
      } else {
        // Frame the whole pair — the bare midpoint is usually open ocean.
        const best = midTeamStandings().find(x => x.competitor.id === id)?.best;
        if (best) {
          setFlyTo(null);
          setFlyBounds(boundsOf([best.pointA, best.pointB, best.midpoint]));
          prefetchLocations([best.midpoint]);
        }
      }
    }
    queueMicrotask(() => compRowEls.get(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  // Non-ranked points (List A/B in midpoint mode) — a left-click "inspects":
  // their story shows in the bottom strip without touching the standings.
  const [inspected, setInspected] = perRanking<{ point: Point; list: 'A' | 'B' }>();

  const inspectPoint = (list: 'A' | 'B') => (point: Point) => {
    if (pickingTargetId()) {
      handleMapClick(point);
      return;
    }
    if (pickJustCompleted) return;
    setSelectedIdx(null);
    setInspected({ point, list });
    prefetchLocations([point]);
  };

  // When a pick completes, every other click handler fired by the same map
  // event must stand down (MapLibre runs them all synchronously; the microtask
  // resets the flag once the event is fully dispatched).
  let pickJustCompleted = false;

  function handleMapClick(coord: Coordinate, screenPos?: { x: number; y: number }) {
    const id = pickingTargetId();
    if (id) {
      if (pickingField() === 'lineEnd') store.setTargetLineEndCoord(id, coord);
      else store.setTargetCoord(id, coord);
      setPickingTargetId(null);
      setPickingField(null);
      pickJustCompleted = true;
      queueMicrotask(() => (pickJustCompleted = false));
      return;
    }
    if (screenPos && deadzoneHit?.(screenPos.x, screenPos.y)) return;
    setSelectedIdx(null);
    setInspected(null);
    setSelComp(null);
    setSelPlace(null);
  }

  // ── voronoi: who owns this part of the map ──
  const voronoiGate = useVoronoiGate({
    wanted: showVoronoi,
    setWanted: setShowVoronoi,
    pointCount: () =>
      anyRosterActive()
        ? roster.competitors.reduce((sum, c) => sum + competitorPoints(c).length, 0)
        : isClosest()
          ? pointsA().length
          : midResults().length,
  });

  function handleVoronoiCellClick(i: number) {
    if (pickingTargetId() || pickJustCompleted) return;
    if (!isClosest()) {
      if (midResults()[i]) selectRow(i);
      return;
    }
    const p = pointsA()[i];
    if (!p) return;
    if (!selectByCoords(p, closestResults().map(r => r.point))) {
      // Owner isn't in the ranked slice — still tell its story.
      setSelectedIdx(null);
      setInspected({ point: p, list: 'A' });
    }
  }

  // VoronoiLayer highlights by input index; translate the selected row.
  const voronoiSelectedIdx = createMemo<number | undefined>(() => {
    if (!isClosest()) return selectedIdx() ?? undefined;
    const r = selectedClosest();
    if (!r) return undefined;
    const i = pointsA().findIndex(p => p.lat === r.point.lat && p.lng === r.point.lng);
    return i >= 0 ? i : undefined;
  });

  // ── contours ("Contours" in the Layers pill; the code still says rings,
  //    as does the persisted display key): the level set "score = D" —
  //    iso-distance around the target(s) in closest mode, partner-placement
  //    contours around the sources in midpoint mode. Auto tracks the #1. ──
  const ringsDist = createMemo<number | null>(() => {
    if (!showRings()) return null;
    if (ringsMode() === 'manual') return ringsManualDist() > 0 ? ringsManualDist() : null;
    const top = rosterActive()
      ? competitorStandings()[0]?.best?.distanceToTarget
      : midRosterActive()
        ? midTeamStandings()[0]?.best?.distanceToTarget
        : isClosest()
          ? closestResults()[0]?.distanceToTarget
          : midResults()[0]?.distanceToTarget;
    return top && top > 0 ? top : null;
  });

  const ringsClosestData = createMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!isClosest()) return null;
    const dist = ringsDist();
    if (dist == null) return null;
    const targets = store.validTargets();
    if (targets.length === 0) return null;
    return generateClosestContours(targets, store.targetMode(), dist, store.circleRadius(), undefined, distanceFormat());
  });

  function midRingsFor(sources: Point[], color: string): GeoJSON.FeatureCollection | null {
    const dist = ringsDist();
    if (dist == null || sources.length === 0) return null;
    wasmReady(); // union quality upgrades when WASM lands
    const features: GeoJSON.Feature[] = [];
    for (const t of store.validTargets()) {
      const fc = generateMergedContours(sources, t.coord, [dist], 360);
      for (const f of fc.features) {
        if (f.properties) f.properties.color = color;
        features.push(f);
      }
    }
    return features.length ? { type: 'FeatureCollection', features } : null;
  }
  // With team standings, rings draw for the SELECTED team only — 2×N ring
  // families would be pure noise.
  const ringsSrcA = () => {
    if (midRosterActive()) {
      const ab = selectedMidStanding()?.membersAB;
      return ab ? memberPoints(ab[0]) : [];
    }
    return pointsA();
  };
  const ringsSrcB = () => {
    if (midRosterActive()) {
      const ab = selectedMidStanding()?.membersAB;
      return ab ? memberPoints(ab[1]) : [];
    }
    return pointsB();
  };
  const ringsMidAData = createMemo(() =>
    !isClosest() && ringsSources() !== 'b' ? midRingsFor(ringsSrcA(), mapTheme().colorADerived) : null
  );
  const ringsMidBData = createMemo(() =>
    !isClosest() && ringsSources() !== 'a' ? midRingsFor(ringsSrcB(), mapTheme().colorBDerived) : null
  );

  // ── radius ("Radius" in the Layers pill): everywhere within N of a source
  //    point — the circles merged exactly (lib/geo/radius), worked out in a
  //    worker so hundreds of thousands of points stay smooth. Sources follow
  //    the contours: the dataset(s), or the SELECTED player/team under
  //    standings. ──
  const radiusPointsA = createMemo<Point[] | null>(() => {
    if (!showPointRadius()) return null;
    if (rosterActive()) {
      const s = selectedStanding();
      return s ? competitorPoints(s.competitor) : null;
    }
    if (!isClosest() && pointRadiusSources() === 'b') return null;
    return ringsSrcA();
  });
  const radiusPointsB = createMemo<Point[] | null>(() =>
    showPointRadius() && !isClosest() && pointRadiusSources() !== 'a' ? ringsSrcB() : null
  );
  const radiusA = useRadiusContours({ points: radiusPointsA, radiusKm: pointRadiusKm });
  const radiusB = useRadiusContours({ points: radiusPointsB, radiusKm: pointRadiusKm });
  const radiusColorA = () => (rosterActive() && selectedStanding()?.color) || mapTheme().colorADerived;

  // Deadzones: closest only, same sources as the radius layer. The layer hands
  // over a hit test so a click on one of its markers isn't also a background
  // click (which would drop the selected player — and with it the deadzones).
  let deadzoneHit: ((clientX: number, clientY: number) => boolean) | null = null;
  const deadzonePoints = createMemo<Point[] | null>(() => {
    if (!showDeadzones() || !isClosest()) return null;
    if (rosterActive()) {
      const s = selectedStanding();
      return s ? competitorPoints(s.competitor) : null;
    }
    return pointsA();
  });
  // The deadzones' model lives here, beside the layer row that shows its progress line (deadzoneRow):
  // the row reads the line itself, in the flush it changes. The layer on the map draws the same model.
  const deadzones = createDeadzones({
    points: deadzonePoints,
    style: deadzoneStyle,
    count: deadzoneCount,
    scope: deadzoneScope,
    landOnly: deadzoneLand,
    fromKm: deadzoneFromKm,
    toKm: deadzoneToKm,
    toWorst: deadzoneToWorst,
  });

  // ── ideal positions (midpoint): where a partner must stand for the pair's
  //    midpoint to land EXACTLY on the target — each source reflected through
  //    the first target. ──
  const idealFor = (points: Point[]): Point[] => {
    // Under min-over-targets, a reflection through ANY target is ideal.
    const targets = store.validTargets();
    if (targets.length === 0) return [];
    const out: Point[] = [];
    for (const t of targets) {
      for (const p of points) {
        const r = calculateReflection(p, t.coord);
        if (r && r.distance <= ANTIPODAL_THRESHOLD_KM) out.push({ lat: r.lat, lng: r.lng });
      }
    }
    return out;
  };
  // Under team standings, ideals follow the SELECTED team (same rule as rings).
  const idealA = createMemo<Point[]>(() =>
    !isClosest() && showIdeal() ? idealFor(midRosterActive() ? ringsSrcA() : pointsA()) : []
  );
  const idealB = createMemo<Point[]>(() =>
    !isClosest() && showIdeal() ? idealFor(midRosterActive() ? ringsSrcB() : pointsB()) : []
  );

  // ── roster building: one smart input, many sources (the DatasetsPlayers
  //    grammar, feeding the lab roster instead of the production store) ──
  const [rosterUsers, setRosterUsers] = createSignal<User[]>([]);
  const [rosterUsersLoading, setRosterUsersLoading] = createSignal(false);
  const [rosterCommunity, setRosterCommunity] = createSignal<CommunityCsvListEntry[]>([]);
  const [rosterFiles, setRosterFiles] = createSignal<EditorFile[]>([]);

  function loadRosterSources() {
    setRosterFiles(loadEditorFiles());
    if (!rosterCommunity().length) {
      void siteApi().community
        .listCsvs(accessToken())
        .then(setRosterCommunity)
        .catch(e => console.warn('[analysis] community list failed:', e));
    }
    if (!rosterUsers().length && !rosterUsersLoading()) {
      setRosterUsersLoading(true);
      void fetchPlayers()
        .then(setRosterUsers)
        .catch(e => console.warn('[analysis] players list failed:', e))
        .finally(() => setRosterUsersLoading(false));
    }
  }

  const [rosterRaw, setRosterRaw] = createSignal('');

  // What the paste is (@tpg-kit/import's classifyRosterPaste): a Discord thread, else
  // a name list, else a query. This page's two-column step (teams) goes between the first two.
  const paste = createMemo(() => classifyRosterPaste(rosterRaw()));

  // Discord thread paste — every submission becomes a player.
  const threadSubs = createMemo(() => {
    const p = paste();
    return p.kind === 'thread' ? p.submissions : [];
  });

  // TWO-column paste (tab/comma) — each row becomes a TEAM of two players.
  const teamRows = createMemo(() => {
    if (threadSubs().length > 0) return [];
    try {
      return parseExcelTeams(rosterRaw());
    } catch {
      return [];
    }
  });
  // The matching waits on a timer (a debounce) and a request, both outside Solid: an effect starts
  // them, and only their answer is written. What shows meanwhile is read off the rows themselves, in
  // the flush they change: the last matches stay listed while the next are worked out, none are once
  // there are no rows, and the matching is on until the rows asked about are the ones answered.
  const [teamMatches, setTeamMatches] = createSignal<MatchedTeamRow[]>((last = []) => (teamRows().length === 0 && last.length > 0 ? [] : last));
  const [teamsMatched, setTeamsMatched] = createSignal<unknown>(null);
  const teamMatching = () => teamRows().length > 0 && teamsMatched() !== teamRows();
  createEffect(teamRows, rows => {
    if (rows.length === 0) return;
    const teamMatchTimer = setTimeout(async () => {
      try {
        setTeamMatches(await matchTeamsToUsers(rows, { fetchUserList, fetchUserPoints }));
      } catch (e) {
        console.warn('[analysis] team matching failed:', e);
        setTeamMatches([]);
      } finally {
        setTeamsMatched(rows);
      }
    }, 300);
    return () => clearTimeout(teamMatchTimer);
  });

  // ONE-name-per-line paste — each line becomes a player (async, debounced).
  const nameLines = createMemo(() => {
    if (threadSubs().length > 0 || teamRows().length > 0) return [];
    const p = paste();
    return p.kind === 'names' ? p.lines : [];
  });
  // The names are matched as the team rows are: the question is the pasted text with its lines, a new
  // one for every change of the text.
  const nameQuery = createMemo(() => ({ text: rosterRaw(), lines: nameLines() }));
  const [nameMatches, setNameMatches] = createSignal<MatchedPlayerRow[]>((last = []) => (nameLines().length === 0 && last.length > 0 ? [] : last));
  const [namesMatched, setNamesMatched] = createSignal<unknown>(null);
  const nameMatching = () => nameLines().length > 0 && namesMatched() !== nameQuery();
  createEffect(nameQuery, query => {
    if (query.lines.length === 0) return;
    const matchTimer = setTimeout(async () => {
      try {
        setNameMatches(await matchPlayersToUsers(parseExcelPlayers(query.text), { fetchUserList, fetchUserPoints }));
      } catch (e) {
        console.warn('[analysis] name matching failed:', e);
        setNameMatches([]);
      } finally {
        setNamesMatched(query);
      }
    }, 300);
    return () => clearTimeout(matchTimer);
  });

  // Any roster mutation from the smart input consumes the setup capsule's
  // one-shot auto-fold — slamming the panel shut mid-roster-building rips the
  // input out from under the cursor.
  const keepSetupOpen = () => panels.keepSetupOpen();

  // The loaded solo dataset joins the roster as player #1 when players are
  // ADDED — going multi keeps what's already on the map. Replace-all doesn't.
  // Returns the colours taken once it has joined: the roster shows the new player only at
  // Solid's next flush, and the players added after it in the same click need its colour now.
  function absorbSoloDataset(): string[] {
    keepSetupOpen();
    const taken = takenColors();
    if (roster.competitors.length !== 0 || rawPointsA().length === 0) return taken;
    // Carry the picker selection's provenance along (source + ids).
    let source: LabMember['source'] = 'csv';
    let discordId: string | undefined;
    let communityId: string | undefined;
    try {
      const s = JSON.parse(localStorage.getItem(`tpg_selection_${PICK_A}`) ?? 'null');
      if (s?.mode === 'user') {
        source = 'user';
        discordId = s.discordId;
      } else if (s?.mode === 'community') {
        source = 'community';
        communityId = s.communityId;
      }
    } catch {}
    const solo = roster.addSingle({
      name: (datasetNameA() || 'Dataset').replace(/\.(csv|xlsx?|kml)$/i, ''),
      source,
      discordId,
      communityId,
      points: rawPointsA(),
    });
    return [...taken, solo.color];
  }

  /** Bulk builders assign colors sequentially past the ones already taken. */
  function withColors(entries: (Partial<LabMember> & { name: string })[], taken: string[]): LabCompetitor[] {
    const used = [...taken];
    return entries.map(e => {
      const color = nextColor(used);
      used.push(color);
      return singleCompetitor(e, color);
    });
  }

  function playersFromThread(taken: string[]): LabCompetitor[] {
    return withColors(
      threadSubs().map(s => ({
        name: s.username,
        source: 'csv' as const,
        points: [{ lat: s.coordinate.lat, lng: s.coordinate.lng }],
      })),
      taken
    );
  }

  async function playersFromNameMatches(taken: string[]): Promise<LabCompetitor[]> {
    const valid = nameMatches().filter(isValidPlayerMatch);
    const loaded = await loadMatchedPlayers(valid, { fetchUserList, fetchUserPoints });
    return withColors(
      loaded.map(l => ({
        name: l.user.name || l.user.username,
        source: 'user' as const,
        discordId: l.user.discord_id,
        points: l.points,
      })),
      taken
    );
  }

  async function teamsFromMatches(taken: string[]): Promise<LabCompetitor[]> {
    const valid = teamMatches().filter(isValidTeamMatch);
    const loaded = await loadMatchedTeams(valid, { fetchUserList, fetchUserPoints });
    const used = [...taken];
    return loaded.map(t => {
      const color = nextColor(used);
      used.push(color);
      const member = (side: { user: User; points: Point[] }): LabMember => ({
        id: crypto.randomUUID(),
        name: side.user.name || side.user.username,
        source: 'user',
        discordId: side.user.discord_id,
        enabled: true,
        points: side.points,
      });
      return {
        id: crypto.randomUUID(),
        name: `${t.playerA.user.name || t.playerA.user.username} × ${t.playerB.user.name || t.playerB.user.username}`,
        color,
        members: [member(t.playerA), member(t.playerB)],
      };
    });
  }

  // In-flight dataset loads — so an empty player reads "0 pts", not an
  // eternal "loading…".
  const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set());
  const markLoading = (id: string, on: boolean) =>
    setLoadingIds(prev => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  function addFromUserSearch(user: User) {
    absorbSoloDataset();
    const comp = roster.addSingle({
      name: user.name || user.username,
      source: 'user',
      discordId: user.discord_id,
      points: [],
    });
    const memberId = comp.members[0].id;
    markLoading(comp.id, true);
    void fetchPlayerData(user.discord_id)
      .then(data => roster.updateMember(comp.id, memberId, { points: data.points }))
      .catch(e => console.warn('[analysis] player points failed:', e))
      .finally(() => markLoading(comp.id, false));
  }

  function addFromCommunitySearch(entry: CommunityCsvListEntry) {
    absorbSoloDataset();
    const comp = roster.addSingle({
      name: entry.display_name,
      source: 'community',
      communityId: entry.discord_id,
      points: [],
    });
    const memberId = comp.members[0].id;
    markLoading(comp.id, true);
    void siteApi().community
      .getCsv(entry.discord_id, accessToken())
      .then(csv => {
        if (csv) roster.updateMember(comp.id, memberId, { points: deduplicateByProximity(parseCSV(csv)) });
      })
      .catch(e => console.warn('[analysis] community CSV failed:', e))
      .finally(() => markLoading(comp.id, false));
  }

  async function addFromFileSearch(file: EditorFile) {
    const points = await loadEditorFilePoints(file.id);
    if (!points) return;
    absorbSoloDataset();
    roster.addSingle({ name: file.name, source: 'csv', points });
  }

  const takenColors = () => roster.competitors.map(c => c.color);

  // One-way import from the production pages' stored rosters — the fastest
  // onboarding for existing users (no silent key migration; an explicit row).
  function readStored(key: string): any[] {
    try {
      const d = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(d) ? d : [];
    } catch {
      return [];
    }
  }
  const importRows = (): SmartInputRow[] => {
    const rows: SmartInputRow[] = [];
    // Production persists these FLAT (stores/closest.ts StoredPlayer /
    // StoredGroupMember): points live in `importedPoints` / `points` at the
    // top level, names in `sourceName`/`name` — NOT under `data`.
    const playerPoints = (p: any): Point[] | undefined => p?.importedPoints ?? p?.data?.points;
    const players = readStored('tpg_closest_players').filter(p => playerPoints(p)?.length);
    if (players.length) {
      rows.push({
        section: 'Import from your pages',
        label: `Closest players (${players.length})`,
        sub: 'Closest · Multi page',
        run: () => {
          const taken = absorbSoloDataset();
          roster.addMany(
            withColors(
              players.map(p => ({
                name: p.sourceName || p.name || p.data?.name || 'Player',
                source: p.source ?? p.data?.source ?? 'csv',
                points: playerPoints(p)!,
              })),
              taken
            )
          );
        },
      });
    }
    const memberPts = (m: any): Point[] => m?.points ?? m?.data?.points ?? [];
    const groups = readStored('tpg_closest_groups').filter(
      g => Array.isArray(g?.members) && g.members.some((m: any) => memberPts(m).length)
    );
    if (groups.length) {
      rows.push({
        section: 'Import from your pages',
        label: `Closest teams (${groups.length})`,
        sub: 'Closest · Group page',
        run: () => {
          const used = absorbSoloDataset();
          roster.addMany(
            groups.map(g => {
              const color = nextColor(used);
              used.push(color);
              return {
                id: crypto.randomUUID(),
                name: g.name || 'Team',
                color,
                members: g.members.map((m: any) => ({
                  id: crypto.randomUUID(),
                  name: m.sourceName || m.name || '',
                  source: m.source ?? m.data?.source ?? null,
                  discordId: m.discordId ?? m.data?.discordId,
                  communityId: undefined,
                  enabled: m.enabled !== false,
                  points: memberPts(m),
                })),
              };
            })
          );
        },
      });
    }
    const teams = readStored('tpg_compare_teams').filter(t => t?.playerA && t?.playerB);
    if (teams.length) {
      rows.push({
        section: 'Import from your pages',
        label: `Midpoint teams (${teams.length})`,
        sub: 'Midpoint · Multi page',
        run: () => {
          keepSetupOpen();
          const used = takenColors();
          roster.addMany(
            teams.map(t => {
              const color = nextColor(used);
              used.push(color);
              const member = (p: any): LabMember => ({
                id: crypto.randomUUID(),
                name: p?.name ?? '',
                source: p?.source ?? null,
                discordId: p?.discordId,
                communityId: p?.communityId,
                enabled: true,
                points: p?.points ?? [],
              });
              return {
                id: crypto.randomUUID(),
                name: t.name || 'Team',
                color,
                members: [member(t.playerA), member(t.playerB)],
              };
            })
          );
        },
      });
    }
    return rows;
  };

  const rosterRows = (raw: string): SmartInputRow[] => {
    // Multi-line: bulk actions first.
    if (threadSubs().length > 0) {
      const n = threadSubs().length;
      return [
        {
          section: 'Discord thread',
          label: `Add ${n} player${n === 1 ? '' : 's'} from the thread`,
          run: () => {
            const taken = absorbSoloDataset();
            roster.addMany(playersFromThread(taken));
          },
        },
        {
          section: 'Discord thread',
          label: `Replace all with these ${n}`,
          run: () => {
            keepSetupOpen();
            roster.replaceAll(playersFromThread([]));
          },
        },
      ];
    }
    if (teamRows().length > 0) {
      const matched = teamMatches().filter(isValidTeamMatch).length;
      if (matched === 0) return [];
      return [
        {
          section: 'Two-column paste',
          label: `Add ${matched} team${matched === 1 ? '' : 's'} of two`,
          run: () => {
            const taken = absorbSoloDataset();
            void teamsFromMatches(taken).then(list => roster.addMany(list));
          },
        },
        {
          section: 'Two-column paste',
          label: `Replace all with these ${matched} teams`,
          run: () => {
            keepSetupOpen();
            void teamsFromMatches([]).then(list => roster.replaceAll(list));
          },
        },
      ];
    }
    if (nameLines().length > 0) {
      const matched = nameMatches().filter(isValidPlayerMatch).length;
      if (matched === 0) return [];
      return [
        {
          section: 'Name list',
          label: `Add ${matched} matched player${matched === 1 ? '' : 's'}`,
          run: () => {
            const taken = absorbSoloDataset();
            void playersFromNameMatches(taken).then(list => roster.addMany(list));
          },
        },
        {
          section: 'Name list',
          label: `Replace all with these ${matched}`,
          run: () => {
            keepSetupOpen();
            void playersFromNameMatches([]).then(list => roster.replaceAll(list));
          },
        },
      ];
    }
    const q = raw.trim();
    if (!q) return importRows();
    // Single-line: search every source, groups ranked by best match (@tpg-kit/import's
    // searchDatasetSources).
    const groups = searchDatasetSources(q, { players: rosterUsers(), community: rosterCommunity(), files: rosterFiles() });
    return groups.flatMap((group): SmartInputRow[] => {
      if (group.kind === 'players') {
        return group.hits.map(({ player }) => ({
          section: 'Players',
          label: player.name || player.username,
          flagged: true,
          sub: player.pointCount ? `${player.pointCount.toLocaleString('en-US')} pts` : undefined,
          run: () => addFromUserSearch(player),
        }));
      }
      if (group.kind === 'community') {
        return group.hits.map(({ item: entry }) => ({
          section: 'Community',
          label: entry.display_name,
          flagged: true,
          sub: `${entry.point_count.toLocaleString('en-US')} pts · community`,
          run: () => addFromCommunitySearch(entry),
        }));
      }
      return group.hits.map(({ item: file }) => ({
        section: 'Your CSV files',
        label: file.name,
        sub: `${file.pointCount.toLocaleString('en-US')} pts`,
        run: () => void addFromFileSearch(file),
      }));
    });
  };

  const rosterHint = (raw: string) => {
    if (teamRows().length > 0) {
      if (teamMatching()) return 'Matching team rows…';
      const matched = teamMatches().filter(isValidTeamMatch).length;
      if (matched === 0) return 'No team rows matched — two known names per row (tab or comma separated).';
      if (matched < teamRows().length) return `${matched} of ${teamRows().length} rows matched — the rest have unknown names.`;
      return null;
    }
    if (nameLines().length > 0 && nameMatching()) return 'Matching names…';
    if (nameLines().length > 0 && nameMatches().filter(isValidPlayerMatch).length === 0)
      return 'No names matched — check the spelling or paste a Discord thread.';
    if (!raw.trim()) return 'Search a player, or paste a thread, a name list, or two columns for teams.';
    // Single-line query with zero hits anywhere — say so instead of silence.
    if (!raw.includes('\n')) {
      const q = raw.trim();
      // A hit in any source (searchDatasetSources).
      const any = searchDatasetSources(q, { players: rosterUsers(), community: rosterCommunity(), files: rosterFiles() }).length > 0;
      if (!any)
        return `No matches for “${q}” — import trackers first, or paste coordinates / a thread.`;
    }
    return null;
  };

  // ── share links: the whole setup as one URL ──
  const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
  const slimSharePts = (pts: Point[]): [number, number, string?][] =>
    pts.map(pt =>
      pt.description ? [round5(pt.lat), round5(pt.lng), pt.description] : [round5(pt.lat), round5(pt.lng)]
    );

  function buildShareState(): LabShareState {
    const memberRef = (m: LabMember): ShareMemberRef => {
      const ref: ShareMemberRef = { n: m.name };
      if (!m.enabled) ref.e = 0;
      if (m.source === 'user' && m.discordId) ref.u = m.discordId;
      else if (m.source === 'community' && m.communityId) ref.c = m.communityId;
      else ref.p = slimSharePts(m.points);
      return ref;
    };
    // A picker-loaded dataset shares as a roster of one (a pair in midpoint) —
    // by reference when the selection has one, embedded points otherwise.
    const pickerMember = (pickerKey: string, name: string, pts: Point[]): ShareMemberRef => {
      try {
        const s = JSON.parse(localStorage.getItem(`tpg_selection_${pickerKey}`) ?? 'null');
        if (s?.mode === 'user' && s.discordId) return { n: name || s.userName || 'Player', u: s.discordId };
        if (s?.mode === 'community' && s.communityId)
          return { n: name || s.communityName || 'Community', c: s.communityId };
      } catch {}
      return { n: name || 'Dataset', p: slimSharePts(pts) };
    };
    let rosterOut: ShareCompetitor[] = [];
    if (roster.competitors.length > 0) {
      rosterOut = roster.competitors.map(c => ({ n: c.name, m: c.members.map(memberRef) }));
    } else if (isClosest() && rawPointsA().length > 0) {
      rosterOut = [
        {
          n: (datasetNameA() || 'Dataset').replace(/\.(csv|xlsx?|kml)$/i, ''),
          m: [pickerMember(PICK_A, datasetNameA(), rawPointsA())],
        },
      ];
    } else if (!isClosest() && rawPointsA().length > 0 && rawPointsB().length > 0) {
      rosterOut = [
        {
          n: `${datasetNameA() || 'A'} × ${datasetNameB() || 'B'}`,
          m: [
            pickerMember(PICK_A, datasetNameA(), rawPointsA()),
            pickerMember(PICK_B, datasetNameB(), rawPointsB()),
          ],
        },
      ];
    }
    // Round provenance travels too: live rounds by GAME ref (the recipient
    // resolves whatever round is current — the link stays fresh forever),
    // stepped rounds pinned to their exact round.
    let prov: ShareProvenance | undefined;
    const p = store.provenance();
    if (p) {
      prov =
        p.kind === 'api'
          ? { k: 'api', g: p.gameId, n: p.gameName, s: p.season, r: p.round, ...((p.follow ?? p.live) ? { lv: 1 as const } : {}) }
          : { k: 'board', b: p.slug, i: p.index, ...((p.follow ?? p.live) ? { lv: 1 as const } : {}) };
    }
    return {
      v: 1,
      mode: scoringMode(),
      tm: store.targetMode(),
      cr: store.circleRadius(),
      targets: store.targets
        .filter(t => t.input.trim())
        .map(t => ({ i: t.input, ...(t.lineEndInput.trim() ? { l: t.lineEndInput } : {}) })),
      roster: rosterOut,
      ...(prov ? { prov } : {}),
    };
  }

  const [shareOpen, setShareOpen] = createSignal(false);
  const [shareUrl, setShareUrl] = createSignal('');
  const [shareShortening, setShareShortening] = createSignal(false);
  const [shareCopied, setShareCopied] = createSignal(false);
  function openShare() {
    setShareUrl(labShareUrl(buildShareState()));
    setShareCopied(false);
    setShareOpen(true);
  }
  // The nav's Share button means "share this setup" here.
  usePageShare(openShare);
  async function shortenShare() {
    setShareShortening(true);
    try {
      setShareUrl(await siteApi().shortLinks.shorten(shareUrl()));
    } catch (e) {
      console.warn('[analysis] shorten failed:', e);
    } finally {
      setShareShortening(false);
    }
  }

  /** Put a resolved round's targets in (Midpoint takes the points only). */
  function applyRoundPayload(payload: RoundImportPayload, closest: boolean) {
    const entries = closest
      ? payload.entries
      : payload.entries.map(e => ({ input: e.input, lineEndInput: '' }));
    if (closest) {
      store.setTargetMode(payload.mode);
      if (payload.circleRadius != null) store.setCircleRadius(payload.circleRadius);
      store.saveTargetModeSettings();
    }
    store.bulkImportTargets(entries);
    const applied = entries.map(e => ({
      coord: parseCoordinate(e.input),
      lineEnd: parseCoordinate(e.lineEndInput),
    }));
    store.setProvenance({ ...payload.provenance, sig: sigOfEntries(applied) } as RoundProvenance);
  }

  // A setup following a game (its round picked as "the game", or its live
  // round) opens on the game's NEWEST round, not the one last looked at a week
  // ago. Runs on every open: switching setups remounts this page. Targets
  // edited since the import stay as they are.
  //
  // Once per open, with the round and the targets the open left: the stored ones, which show a
  // flush after they're read (so the compute waits for `opened` and reads them where they arrive), or
  // none where a link put its own targets in. The latch is a plain variable: the round this check
  // puts in is not a reason to check again.
  let newestChecked = false;
  createEffect(
    () => (opened() && !newestChecked ? { prov: store.provenance(), sig: sigOfEntries(store.targets) } : null),
    open => {
      if (!open || newestChecked) return;
      newestChecked = true;
      const { prov, sig } = open;
      if (!prov) return;
      // The check compares the targets' signature twice: as it starts, inside this call (the one in
      // hand: a store isn't read from an effect's second half), and again once the game has answered.
      let starting = true;
      const check = newerFollowedRound(prov, () => (starting ? sig : sigOfEntries(store.targets)), siteApi());
      starting = false;
      void check
        .then(payload => {
          if (payload) applyRoundPayload(payload, isClosest());
        })
        .catch(e => console.warn('[analysis] newest-round check failed (targets kept):', e));
    }
  );

  function applyShared(state: LabShareState) {
    keepSetupOpen();
    setScoringMode(state.mode);
    // No targets in the payload (e.g. a roster-only link) keeps the current ones.
    if (state.targets.length > 0 || state.prov) {
      store.setTargetMode(state.tm);
      store.setCircleRadius(state.cr);
      store.saveTargetModeSettings();
      store.setProvenance(null);
      // The encoded targets apply immediately (offline-safe fallback) …
      store.bulkImportTargets(state.targets.map(t => ({ input: t.i, lineEndInput: t.l ?? '' })));
    }
    // … and a round reference then resolves FRESH: a live ref loads whatever
    // round the game is on right now — the long-lived-link guarantee.
    if (state.prov) {
      const ref: RoundRef =
        state.prov.k === 'api'
          ? {
              kind: 'api',
              gameId: state.prov.g,
              gameName: state.prov.n,
              season: state.prov.s,
              round: state.prov.r,
              live: state.prov.lv === 1,
            }
          : { kind: 'board', slug: state.prov.b, index: state.prov.i, live: state.prov.lv === 1 };
      void resolveRoundPayload(ref, siteApi())
        .then(payload => {
          if (payload) applyRoundPayload(payload, state.mode === 'closest');
        })
        .catch(e => console.warn('[analysis] shared round resolve failed (targets kept):', e));
    }
    const used: string[] = [];
    const comps: LabCompetitor[] = state.roster.map(c => {
      const color = nextColor(used);
      used.push(color);
      return {
        id: crypto.randomUUID(),
        name: c.n,
        color,
        members: c.m.map(m => ({
          id: crypto.randomUUID(),
          name: m.n,
          source: m.u ? ('user' as const) : m.c ? ('community' as const) : ('csv' as const),
          discordId: m.u,
          communityId: m.c,
          enabled: m.e !== 0,
          points: (m.p ?? []).map(([lat, lng, d]) => (d ? { lat, lng, description: d } : { lat, lng })),
        })),
      };
    });
    roster.replaceAll(comps);
    // Resolve by-reference members in the background.
    for (const comp of comps) {
      const jobs = comp.members
        .filter(m => m.points.length === 0 && (m.discordId || m.communityId))
        .map(m =>
          m.discordId
            ? fetchPlayerData(m.discordId)
                .then(d => roster.updateMember(comp.id, m.id, { points: d.points }))
                .catch(e => console.warn('[analysis] shared player resolve failed:', e))
            : siteApi().community
                .getCsv(m.communityId!, accessToken())
                .then(csv => {
                  if (csv) roster.updateMember(comp.id, m.id, { points: deduplicateByProximity(parseCSV(csv)) });
                })
                .catch(e => console.warn('[analysis] shared community resolve failed:', e))
        );
      if (jobs.length) {
        markLoading(comp.id, true);
        void Promise.all(jobs).finally(() => markLoading(comp.id, false));
      }
    }
    setPendingShare(null);
  }

  // ── classic-format links (host announcements, leaderboards, Games) ──

  /** Filter / camera / voronoi riding along on a link. */
  function applyLinkExtras(x?: LinkExtras) {
    if (!x) return;
    if (x.filter) {
      setPolygonFilterMode(x.filter.mode);
      void loadPolygonFilterFromMyMaps(x.filter.url).catch(e => console.warn('[analysis] link filter failed:', e));
    }
    if (x.voronoi !== undefined) voronoiGate.request(x.voronoi);
    const v = x.view;
    // After the target-change fly — the link's camera has the last word.
    if (v) queueMicrotask(() => setFlyTo({ center: { lat: v.lat, lng: v.lng }, zoom: v.zoom }));
  }

  // A target-only link lands in the setup you're in — with a way back.
  const [linkUndo, setLinkUndo] = createSignal<(() => void) | null>(null);
  const [linkNotice, setLinkNotice] = createSignal<string | null>(null);
  let linkUndoTimer: ReturnType<typeof setTimeout> | undefined;
  onSettled(() => () => clearTimeout(linkUndoTimer));

  function applyLinkTargets(link: LinkImport) {
    // No target (e.g. "open Analysis in Midpoint"): nothing to undo.
    if (!link.targets) {
      if (link.scoring) setScoringMode(link.scoring);
      applyLinkExtras(link);
      return;
    }
    const prev = {
      entries: store.targets.map(t => ({ input: t.input, lineEndInput: t.lineEndInput })),
      mode: store.targetMode(),
      radius: store.circleRadius(),
      prov: store.provenance(),
      scoring: scoringMode(),
    };
    if (link.scoring) setScoringMode(link.scoring);
    if (link.targets) {
      store.setProvenance(null);
      store.bulkImportTargets(link.targets.entries);
      store.setTargetMode(link.targets.mode);
      if (link.targets.circleRadius) store.setCircleRadius(link.targets.circleRadius);
      store.saveTargetModeSettings();
    }
    applyLinkExtras(link);
    setLinkUndo(() => () => {
      store.bulkImportTargets(prev.entries);
      store.setTargetMode(prev.mode);
      store.setCircleRadius(prev.radius);
      store.saveTargetModeSettings();
      store.setProvenance(prev.prov);
      setScoringMode(prev.scoring);
      setLinkUndo(null);
    });
    clearTimeout(linkUndoTimer);
    linkUndoTimer = setTimeout(() => setLinkUndo(null), 12000);
  }

  /** Route an incoming classic link: a field is a whole round (offered as a
   *  setup), anything else drops its target into the current setup. */
  async function receiveLink(link: LinkImport) {
    if (!isFieldLink(link)) {
      applyLinkTargets(link);
      return;
    }
    const players: LinkPlayer[] = (link.players ?? []).map(p => ({ name: p.name, points: p.points }));
    // Names resolve to tracker ids now; their points load on apply.
    const missing: string[] = [];
    for (const name of link.playerNames ?? []) {
      const match = await findPlayerByName(name).catch(() => null);
      if (match) players.push({ name: match.name || match.username || name, discordId: match.discord_id });
      else missing.push(name);
    }
    // Say so — a link that silently drops its players reads as broken.
    if (missing.length) {
      const known = await fetchPlayers().then(p => p.length).catch(() => 0);
      setLinkNotice(missingPlayersNotice(missing, known));
    }
    if (players.length === 0) {
      // Nobody resolved: keep what's usable (a target, with undo) and leave
      // the setup's mode and layers alone — the notice explains the rest.
      if (link.targets) applyLinkTargets({ targets: link.targets, scoring: link.scoring });
      return;
    }
    const mode = link.scoring ?? scoringMode();
    setPendingShare({
      state: linkToShareState(link, linkRoster(players, mode), scoringMode()),
      extras: { filter: link.filter, view: link.view, voronoi: link.voronoi },
      from: 'link',
    });
  }

  // ── "Open in Classic": the setup as a classic-page link, for what only
  //    the classic pages do (midpoint simulations, KML overlays, …) ──
  function classicInput(): ClassicInput {
    const member = (m: LabMember): ClassicMember => ({
      name: m.name,
      points: m.points,
      ...(m.source === 'user' && m.discordId ? { discordId: m.discordId } : {}),
    });
    // A picker dataset travels as one member — by name when it's a tracker player.
    const picked = (key: string, name: string, points: Point[]): ClassicMember => {
      try {
        const s = JSON.parse(localStorage.getItem(`tpg_selection_${key}`) ?? 'null');
        if (s?.mode === 'user' && s.discordId) return { name: s.userName || name, points, discordId: s.discordId };
      } catch {}
      return { name: name || 'Dataset', points };
    };
    let competitors: ClassicInput['competitors'] = [];
    if (roster.competitors.length > 0) {
      competitors = roster.competitors.map(c => ({ name: c.name, members: enabledMembers(c).map(member) }));
    } else if (isClosest() && rawPointsA().length > 0) {
      competitors = [{ name: datasetLabelA() || 'Dataset', members: [picked(PICK_A, datasetNameA(), rawPointsA())] }];
    } else if (!isClosest() && rawPointsA().length > 0 && rawPointsB().length > 0) {
      competitors = [
        {
          name: `${datasetLabelA()} × ${datasetLabelB()}`,
          members: [picked(PICK_A, datasetNameA(), rawPointsA()), picked(PICK_B, datasetNameB(), rawPointsB())],
        },
      ];
    }
    return {
      scoring: scoringMode(),
      targets: store.targets
        .filter(t => t.input.trim())
        .map(t => ({ input: t.input, lineEndInput: t.lineEndInput })),
      targetMode: store.targetMode(),
      circleRadius: store.circleRadius(),
      competitors,
    };
  }
  const openInClassic = () => navigate(classicPath(classicInput()));

  // ── roster on the map: batched per-competitor colors + best-shot markers ──
  const rosterGroups = createMemo<CircleGroup[]>(() => {
    if (!anyRosterActive() || !showPoints()) return [];
    const active = hoverComp() ?? selComp();
    return roster.competitors.filter(c => compShown(c.id)).map(c => ({
      id: c.id,
      points: competitorPoints(c),
      color: c.color,
      opacity: active === null ? 0.6 : active === c.id ? 0.85 : 0.15,
    }));
  });

  // A hidden player's benched points hide with the rest of their points.
  const shownRosterIgnored = createMemo(() =>
    anyRosterActive() ? rosterIgnoredPoints().filter(x => compShown(x.compId)) : rosterIgnoredPoints()
  );

  const bestMarkers = createMemo<MarkerDefinition[]>(() => {
    if (!rosterActive()) return [];
    const active = hoverComp() ?? selComp();
    return competitorStandings()
      .filter(s => s.best)
      .map(s => ({
        id: s.competitor.id,
        point: s.best!.point,
        color: s.color,
        size: themed(active === s.competitor.id ? 11 : 8, 'highlightSize'),
        opacity: active === null || active === s.competitor.id ? 1 : 0.35,
      }));
  });

  // Midpoint teams anchor to their best MIDPOINT, not a member point.
  const midBestMarkers = createMemo<MarkerDefinition[]>(() => {
    if (!midRosterActive()) return [];
    const active = hoverComp() ?? selComp();
    return midTeamStandings()
      .filter(s => s.best)
      .map(s => ({
        id: s.competitor.id,
        point: { lat: s.best!.midpoint.lat, lng: s.best!.midpoint.lng },
        color: s.color,
        size: themed(active === s.competitor.id ? 11 : 8, 'highlightSize'),
        opacity: active === null || active === s.competitor.id ? 1 : 0.35,
      }));
  });

  // Row hover previews the player's best shot without committing a selection.
  const hoverArc = createMemo(() => {
    const id = hoverComp();
    if (id === null || id === selComp()) return null;
    if (rosterActive()) {
      const s = competitorStandings().find(x => x.competitor.id === id);
      return s?.best ? { start: s.best.point, end: s.best.nearestPoint, color: s.color } : null;
    }
    if (midRosterActive()) {
      const s = midTeamStandings().find(x => x.competitor.id === id);
      const t = s?.best ? store.validTargets()[s.best.matchedTargetIndex ?? 0] : undefined;
      return s?.best && t
        ? { start: { lat: s.best.midpoint.lat, lng: s.best.midpoint.lng }, end: t.coord, color: s.color }
        : null;
    }
    return null;
  });

  const standingRank = (id: string) => {
    const list = rosterActive()
      ? competitorStandings()
      : midRosterActive()
        ? midTeamStandings()
        : [];
    const i = list.findIndex(s => s.competitor.id === id);
    return i >= 0 ? i + 1 : undefined;
  };

  // One map click can land on a circle, a best marker AND a voronoi cell at
  // once — several handlers, one intent. A placement-carrying click (a real
  // dot) REFINES or overrides a placement-less one (a cell) from the same
  // dispatch; the microtask resets after (same trick as pickJustCompleted).
  let compClickHandled = false;
  function selectCompetitorFromMap(id: string, placement: number | null = null) {
    if (pickingTargetId() || pickJustCompleted) return;
    if (compClickHandled) {
      if (placement !== null) selectCompetitor(id, { placement });
      return;
    }
    compClickHandled = true;
    queueMicrotask(() => (compClickHandled = false));
    selectCompetitor(id, { placement });
  }

  /** The full-ranking placement index of a point, or null when unranked. */
  function placementOf(playerId: string, point: Coordinate): number | null {
    const s = competitorStandings().find(x => x.competitor.id === playerId);
    if (!s) return null;
    const i = s.results.findIndex(r => coordKey(r.point) === coordKey(point));
    return i >= 0 ? i : null;
  }

  function handleRosterPointClick(point: Point, groupId: string) {
    if (pickingTargetId()) {
      handleMapClick(point);
      return;
    }
    // Closest: resolve the exact placement. Midpoint teams: a member dot
    // belongs to many pairs — select the team, best pair leads.
    selectCompetitorFromMap(groupId, rosterActive() ? placementOf(groupId, point) : null);
  }

  function handleRosterPointMenu(point: Point, groupId: string, ignoredMemberId?: string) {
    const comp = roster.competitors.find(c => c.id === groupId);
    if (!comp) return;
    const ignored = ignoredMemberId !== undefined;
    // The menu (and any ignore action) speaks for the MEMBER owning the point.
    const member = ignored
      ? comp.members.find(m => m.id === ignoredMemberId)
      : memberOwningCoord(comp, point);
    setMenuMemberId(member?.id ?? null);
    const memberSuffix = comp.members.length > 1 && member?.name ? ` · ${member.name}` : '';
    setClickedPoint({
      coord: point,
      point,
      listType: 'A',
      isIgnored: ignored,
      rank: ignored ? undefined : standingRank(groupId),
      customName: `${comp.name}${memberSuffix}` || undefined,
      customColor: ignored ? '#ef4444' : comp.color,
    });
  }

  // ── roster editor modal (focused editor — never inline forms in the rail) ──
  const [editingPlayerId, setEditingPlayerId] = createSignal<string | null>(null);
  const editingPlayer = () => roster.competitors.find(c => c.id === editingPlayerId());

  // ── context menus (parity with the real maps) ──
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);
  const [clickedMidpoint, setClickedMidpoint] = createSignal<ClickedMidpoint | null>(null);

  // Points speak with their dataset's name, not "List A/B". In closest mode a
  // one-player roster names the data after the player.
  const datasetLabelA = () =>
    soloCompetitor()?.name ??
    soloMidMembers()?.[0].name ??
    (midRosterActive() ? selectedMidStanding()?.membersAB?.[0].name : undefined) ??
    datasetNameA();
  const datasetLabelB = () =>
    soloMidMembers()?.[1].name ??
    (midRosterActive() ? selectedMidStanding()?.membersAB?.[1].name : undefined) ??
    datasetNameB();
  const listName = (list: 'A' | 'B') => (list === 'A' ? datasetLabelA() : datasetLabelB());

  const handlePointRightClick = (list: 'A' | 'B', ignored = false) => (point: Point) => {
    const idx = isClosest() && !ignored
      ? closestResults().findIndex(r => r.point.lat === point.lat && r.point.lng === point.lng)
      : -1;
    setClickedPoint({
      coord: point,
      point,
      listType: list,
      isIgnored: ignored,
      rank: idx >= 0 ? idx + 1 : undefined,
      customName: listName(list) || undefined,
      customColor: ignored ? '#ef4444' : listColor(list),
    });
  };

  function handleMidpointRightClick(point: Point) {
    const idx = midResults().findIndex(r => r.midpoint.lat === point.lat && r.midpoint.lng === point.lng);
    if (idx === -1) return;
    setClickedMidpoint({ coord: midResults()[idx].midpoint, result: midResults()[idx], rank: idx });
  }

  function setTargetFromMenu(coord: Coordinate) {
    const first = store.targets[0];
    if (first) store.setTargetCoord(first.id, coord);
  }

  // ── "Add a point here" — every shape the data can take is a destination:
  //    the loaded dataset (both lists in midpoint), each player, or each
  //    member of a team. A roster point is saved with the roster; one added to
  //    a picker-loaded dataset lives for the session (that dataset reloads
  //    from its source) — a what-if pin, which is what this is mostly for.
  interface AddDestination extends AddPointDestination {
    add: (point: Point) => void;
  }

  const addDestinations = createMemo<AddDestination[]>(() => {
    if (roster.competitors.length > 0) {
      return memberTargets(roster.competitors).map(t => ({
        id: `${t.compId}:${t.memberId}`,
        label: t.label,
        color: roster.competitors.find(c => c.id === t.compId)?.color ?? mapTheme().colorA,
        add: (point: Point) => roster.addMemberPoint(t.compId, t.memberId, point),
      }));
    }
    const addA = (point: Point) => {
      setRawPointsA(pts => [...pts, point]);
      if (!datasetNameA()) setDatasetNameA('Added points');
    };
    if (isClosest()) {
      return [{ id: 'a', label: datasetLabelA() || 'a new dataset', color: mapTheme().colorA, add: addA }];
    }
    return [
      { id: 'a', label: datasetLabelA() || 'list A', color: mapTheme().colorA, add: addA },
      {
        id: 'b',
        label: datasetLabelB() || 'list B',
        color: mapTheme().colorB,
        add: point => {
          setRawPointsB(pts => [...pts, point]);
          if (!datasetNameB()) setDatasetNameB('Added points');
        },
      },
    ];
  });

  /** Past this many, the menu offers one "Add a point to…" chooser instead. */
  const MAX_MENU_DESTINATIONS = 6;
  // The "Add a point" dialog: a right-clicked spot to start from, or null to
  // type one (P / "Type a coordinate…").
  const [addPoint, setAddPoint] = createSignal<{ initial: Coordinate | null } | null>(null);
  const [lastAddDestination, setLastAddDestination] = createSignal<string | null>(null);

  const asPoint = (c: Coordinate): Point => ({ lat: c.lat, lng: c.lng });

  function addPointTo(destinationId: string, point: Point) {
    const d = addDestinations().find(x => x.id === destinationId);
    if (!d) return;
    d.add(point);
    setLastAddDestination(destinationId);
    const from = addPoint()?.initial;
    setAddPoint(null);
    // A typed point can land anywhere — bring it into view. One placed from a
    // right-click is already where you're looking.
    if (!from || coordKey(from) !== coordKey(point)) {
      setFlyTo({ center: { lat: point.lat, lng: point.lng }, zoom: Math.max(lastCamera?.zoom ?? 4, 4) });
    }
  }

  const menuExtras = (): ContextMenuExtraOption[] => {
    // Right-clicking an existing point is about THAT point, not about adding.
    if (clickedPoint() || clickedMidpoint()) return [];
    const dests = addDestinations();
    if (dests.length === 0) return [];
    const typed: ContextMenuExtraOption = {
      label: 'Type a coordinate…',
      icon: '⌨️',
      shortcut: 'P',
      action: () => setAddPoint({ initial: null }),
    };
    if (dests.length <= MAX_MENU_DESTINATIONS) {
      return [
        ...dests.map((d, i) => ({
          label: `Add a point to ${d.label}`,
          icon: '📍',
          action: (coord: Coordinate) => {
            d.add(asPoint(coord));
            setLastAddDestination(d.id);
          },
          divider: i === 0,
        })),
        typed,
      ];
    }
    return [
      {
        label: 'Add a point to…',
        icon: '📍',
        action: (coord: Coordinate) => setAddPoint({ initial: coord }),
        divider: true,
      },
      typed,
    ];
  };

  const targetLabels = createMemo<TargetLabel[]>(() =>
    store.validTargets().map((t, i) => ({
      coord: t.coord,
      label: store.validTargets().length > 1 ? `Target ${i + 1}` : 'Target',
      lineEnd: isClosest() ? t.lineEnd : null,
      mode: isClosest() ? store.targetMode() : 'point',
      circleRadius: store.circleRadius(),
    }))
  );

  // ── floating panel choreography ──
  const setupComplete = () =>
    store.validTargets().length > 0 &&
    (isClosest()
      ? rosterActive()
        ? roster.competitors.some(c => competitorPoints(c).length > 0)
        : pointsA().length > 0
      : midRosterActive()
        ? roster.competitors.some(
            c => enabledMembers(c).length === 2 && enabledMembers(c).every(m => m.points.length > 0)
          )
        : soloMidTeam()
          ? soloMidMembers() !== null && pointsA().length > 0 && pointsB().length > 0
          : pointsA().length > 0 && pointsB().length > 0);
  // Entry choreography: a page load or a NEW setup opens the panel and folds
  // it once when the setup completes; a switch lands folded (the pill says
  // where you are); a duplicate stays open — you're about to change it.
  // The standings surface the moment they become computable (the panel on a wide screen, the sheet on
  // a phone), and on a phone the sheet gives way to the setup panel and to a pick on the map
  // (analysis/panels.ts has the rules).
  const isMobile = useIsMobile();
  const panels = createPanels({
    setupComplete,
    hasResults,
    isMobile,
    picking: pickingTargetId,
    start: { setupCollapsed: entryHow === 'switch', autoFolded: entryHow === 'switch' || entryHow === 'duplicate' },
  });
  const { setupCollapsed, setSetupCollapsed, resultsCollapsed, setResultsCollapsed, sheetOpen, setSheetOpen } = panels;
  // A brief glow on the setup chrome after a switch — the "you moved" cue.
  const [arrived, setArrived] = createSignal(entryHow !== 'load');
  onSettled(() => {
    if (entryHow === 'load') return;
    const t = setTimeout(() => setArrived(false), 1400);
    return () => clearTimeout(t);
  });

  const [copied, setCopied] = createSignal(false);
  async function copyCoord(c: Coordinate) {
    if (await copyToClipboard(formatCoordinate(c.lat, c.lng, 6))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  const targetSummary = () => {
    const targets = store.validTargets();
    if (targets.length === 0) return 'no target';
    const first = getLocation(targets[0].coord) ?? formatCoordinate(targets[0].coord.lat, targets[0].coord.lng, 2);
    return targets.length > 1 ? `${first} +${targets.length - 1}` : first;
  };
  createEffect(
    () => store.validTargets().map(x => plain(x.coord)),
    coords => {
      if (coords.length) prefetchLocations(coords);
    }
  );

  // Keep this setup's one-liner current for the switcher (it can't mount the
  // other setups to ask them) — and the linked game becomes its auto-name.
  createEffect(
    () => {
      if (!roster.ready()) return null;
      const prov = store.provenance();
      const game = prov ? (prov.kind === 'api' ? prov.gameName : prov.title) : undefined;
      const data =
        roster.competitors.length >= 2
          ? rosterBreakdown()
          : isClosest()
            ? datasetLabelA() || 'no dataset'
            : datasetLabelA() || datasetLabelB()
              ? `${datasetLabelA() || '—'} × ${datasetLabelB() || '—'}`
              : 'no datasets';
      return { mode: scoringMode(), target: targetSummary(), data, ...(game ? { game } : {}) };
    },
    summary => {
      if (summary) updateSetupSummary(SETUP_ID, summary);
    }
  );

  const locationResolver = (coord: Coordinate) => getLocation(coord);

  // Row titles: the photo's own name first ("🇮🇹 Florence beach holiday"),
  // geocoding as the fallback ("🇮🇹 Italy, Tuscany"), coords as the last resort.
  const FLAG_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}/u;
  const titleOf = (point: Point): string | null => {
    const loc = getLocation(point);
    if (point.description) {
      const flag = loc?.match(FLAG_RE)?.[0];
      return flag ? `${flag} ${point.description}` : point.description;
    }
    return loc ?? null;
  };

  // ── map geometry ──
  const lineMode = () => isClosest() && store.targetMode() === 'line';
  // A line target IS the whole segment, so it carries no pins: a pin at one end
  // would read as "the target is here" when every point on the line scores the
  // same. A half-made line (no end yet) still shows its start, or it would be
  // invisible while you set it.
  const targetMarkers = createMemo(() =>
    (lineMode() ? store.validTargets().filter(t => !t.lineEnd) : store.validTargets()).map(t => t.coord)
  );
  const targetLines = createMemo(() =>
    lineMode()
      ? store.validTargets().flatMap(t => (t.lineEnd ? [{ start: t.coord, end: t.lineEnd }] : []))
      : []
  );
  const midpointDots = createMemo<Point[]>(() =>
    isClosest() ? [] : midResults().map(r => ({ lat: r.midpoint.lat, lng: r.midpoint.lng }))
  );
  const topArcs = createMemo(() => {
    if (!showTopArcs() || showAllPaths() || selectedIdx() !== null || selComp() !== null) return [];
    if (rosterActive()) {
      return competitorStandings()
        .filter(s => s.best)
        .slice(0, 3)
        .map(s => ({ start: s.best!.point, end: s.best!.nearestPoint, color: s.color }));
    }
    if (midRosterActive()) {
      const targets = store.validTargets();
      if (targets.length === 0) return [];
      return midTeamStandings()
        .filter(s => s.best)
        .slice(0, 3)
        .map(s => ({
          start: { lat: s.best!.midpoint.lat, lng: s.best!.midpoint.lng },
          end: targets[s.best!.matchedTargetIndex ?? 0].coord,
          color: s.color,
        }));
    }
    if (isClosest()) {
      const color = mapTheme().colorA;
      return closestResults().slice(0, 3).map(r => ({
        start: { lat: r.point.lat, lng: r.point.lng },
        end: r.nearestPoint,
        color,
      }));
    }
    const targets = store.validTargets();
    if (targets.length === 0) return [];
    const color = mapTheme().colorABDerived;
    return midResults().slice(0, 3).map(r => ({
      start: { lat: r.midpoint.lat, lng: r.midpoint.lng },
      end: targets[r.matchedTargetIndex ?? 0].coord,
      color,
    }));
  });

  // "All arcs" — the whole field at once, quiet enough to read as texture.
  const allArcs = createMemo(() => {
    if (!showTopArcs() || !showAllPaths()) return [];
    if (rosterActive()) {
      // One arc per competitor — their best shot at the target.
      return competitorStandings()
        .filter(s => s.best)
        .map(s => ({ start: s.best!.point, end: s.best!.nearestPoint, color: s.color }));
    }
    if (midRosterActive()) {
      // Each team's best pair: A → midpoint → B, in the team color.
      return midTeamStandings()
        .filter(s => s.best)
        .flatMap(s => [
          {
            start: { lat: s.best!.pointA.lat, lng: s.best!.pointA.lng },
            end: { lat: s.best!.midpoint.lat, lng: s.best!.midpoint.lng },
            color: s.color,
          },
          {
            start: { lat: s.best!.midpoint.lat, lng: s.best!.midpoint.lng },
            end: { lat: s.best!.pointB.lat, lng: s.best!.pointB.lng },
            color: s.color,
          },
        ]);
    }
    if (isClosest()) {
      const color = mapTheme().colorA;
      return closestResults().map(r => ({
        start: { lat: r.point.lat, lng: r.point.lng },
        end: r.nearestPoint,
        color,
      }));
    }
    const { colorA, colorB } = mapTheme();
    return midResults().flatMap(r => [
      {
        start: { lat: r.pointA.lat, lng: r.pointA.lng },
        end: { lat: r.midpoint.lat, lng: r.midpoint.lng },
        color: colorA,
      },
      {
        start: { lat: r.midpoint.lat, lng: r.midpoint.lng },
        end: { lat: r.pointB.lat, lng: r.pointB.lng },
        color: colorB,
      },
    ]);
  });

  // ── mobile: setup becomes a top bar, standings a bottom sheet ──
  const [pairsOpen, setPairsOpen] = createSignal(false);
  // The add-players input folds behind a link until the roster goes multi —
  // the TargetCard "+ add more targets" grammar.
  const [expandAddPlayers, setExpandAddPlayers] = createSignal(false);


  // ── layer pill pieces (shared between the two mode branches) ──
  const targetsLayer = (): LayerOption[] =>
    store.validTargets().length > 0
      ? [{
          id: 'targets',
          label: store.validTargets().length > 1 ? 'Targets' : 'Target',
          checked: showTargets(),
          onChange: setShowTargets,
          icon: LayerIcons.pin,
          color: mapTheme().targetColor,
        }]
      : [];
  /** With a roster, the points layer opens into one switch per player/team. */
  const pointsChildren = (): Pick<LayerOption, 'children' | 'onChildrenChange'> =>
    anyRosterActive()
      ? {
          children: roster.competitors.map(c => ({
            id: c.id,
            label: c.name || 'Unnamed',
            checked: compShown(c.id),
            color: c.color,
          })),
          onChildrenChange: showOnlyComps,
        }
      : {};
  const ignoredSub = (): LayerSubSetting[] =>
    ignoredVisibleCount() > 0
      ? [{ type: 'toggle', label: 'Show ignored', value: showIgnoredPts(), onChange: v => setShowIgnoredPts(v === true) }]
      : [];
  const arcsSubs = (): LayerSubSetting[] => [
    { type: 'toggle', label: 'Show all', value: showAllPaths(), onChange: v => setShowAllPaths(v === true) },
  ];
  const voronoiSubs = (): LayerSubSetting[] => [
    {
      type: 'number',
      label: 'Opacity %',
      value: voronoiOpacity(),
      onChange: v => {
        const n = Number(v);
        if (!isNaN(n)) setVoronoiOpacity(Math.min(100, Math.max(5, n)));
      },
      min: 5,
      max: 100,
    },
  ];
  // Surface the resolved auto distance in the option label — a sub-1 km #1
  // draws an honest-but-invisible ring, and "Track #1 · 969 m" explains it.
  const autoRingDist = () => {
    const top = rosterActive()
      ? competitorStandings()[0]?.best?.distanceToTarget
      : midRosterActive()
        ? midTeamStandings()[0]?.best?.distanceToTarget
        : isClosest()
          ? closestResults()[0]?.distanceToTarget
          : midResults()[0]?.distanceToTarget;
    return top && top > 0 ? top : null;
  };
  const ringsSubs = (): LayerSubSetting[] => {
    const subs: LayerSubSetting[] = [
      {
        type: 'select',
        label: 'Distance',
        value: ringsMode(),
        onChange: v => setRingsMode(v === 'manual' ? 'manual' : 'auto'),
        options: [
          {
            label: autoRingDist()
              ? `Track #1 · ${formatDistance(autoRingDist()!)}${
                  midRosterActive() && midTeamStandings()[0]?.best
                    ? ` (${midTeamStandings()[0].competitor.name})`
                    : ''
                }`
              : 'Track #1',
            value: 'auto',
          },
          { label: 'Manual', value: 'manual' },
        ],
      },
    ];
    if (ringsMode() === 'manual') {
      subs.push({
        type: 'number',
        label: 'Contour at',
        value: ringsManualDist(),
        onChange: v => {
          const n = Number(v);
          if (!isNaN(n) && n > 0) setRingsManualDist(n);
        },
        min: 1,
        max: 20000,
        isDistance: true,
      });
    }
    if (!isClosest()) {
      subs.push({
        type: 'select',
        label: 'Sources',
        value: ringsSources(),
        onChange: v => setRingsSources(v === 'a' || v === 'b' ? v : 'both'),
        options: [
          { label: 'Both lists', value: 'both' },
          { label: `${datasetLabelA() || 'List A'} only`, value: 'a' },
          { label: `${datasetLabelB() || 'List B'} only`, value: 'b' },
        ],
      });
    }
    return subs;
  };
  const radiusRow = (): LayerOption => {
    const waitingFor = rosterActive()
      ? selectedStanding()
        ? null
        : rosterNoun() === 'Players'
          ? 'Select a player to draw their radius'
          : 'Select a team to draw its radius'
      : midRosterActive() && selComp() === null
        ? 'Select a team to draw its radius'
        : null;
    const count = (radiusPointsA()?.length ?? 0) + (radiusPointsB()?.length ?? 0);
    const subs: LayerSubSetting[] = [
      {
        type: 'number',
        label: 'Radius',
        value: pointRadiusKm(),
        onChange: v => {
          const n = Number(v);
          if (!isNaN(n) && n > 0) setPointRadiusKm(n);
        },
        min: 0.1,
        max: 20000,
        isDistance: true,
      },
    ];
    if (!isClosest()) {
      subs.push({
        type: 'select',
        label: 'Sources',
        value: pointRadiusSources(),
        onChange: v => setPointRadiusSources(v === 'a' || v === 'b' ? v : 'both'),
        options: [
          { label: 'Both lists', value: 'both' },
          { label: `${datasetLabelA() || 'List A'} only`, value: 'a' },
          { label: `${datasetLabelB() || 'List B'} only`, value: 'b' },
        ],
      });
    }
    return {
      id: 'radius',
      label: 'Radius',
      description:
        waitingFor ??
        (radiusA.busy() || radiusB.busy()
          ? `Drawing ${formatDistance(pointRadiusKm())} around ${count.toLocaleString('en-US')} points…`
          : `Everywhere within ${formatDistance(pointRadiusKm())} of a point`),
      checked: showPointRadius(),
      onChange: setShowPointRadius,
      icon: LayerIcons.radius,
      color: mapTheme().colorADerived,
      subSettings: subs,
    };
  };

  const deadzoneRow = (): LayerOption => ({
    id: 'deadzones',
    label: 'Deadzones',
    description:
      deadzones.status() ??
      (rosterActive() && !selectedStanding()
        ? 'Select a player to find their deadzones'
        : 'The places farthest from every point'),
    checked: showDeadzones(),
    onChange: setShowDeadzones,
    icon: LayerIcons.deadzone,
    color: '#f97316',
    subSettings: [
      {
        type: 'select',
        label: 'Style',
        value: deadzoneStyle(),
        onChange: v => setDeadzoneStyle(v as DeadzoneStyle),
        options: [
          { label: 'Peaks', value: 'peaks' },
          { label: 'Empty circles', value: 'circles' },
          { label: 'Regions', value: 'regions' },
          { label: 'Ranked', value: 'ranked' },
          { label: 'Gradient', value: 'gradient' },
        ],
      },
      ...(deadzoneStyle() === 'gradient' ? deadzoneGradientSettings() : deadzonePickSettings()),
    ],
  });
  /** Gradient: the two limits and how much map shows through. Black from the
   *  worst spot finds it as the other styles do (Of, Land only). */
  const deadzoneGradientSettings = (): LayerSubSetting[] => [
    {
      type: 'number',
      label: 'Colour from',
      value: deadzoneFromKm(),
      onChange: v => {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) setDeadzoneFromKm(n);
      },
      min: 0,
      max: 16000,
      isDistance: true,
    },
    {
      type: 'select',
      label: 'Black from',
      value: deadzoneToWorst() ? 'worst' : 'set',
      onChange: v => setDeadzoneToWorst(v === 'worst'),
      options: [
        { label: 'Your worst spot', value: 'worst' },
        { label: 'A set distance', value: 'set' },
      ],
    },
    ...(deadzoneToWorst()
      ? deadzonePickSettings().filter(s => s.label !== 'Show')
      : [
          {
            type: 'number',
            label: 'Distance',
            value: deadzoneToKm(),
            onChange: v => {
              const n = Number(v);
              if (Number.isFinite(n) && n > 0) setDeadzoneToKm(n);
            },
            min: 0.01,
            max: 16000,
            isDistance: true,
          } satisfies LayerSubSetting,
        ]),
    {
      type: 'number',
      label: 'Opacity %',
      value: deadzoneOpacity(),
      onChange: v => {
        const n = Number(v);
        if (!isNaN(n)) setDeadzoneOpacity(Math.min(100, Math.max(5, n)));
      },
      min: 5,
      max: 100,
    },
  ];
  const deadzonePickSettings = (): LayerSubSetting[] => [
    {
      type: 'select',
      label: 'Show',
      value: deadzoneCount(),
      onChange: v => setDeadzoneCount(Number(v) || 25),
      options: [10, 25, 50, 100].map(n => ({ label: `Top ${n}`, value: n })),
    },
    {
      type: 'select',
      label: 'Of',
      value: deadzoneScope(),
      onChange: v => setDeadzoneScope(v === 'world' ? 'world' : 'view'),
      options: [
        { label: 'On screen', value: 'view' },
        { label: 'The world', value: 'world' },
      ],
    },
    { type: 'toggle', label: 'Land only', value: deadzoneLand(), onChange: v => setDeadzoneLand(Boolean(v)) },
  ];

  // ── shared pieces (functions — each call builds fresh nodes) ──

  const modeTag = () => (
    <span
      class={`text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0 ${
        isClosest() ? 'bg-accent-orange/20 text-accent-orange' : 'bg-accent-blue/20 text-accent-blue'
      }`}
    >
      {isClosest() ? 'closest' : 'midpoint'}
    </span>
  );

  const setupSummary = () => (
    <>
      {modeTag()}
      {/* The target never starves below its flag — dataset names truncate first */}
      <span class="text-xs text-text-primary truncate shrink-0 max-w-[45%]">
        <FlagText text={targetSummary()} />
      </span>
      <span class="text-text-muted text-xs flex-shrink-0">·</span>
      <Show
        when={roster.competitors.length >= 2}
        fallback={
          <Show
            when={isClosest()}
            fallback={
              <span class="text-xs text-text-secondary truncate">
                {datasetLabelA() || 'no list A'} <span class="text-text-muted">×</span> {datasetLabelB() || 'no list B'}
              </span>
            }
          >
            <span class="text-xs text-text-secondary truncate">{datasetLabelA() || 'no dataset'}</span>
            <Show when={pointsA().length > 0}>
              <span class="text-[10px] text-text-muted flex-shrink-0">{pointsA().length.toLocaleString('en-US')} pts</span>
            </Show>
          </Show>
        }
      >
        <span class="text-xs text-text-secondary truncate">{rosterBreakdown()}</span>
        <span class="text-[10px] text-text-muted flex-shrink-0">
          {roster.competitors
            .reduce((sum, c) => sum + enabledMembers(c).reduce((s2, m) => s2 + m.points.length, 0), 0)
            .toLocaleString('en-US')}{' '}
          pts
        </span>
      </Show>
      {/* Ignores stay visible even with the capsule folded — no silent filters */}
      <Show when={ignoredVisibleCount() > 0}>
        <span class="text-[10px] text-accent-red/80 flex-shrink-0">· {ignoredVisibleCount()} ignored</span>
      </Show>
    </>
  );

  const arrivedRing = () =>
    `transition-[border-color,box-shadow] duration-700 ${arrived() ? 'ring-1 ring-accent-blue/50' : ''}`;

  // The pill names the setup once there's more than one (or it's been named)
  // — the answer to "which TPG am I looking at?" even with the panel folded.
  const showNameInPill = () => setups().length > 1 || !!activeSetup()?.name.trim();
  const setupPill = () => (
    <div class={`${PANEL} w-full flex items-stretch hover:border-white/25 ${arrivedRing()}`}>
      <Show when={showNameInPill()}>
        <SetupSwitcher variant="pill" onOpenClassic={openInClassic} />
        <span class="w-px my-2 bg-white/10 shrink-0" />
      </Show>
      <button
        type="button"
        class="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 text-left"
        onClick={() => setSetupCollapsed(false)}
        title="Edit scoring, target & data"
      >
        {setupSummary()}
      </button>
    </div>
  );

  const setupPanel = (maxH: string) => (
    <div class={`${PANEL} overflow-hidden flex flex-col ${maxH} ${arrivedRing()}`}>
      <div
        class="w-full flex items-center gap-2 px-3.5 py-2 border-b border-white/10 shrink-0 cursor-pointer hover:bg-white/5 transition-colors text-left"
        title="Collapse"
        onClick={() => setSetupCollapsed(true)}
      >
        <SetupSwitcher variant="header" onOpenClassic={openInClassic} />
        <button
          type="button"
          class="ml-auto p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
          title="Share this setup as a link"
          onClick={e => {
            e.stopPropagation();
            openShare();
          }}
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <path d="M8.6 13.5l6.8 3.9M15.4 6.6L8.6 10.5" />
          </svg>
        </button>
        <svg class="w-3.5 h-3.5 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </div>
      <div class="overflow-y-auto px-3.5 pt-3 pb-3.5 space-y-3">
        <div>
          <TargetCard
            frameless
            targets={store.targets}
            onUpdateTarget={store.updateTargetInput}
            onUpdateTargetLineEnd={store.updateTargetLineEnd}
            onAddTarget={store.addTarget}
            onRemoveTarget={store.removeTarget}
            onClearAll={store.clearTargets}
            activePickTargetId={pickingTargetId()}
            activePickField={pickingField()}
            onPickTarget={(id, field) => {
              setPickingTargetId(id);
              setPickingField(field);
            }}
            onCancelPick={() => {
              setPickingTargetId(null);
              setPickingField(null);
            }}
            onBulkImport={store.bulkImportTargets}
            showModeSelector={isClosest()}
            targetMode={store.targetMode}
            onTargetModeChange={m => {
              store.setTargetMode(m);
              store.saveTargetModeSettings();
            }}
            circleRadius={store.circleRadius}
            onCircleRadiusChange={r => {
              store.setCircleRadius(r);
              store.saveTargetModeSettings();
            }}
            enableRoundImport
            provenance={store.provenance}
            onProvenanceChange={store.setProvenance}
          />
        </div>

        {/* Scoring mode — one compact toggle between target and data */}
        <div class="border-t border-white/5 pt-3">
          <div class="flex rounded-lg bg-bg-tertiary p-0.5 gap-0.5">
            <button
              type="button"
              class={`flex-1 text-[11px] py-1 rounded-md transition-all font-medium ${
                isClosest() ? 'bg-accent-orange/20 text-accent-orange' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => setScoringMode('closest')}
            >
              Closest
            </button>
            <button
              type="button"
              class={`flex-1 text-[11px] py-1 rounded-md transition-all font-medium ${
                !isClosest() ? 'bg-accent-blue/20 text-accent-blue' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => setScoringMode('midpoint')}
            >
              Midpoint
            </button>
          </div>
        </div>

        {/* Data — the roster IS the data section in closest mode: one loaded
            dataset is just a roster of one. Midpoint keeps the A×B pair; the
            two slots tell their story with color, not "List A/B" labels. */}
        <div>
          <div class={`mb-2 ${SECTION_LABEL}`}>
            {roster.competitors.length > 0
              ? `${rosterNoun()} · ${roster.competitors.length}`
              : isClosest()
                ? 'Dataset'
                : 'Datasets · A × B'}
          </div>
          <div class="space-y-1.5">
            <Show when={roster.competitors.length > 0}>
              <For each={roster.competitors}>
                {p => (
                  <div class="flex items-center gap-1.5 group/row">
                    <button
                      type="button"
                      class="flex-1 min-w-0 flex items-center gap-2 px-2 py-2.5 md:py-1.5 rounded-lg bg-bg-tertiary/60 hover:bg-white/10 text-left transition-colors"
                      title={p.members.length > 1 ? 'Edit team' : 'Edit player'}
                      onClick={() => setEditingPlayerId(p.id)}
                    >
                      <span class="w-2 h-2 rounded-full shrink-0" style={{ background: p.color }} />
                      <span class="text-xs text-text-primary truncate">{p.name || 'Unnamed'}</span>
                      <Show when={p.members.length > 1}>
                        <span class="text-[9px] font-semibold uppercase tracking-wide px-1 py-0.5 rounded bg-white/10 text-text-muted shrink-0">
                          {enabledMembers(p).length}/{p.members.length}
                        </span>
                      </Show>
                      <Show when={!isClosest() && enabledMembers(p).length !== 2}>
                        <span
                          class="text-[9px] font-semibold uppercase tracking-wide px-1 py-0.5 rounded bg-accent-orange/20 text-accent-orange shrink-0"
                          title="Midpoint needs exactly two enabled members"
                        >
                          {p.members.length === 1 ? 'needs a partner' : 'pick 2'}
                        </span>
                      </Show>
                      <span class="ml-auto text-[10px] text-text-muted shrink-0">
                        {(() => {
                          const n = enabledMembers(p).reduce((sum, m) => sum + m.points.length, 0);
                          return n
                            ? `${n.toLocaleString('en-US')} pt${n === 1 ? '' : 's'}`
                            : loadingIds().has(p.id)
                              ? 'loading…'
                              : '0 pts';
                        })()}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="p-2 md:p-1 rounded text-text-muted hover:text-accent-red opacity-50 md:opacity-0 md:group-hover/row:opacity-100 transition-opacity shrink-0"
                      title="Remove player"
                      onClick={() => roster.remove(p.id)}
                    >
                      <svg class="w-4 h-4 md:w-3 md:h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </For>
            </Show>
            {/* The empty picker yields to the add-players input (two identical
                search boxes read as a bug); a LOADED picker chip stays. */}
            {/* Pickers wait for the stored roster — mounting them against a
                not-yet-loaded roster would restore and rank a dataset the
                roster is about to replace. */}
            <Show
              when={
                roster.ready() &&
                isClosest() &&
                roster.competitors.length === 0 &&
                (rawPointsA().length > 0 || !expandAddPlayers())
              }
            >
              <DataSourcePicker
                storageKey={PICK_A}
                onDataLoaded={(pts, _source, name) => {
                  setRawPointsA(pts);
                  setDatasetNameA(name);
                }}
              />
            </Show>
            <Show
              when={
                roster.ready() &&
                !isClosest() &&
                roster.competitors.length === 0 &&
                (rawPointsA().length > 0 || rawPointsB().length > 0 || !expandAddPlayers())
              }
            >
              <div class="border-l-2 pl-2" style={{ 'border-color': `color-mix(in srgb, ${mapTheme().colorA} 60%, transparent)` }}>
                <DataSourcePicker
                  storageKey={PICK_A}
                  onDataLoaded={(pts, _source, name) => {
                    setRawPointsA(pts);
                    setDatasetNameA(name);
                  }}
                />
              </div>
              <div class="border-l-2 pl-2" style={{ 'border-color': `color-mix(in srgb, ${mapTheme().colorB} 60%, transparent)` }}>
                <DataSourcePicker
                  storageKey={PICK_B}
                  onDataLoaded={(pts, _source, name) => {
                    setRawPointsB(pts);
                    setDatasetNameB(name);
                  }}
                />
              </div>
            </Show>
            <Show
              when={roster.competitors.length >= 2 || expandAddPlayers()}
              fallback={
                <button
                  type="button"
                  class="text-[11px] py-1.5 md:py-0 text-text-muted hover:text-text-secondary transition-colors text-left"
                  onClick={() => setExpandAddPlayers(true)}
                >
                  {roster.competitors.length > 0 || rawPointsA().length > 0
                    ? `+ add more ${rosterNoun().toLowerCase()}`
                    : '+ add players'}
                </button>
              }
            >
              <SmartInput
                placeholder={rosterActive() ? 'Add players — search or paste' : 'Add players — search, paste a thread or names'}
                accent="orange"
                rows={rosterRows}
                hint={rosterHint}
                onRawText={setRosterRaw}
                onOpen={loadRosterSources}
              />
              <Show when={roster.competitors.length === 0 && expandAddPlayers()}>
                <button
                  type="button"
                  class="text-[11px] py-1.5 md:py-0 text-text-muted hover:text-text-secondary transition-colors text-left"
                  onClick={() => setExpandAddPlayers(false)}
                >
                  ← back to dataset search
                </button>
              </Show>
            </Show>
          </div>
        </div>
        {/* Benched points — visible bookkeeping for the ignore filter, so it
            never becomes an invisible permanent exclusion. */}
        <Show when={ignoredVisibleCount() > 0}>
          <div class="flex items-center gap-2 text-[11px] text-text-muted">
            <span class="w-1.5 h-1.5 rounded-full bg-accent-red/70 shrink-0" />
            <span>
              {ignoredVisibleCount()} ignored point{ignoredVisibleCount() === 1 ? '' : 's'}
            </span>
            <button type="button" class={LINK_CLS} onClick={clearIgnored}>
              clear
            </button>
          </div>
        </Show>
        <PolygonFilter
          filter={polygonFilter}
          totalPoints={() =>
            roster.competitors.length > 0
              ? roster.competitors.reduce(
                  (sum, c) => sum + enabledMembers(c).reduce((s2, m) => s2 + m.points.length, 0),
                  0
                )
              : rawPointsA().length + (isClosest() ? 0 : rawPointsB().length)
          }
          filteredPoints={() =>
            roster.competitors.length > 0
              ? roster.competitors.reduce((sum, c) => sum + competitorPoints(c).length, 0)
              : pointsA().length + (isClosest() ? 0 : pointsB().length)
          }
        />
        {/* Pair search settings — quiet row, same grammar as the polygon filter */}
        <Show when={!isClosest()}>
          <div>
            <button
              type="button"
              class="w-full flex items-center gap-1.5 text-left group"
              onClick={() => setPairsOpen(o => !o)}
            >
              <svg
                class={`w-3 h-3 text-text-muted transition-transform ${pairsOpen() ? 'rotate-90' : ''}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
              </svg>
              <span class="text-[11px] text-text-muted group-hover:text-text-secondary transition-colors">
                Pairs · top {midTopN()}
                {midMinPairKm() > 0 ? ` · ≥ ${formatDistance(midMinPairKm())} apart` : ''}
              </span>
            </button>
            <Show when={pairsOpen()}>
              <div class="mt-2 grid grid-cols-2 gap-2">
                <label class="block">
                  <span class="text-[10px] text-text-muted">Top pairs</span>
                  <input
                    type="number"
                    class="mt-0.5 w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                    value={midTopN()}
                    min={1}
                    max={500}
                    onChange={e => {
                      const n = Number(e.currentTarget.value);
                      if (!isNaN(n) && n >= 1) setMidTopN(Math.min(500, Math.round(n)));
                    }}
                  />
                </label>
                <label class="block">
                  <span class="text-[10px] text-text-muted">Min A–B distance ({getDistanceUnitLabel()})</span>
                  <input
                    type="number"
                    class="mt-0.5 w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                    value={Math.round(convertDistance(midMinPairKm()) * 10) / 10}
                    min={0}
                    onChange={e => {
                      const n = Number(e.currentTarget.value);
                      if (!isNaN(n) && n >= 0) setMidMinPairKm(kmFromDisplay(n));
                    }}
                  />
                </label>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );

  const LINK_CLS =
    'text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors';

  const rowShell = (i: number) =>
    `w-full rounded-lg transition-colors border ${
      selectedIdx() === i
        ? 'bg-accent-green/10 border-accent-green/30'
        : hoverIdx() === i
          ? 'bg-white/10 border-transparent'
          : 'hover:bg-white/5 border-transparent'
    }`;

  const rowActions = (coord: Coordinate) => (
    <div class="flex gap-1.5 pt-1">
      <button class={LINK_CLS} onClick={() => void copyCoord(coord)}>
        {copied() ? 'Copied!' : 'Copy coords'}
      </button>
      <a class={LINK_CLS} href={googleMapsUrl(coord.lat, coord.lng)} target="_blank" rel="noopener">
        Open in Maps ↗
      </a>
    </div>
  );

  const closestRow = (r: () => RankedResult & { member?: LabMember }, i: () => number) => (
    <div class={rowShell(i())} ref={el => rowEls.set(i(), el)}>
      <button
        class="w-full flex items-center gap-2 px-2 py-2.5 md:py-1.5 text-left"
        onClick={() => pickFromList(i())}
        onMouseEnter={() => setHoverIdx(i())}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <span class={`text-xs font-mono w-7 text-right shrink-0 ${i() < 3 ? 'text-accent-green font-bold' : 'text-text-secondary'}`}>
          {i() + 1}
        </span>
        <span class="flex-1 min-w-0 truncate">
          <Show
            when={titleOf(r().point)}
            fallback={
              <span class="text-xs font-mono text-text-muted pl-5">
                {r().point.lat.toFixed(3)}, {r().point.lng.toFixed(3)}
              </span>
            }
          >
            {title => (
              <>
                {/* Fixed flag slot — flagless titles otherwise break the column edge */}
                <Show when={!FLAG_RE.test(title())}>
                  <span class="inline-block w-[1.45em]" />
                </Show>
                <FlagText class="text-sm text-text-primary" text={title()} />
              </>
            )}
          </Show>
          {/* Member tag rides WITH the title — next to the km column it reads
              as part of the number ("Max 882 km"). */}
          <Show when={r().member?.name && (soloCompetitor()?.members.length ?? 0) > 1}>
            <span class="text-[9px] text-text-muted"> · {r().member?.name}</span>
          </Show>
        </span>
        <Show when={r().isInAntipodeZone}>
          <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-purple/20 text-accent-purple shrink-0">
            zone
          </span>
        </Show>
        <Show when={store.validTargets().length > 1}>
          <span class="text-[10px] text-text-muted font-mono shrink-0">T{r().matchedTargetIndex! + 1}</span>
        </Show>
        <span class="text-xs text-text-secondary tabular-nums shrink-0">{formatDistance(r().distanceToTarget)}</span>
      </button>
      {/* Selected → enrich in place: the pin's own story (picture, place,
          exact coords, zone status) + one-click actions. */}
      <Show when={selectedIdx() === i()}>
        <div class="px-2 pb-2 pl-9 text-[11px] space-y-1">
          <PointDetailRow
            description={r().point.description}
            location={getLocation(r().point)}
            lat={r().point.lat}
            lng={r().point.lng}
            dotColor={mapTheme().colorA}
          />
          <Show when={datasetLabelA()}>
            <div class="text-text-muted">
              from <span class="text-text-secondary">{datasetLabelA()}</span>
              <Show when={r().member?.name && (soloCompetitor()?.members.length ?? 0) > 1}>
                {' '}· by <span class="text-text-secondary">{r().member?.name}</span>
              </Show>
            </div>
          </Show>
          <Show when={r().isInAntipodeZone}>
            <div class="text-accent-purple">
              antipode zone · {formatDistance(r().distanceToAntipode)} from the antipode
            </div>
          </Show>
          {rowActions(r().point)}
        </div>
      </Show>
    </div>
  );

  const midpointRow = (r: () => CombinationResult, i: () => number) => (
    <div class={rowShell(i())} ref={el => rowEls.set(i(), el)}>
      <button
        class="w-full px-2 py-2.5 md:py-1.5 text-left"
        onClick={() => pickFromList(i())}
        onMouseEnter={() => setHoverIdx(i())}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <div class="flex items-center gap-2">
          <span class={`text-xs font-mono w-7 text-right shrink-0 ${i() < 3 ? 'text-accent-green font-bold' : 'text-text-secondary'}`}>
            {i() + 1}
          </span>
          <span class="flex-1 min-w-0 truncate">
            <Show
              when={getLocation(r().midpoint)}
              fallback={
                <span class="text-xs font-mono text-text-muted pl-5">
                  {r().midpoint.lat.toFixed(3)}, {r().midpoint.lng.toFixed(3)}
                </span>
              }
            >
              {loc => (
                <>
                  <Show when={!FLAG_RE.test(loc())}>
                    <span class="inline-block w-[1.45em]" />
                  </Show>
                  <FlagText class="text-sm text-text-primary" text={loc()} />
                </>
              )}
            </Show>
          </span>
          <Show when={store.validTargets().length > 1 && r().matchedTargetIndex !== undefined}>
            <span class="text-[10px] text-text-muted font-mono shrink-0">T{r().matchedTargetIndex! + 1}</span>
          </Show>
          <span class="text-xs text-text-secondary tabular-nums shrink-0">
            {formatDistance(r().distanceToTarget ?? 0)}
          </span>
        </div>
        {/* The pair behind the midpoint — photo names first, at a glance. */}
        <div class="flex items-center gap-1 pl-9 text-[10px] text-text-muted min-w-0">
          <span class="truncate">
            <FlagText text={titleOf(r().pointA as Point) ?? `${r().pointA.lat.toFixed(2)}, ${r().pointA.lng.toFixed(2)}`} />
          </span>
          <span class="shrink-0 text-text-muted/60">×</span>
          <span class="truncate">
            <FlagText text={titleOf(r().pointB as Point) ?? `${r().pointB.lat.toFixed(2)}, ${r().pointB.lng.toFixed(2)}`} />
          </span>
        </div>
      </button>
      {/* Selected → the pair behind the midpoint, with each pin's own story. */}
      <Show when={selectedIdx() === i()}>
        <div class="px-2 pb-2 pl-9 text-[11px] space-y-1.5">
          <PointDetailRow
            label={datasetLabelA() ? `A · ${datasetLabelA()}` : 'A'}
            description={(r().pointA as Point).description}
            location={getLocation(r().pointA)}
            lat={r().pointA.lat}
            lng={r().pointA.lng}
            dotColor={mapTheme().colorA}
          />
          <PointDetailRow
            label={datasetLabelB() ? `B · ${datasetLabelB()}` : 'B'}
            description={(r().pointB as Point).description}
            location={getLocation(r().pointB)}
            lat={r().pointB.lat}
            lng={r().pointB.lng}
            dotColor={mapTheme().colorB}
          />
          <div class="text-text-muted">
            midpoint <span class="font-mono text-text-muted/70">{r().midpoint.lat.toFixed(6)}, {r().midpoint.lng.toFixed(6)}</span>
            {' · '}pair span {formatDistance(r().distanceAB)}
          </div>
          {rowActions({ lat: r().midpoint.lat, lng: r().midpoint.lng })}
        </div>
      </Show>
    </div>
  );

  // ── competitor rows: two-level standings (player → their placements) ──
  const compRowShell = (id: string) =>
    `w-full rounded-lg transition-colors border ${
      selComp() === id ? 'bg-accent-green/10 border-accent-green/30' : 'hover:bg-white/5 border-transparent'
    }`;

  const competitorRow = (s: () => CompetitorStanding, i: () => number) => (
    <div class={compRowShell(s().competitor.id)} ref={el => compRowEls.set(s().competitor.id, el)}>
      <button
        class="w-full flex items-center gap-2 px-2 py-2.5 md:py-1.5 text-left"
        onClick={() => selectCompetitor(s().competitor.id, { fly: true })}
        onMouseEnter={() => setHoverComp(s().competitor.id)}
        onMouseLeave={() => setHoverComp(null)}
      >
        <span class={`text-xs font-mono w-7 text-right shrink-0 ${i() < 3 && s().best ? 'text-accent-green font-bold' : 'text-text-secondary'}`}>
          {s().best ? i() + 1 : '–'}
        </span>
        <span class="w-2 h-2 rounded-full shrink-0" style={{ background: s().color }} />
        <span class="flex-1 min-w-0 truncate text-sm text-text-primary">{s().competitor.name || 'Unnamed'}</span>
        <Show when={s().competitor.members.length > 1}>
          <span
            class="text-[9px] font-semibold px-1 py-0.5 rounded bg-white/10 text-text-muted shrink-0"
            title={`${enabledMembers(s().competitor).length} of ${s().competitor.members.length} members playing`}
          >
            {enabledMembers(s().competitor).length}/{s().competitor.members.length}
          </span>
        </Show>
        <Show when={s().best?.isInAntipodeZone}>
          <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-purple/20 text-accent-purple shrink-0">
            zone
          </span>
        </Show>
        <Show when={s().best && store.validTargets().length > 1}>
          <span class="text-[10px] text-text-muted font-mono shrink-0">T{(s().best?.matchedTargetIndex ?? 0) + 1}</span>
        </Show>
        <span class="text-xs text-text-secondary tabular-nums shrink-0">
          {s().best ? formatDistance(s().best?.distanceToTarget ?? 0) : 'no points'}
        </span>
      </button>
      {/* Selected → this player's own top placements, each clickable */}
      <Show when={selComp() === s().competitor.id && s().best}>
        <div class="px-2 pb-2 pl-6 space-y-1 text-[11px]">
          <For each={s().results.slice(0, PLACEMENTS_PER_PLAYER)} keyed={false}>
            {(r, j) => (
              <button
                class={`w-full flex items-center gap-2 px-1.5 py-2 md:py-1 rounded text-left transition-colors ${
                  (selPlace() ?? 0) === j ? 'bg-white/10' : 'hover:bg-white/5'
                }`}
                onClick={() => {
                  setSelPlace(j);
                  setFlyTo({ center: r().point, zoom: 6 });
                }}
              >
                <span class="text-[10px] font-mono w-4 text-right shrink-0 text-text-muted">{j + 1}</span>
                <span class="flex-1 min-w-0 truncate">
                  <Show
                    when={titleOf(r().point)}
                    fallback={
                      <span class="font-mono text-text-muted">
                        {r().point.lat.toFixed(3)}, {r().point.lng.toFixed(3)}
                      </span>
                    }
                  >
                    {title => (
                      <>
                        <Show when={!FLAG_RE.test(title())}>
                          <span class="inline-block w-[1.45em]" />
                        </Show>
                        <FlagText class="text-text-primary" text={title()} />
                      </>
                    )}
                  </Show>
                  <Show when={s().competitor.members.length > 1 && r().member?.name}>
                    <span class="text-[9px] text-text-muted"> · {r().member?.name}</span>
                  </Show>
                </span>
                <Show when={store.validTargets().length > 1}>
                  <span class="text-[9px] text-text-muted font-mono shrink-0">T{r().matchedTargetIndex! + 1}</span>
                </Show>
                <span class="text-text-secondary tabular-nums shrink-0">{formatDistance(r().distanceToTarget)}</span>
              </button>
            )}
          </For>
          <Show when={selectedPlacement()}>
            {r => (
              <div class="pl-6 pt-0.5 space-y-1">
                <PointDetailRow
                  description={r().point.description}
                  location={getLocation(r().point)}
                  lat={r().point.lat}
                  lng={r().point.lng}
                  dotColor={s().color}
                />
                <Show when={s().competitor.members.length > 1 && (r() as { member?: LabMember }).member?.name}>
                  <div class="text-text-muted">
                    by <span class="text-text-secondary">{(r() as { member?: LabMember }).member?.name}</span>
                  </div>
                </Show>
                {rowActions(r().point)}
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );

  // Midpoint team rows — the pair grammar inside the competitor-row shell.
  const midTeamRow = (s: () => MidTeamStanding, i: () => number) => (
    <div class={compRowShell(s().competitor.id)} ref={el => compRowEls.set(s().competitor.id, el)}>
      <button
        class="w-full flex items-center gap-2 px-2 py-2.5 md:py-1.5 text-left"
        onClick={() =>
          // Unrankable teams route to their fix instead of a dead tap.
          s().membersAB ? selectCompetitor(s().competitor.id, { fly: true }) : setEditingPlayerId(s().competitor.id)
        }
        onMouseEnter={() => setHoverComp(s().competitor.id)}
        onMouseLeave={() => setHoverComp(null)}
      >
        <span class={`text-xs font-mono w-7 text-right shrink-0 ${i() < 3 && s().best ? 'text-accent-green font-bold' : 'text-text-secondary'}`}>
          {s().best ? i() + 1 : '–'}
        </span>
        <span class="w-2 h-2 rounded-full shrink-0" style={{ background: s().color }} />
        <span class="flex-1 min-w-0 truncate text-sm text-text-primary">{s().competitor.name || 'Unnamed'}</span>
        <Show when={s().competitor.members.length > 1}>
          <span
            class="text-[9px] font-semibold px-1 py-0.5 rounded bg-white/10 text-text-muted shrink-0"
            title={`${enabledMembers(s().competitor).length} of ${s().competitor.members.length} members playing`}
          >
            {enabledMembers(s().competitor).length}/{s().competitor.members.length}
          </span>
        </Show>
        <Show when={!s().membersAB}>
          <span
            class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-orange/20 text-accent-orange shrink-0"
            title="Midpoint needs exactly two enabled members — tap to edit"
          >
            {s().competitor.members.length === 1 ? 'needs a partner' : 'pick 2'}
          </span>
        </Show>
        <Show when={s().best && store.validTargets().length > 1}>
          <span class="text-[10px] text-text-muted font-mono shrink-0">T{(s().best?.matchedTargetIndex ?? 0) + 1}</span>
        </Show>
        <span class="text-xs text-text-secondary tabular-nums shrink-0">
          {s().best ? formatDistance(s().best?.distanceToTarget ?? 0) : s().membersAB ? 'no pairs' : '—'}
        </span>
      </button>
      <Show when={selComp() === s().competitor.id && s().best}>
        <div class="px-2 pb-2 pl-6 space-y-1 text-[11px]">
          <For each={s().results.slice(0, PLACEMENTS_PER_PLAYER)} keyed={false}>
            {(r, j) => (
              <button
                class={`w-full flex items-center gap-2 px-1.5 py-2 md:py-1 rounded text-left transition-colors ${
                  (selPlace() ?? 0) === j ? 'bg-white/10' : 'hover:bg-white/5'
                }`}
                onClick={() => {
                  setSelPlace(j);
                  setFlyTo(null);
                  setFlyBounds(
                    boundsOf([
                      { lat: r().pointA.lat, lng: r().pointA.lng },
                      { lat: r().pointB.lat, lng: r().pointB.lng },
                      { lat: r().midpoint.lat, lng: r().midpoint.lng },
                    ])
                  );
                }}
              >
                <span class="text-[10px] font-mono w-4 text-right shrink-0 text-text-muted">{j + 1}</span>
                <span class="flex-1 min-w-0 truncate">
                  <FlagText
                    class="text-text-primary"
                    text={`${titleOf(r().pointA as Point) ?? `${r().pointA.lat.toFixed(2)}, ${r().pointA.lng.toFixed(2)}`}`}
                  />
                  <span class="text-text-muted/60"> × </span>
                  <FlagText
                    class="text-text-primary"
                    text={`${titleOf(r().pointB as Point) ?? `${r().pointB.lat.toFixed(2)}, ${r().pointB.lng.toFixed(2)}`}`}
                  />
                </span>
                <Show when={store.validTargets().length > 1}>
                  <span class="text-[9px] text-text-muted font-mono shrink-0">T{r().matchedTargetIndex! + 1}</span>
                </Show>
                <span class="text-text-secondary tabular-nums shrink-0">{formatDistance(r().distanceToTarget ?? 0)}</span>
              </button>
            )}
          </For>
          <Show when={selectedMidPair()}>
            {r => (
              <div class="pl-6 pt-0.5 space-y-1">
                <PointDetailRow
                  label={s().membersAB ? `A · ${s().membersAB?.[0].name}` : 'A'}
                  description={(r().pointA as Point).description}
                  location={getLocation(r().pointA)}
                  lat={r().pointA.lat}
                  lng={r().pointA.lng}
                  dotColor={s().color}
                />
                <PointDetailRow
                  label={s().membersAB ? `B · ${s().membersAB?.[1].name}` : 'B'}
                  description={(r().pointB as Point).description}
                  location={getLocation(r().pointB)}
                  lat={r().pointB.lat}
                  lng={r().pointB.lng}
                  dotColor={s().color}
                />
                <div class="text-text-muted">
                  midpoint <span class="font-mono text-text-muted/70">{r().midpoint.lat.toFixed(6)}, {r().midpoint.lng.toFixed(6)}</span>
                  {' · '}pair span {formatDistance(r().distanceAB)}
                </div>
                {rowActions({ lat: r().midpoint.lat, lng: r().midpoint.lng })}
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );

  const resultRows = () => (
    <Show
      when={!anyRosterActive()}
      fallback={
        <Show
          when={rosterActive()}
          fallback={
            <For each={midTeamStandings()} keyed={s => s.competitor.id}>
              {(s, i) => midTeamRow(s, i)}
            </For>
          }
        >
          {/* A row of the standings is a player's or a team's, kept by its id: the standings are worked
              out anew at every change, and the row (the one under the pointer, the one open) stays. */}
          <For each={competitorStandings()} keyed={s => s.competitor.id}>
            {(s, i) => competitorRow(s, i)}
          </For>
        </Show>
      }
    >
      {/* A row of these two rankings is a place in it (its number, the selection and the hover go by
          position), and the results are worked out anew at every change: kept by position, a row
          stays and shows whichever point or pair holds its place. */}
      <Show
        when={isClosest()}
        fallback={
          <For each={midResults()} keyed={false}>
            {(r, i) => midpointRow(r, () => i)}
          </For>
        }
      >
        <For each={closestResults()} keyed={false}>
          {(r, i) => closestRow(r, () => i)}
        </For>
      </Show>
    </Show>
  );

  const standingsTitle = () =>
    rosterActive()
      ? `${rosterNoun()} · by closest`
      : midRosterActive()
        ? 'Teams · by midpoint'
        : isClosest()
          ? 'Closest · by distance'
          : 'Midpoints · by distance';

  const exportActions = () => (
    <ExportButtons
      onCopy={() =>
        // Discord copies cap at postable length (~2k chars); the TSV has it all.
        copyToClipboard(
          rosterActive()
            ? closestMultiDiscord(playerResults().slice(0, 25), locationResolver, distanceFormat())
            : midRosterActive()
              ? midpointMultiDiscord(teamResults().slice(0, 25), locationResolver, distanceFormat())
              : isClosest()
                ? closestSingleDiscord(closestResults().slice(0, 20), locationResolver, distanceFormat())
                : midpointSingleDiscord(midResults().slice(0, 20), locationResolver, distanceFormat())
        )
      }
      onDownload={() =>
        downloadTSV(
          rosterActive()
            ? closestMultiTSV(playerResults(), locationResolver, distanceFormat())
            : midRosterActive()
              ? midpointMultiTSV(teamResults(), locationResolver, distanceFormat())
              : isClosest()
                ? closestSingleTSV(closestResults(), locationResolver, distanceFormat())
                : midpointSingleTSV(midResults(), locationResolver, distanceFormat()),
          rosterActive()
            ? 'players-closest.tsv'
            : midRosterActive()
              ? 'team-midpoints.tsv'
              : isClosest()
                ? 'closest-results.tsv'
                : 'midpoint-results.tsv'
        )
      }
    />
  );

  const nudgeCopy = () => {
    const noTarget = store.validTargets().length === 0;
    if (anyRosterActive()) {
      if (noTarget) return `Set a target to rank your ${rosterBreakdown()}.`;
      if (midRosterActive())
        return 'Midpoint pairs players up — open a player to add their partner.';
      return 'Your players need points — click one to load its dataset.';
    }
    if (soloMidTeam() && !soloMidMembers()) {
      return 'Pick exactly two enabled members for a midpoint team — open it to choose.';
    }
    if (isClosest()) {
      if (noTarget && pointsA().length === 0) return 'Set a target and load a dataset — your points get ranked by distance.';
      if (noTarget) return `Set a target to rank your ${pointsA().length.toLocaleString('en-US')} points.`;
      return 'Load a dataset to rank it against the target.';
    }
    if (noTarget && (pointsA().length === 0 || pointsB().length === 0))
      return 'Set a target and load both lists — pair midpoints get ranked by distance.';
    if (noTarget) return 'Set a target to rank the pair midpoints.';
    if (pointsA().length === 0) return 'Load the first list (blue) to compute midpoints.';
    return 'Load the second list (purple) to compute midpoints.';
  };

  return (
    <div class="h-full relative analysis-full-view">
      {/* Align MapLibre's attribution with the floating panels' bottom baseline */}
      <style>{`.analysis-full-view .maplibregl-ctrl-bottom-right { margin-bottom: 16px; margin-right: 8px; }`}</style>
      <VoronoiWarningModal gate={voronoiGate} />
      {/* Share this setup as a link */}
      <Show when={shareOpen()}>
        <Modal isOpen={true} onClose={() => setShareOpen(false)} title="Share this setup" size="sm">
          <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-3">
            <p class="text-xs text-text-secondary">
              One link carries the {isClosest() ? 'closest' : 'midpoint'} setup:{' '}
              {store.validTargets().length} target{store.validTargets().length === 1 ? '' : 's'}
              <Show when={roster.competitors.length > 0}>
                {' '}· {rosterBreakdown()}
              </Show>
              <Show when={roster.competitors.length === 0 && rawPointsA().length > 0}>
                {' '}· the loaded dataset{isClosest() ? '' : 's'}
              </Show>
              . Tracker and community members travel by reference; pasted points are embedded.
            </p>
            <input
              type="text"
              readonly
              class="w-full bg-bg-tertiary border border-white/10 rounded px-2.5 py-1.5 text-xs text-text-primary font-mono focus:outline-none focus:border-accent-blue/50"
              value={shareUrl()}
              onFocus={e => e.currentTarget.select()}
            />
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-accent-blue/20 text-accent-blue hover:bg-accent-blue/30 transition-colors"
                onClick={() => {
                  void copyToClipboard(shareUrl()).then(ok => {
                    if (ok) {
                      setShareCopied(true);
                      setTimeout(() => setShareCopied(false), 1500);
                    }
                  });
                }}
              >
                {shareCopied() ? 'Copied!' : 'Copy link'}
              </button>
              <button
                type="button"
                class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-white/10 text-text-primary hover:bg-white/15 transition-colors disabled:opacity-50"
                disabled={shareShortening()}
                onClick={() => void shortenShare()}
              >
                {shareShortening() ? 'Shortening…' : 'Shorten'}
              </button>
            </div>
          </div>
        </Modal>
      </Show>
      {/* Inbound shared setup — opens as its OWN setup by default, so
          accepting a link never costs you the one you're in */}
      <Show when={pendingShare()}>
        {pending => {
          const st = () => pending().state;
          return (
          <Modal
            isOpen={true}
            onClose={() => setPendingShare(null)}
            title={pending().from === 'link' ? 'Open this round?' : 'Open shared setup?'}
            size="sm"
          >
            <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-4">
              <p class="text-sm text-text-secondary">
                {pending().from === 'link' ? 'This link carries a ' : 'Someone shared a '}
                {st().mode} {pending().from === 'link' ? 'round' : 'setup'}: {st().targets.length} target
                {st().targets.length === 1 ? '' : 's'}
                <Show when={st().roster.length > 0}>
                  {(() => {
                    const teams = st().roster.filter(c => c.m.length > 1).length;
                    const players = st().roster.length - teams;
                    const parts = [
                      teams > 0 ? `${teams} team${teams === 1 ? '' : 's'}` : '',
                      players > 0 ? `${players} player${players === 1 ? '' : 's'}` : '',
                    ].filter(Boolean);
                    return ` and ${parts.join(' · ')}`;
                  })()}
                </Show>
                . It opens as a setup of its own — the one you're in stays as it is.
              </p>
              <div class="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  class="text-xs px-3 py-2 md:py-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors mr-auto"
                  onClick={() => setPendingShare(null)}
                >
                  Not now
                </button>
                <button
                  type="button"
                  class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-white/10 text-text-primary hover:bg-white/15 transition-colors"
                  title={`Replace ${headerName(activeSetup(), setups().length) === 'Setup' ? 'your current setup' : `“${headerName(activeSetup(), setups().length)}”`}`}
                  onClick={() => {
                    const p = pending();
                    applyShared(p.state);
                    applyLinkExtras(p.extras);
                  }}
                >
                  Replace this one
                </button>
                <button
                  type="button"
                  class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-accent-blue/20 text-accent-blue hover:bg-accent-blue/30 transition-colors"
                  onClick={() => {
                    const p = pending();
                    setPendingShare(null);
                    queueForNextMount(p);
                    createSetup();
                  }}
                >
                  Open as new setup
                </button>
              </div>
            </div>
          </Modal>
          );
        }}
      </Show>
      {/* A link's players couldn't be found — dismissable, never silent */}
      <Show when={linkNotice() && !linkUndo()}>
        <div class="absolute top-28 md:top-3 left-1/2 -translate-x-1/2 z-30 flex items-start gap-2 bg-bg-secondary/95 backdrop-blur-md border border-accent-orange/30 text-xs text-text-secondary pl-4 pr-2 py-2 rounded-2xl shadow-2xl w-[min(28rem,calc(100vw-1rem))]">
          <span class="flex-1">{linkNotice()}</span>
          <button
            type="button"
            class="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
            title="Dismiss"
            onClick={() => setLinkNotice(null)}
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </Show>
      {/* A target from a link landed in this setup — say where, offer the way back */}
      <Show when={linkUndo()}>
        {undo => (
          <div class="absolute top-28 md:top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 bg-bg-secondary/95 backdrop-blur-md border border-white/10 text-xs text-text-primary pl-4 pr-2 py-1.5 rounded-full shadow-2xl max-w-[calc(100vw-1rem)]">
            <span class="truncate">
              Target from the link is in{' '}
              <span class="font-semibold">{headerName(activeSetup(), setups().length) === 'Setup' ? 'your setup' : headerName(activeSetup(), setups().length)}</span>
            </span>
            <button
              type="button"
              class="shrink-0 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 transition-colors"
              onClick={() => undo()()}
            >
              Undo
            </button>
          </div>
        )}
      </Show>
      {/* Add a point by typing it — P, the context menu, or a long roster's chooser */}
      <Show when={addPoint()}>
        {ap => (
          <AddPointDialog
            initial={ap().initial}
            destinations={addDestinations()}
            lastDestination={lastAddDestination()}
            locate={getLocation}
            prefetch={prefetchLocations}
            onAdd={addPointTo}
            onClose={() => setAddPoint(null)}
          />
        )}
      </Show>
      {/* Focused player editor — the rail never grows inline forms */}
      <Show when={editingPlayer()}>
        {p => (
          <Modal
            isOpen={true}
            onClose={() => setEditingPlayerId(null)}
            title={p().members.length > 1 ? 'Edit team' : 'Edit player'}
            size="sm"
          >
            <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-4">
              <label class="block">
                <span class={`${SECTION_LABEL} flex items-center gap-1.5`}>
                  <span class="w-2 h-2 rounded-full" style={{ background: p().color }} />
                  Name
                </span>
                <input
                  type="text"
                  class="mt-1 w-full bg-bg-tertiary border border-white/10 rounded px-2.5 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-blue/50"
                  value={p().name}
                  onChange={e => roster.update(p().id, { name: e.currentTarget.value })}
                />
              </label>
              <div>
                <div class={`${SECTION_LABEL} mb-1.5`}>
                  Members · {p().members.length}
                  <Show when={!isClosest()}>
                    <span class="normal-case font-normal tracking-normal text-text-muted"> — midpoint needs exactly two enabled</span>
                  </Show>
                </div>
                <div class="space-y-1">
                  <For each={p().members}>
                    {m => (
                      <div class="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-bg-tertiary/60">
                        <button
                          type="button"
                          class={`w-9 h-5 md:w-7 md:h-4 rounded-full relative transition-colors shrink-0 ${m.enabled ? 'bg-accent-green/60' : 'bg-white/10'}`}
                          title={m.enabled ? 'Playing — click to bench' : 'Benched — click to include'}
                          onClick={() => roster.updateMember(p().id, m.id, { enabled: !m.enabled })}
                        >
                          <span
                            class={`absolute top-0.5 w-4 h-4 md:w-3 md:h-3 rounded-full bg-white shadow-sm transition-all ${m.enabled ? 'left-[1.125rem] md:left-3.5' : 'left-0.5'}`}
                          />
                        </button>
                        <input
                          type="text"
                          class={`flex-1 min-w-0 bg-transparent text-xs py-1.5 md:py-0 focus:outline-none ${m.enabled ? 'text-text-primary' : 'text-text-muted line-through'}`}
                          value={m.name}
                          placeholder="Member name"
                          onChange={e => roster.updateMember(p().id, m.id, { name: e.currentTarget.value })}
                        />
                        <span class="text-[10px] text-text-muted shrink-0">
                          {m.points.length.toLocaleString('en-US')} pt{m.points.length === 1 ? '' : 's'}
                          <Show when={m.enabled && m.points.length > 0 && store.validTargets().length > 0}>
                            {' · '}
                            {formatDistance(rankPoints(memberPoints(m))[0]?.distanceToTarget ?? 0)}
                          </Show>
                        </span>
                        <button
                          type="button"
                          class="p-2 md:p-0.5 rounded text-text-muted hover:text-accent-red shrink-0"
                          title="Remove member"
                          onClick={() => roster.removeMember(p().id, m.id)}
                        >
                          <svg class="w-4 h-4 md:w-3 md:h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </div>
              <div>
                <div class={`${SECTION_LABEL} mb-1.5`}>Add a member</div>
                <DataSourcePicker
                  onDataLoaded={(pts, source, name, id) =>
                    roster.addMember(p().id, {
                      name,
                      source,
                      discordId: source === 'user' ? id : undefined,
                      communityId: source === 'community' ? id : undefined,
                      points: pts,
                    })
                  }
                />
              </div>
              <div class="flex items-center justify-between pt-1">
                <button
                  type="button"
                  class="text-xs text-accent-red/80 hover:text-accent-red transition-colors"
                  onClick={() => {
                    roster.remove(p().id);
                    setEditingPlayerId(null);
                  }}
                >
                  Remove {p().members.length > 1 ? 'team' : 'player'}
                </button>
                <button
                  type="button"
                  class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-white/10 text-text-primary hover:bg-white/15 transition-colors"
                  onClick={() => setEditingPlayerId(null)}
                >
                  Done
                </button>
              </div>
            </div>
          </Modal>
        )}
      </Show>
      <MapComponent
        center={initialCamera?.center}
        zoom={initialCamera?.zoom}
        onMapClick={handleMapClick}
        flyTo={flyTo()}
        flyToBounds={flyBounds()}
        showNavigationControl={false}
        targets={targetLabels()}
        onSetTarget={setTargetFromMenu}
        showTargetOption
        showPointOptions
        clickedPoint={clickedPoint()}
        clickedMidpoint={clickedMidpoint()}
        contextMenuExtraOptions={menuExtras()}
        listAName={datasetLabelA() || undefined}
        listBName={datasetLabelB() || undefined}
        onIgnorePoint={(pt, list) => ignorePoint(pt, list)}
        onUnignorePoint={(pt, list) => unignorePoint(pt, list)}
        onContextMenuClose={() => {
          setClickedPoint(null);
          setClickedMidpoint(null);
          setMenuMemberId(null);
        }}
      >
        <CameraMemo />
        {/* Voronoi — who owns this part of the map. Cells sit under the dots;
            clicking one selects its owner in the standings. */}
        <Show when={voronoiGate.active()}>
          <Show
            when={anyRosterActive()}
            fallback={
              <VoronoiLayer
                id="lab-voronoi"
                midpoints={isClosest() ? pointsA() : midpointDots()}
                opacity={voronoiOpacity() / 100}
                selectedIndex={voronoiSelectedIdx()}
                onCellClick={handleVoronoiCellClick}
              />
            }
          >
            <PlayerVoronoiLayer
              id="lab-roster-voronoi"
              players={roster.competitors.map(c => ({
                id: c.id,
                name: c.name,
                color: c.color,
                points: competitorPoints(c),
              }))}
              opacity={voronoiOpacity() / 100}
              selectedPlayerId={selComp() ?? undefined}
              onCellClick={(playerId, pointIndex) => {
                // The cell KNOWS its owning point — in closest, select that
                // exact placement; midpoint teams select the team.
                if (!rosterActive()) {
                  selectCompetitorFromMap(playerId);
                  return;
                }
                const c = roster.competitors.find(x => x.id === playerId);
                const pt = c ? competitorPoints(c)[pointIndex] : undefined;
                selectCompetitorFromMap(playerId, pt ? placementOf(playerId, pt) : null);
              }}
            />
          </Show>
        </Show>
        {/* Radius — everywhere within N of a source point. A light wash: a
            continent-sized union must not drown the map. */}
        <Show when={radiusA.outline()}>
          {o => <RadiusLayer id="lab-radius-a" tileset={o().tileset} color={radiusColorA()} label={formatDistance(o().radiusKm)} />}
        </Show>
        <Show when={radiusB.outline()}>
          {o => <RadiusLayer id="lab-radius-b" tileset={o().tileset} color={mapTheme().colorBDerived} label={formatDistance(o().radiusKm)} />}
        </Show>
        {/* Deadzones — the places farthest from every point */}
        <Show when={showDeadzones() && isClosest()}>
          <DeadzonesLayer
            deadzones={deadzones}
            opacity={() => deadzoneOpacity() / 100}
            registerHitTest={test => (deadzoneHit = test)}
            clicksDisabled={() => pickingTargetId() !== null || pickJustCompleted}
            marks={deadzoneMarks}
          />
        </Show>
        {/* Contours — where "score = D" lives. Closest: iso-distance around
            the target(s). Midpoint: where a partner must place. */}
        <Show when={ringsClosestData()}>
          {data => <ContourLayer id="lab-rings" data={data()} />}
        </Show>
        {/* Hemisphere-scale loci stay stroke-first — any real fill tints the
            whole viewport and kills the dark map. */}
        <Show when={ringsMidAData()}>
          {data => <ContourLayer id="lab-rings-a" data={data()} fillOpacity={0.03} />}
        </Show>
        <Show when={ringsMidBData()}>
          {data => <ContourLayer id="lab-rings-b" data={data()} fillOpacity={0.03} />}
        </Show>
        {/* Ideal positions — a partner here makes the midpoint EXACT. */}
        <Show when={idealA().length > 0}>
          <CircleLayer id="lab-ideal-a" points={idealA()} color={mapTheme().colorADerived} opacity={0.5} minPixelRadius={themed(2, 'pointSize')} />
        </Show>
        <Show when={idealB().length > 0}>
          <CircleLayer id="lab-ideal-b" points={idealB()} color={mapTheme().colorBDerived} opacity={0.5} minPixelRadius={themed(2, 'pointSize')} />
        </Show>
        {/* Ignored points — visible but benched; right-click to un-ignore. */}
        <Show when={showIgnoredPts() && ignoredPointsA().length > 0}>
          <CircleLayer
            id="lab-ignored-a"
            points={ignoredPointsA()}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onContextMenu={handlePointRightClick('A', true)}
          />
        </Show>
        <Show when={!isClosest() && showIgnoredPts() && ignoredPointsB().length > 0}>
          <CircleLayer
            id="lab-ignored-b"
            points={ignoredPointsB()}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onContextMenu={handlePointRightClick('B', true)}
          />
        </Show>
        {/* List A points (closest: the dataset) — click selects (closest) or
            inspects (midpoint); right-click opens the point menu. */}
        <Show when={showPoints() && !anyRosterActive()}>
          <CircleLayer
            id="lab-dataset-a"
            points={pointsA()}
            color={mapTheme().colorA}
            opacity={selectedIdx() !== null ? 0.3 : isClosest() ? 0.7 : 0.55}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={isClosest() ? pickFromMap : inspectPoint('A')}
            onContextMenu={handlePointRightClick('A')}
          />
        </Show>
        {/* Roster points — batched per-competitor colors, id-carrying clicks.
            The emphasized markers are each player's best shot. */}
        <Show when={anyRosterActive()}>
          <BatchedCircleLayer
            id="lab-roster"
            groups={rosterGroups()}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={handleRosterPointClick}
            onContextMenu={(pt, gid) => handleRosterPointMenu(pt, gid)}
          />
          <BatchedMarkerLayer
            id="lab-roster-best"
            markers={rosterActive() ? bestMarkers() : midBestMarkers()}
            strokeWidth={2}
            onClick={m => selectCompetitorFromMap(m.id)}
          />
        </Show>
        <Show when={roster.competitors.length > 0 && showIgnoredPts() && shownRosterIgnored().length > 0}>
          <CircleLayer
            id="lab-roster-ignored"
            points={shownRosterIgnored().map(x => x.point)}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onContextMenu={pt => {
              const hit = shownRosterIgnored().find(x => coordKey(x.point) === coordKey(pt));
              if (hit) handleRosterPointMenu(hit.point, hit.compId, hit.memberId);
            }}
          />
        </Show>
        {/* Row hover previews the player's best arc; selection commits, in the
            player's own color. */}
        <Show when={hoverArc()}>
          {arc => (
            <ArcLayer id="lab-hover-arc" start={arc().start} end={arc().end} color={arc().color} width={2} dashArray={[4, 4]} />
          )}
        </Show>
        <Show when={rosterActive() ? selectedPlacement() : null}>
          {r => (
            <>
              <ArcLayer
                id="lab-comp-arc"
                start={r().point}
                end={r().nearestPoint}
                color={selectedStanding()?.color ?? '#22c55e'}
                width={3}
                dashArray={[4, 4]}
              />
              <MarkerLayer id="lab-comp-pt" points={[r().point]} color={selectedStanding()?.color ?? '#22c55e'} size={themed(10, 'highlightSize')} />
            </>
          )}
        </Show>
        {/* Midpoint-team selection: the pair, its midpoint, and the target arc */}
        <Show when={midRosterActive() ? selectedMidPair() : null}>
          {r => {
            const color = () => selectedMidStanding()?.color ?? '#22c55e';
            return (
              <>
                <ArcLayer id="lab-team-arc-a" start={r().pointA} end={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} color={color()} width={3} dashArray={[4, 4]} />
                <ArcLayer id="lab-team-arc-b" start={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} end={r().pointB} color={color()} width={3} dashArray={[4, 4]} />
                <Show when={store.validTargets()[r().matchedTargetIndex ?? 0]}>
                  {t => (
                    <ArcLayer id="lab-team-arc-t" start={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} end={t().coord} color={mapTheme().colorABDerived} width={2} dashArray={[2, 3]} />
                  )}
                </Show>
                <MarkerLayer id="lab-team-a" points={[r().pointA]} color={color()} size={themed(9, 'highlightSize')} />
                <MarkerLayer id="lab-team-b" points={[r().pointB]} color={color()} size={themed(9, 'highlightSize')} />
                <MarkerLayer id="lab-team-m" points={[{ lat: r().midpoint.lat, lng: r().midpoint.lng }]} color={mapTheme().colorABDerived} size={themed(11, 'highlightSize')} />
              </>
            );
          }}
        </Show>
        {/* List B points (midpoint mode) — same behaviors as List A */}
        <Show when={!isClosest() && !midRosterActive() && showPointsB()}>
          <CircleLayer
            id="lab-dataset-b"
            points={pointsB()}
            color={mapTheme().colorB}
            opacity={selectedIdx() !== null ? 0.3 : 0.55}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={inspectPoint('B')}
            onContextMenu={handlePointRightClick('B')}
          />
        </Show>
        {/* Top midpoints (midpoint mode) */}
        <Show when={!isClosest() && showMidpoints()}>
          <CircleLayer
            id="lab-midpoints"
            points={midpointDots()}
            color={mapTheme().colorABDerived}
            opacity={selectedIdx() !== null ? 0.35 : 0.8}
            minPixelRadius={themed(4, 'pointSize')}
            onClick={pickFromMap}
            onContextMenu={handleMidpointRightClick}
          />
        </Show>
        <MapDisplayOptions
          layers={
            isClosest()
              ? [
                  ...targetsLayer(),
                  {
                    id: 'points',
                    label: rosterActive() ? (rosterNoun() === 'Teams' ? 'Team points' : 'Player points') : 'Dataset points',
                    checked: showPoints(),
                    onChange: setShowPoints,
                    icon: LayerIcons.points,
                    color: mapTheme().colorA,
                    subSettings: ignoredSub(),
                    ...pointsChildren(),
                  },
                  { id: 'arcs', label: 'Distance arcs', description: 'Each point’s shortest path to the target', checked: showTopArcs(), onChange: setShowTopArcs, icon: LayerIcons.paths, color: '#22c55e', subSettings: arcsSubs() },
                  { id: 'voronoi', label: 'Voronoi regions', description: 'Who owns each part of the map', checked: voronoiGate.active(), onChange: voronoiGate.request, icon: LayerIcons.voronoi, color: '#06b6d4', subSettings: voronoiSubs() },
                  {
                    id: 'rings',
                    label: 'Contours',
                    description:
                      ringsMode() === 'auto' && autoRingDist()
                        ? `Contour at ${formatDistance(autoRingDist()!)} — the current #1. Zoom in if it’s tiny.`
                        : 'A contour at a chosen distance from the target',
                    checked: showRings(),
                    onChange: setShowRings,
                    icon: LayerIcons.contour,
                    color: '#22c55e',
                    subSettings: ringsSubs(),
                  },
                  radiusRow(),
                  deadzoneRow(),
                  {
                    id: 'zone',
                    label: 'Antipode zone',
                    checked: showZone(),
                    onChange: setShowZone,
                    icon: LayerIcons.target,
                    color: '#a855f7',
                    subSettings: [
                      {
                        type: 'number',
                        label: 'Radius',
                        value: antipodeRadius(),
                        onChange: v => {
                          const n = Number(v);
                          if (!isNaN(n) && n > 0) setAntipodeRadius(n);
                        },
                        min: 1,
                        max: 500,
                        isDistance: true,
                      },
                    ],
                  },
                ]
              : [
                  ...targetsLayer(),
                  {
                    id: 'points',
                    label: midRosterActive() ? 'Team points' : 'List A points',
                    checked: showPoints(),
                    onChange: setShowPoints,
                    icon: LayerIcons.points,
                    color: mapTheme().colorA,
                    subSettings: ignoredSub(),
                    ...pointsChildren(),
                  },
                  ...(midRosterActive()
                    ? []
                    : [
                        { id: 'pointsB', label: 'List B points', checked: showPointsB(), onChange: setShowPointsB, icon: LayerIcons.points, color: mapTheme().colorB },
                        { id: 'midpoints', label: 'Top midpoints', checked: showMidpoints(), onChange: setShowMidpoints, icon: LayerIcons.midpoints, color: mapTheme().colorABDerived },
                      ]),
                  { id: 'arcs', label: 'Pair arcs', checked: showTopArcs(), onChange: setShowTopArcs, icon: LayerIcons.paths, color: '#22c55e', subSettings: arcsSubs() },
                  { id: 'voronoi', label: 'Voronoi regions', checked: voronoiGate.active(), onChange: voronoiGate.request, icon: LayerIcons.voronoi, color: '#06b6d4', subSettings: voronoiSubs() },
                  {
                    id: 'rings',
                    label: 'Contours',
                    description:
                      midRosterActive() && selComp() === null
                        ? 'Select a team to draw its contours'
                        : 'A partner inside this contour beats the current #1',
                    checked: showRings(),
                    onChange: setShowRings,
                    icon: LayerIcons.contour,
                    color: '#22c55e',
                    subSettings: ringsSubs(),
                  },
                  radiusRow(),
                  { id: 'ideal', label: 'Ideal positions', description: 'A partner here hits the target exactly', checked: showIdeal(), onChange: setShowIdeal, icon: LayerIcons.reflections, color: mapTheme().colorADerived },
                ]
          }
        />
        <BatchedArcLayer id="lab-top-arcs" arcs={topArcs()} width={1.5} opacity={0.5} />
        <BatchedArcLayer id="lab-all-arcs" arcs={allArcs()} width={1.2} opacity={0.35} />
        {/* Target lines are SOLID — the segment is the target itself, not a
            connection between things (those are the dashed arcs above). */}
        {/* A line is the nth target's (its layer is named by its place): kept by position, it stays on
            the map and moves when a target is edited, where a line kept by its object left and came back. */}
        <For each={showTargets() ? targetLines() : []} keyed={false}>
          {(line, i) => (
            <ArcLayer id={`lab-target-line-${i}`} start={line().start} end={line().end} color={mapTheme().targetColor} width={3} />
          )}
        </For>
        <Show when={showZone() && antipode()}>
          <MarkerLayer id="lab-antipode" points={[antipode()!]} color="#a855f7" size={8} />
          <AntipodeZoneCircle center={antipode()!} radiusKm={antipodeRadius()} />
        </Show>
        {/* Closest selection: point + arc to nearest-on-target */}
        <Show when={activeClosest()}>
          {r => (
            <>
              <ArcLayer id="lab-active-arc" start={r().point} end={r().nearestPoint} color={mapTheme().colorA} width={3} dashArray={[4, 4]} />
              <MarkerLayer id="lab-active-pt" points={[r().point]} color={mapTheme().colorA} size={themed(10, 'highlightSize')} />
            </>
          )}
        </Show>
        {/* Inspected (non-ranked) point — a subtle highlight in its list color */}
        <Show when={inspected()}>
          {ins => (
            <MarkerLayer
              id="lab-inspected"
              points={[ins().point]}
              color={listColor(ins().list)}
              size={themed(9, 'highlightSize')}
              strokeWidth={3}
            />
          )}
        </Show>
        {/* Midpoint selection: the pair + midpoint + arc to target */}
        <Show when={activeMid()}>
          {r => (
            <>
              <ArcLayer id="lab-mid-arc-a" start={r().pointA} end={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} color={mapTheme().colorA} width={3} dashArray={[4, 4]} />
              <ArcLayer id="lab-mid-arc-b" start={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} end={r().pointB} color={mapTheme().colorB} width={3} dashArray={[4, 4]} />
              <Show when={store.validTargets()[r().matchedTargetIndex ?? 0]}>
                {t => (
                  <ArcLayer id="lab-mid-arc-t" start={{ lat: r().midpoint.lat, lng: r().midpoint.lng }} end={t().coord} color={mapTheme().colorABDerived} width={2} dashArray={[2, 3]} />
                )}
              </Show>
              <MarkerLayer id="lab-mid-a" points={[r().pointA]} color={mapTheme().colorA} size={themed(9, 'highlightSize')} />
              <MarkerLayer id="lab-mid-b" points={[r().pointB]} color={mapTheme().colorB} size={themed(9, 'highlightSize')} />
              <MarkerLayer id="lab-mid-m" points={[{ lat: r().midpoint.lat, lng: r().midpoint.lng }]} color={mapTheme().colorABDerived} size={themed(11, 'highlightSize')} />
            </>
          )}
        </Show>
        {/* Targets are pins — the logo's own pin shape. Destinations read as
            pins; data reads as dots. */}
        <PinLayer
          id="lab-targets"
          points={showTargets() ? targetMarkers() : []}
          color={mapTheme().targetColor}
          height={Math.round(themed(34, 'targetSize'))}
        />
        {/* The deadzones' own marks (their circles, spokes, touched points, markers and pins) stack here,
            last: over the contours, the points, the arcs and the target pins, however the layers arrive
            (a deadzone's touched points are the dataset's own, and its pins are what one picks). Their
            washes stay where the deadzones are written, under the points. */}
        {deadzoneMarks.mark}
      </MapComponent>

      {/* ── Pick-mode banner (top-center) ── */}
      <Show when={pickingTargetId()}>
        <div class="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-accent-red text-white text-xs font-medium px-4 py-2 rounded-full shadow-2xl">
          Click the map to set the {pickingField() === 'lineEnd' ? 'line end' : 'target'}
          <span class="opacity-70"> · Esc to cancel</span>
        </div>
      </Show>

      {/* ══ DESKTOP: one right rail — setup on top, standings below ══ */}
      <Show when={!isMobile()}>
        <div class="absolute right-2 top-2 bottom-14 z-20 w-80 max-w-[calc(100vw-1rem)] flex flex-col gap-2 items-end pointer-events-none">
          <div class="w-full shrink-0 pointer-events-auto">
            {/* The panel stays MOUNTED while collapsed, only hidden: the
                dataset picker lives inside it and loads the setup's dataset
                when it mounts. Unmounting it meant a switched-in setup showed
                no data until you opened the panel. */}
            <Show when={setupCollapsed()}>{setupPill()}</Show>
            <div class={{ hidden: setupCollapsed() }}>{setupPanel('max-h-[62vh]')}</div>
          </div>

          <Show when={hasResults()}>
            <Show
              when={!resultsCollapsed()}
              fallback={
                <button
                  class={`${PANEL} pointer-events-auto flex items-center gap-2 px-3 py-2 text-xs text-text-primary hover:border-white/25 transition-colors`}
                  onClick={() => setResultsCollapsed(false)}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h7" />
                  </svg>
                  <span class={SECTION_LABEL} style={{ color: 'inherit' }}>
                    {anyRosterActive() ? rosterNoun() : isClosest() ? 'Closest' : 'Midpoints'} ·{' '}
                    {anyRosterActive() ? roster.competitors.length : rankedCount()}
                  </span>
                </button>
              }
            >
              <div class={`${PANEL} pointer-events-auto w-full min-h-0 flex flex-col`}>
                <div
                  class="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0 cursor-pointer hover:bg-white/5 transition-colors"
                  title="Collapse"
                  onClick={() => setResultsCollapsed(true)}
                >
                  <span class={SECTION_LABEL}>{standingsTitle()}</span>
                  <Show when={isClosest() && !rosterActive() && pointsA().length > MAX_ROWS}>
                    <span class="text-[10px] text-text-muted">top {MAX_ROWS}</span>
                  </Show>
                  <Show when={!isClosest() && !midRosterActive() && midResults().length >= midTopN()}>
                    <span class="text-[10px] text-text-muted">top {midTopN()}</span>
                  </Show>
                  <div class="ml-auto flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    {exportActions()}
                    <button
                      type="button"
                      class="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
                      title="Share this setup as a link"
                      onClick={openShare}
                    >
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="18" cy="5" r="3" />
                        <circle cx="6" cy="12" r="3" />
                        <circle cx="18" cy="19" r="3" />
                        <path d="M8.6 13.5l6.8 3.9M15.4 6.6L8.6 10.5" />
                      </svg>
                    </button>
                    <svg class="w-3.5 h-3.5 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" onClick={() => setResultsCollapsed(true)}>
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </div>
                <div
                  class="overflow-y-auto flex-1 min-h-0 px-1.5 pt-1.5 pb-3 space-y-0.5"
                  style={{
                    'mask-image': 'linear-gradient(to bottom, black calc(100% - 14px), transparent)',
                    '-webkit-mask-image': 'linear-gradient(to bottom, black calc(100% - 14px), transparent)',
                  }}
                >
                  {resultRows()}
                </div>
              </div>
            </Show>
          </Show>
        </div>

        {/* Bottom strip: inspected point, selection detail, or a setup nudge */}
        <div class="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-2rem)]">
          <Show when={inspected()}>
            {ins => (
              <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  style={{ background: listColor(ins().list) }}
                />
                <Show when={ins().point.description}>
                  <span class="text-text-primary truncate">{ins().point.description}</span>
                </Show>
                <span class={`truncate ${ins().point.description ? 'text-text-muted text-xs' : 'text-text-primary'}`}>
                  <FlagText text={getLocation(ins().point) ?? 'Unknown place'} />
                </span>
                <span class="text-xs text-text-muted font-mono shrink-0">
                  {formatCoordinate(ins().point.lat, ins().point.lng, 4)}
                </span>
                <Show when={listName(ins().list)}>
                  <span class="text-[10px] text-text-muted shrink-0">· {listName(ins().list)}</span>
                </Show>
                <button
                  class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                  onClick={() => void copyCoord(ins().point)}
                >
                  {copied() ? 'Copied!' : 'Copy'}
                </button>
                <button
                  class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                  title="Clear"
                  onClick={() => setInspected(null)}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
          </Show>
          <Show
            when={
              !inspected() &&
              (selectedClosest() ||
                selectedMid() ||
                (rosterActive() && selectedPlacement()) ||
                (midRosterActive() && selectedMidPair()))
            }
            fallback={
              <Show when={!inspected() && !setupComplete()}>
                <div class={`${PANEL} px-4 py-2 text-xs text-text-secondary`}>{nudgeCopy()}</div>
              </Show>
            }
          >
            <Show when={midRosterActive() ? selectedMidPair() : null}>
              {r => (
                <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    style={{ background: selectedMidStanding()?.color ?? '#22c55e' }}
                  />
                  <span class="text-text-primary truncate">{selectedMidStanding()?.competitor.name}</span>
                  <span class="truncate text-text-muted text-xs">
                    <FlagText text={getLocation(r().midpoint) ?? formatCoordinate(r().midpoint.lat, r().midpoint.lng, 4)} />
                  </span>
                  <span class="text-[10px] text-text-muted font-mono shrink-0" title="Pair span A×B">
                    A×B {formatDistance(r().distanceAB)}
                  </span>
                  <span class="text-xs text-text-secondary tabular-nums shrink-0 font-medium">
                    {formatDistance(r().distanceToTarget ?? 0)}
                  </span>
                  <button
                    class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                    onClick={() => void copyCoord({ lat: r().midpoint.lat, lng: r().midpoint.lng })}
                  >
                    {copied() ? 'Copied!' : 'Copy'}
                  </button>
                  <button
                    class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                    title="Clear selection"
                    onClick={() => selectCompetitor(null)}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              )}
            </Show>
            <Show when={rosterActive() ? selectedPlacement() : null}>
              {r => (
                <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                  <span
                    class="w-2 h-2 rounded-full shrink-0"
                    style={{ background: selectedStanding()?.color ?? '#22c55e' }}
                  />
                  <span class="text-text-primary truncate">{selectedStanding()?.competitor.name}</span>
                  <span class="truncate text-text-muted text-xs">
                    <FlagText text={titleOf(r().point) ?? formatCoordinate(r().point.lat, r().point.lng, 4)} />
                  </span>
                  <Show when={r().isInAntipodeZone}>
                    <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-purple/20 text-accent-purple shrink-0">
                      zone
                    </span>
                  </Show>
                  <span class="text-xs text-text-secondary tabular-nums shrink-0 font-medium">
                    {formatDistance(r().distanceToTarget)}
                  </span>
                  <button
                    class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                    onClick={() => void copyCoord(r().point)}
                  >
                    {copied() ? 'Copied!' : 'Copy'}
                  </button>
                  <button
                    class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                    title="Clear selection"
                    onClick={() => selectCompetitor(null)}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              )}
            </Show>
            <Show when={selectedClosest()}>
              {r => (
                <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                  <span class="text-[10px] font-mono font-bold text-accent-green shrink-0">#{selectedIdx()! + 1}</span>
                  <span class="text-text-primary truncate">
                    <FlagText text={titleOf(r().point) ?? 'Unknown place'} />
                  </span>
                  <Show when={r().isInAntipodeZone}>
                    <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-purple/20 text-accent-purple shrink-0">
                      zone
                    </span>
                  </Show>
                  <span class="text-xs text-text-muted font-mono shrink-0">
                    {formatCoordinate(r().point.lat, r().point.lng, 4)}
                  </span>
                  <span class="text-xs text-text-secondary tabular-nums shrink-0 font-medium">
                    {formatDistance(r().distanceToTarget)}
                  </span>
                  <button
                    class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                    onClick={() => void copyCoord(r().point)}
                  >
                    {copied() ? 'Copied!' : 'Copy'}
                  </button>
                  <button
                    class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                    title="Clear selection"
                    onClick={() => setSelectedIdx(null)}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              )}
            </Show>
            <Show when={selectedMid()}>
              {r => (
                <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                  <span class="text-[10px] font-mono font-bold text-accent-green shrink-0">#{selectedIdx()! + 1}</span>
                  <span class="text-text-primary truncate">
                    <FlagText text={getLocation(r().midpoint) ?? 'Unknown place'} />
                  </span>
                  <span class="text-xs text-text-muted font-mono shrink-0">
                    {formatCoordinate(r().midpoint.lat, r().midpoint.lng, 4)}
                  </span>
                  <span class="text-[10px] text-text-muted font-mono shrink-0" title="Pair span A×B">
                    A×B {formatDistance(r().distanceAB)}
                  </span>
                  <span class="text-xs text-text-secondary tabular-nums shrink-0 font-medium">
                    {formatDistance(r().distanceToTarget ?? 0)}
                  </span>
                  <button
                    class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                    onClick={() => void copyCoord(r().midpoint)}
                  >
                    {copied() ? 'Copied!' : 'Copy'}
                  </button>
                  <button
                    class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                    title="Clear selection"
                    onClick={() => setSelectedIdx(null)}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              )}
            </Show>
          </Show>
        </div>
      </Show>

      {/* ══ MOBILE: full-width setup bar on top, standings as a bottom sheet ══ */}
      <Show when={isMobile()}>
        <div class="absolute left-2 right-2 top-14 z-20">
          <Show when={setupCollapsed()}>{setupPill()}</Show>
          <div class={{ hidden: setupCollapsed() }}>{setupPanel('max-h-[60vh]')}</div>
        </div>

        <Show when={hasResults()}>
          <div class="absolute inset-x-0 bottom-0 z-20">
            <div class="bg-bg-secondary/95 backdrop-blur-md border-t border-white/10 rounded-t-2xl shadow-2xl">
              <button class="w-full px-4 pt-2 pb-2" onClick={() => setSheetOpen(o => !o)}>
                <div class="mx-auto w-9 h-1 rounded-full bg-white/20 mb-2" />
                <div class="flex items-center gap-2">
                  <span class={SECTION_LABEL}>
                    {anyRosterActive() ? rosterNoun() : isClosest() ? 'Closest' : 'Midpoints'} ·{' '}
                    {anyRosterActive() ? roster.competitors.length : rankedCount()}
                  </span>
                  <Show when={rosterActive() ? selectedStanding() : null}>
                    {s => (
                      <span class="text-xs text-text-primary truncate">
                        · {s().competitor.name}
                        {s().best ? ` ${formatDistance(s().best!.distanceToTarget)}` : ''}
                      </span>
                    )}
                  </Show>
                  <Show when={midRosterActive() ? selectedMidStanding() : null}>
                    {s => (
                      <span class="text-xs text-text-primary truncate">
                        · {s().competitor.name}
                        {s().best ? ` ${formatDistance(s().best!.distanceToTarget ?? 0)}` : ''}
                      </span>
                    )}
                  </Show>
                  <Show when={selectedIdx() !== null}>
                    <span class="text-xs text-text-primary truncate">
                      · #{selectedIdx()! + 1}{' '}
                      {formatDistance(
                        isClosest()
                          ? selectedClosest()?.distanceToTarget ?? 0
                          : selectedMid()?.distanceToTarget ?? 0
                      )}
                    </span>
                  </Show>
                  <span class="ml-auto" onClick={e => e.stopPropagation()}>{exportActions()}</span>
                  <svg
                    class={`w-3.5 h-3.5 text-text-muted transition-transform ${sheetOpen() ? 'rotate-180' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
                  </svg>
                </div>
              </button>
              <Show when={sheetOpen()}>
                <div class="max-h-[38vh] overflow-y-auto px-1.5 pb-3 space-y-0.5">{resultRows()}</div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={!setupComplete()}>
          <div class="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-1.5rem)]">
            <div class={`${PANEL} px-3 py-2 text-[11px] text-text-secondary text-center`}>{nudgeCopy()}</div>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export default Analysis;
