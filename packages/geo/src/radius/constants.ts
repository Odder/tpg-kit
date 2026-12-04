// Shared by the page (RadiusLayer, DistanceFieldLayer) and the worker
// (service) — kept apart so importing them never pulls the engine into the
// main bundle.

/** Vector tile layer the outline lives in. */
export const RADIUS_TILE_LAYER = 'radius';
export const RADIUS_TILE_EXTENT = 4096;
/** Deepest zoom tiles are cut at; MapLibre overzooms past it. */
export const RADIUS_TILE_MAXZOOM = 16;

/** Distance-field tiles: pixels per side (one per CSS pixel at their zoom). */
export const FIELD_TILE_SIZE = 512;
/** Deepest zoom the field is rendered at; past it MapLibre interpolates, and
 *  the field is smooth enough between Voronoi edges not to show it. */
export const FIELD_TILE_MAXZOOM = 14;
/**
 * The field rides in elevation tiles: km = 64·red + green/4 + blue/1024. All
 * powers of two, so MapLibre packs colour-ramp stops into the same units
 * exactly (its packer divides by these factors; other factors can land a
 * byte on the wrong side of a carry).
 */
export const FIELD_ENCODING = { redFactor: 64, greenFactor: 1 / 4, blueFactor: 1 / 1024, baseShift: 0 } as const;
/** Largest distance the encoding holds (24 bits of 1/1024 km); farther saturates. */
export const FIELD_MAX_KM = (2 ** 24 - 1) / 1024;
