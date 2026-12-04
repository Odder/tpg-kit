// Graph analytics over the "who has met whom" graph: islands (components),
// degrees of separation (BFS), the shortest-chain DAG between two people,
// all-pairs distance statistics (bit-parallel BFS), betweenness (Brandes),
// articulation points, and the exact removal impact of a person.
//
// Everything is exact. Hops are unweighted, as in a Bacon number.

import type { Graph } from './graph';

// ─── Components ─────────────────────────────────────────────────────────────

export interface Components {
  /** Component of each person; 0 is the largest, then by size descending. */
  label: Int32Array;
  /** sizes[k] = people in component k. */
  sizes: number[];
}

export function components(g: Graph): Components {
  const raw = new Int32Array(g.n).fill(-1);
  const rawSizes: number[] = [];
  const queue = new Int32Array(g.n);
  for (let s = 0; s < g.n; s++) {
    if (raw[s] >= 0) continue;
    const id = rawSizes.length;
    let head = 0,
      tail = 0;
    queue[tail++] = s;
    raw[s] = id;
    while (head < tail) {
      const v = queue[head++];
      for (let e = g.offsets[v]; e < g.offsets[v + 1]; e++) {
        const w = g.adj[e];
        if (raw[w] < 0) {
          raw[w] = id;
          queue[tail++] = w;
        }
      }
    }
    rawSizes.push(tail);
  }
  // Relabel by size, largest first (discovery order breaks ties).
  const order = rawSizes.map((_, i) => i).sort((a, b) => rawSizes[b] - rawSizes[a] || a - b);
  const remap = new Int32Array(order.length);
  order.forEach((old, k) => {
    remap[old] = k;
  });
  const label = new Int32Array(g.n);
  for (let v = 0; v < g.n; v++) label[v] = remap[raw[v]];
  return { label, sizes: order.map((i) => rawSizes[i]) };
}

/** Members of component k, in person order. */
export function membersOf(c: Components, k: number): Int32Array {
  const out = new Int32Array(c.sizes[k]);
  let i = 0;
  for (let v = 0; v < c.label.length; v++) if (c.label[v] === k) out[i++] = v;
  return out;
}

/** The component as its own CSR graph, people renumbered 0..n-1 in `nodes` order. */
function subgraph(g: Graph, nodes: Int32Array): { offsets: Int32Array; adj: Int32Array } {
  const n = nodes.length;
  const local = new Int32Array(g.n).fill(-1);
  nodes.forEach((v, i) => {
    local[v] = i;
  });
  const offsets = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = nodes[i];
    offsets[i + 1] = offsets[i] + (g.offsets[v + 1] - g.offsets[v]);
  }
  const adj = new Int32Array(offsets[n]);
  for (let i = 0; i < n; i++) {
    const v = nodes[i];
    let k = offsets[i];
    for (let e = g.offsets[v]; e < g.offsets[v + 1]; e++) adj[k++] = local[g.adj[e]];
  }
  return { offsets, adj };
}

// ─── BFS ────────────────────────────────────────────────────────────────────

/** Hop distance from `src` to everyone (-1 = unreachable). */
export function bfs(g: Graph, src: number): Int32Array {
  const dist = new Int32Array(g.n).fill(-1);
  const queue = new Int32Array(g.n);
  let head = 0,
    tail = 0;
  dist[src] = 0;
  queue[tail++] = src;
  while (head < tail) {
    const v = queue[head++];
    const dv = dist[v] + 1;
    for (let e = g.offsets[v]; e < g.offsets[v + 1]; e++) {
      const w = g.adj[e];
      if (dist[w] < 0) {
        dist[w] = dv;
        queue[tail++] = w;
      }
    }
  }
  return dist;
}

// ─── Shortest chains between two people ─────────────────────────────────────
//
// A chain is a sequence of *people*. The graph holds one link per pair of
// players however many spots they met at, so two chains differ exactly when
// they pass through different people.

export interface ChainSpace {
  hops: number;
  /**
   * layers[k] = everyone standing k hops along at least one chain (honouring
   * the pins), most-travelled first.
   */
  layers: number[][];
  /** Chains passing through each person in `layers`. */
  through: (person: number) => number;
  /** Distinct chains (honouring the pins). A float — it can get astronomical. */
  count: number;
  /** Links some chain uses, as [hop k person, hop k + 1 person]. */
  links: [number, number][];
  /**
   * Everyone who could stand at hop k given the *other* pins, with how many
   * chains they'd leave — the choices for re-pinning that hop.
   */
  alternativesAt: (k: number) => { person: number; chains: number }[];
  /** The rank-th chain (0-based), most-travelled first, without listing the ones before it. */
  chainAt: (rank: number) => number[];
}

/**
 * Every shortest chain from a to b at once. w can stand on one exactly when
 * dist(a, w) + dist(w, b) = dist(a, b), at hop dist(a, w). `pins` (hop → person)
 * keep only the chains through those people.
 *
 * Counting is forward/backward path counting over those layers: chains through
 * w = (ways from a to w) × (ways from w to b). The same counts let `chainAt`
 * jump straight to any chain by rank, so a list of millions can be paged.
 */
export function chainSpace(g: Graph, a: number, b: number, pins: ReadonlyMap<number, number> = new Map()): ChainSpace | null {
  if (a === b) return null;
  const da = bfs(g, a);
  if (da[b] < 0) return null;
  const db = bfs(g, b);
  const hops = da[b];
  const onAt: number[][] = Array.from({ length: hops + 1 }, () => []);
  for (let v = 0; v < g.n; v++) if (da[v] >= 0 && da[v] + db[v] === hops) onAt[da[v]].push(v);
  // Pins that don't sit on a chain at their hop are ignored.
  const pinned = new Map([...pins].filter(([k, p]) => k > 0 && k < hops && da[p] === k && da[p] + db[p] === hops));

  /** Ways in from a (fwd) and on to b (bwd), ignoring the pin at hop `free`. */
  function count(free: number) {
    const allowed = (w: number, k: number) => k === free || !pinned.has(k) || pinned.get(k) === w;
    const fwd = new Float64Array(g.n),
      bwd = new Float64Array(g.n);
    fwd[a] = 1;
    for (let k = 1; k <= hops; k++) {
      for (const w of onAt[k]) {
        if (!allowed(w, k)) continue;
        let s = 0;
        for (let e = g.offsets[w]; e < g.offsets[w + 1]; e++) {
          const u = g.adj[e];
          if (da[u] === k - 1) s += fwd[u];
        }
        fwd[w] = s;
      }
    }
    bwd[b] = 1;
    for (let k = hops - 1; k >= 0; k--) {
      for (const w of onAt[k]) {
        if (!allowed(w, k)) continue;
        let s = 0;
        for (let e = g.offsets[w]; e < g.offsets[w + 1]; e++) {
          const x = g.adj[e];
          if (da[x] === k + 1) s += bwd[x];
        }
        bwd[w] = s;
      }
    }
    return { fwd, bwd };
  }

  const { fwd, bwd } = count(-1);
  const degree = (v: number) => g.offsets[v + 1] - g.offsets[v];
  const through = (w: number) => fwd[w] * bwd[w];
  const busiest = (x: number, y: number, cx: number, cy: number) => cy - cx || degree(y) - degree(x) || x - y;

  const layers = onAt.map((layer) => layer.filter((w) => through(w) > 0).sort((x, y) => busiest(x, y, through(x), through(y))));
  const links: [number, number][] = [];
  for (let k = 0; k < hops; k++) {
    for (const u of layers[k]) {
      for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
        const v = g.adj[e];
        if (da[v] === k + 1 && bwd[v] > 0 && through(v) > 0) links.push([u, v]);
      }
    }
  }

  return {
    hops,
    layers,
    through,
    count: fwd[b],
    links,
    alternativesAt(k) {
      if (k <= 0 || k >= hops) return [];
      const c = pinned.has(k) ? count(k) : { fwd, bwd };
      return onAt[k]
        .map((person) => ({ person, chains: c.fwd[person] * c.bwd[person] }))
        .filter((x) => x.chains > 0)
        .sort((x, y) => busiest(x.person, y.person, x.chains, y.chains));
    },
    chainAt(rank) {
      const path = [a];
      let cur = a,
        r = Math.max(0, Math.floor(rank));
      for (let k = 1; k <= hops; k++) {
        const next: number[] = [];
        for (let e = g.offsets[cur]; e < g.offsets[cur + 1]; e++) {
          const x = g.adj[e];
          if (da[x] === k && bwd[x] > 0) next.push(x);
        }
        next.sort((x, y) => busiest(x, y, bwd[x], bwd[y]));
        // Skip whole subtrees of chains until the rank falls inside one.
        let pick = next[next.length - 1];
        for (const x of next) {
          if (r < bwd[x]) {
            pick = x;
            break;
          }
          r -= bwd[x];
        }
        path.push(pick);
        cur = pick;
      }
      return path;
    },
  };
}

// ─── All-pairs distance statistics (bit-parallel BFS) ────────────────────────

export interface DistanceStats {
  /** The people analysed (one component); per-person stats index alongside. */
  nodes: Int32Array;
  /** Furthest anyone is from this person. */
  eccentricity: Int32Array;
  /** Σ hops to everyone else. */
  distSum: Float64Array;
  /** Σ 1/hops to everyone else. */
  invSum: Float64Array;
  /** histogram[d] = unordered pairs exactly d hops apart. */
  histogram: number[];
  diameter: number;
  /** Unordered pairs at the diameter (capped), as person indices. */
  diameterPairs: [number, number][];
  diameterPairCount: number;
  /** Mean hops over all unordered pairs. */
  meanDistance: number;
}

const popcount = (x: number) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

/**
 * Exact all-pairs hop statistics over one component: 32 BFS sources run at
 * once, packed into the bits of a word, so one level costs one pass over the
 * edges for 32 people. Each (source, target) pair is then touched once to
 * credit it to its source.
 */
export function distanceStats(g: Graph, nodes: Int32Array, maxPairs = 500): DistanceStats {
  const n = nodes.length;
  const { offsets, adj } = subgraph(g, nodes);
  const eccentricity = new Int32Array(n);
  const distSum = new Float64Array(n);
  const invSum = new Float64Array(n);
  const histogram: number[] = [0];
  const diameterPairs: [number, number][] = [];
  let diameter = 0,
    diameterPairCount = 0;

  const visited = new Uint32Array(n);
  let frontier = new Uint32Array(n),
    next = new Uint32Array(n);
  for (let s0 = 0; s0 < n; s0 += 32) {
    visited.fill(0);
    frontier.fill(0);
    for (let b = 0; b < 32 && s0 + b < n; b++) visited[s0 + b] = frontier[s0 + b] = (1 << b) >>> 0;
    for (let level = 1; ; level++) {
      let any = 0;
      for (let v = 0; v < n; v++) {
        let acc = 0;
        for (let e = offsets[v]; e < offsets[v + 1]; e++) acc |= frontier[adj[e]];
        acc &= ~visited[v];
        next[v] = acc;
        any |= acc;
      }
      if (!any) break;
      while (histogram.length <= level) histogram.push(0);
      const inv = 1 / level;
      for (let v = 0; v < n; v++) {
        let acc = next[v];
        if (!acc) continue;
        visited[v] |= acc;
        while (acc) {
          const low = acc & -acc;
          const s = s0 + 31 - Math.clz32(low);
          acc ^= low;
          distSum[s] += level;
          invSum[s] += inv;
          eccentricity[s] = level;
          if (s < v) {
            histogram[level]++;
            if (level > diameter) {
              diameter = level;
              diameterPairCount = 0;
              diameterPairs.length = 0;
            }
            if (level === diameter) {
              diameterPairCount++;
              if (diameterPairs.length < maxPairs) diameterPairs.push([nodes[s], nodes[v]]);
            }
          }
        }
      }
      const t = frontier;
      frontier = next;
      next = t;
    }
  }

  let total = 0;
  for (let i = 0; i < n; i++) total += distSum[i];
  const pairs = (n * (n - 1)) / 2;
  return {
    nodes,
    eccentricity,
    distSum,
    invSum,
    histogram,
    diameter,
    diameterPairs,
    diameterPairCount,
    meanDistance: pairs ? total / 2 / pairs : 0,
  };
}

// ─── Betweenness (Brandes) ──────────────────────────────────────────────────

export interface Betweenness {
  /** Shortest chains through each person, per unordered pair of others. */
  through: Float64Array;
  /**
   * The same, each pair weighted by its closeness 1/hops. A pair only drifts
   * apart when every one of its shortest chains runs through this person, and
   * then loses at most its whole closeness — so this bounds what everyone else
   * can lose without them.
   */
  harmonic: Float64Array;
  /**
   * Each pair weighted by 1/(d(d+1)) instead: what a d-hop pair loses per extra
   * hop, at most. Combined with how far apart this person's own contacts sit
   * without them (the detour), it gives a much tighter bound — see
   * `rankConnectors`.
   */
  drift: Float64Array;
}

/** Brandes' betweenness over one component, plus the two weighted variants. */
export function betweenness(g: Graph, nodes: Int32Array): Betweenness {
  const n = nodes.length;
  const { offsets, adj } = subgraph(g, nodes);
  const through = new Float64Array(n);
  const harmonic = new Float64Array(n);
  const drift = new Float64Array(n);
  const dist = new Int32Array(n);
  const sigma = new Float64Array(n);
  const delta = new Float64Array(n);
  const deltaH = new Float64Array(n);
  const deltaD = new Float64Array(n);
  const order = new Int32Array(n);

  for (let s = 0; s < n; s++) {
    dist.fill(-1);
    sigma.fill(0);
    dist[s] = 0;
    sigma[s] = 1;
    let head = 0,
      tail = 0;
    order[tail++] = s;
    while (head < tail) {
      const v = order[head++];
      const dv = dist[v] + 1;
      for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const w = adj[e];
        if (dist[w] < 0) {
          dist[w] = dv;
          order[tail++] = w;
        }
        if (dist[w] === dv) sigma[w] += sigma[v];
      }
    }
    delta.fill(0);
    deltaH.fill(0);
    deltaD.fill(0);
    // Generalised Brandes: δ(v) = Σ σ(v)/σ(w) · (f(w) + δ(w)) over successors w,
    // for f = 1, 1/d and 1/(d(d+1)).
    for (let k = tail - 1; k > 0; k--) {
      const w = order[k];
      const dw = dist[w];
      const c = (1 + delta[w]) / sigma[w];
      const ch = (1 / dw + deltaH[w]) / sigma[w];
      const cd = (1 / (dw * (dw + 1)) + deltaD[w]) / sigma[w];
      for (let e = offsets[w]; e < offsets[w + 1]; e++) {
        const v = adj[e];
        if (dist[v] === dw - 1) {
          delta[v] += sigma[v] * c;
          deltaH[v] += sigma[v] * ch;
          deltaD[v] += sigma[v] * cd;
        }
      }
      through[w] += delta[w];
      harmonic[w] += deltaH[w];
      drift[w] += deltaD[w];
    }
  }
  // Each unordered pair was counted from both ends.
  for (let i = 0; i < n; i++) {
    through[i] /= 2;
    harmonic[i] /= 2;
    drift[i] /= 2;
  }
  return { through, harmonic, drift };
}

// ─── Articulation points ────────────────────────────────────────────────────

/**
 * For every person whose removal splits their component: the sizes of the
 * pieces that break away from the biggest remaining piece, largest first.
 * Iterative Tarjan, so long chains can't overflow the stack.
 */
export function cutOffs(g: Graph, nodes: Int32Array): Map<number, number[]> {
  const n = nodes.length;
  const { offsets, adj } = subgraph(g, nodes);
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const size = new Int32Array(n);
  const parent = new Int32Array(n).fill(-1);
  const edgeAt = new Int32Array(n);
  const pieces: number[][] = Array.from({ length: n }, () => []);
  const stack = new Int32Array(n);
  let time = 0;

  for (let root = 0; root < n; root++) {
    if (disc[root] >= 0) continue;
    let sp = 0;
    stack[sp++] = root;
    disc[root] = low[root] = time++;
    size[root] = 1;
    edgeAt[root] = offsets[root];
    while (sp > 0) {
      const v = stack[sp - 1];
      if (edgeAt[v] < offsets[v + 1]) {
        const w = adj[edgeAt[v]++];
        if (disc[w] < 0) {
          parent[w] = v;
          disc[w] = low[w] = time++;
          size[w] = 1;
          edgeAt[w] = offsets[w];
          stack[sp++] = w;
        } else if (w !== parent[v] && disc[w] < low[v]) {
          low[v] = disc[w];
        }
      } else {
        sp--;
        const p = parent[v];
        if (p >= 0) {
          size[p] += size[v];
          if (low[v] < low[p]) low[p] = low[v];
          // v's subtree can't reach above p: removing p cuts it loose.
          if (low[v] >= disc[p]) pieces[p].push(size[v]);
        }
      }
    }
  }

  const out = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    // The root's pieces are its child subtrees; anyone else also keeps the
    // piece holding their parent.
    const all = parent[i] < 0 ? [...pieces[i]] : [...pieces[i], n - 1 - pieces[i].reduce((a, b) => a + b, 0)];
    if (all.length < 2) continue;
    all.sort((a, b) => b - a);
    out.set(nodes[i], all.slice(1));
  }
  return out;
}

// ─── Removal impact ─────────────────────────────────────────────────────────

export interface Reach {
  /** Ordered pairs still connected. */
  pairs: number;
  /** Σ hops and Σ 1/hops over those ordered pairs. */
  distSum: number;
  invSum: number;
}

/**
 * All-pairs reach of a component with one person left out, using the same
 * 32-sources-per-word BFS as `distanceStats` but keeping totals only.
 */
export class ReachCounter {
  private offsets: Int32Array;
  private adj: Int32Array;
  private local: Int32Array;
  private visited: Uint32Array;
  private frontier: Uint32Array;
  private next: Uint32Array;

  constructor(
    g: Graph,
    readonly nodes: Int32Array,
  ) {
    const n = nodes.length;
    this.local = new Int32Array(g.n).fill(-1);
    nodes.forEach((v, i) => {
      this.local[v] = i;
    });
    ({ offsets: this.offsets, adj: this.adj } = subgraph(g, nodes));
    this.visited = new Uint32Array(n);
    this.frontier = new Uint32Array(n);
    this.next = new Uint32Array(n);
  }

  /** Reach among everyone except `person` (pass -1 to keep everyone). */
  without(person: number): Reach {
    const { offsets, adj, visited } = this;
    const n = this.nodes.length;
    const blocked = person >= 0 ? this.local[person] : -1;
    let pairs = 0,
      distSum = 0,
      invSum = 0;
    let frontier = this.frontier,
      next = this.next;

    for (let s0 = 0; s0 < n; s0 += 32) {
      visited.fill(0);
      frontier.fill(0);
      for (let b = 0; b < 32 && s0 + b < n; b++) {
        if (s0 + b !== blocked) visited[s0 + b] = frontier[s0 + b] = (1 << b) >>> 0;
      }
      for (let level = 1; ; level++) {
        let found = 0;
        for (let v = 0; v < n; v++) {
          if (v === blocked) {
            next[v] = 0;
            continue;
          }
          let acc = 0;
          for (let e = offsets[v]; e < offsets[v + 1]; e++) acc |= frontier[adj[e]];
          acc &= ~visited[v];
          next[v] = acc;
          // Safe to mark now: this level reads neighbours' frontier, never their visited.
          if (acc) {
            visited[v] |= acc;
            found += popcount(acc);
          }
        }
        if (!found) break;
        pairs += found;
        distSum += found * level;
        invSum += found / level;
        const t = frontier;
        frontier = next;
        next = t;
      }
    }
    this.frontier = frontier;
    this.next = next;
    return { pairs, distSum, invSum };
  }

  /**
   * How far apart this person's contacts end up without them: the most hops
   * between two of their neighbours that can still reach each other (0 with
   * fewer than two). Neighbours that can't reach each other at all are left to
   * the articulation analysis.
   */
  detour(person: number): number {
    const { offsets, adj, visited } = this;
    const n = this.nodes.length;
    const blocked = this.local[person];
    const nb = adj.subarray(offsets[blocked], offsets[blocked + 1]);
    if (nb.length < 2) return 0;
    let frontier = this.frontier,
      next = this.next;
    let worst = 0;

    for (let b0 = 0; b0 < nb.length; b0 += 32) {
      const batch = Math.min(32, nb.length - b0);
      const full = batch === 32 ? 0xffffffff : (1 << batch) - 1;
      visited.fill(0);
      frontier.fill(0);
      for (let b = 0; b < batch; b++) visited[nb[b0 + b]] = frontier[nb[b0 + b]] = (1 << b) >>> 0;
      for (let level = 1; ; level++) {
        let any = 0;
        for (let v = 0; v < n; v++) {
          if (v === blocked) {
            next[v] = 0;
            continue;
          }
          let acc = 0;
          for (let e = offsets[v]; e < offsets[v + 1]; e++) acc |= frontier[adj[e]];
          acc &= ~visited[v];
          next[v] = acc;
          any |= acc;
        }
        if (!any) break;
        for (let v = 0; v < n; v++) visited[v] |= next[v];
        // Some contact first reached another at this level; stop once every
        // contact has been reached from every source in the batch.
        let complete = true;
        for (let k = 0; k < nb.length; k++) {
          if (next[nb[k]]) worst = level;
          if ((visited[nb[k]] & full) >>> 0 !== full) complete = false;
        }
        if (complete) break;
        const t = frontier;
        frontier = next;
        next = t;
      }
    }
    this.frontier = frontier;
    this.next = next;
    return worst;
  }
}

export interface ConnectorImpact {
  person: number;
  /**
   * Harmonic-mean separation among everyone else, with and without this
   * person. A pair that loses touch counts as infinitely far apart, which the
   * harmonic mean absorbs gracefully (1/∞ = 0) — the plain mean can't.
   */
  before: number;
  after: number;
  /** Plain mean separation among everyone else who's still connected. */
  meanBefore: number;
  meanAfter: number;
  /** People cut off from the biggest remaining group. */
  cutOff: number;
  /** Unordered pairs that lose touch entirely. */
  pairsLost: number;
  /** Chains through them (betweenness), for context. */
  through: number;
}

export interface ConnectorProgress {
  ranked: ConnectorImpact[];
  /** Exact evaluations done, and how many it could have taken at most. */
  evaluated: number;
  candidates: number;
  done: boolean;
}

/** Unordered pairs that lose touch when the pieces split off from the rest. */
function lostPairs(n: number, pieces: number[] | undefined): number {
  if (!pieces?.length) return 0;
  let sum = 0,
    sq = 0;
  for (const p of pieces) {
    sum += p;
    sq += p * p;
  }
  const rest = n - 1 - sum;
  return (sum * sum - sq) / 2 + sum * rest;
}

/**
 * The `top` people whose absence would stretch the component's separation the
 * most, exactly. Removing someone is a full all-pairs recount, so it's spent
 * only on people who could still make the list (branch and bound):
 *
 * - A pair (s, t) only drifts apart when *every* shortest chain runs through
 *   the person, and then loses at most its closeness 1/d — so the
 *   1/d-weighted betweenness bounds the total loss.
 * - Tighter, once the person's detour R is known (how far apart their contacts
 *   sit without them): a pair that stays connected gets at most R − 2 hops
 *   longer, losing at most (R − 2)/(d(d + 1)); a pair that loses touch loses
 *   1/d ≤ 1/2, and the articulation analysis says exactly how many do.
 *
 * Candidates come off a max-heap by bound; the first time, the bound is
 * refined with the detour, the second time they're counted exactly. Once the
 * best remaining bound can't beat the list, the list is final.
 * Yields after every exact count so a caller can stream the leaderboard.
 */
export function* rankConnectors(g: Graph, stats: DistanceStats, btw: Betweenness, cuts: Map<number, number[]>, top = 20): Generator<ConnectorProgress> {
  const { nodes } = stats;
  const n = nodes.length;
  const others = (n - 1) * (n - 2); // ordered pairs not involving the removed person
  if (n < 3) {
    yield { ranked: [], evaluated: 0, candidates: 0, done: true };
    return;
  }

  let invTotal = 0,
    distTotal = 0;
  for (let i = 0; i < n; i++) {
    invTotal += stats.invSum[i];
    distTotal += stats.distSum[i];
  }
  // Rise in harmonic-mean separation if the others lose `loss` closeness (ordered).
  const rise = (h0: number, loss: number) => (h0 - loss > 0 ? others / (h0 - loss) - others / h0 : Infinity);

  const heap = new MaxHeap<Candidate>();
  for (let i = 0; i < n; i++) {
    if (btw.harmonic[i] <= 0) continue; // nobody's chain depends on them
    const h0 = invTotal - 2 * stats.invSum[i];
    heap.push({ i, h0, bound: rise(h0, Math.min(2 * btw.harmonic[i], h0)), refined: false });
  }
  const candidates = heap.size;

  const reach = new ReachCounter(g, nodes);
  const ranked: ConnectorImpact[] = [];
  let evaluated = 0;
  while (heap.size) {
    const floor = ranked.length >= top ? ranked[top - 1].after - ranked[top - 1].before : -1;
    const c = heap.peek()!;
    if (c.bound <= floor) break;
    heap.pop();
    const person = nodes[c.i];
    const pieces = cuts.get(person) ?? [];

    if (!c.refined) {
      const extra = Math.max(0, reach.detour(person) - 2);
      const loss = 2 * Math.min(btw.harmonic[c.i], extra * btw.drift[c.i] + lostPairs(n, pieces) / 2);
      heap.push({ ...c, bound: Math.min(c.bound, rise(c.h0, Math.min(loss, c.h0))), refined: true });
      continue;
    }

    const r = reach.without(person);
    ranked.push({
      person,
      before: others / c.h0,
      after: r.invSum > 0 ? others / r.invSum : Infinity,
      meanBefore: (distTotal - 2 * stats.distSum[c.i]) / others,
      meanAfter: r.pairs ? r.distSum / r.pairs : 0,
      cutOff: pieces.reduce((a, b) => a + b, 0),
      pairsLost: (others - r.pairs) / 2,
      through: btw.through[c.i],
    });
    ranked.sort((a, b) => b.after - b.before - (a.after - a.before) || b.through - a.through);
    if (ranked.length > top) ranked.length = top;
    evaluated++;
    yield { ranked: ranked.slice(), evaluated, candidates, done: false };
  }
  yield { ranked: ranked.slice(), evaluated, candidates, done: true };
}

interface Candidate {
  i: number;
  h0: number;
  bound: number;
  refined: boolean;
}

/** Binary max-heap on `bound`. */
class MaxHeap<T extends { bound: number }> {
  private items: T[] = [];
  get size() {
    return this.items.length;
  }
  peek(): T | undefined {
    return this.items[0];
  }
  push(item: T): void {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].bound >= a[i].bound) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < a.length && a[l].bound > a[m].bound) m = l;
        if (r < a.length && a[r].bound > a[m].bound) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}
