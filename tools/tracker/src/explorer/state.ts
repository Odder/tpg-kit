// The Explorer page's state. The query, lens and colour live in the URL (any
// view is a link); the table is built once per tracker index, countries are
// worked out in the background, and everything else is derived — including
// which view the panel shows, so there's no mode to switch.

import { createEffect, createMemo, createSignal } from 'solid-js';
import { useLocation, useNavigate } from '@solidjs/router';
import {
  buildTable,
  select,
  readState,
  writeState,
  tagPlaces,
  resolveColour,
  paintRows,
  upQuery,
  PLAIN,
  HIDDEN,
  type ExplorerState,
  type Places,
  type Query,
  type Lens,
  type ColourMode,
  type PlayerSort,
  type ResolvedColour,
  type RowPaint,
  type Table,
  type Selection,
} from '@tpg-kit/explorer';
import type { PlayerIndex } from '@tpg-kit/tracker';
import { trackerIndex, combinedAliases } from '@tpg-kit/shell/tracker';
import { geocodeMany, loadGeocoder } from '@tpg-kit/geocoder';

/** What the panel shows: one thing when the query comes down to it, else lists. */
export type View =
  | { kind: 'round'; round: number }
  | { kind: 'duel'; a: number; b: number }
  | { kind: 'player'; person: number }
  | { kind: 'spot'; lat: number; lng: number; km: number }
  | { kind: 'lists' };

export type PlacesState = 'loading' | 'ready' | 'unavailable';

const sameJson = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);

export function createExplorer() {
  const location = useLocation();
  const navigate = useNavigate();

  const state = createMemo<ExplorerState>(() => readState(location.search));
  const go = (next: ExplorerState, push: boolean) => navigate(`${location.pathname}${writeState(next)}`, { replace: !push, scroll: false });

  // The query alone, so a lens or colour change doesn't re-run it.
  const query = createMemo<Query>(() => state().query, { equals: sameJson });

  /** Query changes go into history, so Back undoes a step. */
  const setQuery = (patch: Partial<Query>) => go({ ...state(), query: { ...query(), ...patch } }, true);
  const replaceQuery = (q: Query) => go({ ...state(), query: q }, true);
  const setLens = (lens: Lens) => go({ ...state(), lens }, false);
  const setColour = (colour: ColourMode) => go({ ...state(), colour }, false);
  const setSort = (sort: PlayerSort) => go({ ...state(), sort }, false);
  /** One level up: round → season → game, then area, players, games. */
  const up = createMemo(() => upQuery(query()));

  const table = createMemo<Table | null>(() => {
    const idx = trackerIndex();
    return idx ? buildTable(idx, combinedAliases()) : null;
  });

  // Countries: per tracker index, not per table. An alias change rebuilds the table but moves no
  // locations, so a run keeps the one it started with, and another of the same index starts no run.
  const tagSource = createMemo<{ idx: PlayerIndex; t: Table } | null>(
    () => {
      const idx = trackerIndex();
      const t = table();
      return idx && t ? { idx, t } : null;
    },
    { equals: (a, b) => a?.idx === b?.idx },
  );
  // Both start over with the index: the last one's countries would number another index's locations.
  const [places, setPlaces] = createSignal<Places | null>(() => {
    tagSource();
    return null;
  });
  const [placesState, setPlacesState] = createSignal<PlacesState>((): PlacesState => {
    tagSource();
    return 'loading';
  });
  // The work itself runs in the background: the effect starts it, and returns what keeps a run that
  // was overtaken from answering.
  createEffect(
    () => tagSource(),
    (source) => {
      if (!source) return;
      let live = true;
      void (async () => {
        if (!(await loadGeocoder())) throw new Error('no boundaries');
        // An area several countries claim, or none (Bir Tawil), has no single code: no country area.
        const p = await tagPlaces(source.t, (coords) => geocodeMany(coords).map((pl) => (pl?.code ? { code: pl.code, name: pl.name } : null)));
        if (!live) return;
        setPlaces(p);
        setPlacesState('ready');
      })().catch(() => {
        if (live) setPlacesState('unavailable');
      });
      return () => {
        live = false;
      };
    },
  );

  // A country area needs the countries; anything else doesn't wait for them.
  const placesForQuery = createMemo(() => (query().area?.kind === 'country' ? places() : null));

  const selection = createMemo<Selection | null>(() => {
    const t = table();
    return t ? select(t, query(), placesForQuery()) : null;
  });

  /** People in the query that exist in the data, in the order they were added. */
  const pickedPeople = createMemo<number[]>(
    () => {
      const t = table();
      if (!t) return [];
      return query()
        .players.map((k) => t.personByKey.get(k))
        .filter((p): p is number => p !== undefined);
    },
    { equals: sameJson },
  );

  const view = createMemo<View>(
    () => {
      const sel = selection();
      if (!sel) return { kind: 'lists' };
      if (sel.round >= 0) return { kind: 'round', round: sel.round };
      const people = pickedPeople();
      if (people.length === 2) return { kind: 'duel', a: people[0], b: people[1] };
      if (people.length === 1) return { kind: 'player', person: people[0] };
      const q = query();
      if (q.area?.kind === 'circle' && !q.games.length) return { kind: 'spot', lat: q.area.lat, lng: q.area.lng, km: q.area.km };
      return { kind: 'lists' };
    },
    { equals: sameJson },
  );

  const colour = createMemo<ResolvedColour>(() => {
    const t = table(),
      sel = selection();
    return t && sel ? resolveColour(state().colour, t, sel) : 'plain';
  });

  const paint = createMemo<RowPaint | null>(() => {
    const t = table(),
      sel = selection();
    return t && sel ? paintRows(t, sel, colour()) : null;
  });

  /** A person's colour, when people are what's coloured. */
  const personColour = (p: number): string | null => {
    const c = paint()?.cats;
    if (!c || c.by !== 'player') return null;
    return c.entries.find((e) => e.id === p)?.colour ?? null;
  };
  /** The colour a submission is drawn in. */
  const rowColour = (row: number): string => {
    const p = paint();
    if (!p || p.colour[row] === HIDDEN) return PLAIN;
    return p.palette[p.colour[row]];
  };

  /** Imported before the index kept target counts and hosts. */
  const indexOutdated = () => {
    const idx = trackerIndex();
    return !!idx && !idx.rounds;
  };

  return {
    state,
    query,
    setQuery,
    replaceQuery,
    setLens,
    setColour,
    setSort,
    up,
    table,
    places,
    placesState,
    selection,
    pickedPeople,
    view,
    colour,
    paint,
    personColour,
    rowColour,
    indexOutdated,
  };
}

export type Explorer = ReturnType<typeof createExplorer>;
