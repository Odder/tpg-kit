// How big a field tile is on screen and how deep it's drawn. The client itself, with the
// tpghash:// protocol, is @tpg-kit/maplibre's.

import type { FieldDetail } from './field';

/** Screen pixels a field tile spans at its zoom (its image is 2^detail pixels). */
export const HASH_TILE_SIZE = 512;
/** Past this the hash's cells are bigger than the field's pixels everywhere: overzoom. */
export const hashFieldMaxZoom = (detail: FieldDetail) => 27 - detail;
