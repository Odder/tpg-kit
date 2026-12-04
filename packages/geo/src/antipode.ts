// The antipode of a coordinate: the point on the opposite side of the Earth. The Closest pages'
// antipode zone and Hashed TPG's both start from it (D59: a pure function, so it moved here and
// hash needs nothing more of the Closest store).

import type { Coordinate } from './types';

// Calculate antipode of a coordinate (opposite side of Earth)
export function getAntipode(coord: Coordinate): Coordinate {
  return {
    lat: -coord.lat,
    lng: coord.lng > 0 ? coord.lng - 180 : coord.lng + 180,
  };
}
