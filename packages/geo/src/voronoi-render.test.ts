import { describe, it, expect } from 'vitest';
import { densifyRing, unwrapRing, buildCellGeometry, voronoiCellsToGeoJSON, type LngLat } from './voronoi-render';
import type { WasmVoronoiCell } from './voronoi-cell';

const DEG2RAD = Math.PI / 180;

function toVec3(lng: number, lat: number): [number, number, number] {
  const latR = lat * DEG2RAD;
  const lngR = lng * DEG2RAD;
  return [Math.cos(latR) * Math.cos(lngR), Math.cos(latR) * Math.sin(lngR), Math.sin(latR)];
}

/** Planar point-in-polygon (ray cast) over possibly-unwrapped coordinates. */
function pointInPolygon(point: LngLat, polygon: number[][][]): boolean {
  let inside = false;
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** PIP that also checks the point shifted by ±360 (world copies). */
function pointInFill(point: LngLat, polygon: number[][][]): boolean {
  return pointInPolygon(point, polygon) || pointInPolygon([point[0] + 360, point[1]], polygon) || pointInPolygon([point[0] - 360, point[1]], polygon);
}

describe('densifyRing', () => {
  it('keeps short edges undensified', () => {
    const ring: LngLat[] = [
      [0, 0],
      [0.5, 0],
      [0.5, 0.5],
      [0, 0.5],
    ];
    const result = densifyRing(ring)!;
    expect(result).toHaveLength(4);
  });

  it('densifies long edges and keeps every point on a great-circle edge', () => {
    const ring: LngLat[] = [
      [0, 0],
      [90, 0],
      [0, 80],
    ];
    const result = densifyRing(ring)!;
    expect(result.length).toBeGreaterThan(100);

    // Every densified point must lie on the plane of one of the three
    // edges' great circles (normal · point ≈ 0).
    const verts = ring.map(([lng, lat]) => toVec3(lng, lat));
    const normals = verts.map((a, i) => {
      const b = verts[(i + 1) % verts.length];
      return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    });
    for (const [lng, lat] of result) {
      const p = toVec3(lng, lat);
      const minDist = Math.min(...normals.map((n) => Math.abs(n[0] * p[0] + n[1] * p[1] + n[2] * p[2])));
      expect(minDist).toBeLessThan(1e-9);
    }
  });

  it('limits every segment to < 90° of longitude', () => {
    // Edge passing close to the north pole: huge longitude swings
    const ring: LngLat[] = [
      [0, 85],
      [180, 85],
      [90, 70],
    ];
    const result = densifyRing(ring)!;
    for (let i = 1; i < result.length; i++) {
      let d = Math.abs(result[i][0] - result[i - 1][0]);
      if (d > 180) d = 360 - d;
      expect(d).toBeLessThan(90);
    }
  });

  it('collapses coincident vertices and rejects degenerate rings', () => {
    expect(
      densifyRing([
        [10, 10],
        [10, 10],
        [20, 20],
      ]),
    ).toBeNull();
    expect(
      densifyRing([
        [10, 10],
        [20, 20],
        [10, 10],
      ]),
    ).toBeNull();
  });

  it('rejects non-finite vertices', () => {
    expect(
      densifyRing([
        [NaN, 10],
        [20, 20],
        [30, 10],
      ]),
    ).toBeNull();
    expect(
      densifyRing([
        [10, 95],
        [20, 20],
        [30, 10],
      ]),
    ).toBeNull();
  });
});

describe('unwrapRing', () => {
  it('produces continuous longitudes across the antimeridian with zero winding', () => {
    const ring = densifyRing([
      [170, 10],
      [-170, 10],
      [-170, -10],
      [170, -10],
    ])!;
    const { ring: unwrapped, winding } = unwrapRing(ring);
    for (let i = 1; i < unwrapped.length; i++) {
      expect(Math.abs(unwrapped[i][0] - unwrapped[i - 1][0])).toBeLessThanOrEqual(180);
    }
    expect(winding).toBe(0);
  });

  it('detects ±1 winding for a ring encircling a pole', () => {
    const ring = densifyRing([
      [0, 60],
      [60, 60],
      [120, 60],
      [180, 60],
      [-120, 60],
      [-60, 60],
    ])!;
    const { winding } = unwrapRing(ring);
    expect(Math.abs(winding)).toBe(1);
  });
});

describe('buildCellGeometry', () => {
  it('renders an ordinary cell as a closed polygon', () => {
    const geo = buildCellGeometry(
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
      false,
      false,
    )!;
    const outer = geo.fill.coordinates[0];
    expect(outer[0]).toEqual(outer[outer.length - 1]);
    expect(pointInFill([5, 5], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([20, 5], geo.fill.coordinates)).toBe(false);
  });

  it('closes a north-pole cell through the pole', () => {
    const geo = buildCellGeometry(
      [
        [0, 60],
        [60, 60],
        [120, 60],
        [180, 60],
        [-120, 60],
        [-60, 60],
      ],
      true,
      false,
    )!;
    // The pole and high-latitude points at any longitude are inside
    expect(pointInFill([0.1, 89], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([123, 75], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([-45, 70], geo.fill.coordinates)).toBe(true);
    // Points south of the ring are outside
    expect(pointInFill([0, 30], geo.fill.coordinates)).toBe(false);
    expect(pointInFill([180, -50], geo.fill.coordinates)).toBe(false);
    // The outline never contains artificial pole-strip coordinates
    for (const [, lat] of geo.outline.coordinates) {
      expect(lat).toBeLessThan(89);
    }
  });

  it('closes a south-pole cell through the pole (real-world ring)', () => {
    // Actual cell ring produced for McMurdo (-77.8, 166.7) in a 15-player diagram
    const geo = buildCellGeometry(
      [
        [149, -56.25],
        [-120.09, -38.8],
        [11.77, -48.97],
        [72.39, -40.97],
        [93.99, -42.66],
      ],
      false,
      true,
    )!;
    const outer = geo.fill.coordinates[0];
    expect(outer[0]).toEqual(outer[outer.length - 1]);
    expect(Math.min(...outer.map((p) => p[1]))).toBe(-90);
    expect(pointInFill([0, -89], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([166.7, -77.8], geo.fill.coordinates)).toBe(true); // the generator
    expect(pointInFill([0, 0], geo.fill.coordinates)).toBe(false);
  });

  it('renders a both-poles (complement) cell as a world rectangle with a hole', () => {
    // Small ring around (0, 0); the cell is everything else on Earth
    const geo = buildCellGeometry(
      [
        [-10, -10],
        [10, -10],
        [10, 10],
        [-10, 10],
      ],
      true,
      true,
    )!;
    expect(geo.fill.coordinates).toHaveLength(2); // outer rect + hole
    expect(pointInFill([0, 0], geo.fill.coordinates)).toBe(false); // inside the hole
    expect(pointInFill([180, 0], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([0, 89], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([0, -89], geo.fill.coordinates)).toBe(true);
  });

  it('keeps an antimeridian-straddling cell contiguous and centred near ±180', () => {
    const geo = buildCellGeometry(
      [
        [170, 10],
        [-170, 10],
        [-170, -10],
        [170, -10],
      ],
      false,
      false,
    )!;
    const outer = geo.fill.coordinates[0];
    // No 360° jumps — the fill is one contiguous band around ±180
    for (let i = 1; i < outer.length; i++) {
      expect(Math.abs(outer[i][0] - outer[i - 1][0])).toBeLessThanOrEqual(180);
    }
    expect(pointInFill([179.9, 0], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([-179.9, 0], geo.fill.coordinates)).toBe(true);
    expect(pointInFill([0, 0], geo.fill.coordinates)).toBe(false);
    // Recentred: span midpoint within the canonical world
    const lngs = outer.map((p) => p[0]);
    const mid = (Math.min(...lngs) + Math.max(...lngs)) / 2;
    expect(mid).toBeGreaterThanOrEqual(-180);
    expect(mid).toBeLessThanOrEqual(180);
  });

  it('boundary points stay equidistant to both generators of a known bisector', () => {
    // Two generators symmetric about the equator: their bisector is the equator.
    // A cell edge along it: circumcenters at [20,0] and [60,0].
    const gA = toVec3(40, 30);
    const gB = toVec3(40, -30);
    const densified = densifyRing([
      [20, 0],
      [60, 0],
      [40, 50],
    ])!;
    let checked = 0;
    for (const [lng, lat] of densified) {
      // Only points on the equator edge (the bisector); the other two edges
      // leave the equator immediately
      if (lng > 21 && lng < 59 && Math.abs(lat) < 0.5) {
        checked++;
        const p = toVec3(lng, lat);
        const dA = Math.acos(p[0] * gA[0] + p[1] * gA[1] + p[2] * gA[2]);
        const dB = Math.acos(p[0] * gB[0] + p[1] * gB[1] + p[2] * gB[2]);
        expect(Math.abs(dA - dB)).toBeLessThan(1e-9);
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('voronoiCellsToGeoJSON', () => {
  function cell(pointIndex: number, coords: LngLat[]): WasmVoronoiCell {
    return { point_index: pointIndex, set_id: 0, color_index: 0, coords, neighbors: [] };
  }

  it('assigns pole ownership to the most poleward generators', () => {
    // Three generators; cell rings are stand-ins (geometry exactness not needed here)
    const generators = [
      { lat: 80, lng: 0 }, // owns north pole
      { lat: 0, lng: 0 },
      { lat: -75, lng: 20 }, // owns south pole
    ];
    const cells = [
      cell(0, [
        [0, 60],
        [120, 60],
        [-120, 60],
      ]),
      cell(1, [
        [-20, -20],
        [20, -20],
        [20, 20],
        [-20, 20],
      ]),
      cell(2, [
        [0, -55],
        [-120, -55],
        [120, -55],
      ]),
    ];
    const fc = voronoiCellsToGeoJSON({
      cells,
      generators,
      cellProperties: (c) => ({ index: c.point_index }),
    });

    // 2 features per cell: fill + outline
    expect(fc.features).toHaveLength(6);

    const fills = fc.features.filter((f) => f.properties!.kind === 'fill');
    const northFill = fills.find((f) => f.properties!.index === 0)!.geometry as GeoJSON.Polygon;
    const midFill = fills.find((f) => f.properties!.index === 1)!.geometry as GeoJSON.Polygon;
    const southFill = fills.find((f) => f.properties!.index === 2)!.geometry as GeoJSON.Polygon;

    expect(pointInFill([50, 89], northFill.coordinates)).toBe(true);
    expect(pointInFill([50, -89], southFill.coordinates)).toBe(true);
    expect(pointInFill([0, 89], midFill.coordinates)).toBe(false);
    expect(pointInFill([0, -89], midFill.coordinates)).toBe(false);
  });

  it('skips cells when cellProperties returns null and skips degenerate rings', () => {
    const generators = [
      { lat: 10, lng: 10 },
      { lat: -10, lng: -10 },
    ];
    const cells = [
      cell(0, [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ]),
      cell(1, [
        [0, 0],
        [0, 0],
        [1, 1],
      ]), // degenerate
    ];
    const fc = voronoiCellsToGeoJSON({
      cells,
      generators,
      cellProperties: (c) => (c.point_index === 0 ? { index: 0 } : null),
    });
    expect(fc.features).toHaveLength(2);
  });
});
