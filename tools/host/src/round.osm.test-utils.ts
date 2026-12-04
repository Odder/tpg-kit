// The OpenStreetMap sampling a draw over land or countries reads (@tpg-kit/targets' osm-sampling.ts), on
// the Round page's cases: the cases' made-up world. The cases' countries are frame.site.test-utils.ts'
// three squares, which the real country map can't hold (it knows real territories only), so the sampling's
// data stands in here as the country list does; the generator that draws over it is the real one.
// round.equivalence.test.tsx hands this to it (vi.mock).
// What it leaves untested here (the data path through setOsmMaps, the territories and coastline, a load error,
// disputed claims, the precise re-check) is pinned in @tpg-kit/targets' and @tpg-kit/geocoder's own tests.
// Land is the three countries: a point is on land in one of them, and in a country inside its square.
import type { Coordinate } from '@tpg-kit/base';
import { syntheticCountries } from './frame.site.test-utils';

type Bbox = [number, number, number, number];

const inBox = (box: Bbox, c: Coordinate) => c.lng >= box[0] && c.lng <= box[2] && c.lat >= box[1] && c.lat <= box[3];

export function loadOsmSampling() {
  const areas = syntheticCountries();
  const land = (lat: number, lng: number) => areas.some((a) => inBox(a.bbox as Bbox, { lat, lng }));
  return Promise.resolve({
    areas,
    land,
    containsFor: (area: { bbox: number[] }) => (c: Coordinate) => inBox(area.bbox as Bbox, c),
    partsFor: (area: { bbox: number[] }) => [{ bbox: area.bbox as Bbox, contains: (c: Coordinate) => inBox(area.bbox as Bbox, c) }],
    preload: async () => true,
    precise: async () => (c: Coordinate) => land(c.lat, c.lng),
  });
}
