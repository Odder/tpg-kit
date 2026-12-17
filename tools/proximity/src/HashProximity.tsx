/**
 * /analysis/hash — the hashed TPG (a one-off; unlisted, direct link only).
 *
 * A TPG where your submission goes through the host's hash (its Google Sheet,
 * reproduced exactly in @tpg-kit/hash's sheet.ts) and the HASHED coordinate is
 * what has to land near the target. This is the Proximity page (Analysis.tsx)
 * copied and cut down to Closest: target, a dataset or a roster, standings —
 * ranked by where each point's hash lands, not where the point is.
 *
 * On top, reverse hashing (packages/hash/src/invert.ts — the hash is linear over its
 * bits, so it inverts exactly):
 *   - Perfect spots: the 16 places on Earth whose hash is the closest any
 *     submission can get (a few metres).
 *   - The "Good spots" field: every block of the map coloured by the best
 *     hash any submission inside it gets — exact per block, drawn in workers.
 *     Spots on their own are drawn solid and ringed (a few pixels wide
 *     zoomed out, they'd pass for grain); crowds of them are a see-through wash.
 *   - Best spot on screen / near a right-click: the exact best submission in
 *     that region, as text to paste.
 *   - Hash speed: how fast all that is going (tiles, cells hashed and searched
 *     a second, the searches, the scoring), collapsed to one line.
 *
 * The fudge (@tpg-kit/hash's fudge.ts): the rules let a submission sit up to 2 m from
 * where the photo was taken, ~30 input cells and so ~30 hashes. A photo
 * scores its best one, a right-click shows it, and zoomed in the field and the
 * spots' patches show where a photo has to be taken to reach one.
 *
 * Precision is the whole game: the lowest input digits (~0.4 m of latitude)
 * feed the highest output digits, so this page never rounds a coordinate it
 * hashes, never merges nearby points, and shows how many decimals each
 * submission needs to survive rounding.
 *
 * Kept separate from Proximity on purpose: its own storage (tpg_hash_*), no
 * setups or share links (those round coordinates to 5 decimals), no midpoint.
 */
import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { TargetCard } from '@tpg-kit/widgets';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { AddPointDialog, type AddPointDestination } from './analysis/AddPointDialog';
import { FlagText } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { Map as MapComponent, MapDisplayOptions, LayerIcons, useMapContext, type ClickedPoint, type ContextMenuExtraOption, type CoordinateStat, type TargetLabel, type LayerOption } from '@tpg-kit/map';
import type { LayerSubSetting } from '@tpg-kit/map';
import { MarkerLayer, CircleLayer, ArcLayer, BatchedArcLayer, BatchedCircleLayer, BatchedMarkerLayer, PinLayer, ContourLayer, GeoJsonAreaLayer, type CircleGroup, type MarkerDefinition } from '@tpg-kit/map';
import { AntipodeZoneCircle } from './closest/ClosestMap';
import { generateClosestContours } from '@tpg-kit/geo';
import { mapTheme, defaultMapTheme, getSmallDistanceUnit } from '@tpg-kit/shell/settings';
import { createTargetStore } from '@tpg-kit/widgets';
import { getAntipode } from '@tpg-kit/geo';
import { useLocationCache } from '@tpg-kit/widgets';
import { useIsMobile } from '@tpg-kit/solid';
import { formatCoordinate, googleMapsUrl } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatDistance, convertDistance, getDistanceUnitLabel, distanceFormat } from '@tpg-kit/shell/settings';
import { downloadTSV } from '@tpg-kit/browser';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { Modal } from '@tpg-kit/ui';
import { createPanels } from './analysis/panels';
import { createLabRoster, singleCompetitor, nextColor, enabledMembers, memberTargets, type LabCompetitor, type LabMember } from './analysis/roster';
import { parseCoordinate } from '@tpg-kit/geo';
import { classifyRosterPaste, searchDatasetSources } from '@tpg-kit/import';
import { parseExcelPlayers, matchPlayersToUsers, loadMatchedPlayers, isValidPlayerMatch, parseExcelTeams, matchTeamsToUsers, loadMatchedTeams, isValidTeamMatch, type MatchedPlayerRow, type MatchedTeamRow } from '@tpg-kit/import';
import { fetchPlayers, fetchPlayerData, fetchUserList, fetchUserPoints } from '@tpg-kit/shell/sources';
import { parseCSV, type User } from '@tpg-kit/import';
import { siteApi } from '@tpg-kit/shell/api';
import { accessToken } from '@tpg-kit/shell/auth';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import { loadEditorFiles, type EditorFile } from '@tpg-kit/browser/datasets';
import { loadEditorFilePoints } from '@tpg-kit/shell/sources';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { Coordinate, Point, ClosestPointResult } from '@tpg-kit/geo';
import { hashCoord, sheetOutput, decimalsNeeded, type SheetHash } from '@tpg-kit/hash';
import { cellCoordinates, centralAngle, EARTH_RADIUS_KM, nearestOutputs, preimages } from '@tpg-kit/hash';
import { bestWithin, cellsWithin, zoneRing, type Reach } from '@tpg-kit/hash';
import { spotOf, type Spot } from '@tpg-kit/hash';
import { findBestSpot, findNearSpots, type FieldDetail, type LatLngBox, type NearSpot } from './hash/hash-client';
import { FIELD_LEGEND, FIELD_DECADES } from '@tpg-kit/hash';
import { HashFieldLayer } from './hash/HashFieldLayer';
import { HashSpeedPanel, type ScoringRun } from './hash/HashSpeed';
import { addWork, since, work } from '@tpg-kit/hash';

const MAX_ROWS = 150;

/**
 * One way to submit a point: its coordinate written with `decimals` places
 * (null: exactly as stored). Each is a different number, so a different hash —
 * a photo submittable at 6, 7 or 8 places is up to three tries.
 */
interface Submission {
  text: string;
  decimals: number | null;
  coord: Coordinate;
  hashed: SheetHash;
  /** Fudged: how far this coordinate is from the photo, km (unset: the photo's own). */
  movedKm?: number;
}

interface RankedResult extends ClosestPointResult {
  /** The point's best submission — what's scored. */
  submit: Submission;
  /** Where that submission's hash lands. */
  hashed: SheetHash;
  /** Every submission of the point, with its distance. */
  options: { s: Submission; km: number }[];
  /** The matched target — arc endpoint. */
  nearestPoint: Coordinate;
}

/** The precisions a submission may use: 6–8 places by default, or the coordinate exactly as stored. */
type SubmitPrecision = '6-8' | '6' | '7' | '8' | 'exact';
const PRECISION_DECIMALS: Record<SubmitPrecision, number[]> = { '6-8': [6, 7, 8], '6': [6], '7': [7], '8': [8], exact: [] };
const PRECISION_LABEL: Record<SubmitPrecision, string> = {
  '6-8': '6–8 decimals (best)',
  '6': '6 decimals',
  '7': '7 decimals',
  '8': '8 decimals',
  exact: 'As stored',
};

const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';
const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';
const LINK_CLS =
  'text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors';

/** Spots and their landings: green for "go here", the derived colour for "it lands here". */
const SPOT_COLOR = '#22c55e';

const themed = (base: number, key: 'pointSize' | 'highlightSize' | 'targetSize') =>
  (base * mapTheme()[key]) / defaultMapTheme[key];

/** A coordinate exactly as hashed — the shortest text that reads back as the same double. */
const exactText = (p: Coordinate) => `${String(p.lat)}, ${String(p.lng)}`;
/** Identity of a point down to the last bit: two points a centimetre apart hash apart. */
const exactKey = (p: Coordinate) => `${p.lat},${p.lng}`;

const kmBetween = (a: Coordinate, b: Coordinate) => centralAngle(a.lat, a.lng, b.lat, b.lng) * EARTH_RADIUS_KM;

/** A short distance to a tenth of a metre (or foot): the fudge's scale, where formatDistance rounds to whole ones. */
const formatFine = (km: number) => {
  const u = getSmallDistanceUnit();
  const v = km * u.perKm;
  return `${v < 10 ? Number(v.toFixed(1)) : Math.round(v)} ${u.label}`;
};

/** A coordinate written with the given places (or as stored), as text and as the number it reads back as. */
function writeAt(c: Coordinate, decimals: number | null): { text: string; coord: Coordinate } {
  const lat = decimals === null ? String(c.lat) : c.lat.toFixed(decimals);
  const lng = decimals === null ? String(c.lng) : c.lng.toFixed(decimals);
  return { text: `${lat}, ${lng}`, coord: { lat: parseFloat(lat), lng: parseFloat(lng) } };
}

// Hashing is the same whatever the target: once per point and precision set.
const submissionCache = new WeakMap<Point, Map<string, Submission[]>>();
/**
 * A point's distinct submissions at the allowed precisions, fewest places
 * first. A coordinate stored with 6 places is the same number written at 7
 * or 8, so it is one submission, not three.
 */
function submissionsOf(p: Point, decimals: readonly number[]): Submission[] {
  const key = decimals.join(',');
  let byKey = submissionCache.get(p);
  if (!byKey) {
    byKey = new Map();
    submissionCache.set(p, byKey);
  }
  let list = byKey.get(key);
  if (!list) {
    list = [];
    const seen = new Set<string>();
    for (const d of decimals.length ? [...decimals].sort((x, y) => x - y) : [null]) {
      const w = writeAt(p, d);
      const k = exactKey(w.coord);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push({ text: w.text, decimals: d, coord: w.coord, hashed: hashCoord(w.coord.lat, w.coord.lng) });
    }
    byKey.set(key, list);
  }
  return list;
}

// The cells within the fudge of a point and their hashes don't depend on the target either.
const reachCache = new WeakMap<Point, Map<number, Reach[]>>();
function reachOf(p: Point, fudgeKm: number): Reach[] {
  let byFudge = reachCache.get(p);
  if (!byFudge) {
    byFudge = new Map();
    reachCache.set(p, byFudge);
  }
  let reach = byFudge.get(fudgeKm);
  if (!reach) {
    reach = cellsWithin(p.lat, p.lng, fudgeKm);
    byFudge.set(fudgeKm, reach);
  }
  return reach;
}

/**
 * The best submission within the fudge of a spot (a point, or a clicked
 * place): the coordinate up to `fudgeKm` away, at the allowed places, whose
 * hash lands nearest a target. Null with the fudge off.
 */
function fudgedOf(at: Coordinate, point: Point | null, decimals: readonly number[], fudgeKm: number, targets: readonly Coordinate[]): Submission | null {
  if (!(fudgeKm > 0) || targets.length === 0) return null;
  const reach = point ? reachOf(point, fudgeKm) : cellsWithin(at.lat, at.lng, fudgeKm);
  const best = bestWithin(targets, at.lat, at.lng, fudgeKm, decimals.length ? decimals : [6, 7, 8, 9], reach);
  if (!best) return null;
  return {
    text: `${best.text.lat}, ${best.text.lng}`,
    decimals: best.decimals,
    coord: { lat: parseFloat(best.text.lat), lng: parseFloat(best.text.lng) },
    hashed: best.hashed,
    movedKm: best.movedKm,
  };
}

/**
 * Ways of writing a point that land in the same cell hash the same: one line
 * each, labelled with every place count that gives it ("6 · 7 places").
 */
function groupByLanding<T extends { s: Submission }>(options: readonly T[]): { label: string; first: T; all: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const o of options) {
    const k = exactKey(o.s.hashed);
    const g = groups.get(k);
    if (g) g.push(o);
    else groups.set(k, [o]);
  }
  return [...groups.values()].map(all => ({
    label:
      all[0].s.movedKm !== undefined
        ? `fudged ${formatFine(all[0].s.movedKm)}`
        : all[0].s.decimals === null
          ? 'as stored'
          : `${all.map(o => o.s.decimals).join(' · ')} places`,
    first: all[0],
    all,
  }));
}

/** Hands the page the map instance, and remembers where the camera is. */
function MapBridge(props: { onMap: (m: maplibregl.Map) => void; onCamera: (c: Coordinate) => void }) {
  const { map, isReady } = useMapContext();
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? m : null;
    },
    m => {
      if (!m) return;
      props.onMap(m);
      const save = () => {
        const c = m.getCenter();
        props.onCamera({ lat: c.lat, lng: c.lng });
      };
      save();
      m.on('moveend', save);
      return () => m.off('moveend', save);
    }
  );
  return null;
}

/** The map's view as lat/lng boxes inside ±180° (two when it crosses the antimeridian). */
function viewRegions(m: maplibregl.Map, shrink = 1, around?: Coordinate): LatLngBox[] {
  const b = m.getBounds();
  let west = b.getWest();
  let east = b.getEast();
  let south = Math.max(-90, b.getSouth());
  let north = Math.min(90, b.getNorth());
  if (around && shrink < 1) {
    const hw = ((east - west) * shrink) / 2;
    const hh = ((north - south) * shrink) / 2;
    west = around.lng - hw;
    east = around.lng + hw;
    south = Math.max(-90, around.lat - hh);
    north = Math.min(90, around.lat + hh);
  }
  if (east - west >= 360) return [{ latMin: south, latMax: north, lngMin: -180, lngMax: 180 }];
  const shift = Math.floor((west + 180) / 360) * 360;
  const w = west - shift;
  const e = east - shift;
  if (e <= 180) return [{ latMin: south, latMax: north, lngMin: w, lngMax: e }];
  return [
    { latMin: south, latMax: north, lngMin: w, lngMax: 180 },
    { latMin: south, latMax: north, lngMin: -180, lngMax: e - 360 },
  ];
}

export function HashProximity() {
  usePageTitle('Hashed TPG', installedSite().name);
  const PICK_A = 'hash_dataset';
  const store = createTargetStore('tpg_hash', localStorage);
  const roster = createLabRoster('tpg_hash_roster');
  onSettled(() => {
    store.loadTargets();
    void roster.load();
  });

  // Escape disarms pick mode; P types a point in.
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
  const [mapRef, setMapRef] = createSignal<maplibregl.Map | null>(null);
  const [camera, setCamera] = createSignal<Coordinate>({ lat: 20, lng: 0 });

  // ── setup state ──
  const [pickingTargetId, setPickingTargetId] = createSignal<string | null>(null);
  const [pickingField, setPickingField] = createSignal<'coord' | 'lineEnd' | null>(null);
  const [rawPointsA, setRawPointsA] = createSignal<Point[]>([]);
  const [datasetNameA, setDatasetNameA] = createSignal('');

  // ── ignored points — persisted, scoped by dataset / roster member ──
  const IGNORED_KEY = 'tpg_hash_ignored';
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
  const soloCompetitor = () => (roster.competitors.length === 1 ? roster.competitors[0] : null);
  const selectionScope = (fallbackName: string) => {
    try {
      const s = JSON.parse(localStorage.getItem(`tpg_selection_${PICK_A}`) ?? 'null');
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
    rawPointsA();
    return selectionScope(datasetNameA());
  });
  const ignoredSetA = createMemo(() => new Set(ignoredMap()[scopeA()] ?? []));
  const rosterScope = (memberId: string) => `roster:${memberId}`;
  const memberPoints = (m: LabMember): Point[] => {
    const ig = ignoredMap()[rosterScope(m.id)];
    if (!ig?.length) return m.points;
    const set = new Set(ig);
    return m.points.filter(pt => !set.has(exactKey(pt)));
  };
  const competitorPoints = (c: LabCompetitor): Point[] => enabledMembers(c).flatMap(m => memberPoints(m));
  const memberOwningCoord = (c: LabCompetitor, pt: Coordinate): LabMember | undefined => {
    const key = exactKey(pt);
    return c.members.find(m => m.points.some(p => exactKey(p) === key));
  };
  const rosterIgnoredPoints = createMemo<{ point: Point; compId: string; memberId: string }[]>(() => {
    const out: { point: Point; compId: string; memberId: string }[] = [];
    for (const c of roster.competitors) {
      for (const m of c.members) {
        if (!m.enabled) continue;
        const ig = ignoredMap()[rosterScope(m.id)];
        if (!ig?.length) continue;
        const set = new Set(ig);
        for (const pt of m.points) if (set.has(exactKey(pt))) out.push({ point: pt, compId: c.id, memberId: m.id });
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
  const [menuMemberId, setMenuMemberId] = createSignal<string | null>(null);
  const ignoreScopeForPoint = (pt: Coordinate) => {
    const mid = menuMemberId();
    if (mid !== null) return rosterScope(mid);
    const solo = soloCompetitor();
    if (solo) {
      const m = memberOwningCoord(solo, pt);
      if (m) return rosterScope(m.id);
    }
    return scopeA();
  };
  const ignorePoint = (pt: Coordinate) => setIgnoredKey(ignoreScopeForPoint(pt), exactKey(pt), true);
  const unignorePoint = (pt: Coordinate) => setIgnoredKey(ignoreScopeForPoint(pt), exactKey(pt), false);
  function clearIgnored() {
    setIgnoredMap(m => {
      const next = { ...m };
      if (roster.competitors.length > 0) {
        for (const c of roster.competitors) for (const mem of c.members) delete next[rosterScope(mem.id)];
      } else {
        delete next[scopeA()];
      }
      try {
        localStorage.setItem(IGNORED_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  const pointsA = createMemo(() => {
    const solo = soloCompetitor();
    if (solo) return competitorPoints(solo);
    const ig = ignoredSetA();
    return ig.size ? rawPointsA().filter(p => !ig.has(exactKey(p))) : rawPointsA();
  });
  const ignoredPointsA = createMemo(() => {
    if (soloCompetitor()) return [];
    const ig = ignoredSetA();
    return ig.size ? rawPointsA().filter(p => ig.has(exactKey(p))) : [];
  });
  const ignoredVisibleCount = () =>
    roster.competitors.length > 0 ? rosterIgnoredPoints().length : ignoredPointsA().length;

  // ── display options — persisted ──
  const DISPLAY_KEY = 'tpg_hash_display';
  const stored = (() => {
    try {
      return JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? '{}');
    } catch {
      return {} as Record<string, unknown>;
    }
  })();
  const [showPoints, setShowPoints] = createSignal<boolean>(stored.points ?? true);
  const [showHashed, setShowHashed] = createSignal<boolean>(stored.hashed ?? true);
  const [showTopArcs, setShowTopArcs] = createSignal<boolean>(stored.arcs ?? true);
  const [showAllPaths, setShowAllPaths] = createSignal<boolean>(stored.allPaths ?? false);
  const [showTargets, setShowTargets] = createSignal<boolean>(stored.targets ?? true);
  const [showIgnoredPts, setShowIgnoredPts] = createSignal<boolean>(stored.showIgnored ?? true);
  const [showRings, setShowRings] = createSignal<boolean>(stored.rings ?? false);
  const [ringsMode, setRingsMode] = createSignal<'auto' | 'manual'>(stored.ringsMode === 'manual' ? 'manual' : 'auto');
  const [ringsManualDist, setRingsManualDist] = createSignal<number>(stored.ringsDist ?? 500);
  const [showZone, setShowZone] = createSignal<boolean>(stored.antipodeZone ?? false);
  const [antipodeRadius, setAntipodeRadius] = createSignal<number>(stored.antipodeRadius ?? 5);
  // The game's rule: a hash landing within this of the target scores the
  // maximum. Everything "good" on the page is measured against it.
  const [maxKm, setMaxKm] = createSignal<number>(typeof stored.maxKm === 'number' && stored.maxKm > 0 ? stored.maxKm : 0.1);
  // The rules' fudge: a submission may sit this far from where the photo was
  // taken (0: off). Every cell that reaches is another hash to try.
  const [fudgeKm, setFudgeKm] = createSignal<number>(typeof stored.fudgeKm === 'number' && stored.fudgeKm >= 0 ? stored.fudgeKm : 0.002);
  const [showNear, setShowNear] = createSignal<boolean>(stored.near ?? true);
  const [precision, setPrecision] = createSignal<SubmitPrecision>(
    typeof stored.precision === 'string' && stored.precision in PRECISION_DECIMALS ? (stored.precision as SubmitPrecision) : '6-8'
  );
  const allowedDecimals = createMemo(() => PRECISION_DECIMALS[precision()]);
  const [showField, setShowField] = createSignal<boolean>(stored.field ?? true);
  const [fieldMode, setFieldMode] = createSignal<'max' | 'leader' | 'manual'>(
    stored.fieldMode === 'manual' || stored.fieldMode === 'leader' ? stored.fieldMode : 'max'
  );
  const [fieldManualKm, setFieldManualKm] = createSignal<number>(stored.fieldKm ?? 100);
  const [fieldDetail, setFieldDetail] = createSignal<FieldDetail>(
    stored.fieldDetail === 6 || stored.fieldDetail === 8 ? stored.fieldDetail : 7
  );
  // 25% keeps the basemap readable under a busy field; 45 was the old default, so a stored 45 is just that
  const [fieldOpacity, setFieldOpacity] = createSignal<number>(
    typeof stored.fieldOpacity === 'number' && stored.fieldOpacity !== 45 ? stored.fieldOpacity : 25
  );
  const [showPerfect, setShowPerfect] = createSignal<boolean>(stored.perfect ?? true);
  const [speedOpen, setSpeedOpen] = createSignal<boolean>(stored.speedOpen ?? false);
  createEffect(
    () =>
        JSON.stringify({
          points: showPoints(),
          hashed: showHashed(),
          arcs: showTopArcs(),
          allPaths: showAllPaths(),
          targets: showTargets(),
          showIgnored: showIgnoredPts(),
          rings: showRings(),
          ringsMode: ringsMode(),
          ringsDist: ringsManualDist(),
          antipodeZone: showZone(),
          antipodeRadius: antipodeRadius(),
          maxKm: maxKm(),
          fudgeKm: fudgeKm(),
          near: showNear(),
          precision: precision(),
          field: showField(),
          fieldMode: fieldMode(),
          fieldKm: fieldManualKm(),
          fieldDetail: fieldDetail(),
          fieldOpacity: fieldOpacity(),
          perfect: showPerfect(),
          speedOpen: speedOpen(),
        }),
    display => {
      try {
        localStorage.setItem(DISPLAY_KEY, display);
      } catch {}
    }
  );

  // Antipode of the FIRST target — the instant-win zone, judged on the hash.
  const antipode = createMemo(() => {
    const t = store.validTargets();
    return t.length > 0 ? getAntipode(t[0].coord) : null;
  });

  // ── ranking: by where each point's best submission's HASH lands ──
  // The speed readout's "Scoring": the standings' rankings that run together (the dataset, each player) are one batch.
  let scoring: ScoringRun | null = null;
  function scorePoints(points: Point[]): RankedResult[] {
    const before = { ...work };
    const t0 = performance.now();
    const ranked = rankPoints(points);
    const end = performance.now();
    if (ranked.length > 0) {
      if (scoring && t0 - scoring.end < 50) {
        scoring.photos += ranked.length;
        scoring.ms += end - t0;
        addWork(scoring.work, since(before));
        scoring.end = end;
      } else {
        scoring = { photos: ranked.length, ms: end - t0, work: since(before), end };
      }
    }
    return ranked;
  }
  function rankPoints(points: Point[]): RankedResult[] {
    const targets = store.validTargets();
    if (targets.length === 0 || points.length === 0) return [];
    const anti = antipode();
    const zoneKm = antipodeRadius();
    const decimals = allowedDecimals();
    const fudge = fudgeKm();
    const targetCoords = targets.map(t => t.coord);
    const nearestTarget = (h: Coordinate) => {
      let km = Infinity;
      let ti = 0;
      targets.forEach((t, i) => {
        const d = kmBetween(h, t.coord);
        if (d < km) {
          km = d;
          ti = i;
        }
      });
      return { km, ti };
    };
    const seen = new Set<string>();
    const ranked: RankedResult[] = [];
    for (const point of points) {
      // the same coordinate twice is the same submission
      const key = exactKey(point);
      if (seen.has(key)) continue;
      seen.add(key);
      let best: RankedResult | null = null;
      const options: { s: Submission; km: number }[] = [];
      const plain = submissionsOf(point, decimals);
      // the fudge: a coordinate up to `fudge` from the photo, when it lands nearer than the photo's own
      const moved = fudgedOf(point, point, decimals, fudge, targetCoords);
      const plainKm = Math.min(...plain.map(s => nearestTarget(s.hashed).km));
      for (const s of moved && nearestTarget(moved.hashed).km < plainKm ? [...plain, moved] : plain) {
        const { km, ti } = nearestTarget(s.hashed);
        options.push({ s, km });
        const distanceToAntipode = anti ? kmBetween(s.hashed, anti) : Infinity;
        const inZone = anti ? distanceToAntipode <= zoneKm : false;
        // the zone beats any distance; otherwise nearer wins, fewer places on a tie
        if (!best || (inZone && !best.isInAntipodeZone) || (inZone === best.isInAntipodeZone && km < best.distanceToTarget)) {
          best = {
            point,
            submit: s,
            hashed: s.hashed,
            options,
            distanceToTarget: km,
            distanceToAntipode,
            isInAntipodeZone: inZone,
            matchedTargetIndex: ti,
            nearestPoint: targets[ti].coord,
          };
        }
      }
      if (best) ranked.push(best);
    }
    ranked.sort((a, b) => {
      if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
      if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
      return a.distanceToTarget - b.distanceToTarget;
    });
    return ranked;
  }

  const rosterActive = () => roster.competitors.length >= 2;
  const rosterNoun = () => {
    const teams = roster.competitors.some(c => c.members.length > 1);
    const players = roster.competitors.some(c => c.members.length === 1);
    if (teams && players) return 'Roster';
    return teams ? 'Teams' : 'Players';
  };
  const rosterBreakdown = () => {
    const teams = roster.competitors.filter(c => c.members.length > 1).length;
    const players = roster.competitors.length - teams;
    if (teams > 0 && players > 0)
      return `${teams} team${teams === 1 ? '' : 's'} · ${players} player${players === 1 ? '' : 's'}`;
    return `${roster.competitors.length} ${rosterNoun().toLowerCase()}`;
  };

  type Tagged = RankedResult & { member?: LabMember };
  interface CompetitorStanding {
    competitor: LabCompetitor;
    color: string;
    results: Tagged[];
    best: Tagged | null;
  }
  const PLACEMENTS_PER_PLAYER = 10;

  function rankCompetitor(c: LabCompetitor): Tagged[] {
    const owner = new Map<Point, LabMember>();
    const pts: Point[] = [];
    for (const m of enabledMembers(c)) {
      for (const pt of memberPoints(m)) {
        owner.set(pt, m);
        pts.push(pt);
      }
    }
    return scorePoints(pts).map(r => ({ ...r, member: owner.get(r.point) }));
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

  /** The whole dataset ranked — the map shows where every point's best submission lands. */
  const allClosest = createMemo<Tagged[]>(() => {
    if (rosterActive()) return [];
    const solo = soloCompetitor();
    if (solo) return rankCompetitor(solo);
    return scorePoints(pointsA());
  });
  const closestResults = createMemo<Tagged[]>(() => allClosest().slice(0, MAX_ROWS));

  const rankedCount = () =>
    rosterActive() ? competitorStandings().filter(s => s.best).length : closestResults().length;
  const hasResults = () => rankedCount() > 0;
  /** The best hashed distance on the board — what "beat #1" means. */
  const leaderKm = () =>
    rosterActive() ? competitorStandings()[0]?.best?.distanceToTarget : closestResults()[0]?.distanceToTarget;

  // A coordinate as plain data: what an effect's compute hands its apply, which must not read a store.
  const plain = (c: Coordinate): Coordinate => ({ lat: c.lat, lng: c.lng });
  createEffect(
    (): Coordinate[] =>
      (rosterActive() ? competitorStandings().flatMap(s => (s.best ? [s.best] : [])) : closestResults().slice(0, 30)).flatMap(r => [
        plain(r.point),
        plain(r.hashed),
      ]),
    coords => {
      if (coords.length) prefetchLocations(coords);
    }
  );

  // The ranking by its content, not its identity.
  const resultsSig = createMemo(() =>
    rosterActive()
      ? 'r|' + competitorStandings().map(s => `${s.competitor.id},${s.best?.distanceToTarget.toFixed(4) ?? 'x'}`).join('|')
      : 'c|' + closestResults().map(r => `${exactKey(r.point)},${r.distanceToTarget.toFixed(4)}`).join('|')
  );
  /** Selection state: cleared when the ranking meaningfully changes, and written by the handlers. */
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
    return targets === was.targets ? was : { to: { center: coords[0], zoom: 3 }, targets };
  });
  const flyTo = () => flight().to;
  const setFlyTo = (to: { center: Coordinate; zoom: number } | null) => setFlight(f => ({ to, targets: f.targets }));
  const [flyBounds, setFlyBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  const boundsOf = (coords: Coordinate[]): [Coordinate, Coordinate] => {
    const lats = coords.map(c => c.lat);
    const lngs = coords.map(c => c.lng);
    return [
      { lat: Math.min(...lats), lng: Math.min(...lngs) },
      { lat: Math.max(...lats), lng: Math.max(...lngs) },
    ];
  };
  const activeIdx = () => hoverIdx() ?? selectedIdx();
  const activeClosest = () => (activeIdx() !== null ? closestResults()[activeIdx()!] : undefined);

  const rowEls = new Map<number, HTMLElement>();

  /** Frame a submission's story: where it is, where it lands, the target. */
  function frame(r: RankedResult) {
    setFlyTo(null);
    setFlyBounds(boundsOf([r.point, r.hashed, r.nearestPoint]));
    prefetchLocations([r.point, r.hashed]);
  }

  function pickFromList(i: number) {
    const next = selectedIdx() === i ? null : i;
    setSelectedIdx(next);
    if (next !== null) frame(closestResults()[next]);
  }

  function selectRow(i: number) {
    setSelectedIdx(i);
    setResultsCollapsed(false);
    setSheetOpen(true);
    queueMicrotask(() => rowEls.get(i)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  /** A click on a dot — the point itself or where it lands — selects its row. */
  function pickFromMap(point: Point, by: 'raw' | 'hashed') {
    if (pickingTargetId()) {
      handleMapClick(point);
      return;
    }
    if (pickJustCompleted) return;
    const i = closestResults().findIndex(r =>
      by === 'raw' ? exactKey(r.point) === exactKey(point) : r.hashed.lat === point.lat && r.hashed.lng === point.lng
    );
    if (i >= 0) selectRow(i);
  }

  // ── competitor selection ──
  // A competitor that's gone from the standings drops the selection; a reshuffle keeps it.
  const [selComp, setSelComp] = createSignal<string | null>(selected => {
    resultsSig();
    if (selected == null) return null;
    return competitorStandings().some(s => s.competitor.id === selected) ? selected : null;
  });
  const [selPlace, setSelPlace] = perRanking<number>();
  const [hoverComp, setHoverComp] = createSignal<string | null>(null);
  const compRowEls = new Map<string, HTMLElement>();

  const selectedStanding = () =>
    selComp() !== null ? competitorStandings().find(s => s.competitor.id === selComp()) : undefined;
  const selectedPlacement = () => {
    const s = selectedStanding();
    if (!s) return null;
    const i = selPlace();
    return (i !== null ? s.results[i] : s.best) ?? null;
  };

  function selectCompetitor(id: string | null, opts: { fly?: boolean; placement?: number | null } = {}) {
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
      const best = competitorStandings().find(x => x.competitor.id === id)?.best;
      if (best) frame(best);
    }
    queueMicrotask(() => compRowEls.get(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  let pickJustCompleted = false;

  function handleMapClick(coord: Coordinate) {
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
    setSelectedIdx(null);
    setSelComp(null);
    setSelPlace(null);
  }

  // ── contours: where a hash has to land to score D (iso-distance around the target) ──
  const ringsDist = createMemo<number | null>(() => {
    if (!showRings()) return null;
    if (ringsMode() === 'manual') return ringsManualDist() > 0 ? ringsManualDist() : null;
    const top = leaderKm();
    return top && top > 0 ? top : null;
  });
  const ringsData = createMemo<GeoJSON.FeatureCollection | null>(() => {
    const dist = ringsDist();
    if (dist == null) return null;
    const targets = store.validTargets();
    if (targets.length === 0) return null;
    return generateClosestContours(targets, 'point', dist, store.circleRadius(), undefined, distanceFormat());
  });

  // ── reverse hashing ──

  /** The best any submission can do: the output nearest a target, and every spot that hashes there. */
  const perfect = createMemo<{ km: number; hashed: SheetHash; spots: Spot[] } | null>(() => {
    const targets = store.validTargets().map(t => t.coord);
    if (targets.length === 0) return null;
    let best: ReturnType<typeof nearestOutputs>[number] | null = null;
    for (const t of targets) {
      const [o] = nearestOutputs(t, 1);
      if (o && (!best || o.km < best.km)) best = o;
    }
    if (!best) return null;
    const spots: Spot[] = [];
    for (const c of preimages(best.p, best.q)) {
      for (const side of [1, -1] as const) spots.push(spotOf(targets, c.a, c.b, side));
    }
    return { km: best.km, hashed: best.hashed, spots };
  });
  /** Perfect spots nearest the camera first — the one you might actually reach. */
  const perfectByCamera = createMemo(() => {
    const p = perfect();
    if (!p) return [];
    const c = camera();
    return [...p.spots].sort((x, y) => kmBetween(c, x.cell) - kmBetween(c, y.cell));
  });

  // The field: everywhere coloured by the best hash it hides, up to a limit —
  // by default the max-points radius, so a lit block hides a max-points spot.
  const fieldLimitKm = createMemo(() => {
    if (fieldMode() === 'manual') return Math.max(0.001, fieldManualKm());
    if (fieldMode() === 'max') return maxKm();
    const top = leaderKm();
    return top && top > 0 ? Math.max(0.001, Math.min(20000, top)) : maxKm();
  });
  const fieldTargets = createMemo(() => store.validTargets().map(t => ({ lat: t.coord.lat, lng: t.coord.lng })));
  const isMax = (km: number) => km <= maxKm();

  /**
   * The spot in focus: the best on screen, the best near a right-click, the
   * nearest max-points spot to a click or to one of your photos.
   */
  type Found = Spot & { where: 'screen' | 'near' | 'from' | 'photo'; from?: Point; fromKm?: number };
  // A new target makes an old find meaningless: it starts over with the targets.
  const [found, setFound] = createSignal<Found | null>(() => {
    fieldTargets();
    return null;
  });
  const [searching, setSearching] = createSignal(false);
  const [searchNote, setSearchNote] = createSignal<string | null>(null);
  function focusSpot(f: Found, fly = true) {
    setFound(f);
    setReverseOpen(true);
    prefetchLocations([f.cell, f.hashed, ...(f.from ? [f.from] : [])]);
    if (!fly) return;
    if (f.from) {
      setFlyTo(null);
      setFlyBounds(boundsOf([f.from, f.cell]));
    } else {
      setFlyBounds(null);
      setFlyTo({ center: f.cell, zoom: 17 });
    }
  }

  /** The nearest cell to `from` whose hash scores the maximum. */
  async function nearestMaxFrom(from: Point, where: 'from' | 'photo') {
    const targets = fieldTargets();
    if (targets.length === 0) return;
    setSearching(true);
    setSearchNote(null);
    try {
      const { spots } = await findNearSpots(targets, maxKm(), [from], 1, fudgeKm());
      if (!spots[0]) {
        setSearchNote('No max-points spot found nearby.');
        return;
      }
      focusSpot({ ...spots[0], where, from, fromKm: spots[0].fromKm });
    } catch (e) {
      console.warn('[hash] nearest spot search failed:', e);
      setSearchNote('The search failed — see the console.');
    } finally {
      setSearching(false);
    }
  }

  // ── max-points spots near your photos: the whole point of the game ──
  /** The photos to search around: the dataset, the selected player, or everyone. */
  const photoSources = createMemo<{ point: Point; owner?: string }[]>(() => {
    if (rosterActive()) {
      const sel = selectedStanding();
      const comps = sel ? [sel.competitor] : roster.competitors;
      return comps.flatMap(c => competitorPoints(c).map(point => ({ point, owner: c.name })));
    }
    return pointsA().map(point => ({ point }));
  });
  const NEAR_COUNT = 10;
  // The search waits on a timer (a debounce) and a worker, both outside Solid: an effect starts them,
  // and only their answer is written. What shows meanwhile is read off the question itself, in the
  // flush it changes: the last spots stay listed (with the busy mark) while the next are searched for,
  // none are once there's no target or no photo, and a new search starts without the last one's note.
  const nearQuery = createMemo(() => ({ targets: fieldTargets(), photos: photoSources(), win: maxKm(), fudge: fudgeKm() }));
  const nearIdle = () => nearQuery().targets.length === 0 || nearQuery().photos.length === 0;
  const [nearSpots, setNearSpots] = createSignal<(NearSpot & { photoPoint: Point; owner?: string })[]>((last = []) =>
    nearIdle() && last.length > 0 ? [] : last
  );
  const [nearNote, setNearNote] = createSignal<string | null>(() => {
    nearQuery();
    return null;
  });
  // The question the search last answered (or failed on): busy until that is the one asked.
  const [nearAnswered, setNearAnswered] = createSignal<unknown>(null);
  const nearBusy = () => !nearIdle() && nearAnswered() !== nearQuery();
  let nearRun = 0;
  createEffect(nearQuery, query => {
    const run = ++nearRun;
    const { targets, photos, win, fudge } = query;
    if (targets.length === 0 || photos.length === 0) return;
    const nearTimer = setTimeout(() => {
      findNearSpots(targets, win, photos.map(p => p.point), NEAR_COUNT, fudge)
        .then(res => {
          if (run !== nearRun) return;
          const spots = res.spots.map(s => ({ ...s, photoPoint: photos[s.photo].point, owner: photos[s.photo].owner }));
          setNearSpots(spots);
          if (res.exhausted) setNearNote('Stopped searching early — these are the nearest found so far.');
          prefetchLocations(spots.slice(0, 5).flatMap(s => [s.cell, s.photoPoint]));
        })
        .catch(e => {
          if (run !== nearRun) return;
          console.warn('[hash] near-photo search failed:', e);
          setNearNote('The search failed — see the console.');
        })
        .finally(() => {
          if (run === nearRun) setNearAnswered(query);
        });
    }, 250);
    return () => clearTimeout(nearTimer);
  });
  const focusNear = (s: NearSpot & { photoPoint: Point }) =>
    focusSpot({ ...s, where: 'photo', from: s.photoPoint, fromKm: s.fromKm });

  async function searchSpot(where: 'screen' | 'near', around?: Coordinate) {
    const m = mapRef();
    const targets = fieldTargets();
    if (!m || targets.length === 0) return;
    setSearching(true);
    setSearchNote(null);
    try {
      const spot = await findBestSpot(targets, viewRegions(m, where === 'near' ? 0.25 : 1, around));
      if (!spot) {
        setSearchNote('No spot found — try a smaller area.');
        return;
      }
      focusSpot({ ...spot, where }, false);
    } catch (e) {
      console.warn('[hash] spot search failed:', e);
      setSearchNote('The search failed — see the console.');
    } finally {
      setSearching(false);
    }
  }
  /**
   * Where to stand, zoomed in: every spot on show as its cell, and the cell
   * grown by the fudge — anywhere in that patch a photo can be fudged onto it.
   */
  const spotPatches = createMemo(() => {
    const spots: Spot[] = [];
    const f = found();
    if (f) spots.push(f);
    if (showNear()) spots.push(...nearSpots());
    if (showPerfect()) spots.push(...(perfect()?.spots ?? []));
    const shapes = (fudge: number): GeoJSON.FeatureCollection => ({
      type: 'FeatureCollection',
      features: spots.map(s => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [zoneRing(s.cell, fudge)] } })),
    });
    return { cells: spots.length ? shapes(0) : null, patches: spots.length && fudgeKm() > 0 ? shapes(fudgeKm()) : null };
  });

  // ── hash check: any coordinate, as the sheet would hash it ──
  const [checkText, setCheckText] = createSignal('');
  const checked = createMemo(() => {
    const c = parseCoordinate(checkText());
    if (!c) return null;
    const hashed = hashCoord(c.lat, c.lng);
    const targets = store.validTargets();
    const km = targets.length ? Math.min(...targets.map(t => kmBetween(hashed, t.coord))) : null;
    const moved = fudgedOf(c, null, allowedDecimals(), fudgeKm(), targets.map(t => t.coord));
    const movedKm = moved ? Math.min(...targets.map(t => kmBetween(moved.hashed, t.coord))) : null;
    // the fudge is only news when it beats the coordinate as typed
    const fudged = moved && movedKm !== null && km !== null && movedKm < km ? { s: moved, km: movedKm } : null;
    return { coord: c, hashed, km, decimals: decimalsNeeded(c.lat, c.lng), fudged };
  });

  // ── roster building: one smart input, many sources ──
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
        .catch(e => console.warn('[hash] community list failed:', e));
    }
    if (!rosterUsers().length && !rosterUsersLoading()) {
      setRosterUsersLoading(true);
      void fetchPlayers()
        .then(setRosterUsers)
        .catch(e => console.warn('[hash] players list failed:', e))
        .finally(() => setRosterUsersLoading(false));
    }
  }

  const [rosterRaw, setRosterRaw] = createSignal('');

  // What the paste is (@tpg-kit/import's classifyRosterPaste): a Discord thread, else
  // a name list, else a query. This page's two-column step (teams) goes between the first two.
  const paste = createMemo(() => classifyRosterPaste(rosterRaw()));

  // Discord thread paste — every submission becomes a player: a host can
  // score a whole round by pasting its thread.
  const threadSubs = createMemo(() => {
    const p = paste();
    return p.kind === 'thread' ? p.submissions : [];
  });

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
        console.warn('[hash] team matching failed:', e);
        setTeamMatches([]);
      } finally {
        setTeamsMatched(rows);
      }
    }, 300);
    return () => clearTimeout(teamMatchTimer);
  });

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
        console.warn('[hash] name matching failed:', e);
        setNameMatches([]);
      } finally {
        setNamesMatched(query);
      }
    }, 300);
    return () => clearTimeout(matchTimer);
  });

  // The loaded solo dataset joins the roster as player #1 when players are added.
  // Returns the colours taken once it has joined: the roster shows the new player only at
  // Solid's next flush, and the players added after it in the same click need its colour now.
  function absorbSoloDataset(): string[] {
    const taken = takenColors();
    if (roster.competitors.length !== 0 || rawPointsA().length === 0) return taken;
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
    const comp = roster.addSingle({ name: user.name || user.username, source: 'user', discordId: user.discord_id, points: [] });
    const memberId = comp.members[0].id;
    markLoading(comp.id, true);
    void fetchPlayerData(user.discord_id)
      .then(data => roster.updateMember(comp.id, memberId, { points: data.points }))
      .catch(e => console.warn('[hash] player points failed:', e))
      .finally(() => markLoading(comp.id, false));
  }

  function addFromCommunitySearch(entry: CommunityCsvListEntry) {
    absorbSoloDataset();
    const comp = roster.addSingle({ name: entry.display_name, source: 'community', communityId: entry.discord_id, points: [] });
    const memberId = comp.members[0].id;
    markLoading(comp.id, true);
    void siteApi().community
      .getCsv(entry.discord_id, accessToken())
      .then(csv => {
        // every point as written: no merging of near neighbours here
        if (csv) roster.updateMember(comp.id, memberId, { points: parseCSV(csv) });
      })
      .catch(e => console.warn('[hash] community CSV failed:', e))
      .finally(() => markLoading(comp.id, false));
  }

  async function addFromFileSearch(file: EditorFile) {
    const points = await loadEditorFilePoints(file.id);
    if (!points) return;
    absorbSoloDataset();
    roster.addSingle({ name: file.name, source: 'csv', points });
  }

  const takenColors = () => roster.competitors.map(c => c.color);

  const rosterRows = (raw: string): SmartInputRow[] => {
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
          run: () => roster.replaceAll(playersFromThread([])),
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
          run: () => void teamsFromMatches([]).then(list => roster.replaceAll(list)),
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
          run: () => void playersFromNameMatches([]).then(list => roster.replaceAll(list)),
        },
      ];
    }
    const q = raw.trim();
    if (!q) return [];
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
    if (!raw.trim()) return 'Search a player, or paste a round’s thread to score every submission.';
    if (!raw.includes('\n')) {
      const q = raw.trim();
      // A hit in any source (searchDatasetSources).
      const any = searchDatasetSources(q, { players: rosterUsers(), community: rosterCommunity(), files: rosterFiles() }).length > 0;
      if (!any) return `No matches for “${q}” — import trackers first, or paste a thread.`;
    }
    return null;
  };

  // ── roster on the map: the points (dim) and where they land (bright) ──
  /** Where a set of points lands: each one's best submission once ranked, its first before there's a target. */
  const landings = (points: Point[], ranked: RankedResult[] | undefined): Point[] =>
    ranked?.length ? ranked.map(r => r.hashed as Point) : points.map(p => submissionsOf(p, allowedDecimals())[0].hashed as Point);
  const rosterGroups = (hashed: boolean) => {
    const active = hoverComp() ?? selComp();
    return roster.competitors.map(c => ({
      id: c.id,
      points: hashed
        ? landings(competitorPoints(c), competitorStandings().find(s => s.competitor.id === c.id)?.results)
        : competitorPoints(c),
      color: c.color,
      opacity: active === null ? (hashed ? 0.75 : 0.3) : active === c.id ? 0.9 : 0.1,
    }));
  };
  const rosterRawGroups = createMemo<CircleGroup[]>(() => (rosterActive() && showPoints() ? rosterGroups(false) : []));
  const rosterHashedGroups = createMemo<CircleGroup[]>(() => (rosterActive() && showHashed() ? rosterGroups(true) : []));

  const bestMarkers = createMemo<MarkerDefinition[]>(() => {
    if (!rosterActive()) return [];
    const active = hoverComp() ?? selComp();
    return competitorStandings()
      .filter(s => s.best)
      .map(s => ({
        id: s.competitor.id,
        point: s.best!.hashed,
        color: s.color,
        size: themed(active === s.competitor.id ? 11 : 8, 'highlightSize'),
        opacity: active === null || active === s.competitor.id ? 1 : 0.35,
      }));
  });

  const hoverArc = createMemo(() => {
    const id = hoverComp();
    if (id === null || id === selComp()) return null;
    const s = competitorStandings().find(x => x.competitor.id === id);
    return s?.best ? { start: s.best.hashed, end: s.best.nearestPoint, color: s.color } : null;
  });

  const standingRank = (id: string) => {
    const i = competitorStandings().findIndex(s => s.competitor.id === id);
    return i >= 0 ? i + 1 : undefined;
  };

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

  function placementOf(playerId: string, point: Coordinate, by: 'raw' | 'hashed'): number | null {
    const s = competitorStandings().find(x => x.competitor.id === playerId);
    if (!s) return null;
    const i = s.results.findIndex(r =>
      by === 'raw' ? exactKey(r.point) === exactKey(point) : r.hashed.lat === point.lat && r.hashed.lng === point.lng
    );
    return i >= 0 ? i : null;
  }

  function handleRosterPointClick(point: Point, groupId: string, by: 'raw' | 'hashed') {
    if (pickingTargetId()) {
      handleMapClick(point);
      return;
    }
    selectCompetitorFromMap(groupId, placementOf(groupId, point, by));
  }

  function handleRosterPointMenu(point: Point, groupId: string, ignoredMemberId?: string) {
    const comp = roster.competitors.find(c => c.id === groupId);
    if (!comp) return;
    const ignored = ignoredMemberId !== undefined;
    const member = ignored ? comp.members.find(m => m.id === ignoredMemberId) : memberOwningCoord(comp, point);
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

  const [editingPlayerId, setEditingPlayerId] = createSignal<string | null>(null);
  const editingPlayer = () => roster.competitors.find(c => c.id === editingPlayerId());

  // ── context menus ──
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);

  const datasetLabelA = () => soloCompetitor()?.name ?? datasetNameA();

  const handlePointRightClick = (ignored = false) => (point: Point) => {
    const idx = !ignored ? closestResults().findIndex(r => exactKey(r.point) === exactKey(point)) : -1;
    setClickedPoint({
      coord: point,
      point,
      listType: 'A',
      isIgnored: ignored,
      rank: idx >= 0 ? idx + 1 : undefined,
      customName: datasetLabelA() || undefined,
      customColor: ignored ? '#ef4444' : mapTheme().colorA,
    });
  };

  function setTargetFromMenu(coord: Coordinate) {
    const first = store.targets[0];
    if (first) store.setTargetCoord(first.id, coord);
  }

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
    return [{ id: 'a', label: datasetLabelA() || 'a new dataset', color: mapTheme().colorA, add: addA }];
  });

  const MAX_MENU_DESTINATIONS = 6;
  const [addPoint, setAddPoint] = createSignal<{ initial: Coordinate | null } | null>(null);
  const [lastAddDestination, setLastAddDestination] = createSignal<string | null>(null);

  function addPointTo(destinationId: string, point: Point) {
    const d = addDestinations().find(x => x.id === destinationId);
    if (!d) return;
    d.add(point);
    setLastAddDestination(destinationId);
    setAddPoint(null);
  }

  /** The best submission within the fudge of a right-clicked point or place. */
  const fudgedAt = (coord: Coordinate, point: Point | null) =>
    fudgedOf(point ?? coord, point, allowedDecimals(), fudgeKm(), store.validTargets().map(t => t.coord));

  /**
   * "Where does this land?" for a right-click, under the menu's own distance:
   * one line per way of writing it, then the best the fudge reaches from
   * there and what to submit for it. A point is written from its own
   * coordinates; a clicked place from where you clicked (and with nothing
   * stricter set, at the 6 places the menu shows and copies).
   */
  const contextStats = (coord: Coordinate, point: Point | null): CoordinateStat[] => {
    const targets = store.validTargets();
    if (targets.length === 0) return [];
    const decimals = allowedDecimals().length || point ? allowedDecimals() : [6];
    const subs = submissionsOf(point ?? { lat: coord.lat, lng: coord.lng }, decimals);
    const scored = (s: Submission) => {
      let km = Infinity;
      let ti = 0;
      targets.forEach((t, i) => {
        const d = kmBetween(s.hashed, t.coord);
        if (d < km) {
          km = d;
          ti = i;
        }
      });
      return { km, value: `${formatDistance(km)} to ${targets.length > 1 ? `Target ${ti + 1}` : 'Target'}${isMax(km) ? ' · max points' : ''}` };
    };
    const stats: CoordinateStat[] = groupByLanding(subs.map(s => ({ s }))).map(({ label: places, first: { s } }) => {
      const { km, value } = scored(s);
      return { label: s.decimals === null ? 'Hash' : `Hash at ${places}`, value, tone: isMax(km) ? 'good' : undefined };
    });
    const moved = fudgedAt(coord, point);
    if (moved) {
      const { km, value } = scored(moved);
      const here = Math.min(...subs.map(s => scored(s).km));
      stats.push({ label: `Best within ${formatFine(fudgeKm())}`, value, tone: isMax(km) ? 'good' : undefined });
      stats.push(
        km < here
          ? { label: 'Fudge to', value: `${moved.text} (${formatFine(moved.movedKm ?? 0)} away)` }
          : { label: 'Fudge to', value: 'nothing nearby beats this spot' }
      );
    }
    return stats;
  };

  const menuExtras = (): ContextMenuExtraOption[] => {
    const hasTarget = store.validTargets().length > 0;
    const cp = clickedPoint();
    if (cp) {
      const pt = cp.point as Point;
      const best = hasTarget ? rankPoints([pt])[0]?.submit : submissionsOf(pt, allowedDecimals())[0];
      return [
        ...(best
          ? [{
              label:
                best.movedKm !== undefined
                  ? `Copy best submission (fudged ${formatFine(best.movedKm)})`
                  : best.decimals === null
                    ? 'Copy exact coordinates'
                    : `Copy best submission (${best.decimals} places)`,
              icon: '📋',
              action: () => void copyText(best.text, 'menu'),
              divider: true,
            }]
          : []),
        ...(hasTarget
          ? [{ label: 'Nearest max-points spot to this point', icon: '🎯', action: () => void nearestMaxFrom(pt, 'photo') }]
          : []),
      ];
    }
    const extras: ContextMenuExtraOption[] = [];
    if (hasTarget) {
      extras.push(
        {
          label: 'Nearest max-points spot from here',
          icon: '🎯',
          action: (coord: Coordinate) => void nearestMaxFrom({ lat: coord.lat, lng: coord.lng }, 'from'),
          divider: true,
        },
        {
          label: 'Best hash near here',
          icon: '🔎',
          action: (coord: Coordinate) => void searchSpot('near', coord),
        }
      );
      if (fudgeKm() > 0) {
        extras.push({
          label: `Copy best within ${formatFine(fudgeKm())}`,
          icon: '📋',
          action: (coord: Coordinate) => {
            const moved = fudgedAt(coord, null);
            if (moved) void copyText(moved.text, 'menu');
          },
        });
      }
    }
    const dests = addDestinations();
    const typed: ContextMenuExtraOption = {
      label: 'Type a coordinate…',
      icon: '⌨️',
      shortcut: 'P',
      action: () => setAddPoint({ initial: null }),
    };
    if (dests.length <= MAX_MENU_DESTINATIONS) {
      extras.push(
        ...dests.map((d, i) => ({
          label: `Add a point to ${d.label}`,
          icon: '📍',
          action: (coord: Coordinate) => {
            d.add({ lat: coord.lat, lng: coord.lng });
            setLastAddDestination(d.id);
          },
          divider: i === 0,
        })),
        typed
      );
    } else {
      extras.push({ label: 'Add a point to…', icon: '📍', action: (coord: Coordinate) => setAddPoint({ initial: coord }), divider: true }, typed);
    }
    return extras;
  };

  const targetLabels = createMemo<TargetLabel[]>(() =>
    store.validTargets().map((t, i) => ({
      coord: t.coord,
      label: store.validTargets().length > 1 ? `Target ${i + 1}` : 'Target',
      mode: 'point',
    }))
  );

  // ── floating panel choreography ──
  const setupComplete = () =>
    store.validTargets().length > 0 &&
    (rosterActive() ? roster.competitors.some(c => competitorPoints(c).length > 0) : pointsA().length > 0);
  // The setup panel folds once when the setup completes, the standings surface the moment they can be
  // worked out, and on a phone the sheet gives way to the setup panel and to a pick on the map
  // (analysis/panels.ts has the rules).
  const isMobile = useIsMobile();
  const { setupCollapsed, setSetupCollapsed, resultsCollapsed, setResultsCollapsed, sheetOpen, setSheetOpen } = createPanels({
    setupComplete,
    hasResults,
    isMobile,
    picking: pickingTargetId,
  });
  const [reverseOpen, setReverseOpen] = createSignal(false);

  const [copiedKey, setCopiedKey] = createSignal<string | null>(null);
  async function copyText(text: string, key = text) {
    if (await copyToClipboard(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 1500);
    }
  }
  const copyLabel = (key: string, idle = 'Copy') => (copiedKey() === key ? 'Copied!' : idle);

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
  createEffect(perfectByCamera, p => {
    if (p.length) prefetchLocations(p.slice(0, 4).map(s => s.cell));
  });

  const FLAG_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}/u;
  const titleOf = (point: Point): string | null => {
    const loc = getLocation(point);
    if (point.description) {
      const flag = loc?.match(FLAG_RE)?.[0];
      return flag ? `${flag} ${point.description}` : point.description;
    }
    return loc ?? null;
  };
  const placeOf = (c: Coordinate) => getLocation(c) ?? formatCoordinate(c.lat, c.lng, 3);

  // ── map geometry ──
  const targetMarkers = createMemo(() => store.validTargets().map(t => t.coord));
  /** Where every dataset point lands — not just the ranked slice. */
  const hashedDots = createMemo<Point[]>(() => (rosterActive() ? [] : landings(pointsA(), allClosest())));
  const topArcs = createMemo(() => {
    if (!showTopArcs() || showAllPaths() || selectedIdx() !== null || selComp() !== null) return [];
    if (rosterActive()) {
      return competitorStandings()
        .filter(s => s.best)
        .slice(0, 3)
        .map(s => ({ start: s.best!.hashed, end: s.best!.nearestPoint, color: s.color }));
    }
    const color = mapTheme().colorADerived;
    return closestResults().slice(0, 3).map(r => ({ start: r.hashed, end: r.nearestPoint, color }));
  });
  const allArcs = createMemo(() => {
    if (!showTopArcs() || !showAllPaths()) return [];
    if (rosterActive()) {
      return competitorStandings()
        .filter(s => s.best)
        .map(s => ({ start: s.best!.hashed, end: s.best!.nearestPoint, color: s.color }));
    }
    const color = mapTheme().colorADerived;
    return closestResults().map(r => ({ start: r.hashed, end: r.nearestPoint, color }));
  });

  // ── mobile ──
  const [expandAddPlayers, setExpandAddPlayers] = createSignal(false);

  // ── layer pill pieces ──
  const autoRingDist = () => {
    const top = leaderKm();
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
          { label: autoRingDist() ? `Track #1 · ${formatDistance(autoRingDist()!)}` : 'Track #1', value: 'auto' },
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
        min: 0.001,
        max: 20000,
        isDistance: true,
      });
    }
    return subs;
  };
  const fieldSubs = (): LayerSubSetting[] => [
    {
      type: 'select',
      label: 'Light up spots within',
      value: fieldMode(),
      onChange: v => setFieldMode(v === 'manual' || v === 'leader' ? v : 'max'),
      options: [
        { label: `Max points · ${formatDistance(maxKm())}`, value: 'max' },
        { label: leaderKm() ? `Beat #1 · ${formatDistance(leaderKm()!)}` : 'Beat #1 · max points until ranked', value: 'leader' },
        { label: 'A set distance', value: 'manual' },
      ],
    },
    ...(fieldMode() === 'manual'
      ? [
          {
            type: 'number',
            label: 'Distance',
            value: fieldManualKm(),
            onChange: v => {
              const n = Number(v);
              if (Number.isFinite(n) && n > 0) setFieldManualKm(n);
            },
            min: 0.001,
            max: 20000,
            isDistance: true,
          } satisfies LayerSubSetting,
        ]
      : []),
    {
      type: 'select',
      label: 'Detail',
      value: fieldDetail(),
      onChange: v => setFieldDetail((Number(v) === 6 || Number(v) === 8 ? Number(v) : 7) as FieldDetail),
      options: [
        { label: 'Coarse · fastest', value: 6 },
        { label: 'Normal', value: 7 },
        { label: 'Fine · slowest', value: 8 },
      ],
    },
    {
      type: 'number',
      label: 'Opacity %',
      value: fieldOpacity(),
      onChange: v => {
        const n = Number(v);
        if (!isNaN(n)) setFieldOpacity(Math.min(100, Math.max(5, n)));
      },
      min: 5,
      max: 100,
    },
  ];
  const ignoredSub = (): LayerSubSetting[] =>
    ignoredVisibleCount() > 0
      ? [{ type: 'toggle', label: 'Show ignored', value: showIgnoredPts(), onChange: v => setShowIgnoredPts(v === true) }]
      : [];
  const hashIcon = (
    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
      <path d="M9 3L7 21M17 3l-2 18M4 8.5h16M3 15.5h16" />
    </svg>
  );

  const layers = (): LayerOption[] => [
    ...(store.validTargets().length > 0
      ? [{
          id: 'targets',
          label: store.validTargets().length > 1 ? 'Targets' : 'Target',
          checked: showTargets(),
          onChange: setShowTargets,
          icon: LayerIcons.pin,
          color: mapTheme().targetColor,
        }]
      : []),
    {
      id: 'field',
      label: 'Good spots',
      description: `Every block lit by the best hash a submission inside it gets — within ${formatDistance(fieldLimitKm())}`,
      checked: showField(),
      onChange: setShowField,
      icon: hashIcon,
      color: '#f97316',
      subSettings: fieldSubs(),
    },
    {
      id: 'near',
      label: 'Max points near your photos',
      description: `The ${NEAR_COUNT} spots nearest your points whose hash lands within ${formatDistance(maxKm())}`,
      checked: showNear(),
      onChange: setShowNear,
      icon: LayerIcons.target,
      color: SPOT_COLOR,
    },
    {
      id: 'perfect',
      label: 'Perfect spots',
      description: perfect() ? `The 16 places whose hash lands ${formatDistance(perfect()!.km)} from the target` : 'The places whose hash is the best possible',
      checked: showPerfect(),
      onChange: setShowPerfect,
      icon: LayerIcons.target,
      color: SPOT_COLOR,
    },
    {
      id: 'hashed',
      label: 'Where they land',
      description: 'Each point’s hash — what gets scored',
      checked: showHashed(),
      onChange: setShowHashed,
      icon: LayerIcons.points,
      color: mapTheme().colorADerived,
    },
    {
      id: 'points',
      label: rosterActive() ? (rosterNoun() === 'Teams' ? 'Team points' : 'Player points') : 'Dataset points',
      description: 'Where the points really are',
      checked: showPoints(),
      onChange: setShowPoints,
      icon: LayerIcons.points,
      color: mapTheme().colorA,
      subSettings: ignoredSub(),
    },
    {
      id: 'arcs',
      label: 'Distance arcs',
      description: 'From where a hash lands to the target',
      checked: showTopArcs(),
      onChange: setShowTopArcs,
      icon: LayerIcons.paths,
      color: '#22c55e',
      subSettings: [{ type: 'toggle', label: 'Show all', value: showAllPaths(), onChange: v => setShowAllPaths(v === true) }],
    },
    {
      id: 'rings',
      label: 'Contours',
      description:
        ringsMode() === 'auto' && autoRingDist()
          ? `Contour at ${formatDistance(autoRingDist()!)} — a hash inside it beats #1`
          : 'A contour at a chosen distance from the target',
      checked: showRings(),
      onChange: setShowRings,
      icon: LayerIcons.contour,
      color: '#22c55e',
      subSettings: ringsSubs(),
    },
    {
      id: 'zone',
      label: 'Antipode zone',
      description: 'A hash landing here wins outright',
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
  ];

  // ── exports: exact coordinates, never rounded ──
  interface ExportRow {
    who?: string;
    r: RankedResult;
  }
  const exportRows = (): ExportRow[] =>
    rosterActive()
      ? competitorStandings().filter(s => s.best).map(s => ({ who: s.competitor.name, r: s.best! }))
      : closestResults().map(r => ({ r }));
  const discordText = (rows: ExportRow[]) => {
    const lines = ['Hashed TPG — closest hashes', ''];
    rows.forEach(({ who, r }, i) => {
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
      lines.push(`${medal} ${who ? `**${who}** ` : ''}${formatDistance(r.distanceToTarget)}${isMax(r.distanceToTarget) ? ' (max points)' : ''} — ${r.submit.text}${r.submit.movedKm !== undefined ? ` (fudged ${formatFine(r.submit.movedKm)})` : ''} → ${sheetOutput(r.hashed)}`);
    });
    return lines.join('\n');
  };
  const tsvText = (rows: ExportRow[]) => {
    const unit = getDistanceUnitLabel();
    const small = getSmallDistanceUnit();
    const out = [
      ['Rank', ...(rosterActive() ? ['Player'] : []), `Distance (${unit})`, 'Max points', 'Submit latitude', 'Submit longitude', 'Places', `Fudged (${small.label})`, 'Hashed', 'Stored latitude', 'Stored longitude', 'Description', 'Location'].join('\t'),
    ];
    rows.forEach(({ who, r }, i) => {
      out.push(
        [
          i + 1,
          ...(rosterActive() ? [who ?? ''] : []),
          convertDistance(r.distanceToTarget).toFixed(4),
          isMax(r.distanceToTarget) ? 'yes' : 'no',
          ...r.submit.text.split(', '),
          r.submit.decimals ?? 'as stored',
          ((r.submit.movedKm ?? 0) * small.perKm).toFixed(2),
          sheetOutput(r.hashed),
          String(r.point.lat),
          String(r.point.lng),
          (r.point.description ?? '').replace(/[\t\n]/g, ' '),
          getLocation(r.point) ?? '',
        ].join('\t')
      );
    });
    return out.join('\n');
  };
  const exportActions = () => (
    <ExportButtons
      onCopy={() => copyToClipboard(discordText(exportRows().slice(0, 20)))}
      onDownload={() => downloadTSV(tsvText(exportRows()), rosterActive() ? 'hashed-players.tsv' : 'hashed-closest.tsv')}
    />
  );

  // ── shared pieces ──

  const setupSummary = () => (
    <>
      <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0 bg-accent-orange/20 text-accent-orange">
        hashed
      </span>
      <span class="text-xs text-text-primary truncate shrink-0 max-w-[45%]">
        <FlagText text={targetSummary()} />
      </span>
      <span class="text-text-muted text-xs flex-shrink-0">·</span>
      <Show
        when={roster.competitors.length >= 2}
        fallback={
          <>
            <span class="text-xs text-text-secondary truncate">{datasetLabelA() || 'no dataset'}</span>
            <Show when={pointsA().length > 0}>
              <span class="text-[10px] text-text-muted flex-shrink-0">{pointsA().length.toLocaleString('en-US')} pts</span>
            </Show>
          </>
        }
      >
        <span class="text-xs text-text-secondary truncate">{rosterBreakdown()}</span>
      </Show>
      <Show when={ignoredVisibleCount() > 0}>
        <span class="text-[10px] text-accent-red/80 flex-shrink-0">· {ignoredVisibleCount()} ignored</span>
      </Show>
    </>
  );

  const setupPill = () => (
    <button
      type="button"
      class={`${PANEL} w-full flex items-center gap-2 px-3 py-2 text-left hover:border-white/25`}
      onClick={() => setSetupCollapsed(false)}
      title="Edit target & data"
    >
      {setupSummary()}
    </button>
  );

  const chipClass = (on: boolean) =>
    `text-[11px] px-2 py-1 md:py-0.5 rounded-md transition-colors ${
      on ? 'bg-accent-orange/20 text-accent-orange' : 'bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10'
    }`;
  const NUMBER_BOX =
    'w-16 bg-bg-tertiary border border-white/10 rounded px-1.5 py-1 md:py-0.5 text-[11px] text-text-primary text-right focus:outline-none focus:border-accent-orange/50';

  /** Common max-points radii, km — chips beside a free entry box. */
  const RADIUS_PRESETS = [0.1, 0.25, 0.5, 1];
  /**
   * The max-points radius: a chip per common value and a box for any other,
   * in metres (or feet) — the unit these radii are actually thought of in.
   * The same control sits in the setup panel and over the results it drives.
   */
  const radiusControl = () => {
    const small = () => getSmallDistanceUnit();
    return (
      <div>
        <div class="text-[10px] text-text-muted mb-1">Max points within</div>
        <div class="flex items-center gap-1 flex-wrap">
          <For each={RADIUS_PRESETS}>
            {km => (
              <button type="button" class={chipClass(Math.abs(maxKm() - km) < 1e-9)} onClick={() => setMaxKm(km)}>
                {formatDistance(km)}
              </button>
            )}
          </For>
          <label class="flex items-center gap-1 ml-auto">
            <input
              type="number"
              class={NUMBER_BOX}
              title="Any other radius"
              value={Math.round(maxKm() * small().perKm * 10) / 10}
              min={1}
              step={10}
              onChange={e => {
                const n = Number(e.currentTarget.value);
                if (Number.isFinite(n) && n > 0) setMaxKm(n / small().perKm);
                else e.currentTarget.value = String(Math.round(maxKm() * small().perKm * 10) / 10);
              }}
            />
            <span class="text-[11px] text-text-muted">{small().label}</span>
          </label>
        </div>
      </div>
    );
  };

  /** The rules' fudges, km: off, and the usual allowances. */
  const FUDGE_PRESETS = [0, 0.001, 0.002];
  /**
   * How far a submission may be fudged from where its photo was taken —
   * chips and a free box, in metres (or feet), like the radius above it.
   */
  const fudgeControl = () => {
    const small = () => getSmallDistanceUnit();
    const shownOf = (km: number) => Math.round(km * small().perKm * 10) / 10;
    const shown = () => shownOf(fudgeKm());
    return (
      <div title="The rules let a submission sit this far from where the photo was taken. Each input cell in reach is another hash to try.">
        <div class="text-[10px] text-text-muted mb-1">Fudge a submission up to</div>
        <div class="flex items-center gap-1 flex-wrap">
          <For each={FUDGE_PRESETS}>
            {km => (
              <button type="button" class={chipClass(Math.abs(fudgeKm() - km) < 1e-12)} onClick={() => setFudgeKm(km)}>
                {km === 0 ? 'Off' : formatFine(km)}
              </button>
            )}
          </For>
          <label class="flex items-center gap-1 ml-auto">
            <input
              type="number"
              class={NUMBER_BOX}
              title="Any other fudge"
              value={shown()}
              min={0}
              step={0.5}
              onChange={e => {
                const n = Number(e.currentTarget.value);
                // more than ~50 m would be thousands of cells a photo: not a fudge any more
                const km = Number.isFinite(n) && n >= 0 ? Math.min(0.05, n / small().perKm) : fudgeKm();
                setFudgeKm(km);
                // The box says what was taken (capped, or what stood before something that isn't a
                // fudge), from the value in hand: the signal shows it at the next flush.
                e.currentTarget.value = String(shownOf(km));
              }}
            />
            <span class="text-[11px] text-text-muted">{small().label}</span>
          </label>
        </div>
      </div>
    );
  };

  /** One line per coordinate check: the sheet's own output, so anyone can compare. */
  const hashCheck = () => (
    <div>
      <div class={`mb-1.5 ${SECTION_LABEL}`}>Check a coordinate</div>
      <input
        type="text"
        class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-primary font-mono placeholder:text-text-muted focus:outline-none focus:border-accent-orange/50"
        placeholder="41.021975, -83.922158"
        value={checkText()}
        onInput={e => setCheckText(e.currentTarget.value)}
      />
      <Show when={checked()}>
        {c => (
          <div class="mt-1.5 text-[11px] space-y-0.5">
            <div class="text-text-muted">
              hashes to{' '}
              <span class="font-mono text-text-primary">{sheetOutput(c().hashed)}</span>
            </div>
            <div class="text-text-muted">
              <Show when={c().km !== null} fallback="set a target to score it">
                lands <span class="text-text-secondary">{formatDistance(c().km!)}</span> from the target
              </Show>
              {' · '}
              <Show when={c().decimals <= 10} fallback={<span class="text-accent-orange">on a cell edge</span>}>
                holds at ≥ {c().decimals} decimals
              </Show>
            </div>
            <Show when={c().fudged}>
              {m => (
                <div class="text-text-muted">
                  fudged {formatFine(m().s.movedKm ?? 0)}: <span class="font-mono text-text-primary">{m().s.text}</span> lands{' '}
                  <span class={isMax(m().km) ? 'text-accent-green' : 'text-text-secondary'}>{formatDistance(m().km)}</span>
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={checkText().trim() && !checked()}>
        <div class="mt-1.5 text-[11px] text-text-muted">Not a coordinate yet.</div>
      </Show>
    </div>
  );

  const setupPanel = (maxH: string) => (
    <div class={`${PANEL} overflow-hidden flex flex-col ${maxH}`}>
      <div
        class="w-full flex items-center gap-2 px-3.5 py-2 border-b border-white/10 shrink-0 cursor-pointer hover:bg-white/5 transition-colors text-left"
        title="Collapse"
        onClick={() => setSetupCollapsed(true)}
      >
        <span class="text-sm font-semibold text-text-primary">Hashed TPG</span>
        <span class="text-[10px] text-text-muted">scored on the hash</span>
        <svg class="w-3.5 h-3.5 text-text-muted ml-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </div>
      <div class="overflow-y-auto px-3.5 pt-3 pb-3.5 space-y-3">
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
          showModeSelector={false}
          enableRoundImport
          provenance={store.provenance}
          onProvenanceChange={store.setProvenance}
        />

        {/* The game's rules: what scores the maximum, and how a submission may be written */}
        <div class="border-t border-white/5 pt-3 space-y-2">
          {radiusControl()}
          {fudgeControl()}
          <label class="flex items-center gap-2">
            <span class="text-[10px] text-text-muted shrink-0">Submissions use</span>
            <select
              class="flex-1 min-w-0 bg-bg-tertiary border border-white/10 rounded px-1.5 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-orange/50"
              value={precision()}
              onChange={e => setPrecision(e.currentTarget.value as SubmitPrecision)}
            >
              <For each={Object.keys(PRECISION_DECIMALS) as SubmitPrecision[]}>
                {k => <option value={k}>{PRECISION_LABEL[k]}</option>}
              </For>
            </select>
          </label>
        </div>

        <div class="border-t border-white/5 pt-3">
          <div class={`mb-2 ${SECTION_LABEL}`}>
            {roster.competitors.length > 0 ? `${rosterNoun()} · ${roster.competitors.length}` : 'Dataset'}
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
                      <span class="ml-auto text-[10px] text-text-muted shrink-0">
                        {(() => {
                          const n = enabledMembers(p).reduce((sum, m) => sum + m.points.length, 0);
                          return n ? `${n.toLocaleString('en-US')} pt${n === 1 ? '' : 's'}` : loadingIds().has(p.id) ? 'loading…' : '0 pts';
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
            <Show when={roster.ready() && roster.competitors.length === 0 && (rawPointsA().length > 0 || !expandAddPlayers())}>
              <DataSourcePicker
                storageKey={PICK_A}
                keepNearby
                onDataLoaded={(pts, _source, name) => {
                  setRawPointsA(pts);
                  setDatasetNameA(name);
                }}
              />
            </Show>
            <Show
              when={roster.competitors.length >= 2 || expandAddPlayers()}
              fallback={
                <button
                  type="button"
                  class="text-[11px] py-1.5 md:py-0 text-text-muted hover:text-text-secondary transition-colors text-left"
                  onClick={() => setExpandAddPlayers(true)}
                >
                  {roster.competitors.length > 0 || rawPointsA().length > 0 ? `+ add more ${rosterNoun().toLowerCase()}` : '+ add players, or paste a round’s thread'}
                </button>
              }
            >
              <SmartInput
                placeholder="Add players — search, paste a thread or names"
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
        <div class="border-t border-white/5 pt-3">{hashCheck()}</div>
      </div>
    </div>
  );

  // ── the reverse-hash panel: what good looks like, and where to get it ──

  /** A spot written at the allowed precisions (the fewest places that land in it). */
  const spotText = (s: Spot) => {
    const t = cellCoordinates(s.a, s.b, s.side, allowedDecimals().length ? allowedDecimals() : [6, 7, 8, 9]);
    return `${t.lat}, ${t.lng}`;
  };

  const spotRow = (s: Spot, key: () => string, sub: () => string, onShow?: () => void) => (
    <div class="flex items-center gap-2 py-1">
      <span class="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: SPOT_COLOR }} />
      <button
        type="button"
        class="flex-1 min-w-0 text-left"
        title="Show on the map"
        onClick={() => {
          if (onShow) return onShow();
          setFlyBounds(null);
          setFlyTo({ center: s.cell, zoom: 18 });
        }}
      >
        <div class="font-mono text-[11px] text-text-primary truncate">{spotText(s)}</div>
        <div class="text-[10px] text-text-muted truncate">
          <FlagText text={sub()} />
        </div>
      </button>
      <button type="button" class={`${LINK_CLS} shrink-0`} onClick={() => void copyText(spotText(s), key())}>
        {copyLabel(key())}
      </button>
    </div>
  );

  /** How far a photo is from a spot's patch (the spot grown by the fudge): 0 is "already there". */
  const nearFrom = (km: number, photo: string) =>
    km > 0 ? `${formatDistance(km)} from ${photo}` : fudgeKm() > 0 ? `${photo} already reaches it` : `at ${photo}`;
  const photoName = (p: Point, owner?: string) => `${titleOf(p) ?? formatCoordinate(p.lat, p.lng, 4)}${owner ? ` · ${owner}` : ''}`;
  const away = (km: number) => (km > 0 ? `${formatDistance(km)} away` : 'already in reach');
  const foundContext = (f: Found) =>
    f.where === 'screen'
      ? 'the best on screen'
      : f.where === 'near'
        ? 'the best near your click'
        : f.where === 'from'
          ? `nearest max-points spot to your click · ${away(f.fromKm ?? 0)}`
          : `nearest max-points spot to ${photoName(f.from!)} · ${away(f.fromKm ?? 0)}`;

  const [showAllPerfect, setShowAllPerfect] = createSignal(false);
  const [showAllNear, setShowAllNear] = createSignal(false);

  const reverseBody = () => (
    <div class="px-3 pb-3 space-y-3 text-[11px]">
      <Show
        when={perfect()}
        fallback={<div class="text-text-muted pt-1">Set a target to see where to submit.</div>}
      >
        {p => (
          <>
            {/* The spot in focus — whatever you last found or picked */}
            <Show when={found()}>
              {f => (
                <div class="rounded-lg bg-white/5 px-2 py-1.5 space-y-0.5">
                  <div class="flex items-center gap-2">
                    <span class={SECTION_LABEL}>Spot</span>
                    <span class="text-text-muted truncate">{foundContext(f())}</span>
                    <button
                      type="button"
                      class="ml-auto p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                      title="Clear"
                      onClick={() => setFound(null)}
                    >
                      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  {spotRow(f(), () => 'found', () => placeOf(f().cell), () => focusSpot(f()))}
                  <div class="text-text-muted pl-3.5">
                    lands <span class="text-text-primary font-medium">{formatDistance(f().km)}</span> from the target
                    <Show when={isMax(f().km)}>
                      <span class="text-accent-green font-medium"> · max points</span>
                    </Show>
                    <Show when={!isMax(f().km) && leaderKm()}>
                      {l => (
                        <span class={f().km < l() ? 'text-accent-green' : ''}>
                          {' '}· {f().km < l() ? 'beats' : 'doesn’t beat'} #1
                        </span>
                      )}
                    </Show>
                  </div>
                  <div class="text-text-muted pl-3.5 truncate">
                    at <FlagText text={placeOf(f().hashed)} />
                  </div>
                </div>
              )}
            </Show>

            {/* The game's question: where near my photos does a hash score the maximum? */}
            <div>
              <div class={`${SECTION_LABEL} mb-1`}>Max points near your photos</div>
              <div class="mb-2">{radiusControl()}</div>
              <Show
                when={photoSources().length > 0}
                fallback={
                  <div class="text-text-muted">
                    Load your photos — a dataset or players — to find the spots nearest them whose hash lands within{' '}
                    {formatDistance(maxKm())} of the target.
                  </div>
                }
              >
                <div class="text-text-muted mb-1">
                  Nearest to your {photoSources().length.toLocaleString('en-US')} point{photoSources().length === 1 ? '' : 's'}
                  {rosterActive() ? (selectedStanding() ? ` (${selectedStanding()!.competitor.name})` : ' (all players — pick one for theirs)') : ''}
                  , landing within {formatDistance(maxKm())}.
                </div>
                <Show when={nearBusy() && nearSpots().length === 0}>
                  <div class="text-text-muted">Searching…</div>
                </Show>
                <For each={nearSpots().slice(0, showAllNear() ? undefined : 3)}>
                  {(s, i) =>
                    spotRow(s, () => `near-${i()}`, () => nearFrom(s.fromKm, photoName(s.photoPoint, s.owner)), () => focusNear(s))
                  }
                </For>
                <Show when={nearSpots().length > 3}>
                  <button type="button" class="text-text-muted hover:text-text-secondary" onClick={() => setShowAllNear(v => !v)}>
                    {showAllNear() ? 'show fewer' : `+ ${nearSpots().length - 3} more`}
                  </button>
                </Show>
                <Show when={nearNote()}>
                  <div class="mt-1 text-accent-orange">{nearNote()}</div>
                </Show>
              </Show>
            </div>

            <div class="border-t border-white/5 pt-2.5">
              <div class={`${SECTION_LABEL} mb-1`}>Perfect spots · {formatDistance(p().km)} away</div>
              <div class="text-text-muted mb-1">
                The closest a hash can get. These {p().spots.length} places all hash to{' '}
                <span class="font-mono text-text-secondary">{sheetOutput(p().hashed)}</span>.
              </div>
              <For each={perfectByCamera().slice(0, showAllPerfect() ? undefined : 3)}>
                {(s, i) =>
                  spotRow(
                    s,
                    () => `perfect-${i()}`,
                    () => `${placeOf(s.cell)} · ${formatDistance(kmBetween(camera(), s.cell))} from the map’s centre`,
                    () => focusSpot({ ...s, where: 'screen' })
                  )
                }
              </For>
              <Show when={perfectByCamera().length > 3}>
                <button type="button" class="text-text-muted hover:text-text-secondary" onClick={() => setShowAllPerfect(v => !v)}>
                  {showAllPerfect() ? 'show fewer' : `+ ${perfectByCamera().length - 3} more`}
                </button>
              </Show>
            </div>

            <div class="border-t border-white/5 pt-2.5">
              <div class={`${SECTION_LABEL} mb-1`}>Best spot on screen</div>
              <div class="text-text-muted mb-1.5">
                Or right-click anywhere: the nearest max-points spot from there, or the best hash near it.
              </div>
              <button
                type="button"
                class="text-xs px-3 py-2 md:py-1.5 rounded-lg bg-accent-orange/20 text-accent-orange hover:bg-accent-orange/30 transition-colors disabled:opacity-50"
                disabled={searching()}
                onClick={() => void searchSpot('screen')}
              >
                {searching() ? 'Searching…' : 'Find it'}
              </button>
              <Show when={searchNote()}>
                <div class="mt-1.5 text-accent-orange">{searchNote()}</div>
              </Show>
            </div>

            <div class="border-t border-white/5 pt-2.5 text-text-muted space-y-1">
              <div class="flex items-center gap-1.5">
                <span>Good spots</span>
                <span
                  class="h-1.5 flex-1 rounded-full"
                  style={{ background: `linear-gradient(to right, ${FIELD_LEGEND.map(s => `${s.css} ${s.at * 100}%`).join(', ')})` }}
                />
              </div>
              <div class="flex justify-between text-[10px]">
                <span>{formatDistance(fieldLimitKm())}</span>
                <span>{formatDistance(fieldLimitKm() / 10 ** FIELD_DECADES)} or closer</span>
              </div>
              <div>
                A lit block hides at least one spot whose hash lands that close — exactly, not sampled. Zoom in to find it.
                A ring only points one out: the colour inside it is the real size. Where spots crowd together they fade
                to a see-through wash (Opacity % under Layers → Good spots).
                <Show when={fudgeKm() > 0}>
                  {' '}At street level it counts the {formatFine(fudgeKm())} fudge too: a lit patch is anywhere a photo
                  can be fudged onto such a spot.
                </Show>
              </div>
            </div>
            <div class="border-t border-white/5 pt-2.5 text-text-muted space-y-1">
              <div>
                Submit coordinates exactly as shown. A spot is about 40 cm × 1.2 m at the equator, and the same place
                written with 6, 7 or 8 decimals is three different numbers — three different hashes.
              </div>
              <Show when={fudgeKm() > 0}>
                <div>
                  With the {formatFine(fudgeKm())} fudge, a photo taken anywhere in the green patch around a spot can be
                  submitted as it, and each photo is scored on the best of every cell in reach. Its row says what to submit.
                </div>
              </Show>
              <div>East and west mirror: the sheet never reads the longitude’s sign, so lat, lng and lat, −lng hash the same.</div>
            </div>
          </>
        )}
      </Show>
    </div>
  );

  const reversePanel = () => (
    <div class={`${PANEL} w-full overflow-hidden flex flex-col ${reverseOpen() ? 'max-h-[50vh]' : ''}`}>
      <button
        type="button"
        class="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/5 transition-colors shrink-0"
        onClick={() => setReverseOpen(o => !o)}
      >
        <span class={SECTION_LABEL}>Reverse hash</span>
        <Show
          when={nearSpots()[0]}
          fallback={
            <Show when={perfect()}>
              {p => <span class="text-[11px] text-text-secondary truncate">best possible {formatDistance(p().km)}</span>}
            </Show>
          }
        >
          {s => (
            <span class="text-[11px] text-text-secondary truncate">
              {s().fromKm > 0
                ? `≤ ${formatDistance(maxKm())} spot ${formatDistance(s().fromKm)} from a photo`
                : `a photo already reaches ≤ ${formatDistance(maxKm())}`}
            </span>
          )}
        </Show>
        <svg
          class={`w-3.5 h-3.5 text-text-muted ml-auto transition-transform ${reverseOpen() ? 'rotate-90' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </button>
      <Show when={reverseOpen()}>
        <div class="overflow-y-auto min-h-0">{reverseBody()}</div>
      </Show>
    </div>
  );

  // ── standings rows ──

  const rowShell = (i: number) =>
    `w-full rounded-lg transition-colors border ${
      selectedIdx() === i
        ? 'bg-accent-green/10 border-accent-green/30'
        : hoverIdx() === i
          ? 'bg-white/10 border-transparent'
          : 'hover:bg-white/5 border-transparent'
    }`;

  /** A point's whole story: the photo, each way of writing it and where that lands, the one to submit. */
  const resultDetail = (r: Tagged, color: string, key: string) => (
    <div class="space-y-1">
      <div class="flex items-start gap-1.5">
        <span style={{ color }}>●</span>
        <div class="min-w-0 flex-1">
          <Show when={r.point.description}>
            <div class="text-text-primary truncate">{r.point.description}</div>
          </Show>
          <div class="text-text-muted truncate">
            <FlagText text={placeOf(r.point)} />
          </div>
          <div class="font-mono text-text-muted/80 break-all" title="As stored in the dataset">
            {exactText(r.point)}
          </div>
        </div>
      </div>
      <div class="space-y-0.5 pl-3.5">
        <For each={groupByLanding(r.options)}>
          {g => (
            <div class={`flex items-baseline gap-1.5 ${g.all.some(o => o.s === r.submit) ? 'text-text-primary' : 'text-text-muted'}`}>
              <span class="w-20 shrink-0">{g.label}</span>
              <span class="tabular-nums shrink-0">{formatDistance(g.first.km)}</span>
              <Show when={isMax(g.first.km)}>
                <span class="text-accent-green shrink-0">max</span>
              </Show>
              <span class="truncate text-text-muted">
                <FlagText text={placeOf(g.first.s.hashed)} />
              </span>
            </div>
          )}
        </For>
        <Show when={r.options.length === 1 && allowedDecimals().length > 1}>
          <div class="text-text-muted">stored with few places: written any longer it’s the same number</div>
        </Show>
      </div>
      <div class="text-text-muted">
        submit <span class="font-mono text-text-primary">{r.submit.text}</span>
        <Show when={r.submit.movedKm !== undefined}> · fudged {formatFine(r.submit.movedKm!)} from the photo</Show>
      </div>
      <div class="text-text-muted">
        hashes to <span class="font-mono text-text-secondary">{sheetOutput(r.hashed)}</span>
      </div>
      <Show when={r.isInAntipodeZone}>
        <div class="text-accent-purple">antipode zone · {formatDistance(r.distanceToAntipode)} from the antipode</div>
      </Show>
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button class={LINK_CLS} onClick={() => void copyText(r.submit.text, `${key}-pt`)}>
          {copyLabel(`${key}-pt`, 'Copy submission')}
        </button>
        <Show when={!isMax(r.distanceToTarget)}>
          <button class={LINK_CLS} disabled={searching()} onClick={() => void nearestMaxFrom(r.point, 'photo')}>
            Nearest max-points spot
          </button>
        </Show>
        <a class={LINK_CLS} href={googleMapsUrl(r.point.lat, r.point.lng)} target="_blank" rel="noopener">
          Open in Maps ↗
        </a>
      </div>
    </div>
  );

  const closestRow = (r: () => Tagged, i: () => number) => (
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
                <Show when={!FLAG_RE.test(title())}>
                  <span class="inline-block w-[1.45em]" />
                </Show>
                <FlagText class="text-sm text-text-primary" text={title()} />
              </>
            )}
          </Show>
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
        <Show when={isMax(r().distanceToTarget)}>
          <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-green/20 text-accent-green shrink-0">
            max
          </span>
        </Show>
        <span class="text-xs text-text-secondary tabular-nums shrink-0">{formatDistance(r().distanceToTarget)}</span>
      </button>
      <Show when={selectedIdx() === i()}>
        <div class="px-2 pb-2 pl-9 text-[11px]">{resultDetail(r(), mapTheme().colorA, `row-${i()}`)}</div>
      </Show>
    </div>
  );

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
          <span class="text-[9px] font-semibold px-1 py-0.5 rounded bg-white/10 text-text-muted shrink-0">
            {enabledMembers(s().competitor).length}/{s().competitor.members.length}
          </span>
        </Show>
        <Show when={s().best?.isInAntipodeZone}>
          <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-purple/20 text-accent-purple shrink-0">
            zone
          </span>
        </Show>
        <Show when={isMax(s().best?.distanceToTarget ?? Infinity)}>
          <span class="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-green/20 text-accent-green shrink-0">
            max
          </span>
        </Show>
        <span class="text-xs text-text-secondary tabular-nums shrink-0">
          {s().best ? formatDistance(s().best?.distanceToTarget ?? 0) : 'no points'}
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
                  frame(r());
                }}
              >
                <span class="text-[10px] font-mono w-4 text-right shrink-0 text-text-muted">{j + 1}</span>
                <span class="flex-1 min-w-0 truncate">
                  <FlagText class="text-text-primary" text={titleOf(r().point) ?? `${r().point.lat.toFixed(3)}, ${r().point.lng.toFixed(3)}`} />
                  <Show when={s().competitor.members.length > 1 && r().member?.name}>
                    <span class="text-[9px] text-text-muted"> · {r().member?.name}</span>
                  </Show>
                </span>
                <span class="text-text-secondary tabular-nums shrink-0">{formatDistance(r().distanceToTarget)}</span>
              </button>
            )}
          </For>
          <Show when={selectedPlacement()}>
            {r => <div class="pl-6 pt-0.5">{resultDetail(r(), s().color, `comp-${s().competitor.id}`)}</div>}
          </Show>
        </div>
      </Show>
    </div>
  );

  const resultRows = () => (
    <Show
      when={rosterActive()}
      fallback={
        // A row of the photos' ranking is a place in it (its number, the selection and the hover go by
        // position): kept by position, it stays and shows whichever photo holds its place.
        <For each={closestResults()} keyed={false}>
          {(r, i) => closestRow(r, () => i)}
        </For>
      }
    >
      {/* A row of the standings is a player's, kept by its id: the standings are worked out anew at every change. */}
      <For each={competitorStandings()} keyed={s => s.competitor.id}>
        {(s, i) => competitorRow(s, i)}
      </For>
    </Show>
  );

  const standingsTitle = () => (rosterActive() ? `${rosterNoun()} · by hashed distance` : 'Hashed · by distance');

  const nudgeCopy = () => {
    const noTarget = store.validTargets().length === 0;
    if (rosterActive()) {
      if (noTarget) return `Set a target to rank your ${rosterBreakdown()} by where their hashes land.`;
      return 'Your players need points — click one to load its dataset.';
    }
    if (noTarget && pointsA().length === 0) return 'Set a target and load a dataset — your points get ranked by where their hashes land.';
    if (noTarget) return `Set a target to rank your ${pointsA().length.toLocaleString('en-US')} points.`;
    return 'Load a dataset to find its best hashes — or open Reverse hash to see where to submit.';
  };

  /** The selected submission (flat or a player's placement) and its colour. */
  const selectedStory = (): { r: RankedResult; color: string } | null => {
    const flat = activeClosest();
    if (flat) return { r: flat, color: mapTheme().colorA };
    const p = rosterActive() ? selectedPlacement() : null;
    return p ? { r: p, color: selectedStanding()?.color ?? '#22c55e' } : null;
  };

  return (
    <div class="h-full relative analysis-full-view">
      <style>{`.analysis-full-view .maplibregl-ctrl-bottom-right { margin-bottom: 16px; margin-right: 8px; }`}</style>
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
      <Show when={editingPlayer()}>
        {p => (
          <Modal isOpen={true} onClose={() => setEditingPlayerId(null)} title={p().members.length > 1 ? 'Edit team' : 'Edit player'} size="sm">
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
                <div class={`${SECTION_LABEL} mb-1.5`}>Members · {p().members.length}</div>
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
                  keepNearby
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
        zoom={2}
        onMapClick={handleMapClick}
        flyTo={flyTo()}
        flyToBounds={flyBounds()}
        // the desktop rail covers the right 21 rem of the map; the sheet the bottom on phones
        flyToPadding={isMobile() ? { top: 140, bottom: 120, left: 40, right: 40 } : { top: 80, bottom: 100, left: 80, right: 380 }}
        showNavigationControl={false}
        targets={targetLabels()}
        onSetTarget={setTargetFromMenu}
        showTargetOption
        showPointOptions
        clickedPoint={clickedPoint()}
        contextMenuExtraOptions={menuExtras()}
        contextStats={contextStats}
        listAName={datasetLabelA() || undefined}
        onIgnorePoint={pt => ignorePoint(pt)}
        onUnignorePoint={pt => unignorePoint(pt)}
        onContextMenuClose={() => {
          setClickedPoint(null);
          setMenuMemberId(null);
        }}
      >
        <MapBridge onMap={setMapRef} onCamera={setCamera} />
        {/* Good spots — under everything else (and under the basemap's labels) */}
        <Show when={showField() && fieldTargets().length > 0}>
          <HashFieldLayer
            id="hash-field"
            targets={fieldTargets()}
            withinKm={fieldLimitKm()}
            fudgeKm={fudgeKm()}
            detail={fieldDetail()}
            opacity={fieldOpacity() / 100}
          />
        </Show>
        <Show when={ringsData()}>{data => <ContourLayer id="hash-rings" data={data()} fillOpacity={0.08} />}</Show>
        {/* Ignored points — visible but benched; right-click to un-ignore */}
        <Show when={showIgnoredPts() && ignoredPointsA().length > 0}>
          <CircleLayer
            id="hash-ignored-a"
            points={ignoredPointsA()}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onContextMenu={handlePointRightClick(true)}
          />
        </Show>
        <Show when={roster.competitors.length > 0 && showIgnoredPts() && rosterIgnoredPoints().length > 0}>
          <CircleLayer
            id="hash-roster-ignored"
            points={rosterIgnoredPoints().map(x => x.point)}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onContextMenu={pt => {
              const hit = rosterIgnoredPoints().find(x => exactKey(x.point) === exactKey(pt));
              if (hit) handleRosterPointMenu(hit.point, hit.compId, hit.memberId);
            }}
          />
        </Show>
        {/* The points where they are — dim: they don't score here */}
        <Show when={showPoints() && !rosterActive()}>
          <CircleLayer
            id="hash-dataset-a"
            points={pointsA()}
            color={mapTheme().colorA}
            opacity={selectedIdx() !== null ? 0.2 : 0.35}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={pt => pickFromMap(pt, 'raw')}
            onContextMenu={handlePointRightClick()}
          />
        </Show>
        {/* …and where their hashes land — bright: this is what's scored */}
        <Show when={showHashed() && !rosterActive()}>
          <CircleLayer
            id="hash-landed-a"
            points={hashedDots()}
            color={mapTheme().colorADerived}
            opacity={selectedIdx() !== null ? 0.35 : 0.8}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={pt => pickFromMap(pt, 'hashed')}
          />
        </Show>
        <Show when={rosterActive()}>
          <BatchedCircleLayer
            id="hash-roster-raw"
            groups={rosterRawGroups()}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={(pt, gid) => handleRosterPointClick(pt, gid, 'raw')}
            onContextMenu={(pt, gid) => handleRosterPointMenu(pt, gid)}
          />
          <BatchedCircleLayer
            id="hash-roster-landed"
            groups={rosterHashedGroups()}
            minPixelRadius={themed(3, 'pointSize')}
            onClick={(pt, gid) => handleRosterPointClick(pt, gid, 'hashed')}
          />
          <BatchedMarkerLayer
            id="hash-roster-best"
            markers={bestMarkers()}
            strokeWidth={2}
            onClick={m => selectCompetitorFromMap(m.id)}
          />
        </Show>
        <Show when={hoverArc()}>
          {arc => <ArcLayer id="hash-hover-arc" start={arc().start} end={arc().end} color={arc().color} width={2} dashArray={[4, 4]} />}
        </Show>
        <MapDisplayOptions layers={layers()} />
        <BatchedArcLayer id="hash-top-arcs" arcs={topArcs()} width={1.5} opacity={0.5} />
        <BatchedArcLayer id="hash-all-arcs" arcs={allArcs()} width={1.2} opacity={0.35} />
        <Show when={showZone() && antipode()}>
          <MarkerLayer id="hash-antipode" points={[antipode()!]} color="#a855f7" size={8} />
          <AntipodeZoneCircle center={antipode()!} radiusKm={antipodeRadius()} />
        </Show>
        {/* The selected submission: where it is ┄ where it lands → the target */}
        <Show when={selectedStory()}>
          {s => (
            <>
              <ArcLayer id="hash-sel-jump" start={s().r.point} end={s().r.hashed} color={s().color} width={1.5} dashArray={[1, 3]} opacity={0.7} />
              <ArcLayer id="hash-sel-arc" start={s().r.hashed} end={s().r.nearestPoint} color={s().color} width={3} dashArray={[4, 4]} />
              <MarkerLayer id="hash-sel-pt" points={[s().r.point]} color={s().color} size={themed(8, 'highlightSize')} opacity={0.7} />
              <MarkerLayer id="hash-sel-landed" points={[s().r.hashed]} color={s().color} size={themed(11, 'highlightSize')} />
            </>
          )}
        </Show>
        {/* Spots' cells, and the patch around each a photo can be fudged from */}
        <GeoJsonAreaLayer id="hash-patches" data={spotPatches().patches} color={SPOT_COLOR} fillOpacity={0.08} lineWidth={1.5} lineOpacity={0.7} />
        <GeoJsonAreaLayer id="hash-cells" data={spotPatches().cells} color={SPOT_COLOR} fillOpacity={0.3} lineWidth={1} lineOpacity={0.8} />
        {/* Perfect spots: go here, and it lands the best a hash can */}
        <Show when={showPerfect() && perfect()}>
          {p => (
            <MarkerLayer
              id="hash-perfect"
              points={p().spots.map(s => s.cell)}
              color={SPOT_COLOR}
              size={themed(7, 'highlightSize')}
              strokeWidth={2}
            />
          )}
        </Show>
        {/* Max-points spots near your photos: a short line from each photo to its spot */}
        <Show when={showNear() && nearSpots().length > 0}>
          <BatchedArcLayer
            id="hash-near-links"
            arcs={nearSpots().map(s => ({ start: s.photoPoint, end: s.cell, color: SPOT_COLOR }))}
            width={1.5}
            opacity={0.6}
            dashArray={[2, 2]}
          />
          <MarkerLayer
            id="hash-near"
            points={nearSpots().map(s => s.cell)}
            color={SPOT_COLOR}
            size={themed(6, 'highlightSize')}
            strokeWidth={2}
            onClick={(_pt, _pos, i) => {
              const s = nearSpots()[i];
              if (s) focusSpot({ ...s, where: 'photo', from: s.photoPoint, fromKm: s.fromKm }, false);
            }}
          />
        </Show>
        {/* A found spot: where it came from, its jump, and its landing */}
        <Show when={found()}>
          {f => (
            <>
              <Show when={f().from}>
                {from => <ArcLayer id="hash-found-from" start={from()} end={f().cell} color={SPOT_COLOR} width={2.5} />}
              </Show>
              <ArcLayer id="hash-found-jump" start={f().cell} end={f().hashed} color={SPOT_COLOR} width={1.5} dashArray={[1, 3]} opacity={0.7} />
              <Show when={store.validTargets()[0]}>
                {t => <ArcLayer id="hash-found-arc" start={f().hashed} end={t().coord} color={SPOT_COLOR} width={2} dashArray={[4, 4]} />}
              </Show>
              <MarkerLayer id="hash-found" points={[f().cell]} color={SPOT_COLOR} size={themed(11, 'highlightSize')} strokeWidth={3} />
              <MarkerLayer id="hash-found-landed" points={[f().hashed]} color={SPOT_COLOR} size={themed(8, 'highlightSize')} opacity={0.8} />
            </>
          )}
        </Show>
        <PinLayer
          id="hash-targets"
          points={showTargets() ? targetMarkers() : []}
          color={mapTheme().targetColor}
          height={Math.round(themed(34, 'targetSize'))}
        />
      </MapComponent>

      <Show when={pickingTargetId()}>
        <div class="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-accent-red text-white text-xs font-medium px-4 py-2 rounded-full shadow-2xl">
          Click the map to set the target
          <span class="opacity-70"> · Esc to cancel</span>
        </div>
      </Show>

      {/* ══ DESKTOP: one right rail — setup, reverse hash, standings ══ */}
      <Show when={!isMobile()}>
        {/* Hash speed: top left, under the map's own buttons (whose menus open over it) */}
        <Show when={fieldTargets().length > 0}>
          <div class="absolute left-2 top-12 z-[5] max-w-[calc(100vw-22rem)] pointer-events-none">
            <HashSpeedPanel
              open={speedOpen()}
              onToggle={() => setSpeedOpen(o => !o)}
              scoring={() => scoring}
              targets={fieldTargets}
              maxKm={maxKm}
            />
          </div>
        </Show>
        <div class="absolute right-2 top-2 bottom-14 z-20 w-80 max-w-[calc(100vw-1rem)] flex flex-col gap-2 items-end pointer-events-none">
          <div class="w-full shrink-0 pointer-events-auto">
            {/* Mounted while collapsed: the dataset picker loads on mount */}
            <Show when={setupCollapsed()}>{setupPill()}</Show>
            <div class={{ hidden: setupCollapsed() }}>{setupPanel('max-h-[56vh]')}</div>
          </div>
          <div class="w-full shrink-0 pointer-events-auto">{reversePanel()}</div>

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
                    {rosterActive() ? rosterNoun() : 'Hashed'} · {rosterActive() ? roster.competitors.length : rankedCount()}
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
                  <Show when={!rosterActive() && pointsA().length > MAX_ROWS}>
                    <span class="text-[10px] text-text-muted">top {MAX_ROWS}</span>
                  </Show>
                  <div class="ml-auto flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    {exportActions()}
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

        {/* Bottom strip: the selection, or a setup nudge */}
        <div class="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-24rem)]">
          <Show
            when={selectedStory()}
            fallback={
              <Show when={!setupComplete()}>
                <div class={`${PANEL} px-4 py-2 text-xs text-text-secondary`}>{nudgeCopy()}</div>
              </Show>
            }
          >
            {s => (
              <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                <span class="w-2 h-2 rounded-full shrink-0" style={{ background: s().color }} />
                <Show when={rosterActive() && selectedStanding()}>
                  <span class="text-text-primary truncate">{selectedStanding()!.competitor.name}</span>
                </Show>
                <span class="truncate text-text-muted text-xs">
                  <FlagText text={titleOf(s().r.point) ?? placeOf(s().r.point)} />
                </span>
                <span class="text-text-muted text-xs shrink-0">→</span>
                <span class="truncate text-text-muted text-xs">
                  <FlagText text={placeOf(s().r.hashed)} />
                </span>
                <span class="text-xs text-text-secondary tabular-nums shrink-0 font-medium">{formatDistance(s().r.distanceToTarget)}</span>
                <button
                  class="text-[11px] px-2 py-1 rounded-md bg-white/5 text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                  onClick={() => void copyText(s().r.submit.text, 'strip')}
                >
                  {copyLabel('strip')}
                </button>
                <button
                  class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 shrink-0"
                  title="Clear selection"
                  onClick={() => {
                    setSelectedIdx(null);
                    selectCompetitor(null);
                  }}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* ══ MOBILE: setup bar on top, reverse hash + standings as a bottom sheet ══ */}
      <Show when={isMobile()}>
        <div class="absolute left-2 right-2 top-14 z-20">
          <Show when={setupCollapsed()}>{setupPill()}</Show>
          <div class={{ hidden: setupCollapsed() }}>{setupPanel('max-h-[60vh]')}</div>
          <Show when={setupCollapsed() && fieldTargets().length > 0}>
            <div class="mt-2">
              <HashSpeedPanel
                open={speedOpen()}
                onToggle={() => setSpeedOpen(o => !o)}
                scoring={() => scoring}
                targets={fieldTargets}
                maxKm={maxKm}
              />
            </div>
          </Show>
        </div>

        <div class="absolute inset-x-0 bottom-0 z-20">
          <div class="bg-bg-secondary/95 backdrop-blur-md border-t border-white/10 rounded-t-2xl shadow-2xl">
            <button class="w-full px-4 pt-2 pb-2" onClick={() => setSheetOpen(o => !o)}>
              <div class="mx-auto w-9 h-1 rounded-full bg-white/20 mb-2" />
              <div class="flex items-center gap-2">
                <span class={SECTION_LABEL}>
                  {hasResults() ? `${rosterActive() ? rosterNoun() : 'Hashed'} · ${rosterActive() ? roster.competitors.length : rankedCount()}` : 'Reverse hash'}
                </span>
                <Show when={selectedStory()}>
                  {s => <span class="text-xs text-text-primary truncate">· {formatDistance(s().r.distanceToTarget)}</span>}
                </Show>
                <Show when={hasResults()}>
                  <span class="ml-auto" onClick={e => e.stopPropagation()}>{exportActions()}</span>
                </Show>
                <svg
                  class={`w-3.5 h-3.5 text-text-muted transition-transform ${hasResults() ? '' : 'ml-auto'} ${sheetOpen() ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
                </svg>
              </div>
            </button>
            <Show when={sheetOpen()}>
              <div class="max-h-[42vh] overflow-y-auto px-1.5 pb-3 space-y-2">
                <div class="rounded-xl bg-white/5">{reversePanel()}</div>
                <div class="space-y-0.5">{resultRows()}</div>
              </div>
            </Show>
          </div>
        </div>

        <Show when={!setupComplete() && !sheetOpen()}>
          <div class="absolute bottom-16 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-1.5rem)]">
            <div class={`${PANEL} px-3 py-2 text-[11px] text-text-secondary text-center`}>{nudgeCopy()}</div>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export default HashProximity;
