import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import { initWasm } from '@tpg-kit/geo-wasm';
import { loadGeocoder } from '@tpg-kit/geocoder';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { PopupData } from '@tpg-kit/map';
import { Map as MapComponent, InfoPopup, MapDisplayOptions, LayerIcons } from '@tpg-kit/map';
import { MarkerLayer, HeatmapLayer, ContourLayer, KmlOverlayLayer } from '@tpg-kit/map';
import * as kmlOverlay from './stores/kml-overlay';
import { kmlData, kmlVisible } from './stores/kml-overlay';
import { getKmlLayerOption } from '@tpg-kit/map';
import { Card, CollapsibleSidebar } from '@tpg-kit/ui';
import { HeatmapMode, generateHeatmapGrid, generateContourLines } from './midpoint/tools';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { loadTarget, saveTarget } from './saved-target';
import { mapTheme } from '@tpg-kit/shell/settings';
import type { HeatmapColorMode } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/geo';

export function MidpointEgg() {
  usePageTitle('Midpoint · Egg 🥚', installedSite().name);
  // Target
  const [targetInput, setTargetInput] = createSignal('');
  const [target, setTarget] = createSignal<Coordinate | null>(null);

  // Heatmap state
  const [heatmapSource, setHeatmapSource] = createSignal<Coordinate | null>(null);
  const [heatmapSourceInput, setHeatmapSourceInput] = createSignal('');
  const [granularity, setGranularity] = createSignal(5);
  const [colorCap, setColorCap] = createSignal(20000);
  const [contourThresholds, setContourThresholds] = createSignal<number[]>([]);
  const [contourResolution, setContourResolution] = createSignal(360);
  const [colorMode, setColorMode] = createSignal<HeatmapColorMode>('gradient');

  // Map interaction
  const [clickMode, setClickMode] = createSignal<'target' | 'pointA' | 'pointB' | null>(null);
  const [popupData, setPopupData] = createSignal<PopupData | null>(null);
  const [popupPos, setPopupPos] = createSignal<{ x: number; y: number } | null>(null);

  // Display options
  const [showTarget, setShowTarget] = createSignal(
    (() => {
      try {
        return localStorage.getItem('egg_show_target') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showSource, setShowSource] = createSignal(
    (() => {
      try {
        return localStorage.getItem('egg_show_source') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showHeatmap, setShowHeatmap] = createSignal(
    (() => {
      try {
        return localStorage.getItem('egg_show_heatmap') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showContours, setShowContours] = createSignal(
    (() => {
      try {
        return localStorage.getItem('egg_show_contours') !== 'false';
      } catch {
        return true;
      }
    })(),
  );

  createEffect(showTarget, (on) => {
    try {
      localStorage.setItem('egg_show_target', String(on));
    } catch {}
  });
  createEffect(showSource, (on) => {
    try {
      localStorage.setItem('egg_show_source', String(on));
    } catch {}
  });
  createEffect(showHeatmap, (on) => {
    try {
      localStorage.setItem('egg_show_heatmap', String(on));
    } catch {}
  });
  createEffect(showContours, (on) => {
    try {
      localStorage.setItem('egg_show_contours', String(on));
    } catch {}
  });

  // Loading
  const [isPageReady, setIsPageReady] = createSignal(false);
  const [loadingStatus, setLoadingStatus] = createSignal('Loading...');

  function closePopup() {
    setPopupData(null);
    setPopupPos(null);
  }

  function handleTargetClick(point: Coordinate, pos: { x: number; y: number }) {
    setPopupData({ coordinate: point, title: 'Target', type: 'target' });
    setPopupPos(pos);
  }

  async function start() {
    const mountStart = performance.now();

    const boundariesPromise = loadGeocoder();

    const savedTarget = loadTarget();
    if (savedTarget) {
      setTargetInput(savedTarget);
      const coord = parseCoordinate(savedTarget);
      if (coord) setTarget(coord);
    }

    await new Promise((r) => requestAnimationFrame(r));

    setLoadingStatus('Initializing calculations...');
    try {
      await initWasm();
    } catch {}

    await boundariesPromise;

    setLoadingStatus('');
    setIsPageReady(true);
    console.log(`[MidpointEgg] Ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
  }
  onSettled(() => {
    void start();
  });

  // Heatmap data
  const heatmapData = createMemo(() => {
    const src = heatmapSource();
    const tgt = target();
    if (!src || !tgt) return null;
    return generateHeatmapGrid(src, tgt, granularity());
  });

  const heatmapGeojson = createMemo(() => heatmapData()?.geojson ?? null);
  const heatmapMinDist = createMemo(() => heatmapData()?.minDist ?? 0);
  const heatmapMaxDist = createMemo(() => Math.min(colorCap(), heatmapData()?.maxDist ?? 20000));
  const heatmapStats = createMemo(() => {
    const d = heatmapData();
    if (!d) return null;
    return { minDist: d.minDist, maxDist: d.maxDist, cellCount: d.geojson.features.length };
  });

  // Heatmap contour lines
  const contourData = createMemo(() => {
    const src = heatmapSource();
    const tgt = target();
    const thresholds = contourThresholds();
    if (!src || !tgt || thresholds.length === 0) return null;
    return generateContourLines(src, tgt, thresholds, contourResolution());
  });

  function handleTargetChange(value: string) {
    setTargetInput(value);
    const coord = parseCoordinate(value);
    setTarget(coord);
    saveTarget(value);
  }

  function handleSetTarget(coord: Coordinate) {
    const coordStr = formatCoordinate(coord.lat, coord.lng, 6);
    setTarget(coord);
    setTargetInput(coordStr);
    saveTarget(coordStr);
  }

  function handleSetPointA(coord: Coordinate) {
    const coordStr = formatCoordinate(coord.lat, coord.lng, 6);
    setHeatmapSource(coord);
    setHeatmapSourceInput(coordStr);
  }

  function handleMapClick(coord: Coordinate) {
    const currentClickMode = clickMode();
    if (!currentClickMode) return;
    const coordStr = formatCoordinate(coord.lat, coord.lng, 6);

    if (currentClickMode === 'pointA') {
      setHeatmapSource(coord);
      setHeatmapSourceInput(coordStr);
      setClickMode(null);
    } else if (currentClickMode === 'target') {
      setTarget(coord);
      setTargetInput(coordStr);
      saveTarget(coordStr);
      setClickMode(null);
    }
  }

  function toggleClickMode(newMode: 'target' | 'pointA' | 'pointB') {
    setClickMode((prev) => (prev === newMode ? null : newMode));
  }

  return (
    <div class="h-full flex">
      {/* Control Panel */}
      <CollapsibleSidebar storageKey="egg">
        <div class="px-4 py-3 space-y-2">
          <Show when={!isPageReady() || loadingStatus()}>
            <Card title="Loading">
              <div class="flex items-center justify-center gap-3 py-4">
                <div class="w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full animate-spin" />
                <span class="text-sm text-text-muted">{loadingStatus() || 'Preparing calculations...'}</span>
              </div>
            </Card>
          </Show>

          <HeatmapMode
            targetInput={targetInput}
            onTargetChange={handleTargetChange}
            target={target}
            sourceInput={heatmapSourceInput}
            setSourceInput={setHeatmapSourceInput}
            source={heatmapSource}
            setSource={setHeatmapSource}
            granularity={granularity}
            setGranularity={setGranularity}
            colorCap={colorCap}
            setColorCap={setColorCap}
            colorMode={colorMode}
            setColorMode={setColorMode}
            contourThresholds={contourThresholds}
            setContourThresholds={setContourThresholds}
            contourResolution={contourResolution}
            setContourResolution={setContourResolution}
            clickMode={clickMode}
            toggleClickMode={toggleClickMode}
            heatmapStats={heatmapStats}
          />
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <div class="flex-1">
        <MapComponent
          targets={target() ? [{ coord: target()!, label: 'target' }] : []}
          onMapClick={handleMapClick}
          onSetTarget={handleSetTarget}
          onSetPointA={handleSetPointA}
          onAddToDataset={() => {}}
          onContextMenuClose={() => {}}
          clickedPoint={null}
          clickedReflection={null}
          showTargetOption={true}
          showPointOptions={true}
        >
          {/* Target marker */}
          <Show when={showTarget() && target()}>
            <MarkerLayer
              id="target"
              points={[target()!]}
              color={mapTheme().targetColor}
              size={mapTheme().targetSize}
              strokeWidth={mapTheme().targetBorders ? 2 : 0}
              onClick={handleTargetClick}
            />
          </Show>

          <InfoPopup data={popupData()} position={popupPos()} onClose={closePopup} />

          {/* Heatmap */}
          <Show when={showHeatmap() && heatmapGeojson()}>
            <HeatmapLayer id="heatmap" data={heatmapGeojson()!} minDistance={heatmapMinDist()} maxDistance={heatmapMaxDist()} colorMode={colorMode()} />
          </Show>

          {/* Contour lines on heatmap */}
          <Show when={showContours() && contourData()}>
            <ContourLayer id="heatmap-contours" data={contourData()!} />
          </Show>

          {/* Source marker */}
          <Show when={showSource() && heatmapSource()}>
            <MarkerLayer
              id="heatmap-source"
              points={[heatmapSource()!]}
              color={mapTheme().colorA}
              size={mapTheme().highlightSize}
              strokeWidth={mapTheme().highlightBorders ? 2 : 0}
            />
          </Show>

          {/* KML overlay */}
          <Show when={kmlVisible() && kmlData()}>
            <KmlOverlayLayer id="egg-kml" data={kmlData()!} />
          </Show>

          {/* Display options */}
          <Show when={target() || heatmapSource()}>
            <MapDisplayOptions
              layers={[
                {
                  id: 'target',
                  label: 'Target',
                  icon: LayerIcons.target,
                  color: mapTheme().targetColor,
                  checked: showTarget(),
                  onChange: (checked) => setShowTarget(checked),
                  description: target() ? 'Target location' : 'Not set',
                },
                {
                  id: 'source',
                  label: 'Source',
                  icon: LayerIcons.points,
                  color: mapTheme().colorA,
                  checked: showSource(),
                  onChange: (checked) => setShowSource(checked),
                  description: heatmapSource() ? 'Source point' : 'Not set',
                },
                {
                  id: 'heatmap',
                  label: 'Colour Scale',
                  icon: LayerIcons.voronoi,
                  color: '#22c55e',
                  checked: showHeatmap(),
                  onChange: (checked) => setShowHeatmap(checked),
                  description: heatmapGeojson() ? `${heatmapStats()?.cellCount ?? 0} cells` : 'No data',
                },
                {
                  id: 'contours',
                  label: 'Contour Lines',
                  icon: LayerIcons.paths,
                  color: '#94a3b8',
                  checked: showContours(),
                  onChange: (checked) => setShowContours(checked),
                  description: contourData() ? `${contourThresholds().length} thresholds` : 'None set',
                },
                getKmlLayerOption(kmlOverlay),
              ]}
            />
          </Show>
        </MapComponent>
      </div>
    </div>
  );
}

export default MidpointEgg;
