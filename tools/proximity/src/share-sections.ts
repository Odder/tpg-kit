// What the nav's Share button can put in a link (ShareModal): getShareableSections and the helpers it
// reads storage with. The rest of the URL state is @tpg-kit/links', which leaves these here: they read
// localStorage (the pages' targets, the map's style and projection, the overlays).
import type * as maplibregl from 'maplibre-gl';
import { parseCoordinate } from '@tpg-kit/geo';
import type { TargetMode } from '@tpg-kit/geo';
import { targetModeToUrlType, type URLState, type URLTargetState } from '@tpg-kit/links';

// ============================================================================
// Gather current state from stores / localStorage
// ============================================================================

export interface ShareableSection {
  id: string;
  label: string;
  group: string;
  description: string;
  available: boolean;
  state: Partial<URLState>;
}

/**
 * Gather all shareable state for the current page.
 * Returns sections with descriptions and the partial URLState for each.
 * `mapRef` is needed to read center/zoom from the live map.
 */
export function getShareableSections(pageTargetStore: 'closest' | 'midpoint', mapRef?: maplibregl.Map | null): ShareableSection[] {
  const sections: ShareableSection[] = [];

  // --- Targets ---
  const targetStore = pageTargetStore === 'closest' ? readTargetStoreFromDOM('tpg_closest') : readTargetStoreFromDOM('tpg_midpoint');

  if (targetStore) {
    sections.push({
      id: 'targets',
      label: 'Targets',
      group: 'Target',
      description: targetStore.description,
      available: true,
      state: { targets: targetStore.data },
    });
  }

  // --- Map view ---
  if (mapRef) {
    const center = mapRef.getCenter();
    const zoom = mapRef.getZoom();
    sections.push({
      id: 'view',
      label: 'Map view',
      group: 'Map',
      description: `${center.lat.toFixed(2)}, ${center.lng.toFixed(2)} zoom ${zoom.toFixed(1)}`,
      available: true,
      state: { view: { lat: center.lat, lng: center.lng, zoom } },
    });
  }

  // --- Map style ---
  const style = readLocalStorage('tpg_map_tile_style');
  if (style && style !== 'dark') {
    sections.push({
      id: 'style',
      label: 'Map style',
      group: 'Map',
      description: style,
      available: true,
      state: { style },
    });
  }

  // --- Projection ---
  const proj = readLocalStorage('tpg_map_projection');
  if (proj && proj !== 'mercator') {
    sections.push({
      id: 'projection',
      label: 'Projection',
      group: 'Map',
      description: proj,
      available: true,
      state: { projection: proj },
    });
  }

  // --- Polygon filter ---
  const filterUrl = readLocalStorage('tpg_polygon_filter_url');
  const filterMode = readLocalStorage('tpg_polygon_filter_mode') || 'inside';
  if (filterUrl) {
    const mid = extractMyMapsMid(filterUrl);
    if (mid) {
      sections.push({
        id: 'filter',
        label: 'Polygon filter',
        group: 'Overlays',
        description: `${filterMode === 'outside' ? 'Outside' : 'Inside'} polygons`,
        available: true,
        state: { filter: { mode: filterMode === 'outside' ? 'o' : 'i', mid } },
      });
    }
  }

  // --- Geo overlay ---
  const overlayUrl = readLocalStorage('tpg_kml_overlay_url');
  if (overlayUrl) {
    const mid = extractMyMapsMid(overlayUrl);
    if (mid) {
      sections.push({
        id: 'overlay',
        label: 'Geo overlay',
        group: 'Overlays',
        description: 'My Maps overlay',
        available: true,
        state: { overlay: { mid } },
      });
    }
  }

  return sections;
}

// Helpers
// ============================================================================

function readLocalStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function extractMyMapsMid(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('google.com')) return null;
    return parsed.searchParams.get('mid');
  } catch {
    return null;
  }
}

function readTargetStoreFromDOM(prefix: string): { data: URLTargetState; description: string } | null {
  try {
    const stored = localStorage.getItem(`${prefix}_targets`);
    const modeStored = localStorage.getItem(`${prefix}_target_mode`);
    if (!stored) return null;

    const targets = JSON.parse(stored) as { input: string; lineEndInput?: string }[];
    const validTargets = targets.filter((t) => t.input && parseCoordinate(t.input));
    if (validTargets.length === 0) return null;

    let targetMode: TargetMode = 'point';
    let circleRadius = 500;
    if (modeStored) {
      const modeData = JSON.parse(modeStored);
      if (modeData.mode) targetMode = modeData.mode;
      if (modeData.circleRadius) circleRadius = modeData.circleRadius;
    }

    const type = targetModeToUrlType(targetMode);
    const entries: number[][] = validTargets.map((t) => {
      const coord = parseCoordinate(t.input)!;
      if (targetMode === 'line' && t.lineEndInput) {
        const end = parseCoordinate(t.lineEndInput);
        if (end) return [coord.lat, coord.lng, end.lat, end.lng];
      }
      if (targetMode === 'circle') {
        return [coord.lat, coord.lng, circleRadius];
      }
      return [coord.lat, coord.lng];
    });

    const modeLabel = targetMode === 'point' ? 'point' : targetMode === 'line' ? 'line' : `circle (${circleRadius}km)`;
    const description = `${entries.length} ${modeLabel} target${entries.length !== 1 ? 's' : ''}`;

    return { data: { type, entries }, description };
  } catch {
    return null;
  }
}
