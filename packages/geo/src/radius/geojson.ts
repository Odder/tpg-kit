import type { RadiusGeometry } from './engine';

/**
 * Radius geometry → GeoJSON for tiling. Polygons whose rings are all real
 * outline carry `stroke: true`, so the line layer strokes them directly
 * instead of every vertex shipping twice; polygons closed along the world's
 * edge are fill-only and their outline comes as LineStrings.
 */
export function radiusGeoJSON(g: RadiusGeometry): GeoJSON.FeatureCollection {
  const { coords } = g;
  const run = (start: number, count: number): GeoJSON.Position[] => {
    const out: GeoJSON.Position[] = new Array(count);
    for (let k = 0; k < count; k++) out[k] = [coords[2 * (start + k)], coords[2 * (start + k) + 1]];
    return out;
  };

  const features: GeoJSON.Feature[] = [];
  for (let p = 0; p < g.polygons.length >> 1; p++) {
    const first = g.polygons[2 * p];
    const rings: GeoJSON.Position[][] = [];
    for (let r = first; r < first + g.polygons[2 * p + 1]; r++) rings.push(run(g.rings[2 * r], g.rings[2 * r + 1]));
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: rings },
      properties: g.stroked[p] ? { stroke: true } : {},
    });
  }
  for (let l = 0; l < g.lines.length; l += 2) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: run(g.lines[l], g.lines[l + 1]) },
      properties: {},
    });
  }
  return { type: 'FeatureCollection', features };
}
