// State for the Connections page: who the people are, the "met within N
// metres" graph for the current threshold, and what the visitor is looking at.
// The graph is built in a worker; the cheap per-click queries (a chain between
// two people, someone's ripple of contacts) run right here on the main thread
// against a copy of the adjacency.

import { createContext, createEffect, createMemo, createSignal, useContext } from 'solid-js';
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

/** What a link asks the page to open on (the knobs already checked against their range, the view against the tabs). */
export interface Opening {
  within?: number;
  minPoints?: number;
  view?: View;
  /** The link's two players, by handle: looked up in the first people there are. */
  from?: string;
  to?: string;
}

const clampMinPoints = (k: number) => Math.round(Math.min(MAX_MIN_POINTS, Math.max(1, k)));
/** To the centimetre: 300 ft is 91.44 m, and a whole metre would make it 299 ft. */
export const toCm = (m: number) => Math.round(m * 100) / 100;
const clampWithin = (m: number) => toCm(Math.min(MAX_WITHIN, Math.max(MIN_WITHIN, m)));
/** Keeps a knob's value for the next visit, and hands it back. */
function keep(key: string, v: number): number {
  try { localStorage.setItem(key, String(v)); } catch {}
  return v;
}

export function createConnections(open: Opening = {}) {
  // A link's two knobs apply as the page is made, before anyone is looked up (who's in depends on
  // the minimum), and are kept as if they had been set by hand: the radius, then the minimum.
  const firstWithin = open.within === undefined ? loadNumber(WITHIN_KEY, MIN_WITHIN, MAX_WITHIN, DEFAULT_WITHIN) : keep(WITHIN_KEY, clampWithin(open.within));
  const firstMinPoints =
    open.minPoints === undefined ? loadNumber(MIN_POINTS_KEY, 1, MAX_MIN_POINTS, DEFAULT_MIN_POINTS) : keep(MIN_POINTS_KEY, clampMinPoints(open.minPoints));

  // ─── People ───
  /** Players with fewer points (distinct guess locations) than this are left out. */
  const [minPoints, setMinPointsRaw] = createSignal(firstMinPoints);
  const setMinPoints = (k: number) => void setMinPointsRaw(keep(MIN_POINTS_KEY, clampMinPoints(k)));
  /** Everyone in the tracker, or a hand-picked list ("My list"). */
  const roster = createRoster();
  const people = createMemo<People | null>(() => {
    if (roster.scope() === 'custom') return roster.ready() ? peopleFromList(roster.listed()) : null;
    const idx = trackerIndex();
    return idx ? buildPeople(idx, combinedAliases(), minPoints()) : null;
  });

  // ─── Threshold + graph ───
  const [within, setWithinRaw] = createSignal(firstWithin);
  const setWithin = (m: number) => void setWithinRaw(keep(WITHIN_KEY, clampWithin(m)));
  const [built, setBuilt] = createSignal<{ graph: BuiltGraph; people: People } | null>(null);
  // The people the last graph was built for, kept plainly beside the signal: the build asks it
  // from the effect's second half, where a signal isn't read.
  let builtFor: People | null = null;
  /**
   * The graph — but only once it's been built for the people now in play. A new
   * minimum or alias renumbers everyone; until the rebuild lands, the old graph
   * would pair new people with old links.
   */
  const graph = createMemo(() => {
    const b = built();
    return b && b.people === people() ? b.graph : null;
  });
  const [error, setError] = createSignal<string | null>(null);

  // The engine is handed the people when they change, then links them for the radius. One effect
  // for both, so the people are on their way before a build waits for them. The effect only starts
  // the build and writes its answer. "linking…" is read off the two: on from the flush a question
  // is asked (these people, this radius) until that question is the one answered, with a graph or
  // with a failure; off with nobody to link.
  const asked = createMemo(() => {
    const p = people();
    return p ? { people: p, within: within() } : null;
  });
  const [answered, setAnswered] = createSignal<unknown>(null);
  const building = () => asked() !== null && answered() !== asked();
  let loaded: Promise<unknown> | null = null;
  let buildSeq = 0;
  createEffect(asked, (q, before) => {
    // Nobody to link: a build that was waiting for the slider to settle is dropped with its timer.
    if (!q) return;
    const { people: p, within: m } = q;
    if (before?.people !== p) loaded = loadPeople(p.latlng, p.ownerStart);
    const seq = ++buildSeq;
    // Dragging the slider fires a stream of values; build the one it settles on.
    const timer = setTimeout(async () => {
      try {
        await loaded;
        const g = await buildGraphAsync(m);
        if (seq !== buildSeq) return;
        builtFor = p;
        setBuilt({ graph: g, people: p });
        setError(null);
      } catch (err) {
        if (seq === buildSeq) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === buildSeq) setAnswered(q);
      }
    }, builtFor === p ? 140 : 0);
    return () => clearTimeout(timer);
  });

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
  // Each piece of it that follows something else is a signal made from a function: it works its
  // value out again when what it reads changes, in the same turn, and a click sets it in between.
  const [view, setView] = createSignal<View>(open.view ?? 'path');

  // People are re-numbered when the data or the aliases change (a merge folds
  // two handles into one person) — carry the selection over by handle. `before`
  // is the people last in play, so the numbers are carried across a spell with nobody too.
  const turn = createMemo<{ now: People | null; before: People | null }>(last => ({
    now: people(),
    before: last ? (last.now ?? last.before) : null,
  }));
  // A link's player is where an end starts: looked up by handle in the first people there are, in
  // the flush they arrive, whether that's as the page opens or later (the stored data loads after
  // the page on a fresh tab). From then on the end is carried like one picked by hand.
  const carried = (p: number | null | undefined, linked: string | undefined): number | null => {
    const { now, before } = turn();
    if (now && !before) return (linked === undefined ? undefined : now.byHandle.get(linked)) ?? p ?? null;
    if (p === undefined || p === null) return null;
    return now && before ? now.byHandle.get(before.keys[p]) ?? null : p;
  };
  const [from, setFromRaw] = createSignal<number | null>(p => carried(p, open.from));
  const [to, setToRaw] = createSignal<number | null>(p => carried(p, open.to));
  /** Chains kept to those through these people: hop → person. New numbers drop them. */
  const [pins, setPins] = createSignal<ReadonlyMap<number, number>>(() => {
    turn();
    return new Map();
  });

  const setFrom = (p: number | null) => { setFromRaw(p); setPins(new Map()); };
  const setTo = (p: number | null) => { setToRaw(p); setPins(new Map()); };
  const swap = () => {
    const a = from(), b = to(), d = space()?.hops ?? 0;
    setFromRaw(b);
    setToRaw(a);
    // Hop k from one end is hop d - k from the other.
    setPins(now => new Map([...now].map(([k, p]) => [d - k, p])));
  };

  /** Clicking someone on the map/network: start a chain, then finish it. */
  function pick(p: number) {
    const a = from();
    if (a === null || to() !== null) { setFrom(p); setTo(null); }
    else if (p !== a) setTo(p);
    setView('path');
  }

  // The island that analysis panels look at follows whoever you're exploring: when that's someone
  // new, and they're on an island with a shape (three or more). A graph with fewer islands than its
  // number puts it back on the continent. `of` is who it last looked at, which tells a new player
  // from a new graph.
  const [looking, setLooking] = createSignal<{ island: number; of: number | null }>(held => {
    const f = from(), b = graph();
    let k = held?.island ?? 0;
    if (b && f !== null && f !== (held?.of ?? null)) {
      const theirs = b.label[f];
      if ((b.sizes[theirs] ?? 0) >= 3) k = theirs;
    }
    if (b && k >= b.sizes.length) k = 0;
    return { island: k, of: f };
  });
  const island = createMemo(() => looking().island);
  const setIsland = (k: number) => void setLooking(l => ({ ...l, island: k }));
  /** The island picked out on the Islands tab (null = show them all). Island numbers are ranks by size — a new radius reshuffles them. */
  const [spotlight, setSpotlight] = createSignal<number | null>(() => {
    graph();
    return null;
  });

  // ─── Chains ───
  // Every shortest chain at once (distinct by the people in it), narrowed by
  // the pins; one of them — by rank — is on show with its meeting spots.
  const space = createMemo<ChainSpace | null>(() => {
    const gr = g(), a = from(), b = to();
    if (!gr || a === null || b === null) return null;
    return chainSpace(gr, a, b, pins());
  });
  /** Which of the (pinned) chains is on show, by rank: the first of each new set of chains. */
  const [chainRank, setChainRank] = createSignal(() => {
    space();
    return 0;
  });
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
    { equals: (x, y) => x === y || (!!x && !!y && x.length === y.length && x.every((v, i) => v === y[i])) },
  );
  /** Keep only chains with `p` at hop k (again to undo). */
  function togglePin(k: number, p: number) {
    setPins(now => {
      const next = new Map(now);
      if (next.get(k) === p) next.delete(k); else next.set(k, p);
      return next;
    });
  }
  const clearPins = () => setPins(new Map());

  // ─── The engine's answers ───
  // Each is asked of the engine (its Worker, where there is one) by an effect that starts the job
  // and returns what keeps an overtaken one from answering. What's on show starts over, empty,
  // with the job.

  /** The chain's meetings: asked again for each chain, with the people it numbers. */
  const hopJob = createMemo(() => {
    const c = chain(), p = people();
    return c && c.length >= 2 && p ? { c, p } : null;
  });
  const [hops, setHops] = createSignal<Hop[] | null>(() => {
    chain();
    return null;
  });
  createEffect(
    () => hopJob(),
    job => {
      if (!job) return;
      const { c, p } = job;
      let live = true;
      const pairs = c.slice(1).map((b, i) => [c[i], b] as [number, number]);
      meetingsAsync(pairs, 50).then(
        all => {
          if (!live) return;
          setHops(all.map((ms, i) => {
            const m = ms[0];
            const at = [m.i, m.j].map(pt => ({
              lat: p.latlng[2 * pt], lng: p.latlng[2 * pt + 1], rounds: p.roundsAt(pt),
            }));
            return { a: pairs[i][0], b: pairs[i][1], meters: m.meters, at, more: ms.length - 1 };
          }));
        },
        err => console.warn('[connections] meetings failed', err),
      );
      return () => { live = false; };
    },
  );

  /** Hops from `from` to everyone (-1 = out of reach), when there's no `to`. */
  const ripple = createMemo<Int32Array | null>(() => {
    const gr = g(), a = from();
    return gr && a !== null ? bfs(gr, a) : null;
  });

  // ─── Island analytics (worker) ───
  /**
   * What an island's analysis was last asked for. It moves only while a tab that shows it is open,
   * so the answer is kept, and a stream goes on, while you're on another tab.
   */
  const islandJob = (shown: () => boolean) =>
    createMemo<{ key: string; island: number } | null>(held => {
      const b = graph();
      if (!b || !shown()) return held ?? null;
      const k = island();
      const key = `${b.thresholdM}:${k}:${b.edges}`;
      return held?.key === key ? held : { key, island: k };
    });

  const statsJob = islandJob(() => view() === 'longest' || view() === 'connectors');
  const [stats, setStats] = createSignal<DistanceStats | null>(() => {
    statsJob();
    return null;
  });
  createEffect(
    () => statsJob(),
    job => {
      if (!job) return;
      let live = true;
      distanceStatsAsync(job.island).then(
        s => { if (live) setStats(s); },
        err => console.warn('[connections] distances failed', err),
      );
      return () => { live = false; };
    },
  );

  // The ranking as it settles: null until the job's first ranking, which is what the page reads as
  // "still counting". The engine's first word is that it has started (phase 'betweenness', nobody
  // ranked yet), which says nothing the page doesn't know from having asked, so it isn't kept: on
  // this thread (no Worker) that word comes back inside the call, and writing it there would have the
  // tab drawn twice for one new island, the same both times.
  const connectorsJob = islandJob(() => view() === 'connectors');
  const [connectors, setConnectors] = createSignal<ConnectorUpdate | null>(() => {
    connectorsJob();
    return null;
  });
  createEffect(
    () => connectorsJob(),
    job => {
      if (!job) return;
      let live = true;
      const stream = streamConnectors(job.island, CONNECTOR_TOP, p => { if (live && p.phase === 'ranking') setConnectors(p); });
      stream.done.catch(err => console.warn('[connections] connectors failed', err));
      return () => {
        live = false;
        stream.cancel();
      };
    },
  );
  /** The connector taken out, on the Connectors tab: nobody, for new people or a new ranking. */
  const [connector, setConnector] = createSignal<number | null>(() => {
    turn();
    connectorsJob();
    return null;
  });

  // A hover highlight belongs to a row that may vanish mid-hover (a chip that
  // was clicked, a tab switched away) — drop it whenever the scene changes.
  const [hovered, setHovered] = createSignal<number | null>(() => {
    view(); from(); to(); island(); spotlight(); connector();
    return null;
  });
  /** A spot the map should fly to (a meeting place clicked in a chain). */
  const [flyTo, setFlyTo] = createSignal<{ center: Coordinate; zoom: number } | null>(null);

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

// No default: a read with no page above it throws, and Solid's error names this context.
export const ConnectionsContext = createContext<Connections>(undefined, { name: 'the Connections page: TrackerConnections provides it' });
/** The page's state, for a component under it. */
export const useConnections = (): Connections => useContext(ConnectionsContext);
