// The worker file's import below is declared in this file, for every program that loads Map.tsx as source.
/// <reference path="./maplibre-worker.d.ts" />
import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from 'solid-js';
import { cell } from '@tpg-kit/solid';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Coordinate, Point } from '@tpg-kit/geo';
import { MapProvider } from './MapContext';
import {
  ContextMenu,
  type ClickedPoint,
  type ClickedMidpoint,
  type ClickedReflection,
  type ClickedEditorPoint,
  type ClickedVoronoiCell,
  type ClickedCustom,
  type TargetLabel,
  type ContextMenuExtraOption,
  type CoordinateStat,
} from './ContextMenu';
import { MapTools, type MapToolsApi, type ToolRequest } from './MapTools';
import { latLng } from './plain';
import { type MapStorage, useMapSettings } from './settings';

// maplibre-gl 6 is an ES module and can't find its own worker file once a bundler has moved it: it is told.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

// Touch devices summon the context menu via tap / long-press; desktop uses
// right-click only (a left-click never opens it).
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

type ProjectionType = 'mercator' | 'globe';
type TileStyleType = 'dark' | 'light' | 'streets' | 'satellite' | 'hybrid' | 'osm-dark' | 'osm' | 'topo';

interface TileStyleOption {
  id: TileStyleType;
  label: string;
  url: string | null; // null means we build a custom style
}

interface TileStyleGroup {
  label: string;
  styles: TileStyleOption[];
}

// Free tile providers, grouped
const TILE_STYLE_GROUPS: TileStyleGroup[] = [
  {
    label: 'CartoDB',
    styles: [
      { id: 'dark', label: 'Dark', url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
      { id: 'light', label: 'Light', url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' },
      { id: 'streets', label: 'Streets', url: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json' },
    ],
  },
  {
    label: 'OSM',
    styles: [
      { id: 'osm-dark', label: 'OSM Dark', url: null },
      { id: 'osm', label: 'OSM', url: null },
      { id: 'topo', label: 'Topo', url: null },
    ],
  },
  {
    label: 'Satellite',
    styles: [
      { id: 'satellite', label: 'Satellite', url: null },
      { id: 'hybrid', label: 'Hybrid', url: null },
    ],
  },
];

// Flat list for lookups
const TILE_STYLES: TileStyleOption[] = TILE_STYLE_GROUPS.flatMap((g) => g.styles);

// Build OSM raster style
function buildOsmStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'osm-raster': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    layers: [{ id: 'osm-tiles', type: 'raster', source: 'osm-raster', minzoom: 0, maxzoom: 19 }],
  };
}

// Build dark OSM style using standard OSM tiles with a dark filter overlay
function buildOsmDarkStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'osm-raster': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    layers: [
      // Dark background behind tiles
      {
        id: 'dark-bg',
        type: 'background',
        paint: { 'background-color': '#000000' },
      },
      // OSM tiles rendered with reduced brightness via raster paint properties
      {
        id: 'osm-tiles',
        type: 'raster',
        source: 'osm-raster',
        minzoom: 0,
        maxzoom: 19,
        paint: {
          'raster-brightness-max': 0.35,
          'raster-saturation': -0.5,
          'raster-contrast': 0.3,
        },
      },
    ],
  };
}

// Build OpenTopoMap raster style
function buildTopoStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'opentopomap': {
        type: 'raster',
        tiles: [
          'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
          'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
          'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
        ],
        tileSize: 256,
        attribution:
          'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="http://viewfinderpanoramas.org">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)',
      },
    },
    layers: [{ id: 'topo-tiles', type: 'raster', source: 'opentopomap', minzoom: 0, maxzoom: 17 }],
  };
}

// Build satellite style using Esri World Imagery (free with attribution)
function buildSatelliteStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'esri-satellite': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        attribution: 'Tiles © Esri — Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
      },
    },
    layers: [
      {
        id: 'satellite-tiles',
        type: 'raster',
        source: 'esri-satellite',
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}

// Build hybrid style: satellite imagery + vector labels/borders overlay
async function buildHybridStyle(): Promise<maplibregl.StyleSpecification> {
  // Fetch the dark-matter style for its label/boundary layers
  const response = await fetch('https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json');
  const darkStyle: maplibregl.StyleSpecification = await response.json();

  // Start with satellite base
  const style = buildSatelliteStyle();

  // Add all CartoDB sources
  for (const [name, source] of Object.entries(darkStyle.sources)) {
    style.sources[name] = source;
  }

  // Add only label, boundary, and place layers from the dark style (skip background/land/water fills)
  const keepPatterns = ['label', 'place', 'boundary', 'border', 'name', 'road', 'admin'];
  for (const layer of darkStyle.layers) {
    const id = layer.id.toLowerCase();
    if (keepPatterns.some((p) => id.includes(p))) {
      style.layers.push(layer);
    }
  }

  return style;
}

interface MapProps {
  center?: Coordinate;
  zoom?: number;
  /**
   * If false, the map will not horizontally tile multiple copies of the
   * world at low zoom levels. Useful for small embedded preview maps where
   * "fit to bounds" can otherwise zoom out far enough to show 2-3 worlds
   * side by side. Defaults to MapLibre's default (true) for backwards
   * compatibility with the main analysis maps.
   */
  renderWorldCopies?: boolean;
  /** Lower bound on the zoom level — pairs with renderWorldCopies for embeds. */
  minZoom?: number;
  /** Show MapLibre's native zoom/compass control (top-right). Default true;
   *  set false for embeds that supply their own / want a cleaner canvas. */
  showNavigationControl?: boolean;
  flyToBounds?: [Coordinate, Coordinate] | null; // Fly to fit these two points
  /** Zoom cap when fitting flyToBounds (default 10). Raise for close-up embeds. */
  flyToMaxZoom?: number;
  /** Room to leave around flyToBounds (default 80 px each side) — e.g. for a rail over the map. */
  flyToPadding?: number | { top: number; bottom: number; left: number; right: number };
  /** Smoothly animate to a center+zoom (unlike `center`/`zoom`, which jump).
   *  Re-applied only when the value changes. Safe across the antimeridian —
   *  it flies to a point, so it never hits the fit-bounds dateline heuristic. */
  flyTo?: { center: Coordinate; zoom: number } | null;
  targets?: TargetLabel[]; // Targets with labels for distance display in context menu
  onMapClick?: (coord: Coordinate, screenPos: { x: number; y: number }) => void;
  onContextMenuClose?: () => void;
  onSetTarget?: (coord: Coordinate) => void;
  onSetPointA?: (coord: Coordinate) => void;
  onSetPointB?: (coord: Coordinate) => void;
  onAddToListA?: (coord: Coordinate) => void;
  onAddToListB?: (coord: Coordinate) => void;
  onAddToDataset?: (coord: Coordinate) => void;
  onIgnorePoint?: (point: Point, listType: 'A' | 'B') => void;
  onUnignorePoint?: (point: Point, listType: 'A' | 'B') => void;
  onSelectMidpoint?: (rank: number) => void;
  onFilterByPoint?: (point: Point, listType: 'A' | 'B') => void;
  onEditPoint?: (index: number) => void; // For CSV Editor
  onDeletePoint?: (index: number) => void; // For CSV Editor
  clickedPoint?: ClickedPoint | null;
  clickedMidpoint?: ClickedMidpoint | null;
  clickedReflection?: ClickedReflection | null;
  clickedEditorPoint?: ClickedEditorPoint | null; // For CSV Editor
  clickedVoronoiCell?: ClickedVoronoiCell | null; // For Voronoi cell right-click
  clickedCustom?: ClickedCustom | null; // For a page-owned clickable (the page renders its info)
  showTargetOption?: boolean;
  showPointOptions?: boolean;
  showListOptions?: boolean;
  showDatasetOption?: boolean;
  listAName?: string;
  listBName?: string;
  /** Page-specific actions appended to the context menu. */
  contextMenuExtraOptions?: ContextMenuExtraOption[];
  /** Stat for the location under the cursor, shown in the context menu header. */
  coordinateInfo?: (coord: Coordinate) => CoordinateStat | null;
  /** Extra lines under "X to Target" for a right-clicked point or place. */
  contextStats?: (coord: Coordinate, point: Point | null) => CoordinateStat[];
  /** Start the polygon-draw (lasso) tool when this changes; `tag` is echoed back. */
  drawRequest?: () => { tag: string; id: number } | null;
  /** Fired when a lasso polygon is finished (≥3 points). */
  onLassoComplete?: (path: Coordinate[], tag: string) => void;
  class?: string;
  children?: JSX.Element;
}

// Load projection preference from localStorage
function loadProjectionPreference(storage: MapStorage): ProjectionType {
  try {
    const saved = storage.getItem('tpg_map_projection');
    if (saved === 'globe' || saved === 'mercator') return saved;
  } catch {}
  return 'mercator';
}

// Load tile style preference from localStorage
function loadTileStylePreference(storage: MapStorage): TileStyleType {
  try {
    const saved = storage.getItem('tpg_map_tile_style');
    if (saved && TILE_STYLES.some((s) => s.id === saved)) return saved as TileStyleType;
  } catch {}
  return 'dark';
}

// Build (fetch or assemble) the base style for a tile id. Uncached.
async function buildBaseStyle(tileStyle: TileStyleType): Promise<maplibregl.StyleSpecification> {
  const styleOption = TILE_STYLES.find((s) => s.id === tileStyle) ?? TILE_STYLES[0];

  if (styleOption.url) {
    const response = await fetch(styleOption.url);
    return await response.json();
  } else if (styleOption.id === 'hybrid') {
    return await buildHybridStyle();
  } else if (styleOption.id === 'osm') {
    return buildOsmStyle();
  } else if (styleOption.id === 'osm-dark') {
    return buildOsmDarkStyle();
  } else if (styleOption.id === 'topo') {
    return buildTopoStyle();
  }
  // Custom style (satellite)
  return buildSatelliteStyle();
}

// Cache base styles by tile id. The CartoDB/hybrid styles require a network
// fetch; caching makes later map creations (e.g. opening another page's map)
// essentially instant instead of re-fetching each time. We hand out a deep
// clone because MapLibre mutates the style object it's given.
// Plain object, not a Map — `Map` is shadowed by this module's component.
const styleCache: Partial<Record<TileStyleType, maplibregl.StyleSpecification>> = {};

function cloneStyle(style: maplibregl.StyleSpecification): maplibregl.StyleSpecification {
  return typeof structuredClone === 'function' ? structuredClone(style) : JSON.parse(JSON.stringify(style));
}

// Return a ready-to-use style (cached + cloned) and optionally add globe projection.
async function getStyle(tileStyle: TileStyleType, projection: ProjectionType): Promise<maplibregl.StyleSpecification> {
  let base = styleCache[tileStyle];
  if (!base) {
    try {
      base = await buildBaseStyle(tileStyle);
      styleCache[tileStyle] = base;
    } catch (err) {
      // Offline, or the basemap's host can't be reached: the map without its basemap. Not
      // cached, so the next map (or style change) tries again.
      console.warn(`[map] couldn't load the ${tileStyle} basemap; showing the map without it`, err);
      base = { version: 8, sources: {}, layers: [] };
    }
  }

  const style = cloneStyle(base);
  if (projection === 'globe') {
    return { ...style, projection: { type: 'globe' } };
  }
  return style;
}

export function Map(props: MapProps) {
  const { storage, onMapCreated } = useMapSettings();
  let containerRef: HTMLDivElement | undefined;
  const [map, setMap] = createSignal<maplibregl.Map | null>(null);
  const [isReady, setIsReady] = createSignal(false);
  // A cell: the signal for the menu, and the same value plainly for MapLibre's movestart handler below.
  const [contextMenuPos, setContextMenuPos, contextMenuPosNow] = cell<{ x: number; y: number } | null>(null);
  const [contextMenuCoord, setContextMenuCoord] = createSignal<Coordinate | null>(null);
  // Measure / draw-circle tools (shared across every map page).
  const [activeTool, setActiveTool] = createSignal<'measure' | 'circle' | 'lasso' | null>(null);
  let toolReqId = 0;
  let toolsApi: MapToolsApi | undefined;

  // The parent's draw request, held until its id changes (a request with the same id again, or
  // none, starts nothing).
  const drawRequest = createMemo<{ tag: string; id: number } | null>((held) => {
    const req = props.drawRequest?.();
    return req && req.id !== held?.id ? req : (held ?? null);
  });
  // The tool to start: the lasso when the parent bumps drawRequest, or what the context menu asks
  // for, whichever came last. `toolReqId` only numbers the requests.
  const [toolRequest, setToolRequest] = createSignal<ToolRequest | null>((asked) => {
    const req = drawRequest();
    return req ? { tool: 'lasso', tag: req.tag, id: ++toolReqId } : (asked ?? null);
  });
  const [projection, setProjection] = createSignal<ProjectionType>(loadProjectionPreference(storage));
  const [tileStyle, setTileStyle] = createSignal<TileStyleType>(loadTileStylePreference(storage));
  const [styleMenuOpen, setStyleMenuOpen] = createSignal(false);
  const [labelsVisible, setLabelsVisible] = createSignal<boolean>(
    (() => {
      try {
        return storage.getItem('tpg_map_labels') !== 'false';
      } catch {
        return true;
      }
    })(),
  );

  function setMapLabelsVisibility(m: maplibregl.Map, visible: boolean) {
    const style = m.getStyle();
    if (!style?.layers) return;
    for (const layer of style.layers) {
      if (layer.type === 'symbol') {
        m.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none');
      }
    }
  }

  function toggleLabels() {
    const next = !labelsVisible();
    setLabelsVisible(next);
    try {
      storage.setItem('tpg_map_labels', String(next));
    } catch {}
    const m = map();
    if (m) setMapLabelsVisibility(m, next);
  }

  // Track last flown-to bounds to avoid re-flying to same location
  let lastFlyBoundsKey: string | null = null;
  // Track last applied center/zoom props for the same reason
  let lastAppliedCenter = '';
  let lastAppliedZoom: number | null = null;
  let lastFlyToKey: string | null = null;

  async function applyStyle(newTileStyle: TileStyleType, newProjection: ProjectionType) {
    const m = map();
    if (!m) return;

    setIsReady(false);
    const newStyle = await getStyle(newTileStyle, newProjection);
    m.setStyle(newStyle);

    m.once('idle', () => {
      if (!labelsVisible()) setMapLabelsVisibility(m, false);
      setIsReady(true);
    });
  }

  async function toggleProjection() {
    const newProjection = projection() === 'mercator' ? 'globe' : 'mercator';
    setProjection(newProjection);
    try {
      storage.setItem('tpg_map_projection', newProjection);
    } catch {}

    await applyStyle(tileStyle(), newProjection);
  }

  async function changeTileStyle(newStyle: TileStyleType) {
    if (newStyle === tileStyle()) return;

    setTileStyle(newStyle);
    setStyleMenuOpen(false);
    try {
      storage.setItem('tpg_map_tile_style', newStyle);
    } catch {}

    await applyStyle(newStyle, projection());
  }

  // Close style menu when clicking outside
  createEffect(styleMenuOpen, (open) => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Element;
      if (!target.closest('[data-style-menu]')) {
        setStyleMenuOpen(false);
      }
    };
    // Delay to prevent immediate close from the opening click
    setTimeout(() => {
      document.addEventListener('click', handleClickOutside);
    }, 0);
    return () => {
      document.removeEventListener('click', handleClickOutside);
    };
  });

  // The cleanup is returned before the first `await`: what comes after one
  // has no owner, and a cleanup registered there never ran, which leaked every
  // map instance (WebGL context, window listeners) on unmount. Removal waits a
  // microtask so the layers' own cleanups still see a live map.
  let disposed = false;
  let liveMap: maplibregl.Map | undefined;
  onSettled(() => {
    void createMap();
    return () => {
      disposed = true;
      const m = liveMap;
      if (m) queueMicrotask(() => m.remove());
    };
  });

  async function createMap() {
    if (!containerRef) return;

    const style = await getStyle(tileStyle(), projection());
    // Unmounted while the style loaded — never build an orphan map.
    if (disposed) return;

    const isMobileWidth = window.innerWidth < 768;

    const mapInstance = new maplibregl.Map({
      container: containerRef,
      style,
      center: [props.center?.lng ?? 0, props.center?.lat ?? 20],
      zoom: props.zoom ?? 3,
      minZoom: props.minZoom,
      // Default true (MapLibre default) — opt-out for embedded previews.
      renderWorldCopies: props.renderWorldCopies ?? true,
      // Disable default attribution — we add our own below so we can control collapsed state
      attributionControl: false,
    });
    liveMap = mapInstance;
    // The map starts at the prop camera — don't re-apply it when the
    // center/zoom effects first run.
    if (props.center) lastAppliedCenter = `${props.center.lat},${props.center.lng}`;
    if (props.zoom !== undefined) lastAppliedZoom = props.zoom;

    // Dev-only handle for debugging/automation (queryRenderedFeatures etc.)
    onMapCreated?.(mapInstance);

    // Add attribution control: on mobile force compact and start collapsed
    const attrCtrl = new maplibregl.AttributionControl({ compact: isMobileWidth });
    mapInstance.addControl(attrCtrl);
    // Force collapsed on mobile. MapLibre's _updateCompact() starts a compact
    // attribution EXPANDED and only minimizes on map interaction — but our
    // embeds auto-fly with no interaction, so the credit stays open and covers
    // the map. Strip the "show" class once the map settles (after init resize
    // + flyTo). A later user tap still re-expands it normally.
    if (isMobileWidth) {
      const collapseAttrib = () => containerRef?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      mapInstance.once('idle', collapseAttrib);
      requestAnimationFrame(collapseAttrib);
    }

    // Add navigation controls (desktop only — overlaps our custom controls on mobile)
    if (!isMobileWidth && props.showNavigationControl !== false) {
      mapInstance.addControl(new maplibregl.NavigationControl(), 'top-right');
    }

    mapInstance.on('load', () => {
      setMap(mapInstance);
      if (!labelsVisible()) setMapLabelsVisibility(mapInstance, false);
      setIsReady(true);
      // The camera props and the layers take the map now, not a microtask after this handler: a
      // shared link's view, below, has to be the last camera call of the load.
      flush();

      // Check for imported view from URL state
      try {
        const viewStr = storage.getItem('tpg_import_view');
        if (viewStr) {
          storage.removeItem('tpg_import_view');
          const view = JSON.parse(viewStr);
          if (view.lat != null && view.lng != null && view.zoom != null) {
            mapInstance.flyTo({ center: [view.lng, view.lat], zoom: view.zoom, duration: 1500 });
          }
        }
      } catch {}
    });

    // Shared handler for opening context menu (used by click, contextmenu, and long-press)
    const openContextMenu = (e: maplibregl.MapMouseEvent) => {
      e.preventDefault();
      const coord = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      setContextMenuCoord(coord);
      setContextMenuPos({
        x: e.originalEvent.clientX,
        y: e.originalEvent.clientY,
      });
    };

    const openContextMenuFromTouch = (lngLat: { lat: number; lng: number }, screenPos: { x: number; y: number }) => {
      setContextMenuCoord(lngLat);
      setContextMenuPos(screenPos);
    };

    // Both left and right click open context menu and notify the page —
    // unless a measure/circle tool is active, in which case the click
    // drives the tool instead.
    mapInstance.on('click', (e) => {
      const coord = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      if (activeTool()) {
        toolsApi?.handleClick(coord);
        return;
      }
      // A layer consumed this click (point selection etc.) — the
      // background click must not double-handle it.
      if ((e.originalEvent as any)._layerHandled) return;
      // Desktop: left-click never opens the menu (right-click does). On
      // touch a tap is the primary way to summon it.
      if (isTouchDevice) {
        openContextMenu(e);
      }
      props.onMapClick?.(coord, { x: e.originalEvent.clientX, y: e.originalEvent.clientY });
    });
    mapInstance.on('contextmenu', (e) => {
      if (activeTool()) {
        e.preventDefault();
        toolsApi?.finishOrCancel();
        return;
      }
      openContextMenu(e);
    });
    // Feed cursor movement to the active tool for live previews.
    mapInstance.on('mousemove', (e) => {
      if (activeTool()) {
        toolsApi?.handlePointer({ lat: e.lngLat.lat, lng: e.lngLat.lng }, e.originalEvent.clientX, e.originalEvent.clientY);
      }
    });

    // Long-press support for touch devices (500ms hold = context menu)
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let longPressTriggered = false;
    const LONG_PRESS_DURATION = 500;
    const LONG_PRESS_MOVE_THRESHOLD = 10; // px

    const canvas = mapInstance.getCanvas();

    canvas.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        longPressTriggered = false;
        const touch = e.touches[0];
        const startX = touch.clientX;
        const startY = touch.clientY;

        longPressTimer = setTimeout(() => {
          longPressTriggered = true;
          // Vibrate for haptic feedback if available
          if (navigator.vibrate) navigator.vibrate(30);

          // Convert screen point to map coordinates
          const point = mapInstance.unproject([startX - canvas.getBoundingClientRect().left, startY - canvas.getBoundingClientRect().top]);
          openContextMenuFromTouch({ lat: point.lat, lng: point.lng }, { x: startX, y: startY });
        }, LONG_PRESS_DURATION);

        // Cancel if finger moves
        const moveHandler = (moveEvt: TouchEvent) => {
          const t = moveEvt.touches[0];
          if (Math.abs(t.clientX - startX) > LONG_PRESS_MOVE_THRESHOLD || Math.abs(t.clientY - startY) > LONG_PRESS_MOVE_THRESHOLD) {
            if (longPressTimer) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
          }
        };
        canvas.addEventListener('touchmove', moveHandler, { once: false });
        canvas.addEventListener(
          'touchend',
          () => {
            if (longPressTimer) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
            canvas.removeEventListener('touchmove', moveHandler);
          },
          { once: true },
        );
      },
      { passive: true },
    );

    // Suppress click after long-press so the menu doesn't immediately close
    canvas.addEventListener(
      'click',
      (e: MouseEvent) => {
        if (longPressTriggered) {
          e.stopPropagation();
          longPressTriggered = false;
        }
      },
      true,
    );

    // Close context menu when map starts moving/dragging. MapLibre fires movestart inside setCenter,
    // fitBounds and the like, so this also runs inside the effects below that move the camera: it
    // asks the plain value, which is current there and which Solid doesn't warn about.
    mapInstance.on('movestart', () => {
      if (contextMenuPosNow()) {
        setContextMenuPos(null);
        setContextMenuCoord(null);
        props.onContextMenuClose?.();
      }
    });
  }

  // Update center/zoom when props change — keyed by value (like
  // lastFlyBoundsKey below) so reactive churn can't re-apply the same
  // camera. Re-applying fires `movestart`, which instantly closes a
  // just-opened context menu and snaps the view back.
  //
  // The camera props are read in each effect's first half, down to their numbers: there the reads
  // are tracked, so a coordinate edited in place in a store moves the camera too.
  createEffect(
    () => ({ m: map(), center: props.center && latLng(props.center) }),
    ({ m, center }) => {
      if (m && center) {
        const key = `${center.lat},${center.lng}`;
        if (key === lastAppliedCenter) return;
        lastAppliedCenter = key;
        m.setCenter([center.lng, center.lat]);
      }
    },
  );

  createEffect(
    () => ({ m: map(), zoom: props.zoom }),
    ({ m, zoom }) => {
      if (m && zoom !== undefined && zoom !== lastAppliedZoom) {
        lastAppliedZoom = zoom;
        m.setZoom(zoom);
      }
    },
  );

  // Fly to fit bounds when flyToBounds changes
  createEffect(
    () => {
      const bounds = props.flyToBounds;
      const padding = props.flyToPadding ?? 80;
      return {
        m: map(),
        bounds: bounds?.[0] && bounds[1] ? ([latLng(bounds[0]), latLng(bounds[1])] as const) : null,
        padding: typeof padding === 'number' ? padding : { ...padding },
        maxZoom: props.flyToMaxZoom ?? 10,
      };
    },
    ({ m, bounds, padding, maxZoom }) => {
      if (!m || !bounds) {
        lastFlyBoundsKey = null;
        return;
      }

      // Create a key to track if bounds actually changed
      const boundsKey = `${bounds[0].lat},${bounds[0].lng},${bounds[1].lat},${bounds[1].lng}`;
      if (boundsKey === lastFlyBoundsKey) return; // Same bounds, don't re-fly
      lastFlyBoundsKey = boundsKey;

      let lng1 = bounds[0].lng;
      let lng2 = bounds[1].lng;
      const lat1 = bounds[0].lat;
      const lat2 = bounds[1].lat;

      // Handle antimeridian crossing: if longitude difference > 180, adjust
      // by shifting the more westerly (smaller) longitude up by 360
      if (Math.abs(lng1 - lng2) > 180) {
        if (lng1 < lng2) {
          lng1 += 360;
        } else {
          lng2 += 360;
        }
      }

      // Compute proper bounding box. Latitude is clamped to the Web Mercator
      // limit — anything past ±90 makes fitBounds throw "Invalid LngLat
      // latitude", so guard here regardless of what a caller passes in.
      const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
      const west = Math.min(lng1, lng2);
      const east = Math.max(lng1, lng2);
      const south = clampLat(Math.min(lat1, lat2));
      const north = clampLat(Math.max(lat1, lat2));

      m.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        {
          padding,
          maxZoom,
          duration: 800,
        },
      );
    },
  );

  // Smoothly fly to a center+zoom (no fit-bounds, so antimeridian-safe).
  // Keyed by value so reactive churn can't re-fly the same camera.
  createEffect(
    () => {
      const target = props.flyTo;
      return { m: map(), target: target ? { center: latLng(target.center), zoom: target.zoom } : null };
    },
    ({ m, target }) => {
      if (!m || !target) {
        lastFlyToKey = null;
        return;
      }
      const key = `${target.center.lat},${target.center.lng},${target.zoom}`;
      if (key === lastFlyToKey) return;
      lastFlyToKey = key;
      m.flyTo({ center: [target.center.lng, target.center.lat], zoom: target.zoom, duration: 800 });
    },
  );

  const closeContextMenu = () => {
    setContextMenuPos(null);
    setContextMenuCoord(null);
    props.onContextMenuClose?.();
  };

  return (
    <MapProvider value={{ map, isReady }}>
      <div class="relative w-full h-full">
        <div ref={containerRef} class={`w-full h-full ${props.class ?? ''}`} />
        {/* Each layer leaves an empty text node here, beside the map's own element: by those the layers
            find their place among each other (place.ts), whatever control flow the page wrote them under. */}
        {props.children}

        {/* Map Controls */}
        <div class="absolute top-2 left-2 z-10 flex gap-1.5">
          {/* Projection Toggle */}
          <button
            class="bg-bg-secondary/90 backdrop-blur-sm border border-white/10 rounded-lg px-2 md:px-3 py-2 text-xs text-text-primary hover:bg-bg-secondary transition-colors flex items-center gap-1.5 md:gap-2"
            onClick={toggleProjection}
            title={`Switch to ${projection() === 'mercator' ? 'Globe' : 'Mercator'} view`}
          >
            <Show when={projection() === 'mercator'}>
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" stroke-width="2" />
                <ellipse cx="12" cy="12" rx="4" ry="10" stroke-width="2" />
                <path d="M2 12h20" stroke-width="2" />
              </svg>
              <span class="hidden md:inline">Globe</span>
            </Show>
            <Show when={projection() === 'globe'}>
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <rect x="3" y="3" width="18" height="18" rx="2" stroke-width="2" />
                <path d="M3 9h18M3 15h18M9 3v18M15 3v18" stroke-width="1" />
              </svg>
              <span class="hidden md:inline">Mercator</span>
            </Show>
          </button>

          {/* Labels Toggle */}
          <button
            class={`bg-bg-secondary/90 backdrop-blur-sm border rounded-lg px-2 md:px-3 py-2 text-xs transition-colors flex items-center gap-1.5 md:gap-2 ${
              labelsVisible() ? 'border-white/10 text-text-primary hover:bg-bg-secondary' : 'border-accent-blue/30 text-accent-blue bg-accent-blue/10'
            }`}
            onClick={toggleLabels}
            title={labelsVisible() ? 'Hide map labels' : 'Show map labels'}
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <Show
                when={labelsVisible()}
                fallback={
                  <>
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129"
                    />
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M1 1l22 22" />
                  </>
                }
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129"
                />
              </Show>
            </svg>
          </button>

          {/* Tile Style Selector */}
          <div class="relative" data-style-menu>
            <button
              class="bg-bg-secondary/90 backdrop-blur-sm border border-white/10 rounded-lg px-2 md:px-3 py-2 text-xs text-text-primary hover:bg-bg-secondary transition-colors flex items-center gap-1.5 md:gap-2"
              onClick={() => setStyleMenuOpen((prev) => !prev)}
              title="Change map style"
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"
                />
              </svg>
              <span class="hidden md:inline">{TILE_STYLES.find((s) => s.id === tileStyle())?.label}</span>
              <svg class={`w-3 h-3 transition-transform ${styleMenuOpen() ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Dropdown Menu */}
            <Show when={styleMenuOpen()}>
              <div class="absolute top-full left-0 mt-1 bg-bg-secondary/95 backdrop-blur-sm border border-white/10 rounded-lg overflow-hidden shadow-xl min-w-[140px]">
                <For each={TILE_STYLE_GROUPS}>
                  {(group, gi) => (
                    <>
                      <Show when={gi() > 0}>
                        <div class="border-t border-white/5" />
                      </Show>
                      <div class="px-3 pt-1.5 pb-0.5 text-[10px] font-medium text-text-muted uppercase tracking-wider">{group.label}</div>
                      <For each={group.styles}>
                        {(style) => (
                          <button
                            class={`w-full px-3 py-2 md:py-1.5 text-xs text-left transition-colors flex items-center gap-2 ${
                              tileStyle() === style.id ? 'bg-accent-blue/20 text-accent-blue' : 'text-text-primary hover:bg-white/5'
                            }`}
                            onClick={() => changeTileStyle(style.id)}
                          >
                            <Show when={tileStyle() === style.id}>
                              <svg class="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                                <path
                                  fill-rule="evenodd"
                                  d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                                  clip-rule="evenodd"
                                />
                              </svg>
                            </Show>
                            <Show when={tileStyle() !== style.id}>
                              <div class="w-3" />
                            </Show>
                            {style.label}
                          </button>
                        )}
                      </For>
                    </>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        {/* Context Menu */}
        <ContextMenu
          position={contextMenuPos()}
          coordinate={contextMenuCoord()}
          targets={props.targets}
          clickedPoint={props.clickedPoint}
          clickedMidpoint={props.clickedMidpoint}
          clickedReflection={props.clickedReflection}
          clickedEditorPoint={props.clickedEditorPoint}
          clickedVoronoiCell={props.clickedVoronoiCell}
          clickedCustom={props.clickedCustom}
          onClose={closeContextMenu}
          onMeasureFrom={(coord) => setToolRequest({ tool: 'measure', coord, id: ++toolReqId })}
          onDrawCircleAt={(coord) => setToolRequest({ tool: 'circle', coord, id: ++toolReqId })}
          onSetTarget={props.onSetTarget}
          onSetPointA={props.onSetPointA}
          onSetPointB={props.onSetPointB}
          onAddToListA={props.onAddToListA}
          onAddToListB={props.onAddToListB}
          onAddToDataset={props.onAddToDataset}
          onIgnorePoint={props.onIgnorePoint}
          onUnignorePoint={props.onUnignorePoint}
          onSelectMidpoint={props.onSelectMidpoint}
          onFilterByPoint={props.onFilterByPoint}
          onEditPoint={props.onEditPoint}
          onDeletePoint={props.onDeletePoint}
          showTargetOption={props.showTargetOption}
          showPointOptions={props.showPointOptions}
          showListOptions={props.showListOptions}
          showDatasetOption={props.showDatasetOption}
          listAName={props.listAName}
          listBName={props.listBName}
          extraOptions={props.contextMenuExtraOptions}
          coordinateInfo={props.coordinateInfo}
          contextStats={props.contextStats}
        />

        {/* Measure distance + draw radius circle tools */}
        <MapTools
          request={toolRequest}
          onActiveChange={setActiveTool}
          onReady={(api) => {
            toolsApi = api;
          }}
          onLassoComplete={props.onLassoComplete}
        />
      </div>
    </MapProvider>
  );
}
