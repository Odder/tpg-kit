import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import { initWasm } from '@tpg-kit/geo-wasm';
import { loadGeocoder } from '@tpg-kit/geocoder';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { PopupData } from '@tpg-kit/map';
import { Map as MapComponent, InfoPopup, MapDisplayOptions, LayerIcons } from '@tpg-kit/map';
import { MarkerLayer, BatchedCircleLayer, ContourLayer, KmlOverlayLayer } from '@tpg-kit/map';
import * as kmlOverlay from './stores/kml-overlay';
import { kmlData, kmlVisible } from './stores/kml-overlay';
import { getKmlLayerOption } from '@tpg-kit/map';
import { Card, CollapsibleSidebar } from '@tpg-kit/ui';
import { ContourMode, generateMergedContours, getSourceColor } from './midpoint/tools';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { loadTarget, saveTarget } from './saved-target';
import { mapTheme } from '@tpg-kit/shell/settings';
import type { CircleGroup } from '@tpg-kit/map';
import type { ContourDistMode } from './midpoint/tools';
import type { Coordinate, Point } from '@tpg-kit/geo';

export function MidpointContours() {
  usePageTitle('Midpoint · Contours', installedSite().name);
  // Target
  const [targetInput, setTargetInput] = createSignal('');
  const [target, setTarget] = createSignal<Coordinate | null>(null);

  // Multi-source contour state
  const [contourSources, setContourSources] = createSignal<Point[]>([]);
  const [contourInterval, setContourInterval] = createSignal(500);
  const [contourResolution, setContourResolution] = createSignal(360);
  const [contourDistMode, setContourDistMode] = createSignal<ContourDistMode>('auto');
  const [contourSingleDist, setContourSingleDist] = createSignal(500);

  // Map interaction
  const [clickMode, setClickMode] = createSignal<'target' | 'pointA' | 'pointB' | null>(null);
  const [popupData, setPopupData] = createSignal<PopupData | null>(null);
  const [popupPos, setPopupPos] = createSignal<{ x: number; y: number } | null>(null);

  // Display options
  const [showTarget, setShowTarget] = createSignal(
    (() => {
      try {
        return localStorage.getItem('contours_show_target') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showSources, setShowSources] = createSignal(
    (() => {
      try {
        return localStorage.getItem('contours_show_sources') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showContourLines, setShowContourLines] = createSignal(
    (() => {
      try {
        return localStorage.getItem('contours_show_lines') !== 'false';
      } catch {
        return true;
      }
    })(),
  );

  createEffect(showTarget, (on) => {
    try {
      localStorage.setItem('contours_show_target', String(on));
    } catch {}
  });
  createEffect(showSources, (on) => {
    try {
      localStorage.setItem('contours_show_sources', String(on));
    } catch {}
  });
  createEffect(showContourLines, (on) => {
    try {
      localStorage.setItem('contours_show_lines', String(on));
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
    console.log(`[MidpointContours] Ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
  }
  onSettled(() => {
    void start();
  });

  // Multi-source merged contours
  const multiContourThresholds = createMemo(() => {
    if (contourDistMode() === 'single') return [contourSingleDist()];
    const interval = contourInterval();
    const thresholds: number[] = [];
    for (let km = interval; km <= 20000; km += interval) thresholds.push(km);
    return thresholds;
  });

  const multiContourData = createMemo(() => {
    const sources = contourSources();
    const tgt = target();
    const thresholds = multiContourThresholds();
    if (sources.length === 0 || !tgt || thresholds.length === 0) return null;
    return generateMergedContours(sources, tgt, thresholds, contourResolution());
  });

  const contourSourceColors = createMemo<CircleGroup[]>(() => {
    return contourSources().map((source, i) => ({
      id: `source-${i}`,
      points: [source],
      color: getSourceColor(i),
    }));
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

  function handleMapClick(coord: Coordinate) {
    const currentClickMode = clickMode();
    if (!currentClickMode) return;
    const coordStr = formatCoordinate(coord.lat, coord.lng, 6);

    if (currentClickMode === 'target') {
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
      <CollapsibleSidebar storageKey="contours">
        <div class="px-4 py-3 space-y-2">
          {/* WIP badge */}
          <div class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-accent-orange/10 border border-accent-orange/20">
            <span class="text-xs font-medium text-accent-orange">Work in Progress</span>
          </div>

          <Show when={!isPageReady() || loadingStatus()}>
            <Card title="Loading">
              <div class="flex items-center justify-center gap-3 py-4">
                <div class="w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full animate-spin" />
                <span class="text-sm text-text-muted">{loadingStatus() || 'Preparing calculations...'}</span>
              </div>
            </Card>
          </Show>

          <ContourMode
            targetInput={targetInput}
            onTargetChange={handleTargetChange}
            target={target}
            clickMode={clickMode}
            toggleClickMode={toggleClickMode}
            contourSources={contourSources}
            onSourceData={setContourSources}
            contourInterval={contourInterval}
            setContourInterval={setContourInterval}
            contourResolution={contourResolution}
            setContourResolution={setContourResolution}
            contourDistMode={contourDistMode}
            setContourDistMode={setContourDistMode}
            contourSingleDist={contourSingleDist}
            setContourSingleDist={setContourSingleDist}
          />
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <div class="flex-1">
        <MapComponent
          targets={target() ? [{ coord: target()!, label: 'target' }] : []}
          onMapClick={handleMapClick}
          onSetTarget={handleSetTarget}
          onSetPointA={() => {}}
          onSetPointB={() => {}}
          onAddToDataset={() => {}}
          onContextMenuClose={() => {}}
          clickedPoint={null}
          clickedReflection={null}
          showTargetOption={true}
          showPointOptions={false}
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

          {/* Contour lines */}
          <Show when={showContourLines() && multiContourData()}>
            <ContourLayer id="multi-contours" data={multiContourData()!} />
          </Show>

          {/* Source point markers */}
          <Show when={showSources() && contourSourceColors().length > 0}>
            <BatchedCircleLayer
              id="contour-sources"
              groups={contourSourceColors()}
              minPixelRadius={mapTheme().pointSize}
              strokeWidth={mapTheme().pointBorders ? 1 : 0}
            />
          </Show>

          {/* KML overlay */}
          <Show when={kmlVisible() && kmlData()}>
            <KmlOverlayLayer id="contours-kml" data={kmlData()!} />
          </Show>

          {/* Display options */}
          <Show when={target() || contourSources().length > 0}>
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
                  id: 'sources',
                  label: 'Sources',
                  icon: LayerIcons.points,
                  color: mapTheme().colorA,
                  checked: showSources(),
                  onChange: (checked) => setShowSources(checked),
                  description: `${contourSources().length} points`,
                },
                {
                  id: 'contour-lines',
                  label: 'Contour Lines',
                  icon: LayerIcons.paths,
                  color: '#94a3b8',
                  checked: showContourLines(),
                  onChange: (checked) => setShowContourLines(checked),
                  description: multiContourData() ? 'Visible' : 'No data',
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

export default MidpointContours;
