import { describe, it, expect } from 'vitest';
import { zoneFeatures, fieldFeatures, regionPenaltyFeature, type FieldZone } from './penalty-field';

const opacityOf = (f: GeoJSON.Feature) => (f.properties as { opacity: number }).opacity;
const ringsOf = (f: GeoJSON.Feature) => (f.geometry as GeoJSON.Polygon).coordinates;

const zone = (over: Partial<FieldZone> = {}): FieldZone => ({
  center: { lat: 0, lng: 0 },
  radiusKm: 500,
  weight: 0,
  ...over,
});

describe('zoneFeatures', () => {
  it('draws a block as one disc, near-opaque', () => {
    const f = zoneFeatures(zone());
    expect(f).toHaveLength(1);
    expect(ringsOf(f[0])).toHaveLength(1); // solid, no hole
    expect(opacityOf(f[0])).toBeGreaterThan(0.75);
  });

  it('draws a soft zone as annuli, not nested discs', () => {
    // Nested discs would composite against each other and darken the middle far
    // past the weight — the hole is what keeps each band saying what it means.
    const f = zoneFeatures(zone({ weight: 0.2 }));
    expect(f.length).toBeGreaterThan(1);
    expect(ringsOf(f[0])).toHaveLength(1); // innermost is a disc
    for (const band of f.slice(1)) expect(ringsOf(band)).toHaveLength(2); // outer + hole
  });

  it('fades from the centre outwards', () => {
    const f = zoneFeatures(zone({ weight: 0.2 }));
    const opacities = f.map(opacityOf);
    for (let i = 1; i < opacities.length; i++) {
      expect(opacities[i]).toBeLessThan(opacities[i - 1]);
    }
  });

  it("the innermost band's opacity is the centre penalty", () => {
    // 30% odds at the centre → 70% red, the number the host typed.
    const f = zoneFeatures(zone({ weight: 0.3 }));
    expect(opacityOf(f[0])).toBeGreaterThan(0.6);
    expect(opacityOf(f[0])).toBeLessThanOrEqual(0.7);
  });

  it('a squared falloff holds the penalty further out than a rooted one', () => {
    const sq = zoneFeatures(zone({ weight: 0.2, falloff: 'squared' }));
    const rt = zoneFeatures(zone({ weight: 0.2, falloff: 'rooted' }));
    // Compare the same band index — squared must still be redder out there.
    const mid = Math.floor(sq.length / 2);
    expect(opacityOf(sq[mid])).toBeGreaterThan(opacityOf(rt[mid]));
  });

  it('draws nothing for a zone that changes nothing', () => {
    expect(zoneFeatures(zone({ weight: 1 }))).toEqual([]);
    expect(zoneFeatures(zone({ radiusKm: 0 }))).toEqual([]);
  });

  it('keeps a ring crossing the antimeridian continuous', () => {
    // Normalizing to ±180 here smears a band right across the map.
    const f = zoneFeatures(zone({ center: { lat: 0, lng: 179 }, radiusKm: 500 }));
    const lngs = ringsOf(f[0])[0].map((c) => c[0]);
    for (let i = 1; i < lngs.length; i++) {
      expect(Math.abs(lngs[i] - lngs[i - 1])).toBeLessThan(180);
    }
    expect(Math.max(...lngs)).toBeGreaterThan(180); // ran past, rather than wrapping
  });

  it('closes every ring', () => {
    for (const f of zoneFeatures(zone({ weight: 0.4 }))) {
      for (const ring of ringsOf(f)) {
        expect(ring[0]).toEqual(ring[ring.length - 1]);
      }
    }
  });
});

describe('discs that reach over a pole', () => {
  // Walking bearings 0→360 around a pole-covering disc traces a curve whose
  // longitude drifts a full turn instead of closing. Joining its ends yields a
  // ring enclosing everything EXCEPT the disc, so the map fills the inverse
  // with the pole punched out. These pin the cap that fixes it.

  /**
   * Is the point inside the polygon? Ray casting on the raw ring — the same
   * plane MapLibre fills in. Rings are built with CONTINUOUS longitudes, so a
   * cap can live in a window like [-378, -18]; the probe is shifted by whole
   * turns into that window before testing, exactly as the renderer wraps it.
   */
  const contains = (rings: number[][][], lng: number, lat: number): boolean => {
    const xs = rings.flat().map((p) => p[0]);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    let x = lng;
    while (x < lo) x += 360;
    while (x > hi) x -= 360;
    let inside = false;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > lat !== yj > lat && x < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
    }
    return inside;
  };

  it('covers the pole it reaches over, rather than everything but', () => {
    // Iceland-ish, wide enough to swallow the north pole.
    const rings = ringsOf(zoneFeatures(zone({ center: { lat: 65, lng: -18 }, radiusKm: 3500 }))[0]);
    // Every longitude at the top of the world is inside — that IS the cap, and
    // it's precisely what the inverted ring used to leave empty.
    for (const lng of [-18, 45, 120, -100, 170]) {
      expect(contains(rings, lng, 89.5)).toBe(true);
    }
    expect(contains(rings, -15, 66)).toBe(true); // the centre, in
    expect(contains(rings, -15, 0)).toBe(false); // the equator, out
    expect(contains(rings, 160, -40)).toBe(false); // the far hemisphere, out
  });

  it('does the same at the south pole', () => {
    const rings = ringsOf(zoneFeatures(zone({ center: { lat: -70, lng: 100 }, radiusKm: 3000 }))[0]);
    for (const lng of [100, 0, -140, 60]) {
      expect(contains(rings, lng, -89.5)).toBe(true);
    }
    expect(contains(rings, 103, -71)).toBe(true);
    expect(contains(rings, 103, 0)).toBe(false);
  });

  it('runs the cap edge along the pole line', () => {
    const rings = ringsOf(zoneFeatures(zone({ center: { lat: 80, lng: 0 }, radiusKm: 2000 }))[0]);
    const atPole = rings[0].filter(([, lat]) => lat === 90);
    expect(atPole).toHaveLength(2);
    // The two cap corners sit a full turn apart — that's the drift the walk
    // accumulated, closed off across the top.
    expect(Math.abs(atPole[0][0] - atPole[1][0])).toBeCloseTo(360, 0);
  });

  it('leaves an ordinary disc alone', () => {
    const rings = ringsOf(zoneFeatures(zone({ center: { lat: 0, lng: 0 }, radiusKm: 500 }))[0]);
    expect(rings).toHaveLength(1);
    expect(rings[0].some(([, lat]) => Math.abs(lat) === 90)).toBe(false);
    expect(rings[0][0]).toEqual(rings[0][rings[0].length - 1]);
  });

  it('past both poles, becomes the world with the antipode punched out', () => {
    // 12,000 km from the equator clears both poles but not the far side.
    const f = zoneFeatures(zone({ center: { lat: 0, lng: 0 }, radiusKm: 12_000 }));
    const rings = ringsOf(f[0]);
    expect(rings).toHaveLength(2); // world + hole
    expect(rings[0]).toEqual([
      [-180, -90],
      [180, -90],
      [180, 90],
      [-180, 90],
      [-180, -90],
    ]);
    // The hole is the ground still further than the radius: a disc around the
    // antipode. Everywhere else, poles included, is covered.
    expect(contains(rings, 180, 0)).toBe(false); // the antipode itself, out
    expect(contains(rings, 0, 0)).toBe(true); // the centre, in
    expect(contains(rings, 0, 89)).toBe(true); // both poles, in
    expect(contains(rings, 0, -89)).toBe(true);
  });

  it('a disc bigger than the sphere is simply everywhere', () => {
    const rings = ringsOf(zoneFeatures(zone({ center: { lat: 10, lng: 10 }, radiusKm: 25_000 }))[0]);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toEqual([
      [-180, -90],
      [180, -90],
      [180, 90],
      [-180, 90],
      [-180, -90],
    ]);
  });

  it('bands of a soft zone cap at the pole too, once they reach it', () => {
    // Outer bands clear the pole, inner ones don't — the annuli have to cope
    // with a capped outside and a plain inside in the same feature.
    const f = zoneFeatures(zone({ center: { lat: 78, lng: 20 }, radiusKm: 2400, weight: 0.25 }));
    expect(f.length).toBeGreaterThan(1);
    const capped = f.filter((x) => ringsOf(x)[0].some(([, lat]) => Math.abs(lat) === 90));
    expect(capped.length).toBeGreaterThan(0);
    for (const band of f) {
      for (const ring of ringsOf(band)) expect(ring.length).toBeGreaterThan(3);
    }
  });
});

describe('fieldFeatures', () => {
  it('puts every zone in one list, so overlaps composite', () => {
    // Two zones an inch apart: the renderer draws them into a single layer and
    // the overlap darkens to the product of their weights. That compositing IS
    // the multiplication the sampler does — hence one list, not one per zone.
    const a = zone({ weight: 0.3, center: { lat: 0, lng: 0 } });
    const b = zone({ weight: 0.3, center: { lat: 0, lng: 2 } });
    const all = fieldFeatures([a, b]);
    expect(all).toHaveLength(zoneFeatures(a).length + zoneFeatures(b).length);
  });

  it('is empty when nothing is pushing', () => {
    expect(fieldFeatures([])).toEqual([]);
  });
});

describe('regionPenaltyFeature', () => {
  const region: GeoJSON.Feature = {
    type: 'Feature',
    properties: { name: 'Testland' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0],
        ],
      ],
    },
  };

  it('reddens a region by how UNlikely it is', () => {
    expect(opacityOf(regionPenaltyFeature(region, 0)!)).toBe(1); // never → solid
    expect(opacityOf(regionPenaltyFeature(region, 0.25)!)).toBe(0.75);
  });

  it('leaves the most likely region untinted', () => {
    expect(regionPenaltyFeature(region, 1)).toBeNull();
  });

  it('keeps the region"s own properties', () => {
    const f = regionPenaltyFeature(region, 0.5)!;
    expect((f.properties as { name: string }).name).toBe('Testland');
  });
});
