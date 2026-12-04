// generateClosestContours labels its rings with formatDistance. It used to read the unit and the
// precision from the settings store; now they come in as its `format` option, and without one
// the label is the settings default (km, smart), which is what every caller got in tests.
import { describe, expect, it } from 'vitest';
import { generateClosestContours } from './contour-closest';
import { formatDistance, type DistanceFormatOptions } from './distance-format';

const targets = [{ coord: { lat: 10, lng: 10 } }, { coord: { lat: 40, lng: -30 } }];
const lineTargets = [{ coord: { lat: 10, lng: 10 }, lineEnd: { lat: 20, lng: 25 } }];

function labels(fc: ReturnType<typeof generateClosestContours>): unknown[] {
  return fc.features.map((f) => f.properties?.label);
}

describe('contour labels', () => {
  it('without a format, every label is formatDistance(km)', () => {
    for (const km of [0.4, 5, 55.5, 160.9]) {
      const fc = generateClosestContours(targets, 'point', km);
      expect(fc.features.length).toBeGreaterThan(0);
      expect(new Set(labels(fc))).toEqual(new Set([formatDistance(km)]));
    }
  });

  it('with a format, every label is formatDistance(km, format), in every mode', () => {
    const formats: DistanceFormatOptions[] = [{ unit: 'miles' }, { unit: 'smoots', precision: 'fixed' }, { unit: 'km', precision: 'fixed' }];
    for (const format of formats) {
      for (const km of [0.4, 55.5, 160.9]) {
        const point = generateClosestContours(targets, 'point', km, undefined, undefined, format);
        const line = generateClosestContours(lineTargets, 'line', km, undefined, undefined, format);
        const ring = generateClosestContours(targets, 'circle', km, 500, '#3b82f6', format);
        for (const fc of [point, line, ring]) {
          expect(fc.features.length).toBeGreaterThan(0);
          expect(new Set(labels(fc))).toEqual(new Set([formatDistance(km, format)]));
        }
      }
    }
  });

  it('the format changes only the labels, not the geometry or the colour', () => {
    const plain = generateClosestContours(targets, 'circle', 300, 500, '#3b82f6');
    const miles = generateClosestContours(targets, 'circle', 300, 500, '#3b82f6', { unit: 'miles' });
    const strip = (fc: typeof plain) => fc.features.map((f) => ({ geometry: f.geometry, color: f.properties?.color }));
    expect(strip(miles)).toEqual(strip(plain));
  });
});
