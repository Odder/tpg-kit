/**
 * Shared parsing functions for KML, KMZ, and GeoJSON files.
 * Uses @tmcw/togeojson for proper KML style extraction.
 *
 * KML defines lines/polygons as geodesic (great-circle) segments, but MapLibre
 * renders them as straight Mercator lines. We densify at parse time so the same
 * geometry is used for both rendering and point-in-polygon filtering.
 */
import { kml as toGeoJsonKml } from '@tmcw/togeojson';

// ============================================================================
// Geodesic densification + antimeridian unwrapping
// ============================================================================

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
/** Max segment length in degrees before subdividing (~200km at equator) */
const MAX_SEGMENT_DEG = 2;

function interpolateSegment(lng1: number, lat1: number, lng2: number, lat2: number, out: number[][]) {
  const p1 = lat1 * DEG2RAD,
    l1 = lng1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD,
    l2 = lng2 * DEG2RAD;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2;
  const d = 2 * Math.asin(Math.sqrt(Math.min(1, a)));

  const segDeg = Math.max(Math.abs(lng2 - lng1), Math.abs(lat2 - lat1));
  const n = Math.max(1, Math.ceil(segDeg / MAX_SEGMENT_DEG));

  if (n <= 1 || d < 1e-8) {
    out.push([lng2, lat2]);
    return;
  }

  const sinD = Math.sin(d);
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / sinD;
    const B = Math.sin(f * d) / sinD;
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    let lng = Math.atan2(y, x) * RAD2DEG;
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD2DEG;
    const prev = out[out.length - 1][0];
    while (lng - prev > 180) lng -= 360;
    while (prev - lng > 180) lng += 360;
    out.push([lng, lat]);
  }
}

function densifyRing(coords: number[][]): number[][] {
  if (coords.length < 2) return coords;
  let needs = false;
  for (let i = 1; i < coords.length; i++) {
    if (
      Math.abs(coords[i][0] - coords[i - 1][0]) > MAX_SEGMENT_DEG ||
      Math.abs(coords[i][1] - coords[i - 1][1]) > MAX_SEGMENT_DEG ||
      Math.abs(coords[i][0] - coords[i - 1][0]) > 180
    ) {
      needs = true;
      break;
    }
  }
  if (!needs) return coords;
  const out: number[][] = [coords[0].slice()];
  for (let i = 1; i < coords.length; i++) {
    interpolateSegment(out[out.length - 1][0], out[out.length - 1][1], coords[i][0], coords[i][1], out);
  }
  return out;
}

function densifyGeometry(geom: GeoJSON.Geometry): GeoJSON.Geometry {
  switch (geom.type) {
    case 'LineString': {
      const d = densifyRing(geom.coordinates);
      return d === geom.coordinates ? geom : { type: 'LineString', coordinates: d };
    }
    case 'MultiLineString': {
      const d = geom.coordinates.map(densifyRing);
      return d.every((r, i) => r === geom.coordinates[i]) ? geom : { type: 'MultiLineString', coordinates: d };
    }
    case 'Polygon': {
      const d = geom.coordinates.map(densifyRing);
      return d.every((r, i) => r === geom.coordinates[i]) ? geom : { type: 'Polygon', coordinates: d };
    }
    case 'MultiPolygon': {
      let changed = false;
      const d = geom.coordinates.map((poly) => {
        const dp = poly.map(densifyRing);
        if (!dp.every((r, i) => r === poly[i])) changed = true;
        return dp;
      });
      return changed ? { type: 'MultiPolygon', coordinates: d } : geom;
    }
    default:
      return geom;
  }
}

function densifyFeatureCollection(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  let changed = false;
  const features = fc.features.map((f) => {
    if (!f.geometry) return f;
    const newGeom = densifyGeometry(f.geometry);
    if (newGeom === f.geometry) return f;
    changed = true;
    return { type: f.type, properties: f.properties, geometry: newGeom } as GeoJSON.Feature;
  });
  return changed ? { type: 'FeatureCollection', features } : fc;
}

// ============================================================================
// KML Parser (via @tmcw/togeojson) — densified at parse time
// ============================================================================

export function parseKml(kmlText: string): GeoJSON.FeatureCollection {
  const parser = new DOMParser();
  const doc = parser.parseFromString(kmlText, 'application/xml');
  const fc = toGeoJsonKml(doc) as GeoJSON.FeatureCollection;
  return densifyFeatureCollection(fc);
}

// ============================================================================
// KMZ Parser (ZIP containing doc.kml)
// ============================================================================

export async function parseKmz(arrayBuffer: ArrayBuffer): Promise<GeoJSON.FeatureCollection> {
  const bytes = new Uint8Array(arrayBuffer);
  const kmlText = await extractKmlFromZip(bytes);
  if (!kmlText) {
    throw new Error('No KML file found in KMZ archive');
  }
  return parseKml(kmlText);
}

async function extractKmlFromZip(bytes: Uint8Array): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  while (offset < bytes.length - 4) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;

    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const fileNameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const fileName = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + fileNameLen));
    const dataStart = offset + 30 + fileNameLen + extraLen;

    if (fileName.toLowerCase().endsWith('.kml')) {
      const compressedData = bytes.subarray(dataStart, dataStart + compressedSize);

      if (method === 0) {
        return new TextDecoder().decode(compressedData);
      } else if (method === 8) {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(compressedData.slice().buffer);
        writer.close();
        const reader = ds.readable.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        const result = new Uint8Array(totalLen);
        let pos = 0;
        for (const chunk of chunks) {
          result.set(chunk, pos);
          pos += chunk.length;
        }
        return new TextDecoder().decode(result);
      }
    }

    offset = dataStart + compressedSize;
  }

  return null;
}

// ============================================================================
// GeoJSON Parser
// ============================================================================

export function parseGeoJson(text: string): GeoJSON.FeatureCollection {
  const parsed = JSON.parse(text);

  if (parsed.type === 'FeatureCollection') {
    return parsed as GeoJSON.FeatureCollection;
  }

  if (parsed.type === 'Feature') {
    return { type: 'FeatureCollection', features: [parsed] };
  }

  // Bare geometry
  if (parsed.type && parsed.coordinates) {
    return {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: parsed, properties: {} }],
    };
  }

  throw new Error('Invalid GeoJSON: no recognized type');
}

// ============================================================================
// Google My Maps URL Support
// ============================================================================

function extractMyMapsId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('google.com')) return null;
    if (!parsed.pathname.includes('/maps/d/')) return null;
    return parsed.searchParams.get('mid');
  } catch {
    return null;
  }
}

function getMyMapsKmlUrl(mid: string): string {
  return `https://www.google.com/maps/d/kml?mid=${encodeURIComponent(mid)}&forcekml=1`;
}

export function isMyMapsUrl(text: string): boolean {
  return extractMyMapsId(text.trim()) !== null;
}

export async function fetchMyMapsGeoJson(
  url: string,
  fetch: (url: string) => Promise<Response> = (u) => globalThis.fetch(u),
): Promise<GeoJSON.FeatureCollection> {
  const mid = extractMyMapsId(url.trim());
  if (!mid) throw new Error('Invalid Google My Maps URL');

  const kmlUrl = getMyMapsKmlUrl(mid);
  const response = await fetch(kmlUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch My Maps data: ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/vnd.google-earth.kmz') || contentType.includes('application/zip') || contentType.includes('application/octet-stream')) {
    const buffer = await response.arrayBuffer();
    return parseKmz(buffer);
  } else {
    const text = await response.text();
    return parseKml(text);
  }
}

// ============================================================================
// Unified File Parser
// ============================================================================

export async function parseGeoFile(file: File): Promise<GeoJSON.FeatureCollection> {
  const name = file.name.toLowerCase();

  if (name.endsWith('.kmz')) {
    const buffer = await file.arrayBuffer();
    return parseKmz(buffer);
  } else if (name.endsWith('.geojson') || name.endsWith('.json')) {
    const text = await file.text();
    return parseGeoJson(text);
  } else {
    // Default: treat as KML
    const text = await file.text();
    return parseKml(text);
  }
}
