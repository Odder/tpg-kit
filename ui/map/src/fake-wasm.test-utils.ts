// A fake of the WASM module the Voronoi layers call: initWasm, wasmReady and wasmComputeVoronoi.
// The layers get it through vi.mock('@tpg-kit/geo-wasm') (`wasmReady` a Readable, as geo-wasm's
// is). The cells are synthetic but shaped as the kernel's are (see @tpg-kit/geo's
// WasmVoronoiCell), so the real voronoiCellsToGeoJSON runs on them.
import { createReadable } from '@tpg-kit/base';
import { createSignal } from 'solid-js';
import { trace } from './fake-maplibre.test-utils';

interface Cell {
  set_id: number;
  point_index: number;
  color_index: number;
  coords: [number, number][];
  neighbors: number[];
}

const readable = createReadable(false);
const [signal, setSignal] = createSignal(false);
let failNext = false;

/** Before each case: WASM not loaded yet, and the next computation succeeds. */
export function resetWasm(): void {
  readable.set(false);
  setSignal(false);
  failNext = false;
}

/** The next wasmComputeVoronoi answers null, as the kernel does when it fails. */
export function failNextVoronoi(): void {
  failNext = true;
}

function initWasm(): Promise<boolean> {
  trace.push('wasm initWasm()');
  return Promise.resolve().then(() => {
    trace.push('wasm ready');
    readable.set(true);
    setSignal(true);
    return true;
  });
}

/** A small quadrilateral around each point; neighbours are the previous and next points. */
function wasmComputeVoronoi(points: Array<{ lat: number; lng: number; setId: number }>): Cell[] | null {
  trace.push(`wasm computeVoronoi ${points.map((p) => `${p.lat},${p.lng},${p.setId}`).join(' ')}`);
  if (failNext) {
    failNext = false;
    return null;
  }
  const n = points.length;
  return points.map((p, i) => ({
    set_id: p.setId,
    point_index: i,
    color_index: (i * 3) % 8,
    coords: [
      [p.lng - 2, p.lat - 1],
      [p.lng + 2, p.lat - 1],
      [p.lng + 2, p.lat + 1],
      [p.lng - 2, p.lat + 1],
    ],
    neighbors: [(i + n - 1) % n, (i + 1) % n],
  }));
}

/** The fake as @tpg-kit/geo-wasm's module. */
export const newGeoWasm = () => ({ initWasm, wasmReady: readable, wasmComputeVoronoi });
/** The same fake with `wasmReady` a Solid signal, and `isWasmReady`. */
export const oldWasmGeo = () => ({ initWasm, wasmReady: signal, wasmComputeVoronoi, isWasmReady: () => signal() });
