// State for the Connections page: who the people are, the "met within N
// metres" graph for the current threshold, and what the visitor is looking at.
// The graph is built in a worker; the cheap per-click queries (a chain between
// two people, someone's ripple of contacts) run right here on the main thread
// against a copy of the adjacency.

import { batch, createContext, createEffect, createMemo, createSignal, on, onCleanup, untrack, useContext } from 'solid-js';
import { trackerIndex, combinedAliases } from '@tpg-kit/shell/tracker';
import { buildPeople, peopleFromList, type People } from '@tpg-kit/connections';
import { createRoster } from './roster';
import {
  loadPeople, buildGraphAsync, meetingsAsync, distanceStatsAsync, streamConnectors,
  type BuiltGraph, type DistanceStats, type ConnectorUpdate,
} from './client';
import { bfs, chainSpace, type ChainSpace } from '@tpg-kit/connections';
import type { Graph } from '@tpg-kit/connections';
import type { Coordinate } from '@tpg-kit/geo';

export type View = 'path' | 'islands' | 'longest' | 'connectors';

const WITHIN_KEY = 'tpg_connections_within';
export const DEFAULT_WITHIN = 100;
export const MIN_WITHIN = 5;
export const MAX_WITHIN = 10000;
export const CONNECTOR_TOP = 15;

const MIN_POINTS_KEY = 'tpg_connections_min_points';
export const DEFAULT_MIN_POINTS = 10;
export const MAX_MIN_POINTS = 1000;

function loadNumber(key: string, lo: number, hi: number, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    const v = Number(raw);
    if (raw !== null && v >= lo && v <= hi) return v;
  } catch {}
  return fallback;
}

/** One hop of a chain: where two people's guesses came closest. */
export interface Hop {
  a: number;
  b: number;
  meters: number;
  /** a's guess and b's guess, and the rounds each was used in. */
  at: { lat: number; lng: number; rounds: string[] }[];
  /** Other places they also met (point pairs within the threshold). */
  more: number;
}

export function createConnections() {
  // ─── People ───
  /** Players with fewer points (distinct guess locations) than this are left out. */
  const [minPoints, setMinPointsRaw] = createSignal(loadNumber(MIN_POINTS_KEY, 1, MAX_MIN_POINTS, DEFAULT_MIN_POINTS));
  const setMinPoints = (k: number) => {
    const v = Math.round(Math.min(MAX_MIN_POINTS, Math.max(1, k)));
    setMinPointsRaw(v);
    try { localStorage.setItem(MIN_POINTS_KEY, String(v)); } catch {}
  };
  /** Everyone in the tracker, or a hand-picked list ("My list"). */
  const roster = createRoster();
  const people = createMemo<People | null>(() => {
    if (roster.scope() === 'custom') return roster.ready() ? peopleFromList(roster.listed()) : null;
    const idx = trackerIndex();
    return idx ? buildPeople(idx, combinedAliases(), minPoints()) : null;
  });

  // ─── Threshold + graph ───
  const [within, setWithinRaw] = createSignal(loadNumber(WITHIN_KEY, MIN_WITHIN, MAX_WITHIN, DEFAULT_WITHIN));
  const setWithin = (m: number) => {
    const v = Math.round(Math.min(MAX_WITHIN, Math.max(MIN_WITHIN, m)));
    setWithinRaw(v);
    try { localStorage.setItem(WITHIN_KEY, String(v)); } catch {}
  };
  const [built, setBuilt] = createSignal<{ graph: BuiltGraph; people: People } | null>(null);
  /**
   * The graph — but only once it's been built for the people now in play. A new
   * minimum or alias renumbers everyone; until the rebuild lands, the old graph
   * would pair new people with old links.
   */
  const graph = createMemo(() => {
    const b = built();
    return b && b.people === people() ? b.graph : null;
  });
  const [building, setBuilding] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  let loaded: Promise<unknown> | null = null;
  createEffect(on(people, p => {
    if (!p) return;
    loaded = loadPeople(p.latlng, p.ownerStart);
  }));

  let buildSeq = 0;
  let buildTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(on([people, within], ([p, m]) => {
    if (!p) return;
    const seq = ++buildSeq;
    setBuilding(true);
    clearTimeout(buildTimer);
    // Dragging the slider fires a stream of values; build the one it settles on.
    buildTimer = setTimeout(async () => {
      try {
        await loaded;
        const g = await buildGraphAsync(m);
        if (seq !== buildSeq) return;
        setBuilt({ graph: g, people: p });
        setError(null);
      } catch (err) {
        if (seq === buildSeq) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === buildSeq) setBuilding(false);
      }
    }, graph() ? 140 : 0);
  }));
  onCleanup(() => clearTimeout(buildTimer));

  /** The adjacency as the analysis functions take it. */
  const g = createMemo<Graph | null>(() => {
    const b = graph();
    return b ? { n: b.offsets.length - 1, offsets: b.offsets, adj: b.adj, edges: b.edges } : null;
  });
  const degree = (v: number) => {
    const b = graph();
    return b ? b.offsets[v + 1] - b.offsets[v] : 0;
  };
  const islandOf = (v: number) => graph()?.label[v] ?? -1;
  const islandSize = (k: number) => graph()?.sizes[k] ?? 0;
  const loners = createMemo(() => graph()?.sizes.filter(s => s === 1).length ?? 0);

  // ─── What's being looked at ───
  const [view, setView] = createSignal<View>('path');
  const [from, setFromRaw] = createSignal<number | null>(null);
  const [to, setToRaw] = createSignal<number | null>(null);
  /** Chains kept to those through these people: hop → person. */
  const [pins, setPins] = createSignal<ReadonlyMap<number, number>>(new Map());
  /** Which of the (pinned) chains is on show, by rank. */
  const [chainRank, setChainRank] = createSignal(0);
  const [island, setIsland] = createSignal(0);
  /** The island picked out on the Islands tab (null = show them all). */
  const [spotlight, setSpotlight] = createSignal<number | null>(null);
  const [connector, setConnector] = createSignal<number | null>(null);
  const [hovered, setHovered] = createSignal<number | null>(null);
  /** A spot the map should fly to (a meeting place clicked in a chain). */
  const [flyTo, setFlyTo] = createSignal<{ center: Coordinate; zoom: number } | null>(null);

  // People are re-numbered when the data or the aliases change (a merge folds
  // two handles into one person) — carry the selection over by handle.
  createEffect(on(people, (next, prev) => {
    if (!next || !prev || next === prev) return;
    const carry = (p: number | null) => (p === null ? null : next.byHandle.get(prev.keys[p]) ?? null);
    setFromRaw(carry(untrack(from)));
    setToRaw(carry(untrack(to)));
    setPins(new Map());
    setConnector(null);
  }, { defer: true }));

  const setFrom = (p: number | null) => { setFromRaw(p); setPins(new Map()); };
  const setTo = (p: number | null) => { setToRaw(p); setPins(new Map()); };
  const swap = () => {
    const a = from(), b = to(), d = space()?.hops ?? 0;
    batch(() => {
      setFromRaw(b);
      setToRaw(a);
      // Hop k from one end is hop d - k from the other.
      setPins(new Map([...pins()].map(([k, p]) => [d - k, p])));
    });
  };

  /** Clicking someone on the map/network: start a chain, then finish it. */
  function pick(p: number) {
    if (from() === null || (from() !== null && to() !== null)) { setFrom(p); setTo(null); }
    else if (p !== from()) setTo(p);
    setView('path');
  }

  // The island that analysis panels look at follows whoever you're exploring.
  createEffect(on(from, f => {
    if (f === null) return;
    const k = untrack(() => islandOf(f));
    if (untrack(() => islandSize(k)) >= 3) setIsland(k);
  }));
  createEffect(on(graph, b => {
    if (b && island() >= b.sizes.length) setIsland(0);
    // Island numbers are ranks by size — a new radius reshuffles them.
    setSpotlight(null);
  }));

  // A hover highlight belongs to a row that may vanish mid-hover (a chip that
  // was clicked, a tab switched away) — drop it whenever the scene changes.
  createEffect(on([view, from, to, island, spotlight, connector], () => setHovered(null), { defer: true }));

  // ─── Chains ───
  // Every shortest chain at once (distinct by the people in it), narrowed by
  // the pins; one of them — by rank — is on show with its meeting spots.
  const space = createMemo<ChainSpace | null>(() => {
    const gr = g(), a = from(), b = to();
    if (!gr || a === null || b === null) return null;
    return chainSpace(gr, a, b, pins());
  });
  createEffect(on(space, () => setChainRank(0)));
  /** Unpinned total, for "12 of 34 chains". */
  const allChains = createMemo(() => {
    const gr = g(), a = from(), b = to();
    if (!gr || a === null || b === null) return 0;
    return pins().size ? chainSpace(gr, a, b)?.count ?? 0 : space()?.count ?? 0;
  });
  const chain = createMemo<number[] | null>(
    () => {
      const sp = space();
      return sp && sp.count > 0 ? sp.chainAt(Math.min(chainRank(), sp.count - 1)) : null;
    },
    null,
    { equals: (x, y) => x === y || (!!x && !!y && x.length === y.length && x.every((v, i) => v === y[i])) },
  );
  /** Keep only chains with `p` at hop k (again to undo). */
  function togglePin(k: number, p: number) {
    const next = new Map(pins());
    if (next.get(k) === p) next.delete(k); else next.set(k, p);
    setPins(next);
  }
  const clearPins = () => setPins(new Map());

  const [hops, setHops] = createSignal<Hop[] | null>(null);
  let hopSeq = 0;
  createEffect(on(chain, c => {
    const seq = ++hopSeq;
    setHops(null);
    const p = untrack(people);
    if (!c || c.length < 2 || !p) return;
    const pairs = c.slice(1).map((b, i) => [c[i], b] as [number, number]);
    void meetingsAsync(pairs, 50).then(all => {
      if (seq !== hopSeq) return;
      setHops(all.map((ms, i) => {
        const m = ms[0];
        const at = [m.i, m.j].map(pt => ({
          lat: p.latlng[2 * pt], lng: p.latlng[2 * pt + 1], rounds: p.roundsAt(pt),
        }));
        return { a: pairs[i][0], b: pairs[i][1], meters: m.meters, at, more: ms.length - 1 };
      }));
    });
  }));

  /** Hops from `from` to everyone (-1 = out of reach), when there's no `to`. */
  const ripple = createMemo<Int32Array | null>(() => {
    const gr = g(), a = from();
    return gr && a !== null ? bfs(gr, a) : null;
  });

  // ─── Island analytics (worker) ───
  const [stats, setStats] = createSignal<DistanceStats | null>(null);
  const [statsFor, setStatsFor] = createSignal<string>('');
  const needsStats = () => view() === 'longest' || view() === 'connectors';
  createEffect(on([graph, island, needsStats], ([b, k, need]) => {
    if (!b || !need) return;
    const key = `${b.thresholdM}:${k}:${b.edges}`;
    if (untrack(statsFor) === key) return;
    setStats(null);
    setStatsFor(key);
    void distanceStatsAsync(k).then(s => { if (untrack(statsFor) === key) setStats(s); });
  }));

  const [connectors, setConnectors] = createSignal<ConnectorUpdate | null>(null);
  let connectorsFor = '';
  let stopConnectors: (() => void) | null = null;
  createEffect(on([graph, island, () => view() === 'connectors'], ([b, k, open]) => {
    if (!b || !open) return;
    const key = `${b.thresholdM}:${k}:${b.edges}`;
    if (connectorsFor === key) return;
    stopConnectors?.();
    connectorsFor = key;
    setConnectors(null);
    setConnector(null);
    const job = streamConnectors(k, CONNECTOR_TOP, p => { if (connectorsFor === key) setConnectors(p); });
    stopConnectors = job.cancel;
    job.done.catch(err => console.warn('[connections] connectors failed', err));
  }));
  onCleanup(() => stopConnectors?.());

  /** Who'd be stranded from the rest of their island without `connector`. */
  const stranded = createMemo<Set<number>>(() => {
    const gr = g(), c = connector();
    const b = graph();
    if (!gr || !b || c === null) return new Set();
    const k = b.label[c];
    // BFS the island without c from each remaining member; everything outside
    // the biggest piece is stranded.
    const seen = new Int32Array(gr.n).fill(-1);
    seen[c] = -2;
    const pieces: number[][] = [];
    for (let s = 0; s < gr.n; s++) {
      if (b.label[s] !== k || seen[s] !== -1) continue;
      const piece = [s];
      seen[s] = pieces.length;
      for (let h = 0; h < piece.length; h++) {
        const v = piece[h];
        for (let e: number = gr.offsets[v]; e < gr.offsets[v + 1]; e++) {
          const w = gr.adj[e];
          if (seen[w] === -1) { seen[w] = pieces.length; piece.push(w); }
        }
      }
      pieces.push(piece);
    }
    pieces.sort((x, y) => y.length - x.length);
    return new Set(pieces.slice(1).flat());
  });

  const nameOf = (p: number) => people()?.names[p] ?? '';

  return {
    people, nameOf, minPoints, setMinPoints, roster,
    within, setWithin, graph, g, building, error, degree, islandOf, islandSize, loners,
    view, setView, from, setFrom, to, setTo, swap, pick,
    space, allChains, chain, chainRank, setChainRank, pins, togglePin, clearPins,
    island, setIsland, spotlight, setSpotlight, connector, setConnector, hovered, setHovered, flyTo, setFlyTo,
    hops, ripple, stats, connectors, stranded,
  };
}

export type Connections = ReturnType<typeof createConnections>;

export const ConnectionsContext = createContext<Connections>();
export function useConnections(): Connections {
  const c = useContext(ConnectionsContext);
  if (!c) throw new Error('useConnections outside ConnectionsContext');
  return c;
}
