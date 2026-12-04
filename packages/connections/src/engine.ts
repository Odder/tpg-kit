// Stateful wrapper around the graph + analytics, shared by the worker and the
// main-thread fallback. Holds the current point cloud and the graph for the
// current threshold; per-island analytics are memoised until the graph changes.

import { makeCloud, buildGrid, buildGraph, meetings, type PointCloud, type Grid, type Graph, type Meeting } from './graph';
import {
  components,
  membersOf,
  distanceStats,
  betweenness,
  cutOffs,
  rankConnectors,
  type Components,
  type DistanceStats,
  type Betweenness,
  type ConnectorProgress,
} from './analysis';

export interface BuiltGraph {
  thresholdM: number;
  offsets: Int32Array;
  adj: Int32Array;
  edges: number;
  /** Island of each person (0 = biggest) and island sizes. */
  label: Int32Array;
  sizes: number[];
  ms: number;
}

export class Engine {
  private cloud: PointCloud | null = null;
  private grid: Grid | null = null;
  private graph: Graph | null = null;
  private comps: Components | null = null;
  private stats = new Map<number, DistanceStats>();
  private btw = new Map<number, Betweenness>();
  private cuts = new Map<number, Map<number, number[]>>();
  /** Bumps whenever the graph is replaced, so long jobs know they're stale. */
  generation = 0;

  load(latlng: Float64Array, ownerStart: Int32Array): void {
    this.cloud = makeCloud(latlng, ownerStart);
    this.grid = this.graph = this.comps = null;
    this.reset();
  }

  build(thresholdM: number): BuiltGraph {
    if (!this.cloud) throw new Error('No players loaded');
    const t0 = performance.now();
    this.grid = buildGrid(this.cloud, thresholdM);
    this.graph = buildGraph(this.cloud, this.grid);
    this.comps = components(this.graph);
    this.reset();
    return {
      thresholdM,
      offsets: this.graph.offsets,
      adj: this.graph.adj,
      edges: this.graph.edges,
      label: this.comps.label,
      sizes: this.comps.sizes,
      ms: performance.now() - t0,
    };
  }

  /** Where each pair met: their closest guesses first. */
  meetings(pairs: [number, number][], limit: number): Meeting[][] {
    const { cloud, grid } = this.need();
    return pairs.map(([u, v]) => meetings(cloud, grid, u, v, limit));
  }

  /** All-pairs hop statistics for one island. */
  distanceStats(island: number): DistanceStats {
    const { graph, comps } = this.need();
    let s = this.stats.get(island);
    if (!s) {
      s = distanceStats(graph, membersOf(comps, island));
      this.stats.set(island, s);
    }
    return s;
  }

  /**
   * The island's key connectors, streamed. `onProgress` gets every improvement;
   * the job yields to the event loop between evaluations and stops early when
   * `alive()` turns false (a new graph, a cancel).
   */
  async connectors(
    island: number,
    top: number,
    onProgress: (p: ConnectorProgress & { phase: 'betweenness' | 'ranking' }) => void,
    alive: () => boolean,
  ): Promise<void> {
    const gen = this.generation;
    const live = () => alive() && gen === this.generation;
    const stats = this.distanceStats(island);
    const { graph } = this.need();
    onProgress({ phase: 'betweenness', ranked: [], evaluated: 0, candidates: 0, done: false });
    await tick();
    if (!live()) return;
    let btw = this.btw.get(island);
    if (!btw) {
      btw = betweenness(graph, stats.nodes);
      this.btw.set(island, btw);
    }
    let cuts = this.cuts.get(island);
    if (!cuts) {
      cuts = cutOffs(graph, stats.nodes);
      this.cuts.set(island, cuts);
    }
    let last = 0;
    for (const p of rankConnectors(graph, stats, btw, cuts, top)) {
      if (!live()) return;
      // Throttle chatter: the list settles fast, then refines.
      const now = performance.now();
      if (p.done || now - last > 60) {
        onProgress({ ...p, phase: 'ranking' });
        last = now;
        await tick();
      }
    }
  }

  private reset(): void {
    this.generation++;
    this.stats.clear();
    this.btw.clear();
    this.cuts.clear();
  }

  private need() {
    if (!this.cloud || !this.grid || !this.graph || !this.comps) throw new Error('Graph not built');
    return { cloud: this.cloud, grid: this.grid, graph: this.graph, comps: this.comps };
  }
}

/** Let queued messages (a new threshold, a cancel) in between chunks of work. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
