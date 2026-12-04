// What the tiler's Worker is sent and answers. The client comes with @tpg-kit/maplibre.

export type Request =
  | { id: number; op: 'points'; lat: Float64Array; lng: Float64Array }
  | { id: number; op: 'paint'; version: number; colour: Uint8Array; order: Uint8Array; palette: string[] }
  | { id: number; op: 'tile'; version: number; z: number; x: number; y: number };

export type Response = { id: number; ok: true } | { id: number; tile: Uint8Array | null } | { id: number; error: string };
