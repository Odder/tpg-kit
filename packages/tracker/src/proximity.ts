// Self-contained proximity clustering (no app imports, so the package stays
// extractable). Greedy: each point joins the first existing cluster whose
// representative is within the threshold, using a spatial grid for O(n) average.

export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Partition points into clusters where members are within `thresholdMeters`. */
export function clusterByProximity<T extends { lat: number; lng: number }>(points: T[], thresholdMeters = 10): T[][] {
  if (points.length <= 1) return points.length ? [points.slice()] : [];

  const cellSize = Math.max((thresholdMeters / 111000) * 0.8, 0.0001);
  const cellKey = (lat: number, lng: number) => `${Math.floor(lat / cellSize)},${Math.floor(lng / cellSize)}`;

  const clusters: T[][] = [];
  const grid = new Map<string, { rep: T; idx: number }[]>();

  for (const point of points) {
    const cLat = Math.floor(point.lat / cellSize);
    const cLng = Math.floor(point.lng / cellSize);

    let target = -1;
    search: for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLng = -1; dLng <= 1; dLng++) {
        const cell = grid.get(`${cLat + dLat},${cLng + dLng}`);
        if (!cell) continue;
        for (const entry of cell) {
          if (distanceMeters(entry.rep.lat, entry.rep.lng, point.lat, point.lng) <= thresholdMeters) {
            target = entry.idx;
            break search;
          }
        }
      }
    }

    if (target === -1) {
      target = clusters.length;
      clusters.push([point]);
      const key = cellKey(point.lat, point.lng);
      const cell = grid.get(key);
      if (cell) cell.push({ rep: point, idx: target });
      else grid.set(key, [{ rep: point, idx: target }]);
    } else {
      clusters[target].push(point);
    }
  }

  return clusters;
}
