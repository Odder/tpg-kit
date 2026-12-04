// What the radius Worker is sent and answers. A field tile's ImageBitmap is the type parameter
// `Image`, since core has no DOM types. The client itself is @tpg-kit/maplibre's.

import type { Deadzone } from './deadzones';
import type { FieldInfo, OutlineInfo, RegionRequest } from './service';

export type Request =
  | { id: number; op: 'outline'; key: string; latlng: Float64Array; radiusKm: number }
  | { id: number; op: 'regions'; key: string; latlng: Float64Array; items: RegionRequest[] }
  | { id: number; op: 'deadzones'; key: string; latlng: Float64Array; limit: number }
  | { id: number; op: 'field'; key: string; latlng: Float64Array }
  | { id: number; op: 'tile'; tileset: string; z: number; x: number; y: number }
  | { id: number; op: 'field-tile'; tileset: string; z: number; x: number; y: number };

export type Response<Image = unknown> =
  | { id: number; outline: OutlineInfo }
  | { id: number; deadzones: Deadzone[] }
  | { id: number; field: FieldInfo }
  | { id: number; tile: Uint8Array | null }
  | { id: number; image: Image }
  | { id: number; pixels: Uint8ClampedArray<ArrayBuffer> }
  | { id: number; error: string };
