// getAntipode: these pin what it returns, branch by
// branch: east of Greenwich (lng > 0) moves west by 180°, everything else (the prime meridian and
// the west) moves east, and the latitude changes sign (0 becomes -0, as `-coord.lat` makes it).
import { describe, expect, it } from 'vitest';
import { getAntipode } from './antipode';

describe('getAntipode', () => {
  it('moves a point east of Greenwich 180° west and flips its latitude', () => {
    expect(getAntipode({ lat: 48.8584, lng: 2.2945 })).toEqual({ lat: -48.8584, lng: 2.2945 - 180 });
    expect(getAntipode({ lat: -33.8568, lng: 151.2153 })).toEqual({ lat: 33.8568, lng: 151.2153 - 180 });
    expect(getAntipode({ lat: 10, lng: 180 })).toEqual({ lat: -10, lng: 0 });
  });

  it('moves a point on or west of the prime meridian 180° east', () => {
    expect(getAntipode({ lat: 40.6892, lng: -74.0445 })).toEqual({ lat: -40.6892, lng: -74.0445 + 180 });
    expect(getAntipode({ lat: 51.4779, lng: 0 })).toEqual({ lat: -51.4779, lng: 180 });
    expect(getAntipode({ lat: 10, lng: -180 })).toEqual({ lat: -10, lng: 0 });
  });

  it('returns a new object with exactly lat and lng, and -0 for the equator', () => {
    const coord = { lat: 0, lng: 90 };
    const a = getAntipode(coord);
    expect(a).not.toBe(coord);
    expect(Object.keys(a)).toEqual(['lat', 'lng']);
    expect(Object.is(a.lat, -0)).toBe(true);
    expect(a.lng).toBe(-90);
    expect(getAntipode(getAntipode({ lat: 12.5, lng: 45 }))).toEqual({ lat: 12.5, lng: 45 });
  });
});
