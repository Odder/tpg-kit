/**
 * DEADZONES — the places a dataset can't reach, read off one model: the
 * persistent maxima of distance-to-the-nearest-point (lib/geo/radius/
 * deadzones). Which deadzones count is persistence — how much one stands out
 * from the gap it shares with others, so twin minima in one gap collapse into
 * one; how bad it is, is depth (its distance to the nearest point).
 *
 * Four ways to draw them, one selection model:
 *  peaks   — a marker per deadzone sized by depth; the map keeps as many as
 *            fit, most distinct first, and reveals more as you zoom
 *  circles — the empty circle itself; shallow twins dashed, zoom to see them
 *  regions — each deadzone's own part of its gap: deeper than a fifth of the
 *            way from its saddle to its centre (twins in one basin share it)
 *  ranked  — numbered pins + a list, deepest first; twins fold into "+N nearby"
 *  gradient — not the deadzones but the whole field they are the peaks of:
 *            clear under a lower limit, green → yellow → red up to an upper
 *            one — a set distance, or the worst deadzone in scope (marked) —
 *            black past it. Exact per pixel (lib/geo/radius/field), coloured
 *            on the GPU, so moving the limits is instant
 *
 * Picking a deadzone (marker or list) draws its empty circle and the three
 * points it touches. "On screen" re-picks the top N as the map moves.
 *
 * Two halves. `createDeadzones` is the model: what the Worker found, which of it is in scope and
 * shown, the gradient's limits, and the line for the layer's row. The page makes it, beside the row
 * that reads that line, so the row shows it in the flush the model moves. `DeadzonesLayer` draws the
 * model on the map (under the page's <Map>), tells it what the map shows, and keeps what belongs to
 * the drawing: the pick, the hover, the list's fold.
 */

import type * as maplibregl from 'maplibre-gl';
import { type Accessor, createDeferred, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { useMapContext } from '@tpg-kit/map';
import { DistanceFieldLayer, type LayerPlace, RadiusLayer } from '@tpg-kit/map';
import { FlagText } from '@tpg-kit/ui';
import { useIsMobile } from '@tpg-kit/solid';
import { computeDeadzoneRegions, computeDeadzones, computeDistanceField, type Deadzone, type FieldInfo, type OutlineInfo } from './radius-client';
import { identifyLocationsBatch, type LocationInfo } from '@tpg-kit/import';
import { applyPolygonFilter, polygonFilterActive } from '../stores/polygon-filter';
import { formatDistance } from '@tpg-kit/shell/settings';
import type { Point } from '@tpg-kit/geo';

export type DeadzoneStyle = 'peaks' | 'circles' | 'regions' | 'ranked' | 'gradient';
export const DEADZONE_STYLES: DeadzoneStyle[] = ['peaks', 'circles', 'regions', 'ranked', 'gradient'];

/** Candidates fetched: deep enough that a zoomed-in view still has its own top N. */
const CANDIDATES = 20000;
/** Located (land/sea, country) at a time, most distinct first. */
const LOCATE = 600;
/** A twin: prominence under this share of its depth, inside a shown deadzone's basin. */
const TWIN_RATIO = 0.35;
/** A region: where f is above this share of the way from its saddle up to its centre. */
const CORE = 0.2;
/** Twins' circles appear once their prominence spans this many pixels. */
const TWIN_PX = 16;
/** Click/tap slop around a marker, px. */
const HIT_PX = 4;
const COLOR = '#f97316';
const R_KM = 6371.0088;
const DEG = Math.PI / 180;
/** Land only leaves Antarctica out — TPG rounds never go there, and its ice
 *  would top every list. The Antarctic Treaty line, as lib/bracket/targets. */
const ANTARCTIC_LAT = -60;
/** Layers a click can land on. */
const CLICKABLE = ['dz-marker', 'dz-twin', 'dz-pin'];
/**
 * The gradient from the lower limit (0) to the upper (1); black holds past it.
 * Opaque colours — the layer's opacity sets how much map shows through, the
 * same for every stop, so green stays green. A lime, not the UI's green-500:
 * that one has blue in it and reads teal over the dark map, and the paler
 * Tailwind limes go olive.
 */
const GRADIENT: [at: number, rgb: [number, number, number]][] = [
  [0, [100, 220, 30]], // lime
  [0.1, [100, 220, 30]],
  [0.45, [250, 204, 21]], // yellow
  [0.75, [239, 68, 68]], // red
  [1, [0, 0, 0]], // black
];
const rgb = ([r, g, b]: [number, number, number], a = 1) => `rgba(${r}, ${g}, ${b}, ${a})`;

interface Zone extends Deadzone {
  /** 1-based by depth among the non-twins; 0 for twins. */
  rank: number;
  place: LocationInfo | null;
  /** Face of the deadzone this is a shallow twin of, or −1. */
  twinOf: number;
  twins: number;
  /** Zoom at which a twin's circle appears. */
  minzoom: number;
}

export interface DeadzonesOptions {
  /** Null turns it off. */
  points: Accessor<Point[] | null>;
  style: Accessor<DeadzoneStyle>;
  count: Accessor<number>;
  /** 'view': the top `count` among those on screen, re-picked as the map moves. */
  scope: Accessor<'world' | 'view'>;
  landOnly: Accessor<boolean>;
  /** Gradient style: clear below this distance (km)… */
  fromKm: Accessor<number>;
  /** …black beyond this one… */
  toKm: Accessor<number>;
  /** …or beyond the worst deadzone (the deepest in scope, as Ranked's #1). */
  toWorst: Accessor<boolean>;
}

interface Props {
  /** The page's model of them (createDeadzones). */
  deadzones: Deadzones;
  /** 0–1: how much of the map the gradient covers up. */
  opacity: Accessor<number>;
  /** Lets the page ask whether a click (client px) landed on a deadzone, so
   *  its background click stands down. Called with null on unmount. */
  registerHitTest?: (test: ((clientX: number, clientY: number) => boolean) | null) => void;
  /** While true (e.g. picking a target), clicks are not ours. */
  clicksDisabled?: () => boolean;
  /**
   * Where the deadzones' own marks stack (their circles, spokes, touched points, markers and pins): a
   * place the page makes, with its mark written last among the map's layers, so they lie over the
   * contours, the points, the arcs and the target pins however the layers arrive. The washes (the
   * gradient, the regions) stay where this component is written, under the points.
   */
  marks: LayerPlace;
}

/** The part of the world the map shows. */
interface MapView {
  west: number;
  east: number;
  south: number;
  north: number;
}

/**
 * The deadzones of a set of points, as the page's layer row and the map's layer both read them. Made
 * once by the page; it asks the Worker only while it has points (null turns it off).
 */
export function createDeadzones(opts: DeadzonesOptions) {
  const [places, setPlaces] = createSignal<Map<string, LocationInfo | null>>(new Map());
  // The viewport, settled after each move (scope 'view'): the layer reads it off the map and says so here.
  const [view, setView] = createSignal<MapView | null>(null);
  const gradient = () => opts.style() === 'gradient';
  const inView = (z: Deadzone) => {
    const v = view();
    if (!v) return true;
    if (z.lat < v.south || z.lat > v.north) return false;
    if (v.east - v.west >= 360) return true;
    return v.west + ((((z.lng - v.west) % 360) + 360) % 360) <= v.east;
  };

  // ── model: deadzones (worker), then where they are (land / polygon).
  //    The gradient needs them only to find the worst one. ──
  //    The worker's answers are deferred async memos with a loading value: nothing waits for them
  //    at a boundary, the last answer stays drawn while the next is worked out, and a late answer to
  //    an old question never lands. Each answer carries the points it is for, which is how "still
  //    working" is read; one that failed says so (an error left in a memo would stop Solid).
  const modelPoints = createMemo(() => (gradient() && !opts.toWorst() ? null : opts.points()));
  const model = createDeferred<{ points: Point[] | null | undefined; zones: Deadzone[]; failed: boolean }>(
    () => {
      const points = modelPoints();
      if (!points || points.length < 3) return { points, zones: [], failed: false };
      return computeDeadzones(points, CANDIDATES).then(
        (zones) => ({ points, zones, failed: false }),
        (err) => {
          console.warn('[deadzones]', err);
          return { points, zones: [], failed: true };
        },
      );
    },
    { loadingValue: { points: undefined, zones: [], failed: false } },
  );
  const raw = () => model().zones;
  const loading = () => model().points !== modelPoints();
  const failed = () => !loading() && model().failed;

  // ── gradient: the distance field itself; the worker draws its tiles ──
  const fieldPoints = createMemo(() => (gradient() ? opts.points() : null));
  const fieldModel = createDeferred<{ points: Point[] | null | undefined; field: FieldInfo | null; failed: boolean }>(
    () => {
      const points = fieldPoints();
      if (!points || points.length === 0) return { points, field: null, failed: false };
      return computeDistanceField(points).then(
        (field) => ({ points, field, failed: false }),
        (err) => {
          console.warn('[deadzones] field', err);
          return { points, field: null, failed: true };
        },
      );
    },
    { loadingValue: { points: undefined, field: null, failed: false } },
  );
  const field = () => fieldModel().field;
  const fieldLoading = () => fieldModel().points !== fieldPoints();
  const fieldFailed = () => !fieldLoading() && fieldModel().failed;

  const byFace = createMemo(() => new Map(raw().map((z) => [z.face, z])));
  const keyOf = (z: Deadzone) => `${z.lat.toFixed(4)},${z.lng.toFixed(4)}`;
  const placeOf = (z: Deadzone) => places().get(keyOf(z)) ?? null;

  // Land or sea, which country — looked up lazily for the candidates in scope
  const inScope = createMemo(() =>
    raw()
      .filter((z) => opts.scope() === 'world' || inView(z))
      .slice(0, LOCATE),
  );
  createEffect(
    () => {
      const known = places();
      return inScope().filter((z) => !known.has(keyOf(z)));
    },
    (missing) => {
      if (missing.length === 0) return;
      void identifyLocationsBatch(missing.map((z) => ({ lat: z.lat, lng: z.lng }))).then((found) => {
        setPlaces((known) => {
          const next = new Map(known);
          for (const z of missing) next.set(keyOf(z), found.get(keyOf(z)) ?? null);
          return next;
        });
      });
    },
  );

  /** Every candidate in scope (on screen, on land, inside the polygon), most persistent first. */
  const pool = createMemo(() => {
    const scoped = opts.scope() === 'view';
    const known = places();
    let out = raw()
      .map((z, i) => ({ z, i }))
      .filter(({ z }) => (!scoped || inView(z)) && (!opts.landOnly() || (z.lat >= ANTARCTIC_LAT && known.has(keyOf(z)) && placeOf(z) !== null)));
    if (polygonFilterActive()) {
      const pts = out.map(({ z }) => ({ lat: z.lat, lng: z.lng }) as Point);
      const kept = new Set(applyPolygonFilter(pts));
      out = out.filter((_, k) => kept.has(pts[k]));
    }
    return out;
  });

  const shown = createMemo<Zone[]>(() => {
    const all = raw();
    const top = pool().slice(0, opts.count());
    const shownIndex = new Map<number, number>();
    top.forEach(({ i }, k) => shownIndex.set(i, k));
    const zones: Zone[] = top.map(({ z }) => ({ ...z, rank: 0, place: placeOf(z), twinOf: -1, twins: 0, minzoom: 0 }));
    top.forEach(({ z }, k) => {
      // nearest shown ancestor in the merge tree
      let p = z.parent;
      while (p >= 0 && !shownIndex.has(p)) p = all[p].parent;
      if (p >= 0 && z.persistenceKm < TWIN_RATIO * z.depthKm) {
        const head = zones[shownIndex.get(p)!];
        zones[k].twinOf = head.face;
        head.twins++;
        const lod = Math.log2((TWIN_PX * 40075) / (512 * Math.max(z.persistenceKm, 1e-3)));
        zones[k].minzoom = Math.max(0, Math.min(18, lod));
      }
    });
    // numbered deepest first
    zones
      .filter((z) => z.twinOf < 0)
      .sort((a, b) => b.depthKm - a.depthKm)
      .forEach((z, k) => (z.rank = k + 1));
    return zones;
  });
  const heads = createMemo(() =>
    shown()
      .filter((z) => z.twinOf < 0)
      .sort((a, b) => a.rank - b.rank),
  );

  // ── gradient colours ──
  /** The deepest deadzone in scope — where "Worst spot" puts black. */
  const worst = createMemo<Zone | null>(() => {
    if (!gradient() || !opts.toWorst()) return null;
    let best: Deadzone | null = null;
    for (const { z } of pool()) if (!best || z.depthKm > best.depthKm) best = z;
    return best && { ...best, rank: 1, place: placeOf(best), twinOf: -1, twins: 0, minzoom: 0 };
  });
  const limits = createMemo(() => {
    const from = Math.max(0, opts.fromKm());
    // until the deadzones are in, the set distance stands in
    const to = worst()?.depthKm ?? opts.toKm();
    const lo = Math.min(from, to);
    return { lo, hi: Math.max(lo + 0.01, from, to) };
  });
  const gradientStops = createMemo<[number, string][]>(() => {
    const { lo, hi } = limits();
    const stops = GRADIENT.map(([at, c]): [number, string] => [lo + at * (hi - lo), rgb(c)]);
    // nothing below the lower limit: a crisp edge, just wider than the
    // encoding's 1 m so the two stops stay apart
    const edge = Math.max(0.004, (hi - lo) * 1e-3);
    if (lo > edge) stops.unshift([lo - edge, rgb(GRADIENT[0][1], 0)]);
    return stops;
  });
  const legendCss = () => `linear-gradient(to right, ${GRADIENT.map(([at, c]) => `${rgb(c)} ${at * 100}%`).join(', ')})`;

  const status = createMemo<string | null>(() => {
    const n = opts.points()?.length ?? 0;
    if (gradient()) {
      return fieldLoading()
        ? `Measuring the gaps between ${n.toLocaleString('en-US')} points…`
        : fieldFailed()
          ? 'Couldn’t draw the gradient'
          : loading()
            ? `Finding your worst spot among ${n.toLocaleString('en-US')} points…`
            : null;
    }
    if (loading()) return `Finding deadzones in ${n.toLocaleString('en-US')} points…`;
    if (failed()) return 'Couldn’t work out the deadzones';
    if (raw().length > 0 && shown().length === 0) return opts.scope() === 'view' ? 'None on screen — zoom out' : 'None found';
    return null;
  });

  // ── regions: each deadzone's own part of its gap. Above its saddle by
  //    construction, so it never spills into a neighbour (or the ocean).
  //    The last answer stays drawn while the next is worked out, and when one fails. ──
  const region = createDeferred<OutlineInfo | null>(
    (last) => {
      const pts = opts.points();
      const hs = heads();
      if (opts.style() !== 'regions' || !pts || hs.length === 0) return null;
      return computeDeadzoneRegions(
        pts,
        hs.map((zone) => ({ zone, levelKm: zone.saddleKm + CORE * zone.persistenceKm })),
      ).catch((err) => {
        console.warn('[deadzones] regions', err);
        return last ?? null;
      });
    },
    { loadingValue: null },
  );

  return {
    style: opts.style,
    scope: opts.scope,
    gradient,
    /** The points the deadzones are worked out for (null: none are). */
    modelPoints,
    /** The map's view, as the layer reads it after each move. */
    setView,
    byFace,
    shown,
    heads,
    worst,
    limits,
    gradientStops,
    legendCss,
    field,
    region,
    /** Progress / empty-state line for the layer's row; null when there's nothing to say. */
    status,
  };
}
export type Deadzones = ReturnType<typeof createDeadzones>;

export function DeadzonesLayer(props: Props) {
  const { map, isReady } = useMapContext();
  const isMobile = useIsMobile();
  /** The page's model: the same one for the layer's life. */
  const dz = () => props.deadzones;
  const [hovered, setHovered] = createSignal<number | null>(null);
  // The ranked list: open on a wide screen and folded on a phone, until its header is pressed. From then
  // on it is what the press made it, whatever the screen does: `pressed` holds that choice, and null
  // while there is none.
  const [pressed, setPressed] = createSignal<boolean | null>(null);
  const listOpen = () => pressed() ?? !isMobile();
  /** The map once it's ready, else null. */
  const readyMap = () => {
    const m = map();
    return m && isReady() ? m : null;
  };

  // The viewport, settled after each move (scope 'view'): read off the map, which is outside Solid.
  createEffect(readyMap, (m) => {
    if (!m) return;
    const read = () => {
      const b = m.getBounds();
      props.deadzones.setView({ west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() });
    };
    read();
    m.on('moveend', read);
    return () => m.off('moveend', read);
  });

  /**
   * Faces — a deadzone's identity survives re-ranking. Let go whenever the points change, and whenever
   * the deadzones are drawn another way (a pick made among the pins doesn't follow to the circles).
   */
  const [selected, setSelected] = createSignal<number | null>(() => {
    dz().modelPoints();
    dz().style();
    return null;
  });

  // ── map sources ──
  const gradient = () => dz().gradient();
  const shown = () => dz().shown();
  const heads = () => dz().heads();
  const worst = () => dz().worst();
  const ranked = () => dz().style() === 'ranked';
  /** The deadzone whose circle and nearest points are drawn. */
  const focus = createMemo(() => {
    const f = hovered() ?? selected();
    return f === null ? null : (dz().byFace().get(f) ?? null);
  });

  const pointsData = createMemo<GeoJSON.FeatureCollection>(() => {
    // the gradient marks only the worst spot, when black is set to it
    const w = worst();
    const zs = gradient() ? (w ? [w] : []) : shown();
    const maxDepth = Math.max(1, ...zs.map((z) => z.depthKm));
    return {
      type: 'FeatureCollection',
      features: zs.map((z) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [z.lng, z.lat] },
        properties: {
          face: z.face,
          rank: z.rank,
          twin: z.twinOf >= 0,
          pers: z.persistenceKm,
          size: 0.35 + 0.65 * Math.sqrt(z.depthKm / maxDepth),
          label: formatDistance(z.depthKm),
        },
      })),
    };
  });

  const geoData = createMemo<GeoJSON.FeatureCollection>(() => {
    const f = focus();
    const features: GeoJSON.Feature[] = [];
    const circleOf = (z: Deadzone, twin: boolean, minzoom: number, focused: boolean) =>
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: circle(z.lat, z.lng, z.depthKm) },
        properties: { kind: 'circle', twin, focused, minzoom },
      });
    if (dz().style() === 'circles') {
      for (const z of shown()) if (z.face !== f?.face) circleOf(z, z.twinOf >= 0, z.minzoom, false);
    }
    if (f) {
      circleOf(f, false, 0, true);
      for (const t of f.touching) {
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: arc([f.lat, f.lng], t) }, properties: { kind: 'spoke' } });
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [t[1], t[0]] }, properties: { kind: 'touch' } });
      }
    }
    return { type: 'FeatureCollection', features };
  });

  /** The picked deadzone's circle, spokes and touched points, and every circle in the Circles style. */
  const geoLayers = (): MarkLayer[] => [
    {
      id: 'dz-circle',
      type: 'line',
      filter: ['all', ['==', ['get', 'kind'], 'circle'], ['any', ['get', 'focused'], ['>=', ['zoom'], ['get', 'minzoom']]]],
      paint: {
        'line-color': COLOR,
        'line-width': ['case', ['get', 'focused'], 2.5, ['get', 'twin'], 1, 1.5],
        'line-opacity': ['case', ['get', 'focused'], 1, 0.75],
        'line-dasharray': ['case', ['get', 'twin'], ['literal', [2, 2]], ['literal', [1, 0]]],
      },
    },
    {
      id: 'dz-spoke',
      type: 'line',
      filter: ['==', ['get', 'kind'], 'spoke'],
      paint: { 'line-color': COLOR, 'line-width': 1, 'line-opacity': 0.6, 'line-dasharray': [3, 2] },
    },
    {
      id: 'dz-touch',
      type: 'circle',
      filter: ['==', ['get', 'kind'], 'touch'],
      paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': COLOR, 'circle-stroke-width': 2 },
    },
  ];

  /** The deadzones themselves: numbered pins when ranked, else a marker each. */
  const pointLayers = (): MarkLayer[] =>
    ranked()
      ? [
          // every deadzone gets its numbered pin; twins are small dots that collide away
          {
            id: 'dz-twin',
            type: 'symbol',
            filter: ['get', 'twin'],
            layout: { 'icon-image': 'dz-dot', 'icon-size': 0.3, 'symbol-sort-key': ['-', 0, ['get', 'pers']] },
            paint: { 'icon-opacity': 0.8 },
          },
          {
            id: 'dz-pin',
            type: 'circle',
            filter: ['!', ['get', 'twin']],
            paint: { 'circle-radius': 10, 'circle-color': COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
          },
          {
            id: 'dz-pin-label',
            type: 'symbol',
            filter: ['!', ['get', 'twin']],
            layout: {
              'text-field': ['to-string', ['get', 'rank']],
              'text-size': 11,
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            },
            paint: { 'text-color': '#ffffff' },
          },
        ]
      : [
          // one symbol per deadzone: the map keeps the most distinct ones that fit
          {
            id: 'dz-marker',
            type: 'symbol',
            layout: {
              'icon-image': 'dz-dot',
              'icon-size': ['case', ['get', 'twin'], 0.3, dz().style() === 'peaks' ? ['get', 'size'] : 0.35],
              'text-field': ['case', ['get', 'twin'], '', ['get', 'label']],
              'text-size': 11,
              'text-offset': [0, 1.1],
              'text-anchor': 'top',
              'text-optional': true,
              'icon-padding': 4,
              'symbol-sort-key': ['-', 0, ['get', 'pers']],
            },
            paint: {
              'icon-opacity': ['case', ['get', 'twin'], 0.7, 1],
              'text-color': COLOR,
              'text-halo-color': 'rgba(0, 0, 0, 0.85)',
              'text-halo-width': 1.5,
            },
          },
        ];

  // The circles under the markers and pins, which are what one picks.
  useGeoJson(
    () => props.marks,
    [
      { id: 'dz-geo', data: geoData, layers: geoLayers },
      { id: 'dz-pts', data: pointsData, layers: pointLayers },
    ],
  );

  // ── clicks: a marker picks its deadzone, empty map lets go. The page's own
  //    background click runs first and asks hitAt() to stand down. ──
  const hitAt = (m: maplibregl.Map, x: number, y: number): number | null => {
    const layers = CLICKABLE.filter((id) => m.getLayer(id));
    if (layers.length === 0) return null;
    const hit = m.queryRenderedFeatures(
      [
        [x - HIT_PX, y - HIT_PX],
        [x + HIT_PX, y + HIT_PX],
      ],
      { layers },
    )[0];
    const face = hit?.properties?.face;
    return typeof face === 'number' ? face : null;
  };
  createEffect(readyMap, (m) => {
    if (!m) return;
    const click = (e: maplibregl.MapMouseEvent) => {
      if (props.clicksDisabled?.()) return;
      const face = hitAt(m, e.point.x, e.point.y);
      setSelected((s) => (face === null || s === face ? null : face));
    };
    const move = (e: maplibregl.MapMouseEvent) => {
      m.getCanvas().style.cursor = hitAt(m, e.point.x, e.point.y) !== null ? 'pointer' : '';
    };
    m.on('click', click);
    m.on('mousemove', move);
    props.registerHitTest?.((clientX, clientY) => {
      const r = m.getContainer().getBoundingClientRect();
      return hitAt(m, clientX - r.left, clientY - r.top) !== null;
    });
    return () => {
      m.off('click', click);
      m.off('mousemove', move);
      m.getCanvas().style.cursor = '';
      props.registerHitTest?.(null);
    };
  });

  function flyTo(z: Deadzone) {
    const m = map();
    if (!m) return;
    const ring = circle(z.lat, z.lng, z.depthKm);
    const lngs = ring.map((p) => p[0]);
    const lats = ring.map((p) => p[1]);
    m.fitBounds(
      [
        [Math.min(...lngs), Math.max(-85, Math.min(...lats))],
        [Math.max(...lngs), Math.min(85, Math.max(...lats))],
      ],
      { padding: 80, maxZoom: 9, duration: 900 },
    );
  }

  return (
    <>
      <Show when={gradient() && dz().field()}>
        {(f) => <DistanceFieldLayer id="dz-field" tileset={f().tileset} stops={dz().gradientStops()} opacity={props.opacity()} />}
      </Show>
      <Show when={gradient() && dz().field() && isReady()}>
        <div
          class={`absolute left-2 z-10 rounded-xl border border-white/10 bg-bg-secondary/90 backdrop-blur-xl shadow-2xl px-3 py-2 ${
            isMobile() ? 'top-28 w-[min(15rem,calc(100%-1rem))]' : 'top-14 w-60'
          }`}
        >
          <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Nearest point</div>
          <div class="mt-1.5 h-2 rounded-full" style={{ background: dz().legendCss() }} />
          <div class="mt-1 flex justify-between gap-2 text-[10px] text-text-muted">
            <span>{formatDistance(dz().limits().lo)}</span>
            <Show when={worst()} fallback={<span>{formatDistance(dz().limits().hi)}+</span>}>
              {(w) => (
                <button
                  type="button"
                  class="text-accent-orange hover:underline truncate"
                  title="Show where it is"
                  onClick={() => {
                    setSelected(w().face);
                    flyTo(w());
                  }}
                >
                  {formatDistance(w().depthKm)} · worst{dz().scope() === 'view' ? ' on screen' : ''}
                </button>
              )}
            </Show>
          </div>
        </div>
      </Show>
      <Show when={dz().style() === 'regions' && dz().region()}>
        {(r) => <RadiusLayer id="dz-region" tileset={r().tileset} color={COLOR} fillOpacity={0.25} />}
      </Show>
      <Show when={ranked() && isReady() && heads().length > 0}>
        <div
          class={`absolute left-2 z-10 flex flex-col rounded-xl border border-white/10 bg-bg-secondary/90 backdrop-blur-xl shadow-2xl overflow-hidden ${
            // phones: under the page's full-width setup bar (top-14) and its pill
            isMobile() ? 'top-28 w-[min(18rem,calc(100%-1rem))] max-h-[35vh]' : 'top-14 w-72 max-h-[45vh]'
          }`}
        >
          <button
            type="button"
            class="flex items-center gap-2 px-3 py-2 md:py-1.5 text-left border-b border-white/5 hover:bg-white/5"
            onClick={() => setPressed((was) => !(was ?? !isMobile()))}
            title={listOpen() ? 'Fold the list' : 'Show the list'}
          >
            <span class="flex-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
              Deadzones · {heads().length}
              <Show when={listOpen()}> · deepest first</Show>
            </span>
            <svg class={`w-3 h-3 text-text-muted transition-transform ${listOpen() ? '' : '-rotate-90'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          <Show when={listOpen()}>
            <div class="overflow-y-auto">
              {/* A row is a deadzone, kept by its face: the zones are made anew whenever a place comes
                  in or the map moves, and a row (the one under the pointer among them) stays. */}
              <For each={heads()} keyed={(z) => z.face}>
                {(z) => (
                  <button
                    type="button"
                    class={`w-full text-left px-3 py-2.5 md:py-1.5 flex items-start gap-2 hover:bg-white/5 ${selected() === z().face ? 'bg-white/5' : ''}`}
                    onMouseEnter={() => setHovered(z().face)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => {
                      setHovered(null);
                      setSelected(z().face);
                      flyTo(z());
                    }}
                  >
                    <span class="font-mono text-xs text-accent-orange w-5 text-right shrink-0">{z().rank}</span>
                    <span class="flex-1 min-w-0">
                      <span class="block text-xs text-text-primary truncate">
                        <Show when={z().place} fallback={`${z().lat.toFixed(2)}, ${z().lng.toFixed(2)}`}>
                          {(place) => <FlagText text={place().formatted} />}
                        </Show>
                      </span>
                      <span class="block text-[10px] text-text-muted">
                        nearest point {formatDistance(z().depthKm)} away
                        <Show when={z().twins > 0}> · +{z().twins} nearby</Show>
                      </span>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </>
  );
}

/** Orange dot with a white ring, drawn once per map for the symbol layers. */
function ensureDotImage(m: maplibregl.Map) {
  if (m.hasImage('dz-dot')) return;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 5, 0, 2 * Math.PI);
  g.fillStyle = COLOR;
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = '#ffffff';
  g.stroke();
  m.addImage('dz-dot', g.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

/** A MapLibre layer of one of the sources below, without the source's name (each kind of layer keeps its own fields). */
type WithoutSource<L> = L extends unknown ? Omit<L, 'source'> : never;
type MarkLayer = WithoutSource<maplibregl.LayerSpecification>;

/**
 * GeoJSON sources drawn in one `place` (@tpg-kit/map's createLayerPlace), each with its layers,
 * stacked in the order given: a source's layers rebuild when its `layers()` changes.
 *
 * One effect draws them all. A place keeps its layers in the order they're added, and Solid runs
 * effects in an order of its own (after a style reload, not the order they were made in): with an
 * effect per source the second one's layers could land under the first's.
 */
function useGeoJson(place: Accessor<LayerPlace>, sources: { id: string; data: Accessor<GeoJSON.FeatureCollection>; layers: () => MarkLayer[] }[]) {
  const { map, isReady } = useMapContext();
  const parts = sources.map((source) => ({
    id: source.id,
    data: source.data,
    specs: createMemo(source.layers),
    layerIds: [] as string[],
    drawn: null as MarkLayer[] | null,
    /** What this source was last drawn from: it is drawn again only when one of these has changed. */
    last: null as { m: maplibregl.Map; place: LayerPlace; d: GeoJSON.FeatureCollection; specs: MarkLayer[] } | null,
  }));
  const removeLayers = (m: maplibregl.Map, part: (typeof parts)[number]) => {
    for (const l of part.layerIds) if (m.getLayer(l)) m.removeLayer(l);
    part.layerIds = [];
  };

  // In two halves, as @tpg-kit/map's layers are written: a source's data goes to it on every change of
  // its own, and its layers are made when their specs change, and again after a style swap (projection,
  // basemap), which drops them with the source.
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, place: place(), now: parts.map((part) => ({ d: part.data(), specs: part.specs() })) };
    },
    (next) => {
      if (!next) {
        // the map isn't ready (its style is being swapped): every source is drawn afresh when it is
        for (const part of parts) part.last = null;
        return;
      }
      const { m } = next;
      parts.forEach((part, i) => {
        const { d, specs } = next.now[i];
        const last = part.last;
        part.last = { m, place: next.place, d, specs };
        if (last && last.m === m && last.place === next.place && last.d === d && last.specs === specs) return;
        const src = m.getSource(part.id) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(d);
        else m.addSource(part.id, { type: 'geojson', data: d });
        if (src && specs === part.drawn) return;
        ensureDotImage(m);
        removeLayers(m, part);
        for (const spec of specs) {
          next.place.add(m, { ...spec, source: part.id } as maplibregl.LayerSpecification);
          part.layerIds.push(spec.id);
        }
        part.drawn = specs;
      });
    },
  );
  onSettled(() => () => {
    const m = map();
    if (!m) return;
    for (const part of parts) {
      removeLayers(m, part);
      if (m.getSource(part.id)) m.removeSource(part.id);
    }
  });
}

/** Geodesic circle as [lng, lat] with continuous longitudes. */
function circle(lat: number, lng: number, radiusKm: number, n = 96): [number, number][] {
  const d = radiusKm / R_KM;
  const la = lat * DEG;
  const out: [number, number][] = [];
  let prev = lng;
  for (let k = 0; k <= n; k++) {
    const b = (k / n) * 2 * Math.PI;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    let lo2 = lng + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2)) / DEG;
    lo2 = prev + ((((lo2 - prev + 180) % 360) + 360) % 360) - 180;
    prev = lo2;
    out.push([lo2, la2 / DEG]);
  }
  return out;
}

/** Great-circle path between two [lat, lng] as [lng, lat] with continuous longitudes. */
function arc(a: [number, number], b: [number, number], n = 24): [number, number][] {
  const v = (p: [number, number]) => [Math.cos(p[0] * DEG) * Math.cos(p[1] * DEG), Math.cos(p[0] * DEG) * Math.sin(p[1] * DEG), Math.sin(p[0] * DEG)];
  const A = v(a);
  const B = v(b);
  const omega = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  const out: [number, number][] = [];
  let prev = a[1];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const s = Math.sin(omega) || 1;
    const wa = omega ? Math.sin((1 - t) * omega) / s : 1 - t;
    const wb = omega ? Math.sin(t * omega) / s : t;
    const x = wa * A[0] + wb * B[0];
    const y = wa * A[1] + wb * B[1];
    const z = wa * A[2] + wb * B[2];
    let lng = Math.atan2(y, x) / DEG;
    lng = prev + ((((lng - prev + 180) % 360) + 360) % 360) - 180;
    prev = lng;
    out.push([lng, Math.atan2(z, Math.hypot(x, y)) / DEG]);
  }
  return out;
}
