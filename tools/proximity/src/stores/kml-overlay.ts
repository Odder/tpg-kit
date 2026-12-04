import { createSignal } from 'solid-js';
import { parseGeoFile, fetchMyMapsGeoJson, isMyMapsUrl as _isMyMapsUrl } from './my-maps';

const [kmlData, setKmlData] = createSignal<GeoJSON.FeatureCollection | null>(null);
const [kmlFileName, setKmlFileName] = createSignal<string | null>(null);
const [kmlVisible, setKmlVisible] = createSignal(false);
const [kmlLoading, setKmlLoading] = createSignal(false);

export const isMyMapsUrl = _isMyMapsUrl;

export async function loadFromMyMapsUrl(url: string): Promise<void> {
  setKmlLoading(true);
  try {
    const geojson = await fetchMyMapsGeoJson(url);
    console.log(`[KML] Loaded from My Maps: ${geojson.features.length} features`);
    setKmlData(geojson);
    setKmlFileName(`My Maps`);
    setKmlVisible(true);
    try {
      localStorage.setItem('tpg_kml_overlay_url', url.trim());
    } catch {}
  } finally {
    setKmlLoading(false);
  }
}

export async function loadOverlayFile(file: File): Promise<void> {
  const geojson = await parseGeoFile(file);
  console.log(`[KML] Parsed ${file.name}: ${geojson.features.length} features`);
  setKmlData(geojson);
  setKmlFileName(file.name);
  setKmlVisible(true);
}

export function clearKml(): void {
  setKmlData(null);
  setKmlFileName(null);
  setKmlVisible(false);
  try {
    localStorage.removeItem('tpg_kml_overlay_url');
  } catch {}
}

/** Restore KML overlay from localStorage on app start */
export function restoreKmlOverlay(): void {
  try {
    const url = localStorage.getItem('tpg_kml_overlay_url');
    if (url && _isMyMapsUrl(url)) {
      loadFromMyMapsUrl(url).catch((e) => {
        console.warn('[KML] Failed to restore overlay:', e);
        localStorage.removeItem('tpg_kml_overlay_url');
      });
    }
  } catch {}
}

export function promptKmlUpload(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.kml,.kmz,.geojson,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (file) {
      try {
        await loadOverlayFile(file);
      } catch (e) {
        console.error('[KML] Failed to load file:', e);
        alert(`Failed to load file: ${e instanceof Error ? e.message : 'Unknown error'}`);
      }
    }
  };
  input.click();
}

export { kmlData, kmlFileName, kmlVisible, kmlLoading, setKmlVisible };

// Restored at the site's start, not on module load (D47):
// the tool's start() calls restoreKmlOverlay() (../start.ts).
