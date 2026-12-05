// The layers' equivalence cases: each is a view over a reactive prop bag and a script of prop
// changes, map events and animation frames, played on the components `k` (the kit,
// layers.kit.test-utils.ts) to record the goldens or to compare with them. Synthetic data only:
// "Place 1", made-up coordinates, generated point sets.
import { flush } from 'solid-js';
import type { Hit } from './fake-maplibre.test-utils';
import { failNextVoronoi } from './fake-wasm.test-utils';
import type { Case, Ctx } from './layers.harness.test-utils';

type F = Record<string, unknown>;
const hit = (layer: string, ...features: F[]): Hit => ({ layer, features });
const props = (properties: F, extra: F = {}): F => ({ properties, ...extra });
const pointFeature = (id: number, lng: number, lat: number): F => ({ id, geometry: { type: 'Point', coordinates: [lng, lat] }, properties: {} });

const pts = [
  { lat: 10.5, lng: 20.25, description: 'Place 1', radius: 50 },
  { lat: -33.75, lng: 151.125, description: 'Place 2' },
  { lat: 64.5, lng: -21.5 },
];
const more = [...pts, { lat: 0.5, lng: -0.25, description: 'Place 4', location: 'Somewhere' }];

const ring = [
  [0, 0],
  [5, 0],
  [5, 5],
  [0, 5],
  [0, 0],
];
const fc = (features: F[]) => ({ type: 'FeatureCollection', features });
const polygon = (coordinates: unknown, properties: F = {}) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates }, properties });
const line = (coordinates: unknown, properties: F = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties });
const area = fc([polygon([ring], { name: 'Area 1' })]);
const area2 = fc([
  polygon(
    [
      [
        [10, 10],
        [12, 10],
        [12, 12],
        [10, 10],
      ],
    ],
    { name: 'Area 2', fill: '#123456', 'fill-opacity': 0.5 },
  ),
]);

/** A seeded point set (mulberry32), with a NaN row now and then (a dataset row without coordinates). */
function pointSet(n: number, seed: number, idStep = 3) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids: number[] = [];
  const lat: number[] = [];
  const lng: number[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(i * idStep + 1);
    const missing = i % 97 === 13;
    lat.push(missing ? Number.NaN : Math.round((rand() * 170 - 85) * 1e4) / 1e4);
    lng.push(missing ? Number.NaN : Math.round((rand() * 358 - 179) * 1e4) / 1e4);
  }
  return { ids, lat, lng };
}

const arcsAround = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ start: { lat: -40 + i, lng: -100 + i * 3 }, end: { lat: 30 - i / 2, lng: 60 - i * 2 } }));

export const cases: Case[] = [
  // ─── Arcs ──────────────────────────────────────────────────────────────────────────────────
  {
    id: 'ArcLayer: defaults, then styled; across the antimeridian and near a pole',
    props: { end: { lat: 35.5, lng: -170.25 } },
    view: (k, c) => <k.ArcLayer id="arc" start={{ lat: 10.5, lng: 170.5 }} end={c.p().end} color={c.p().color} width={c.p().width} opacity={c.p().opacity} />,
    steps: [
      ['styled', (c) => c.set({ color: '#ff00ff', width: 3, opacity: 0.4 })],
      ['near the pole', (c) => c.set({ end: { lat: 89.5, lng: -10.5 } })],
      ['back to the defaults', (c) => c.set({ color: undefined, width: undefined, opacity: undefined })],
    ],
  },
  {
    id: 'ArcLayer: dashed, on a map that arrives late',
    mapOn: false,
    ready: false,
    view: (k) => <k.ArcLayer id="dash" start={pts[0]} end={pts[1]} dashArray={[2, 2]} color="#abcdef" />,
    steps: [
      ['the map, not ready', (c) => c.setMapOn(true)],
      ['ready', (c) => c.setReady(true)],
    ],
  },
  {
    // About 276 km: short enough that the adaptive density asks for fewer points than the layer's
    // floor (minPoints 100), so the floor decides.
    id: 'ArcLayer: a short arc, where the point floor decides',
    props: { end: { lat: 12, lng: 11.5 } },
    view: (k, c) => <k.ArcLayer id="short" start={{ lat: 10, lng: 10 }} end={c.p().end} />,
    steps: [['shorter still (about 28 km)', (c) => c.set({ end: { lat: 10.2, lng: 10.15 } })]],
  },
  {
    id: 'BatchedArcLayer: grouped, the signature, paint updates, per-arc styling and back',
    props: { arcs: [] },
    view: (k, c) => (
      <k.BatchedArcLayer
        id="arcs"
        arcs={c.p().arcs}
        groupColors={c.p().groupColors}
        color={c.p().color}
        width={c.p().width}
        opacity={c.p().opacity}
        resolution={8}
      />
    ),
    steps: [
      [
        'arcs in two groups',
        (c) =>
          c.set({
            arcs: [
              { start: pts[0], end: pts[1] },
              { start: pts[1], end: pts[2], group: 'g1' },
            ],
            groupColors: { g1: '#00ffff' },
          }),
      ],
      ['the same arcs, a new array', (c) => c.set({ arcs: c.p().arcs.map((a: F) => ({ ...a })) })],
      ['wider and recoloured', (c) => c.set({ width: 4, color: '#112233', opacity: 0.5 })],
      ['per-arc opacity (a highlight)', (c) => c.set({ arcs: c.p().arcs.map((a: F, i: number) => ({ ...a, opacity: i === 0 ? 1 : 0.2 })) })],
      ['no group colours', (c) => c.set({ groupColors: undefined, arcs: c.p().arcs.map((a: F) => ({ start: a.start, end: a.end })) })],
      ['empty', (c) => c.set({ arcs: [] })],
    ],
  },
  {
    id: 'BatchedArcLayer: per-arc colours, default resolution, adaptive, dashed, a sampled signature',
    props: { many: arcsAround(150) },
    view: (k, c) => (
      <>
        <k.BatchedArcLayer
          id="styled"
          arcs={[
            { start: pts[2], end: { lat: 35.5, lng: -170.25 }, color: '#123123', opacity: 0.3 },
            { start: pts[0], end: pts[1] },
          ]}
          adaptive
        />
        <k.BatchedArcLayer id="plain" arcs={[{ start: pts[0], end: pts[2] }]} dashArray={[3, 1]} />
        <k.BatchedArcLayer id="many" arcs={c.p().many} resolution={4} />
      </>
    ),
    steps: [
      [
        'move an arc the signature skips (index 1 of 150; it samples every third)',
        (c) => c.set({ many: c.p().many.map((a: F, i: number) => (i === 1 ? { ...a, end: { lat: 1.5, lng: 2.5 } } : a)) }),
      ],
      ['move one it samples (index 3)', (c) => c.set({ many: c.p().many.map((a: F, i: number) => (i === 3 ? { ...a, end: { lat: 1.5, lng: 2.5 } } : a)) })],
    ],
  },
  {
    id: 'BatchedArcLayer: updated twelve times within a second (perf warns at ten)',
    props: { n: 0 },
    view: (k, c) => <k.BatchedArcLayer id="busy" arcs={[{ start: pts[0], end: { lat: c.p().n, lng: c.p().n } }]} />,
    steps: Array.from({ length: 12 }, (_, i): [string, (c: Ctx) => void] => [`update ${i + 1}`, (c) => c.set({ n: i + 1 })]),
  },

  // ─── Circles ───────────────────────────────────────────────────────────────────────────────
  {
    id: 'CircleLayer: both handlers, the data signature, paint updates, the cursor',
    props: { points: pts, color: '#aa0000' },
    view: (k, c) => (
      <k.CircleLayer
        id="circles"
        points={c.p().points}
        color={c.p().color}
        opacity={c.p().opacity}
        minPixelRadius={c.p().min}
        onClick={(pt: F, pos: F) => c.log(`click ${pt.description} ${pos.x},${pos.y}`)}
        onContextMenu={(pt: F, pos: F) => c.log(`menu ${pt.description} ${pos.x},${pos.y}`)}
      />
    ),
    steps: [
      ['right-click point 1', (c) => c.emit('contextmenu', 100, 50, [hit('circles-layer', props({ index: 1 }))])],
      ['click point 0', (c) => c.emit('click', 120, 60, [hit('circles-layer', props({ index: 0 }))])],
      ['click a feature with only an id', (c) => c.emit('click', 121, 61, [hit('circles-layer', { id: 2, properties: {} })])],
      ['click an index past the end', (c) => c.emit('click', 122, 62, [hit('circles-layer', props({ index: 9 }))])],
      ['click the empty map', (c) => c.emit('click', 10, 10)],
      [
        'hover and leave',
        (c) => {
          c.emit('mouseenter', 1, 1, [hit('circles-layer', props({}))]);
          c.emit('mouseleave', 1, 1, [hit('circles-layer')]);
        },
      ],
      ['the same points, a new array', (c) => c.set({ points: pts.map((x) => ({ ...x })) })],
      ['recoloured, bigger', (c) => c.set({ color: '#00aa00', opacity: 0.5, min: 6 })],
      ['moved in the fifth decimal (the signature sees it)', (c) => c.set({ points: pts.map((x, i) => (i === 0 ? { ...x, lat: x.lat + 0.00003 } : x)) })],
      [
        'moved in the sixth (it does not)',
        (c) => c.set({ points: c.p().points.map((x: F, i: number) => (i === 0 ? { ...x, lng: (x.lng as number) + 0.000002 } : x)) }),
      ],
      ['new points', (c) => c.set({ points: more })],
    ],
  },
  {
    id: 'CircleLayer: not interactive, a thick stroke',
    view: (k) => <k.CircleLayer id="plain" points={more} color="#334455" strokeWidth={3} radiusScale={2} />,
    steps: [['a click', (c) => c.emit('click', 5, 5, [hit('plain-layer', props({ index: 0 }))])]],
  },
  {
    id: 'CircleLayer on touch: a tap opens the menu; the hit pad; no stroke',
    touch: true,
    view: (k, c) => <k.CircleLayer id="tc" points={pts} color="#556677" strokeWidth={0} onContextMenu={(pt: F, pos: F) => c.log(`menu ${pt.lat} ${pos.x}`)} />,
    steps: [
      ['tap point 2', (c) => c.emit('click', 30, 30, [hit('tc-layer', props({ index: 2 }))])],
      ['long-press (contextmenu) point 0', (c) => c.emit('contextmenu', 31, 31, [hit('tc-layer', props({ index: 0 }))])],
    ],
  },
  {
    id: 'CircleLayer on touch: with a click action, a tap is a click',
    touch: true,
    view: (k, c) => (
      <k.CircleLayer
        id="tb"
        points={pts}
        color="#665544"
        strokeWidth={2}
        onClick={(pt: F) => c.log(`click ${pt.lng}`)}
        onContextMenu={(pt: F) => c.log(`menu ${pt.lng}`)}
      />
    ),
    steps: [['tap point 1', (c) => c.emit('click', 30, 30, [hit('tb-layer', props({ index: 1 }))])]],
  },
  {
    id: 'BatchedCircleLayer: groups, both handlers, lookups, empty groups',
    props: {
      groups: [
        { id: 'a', points: pts, color: '#111111' },
        { id: 'b', points: pts.slice(1), color: '#222222', opacity: 0.4 },
      ],
    },
    view: (k, c) => (
      <k.BatchedCircleLayer
        id="groups"
        groups={c.p().groups}
        opacity={c.p().opacity}
        minPixelRadius={c.p().min}
        strokeWidth={c.p().stroke}
        onClick={(pt: F, g: string, pos: F) => c.log(`click ${g} ${pt.lat} ${pos.x}`)}
        onContextMenu={(pt: F, g: string, pos: F) => c.log(`menu ${g} ${pt.lng} ${pos.y}`)}
      />
    ),
    steps: [
      ['click b#0', (c) => c.emit('click', 5, 6, [hit('groups-batched-circle-layer', props({ groupId: 'b', pointIndex: 0 }))])],
      ['right-click a#2', (c) => c.emit('contextmenu', 7, 8, [hit('groups-batched-circle-layer', props({ groupId: 'a', pointIndex: 2 }))])],
      ['click a missing point', (c) => c.emit('click', 9, 9, [hit('groups-batched-circle-layer', props({ groupId: 'z', pointIndex: 0 }))])],
      ['bigger dots, a stroke, an opacity', (c) => c.set({ min: 6, stroke: 2, opacity: 0.7 })],
      ['groups with no points', (c) => c.set({ groups: [{ id: 'a', points: [], color: '#111111' }] })],
      ['no groups', (c) => c.set({ groups: [] })],
      ['groups again', (c) => c.set({ groups: [{ id: 'c', points: more, color: '#333333' }] })],
    ],
  },
  {
    id: 'BatchedCircleLayer: not interactive',
    view: (k) => <k.BatchedCircleLayer id="quiet" groups={[{ id: 'a', points: pts, color: '#444444' }]} strokeWidth={0} />,
  },
  {
    id: 'BatchedCircleLayer on touch: a tap opens the menu, and the hit pad',
    touch: true,
    view: (k, c) => (
      <k.BatchedCircleLayer
        id="tg"
        groups={[{ id: 'a', points: pts, color: '#555555' }]}
        strokeWidth={0}
        onContextMenu={(pt: F, g: string) => c.log(`menu ${g} ${pt.lat}`)}
      />
    ),
    steps: [['tap a#1', (c) => c.emit('click', 1, 2, [hit('tg-batched-circle-layer', props({ groupId: 'a', pointIndex: 1 }))])]],
  },
  {
    id: 'BatchedCircleLayer on touch: both handlers',
    touch: true,
    view: (k, c) => (
      <k.BatchedCircleLayer
        id="tgb"
        groups={[{ id: 'a', points: pts, color: '#565656' }]}
        onClick={(pt: F, g: string) => c.log(`click ${g} ${pt.lat}`)}
        onContextMenu={(pt: F, g: string) => c.log(`menu ${g} ${pt.lat}`)}
      />
    ),
    steps: [['tap a#0', (c) => c.emit('click', 1, 2, [hit('tgb-batched-circle-layer', props({ groupId: 'a', pointIndex: 0 }))])]],
  },

  // ─── Markers ───────────────────────────────────────────────────────────────────────────────
  {
    id: 'MarkerLayer: a menu (its click action ignored), paint updates, the cursor',
    props: { points: pts, size: 8 },
    view: (k, c) => (
      <k.MarkerLayer
        id="m"
        points={c.p().points}
        color={c.p().color ?? '#abcdef'}
        size={c.p().size}
        opacity={c.p().opacity}
        strokeWidth={c.p().stroke}
        onClick={(_pt: F, _pos: F, i: number) => c.log(`click ${i}`)}
        onContextMenu={(pt: F, pos: F, i: number) => c.log(`menu ${i} ${pt.lat} ${pos.x}`)}
      />
    ),
    steps: [
      ['right-click marker 2', (c) => c.emit('contextmenu', 30, 40, [hit('m-layer', props({ index: 2 }))])],
      ['click marker 1', (c) => c.emit('click', 31, 41, [hit('m-layer', props({ index: 1 }))])],
      ['hover', (c) => c.emit('mouseenter', 1, 1, [hit('m-layer', props({}))])],
      ['resized, faded, recoloured', (c) => c.set({ size: 12, opacity: 0.5, stroke: 1, color: '#fedcba' })],
      ['the same points again', (c) => c.set({ points: [...pts] })],
      ['fewer points', (c) => c.set({ points: pts.slice(0, 1) })],
    ],
  },
  {
    id: 'MarkerLayer: a click action only',
    view: (k, c) => <k.MarkerLayer id="mc" points={pts} color="#123456" onClick={(pt: F, pos: F, i: number) => c.log(`click ${i} ${pt.lng} ${pos.y}`)} />,
    steps: [
      ['click marker 0', (c) => c.emit('click', 3, 4, [hit('mc-layer', props({ index: 0 }))])],
      ['click a feature without an index', (c) => c.emit('click', 3, 4, [hit('mc-layer', props({}))])],
    ],
  },
  {
    id: 'MarkerLayer on touch: a tap opens the menu',
    touch: true,
    view: (k, c) => (
      <k.MarkerLayer id="tm" points={pts} color="#123456" strokeWidth={1} onContextMenu={(_pt: F, pos: F, i: number) => c.log(`menu ${i} ${pos.y}`)} />
    ),
    steps: [['tap marker 1', (c) => c.emit('click', 3, 4, [hit('tm-layer', props({ index: 1 }))])]],
  },
  {
    id: 'MarkerLayer on touch: a click action only, and the hit pad',
    touch: true,
    view: (k, c) => <k.MarkerLayer id="tmc" points={pts} color="#123456" strokeWidth={1} onClick={(_pt: F, _pos: F, i: number) => c.log(`click ${i}`)} />,
    steps: [['tap marker 2', (c) => c.emit('click', 3, 4, [hit('tmc-layer', props({ index: 2 }))])]],
  },
  {
    id: 'BatchedMarkerLayer: hollow, stroke colours, sizes, both handlers',
    props: {
      markers: pts.map((p, i) => ({
        id: `m${i}`,
        point: p,
        color: '#fedcba',
        hollow: i === 1,
        strokeColor: i === 2 ? '#0000ff' : undefined,
        size: i === 0 ? 9 : undefined,
        opacity: i === 2 ? 0.5 : undefined,
        group: 'g',
      })),
    },
    view: (k, c) => (
      <k.BatchedMarkerLayer
        id="bm"
        markers={c.p().markers}
        defaultSize={c.p().defaultSize}
        opacity={c.p().opacity}
        strokeWidth={c.p().stroke}
        onClick={(mk: F, pos: F) => c.log(`click ${mk.id} ${pos.x}`)}
        onContextMenu={(mk: F, pos: F) => c.log(`menu ${mk.id} ${pos.y}`)}
      />
    ),
    steps: [
      ['click marker 1', (c) => c.emit('click', 31, 41, [hit('bm-batched-marker-layer', props({ index: 1 }))])],
      ['right-click marker 2', (c) => c.emit('contextmenu', 32, 42, [hit('bm-batched-marker-layer', props({ index: 2 }))])],
      ['a thinner stroke', (c) => c.set({ stroke: 1 })],
      ['new markers and a default size', (c) => c.set({ markers: [{ id: 'x', point: pts[2], color: '#010101' }], defaultSize: 4 })],
      ['none', (c) => c.set({ markers: [] })],
    ],
  },
  {
    id: 'BatchedMarkerLayer on touch: a tap opens the menu',
    touch: true,
    view: (k, c) => (
      <k.BatchedMarkerLayer
        id="tbm"
        markers={pts.map((p, i) => ({ id: `t${i}`, point: p, color: '#202020' }))}
        onContextMenu={(mk: F) => c.log(`menu ${mk.id}`)}
      />
    ),
    steps: [['tap marker 0', (c) => c.emit('click', 3, 3, [hit('tbm-batched-marker-layer', props({ index: 0 }))])]],
  },
  {
    id: 'ClusteredMarkerLayer: a cluster click eases in; a point click; paint updates',
    props: { points: pts },
    view: (k, c) => (
      <k.ClusteredMarkerLayer
        id="cl"
        points={c.p().points}
        color={c.p().color ?? '#998877'}
        size={c.p().size}
        opacity={c.p().opacity}
        strokeWidth={c.p().stroke}
        onClick={(_p: F, pos: F, i: number) => c.log(`click ${i} ${pos.y}`)}
      />
    ),
    steps: [
      [
        'click a cluster',
        (c) => c.emit('click', 50, 50, [hit('cl-clusters', props({ cluster_id: 4 }, { geometry: { type: 'Point', coordinates: [12.5, 40.25] } }))]),
      ],
      ['click a point', (c) => c.emit('click', 51, 51, [hit('cl-unclustered', props({ index: 2 }))])],
      [
        'hover a cluster, then leave',
        (c) => {
          c.emit('mouseenter', 1, 1, [hit('cl-clusters', props({}))]);
          c.emit('mouseleave', 1, 1, [hit('cl-clusters')]);
        },
      ],
      ['restyled', (c) => c.set({ color: '#887766', size: 4, opacity: 0.6, stroke: 1 })],
      ['new points', (c) => c.set({ points: more })],
    ],
  },
  {
    id: 'ClusteredMarkerLayer: a menu (its click action ignored)',
    view: (k, c) => (
      <k.ClusteredMarkerLayer
        id="clm"
        points={pts}
        color="#777777"
        onClick={() => c.log('click')}
        onContextMenu={(_p: F, pos: F, i: number) => c.log(`menu ${i} ${pos.x}`)}
      />
    ),
    steps: [
      ['right-click point 1', (c) => c.emit('contextmenu', 5, 5, [hit('clm-unclustered', props({ index: 1 }))])],
      ['click point 1', (c) => c.emit('click', 5, 5, [hit('clm-unclustered', props({ index: 1 }))])],
    ],
  },
  {
    id: 'ClusteredMarkerLayer on touch: a tap opens the menu',
    touch: true,
    view: (k, c) => <k.ClusteredMarkerLayer id="tcl" points={pts} color="#777777" onContextMenu={(_p: F, _pos: F, i: number) => c.log(`menu ${i}`)} />,
    steps: [['tap point 0', (c) => c.emit('click', 5, 5, [hit('tcl-unclustered', props({ index: 0 }))])]],
  },
  {
    id: 'PinLayer: an image per colour and height, reused; a style reload',
    props: { color: '#ef4444', points: [pts[0]] },
    view: (k, c) => <k.PinLayer id="pins" points={c.p().points} color={c.p().color} height={c.p().height} />,
    steps: [
      ['another colour', (c) => c.set({ color: '#3b82f6' })],
      ['taller', (c) => c.set({ height: 40 })],
      ['the first again', (c) => c.set({ color: '#ef4444', height: undefined })],
      ['the same points, a new array', (c) => c.set({ points: [{ ...pts[0] }] })],
      ['more pins', (c) => c.set({ points: pts })],
      [
        'the style reloads',
        (c) => {
          c.setReady(false);
          c.map.wipe();
        },
      ],
      ['ready again', (c) => c.setReady(true)],
    ],
  },

  // ─── Areas ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'ContourLayer: closed lines filled, open and short ones not; polygons kept as they are',
    props: {
      data: fc([
        line(ring, { color: '#123456', label: '100 km' }),
        line(
          [
            [0, 0],
            [3, 3],
          ],
          { color: '#654321', label: 'open' },
        ),
        line(
          [
            [0, 0],
            [1, 0],
            [0, 0],
          ],
          { color: '#222222', label: 'short' },
        ),
        line(
          [
            [0, 0],
            [2, 0],
            [2, 2],
            [0.0005, 0.0005],
          ],
          { color: '#333333', label: 'nearly closed' },
        ),
      ]),
    },
    view: (k, c) => <k.ContourLayer id="ct" data={c.p().data} fillOpacity={c.p().fillOpacity} />,
    steps: [
      ['a stronger wash', (c) => c.set({ fillOpacity: 0.4 })],
      ['polygons from the WASM path', (c) => c.set({ data: fc([polygon([ring], { color: '#444444' }), line(ring, { color: '#444444', label: 'x' })]) })],
    ],
  },
  {
    id: 'GeoJsonAreaLayer: no data, the theme default, a colour of its own',
    props: { data: null },
    view: (k, c) => (
      <k.GeoJsonAreaLayer id="ga" data={c.p().data} color={c.p().color} fillOpacity={c.p().fill} lineWidth={c.p().width} lineOpacity={c.p().lineOpacity} />
    ),
    steps: [
      ['an area', (c) => c.set({ data: area })],
      ['its own colour and lines', (c) => c.set({ color: '#010203', fill: 0.2, width: 3, lineOpacity: 0.9 })],
      ['back to the defaults', (c) => c.set({ color: undefined, fill: undefined, width: undefined, lineOpacity: undefined })],
      ['no data again', (c) => c.set({ data: null })],
    ],
  },
  {
    id: 'KmlOverlayLayer and PenaltyFillLayer: the theme defaults, new data',
    props: { kml: area },
    view: (k, c) => (
      <>
        <k.KmlOverlayLayer id="kml" data={c.p().kml} />
        <k.PenaltyFillLayer id="pen" features={c.p().kml.features} color={c.p().color} />
      </>
    ),
    steps: [
      ['new data', (c) => c.set({ kml: area2 })],
      ['a penalty colour of its own', (c) => c.set({ color: '#0a0b0c' })],
      ['the default again', (c) => c.set({ color: undefined })],
    ],
  },
  {
    id: 'HeatmapLayer: the gradient, binary, another property, a new range',
    props: { mode: undefined, min: 0, max: 500 },
    view: (k, c) => (
      <k.HeatmapLayer
        id="heat"
        data={fc([polygon([ring], { distance: 120, score: 3 })])}
        minDistance={c.p().min}
        maxDistance={c.p().max}
        colorMode={c.p().mode}
        valueProperty={c.p().prop}
        opacity={c.p().opacity}
      />
    ),
    steps: [
      ['binary', (c) => c.set({ mode: 'binary' })],
      ['another property', (c) => c.set({ mode: 'gradient', prop: 'score' })],
      ['a new range and opacity', (c) => c.set({ min: 10, max: 90, opacity: 0.3 })],
    ],
  },
  {
    id: 'RadiusLayer: no label, then one; a new tileset and colour (tpgradius:// URLs)',
    props: { tileset: 'r1', color: '#334455' },
    view: (k, c) => <k.RadiusLayer id="rad" tileset={c.p().tileset} color={c.p().color} label={c.p().label} fillOpacity={c.p().fill} />,
    steps: [
      ['a label after the fact', (c) => c.set({ label: '100 km' })],
      ['a new tileset', (c) => c.set({ tileset: 'r2' })],
      ['recoloured, a stronger wash', (c) => c.set({ color: '#445566', fill: 0.3 })],
    ],
  },
  {
    id: 'RadiusLayer: with a label from the start',
    props: { tileset: 'r3', label: '5 mi' },
    view: (k, c) => <k.RadiusLayer id="radl" tileset={c.p().tileset} color="#556677" label={c.p().label} />,
    steps: [
      ['the same tileset, a new label', (c) => c.set({ label: '6 mi' })],
      ['a new tileset', (c) => c.set({ tileset: 'r4' })],
    ],
  },
  {
    id: 'DistanceFieldLayer: under the labels; new stops, opacity and tileset',
    props: {
      tileset: 'f1',
      stops: [
        [0, '#000000'],
        [500, '#ffffff'],
      ],
    },
    view: (k, c) => <k.DistanceFieldLayer id="df" tileset={c.p().tileset} stops={c.p().stops} opacity={c.p().opacity} />,
    steps: [
      [
        'new stops and an opacity',
        (c) =>
          c.set({
            stops: [
              [0, '#ff0000'],
              [100, '#00ff00'],
              [1000, '#0000ff'],
            ],
            opacity: 0.5,
          }),
      ],
      ['the same tileset', (c) => c.set({ tileset: 'f1' })],
      ['a new tileset', (c) => c.set({ tileset: 'f2' })],
    ],
  },
  {
    id: 'DistanceFieldLayer: a basemap without a symbol layer',
    style: [{ id: 'only-background', type: 'background' }],
    view: (k) => (
      <k.DistanceFieldLayer
        id="dfn"
        tileset="f3"
        stops={[
          [0, '#101010'],
          [10, '#202020'],
        ]}
      />
    ),
  },

  // ─── Voronoi (the WASM module faked) ──────────────────────────────────────────────────────
  {
    id: 'VoronoiLayer: empty until WASM and three points; selection, opacity, the click highlight, a cell click',
    props: { midpoints: pts.slice(0, 2) },
    view: (k, c) => (
      <k.VoronoiLayer
        id="vor"
        midpoints={c.p().midpoints}
        selectedIndex={c.p().selected}
        opacity={c.p().opacity}
        onCellClick={(i: number) => c.log(`cell ${i}`)}
      />
    ),
    steps: [
      ['three points', (c) => c.set({ midpoints: pts })],
      ['select cell 1', (c) => c.set({ selected: 1 })],
      ['fainter', (c) => c.set({ opacity: 0.1 })],
      ['click cell 2', (c) => c.emit('click', 40, 40, [hit('vor-fill', props({ index: 2 }))])],
      ['click outside every cell', (c) => c.emit('click', 41, 41)],
      ['clear the selection', (c) => c.set({ selected: undefined })],
    ],
  },
  {
    id: 'VoronoiLayer: a cell menu, and a computation that fails',
    props: { midpoints: more },
    view: (k, c) => (
      <k.VoronoiLayer
        id="vm"
        midpoints={c.p().midpoints}
        onCellClick={() => c.log('cell')}
        onCellContextMenu={(i: number, at: F, pos: F) => c.log(`menu ${i} ${at.lat},${at.lng} ${pos.x}`)}
      />
    ),
    steps: [
      ['right-click cell 3', (c) => c.emit('contextmenu', 60, 70, [hit('vm-fill', props({ index: 3 }))])],
      ['a click (the menu takes no clicks on desktop)', (c) => c.emit('click', 60, 70, [hit('vm-fill', props({ index: 3 }))])],
      [
        'new points, and the kernel fails',
        (c) => {
          failNextVoronoi();
          c.set({ midpoints: pts });
        },
      ],
    ],
  },
  {
    // Eight cells, so the fake kernel's colour indices ((i * 3) % 8) reach every palette entry.
    id: 'VoronoiLayer: eight cells, every palette colour',
    view: (k) => <k.VoronoiLayer id="v8" midpoints={Array.from({ length: 8 }, (_, i) => ({ lat: -60 + i * 15, lng: -150 + i * 40 }))} />,
  },
  {
    id: 'VoronoiLayer on touch: a tap opens the cell menu',
    touch: true,
    view: (k, c) => <k.VoronoiLayer id="tv" midpoints={pts} onCellContextMenu={(i: number) => c.log(`menu ${i}`)} />,
    steps: [['tap cell 0', (c) => c.emit('click', 10, 10, [hit('tv-fill', props({ index: 0 }))])]],
  },
  {
    id: 'PlayerVoronoiLayer: two players, the selected player, opacity, a cell click and the highlight',
    props: {
      players: [
        { id: 'p1', name: 'player-a', color: '#a1a1a1', points: pts },
        { id: 'p2', name: 'player-b', color: '#b2b2b2', points: more.slice(2) },
      ],
    },
    view: (k, c) => (
      <k.PlayerVoronoiLayer
        id="pv"
        players={c.p().players}
        selectedPlayerId={c.p().selected}
        opacity={c.p().opacity}
        onCellClick={(pid: string, i: number) => c.log(`cell ${pid} ${i}`)}
      />
    ),
    steps: [
      ['select player-b', (c) => c.set({ selected: 'p2' })],
      ['fainter', (c) => c.set({ opacity: 0.15 })],
      ['click a cell of player-b', (c) => c.emit('click', 20, 20, [hit('pv-fill', props({ playerId: 'p2', pointIndex: 1, index: 4 }))])],
      ['click outside', (c) => c.emit('click', 21, 21)],
      ['one player only', (c) => c.set({ players: c.p().players.slice(0, 1) })],
    ],
  },
  {
    id: 'PlayerVoronoiLayer: a cell menu; too few points',
    props: { players: [{ id: 'p1', name: 'player-a', color: '#a1a1a1', points: pts.slice(0, 2) }] },
    view: (k, c) => (
      <k.PlayerVoronoiLayer
        id="pm"
        players={c.p().players}
        onCellContextMenu={(pid: string, i: number, at: F, pos: F) => c.log(`menu ${pid} ${i} ${at.lng} ${pos.y}`)}
      />
    ),
    steps: [
      [
        'a third point',
        (c) =>
          c.set({
            players: [
              { id: 'p1', name: 'player-a', color: '#a1a1a1', points: pts },
              { id: 'p3', name: 'player-c', color: '#c3c3c3', points: [] },
            ],
          }),
      ],
      ['right-click a cell', (c) => c.emit('contextmenu', 9, 9, [hit('pm-fill', props({ playerId: 'p1', pointIndex: 2, index: 2 }))])],
      ['right-click a cell without a player', (c) => c.emit('contextmenu', 9, 9, [hit('pm-fill', props({ index: 1 }))])],
    ],
  },
  {
    id: 'PlayerVoronoiLayer on touch: a tap opens the cell menu',
    touch: true,
    view: (k, c) => (
      <k.PlayerVoronoiLayer
        id="tpv"
        players={[{ id: 'p1', name: 'player-a', color: '#a1a1a1', points: pts }]}
        onCellContextMenu={(pid: string, i: number) => c.log(`menu ${pid} ${i}`)}
      />
    ),
    steps: [['tap a cell', (c) => c.emit('click', 9, 9, [hit('tpv-fill', props({ playerId: 'p1', pointIndex: 0, index: 0 }))])]],
  },

  // ─── Sharded points (object URLs and animation frames stubbed) ─────────────────────────────
  {
    id: 'ShardedPointLayer: one shard; clicks, menus and hover; patches; restyled',
    props: { color: '#3b82f6' },
    view: (k, c) => (
      <k.ShardedPointLayer
        id="sp"
        ref={(api: unknown) => (c.refs.points = api)}
        color={c.p().color}
        opacity={c.p().opacity}
        onClick={(id: number | null) => c.log(`click ${id}`)}
        onContextMenu={(id: number, pos: F) => c.log(`menu ${id} ${pos.x},${pos.y}`)}
      />
    ),
    steps: [
      ['reset with 30 points', (c) => c.refs.points.reset(pointSet(30, 7))],
      ['click the nearest of two', (c) => c.emit('click', 400, 300, [hit('sp-lyr-0', pointFeature(4, 1, 1), pointFeature(7, 0.5, 0.25))])],
      ['click nothing', (c) => c.emit('click', 10, 10)],
      ['right-click a point', (c) => c.emit('contextmenu', 402, 298, [hit('sp-lyr-0', pointFeature(10, 1, 1))])],
      [
        'hover a point',
        async (c) => {
          c.emit('mousemove', 400, 300, [hit('sp-lyr-0', pointFeature(4, 1, 1))]);
          c.emit('mousemove', 401, 300, [hit('sp-lyr-0', pointFeature(4, 1, 1))]);
          await c.frames(1);
        },
      ],
      [
        'hover nothing',
        async (c) => {
          c.emit('mousemove', 10, 10);
          await c.frames(1);
        },
      ],
      [
        'patch: add, move, remove',
        (c) => {
          const src = pointSet(31, 7);
          src.lat[3] = 12.5;
          c.refs.points.patch(src, { add: [91], update: [10, 40], remove: [4, 7, 999] }, (id: number) => src.ids.indexOf(id));
        },
      ],
      ['restyled', (c) => c.set({ color: '#a855f7', opacity: 0.4 })],
    ],
  },
  {
    id: 'ShardedPointLayer: dense shards over frames; a patch while loading reloads; a quick second reset; fewer shards',
    view: (k, c) => <k.ShardedPointLayer id="big" ref={(api: unknown) => (c.refs.points = api)} color="#22c55e" />,
    steps: [
      ['reset with 24,700 points (24,445 placed: two shards)', (c) => c.refs.points.reset(pointSet(24700, 11, 1))],
      [
        'a patch while loading',
        (c) => {
          const src = pointSet(24700, 11, 1);
          c.refs.points.patch(src, { update: [5] }, (id: number) => src.ids.indexOf(id));
        },
      ],
      ['frames: loaded, then loaded again with the patch', (c) => c.frames(4)],
      ['reset with 26,000 points (three shards)', (c) => c.refs.points.reset(pointSet(26000, 11, 2))],
      ['a frame', (c) => c.frames(1)],
      ['a second reset before the first is done', (c) => c.refs.points.reset(pointSet(26000, 12, 2))],
      ['frames until loaded', (c) => c.frames(6)],
      [
        'fewer points: one shard, not dense',
        async (c) => {
          c.refs.points.reset(pointSet(500, 13));
          await c.frames(2);
        },
      ],
    ],
  },
  {
    id: 'ShardedPointLayer: an empty dataset gets its first point; a style reload; a map not ready yet',
    ready: false,
    view: (k, c) => <k.ShardedPointLayer id="em" ref={(api: unknown) => (c.refs.points = api)} color="#f97316" />,
    steps: [
      ['reset before the map is ready', (c) => c.refs.points.reset({ ids: [], lat: [], lng: [] })],
      ['ready', (c) => c.setReady(true)],
      [
        'the first point',
        (c) => {
          const src = { ids: [5], lat: [1.5], lng: [2.5] };
          c.refs.points.patch(src, { add: [5] }, (id: number) => src.ids.indexOf(id));
        },
      ],
      [
        'a point to an empty layer of one shard',
        (c) => {
          const src = { ids: [5, 8], lat: [1.5, 3.5], lng: [2.5, 4.5] };
          c.refs.points.patch(src, { add: [8] }, (id: number) => src.ids.indexOf(id));
        },
      ],
      [
        'the style reloads',
        (c) => {
          c.setReady(false);
          c.map.wipe();
        },
      ],
      ['ready again: rebuilt from the last data', (c) => c.setReady(true)],
    ],
  },
  {
    id: 'ShardedPointLayer on touch: a wider pick, no hover',
    touch: true,
    view: (k, c) => (
      <k.ShardedPointLayer id="tsp" ref={(api: unknown) => (c.refs.points = api)} color="#06b6d4" onClick={(id: number | null) => c.log(`click ${id}`)} />
    ),
    steps: [
      ['reset with 20 points', (c) => c.refs.points.reset(pointSet(20, 5))],
      ['tap a point', (c) => c.emit('click', 400, 300, [hit('tsp-lyr-0', pointFeature(1, 0, 0))])],
    ],
  },

  // ─── The context, the probe, the draggable marker ──────────────────────────────────────────
  {
    id: 'MapZoomProbe on a map that arrives late',
    mapOn: false,
    ready: false,
    view: (k, c) => <k.MapZoomProbe onZoom={(z: number) => c.log(`zoom ${z}`)} />,
    steps: [
      ['the map, not ready', (c) => c.setMapOn(true)],
      ['ready', (c) => c.setReady(true)],
      [
        'zoomed',
        (c) => {
          c.map.zoom = 6;
          c.emit('zoomend', 0, 0);
        },
      ],
      [
        'moved',
        (c) => {
          c.map.zoom = 6.5;
          c.emit('moveend', 0, 0);
        },
      ],
    ],
  },
  {
    id: 'DraggableMarker: its theme-coloured style, a label, a drag past the antimeridian, the right-click hand-over',
    props: { coord: { lat: 10.5, lng: 20.25 }, color: '#3b82f6', draggable: true },
    view: (k, c) => (
      <k.DraggableMarker
        coord={c.p().coord}
        color={c.p().color}
        label={c.p().label}
        draggable={c.p().draggable}
        swallowClicks
        onDragEnd={(ll: F) => c.log(`dragend ${ll.lat},${ll.lng}`)}
      />
    ),
    steps: [
      ['labelled', (c) => c.set({ label: 'Place 1' })],
      ['moved', (c) => c.set({ coord: { lat: 11.5, lng: 21.25 } })],
      [
        'dragged to the far east',
        async (c) => {
          const { markers, trace } = await import('./fake-maplibre.test-utils');
          const m = markers[markers.length - 1];
          m.handlers.dragstart?.({});
          c.set({ coord: { lat: 0, lng: 0 } }); // a prop change mid-drag doesn't move it
          flush(); // a drag lasts many frames: the change reaches the marker while it's dragged, not after
          m.lngLat = { lng: 200.5, lat: 12.25 };
          m.handlers.dragend?.({});
          trace.push(`marker style ${m.options.element.style.cssText}`);
        },
      ],
      [
        'right-click it, and click it',
        async () => {
          const { markers, trace } = await import('./fake-maplibre.test-utils');
          const el = markers[markers.length - 1].options.element;
          el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          const click = new MouseEvent('click', { bubbles: true, cancelable: true });
          document.body.addEventListener('click', () => trace.push('the click reached the page'), { once: true });
          document.body.append(el);
          el.dispatchEvent(click);
          trace.push(`label ${(el.firstChild as HTMLElement | null)?.style.cssText ?? 'none'}`);
        },
      ],
      ['not draggable, recoloured, no label', (c) => c.set({ draggable: false, color: '#ef4444', label: undefined })],
    ],
  },
  {
    id: 'DraggableMarker: fixed from the start, labelled, clicks not swallowed, on a map that arrives late',
    mapOn: false,
    props: { coord: { lat: -5.5, lng: 100.25 } },
    view: (k, c) => <k.DraggableMarker coord={c.p().coord} color="#22c55e" label="Place 2" draggable={false} />,
    steps: [
      ['the map', (c) => c.setMapOn(true)],
      [
        'click it',
        async () => {
          const { markers, trace } = await import('./fake-maplibre.test-utils');
          const el = markers[markers.length - 1].options.element;
          document.body.addEventListener('click', () => trace.push('the click reached the page'), { once: true });
          document.body.append(el);
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        },
      ],
      ['moved', (c) => c.set({ coord: { lat: -6.5, lng: 101.25 } })],
      ['the map goes', (c) => c.setMapOn(false)],
    ],
  },

  // ─── Style reloads and readiness, across layers ────────────────────────────────────────────
  {
    id: 'A style reload: the layers rebuild what the style dropped',
    view: (k) => (
      <>
        <k.CircleLayer id="r-circle" points={pts} color="#101010" onClick={() => undefined} />
        <k.MarkerLayer id="r-marker" points={pts} color="#202020" />
        <k.ArcLayer id="r-arc" start={pts[0]} end={pts[1]} />
        <k.BatchedArcLayer id="r-batched" arcs={[{ start: pts[1], end: pts[2] }]} />
        <k.BatchedCircleLayer id="r-groups" groups={[{ id: 'a', points: pts, color: '#303030' }]} />
        <k.GeoJsonAreaLayer id="r-area" data={area} />
        <k.RadiusLayer id="r-radius" tileset="rr" color="#404040" label="1 km" />
      </>
    ),
    steps: [
      [
        'the style reloads',
        (c) => {
          c.setReady(false);
          c.map.wipe();
        },
      ],
      ['ready again', (c) => c.setReady(true)],
    ],
  },
  {
    id: 'Unmounted after the map went: nothing to clean up',
    view: (k) => (
      <>
        <k.BatchedMarkerLayer id="g-markers" markers={[{ id: 'a', point: pts[0], color: '#505050' }]} onClick={() => undefined} />
        <k.ClusteredMarkerLayer id="g-clusters" points={pts} color="#606060" />
        <k.HeatmapLayer id="g-heat" data={fc([polygon([ring], { distance: 1 })])} minDistance={0} maxDistance={2} />
        <k.ContourLayer id="g-contour" data={fc([line(ring, { color: '#707070', label: 'a' })])} />
      </>
    ),
    steps: [['the map goes', (c) => c.setMapOn(false)]],
  },
];
