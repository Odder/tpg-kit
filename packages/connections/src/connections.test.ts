import { describe, it, expect } from 'vitest';
import { makeCloud, buildGrid, buildGraph, meetings, toCsr, EARTH_RADIUS_M, type Graph } from './graph';
import { components, membersOf, bfs, chainSpace, distanceStats, betweenness, cutOffs, ReachCounter, rankConnectors } from './analysis';
import { Engine } from './engine';
import { buildPeople, peopleFromList } from './people';
import type { PlayerIndex } from '@tpg-kit/tracker';

/** Metres → degrees of latitude. */
const dLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);

function cloudOf(people: [number, number][][]) {
  const ownerStart = new Int32Array(people.length + 1);
  people.forEach((pts, i) => {
    ownerStart[i + 1] = ownerStart[i] + pts.length;
  });
  const latlng = new Float64Array(ownerStart[people.length] * 2);
  let k = 0;
  for (const pts of people)
    for (const [la, lo] of pts) {
      latlng[k++] = la;
      latlng[k++] = lo;
    }
  return makeCloud(latlng, ownerStart);
}

function graphOf(n: number, edges: [number, number][]): Graph {
  return toCsr(n, Int32Array.from(edges.map((e) => e[0])), Int32Array.from(edges.map((e) => e[1])), edges.length);
}

const neighbours = (g: Graph, v: number) => [...g.adj.subarray(g.offsets[v], g.offsets[v + 1])].sort((a, b) => a - b);

/** Mulberry32 — deterministic random graphs. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomGraph(n: number, m: number, seed: number): Graph {
  const r = rng(seed);
  const seen = new Set<string>();
  const edges: [number, number][] = [];
  while (edges.length < m) {
    const a = Math.floor(r() * n),
      b = Math.floor(r() * n);
    if (a === b) continue;
    const [u, v] = a < b ? [a, b] : [b, a];
    if (seen.has(`${u},${v}`)) continue;
    seen.add(`${u},${v}`);
    edges.push([u, v]);
  }
  return graphOf(n, edges);
}

describe('buildGraph', () => {
  it('links people whose guesses are within the threshold, and only them', () => {
    const cloud = cloudOf([
      [[48.8584, 2.2945]],
      [[48.8584 + dLat(60), 2.2945]], // 60 m north of person 0
      [[48.8584 + dLat(300), 2.2945]], // 240 m further
    ]);
    const at = (m: number) => buildGraph(cloud, buildGrid(cloud, m));
    expect(at(50).edges).toBe(0);
    expect(neighbours(at(100), 0)).toEqual([1]);
    expect(neighbours(at(100), 2)).toEqual([]);
    expect(neighbours(at(250), 1)).toEqual([0, 2]);
    expect(neighbours(at(400), 0)).toEqual([1, 2]);
  });

  it('meets across the antimeridian and at the pole', () => {
    const lngStep = dLat(40); // ~40 m apart at the equator
    const cloud = cloudOf([
      [[0, 180 - lngStep / 2]],
      [[0, -180 + lngStep / 2]],
      [[90, 0]],
      [[90 - dLat(30), 45]], // 30 m from the pole, any longitude
    ]);
    const g = buildGraph(cloud, buildGrid(cloud, 50));
    expect(neighbours(g, 0)).toEqual([1]);
    expect(neighbours(g, 2)).toEqual([3]);
  });

  it('never links a person to themselves, and lists each pair once', () => {
    const cloud = cloudOf([
      [
        [10, 10],
        [10, 10 + 1e-5],
        [10 + 1e-5, 10],
      ],
      [
        [10, 10 + 5e-6],
        [10 + 5e-6, 10],
      ],
    ]);
    const g = buildGraph(cloud, buildGrid(cloud, 100));
    expect(g.edges).toBe(1);
    expect(neighbours(g, 0)).toEqual([1]);
  });

  it('reports where two people met, closest first, in metres', () => {
    const cloud = cloudOf([
      [
        [0, 0],
        [1, 1],
      ],
      [
        [dLat(80), 0],
        [1 + dLat(20), 1],
      ],
    ]);
    const grid = buildGrid(cloud, 100);
    const m = meetings(cloud, grid, 0, 1);
    expect(m.map((x) => [x.i, x.j])).toEqual([
      [1, 3],
      [0, 2],
    ]);
    expect(m[0].meters).toBeCloseTo(20, 3);
    expect(m[1].meters).toBeCloseTo(80, 3);
    // Asked the other way round, the point indices follow the people.
    expect(meetings(cloud, grid, 1, 0)[0]).toMatchObject({ i: 3, j: 1 });
  });
});

describe('components', () => {
  it('labels islands biggest first', () => {
    const g = graphOf(7, [
      [0, 1],
      [2, 3],
      [3, 4],
      [4, 5],
    ]);
    const c = components(g);
    expect(c.sizes).toEqual([4, 2, 1]);
    expect([...membersOf(c, 0)]).toEqual([2, 3, 4, 5]);
    expect([...membersOf(c, 1)]).toEqual([0, 1]);
    expect([...membersOf(c, 2)]).toEqual([6]);
  });
});

describe('chainSpace', () => {
  // 0 → {1, 2} → 3 → {4, 5, 6} → 7: 2 × 3 = 6 shortest chains of 4 hops.
  const g = graphOf(9, [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 3],
    [3, 4],
    [3, 5],
    [3, 6],
    [4, 7],
    [5, 7],
    [6, 7],
    [7, 8],
  ]);

  it('counts every shortest chain and lays them out by hop', () => {
    const sp = chainSpace(g, 0, 7)!;
    expect(sp.hops).toBe(4);
    expect(sp.count).toBe(6);
    expect(sp.layers.map((l) => [...l].sort())).toEqual([[0], [1, 2], [3], [4, 5, 6], [7]]);
    expect(sp.through(3)).toBe(6);
    expect(sp.through(5)).toBe(2);
    expect(sp.links).toHaveLength(2 + 2 + 3 + 3);
    expect(chainSpace(graphOf(3, [[0, 1]]), 0, 2)).toBeNull();
    expect(chainSpace(g, 3, 3)).toBeNull();
  });

  it('pages through every chain exactly once', () => {
    const sp = chainSpace(g, 0, 7)!;
    const all = Array.from({ length: sp.count }, (_, r) => sp.chainAt(r).join('-'));
    expect(new Set(all).size).toBe(6);
    expect(all.every((c) => c.startsWith('0-') && c.endsWith('-7'))).toBe(true);
  });

  it('keeps only the chains through pinned people, and offers the alternatives', () => {
    const sp = chainSpace(
      g,
      0,
      7,
      new Map([
        [1, 2],
        [3, 6],
      ]),
    )!;
    expect(sp.count).toBe(1);
    expect(sp.chainAt(0)).toEqual([0, 2, 3, 6, 7]);
    // Re-pinning hop 3 could pick any of 4, 5, 6 (one chain each, given hop 1 = 2).
    expect(
      sp
        .alternativesAt(3)
        .map((x) => x.person)
        .sort(),
    ).toEqual([4, 5, 6]);
    expect(sp.alternativesAt(3).every((x) => x.chains === 1)).toBe(true);
    // A pin off the chains (8 is never on one) is ignored.
    expect(chainSpace(g, 0, 7, new Map([[2, 8]]))!.count).toBe(6);
  });

  it('matches brute-force enumeration of distinct people-chains', () => {
    for (const seed of [11, 12, 13, 14]) {
      const rg = randomGraph(60, 130, seed);
      const nodes = membersOf(components(rg), 0);
      for (let t = 0; t < 6; t++) {
        const a = nodes[(t * 7) % nodes.length],
          b = nodes[(t * 13 + 5) % nodes.length];
        const sp = chainSpace(rg, a, b);
        if (!sp) continue;
        // DFS every shortest path a → b.
        const db = bfs(rg, b);
        const want: string[] = [];
        const walk = (v: number, path: number[]) => {
          if (v === b) {
            want.push(path.join('-'));
            return;
          }
          for (let e = rg.offsets[v]; e < rg.offsets[v + 1]; e++) {
            const w = rg.adj[e];
            if (db[w] === db[v] - 1) walk(w, [...path, w]);
          }
        };
        walk(a, [a]);
        const got = Array.from({ length: sp.count }, (_, r) => sp.chainAt(r).join('-'));
        expect(got.sort()).toEqual(want.sort());
      }
    }
  });
});

describe('distanceStats', () => {
  it('matches plain BFS on random graphs', () => {
    for (const seed of [1, 2, 3]) {
      const g = randomGraph(90, 140, seed);
      const nodes = membersOf(components(g), 0);
      const st = distanceStats(g, nodes);
      let diameter = 0;
      const hist: number[] = [];
      nodes.forEach((s, i) => {
        const d = bfs(g, s);
        let sum = 0,
          inv = 0,
          ecc = 0;
        for (const t of nodes) {
          if (t === s) continue;
          sum += d[t];
          inv += 1 / d[t];
          ecc = Math.max(ecc, d[t]);
          if (t > s) hist[d[t]] = (hist[d[t]] ?? 0) + 1;
        }
        expect(st.distSum[i]).toBe(sum);
        expect(st.invSum[i]).toBeCloseTo(inv, 9);
        expect(st.eccentricity[i]).toBe(ecc);
        diameter = Math.max(diameter, ecc);
      });
      expect(st.diameter).toBe(diameter);
      expect(st.histogram.slice(1)).toEqual(hist.slice(1).map((x) => x ?? 0));
      for (const [a, b] of st.diameterPairs) expect(bfs(g, a)[b]).toBe(diameter);
    }
  });
});

describe('betweenness', () => {
  it('matches the textbook values on a path', () => {
    // 0 - 1 - 2 - 3: node 1 sits on (0,2) and (0,3); node 2 on (0,3) and (1,3).
    const g = graphOf(4, [
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    const b = betweenness(g, Int32Array.from([0, 1, 2, 3]));
    expect([...b.through]).toEqual([0, 2, 2, 0]);
    // Drift weighs (0,2) by 1/(2·3) and (0,3) by 1/(3·4).
    expect(b.drift[1]).toBeCloseTo(1 / 6 + 1 / 12, 12);
  });
});

describe('cutOffs', () => {
  it('finds who splits an island and how much breaks away', () => {
    // A triangle 0-1-2, a tail 2-3-4, and a spur 1-5.
    const g = graphOf(6, [
      [0, 1],
      [1, 2],
      [0, 2],
      [2, 3],
      [3, 4],
      [1, 5],
    ]);
    const cuts = cutOffs(g, Int32Array.from([0, 1, 2, 3, 4, 5]));
    expect(cuts.get(2)).toEqual([2]); // the tail {3, 4}
    expect(cuts.get(3)).toEqual([1]); // {4}
    expect(cuts.get(1)).toEqual([1]); // {5}
    expect(cuts.has(0)).toBe(false);
    expect(cuts.has(4)).toBe(false);
  });

  it('handles a star centred on the DFS root', () => {
    const g = graphOf(4, [
      [0, 1],
      [0, 2],
      [0, 3],
    ]);
    expect(cutOffs(g, Int32Array.from([0, 1, 2, 3])).get(0)).toEqual([1, 1]);
  });
});

describe('rankConnectors', () => {
  it('returns exactly the brute-force top list', () => {
    for (const seed of [4, 5, 6, 7]) {
      const g = randomGraph(120, 170, seed);
      const nodes = membersOf(components(g), 0);
      const stats = distanceStats(g, nodes);
      const btw = betweenness(g, nodes);
      const cuts = cutOffs(g, nodes);
      let last;
      for (const p of rankConnectors(g, stats, btw, cuts, 8)) last = p;

      const n = nodes.length,
        others = (n - 1) * (n - 2);
      const total = stats.invSum.reduce((a, b) => a + b, 0);
      const reach = new ReachCounter(g, nodes);
      const brute = [...nodes]
        .map((v, i) => {
          const r = reach.without(v);
          return { v, delta: (r.invSum > 0 ? others / r.invSum : Infinity) - others / (total - 2 * stats.invSum[i]) };
        })
        .sort((a, b) => b.delta - a.delta);

      const got = last!.ranked.map((r) => r.after - r.before);
      expect(got).toHaveLength(8);
      got.forEach((d, k) => expect(d).toBeCloseTo(brute[k].delta, 9));
      expect(last!.evaluated).toBeLessThan(n);
    }
  });

  it('counts the players a bridge cuts off', () => {
    // Two triangles joined through 3: removing 3 strands one triangle.
    const g = graphOf(7, [
      [0, 1],
      [1, 2],
      [0, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [4, 6],
    ]);
    const nodes = membersOf(components(g), 0);
    let last;
    for (const p of rankConnectors(g, distanceStats(g, nodes), betweenness(g, nodes), cutOffs(g, nodes), 3)) last = p;
    expect(last!.ranked[0]).toMatchObject({ person: 3, cutOff: 3, pairsLost: 9 });
  });
});

describe('Engine', () => {
  it('builds, analyses and streams connectors end to end', async () => {
    const e = new Engine();
    const step = dLat(50);
    // A chain of five people, each 50 m from the next.
    const latlng = Float64Array.from([0, 1, 2, 3, 4].flatMap((i) => [i * step, 0]));
    e.load(latlng, Int32Array.from([0, 1, 2, 3, 4, 5]));
    const g = e.build(60);
    expect(g.edges).toBe(4);
    expect(g.sizes).toEqual([5]);
    expect(e.distanceStats(0).diameter).toBe(4);
    const updates: number[] = [];
    await e.connectors(
      0,
      3,
      (p) => {
        if (p.phase === 'ranking') updates.push(p.ranked[0]?.person ?? -1);
      },
      () => true,
    );
    expect(updates.at(-1)).toBe(2); // the middle of the chain
    expect(e.build(40).edges).toBe(0);
  });
});

describe('buildPeople', () => {
  // Three handles: "ann" (12 points), "bo" and "bo2" (6 each, aliases of one person), "cy" (3).
  const pts = (n: number, lat: number) => Array.from({ length: n }, (_, i) => [lat, i * 0.01, [[0, '1', '1', 0]]]);
  const user = (h: string, n: number, lat: number) => ({ h, d: h.toUpperCase(), stem: h, n, p: pts(n, lat) });
  const index = {
    games: ['G'],
    servers: ['S'],
    users: [user('ann', 12, 1), user('bo', 6, 2), user('bo2', 6, 3), user('cy', 3, 4)],
  } as unknown as PlayerIndex;

  it('leaves out players below the minimum, counting an alias group together', () => {
    const p = buildPeople(index, { bo: ['bo2'] }, 10);
    expect([...p.keys].sort()).toEqual(['ann', 'bo']);
    expect(p.count).toBe(2);
    expect(p.excluded).toBe(1);
    expect(p.ownerStart[p.count]).toBe(24);
    expect(p.byHandle.get('bo2')).toBe(p.byHandle.get('bo'));
    expect(p.byHandle.has('cy')).toBe(false);
  });

  it('keeps everyone at a minimum of one, and splits aliases when not merged', () => {
    const p = buildPeople(index, {}, 1);
    expect(p.count).toBe(4);
    expect(p.excluded).toBe(0);
    expect(buildPeople(index, {}, 10).keys).toEqual(['ann']);
  });
});

describe('peopleFromList', () => {
  it('lays out a hand-picked list and labels rounds from the points themselves', () => {
    const p = peopleFromList([
      {
        key: 'ann',
        name: 'Ann',
        points: [
          { lat: 1, lng: 2, occurrences: [{ type: 'tracker', game: 'World TPG', season: '3', round: '5' }] },
          { lat: 3, lng: 4 },
        ],
      },
      { key: 'csv:bo', name: 'Bo', points: [{ lat: 5, lng: 6 }] },
    ]);
    expect(p.count).toBe(2);
    expect([...p.ownerStart]).toEqual([0, 2, 3]);
    expect([...p.latlng]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(p.byHandle.get('csv:bo')).toBe(1);
    expect(p.roundsAt(0)).toEqual(['World TPG S3 R5']);
    expect(p.roundsAt(2)).toEqual([]);
    expect(p.excluded).toBe(0);
  });
});
