import { type Accessor, createMemo, Show } from 'solid-js';
import {
  Map as MapComponent,
  InfoPopup,
  MapDisplayOptions,
  LayerIcons,
  type PopupData,
  type ClickedPoint,
  type ClickedMidpoint,
  type ClickedReflection,
  type TargetLabel,
} from '@tpg-kit/map';
import {
  MarkerLayer,
  ClusteredMarkerLayer,
  CircleLayer,
  ArcLayer,
  BatchedArcLayer,
  VoronoiLayer,
  ContourLayer,
  KmlOverlayLayer,
  type ArcDefinition,
} from '@tpg-kit/map';
import * as kmlOverlay from '../../stores/kml-overlay';
import { kmlData, kmlVisible } from '../../stores/kml-overlay';
import { getKmlLayerOption } from '@tpg-kit/map';
import * as polygonFilter from '../../stores/polygon-filter';
import { polygonFilterVisible, polygonFilterRawData } from '../../stores/polygon-filter';
import { getPolygonFilterLayerOption } from '@tpg-kit/map';
import { getPointKey } from '@tpg-kit/geo';
import { getDistance } from '@tpg-kit/geo';
import { filterLandOnly, landOnlyDerived, setSettings, mapTheme, formatDistance } from '@tpg-kit/shell/settings';
import type { Coordinate, Point, CombinationResult } from '@tpg-kit/geo';
import type { VoronoiGate } from '@tpg-kit/widgets';

// Layer visibility settings for Single mode
interface SingleLayerSettings {
  showTarget: boolean;
  showPoints: boolean;
  showIgnoredPoints: boolean; // Show ignored points with distinct styling
  showMidpoints: boolean;
  showPaths: boolean;
  showAllPaths: boolean; // Show arcs for all visible midpoints
  showVoronoi: boolean;
  showReflections: boolean;
  showContour: boolean;
  contourMode: 'auto' | 'manual';
  contourManualDist: number;
  midpointsLimit: number; // 0 = show all
  minDistanceKm: number; // 0 = no minimum
  voronoiOpacity: number; // cell fill opacity in percent (5-100)
}

export interface ReflectionInfo {
  point: Coordinate;
  sourceList: 'A' | 'B';
  sourcePoint: Point;
  distanceFromSource: number;
  isGood: boolean;
}

export interface SingleMapProps {
  // Map event handlers
  onMapClick: (coord: Coordinate) => void;
  onSetTarget: (coord: Coordinate) => void;
  onAddToListA: (coord: Coordinate) => void;
  onAddToListB: (coord: Coordinate) => void;
  onIgnorePoint: (point: Point, listType: 'A' | 'B') => void;
  onUnignorePoint: (point: Point, listType: 'A' | 'B') => void;
  onFilterByPoint?: (point: Point, listType: 'A' | 'B') => void;
  onSelectMidpoint: (rank: number) => void;
  onContextMenuClose: () => void;

  // Click mode for visual feedback
  clickMode?: Accessor<'target' | 'pointA' | 'pointB' | null>;

  // Context menu state
  clickedPoint: ClickedPoint | null;
  clickedMidpoint: ClickedMidpoint | null;
  clickedReflection: ClickedReflection | null;
  selectedBounds: [Coordinate, Coordinate] | null;
  listAName: string;
  listBName: string;

  // Popup
  popupData: PopupData | null;
  popupPos: { x: number; y: number } | null;
  closePopup: () => void;

  // Target
  target: Accessor<Coordinate | null>;
  /** All valid target coordinates (for multi-target markers) */
  allTargets?: Accessor<Coordinate[]>;

  // Click handlers for markers
  handleTargetClick: (point: Coordinate, pos: { x: number; y: number }) => void;
  handlePointRightClick: (point: Point, listType: 'A' | 'B') => void;
  handleResultClick: (point: Coordinate, pos: { x: number; y: number }, index: number) => void;
  handleResultRightClick: (point: Coordinate, pos: { x: number; y: number }, index: number) => void;
  handleReflectionRightClick: (refl: ReflectionInfo) => void;

  // Data
  sourcePoints: Accessor<Point[]>;
  secondaryPoints: Accessor<Point[]>;
  ignoredPointsA: Accessor<Set<string>>;
  ignoredPointsB: Accessor<Set<string>>;
  displayMidpointCoords: Accessor<Coordinate[]>;
  displayMidpointResults: Accessor<CombinationResult[]>;
  selectedIndex: Accessor<number>;
  setSelectedIndex: (index: number) => void;
  selectedResult: Accessor<CombinationResult | null>;
  reflectionsFromA: Accessor<ReflectionInfo[]>;
  reflectionsFromB: Accessor<ReflectionInfo[]>;

  // Layer settings
  layers: Accessor<SingleLayerSettings>;
  updateLayer: <K extends keyof SingleLayerSettings>(key: K, value: SingleLayerSettings[K]) => void;

  // Voronoi size gate (warning on huge datasets) — owns the effective on/off state
  voronoiGate: VoronoiGate;

  // Contour data (A = from List A sources, B = from List B sources)
  contourDataA: Accessor<GeoJSON.FeatureCollection | null>;
  contourDataB: Accessor<GeoJSON.FeatureCollection | null>;
}

export function SingleMap(props: SingleMapProps) {
  const shouldFlyToBounds = () => (props.selectedIndex() >= 0 ? props.selectedBounds : null);

  // Convenience accessors for layer settings
  const showTarget = () => props.layers().showTarget;
  const showPoints = () => props.layers().showPoints;
  const showIgnoredPoints = () => props.layers().showIgnoredPoints;
  const showMidpoints = () => props.layers().showMidpoints;
  const showPaths = () => props.layers().showPaths;
  const showAllPaths = () => props.layers().showAllPaths;
  const showVoronoi = () => props.voronoiGate.active();
  const showReflections = () => props.layers().showReflections;
  const showContour = () => props.layers().showContour;
  const midpointsLimit = () => props.layers().midpointsLimit;

  // Memoize target array - use allTargets if provided, otherwise single target
  const targetArray = createMemo(() => {
    if (props.allTargets) {
      return props.allTargets();
    }
    const t = props.target();
    return t ? [t] : [];
  });

  // Build target labels for context menu
  const targetLabels = createMemo((): TargetLabel[] => {
    const arr = targetArray();
    if (arr.length === 0) return [];
    if (arr.length === 1) return [{ coord: arr[0], label: 'target' }];
    return arr.map((c, i) => ({ coord: c, label: `Target #${i + 1}` }));
  });
  const selectedPointAArray = createMemo(() => {
    const r = props.selectedResult();
    return r ? [r.pointA] : [];
  });
  const selectedPointBArray = createMemo(() => {
    const r = props.selectedResult();
    return r ? [r.pointB] : [];
  });
  const selectedMidpointArray = createMemo(() => {
    const r = props.selectedResult();
    return r ? [r.midpoint] : [];
  });

  // Apply land-only filter to derived points
  const filteredMidpointCoords = createMemo(() => filterLandOnly(props.displayMidpointCoords()));

  // Limited results with full data - sorted by distance to target if available
  const limitedMidpointResults = createMemo(() => {
    const results = props.displayMidpointResults();
    const limit = midpointsLimit();
    const target = props.target();

    // Filter by land-only if enabled
    let filtered = results.filter((r) => !landOnlyDerived() || filterLandOnly([r.midpoint]).length > 0);

    // Sort by distance to target if target exists
    if (target) {
      filtered = [...filtered].sort((a, b) => {
        const distA = a.distanceToTarget ?? getDistance(a.midpoint, target);
        const distB = b.distanceToTarget ?? getDistance(b.midpoint, target);
        return distA - distB;
      });
    }

    if (limit === 0 || filtered.length <= limit) return filtered;
    return filtered.slice(0, limit);
  });

  // Apply limit to displayed midpoints for performance (derived from sorted results)
  const limitedMidpointCoords = createMemo(() => {
    return limitedMidpointResults().map((r) => r.midpoint);
  });

  // For ReflectionInfo types, filter by nested point property
  const filteredReflectionsFromA = createMemo(() => props.reflectionsFromA().filter((r) => !landOnlyDerived() || filterLandOnly([r.point]).length > 0));
  const filteredReflectionsFromB = createMemo(() => props.reflectionsFromB().filter((r) => !landOnlyDerived() || filterLandOnly([r.point]).length > 0));

  // Batched arcs for all visible midpoints - much more performant than individual ArcLayers
  const allPathArcs = createMemo((): ArcDefinition[] => {
    const results = limitedMidpointResults();
    if (results.length === 0) return [];

    const arcs: ArcDefinition[] = [];
    // Limit to reasonable number for smooth rendering
    const maxArcs = Math.min(results.length, 1000);

    for (let i = 0; i < maxArcs; i++) {
      const result = results[i];
      // Arc from Point A to midpoint
      arcs.push({
        start: result.pointA,
        end: result.midpoint,
        group: 'a',
      });
      // Arc from Point B to midpoint
      arcs.push({
        start: result.pointB,
        end: result.midpoint,
        group: 'b',
      });
    }
    return arcs;
  });

  return (
    <div class="flex-1 relative">
      <MapComponent
        targets={targetLabels()}
        onMapClick={props.onMapClick}
        onSetTarget={props.onSetTarget}
        onAddToListA={props.onAddToListA}
        onAddToListB={props.onAddToListB}
        onIgnorePoint={props.onIgnorePoint}
        onUnignorePoint={props.onUnignorePoint}
        onFilterByPoint={props.onFilterByPoint}
        onSelectMidpoint={props.onSelectMidpoint}
        onContextMenuClose={props.onContextMenuClose}
        clickedPoint={props.clickedPoint}
        clickedMidpoint={props.clickedMidpoint}
        clickedReflection={props.clickedReflection}
        flyToBounds={shouldFlyToBounds()}
        showTargetOption={true}
        showListOptions={true}
        listAName={props.listAName}
        listBName={props.listBName}
      >
        {/* Target marker */}
        <Show when={showTarget() && targetArray().length > 0}>
          <MarkerLayer
            id="target"
            points={targetArray()}
            color={mapTheme().targetColor}
            size={mapTheme().targetSize}
            strokeWidth={mapTheme().targetBorders ? 2 : 0}
            onClick={props.handleTargetClick}
          />
        </Show>

        {/* Info Popup */}
        <InfoPopup data={props.popupData} position={props.popupPos} onClose={props.closePopup} />

        {/* Voronoi layer — regions by closest midpoint */}
        <Show when={showVoronoi() && limitedMidpointCoords().length > 0}>
          <VoronoiLayer
            id="single-voronoi"
            midpoints={limitedMidpointCoords()}
            opacity={props.layers().voronoiOpacity / 100}
            onCellClick={(index) => props.setSelectedIndex(index)}
            onCellContextMenu={(index, _clickedAt, pos) => {
              const coord = limitedMidpointCoords()[index];
              if (coord) {
                props.handleResultRightClick(coord, pos, index);
              }
            }}
            selectedIndex={props.selectedIndex()}
          />
        </Show>

        {/* Contour layers - where partner needs to place for midpoint within N km */}
        <Show when={showContour() && props.contourDataA()}>
          <ContourLayer id="single-contour-a" data={props.contourDataA()!} />
        </Show>
        <Show when={showContour() && props.contourDataB()}>
          <ContourLayer id="single-contour-b" data={props.contourDataB()!} />
        </Show>

        {/* Ignored points from List A — rendered BELOW active so active points sit on top */}
        <Show when={showPoints() && showIgnoredPoints() && props.ignoredPointsA().size > 0}>
          <CircleLayer
            id="listA-ignored"
            points={props.sourcePoints().filter((p) => props.ignoredPointsA().has(getPointKey(p)))}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={2}
            onContextMenu={(point) => props.handlePointRightClick(point, 'A')}
          />
        </Show>

        {/* Ignored points from List B — rendered BELOW active so active points sit on top */}
        <Show when={showPoints() && showIgnoredPoints() && props.ignoredPointsB().size > 0}>
          <CircleLayer
            id="listB-ignored"
            points={props.secondaryPoints().filter((p) => props.ignoredPointsB().has(getPointKey(p)))}
            color="#ef4444"
            opacity={0.35}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={2}
            onContextMenu={(point) => props.handlePointRightClick(point, 'B')}
          />
        </Show>

        {/* Source points - List A (blue) — active (non-ignored) points */}
        <Show when={showPoints() && props.sourcePoints().length > 0}>
          <CircleLayer
            id="listA"
            points={props.sourcePoints().filter((p) => !props.ignoredPointsA().has(getPointKey(p)))}
            color={mapTheme().colorA}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
            onContextMenu={(point) => props.handlePointRightClick(point, 'A')}
          />
        </Show>

        {/* Secondary points - List B (purple) — active (non-ignored) points */}
        <Show when={showPoints() && props.secondaryPoints().length > 0}>
          <CircleLayer
            id="listB"
            points={props.secondaryPoints().filter((p) => !props.ignoredPointsB().has(getPointKey(p)))}
            color={mapTheme().colorB}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
            onContextMenu={(point) => props.handlePointRightClick(point, 'B')}
          />
        </Show>

        {/* Midpoints - when enabled */}
        <Show when={showMidpoints() && limitedMidpointCoords().length > 0}>
          {limitedMidpointCoords().length > 100_000 ? (
            <ClusteredMarkerLayer
              id="all-midpoints"
              points={limitedMidpointCoords()}
              color={mapTheme().colorABDerived}
              size={mapTheme().pointSize}
              opacity={props.selectedIndex() !== null && props.selectedIndex() >= 0 ? 0.2 : 1}
              strokeWidth={mapTheme().pointBorders ? 2 : 0}
              onClick={props.handleResultClick}
              onContextMenu={props.handleResultRightClick}
            />
          ) : (
            <MarkerLayer
              id="all-midpoints"
              points={limitedMidpointCoords()}
              color={mapTheme().colorABDerived}
              size={mapTheme().pointSize}
              opacity={props.selectedIndex() !== null && props.selectedIndex() >= 0 ? 0.2 : 1}
              strokeWidth={mapTheme().pointBorders ? 2 : 0}
              onClick={props.handleResultClick}
              onContextMenu={props.handleResultRightClick}
            />
          )}
        </Show>

        {/* Arc lines for all visible midpoints when showAllPaths is enabled */}
        {/* Uses BatchedArcLayer for performance - renders 1000s of arcs in a single layer */}
        <Show when={showPaths() && showAllPaths() && allPathArcs().length > 0}>
          <BatchedArcLayer
            id="all-paths"
            arcs={allPathArcs()}
            width={1}
            opacity={0.3}
            groupColors={{
              a: mapTheme().colorA,
              b: mapTheme().colorB,
            }}
            resolution={30}
          />
        </Show>

        {/* Arc lines for selected result - when paths enabled */}
        <Show when={showPaths() && props.selectedResult()}>
          {/* Line from Point A to midpoint */}
          <ArcLayer
            id="single-arc-a"
            start={props.selectedResult()!.pointA}
            end={props.selectedResult()!.midpoint}
            color={mapTheme().colorA}
            width={3}
            dashArray={[4, 4]}
          />
          {/* Line from Point B to midpoint */}
          <ArcLayer
            id="single-arc-b"
            start={props.selectedResult()!.pointB}
            end={props.selectedResult()!.midpoint}
            color={mapTheme().colorB}
            width={3}
            dashArray={[4, 4]}
          />

          {/* Highlight the selected points A and B */}
          <MarkerLayer
            id="selected-point-a"
            points={selectedPointAArray()}
            color={mapTheme().colorA}
            size={mapTheme().highlightSize}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />
          <MarkerLayer
            id="selected-point-b"
            points={selectedPointBArray()}
            color={mapTheme().colorB}
            size={mapTheme().highlightSize}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />
        </Show>

        {/* Selected midpoint (larger, highlighted) */}
        <Show when={selectedMidpointArray().length > 0}>
          <MarkerLayer
            id="best-midpoint"
            points={selectedMidpointArray()}
            color={mapTheme().colorABDerived}
            size={mapTheme().highlightSize + 2}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />
        </Show>

        {/* Reflections from A - where B needs to be (cyan) */}
        <Show when={showReflections() && filteredReflectionsFromA().length > 0}>
          <CircleLayer
            id="reflections-from-a"
            points={filteredReflectionsFromA().map((r) => r.point)}
            color={mapTheme().colorADerived}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
            onContextMenu={(point) => {
              // Find the reflection that matches this point
              const refl = filteredReflectionsFromA().find((r) => Math.abs(r.point.lat - point.lat) < 0.0001 && Math.abs(r.point.lng - point.lng) < 0.0001);
              if (refl) props.handleReflectionRightClick(refl);
            }}
          />
        </Show>

        {/* Reflections from B - where A needs to be (pink) */}
        <Show when={showReflections() && filteredReflectionsFromB().length > 0}>
          <CircleLayer
            id="reflections-from-b"
            points={filteredReflectionsFromB().map((r) => r.point)}
            color={mapTheme().colorBDerived}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
            onContextMenu={(point) => {
              // Find the reflection that matches this point
              const refl = filteredReflectionsFromB().find((r) => Math.abs(r.point.lat - point.lat) < 0.0001 && Math.abs(r.point.lng - point.lng) < 0.0001);
              if (refl) props.handleReflectionRightClick(refl);
            }}
          />
        </Show>

        {/* KML overlay */}
        <Show when={kmlVisible() && kmlData()}>
          <KmlOverlayLayer id="midpoint-single-kml" data={kmlData()!} />
        </Show>

        {/* Polygon filter overlay */}
        <Show when={polygonFilterVisible() && polygonFilterRawData()}>
          <KmlOverlayLayer id="midpoint-single-polygon-filter" data={polygonFilterRawData()!} />
        </Show>

        {/* Display options - Single mode */}
        <MapDisplayOptions
          layers={[
            {
              id: 'target',
              label: 'Target',
              icon: LayerIcons.target,
              color: mapTheme().targetColor,
              checked: showTarget(),
              onChange: (checked) => props.updateLayer('showTarget', checked),
              description: targetArray().length > 1 ? `${targetArray().length} targets` : targetArray().length === 1 ? 'Target location' : 'Not set',
            },
            {
              id: 'points',
              label: 'Source Points',
              icon: LayerIcons.points,
              color: mapTheme().colorA,
              checked: showPoints(),
              onChange: (checked) => props.updateLayer('showPoints', checked),
              description: `${props.sourcePoints().length + props.secondaryPoints().length} points`,
              subSettings:
                props.ignoredPointsA().size > 0 || props.ignoredPointsB().size > 0
                  ? [
                      {
                        type: 'toggle' as const,
                        label: 'Show ignored',
                        value: showIgnoredPoints(),
                        onChange: (val) => props.updateLayer('showIgnoredPoints', val as boolean),
                      },
                    ]
                  : undefined,
            },
            {
              id: 'midpoints',
              label: 'Midpoints',
              icon: LayerIcons.midpoints,
              color: mapTheme().colorABDerived,
              checked: showMidpoints(),
              onChange: (checked) => props.updateLayer('showMidpoints', checked),
              description:
                props.sourcePoints().length > 0 && props.secondaryPoints().length > 0
                  ? midpointsLimit() > 0 && filteredMidpointCoords().length > midpointsLimit()
                    ? `Showing ${midpointsLimit().toLocaleString('en-US')} of ${filteredMidpointCoords().length.toLocaleString('en-US')}`
                    : `${filteredMidpointCoords().length.toLocaleString('en-US')} points`
                  : undefined,
            },
            {
              id: 'paths',
              label: 'Connection Paths',
              icon: LayerIcons.paths,
              checked: showPaths(),
              onChange: (checked) => props.updateLayer('showPaths', checked),
              description: showAllPaths() ? 'Showing all arcs' : 'Selected only',
              subSettings: [
                {
                  type: 'toggle' as const,
                  label: 'Show all',
                  value: showAllPaths(),
                  onChange: (val) => props.updateLayer('showAllPaths', val as boolean),
                },
              ],
            },
            {
              id: 'voronoi',
              label: 'Voronoi Regions',
              icon: LayerIcons.voronoi,
              color: '#8b5cf6',
              checked: showVoronoi(),
              onChange: (checked) => props.voronoiGate.request(checked),
              description: 'Closest midpoint regions',
              subSettings: [
                {
                  type: 'number' as const,
                  label: 'Opacity %',
                  value: props.layers().voronoiOpacity,
                  onChange: (val: string | number | boolean) => props.updateLayer('voronoiOpacity', val as number),
                  min: 5,
                  max: 100,
                },
              ],
            },
            {
              id: 'reflections',
              label: 'Ideal Positions',
              icon: LayerIcons.reflections,
              color: mapTheme().colorADerived,
              checked: showReflections(),
              onChange: (checked) => props.updateLayer('showReflections', checked),
              description: props.target() ? 'Optimal partner locations' : 'Set target to enable',
            },
            {
              id: 'contour',
              label: 'Contour',
              icon: LayerIcons.contour,
              color: mapTheme().colorADerived,
              checked: showContour(),
              onChange: (checked) => props.updateLayer('showContour', checked),
              description: (() => {
                if (!props.target()) return 'Set target to enable';
                const mode = props.layers().contourMode;
                if (mode === 'auto') {
                  const dist = props.displayMidpointResults()[0]?.distanceToTarget;
                  return dist ? `Auto: ${formatDistance(dist)}` : 'Auto (no results)';
                }
                return `Manual: ${formatDistance(props.layers().contourManualDist)}`;
              })(),
              subSettings: [
                {
                  type: 'select' as const,
                  label: 'Mode',
                  value: props.layers().contourMode,
                  onChange: (val) => props.updateLayer('contourMode', val as 'auto' | 'manual'),
                  options: [
                    { label: 'Auto', value: 'auto' },
                    { label: 'Manual', value: 'manual' },
                  ],
                },
                ...(props.layers().contourMode === 'manual'
                  ? [
                      {
                        type: 'number' as const,
                        label: 'Distance',
                        isDistance: true,
                        value: props.layers().contourManualDist,
                        onChange: (val: string | number | boolean) => props.updateLayer('contourManualDist', val as number),
                        min: 50,
                        max: 20000,
                      },
                    ]
                  : []),
              ],
            },
            getKmlLayerOption(kmlOverlay),
            getPolygonFilterLayerOption(polygonFilter),
          ]}
          settings={[
            {
              id: 'landOnly',
              label: 'Land Only',
              checked: landOnlyDerived(),
              onChange: (checked) => setSettings({ landOnlyDerived: checked }),
              description: 'Filter derived points on water',
            },
          ]}
        />
      </MapComponent>
    </div>
  );
}
