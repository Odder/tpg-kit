import { type JSX, Portal } from '@solidjs/web';
import { createDeferred, createEffect, createSignal, For, Show } from 'solid-js';
import { formatCoordinate, googleMapsUrl } from '@tpg-kit/geo';
import { copyToClipboard } from '@tpg-kit/browser';
import { getDistance, getDistanceToTarget } from '@tpg-kit/geo';
import { identifyLocation, type LocationInfo } from '@tpg-kit/import';
import { isTrackerColumn, trackerRoundsOf } from '@tpg-kit/import';
import { FlagText } from '@tpg-kit/ui';
import { RoundsByServer } from './RoundsByServer';
import { ImagePreview } from '@tpg-kit/ui';
import { isUrl, isImageUrl } from '@tpg-kit/links';
import { useMapSettings } from './settings';
import { buildTemplateData, renderTemplate } from '@tpg-kit/import';
import type { Coordinate, Point, CombinationResult, TargetMode } from '@tpg-kit/geo';

// Base contract shared by everything clickable on the map. Every clickable
// carries `coord` — the canonical marker/region location that all context-menu
// actions (copy coordinates, open in maps, measure, draw circle, set target…)
// operate on. This is what makes actions snap to the marker instead of the
// exact pixel the user clicked, and gives every new clickable the same,
// predictable behaviour for free.
export interface ClickedEntity {
  coord: Coordinate;
}

// Context about what was clicked
export interface ClickedPoint extends ClickedEntity {
  point: Point;
  listType: 'A' | 'B';
  isIgnored: boolean;
  // Optional overrides for multi-player modes
  customName?: string;
  customColor?: string;
  /** Leaderboard place (1-based) for this player/team, shown as a #rank badge. */
  rank?: number;
}

// Team info for team-based midpoints (Multi-team page)
export interface ClickedMidpointTeam {
  name: string;
  color: string;
  playerAName: string;
  playerBName: string;
}

// Context about a clicked midpoint
export interface ClickedMidpoint extends ClickedEntity {
  result: CombinationResult;
  rank: number; // 0-indexed rank in results
  team?: ClickedMidpointTeam; // Optional team info for Analysis page
}

// Context about a clicked reflection point
export interface ClickedReflection extends ClickedEntity {
  reflectionPoint: Coordinate;
  sourcePoint: Point;
  sourceList: 'A' | 'B'; // Which list the source came from
  distanceFromSource: number; // Distance in km from source to reflection
  isGood: boolean; // Not an antipodal reflection
}

// Context about a clicked editor point (for CSV Editor)
export interface ClickedEditorPoint extends ClickedEntity {
  point: Point;
  index: number;
}

// Context about a clicked Voronoi cell (for showing which point owns a region)
// `coord` (from ClickedEntity) is the click location — a region has no single
// marker, so actions operate on where the user clicked.
export interface ClickedVoronoiCell extends ClickedEntity {
  clickedAt: Coordinate; // Where the user actually clicked (== coord)
  ownerPoint: Point; // The point that owns this Voronoi region
  ownerName?: string; // Player/list name for multi-mode
  ownerColor?: string; // Color for multi-mode
}

// A clickable only one page draws (e.g. a region on its own layer): the page
// renders the info block itself, so the shared menu needn't know what it is.
export interface ClickedCustom extends ClickedEntity {
  render: () => JSX.Element;
}

export interface TargetLabel {
  coord: Coordinate;
  label: string;
  lineEnd?: Coordinate | null;
  mode?: TargetMode;
  circleRadius?: number;
}

/** Page-specific action appended to the context menu (e.g. "Move point here"). */
export interface ContextMenuExtraOption {
  label: string;
  icon: string;
  action: (coord: Coordinate) => void;
  divider?: boolean;
  /** Keyboard shortcut for the same action, shown at the row's end (e.g. "P"). */
  shortcut?: string;
}

/** A labelled stat for the location under the cursor (e.g. the selected metric). */
export interface CoordinateStat {
  label: string;
  value: string;
  /** Colour the value: good news, or a caution. */
  tone?: 'good' | 'warn';
}

interface ContextMenuProps {
  position: { x: number; y: number } | null;
  coordinate: Coordinate | null;
  targets?: TargetLabel[]; // Targets with labels for distance display
  clickedPoint?: ClickedPoint | null; // If a source/secondary point was clicked
  clickedMidpoint?: ClickedMidpoint | null; // If a midpoint was clicked
  clickedReflection?: ClickedReflection | null; // If a reflection point was clicked
  clickedEditorPoint?: ClickedEditorPoint | null; // If an editor point was clicked
  clickedVoronoiCell?: ClickedVoronoiCell | null; // If a Voronoi cell was right-clicked
  clickedCustom?: ClickedCustom | null; // If a page-owned clickable was clicked
  onClose: () => void;
  onMeasureFrom?: (coord: Coordinate) => void; // Start measuring distance from here
  onDrawCircleAt?: (coord: Coordinate) => void; // Start drawing a radius circle here
  onSetTarget?: (coord: Coordinate) => void;
  onSetPointA?: (coord: Coordinate) => void;
  onSetPointB?: (coord: Coordinate) => void;
  onAddToListA?: (coord: Coordinate) => void;
  onAddToListB?: (coord: Coordinate) => void;
  onAddToDataset?: (coord: Coordinate) => void; // For Reflection mode
  onIgnorePoint?: (point: Point, listType: 'A' | 'B') => void;
  onUnignorePoint?: (point: Point, listType: 'A' | 'B') => void;
  onSelectMidpoint?: (rank: number) => void;
  onFilterByPoint?: (point: Point, listType: 'A' | 'B') => void;
  onEditPoint?: (index: number) => void; // For CSV Editor
  onDeletePoint?: (index: number) => void; // For CSV Editor
  showTargetOption?: boolean;
  showPointOptions?: boolean;
  showListOptions?: boolean;
  showDatasetOption?: boolean; // For Reflection mode
  listAName?: string;
  listBName?: string;
  /** Page-specific actions appended after the built-in options. */
  extraOptions?: ContextMenuExtraOption[];
  /** Stat for the location under the cursor (e.g. the selected auto-weight metric). */
  coordinateInfo?: (coord: Coordinate) => CoordinateStat | null;
  /** Extra lines under "X to Target" for a right-clicked point (its own coordinates) or place. */
  contextStats?: (coord: Coordinate, point: Point | null) => CoordinateStat[];
}

interface MenuItem {
  label: string;
  icon: string;
  iconColor?: string; // If set, renders a colored dot instead of the icon string
  action: () => void;
  divider?: boolean;
  shortcut?: string;
}

// ─── Metadata display helpers ───

/** Convert snake_case/camelCase keys to readable labels */
function formatMetadataLabel(key: string): string {
  return key
    .replace(/[_-]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Known metadata keys that map to friendly labels and icons */
const METADATA_DISPLAY: Record<string, { label: string; icon: string }> = {
  count: { label: 'Times used', icon: '#️⃣' },
  occurrences: { label: 'Occurrences', icon: '🔁' },
  channel: { label: 'Channel', icon: '📺' },
  tpg: { label: 'TPG', icon: '🏆' },
  tpg_name: { label: 'TPG', icon: '🏆' },
  game: { label: 'Game', icon: '🎮' },
  date: { label: 'Date', icon: '📅' },
  submitted_at: { label: 'Submitted', icon: '📅' },
  round: { label: 'Round', icon: '🔄' },
  season: { label: 'Season', icon: '📅' },
  score: { label: 'Score', icon: '⭐' },
  'scored as': { label: 'Scored as', icon: '🎯' },
  server: { label: 'Server', icon: '💬' },
  discord_server: { label: 'Server', icon: '💬' },
};

/** Keys to skip displaying (internal/coordinate fields) */
const HIDDEN_METADATA_KEYS = new Set(['lat', 'lng', 'lon', 'latitude', 'longitude', 'radius', 'description', 'name', 'title']);

/** Does a point have anything for PointMetadata to show? */
const hasPointMetadata = (point: Point) => (point.metadata && Object.keys(point.metadata).length > 0) || (point.occurrences && point.occurrences.length > 0);

/** Compact metadata + occurrences display for point context menu */
function PointMetadata(props: { point: Point }) {
  // A dataset point carries its tracker rounds as a column; they list exactly
  // like a tracker point's own.
  const occurrences = () => trackerRoundsOf(props.point);
  const metaEntries = () => {
    const metadata = props.point.metadata;
    if (!metadata) return [];
    const result: Array<{ label: string; value: string; icon: string }> = [];
    for (const [key, value] of Object.entries(metadata)) {
      const lowerKey = key.toLowerCase();
      if (HIDDEN_METADATA_KEYS.has(lowerKey)) continue;
      if (isTrackerColumn(key, value)) continue;
      // Skip "count" and "server" when we have occurrences — the grouped
      // occurrence list below already shows the rounds, grouped per server.
      const hasOccurrences = occurrences().length > 0;
      if (lowerKey === 'count' && hasOccurrences) continue;
      if ((lowerKey === 'server' || lowerKey === 'discord_server') && hasOccurrences) continue;
      const strValue = String(value);
      if (!strValue || strValue === '0') continue;
      if (typeof value === 'string' && isUrl(value)) continue;

      const display = METADATA_DISPLAY[lowerKey];
      result.push({
        label: display?.label || formatMetadataLabel(key),
        value: strValue,
        icon: display?.icon || '·',
      });
    }
    return result;
  };

  const hasContent = () => metaEntries().length > 0 || occurrences().length > 0;

  return (
    <Show when={hasContent()}>
      {/* Capped: a long value truncates instead of stretching the whole menu */}
      <div class="pt-1.5 mt-1 border-t border-white/5 space-y-0.5 max-w-56">
        {/* Metadata key-value pairs */}
        <For each={metaEntries()}>
          {(entry) => (
            <div class="flex items-center gap-1.5 text-[11px]">
              <span class="flex-shrink-0 w-4 text-center opacity-60">{entry.icon}</span>
              <span class="text-text-muted shrink-0">{entry.label}</span>
              <span class="text-text-secondary font-medium truncate min-w-0" title={entry.value}>
                {entry.value}
              </span>
            </div>
          )}
        </For>

        {/* Occurrence history, grouped per server */}
        <Show when={occurrences().length > 0}>
          <RoundsByServer occurrences={occurrences()} limit={3} />
        </Show>
      </div>
    </Show>
  );
}

/** A page's extra lines in the menu header (see `contextStats`). */
function ContextStats(props: { stats: CoordinateStat[] }) {
  // The page works these out anew for every place and at every change of what it reads: a line is its
  // place among them, so it stays and its words follow.
  return (
    <For each={props.stats} keyed={false}>
      {(s) => (
        <div class="text-xs">
          <span class="text-text-muted">{s().label}: </span>
          <span
            class={`font-medium tabular-nums ${s().tone === 'good' ? 'text-accent-green' : s().tone === 'warn' ? 'text-accent-orange' : 'text-text-primary'}`}
          >
            {s().value}
          </span>
        </div>
      )}
    </For>
  );
}

export function ContextMenu(props: ContextMenuProps) {
  const { settings, mapTheme, formatDistance } = useMapSettings();
  // Helper: compute distance from coord to a single target entry (respecting mode)
  function targetDistance(coord: Coordinate, t: TargetLabel): number {
    const mode = t.mode ?? 'point';
    return getDistanceToTarget(coord, t.coord, mode, t.lineEnd, t.circleRadius).distance;
  }

  // Helper: find closest target from array
  function closestTarget(coord: Coordinate): { distance: number; label: string } | null {
    const targets = props.targets;
    if (!targets || targets.length === 0) return null;
    let best: { distance: number; label: string } | null = null;
    for (const t of targets) {
      const d = targetDistance(coord, t);
      if (!best || d < best.distance) {
        best = { distance: d, label: t.label };
      }
    }
    return best;
  }

  // Helper: check if a coordinate is near any target (~1km)
  function matchedTargetLabel(coord: Coordinate): string | null {
    const targets = props.targets;
    if (!targets || targets.length === 0) return null;
    for (const t of targets) {
      if (getDistance(coord, t.coord) < 1) return t.label;
    }
    return null;
  }

  const [copied, setCopied] = createSignal<string | null>(null);
  let menuRef: HTMLDivElement | undefined;

  // Close on escape key
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      props.onClose();
    }
  };

  // Close on mousedown/touchstart outside
  const handlePointerDown = (e: MouseEvent | TouchEvent) => {
    if (menuRef && menuRef.contains(e.target as Node)) {
      return;
    }
    props.onClose();
  };

  createEffect(
    () => props.position,
    (position) => {
      let arming: ReturnType<typeof setTimeout> | undefined;
      if (position) {
        document.addEventListener('keydown', handleKeyDown);
        // Delay to prevent immediate close on the triggering right-click / long-press
        arming = setTimeout(() => {
          document.addEventListener('mousedown', handlePointerDown);
          document.addEventListener('touchstart', handlePointerDown, { passive: true });
        }, 100);
      }
      return () => {
        // A menu closed (or moved) within the 100 ms arms nothing after it.
        clearTimeout(arming);
        document.removeEventListener('keydown', handleKeyDown);
        document.removeEventListener('mousedown', handlePointerDown);
        document.removeEventListener('touchstart', handlePointerDown);
      };
    },
  );

  // Touch: a long-press opens the menu UNDER the still-held finger — without
  // this arming delay, lifting the finger "clicks" whatever item lands there.
  // The menu is armed for one opening (its position), 350 ms after it opens.
  const isTouchOpen = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const [armedFor, setArmedFor] = createSignal<{ x: number; y: number } | null>(null);
  const touchArmed = () => !isTouchOpen || armedFor() === props.position;
  createEffect(
    () => props.position,
    (position) => {
      if (!position || !isTouchOpen) return;
      const t = setTimeout(() => setArmedFor(position), 350);
      return () => clearTimeout(t);
    },
  );

  const copyWithFeedback = async (text: string, type: string) => {
    await copyToClipboard(text);
    setCopied(type);
    setTimeout(() => setCopied(null), 1500);
  };

  // The single clickable currently under the context menu, if any. Only one is
  // ever set at a time (pages clear the others), so first-non-null wins. Any
  // new clickable just needs to be added here to get consistent behaviour.
  const clickedEntity = (): ClickedEntity | null =>
    props.clickedPoint ??
    props.clickedMidpoint ??
    props.clickedReflection ??
    props.clickedEditorPoint ??
    props.clickedVoronoiCell ??
    props.clickedCustom ??
    null;

  const menuItems = (): MenuItem[] => {
    const coord = props.coordinate;
    if (!coord) return [];

    // Every clickable carries its canonical `coord`, so actions snap to the
    // marker rather than the exact pixel clicked. Falls back to the raw click
    // location for empty-map clicks.
    const effectiveCoord: Coordinate = clickedEntity()?.coord ?? coord;

    const items: MenuItem[] = [
      {
        label: copied() === 'coords' ? 'Copied!' : 'Copy coordinates',
        icon: '📋',
        action: () => copyWithFeedback(formatCoordinate(effectiveCoord.lat, effectiveCoord.lng, 6), 'coords'),
      },
      {
        label: copied() === 'gmaps' ? 'Copied!' : 'Copy Google Maps URL',
        icon: '🗺️',
        action: () => copyWithFeedback(googleMapsUrl(effectiveCoord.lat, effectiveCoord.lng), 'gmaps'),
      },
      {
        label: 'Open in Google Maps',
        icon: '🌐',
        action: () => window.open(googleMapsUrl(effectiveCoord.lat, effectiveCoord.lng), '_blank'),
      },
    ];

    // Map tools — available on every menu, every page
    if (props.onMeasureFrom) {
      items.push({
        label: 'Measure distance',
        icon: '📏',
        action: () => {
          props.onMeasureFrom!(effectiveCoord);
          props.onClose();
        },
        divider: true,
      });
    }
    if (props.onDrawCircleAt) {
      items.push({
        label: 'Draw radius circle',
        icon: '⭕',
        action: () => {
          props.onDrawCircleAt!(effectiveCoord);
          props.onClose();
        },
      });
    }

    // Page-specific extras (e.g. Host review: "Move point here")
    for (const option of props.extraOptions ?? []) {
      items.push({
        label: option.label,
        icon: option.icon,
        divider: option.divider,
        shortcut: option.shortcut,
        action: () => {
          option.action(effectiveCoord);
          props.onClose();
        },
      });
    }

    // Add target option if applicable
    if (props.showTargetOption && props.onSetTarget) {
      items.push({
        label: 'Set as target',
        icon: '🎯',
        action: () => {
          props.onSetTarget!(effectiveCoord);
          props.onClose();
        },
        divider: true,
      });
    }

    // Add point options for midpoint mode
    if (props.showPointOptions) {
      if (props.onSetPointA) {
        items.push({
          label: 'Set as Point A',
          icon: '',
          iconColor: mapTheme().colorA,
          action: () => {
            props.onSetPointA!(effectiveCoord);
            props.onClose();
          },
          divider: true,
        });
      }
      if (props.onSetPointB) {
        items.push({
          label: 'Set as Point B',
          icon: '',
          iconColor: mapTheme().colorB,
          action: () => {
            props.onSetPointB!(effectiveCoord);
            props.onClose();
          },
        });
      }
    }

    // Add list options for finder mode (only when NOT clicking an existing point)
    if (props.showListOptions && !props.clickedPoint) {
      if (props.onAddToListA) {
        items.push({
          label: `Add to ${props.listAName || 'List A'}`,
          icon: '',
          iconColor: mapTheme().colorA,
          action: () => {
            props.onAddToListA!(effectiveCoord);
            props.onClose();
          },
          divider: true,
        });
      }
      if (props.onAddToListB) {
        items.push({
          label: `Add to ${props.listBName || 'List B'}`,
          icon: '',
          iconColor: mapTheme().colorB,
          action: () => {
            props.onAddToListB!(effectiveCoord);
            props.onClose();
          },
        });
      }
    }

    // Add dataset option for reflection mode
    if (props.showDatasetOption && props.onAddToDataset) {
      items.push({
        label: 'Add to dataset',
        icon: '📍',
        action: () => {
          props.onAddToDataset!(effectiveCoord);
          props.onClose();
        },
        divider: true,
      });
    }

    // Image/link URLs from point metadata
    for (const { label, url } of pointImageUrls()) {
      items.push({
        label,
        icon: label.startsWith('View') ? '🖼️' : '🔗',
        action: () => window.open(url, '_blank'),
        divider: items.length > 0 && items[items.length - 1]?.divider !== true,
      });
    }

    // Point-specific options (when clicking an existing point)
    if (props.clickedPoint) {
      const { point, listType, isIgnored } = props.clickedPoint;
      if (!isIgnored && props.onIgnorePoint) {
        items.push({
          label: 'Ignore this point',
          icon: '🚫',
          action: () => {
            props.onIgnorePoint!(point, listType);
            props.onClose();
          },
          divider: true,
        });
      }
      if (isIgnored && props.onUnignorePoint) {
        items.push({
          label: 'Include this point',
          icon: '✓',
          action: () => {
            props.onUnignorePoint!(point, listType);
            props.onClose();
          },
          divider: true,
        });
      }
      if (props.onFilterByPoint) {
        items.push({
          label: `Show midpoints using this`,
          icon: '🔍',
          action: () => {
            props.onFilterByPoint!(point, listType);
            props.onClose();
          },
        });
      }
    }

    // Midpoint-specific options
    if (props.clickedMidpoint) {
      const { result, rank, team } = props.clickedMidpoint;
      items.push({
        label: copied() === 'tpg' ? 'Copied!' : 'Copy TPG string',
        icon: '📝',
        action: async () => {
          const pointA = result.pointA as Point;
          const pointB = result.pointB as Point;
          const [locA, locB, locMid] = await Promise.all([
            identifyLocation(pointA.lat, pointA.lng),
            identifyLocation(pointB.lat, pointB.lng),
            identifyLocation(result.midpoint.lat, result.midpoint.lng),
          ]);
          const data = buildTemplateData({
            result,
            rank,
            team,
            listAName: props.listAName,
            listBName: props.listBName,
            locations: { pointA: locA, pointB: locB, midpoint: locMid },
          });
          const template = settings().tpgCopyTemplate;
          const text = renderTemplate(template, data);
          await copyWithFeedback(text, 'tpg');
        },
        divider: true,
      });

      if (props.onSelectMidpoint) {
        items.push({
          label: 'Select this result',
          icon: '✓',
          action: () => {
            props.onSelectMidpoint!(props.clickedMidpoint!.rank);
            props.onClose();
          },
        });
      }
    }

    // Editor point-specific options (CSV Editor)
    if (props.clickedEditorPoint) {
      const { index } = props.clickedEditorPoint;
      if (props.onEditPoint) {
        items.push({
          label: 'Edit name',
          icon: '✏️',
          action: () => {
            props.onEditPoint!(index);
            props.onClose();
          },
          divider: true,
        });
      }
      if (props.onDeletePoint) {
        items.push({
          label: 'Delete point',
          icon: '🗑️',
          action: () => {
            props.onDeletePoint!(index);
            props.onClose();
          },
        });
      }
    }

    return items;
  };

  // Collect image/link URLs from clicked point metadata for menu actions
  const pointImageUrls = (): Array<{ label: string; url: string }> => {
    const point = props.clickedPoint?.point ?? props.clickedEditorPoint?.point;
    if (!point?.metadata) return [];
    const urls: Array<{ label: string; url: string }> = [];
    for (const [key, value] of Object.entries(point.metadata)) {
      if (typeof value !== 'string') continue;
      if (/^https?:\/\/.+/i.test(value)) {
        const isImage = /\.(jpg|jpeg|png|gif|webp|svg|bmp|avif)|image|img|photo|pic/i.test(value) || /image|img|photo|pic|source|src|url/i.test(key);
        urls.push({
          label: isImage ? `View image` : `Open ${formatMetadataLabel(key)}`,
          url: value,
        });
      }
    }
    return urls;
  };

  /**
   * The open menu. Its three place lookups are made here, with the menu, and go when it closes: a lookup
   * still on its way then is dropped with the menu it was for, and the next opening asks afresh. Each is
   * null until its first answer, and keeps the last answer while the next one loads (the menu moved
   * while open): the menu opens at once and its place names fill in.
   */
  function OpenMenu() {
    // Look up location lazily when needed
    const locationInfo = createDeferred<LocationInfo | null>(
      () => {
        const coord = props.coordinate;
        if (!coord) return null;

        // For clicked points without location - lazy load it using the POINT's coordinates
        if (props.clickedPoint && !props.clickedPoint.point.location) {
          const pt = props.clickedPoint.point;
          return identifyLocation(pt.lat, pt.lng);
        }

        // For clicked editor points without location - lazy load it using the POINT's coordinates
        if (props.clickedEditorPoint && !props.clickedEditorPoint.point.location) {
          const pt = props.clickedEditorPoint.point;
          return identifyLocation(pt.lat, pt.lng);
        }

        // For plain map clicks (not points/midpoints/reflections/editor points)
        if (!props.clickedPoint && !props.clickedMidpoint && !props.clickedReflection && !props.clickedEditorPoint) {
          return identifyLocation(coord.lat, coord.lng);
        }
        return null;
      },
      { loadingValue: null },
    );

    // Lazy-loaded locations for midpoint source points
    const midpointLocations = createDeferred<{
      pointA: LocationInfo | null;
      pointB: LocationInfo | null;
      midpoint: LocationInfo | null;
    } | null>(
      () => {
        const midpoint = props.clickedMidpoint;
        if (!midpoint) return null;

        const { result } = midpoint;
        const pointA = result.pointA as Point;
        const pointB = result.pointB as Point;

        // Check which locations need loading
        const needsPointA = !pointA.location;
        const needsPointB = !pointB.location;
        const needsMidpoint = !('location' in result.midpoint && result.midpoint.location);

        if (!needsPointA && !needsPointB && !needsMidpoint) return null; // All locations already available

        // Batch load all needed locations
        return Promise.all([
          needsPointA ? identifyLocation(pointA.lat, pointA.lng) : Promise.resolve(null),
          needsPointB ? identifyLocation(pointB.lat, pointB.lng) : Promise.resolve(null),
          needsMidpoint ? identifyLocation(result.midpoint.lat, result.midpoint.lng) : Promise.resolve(null),
        ]).then(([locA, locB, locMid]) => ({
          pointA: locA,
          pointB: locB,
          midpoint: locMid,
        }));
      },
      { loadingValue: null },
    );

    // Lazy-loaded locations for Voronoi cell (clicked location + owner point location)
    const voronoiLocations = createDeferred<{
      clickedAt: LocationInfo | null;
      ownerPoint: LocationInfo | null;
    } | null>(
      () => {
        const voronoi = props.clickedVoronoiCell;
        if (!voronoi) return null;

        const { clickedAt, ownerPoint } = voronoi;
        const needsClickedAt = true; // Always load where user clicked
        const needsOwnerPoint = !ownerPoint.location;

        return Promise.all([
          needsClickedAt ? identifyLocation(clickedAt.lat, clickedAt.lng) : Promise.resolve(null),
          needsOwnerPoint ? identifyLocation(ownerPoint.lat, ownerPoint.lng) : Promise.resolve(null),
        ]).then(([locClicked, locOwner]) => ({
          clickedAt: locClicked,
          ownerPoint: locOwner,
        }));
      },
      { loadingValue: null },
    );

    // Portal to <body> so the fixed-position menu is anchored to the viewport.
    // Some pages (e.g. the public leaderboard) wrap the map in a transformed
    // ancestor — a CSS transform makes `position: fixed` resolve against that
    // ancestor instead, which threw the menu far from the click.
    return (
      <Portal>
        <div
          ref={(el) => {
            menuRef = el;
            // After mount, adjust position if menu overflows viewport
            requestAnimationFrame(() => {
              if (!el) return;
              const rect = el.getBoundingClientRect();
              const vw = window.innerWidth;
              const vh = window.innerHeight;
              if (rect.right > vw - 8) {
                el.style.left = `${Math.max(8, vw - rect.width - 8)}px`;
              }
              if (rect.bottom > vh - 8) {
                el.style.top = `${Math.max(8, vh - rect.height - 8)}px`;
              }
            });
          }}
          class="fixed z-[9999] bg-bg-secondary border border-white/10 rounded-lg shadow-xl py-1 min-w-48 max-w-[calc(100vw-16px)] max-h-[80vh] overflow-y-auto"
          style={{
            left: `${props.position!.x}px`,
            top: `${props.position!.y}px`,
            'pointer-events': touchArmed() ? 'auto' : 'none',
          }}
        >
          {/* Header - shows context-specific info */}
          <div class="px-3 py-2 border-b border-white/10">
            {/* Midpoint info */}
            <Show when={props.clickedMidpoint}>
              {(() => {
                const { result, rank, team } = props.clickedMidpoint!;
                const pointA = result.pointA as Point;
                const pointB = result.pointB as Point;
                const pointAName = 'description' in pointA ? pointA.description : null;
                const pointBName = 'description' in pointB ? pointB.description : null;

                // Use existing location or lazy-loaded location
                const lazyLocs = midpointLocations();
                const pointALocation = () => pointA.location || lazyLocs?.pointA?.formatted;
                const pointBLocation = () => pointB.location || lazyLocs?.pointB?.formatted;
                const midpointLoc = () => ('location' in result.midpoint ? result.midpoint.location : null) || lazyLocs?.midpoint?.formatted;

                // For team mode, use player names as primary identifier
                const displayNameA = team?.playerAName || pointAName;
                const displayNameB = team?.playerBName || pointBName;

                return (
                  <div class="space-y-2">
                    {/* Team header - only for team mode */}
                    <Show when={team}>
                      <div class="flex items-center gap-2">
                        <div class="w-3 h-3 rounded-full flex-shrink-0" style={{ background: team!.color }} />
                        <span class="text-sm font-semibold text-text-primary">{team!.name}</span>
                      </div>
                    </Show>

                    {/* Rank and distance */}
                    <div class="flex items-center justify-between">
                      <span class="text-xs font-semibold text-accent-green">#{rank + 1}</span>
                      <span class="text-xs font-medium text-accent-green">
                        {result.distanceToTarget !== undefined ? formatDistance(result.distanceToTarget) : formatDistance(result.distanceAB) + ' apart'}
                      </span>
                    </div>

                    {/* Team members with locations */}
                    <div class="space-y-1.5">
                      {/* Player A */}
                      <div class="flex items-start gap-2">
                        <div class="w-2 h-2 rounded-full flex-shrink-0 mt-1" style={{ background: team?.color || mapTheme().colorA }} />
                        <div class="min-w-0 flex-1">
                          <Show when={displayNameA}>
                            <Show when={isImageUrl(displayNameA!)} fallback={<div class="text-xs font-medium text-text-primary truncate">{displayNameA}</div>}>
                              <ImagePreview url={displayNameA!} class="max-h-36" />
                            </Show>
                          </Show>
                          <Show when={pointALocation()}>
                            <div class="text-[11px] text-text-secondary truncate">
                              <FlagText text={pointALocation()} />
                            </div>
                          </Show>
                          <div class="font-mono text-[10px] text-text-muted">{formatCoordinate(pointA.lat, pointA.lng, 6)}</div>
                        </div>
                      </div>

                      {/* Player B */}
                      <div class="flex items-start gap-2">
                        <div class="w-2 h-2 rounded-full flex-shrink-0 mt-1" style={{ background: team?.color || mapTheme().colorB }} />
                        <div class="min-w-0 flex-1">
                          <Show when={displayNameB}>
                            <Show when={isImageUrl(displayNameB!)} fallback={<div class="text-xs font-medium text-text-primary truncate">{displayNameB}</div>}>
                              <ImagePreview url={displayNameB!} class="max-h-36" />
                            </Show>
                          </Show>
                          <Show when={pointBLocation()}>
                            <div class="text-[11px] text-text-secondary truncate">
                              <FlagText text={pointBLocation()} />
                            </div>
                          </Show>
                          <div class="font-mono text-[10px] text-text-muted">{formatCoordinate(pointB.lat, pointB.lng, 6)}</div>
                        </div>
                      </div>
                    </div>

                    {/* Midpoint info */}
                    <div class="pt-1.5 border-t border-white/5 space-y-0.5">
                      <div class="text-[10px] text-text-muted">Midpoint</div>
                      <Show when={midpointLoc()}>
                        <div class="text-xs text-text-secondary">
                          <FlagText text={midpointLoc()} />
                        </div>
                      </Show>
                      <div class="font-mono text-[10px] text-text-muted">{formatCoordinate(result.midpoint.lat, result.midpoint.lng, 6)}</div>
                    </div>
                  </div>
                );
              })()}
            </Show>

            {/* Reflection point info */}
            <Show when={props.clickedReflection && !props.clickedMidpoint}>
              {(() => {
                const refl = props.clickedReflection!;
                const sourceName = refl.sourcePoint.description;
                const isFromA = refl.sourceList === 'A';
                return (
                  <div class="space-y-1.5">
                    <div class="flex items-center justify-between">
                      <span class={`text-xs font-medium ${isFromA ? 'text-cyan-400' : 'text-pink-400'}`}>
                        {isFromA ? 'Ideal B position' : 'Ideal A position'}
                      </span>
                      <Show when={!refl.isGood}>
                        <span class="text-xs text-accent-orange">(far)</span>
                      </Show>
                    </div>
                    <div class="text-[10px] space-y-0.5">
                      <div class="flex items-center gap-1">
                        <span class={isFromA ? 'text-accent-blue' : 'text-accent-purple'}>If {isFromA ? 'A' : 'B'} picks:</span>
                        <span class="text-text-secondary truncate max-w-36">
                          {sourceName || formatCoordinate(refl.sourcePoint.lat, refl.sourcePoint.lng, 4)}
                        </span>
                      </div>
                      <div class="text-text-muted">{isFromA ? 'B' : 'A'} needs to be here to hit target exactly</div>
                      <div class="text-text-muted">Distance: {formatDistance(refl.distanceFromSource)}</div>
                    </div>
                    <div class="font-mono text-xs text-text-secondary">{formatCoordinate(refl.reflectionPoint.lat, refl.reflectionPoint.lng, 6)}</div>
                  </div>
                );
              })()}
            </Show>

            {/* Source/secondary point info */}
            <Show when={props.clickedPoint && !props.clickedMidpoint && !props.clickedReflection}>
              {(() => {
                const { point, listType, isIgnored, customName, customColor, rank } = props.clickedPoint!;
                // Use pre-existing location or lazy-loaded locationInfo
                const displayLocation = () => point.location || locationInfo()?.formatted;
                // Use custom name/color if provided, otherwise fall back to list defaults
                const listName = customName || (listType === 'A' ? props.listAName || 'List A' : props.listBName || 'List B');
                const badgeColor = customColor || (listType === 'A' ? mapTheme().colorA : mapTheme().colorB);
                const bestTarget = () => closestTarget(point);

                return (
                  <div class="space-y-1">
                    {/* Dataset badge */}
                    <div class="flex items-center gap-2">
                      <Show when={rank}>
                        <span class="text-xs font-bold text-accent-green tabular-nums">#{rank}</span>
                      </Show>
                      <div class="w-2 h-2 rounded-full flex-shrink-0" style={{ background: badgeColor }} />
                      <span class="text-xs font-medium text-text-secondary truncate">{listName}</span>
                      <Show when={isIgnored}>
                        <span class="text-[10px] text-accent-red bg-accent-red/10 px-1.5 py-0.5 rounded">ignored</span>
                      </Show>
                    </div>

                    {/* Description — render as an image preview when it's an image URL */}
                    <Show when={point.description}>
                      <Show
                        when={isImageUrl(point.description!)}
                        fallback={<div class="text-sm text-text-primary font-medium truncate max-w-56">{point.description}</div>}
                      >
                        <ImagePreview url={point.description!} class="max-h-44" />
                      </Show>
                    </Show>

                    {/* Location */}
                    <Show when={displayLocation()}>
                      <div class="text-sm text-text-primary font-medium truncate max-w-56">
                        <FlagText text={displayLocation()} />
                      </div>
                    </Show>

                    {/* Coordinates */}
                    <div class="font-mono text-xs text-text-muted">{formatCoordinate(point.lat, point.lng, 6)}</div>

                    {/* Distance to target */}
                    <Show when={bestTarget()}>
                      <div class="text-xs text-accent-green">
                        {formatDistance(bestTarget()!.distance)} to {bestTarget()!.label}
                      </div>
                    </Show>
                    <ContextStats stats={props.contextStats?.(point, point) ?? []} />

                    {/* Point metadata & occurrence history */}
                    <Show when={hasPointMetadata(point)}>
                      <PointMetadata point={point} />
                    </Show>
                  </div>
                );
              })()}
            </Show>

            {/* Editor point info (CSV Editor) */}
            <Show when={props.clickedEditorPoint && !props.clickedMidpoint && !props.clickedReflection && !props.clickedPoint}>
              {(() => {
                const { point } = props.clickedEditorPoint!;
                const displayLocation = () => point.location || locationInfo()?.formatted;
                const bestTarget = () => closestTarget(point);

                return (
                  <div class="space-y-1">
                    {/* The point's own name first, then which dataset it's from */}
                    <div class="flex items-start gap-2">
                      <div class="w-2 h-2 mt-1.5 rounded-full flex-shrink-0 bg-accent-green" />
                      <div class="min-w-0">
                        <div
                          class={`truncate max-w-56 ${point.description ? 'text-sm font-medium text-text-primary' : 'text-xs font-medium text-text-secondary pt-0.5'}`}
                        >
                          {point.description || 'Unnamed point'}
                        </div>
                        <Show when={props.listAName}>
                          <div class="text-[11px] text-text-muted truncate max-w-56">{props.listAName}</div>
                        </Show>
                      </div>
                    </div>

                    {/* Location */}
                    <Show when={displayLocation()}>
                      <div class="text-sm text-text-primary font-medium truncate max-w-56">
                        <FlagText text={displayLocation()} />
                      </div>
                    </Show>

                    {/* Coordinates */}
                    <div class="font-mono text-xs text-text-muted">{formatCoordinate(point.lat, point.lng, 6)}</div>

                    {/* Distance to target */}
                    <Show when={bestTarget()}>
                      <div class="text-xs text-accent-green">
                        {formatDistance(bestTarget()!.distance)} to {bestTarget()!.label}
                      </div>
                    </Show>

                    {/* Point metadata & occurrence history */}
                    <Show when={hasPointMetadata(point)}>
                      <PointMetadata point={point} />
                    </Show>
                  </div>
                );
              })()}
            </Show>

            {/* Voronoi cell info (clicked within a region) */}
            <Show when={props.clickedVoronoiCell && !props.clickedMidpoint}>
              {(() => {
                const voronoi = props.clickedVoronoiCell!;
                const { clickedAt, ownerPoint, ownerName, ownerColor } = voronoi;
                const lazyLocs = voronoiLocations();
                const clickedLocation = () => lazyLocs?.clickedAt?.formatted;
                const ownerLocation = () => ownerPoint.location || lazyLocs?.ownerPoint?.formatted;
                const distanceToOwner = getDistance(clickedAt, ownerPoint);
                const bestTarget = () => closestTarget(clickedAt);

                return (
                  <div class="space-y-2">
                    {/* Where user clicked */}
                    <div class="space-y-1">
                      <div class="text-[10px] text-text-muted uppercase tracking-wide">You clicked</div>
                      <Show when={clickedLocation()}>
                        <div class="text-sm text-text-primary">
                          <FlagText text={clickedLocation()} />
                        </div>
                      </Show>
                      <div class="font-mono text-[10px] text-text-muted">{formatCoordinate(clickedAt.lat, clickedAt.lng, 6)}</div>
                      <Show when={bestTarget()}>
                        <div class="text-xs text-accent-green">
                          {formatDistance(bestTarget()!.distance)} to {bestTarget()!.label}
                        </div>
                      </Show>
                    </div>

                    {/* Divider */}
                    <div class="border-t border-white/10" />

                    {/* Voronoi region owner */}
                    <div class="space-y-1">
                      <div class="text-[10px] text-text-muted uppercase tracking-wide">Closest point</div>
                      <div class="flex items-start gap-2">
                        <div class="w-2 h-2 rounded-full flex-shrink-0 mt-1" style={{ background: ownerColor || mapTheme().colorA }} />
                        <div class="min-w-0 flex-1">
                          <Show when={ownerName}>
                            <div class="text-[10px] text-text-muted">{ownerName}</div>
                          </Show>
                          <Show when={ownerPoint.description}>
                            <div class="text-sm text-text-primary font-medium truncate">{ownerPoint.description}</div>
                          </Show>
                          <Show when={ownerLocation()}>
                            <div class="text-xs text-text-secondary truncate">
                              <FlagText text={ownerLocation()} />
                            </div>
                          </Show>
                          <Show when={!ownerPoint.description && !ownerLocation()}>
                            <div class="text-xs text-text-muted font-mono">{formatCoordinate(ownerPoint.lat, ownerPoint.lng, 4)}</div>
                          </Show>
                          <div class="text-xs text-accent-blue mt-0.5">{formatDistance(distanceToOwner)} away</div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </Show>

            {/* Page-owned clickable — the page draws its own info block */}
            <Show when={props.clickedCustom && !props.clickedMidpoint && !props.clickedPoint}>{props.clickedCustom!.render()}</Show>

            {/* Plain coordinates (empty map click) */}
            <Show
              when={
                !props.clickedPoint &&
                !props.clickedMidpoint &&
                !props.clickedReflection &&
                !props.clickedEditorPoint &&
                !props.clickedVoronoiCell &&
                !props.clickedCustom
              }
            >
              {(() => {
                const targetLabel = () => (props.coordinate ? matchedTargetLabel(props.coordinate) : null);
                const best = () => (props.coordinate ? closestTarget(props.coordinate) : null);
                const stat = () => (props.coordinate && props.coordinateInfo ? props.coordinateInfo(props.coordinate) : null);
                return (
                  <>
                    <Show when={targetLabel()}>
                      <div class="text-xs font-medium text-accent-red mb-1">{targetLabel()}</div>
                    </Show>
                    <Show when={locationInfo()}>
                      <div class="text-sm text-text-primary font-medium">
                        <FlagText text={locationInfo()!.formatted} />
                      </div>
                    </Show>
                    <div class="font-mono text-xs text-text-muted">{formatCoordinate(props.coordinate!.lat, props.coordinate!.lng, 6)}</div>
                    <Show when={stat()}>
                      <div class="text-xs mt-1">
                        <span class="text-text-muted">{stat()!.label}: </span>
                        <span class="text-text-primary font-medium tabular-nums">{stat()!.value}</span>
                      </div>
                    </Show>
                    <Show when={best() && !targetLabel()}>
                      <div class="text-xs text-accent-green mt-1">
                        {formatDistance(best()!.distance)} to {best()!.label}
                      </div>
                    </Show>
                    <ContextStats stats={props.coordinate && props.contextStats ? props.contextStats(props.coordinate, null) : []} />
                  </>
                );
              })()}
            </Show>
          </div>

          {/* Menu items */}
          <div class="py-1">
            {menuItems().map((item, index) => (
              <>
                <Show when={item.divider && index > 0}>
                  <div class="my-1 border-t border-white/10" />
                </Show>
                <button
                  class="w-full px-3 py-2 text-left text-sm text-text-primary hover:bg-white/5 flex items-center gap-2 transition-colors"
                  onClick={item.action}
                >
                  {item.iconColor ? (
                    <span class="inline-block w-4 h-4 rounded-full flex-shrink-0 border border-white/20" style={{ background: item.iconColor }} />
                  ) : (
                    <span>{item.icon}</span>
                  )}
                  <span>{item.label}</span>
                  <Show when={item.shortcut}>
                    <kbd class="ml-auto pl-3 text-[10px] font-sans text-text-muted">
                      <span class="px-1.5 py-0.5 rounded border border-white/15 bg-white/5">{item.shortcut}</span>
                    </kbd>
                  </Show>
                </button>
              </>
            ))}
          </div>
        </div>
      </Portal>
    );
  }

  return (
    <Show when={props.position && props.coordinate}>
      <OpenMenu />
    </Show>
  );
}
