// What a layer's `compute` hands its `apply`, when it comes from the caller: plain data.
//
// `apply` tracks nothing, so a Solid store read there warns (STRICT_READ_UNTRACKED) and an edit
// inside it would never run the effect again. Every layer therefore reads what it uses in `compute`
// (or in a memo), where the reads are tracked:
// - points, arcs, markers and coordinates are read field by field as the layer builds its GeoJSON, so
//   they may be a store, store items in a plain array, or plain;
// - what goes to MapLibre as it is (a GeoJSON object, a dash array) goes through `plainOf`.
import type { Coordinate } from '@tpg-kit/geo';
import { deep } from 'solid-js';

/**
 * A value MapLibre is handed as it is: the value itself when it's plain, and a plain snapshot when
 * it's a Solid store, with everything in it tracked, so an edit inside the store runs the effect
 * again. For `compute` and memos only.
 *
 * Plain data costs one property lookup, whatever its size: it's neither walked nor copied. That
 * also means a store nested inside a plain object or array isn't found: such a value is a store all
 * the way from the top, or plain all the way down.
 *
 * `deep(undefined)` throws in solid-js 2.0.4, so a prop that may be missing comes through here.
 */
export function plainOf<T>(value: T): T {
  return value === undefined ? value : deep(value);
}

/** A coordinate's own two numbers, read where the caller is (in `compute`, they're tracked). */
export function latLng(c: Coordinate): Coordinate {
  return { lat: c.lat, lng: c.lng };
}
