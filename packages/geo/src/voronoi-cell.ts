export interface WasmVoronoiCell {
  set_id: number;
  point_index: number;
  color_index: number; // graph coloring index (0-7), computed in WASM
  coords: [number, number][]; // [lng, lat] raw vertices (NOT closed)
  neighbors: number[]; // indices of neighboring points (Delaunay edges)
}
