/**
 * The closest `cap` entries, in order — without sorting everything.
 *
 * Ranking 200k points by distance on every keystroke costs ~100 ms as a full
 * sort; keeping a bounded heap of the closest few hundred is a single pass and
 * a sort of `cap`, which is the part anyone actually scrolls.
 */
export function nearestIndices(distance: Float64Array, count: number, cap: number): number[] {
  const byDistance = (a: number, b: number) => distance[a] - distance[b];
  if (count <= cap) {
    const all = Array.from({ length: count }, (_, i) => i);
    return all.sort(byDistance);
  }

  // Max-heap of the best `cap` so far: the worst of them sits on top, so a new
  // entry only has to beat that one.
  const heap = new Int32Array(cap);
  let size = 0;
  const swap = (i: number, j: number) => {
    const t = heap[i];
    heap[i] = heap[j];
    heap[j] = t;
  };
  const up = (i: number) => {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (distance[heap[parent]] >= distance[heap[i]]) break;
      swap(parent, i);
      i = parent;
    }
  };
  const down = (i: number) => {
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let worst = i;
      if (l < size && distance[heap[l]] > distance[heap[worst]]) worst = l;
      if (r < size && distance[heap[r]] > distance[heap[worst]]) worst = r;
      if (worst === i) break;
      swap(i, worst);
      i = worst;
    }
  };

  for (let i = 0; i < count; i++) {
    if (size < cap) {
      heap[size++] = i;
      up(size - 1);
    } else if (distance[i] < distance[heap[0]]) {
      heap[0] = i;
      down(0);
    }
  }
  return Array.from(heap.subarray(0, size)).sort(byDistance);
}
