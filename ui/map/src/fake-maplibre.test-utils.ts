// A recording fake of what the map components use of MapLibre (maplibre-gl 6.x): the map's sources,
// layers, paint, layout, filters, events, canvas cursor, images and camera calls, and the Marker and
// MapMouseEvent classes. Every call goes into one trace, with values written canonically (key order
// kept, numbers exact, functions by a handle number per case), so two runs compare line by line.
//
// MapLibre can't run in jsdom (it needs WebGL), so this is what the equivalence tests drive the
// layers over. The goldens in __fixtures__/ were recorded over this file; the tests run the
// components over it through vi.mock('maplibre-gl').
//
// The fake answers as MapLibre does where the layers depend on it:
// - a layer-bound listener (`on(type, layerId, fn)`) runs only when the event's scripted hits have
//   features in that layer (`mouseleave` runs for a layer named in the hits even with none);
//   a map-level listener runs for every event of its type, in registration order;
// - `queryRenderedFeatures(geometry, { layers })` answers the scripted features of those layers;
// - the basemap is two layers (a background, a symbol layer for the labels), or a case's own;
// - `addLayer(spec, before)` puts the layer under the one named, one of the layers added or one of
//   the basemap's (two under the same basemap layer keep the order they came in), and refuses a name
//   it doesn't have;
// - `getLayersOrder()` and `getStyle().layers` are the whole stacking, the basemap's layers and
//   the added ones, lowest first; `order` is the added ones of it; `getLayer(id)` answers for both;
// - `wipe()` drops every source, layer and image, as `setStyle` does.

export let trace: string[] = [];
export let markers: FakeMarker[] = [];
/** The maps <Map> made (`new maplibregl.Map`), in order. */
export let maps: FakeMapGL[] = [];
let fnIds = new WeakMap<object, number>();
let nextFn = 0;

/** Starts a fresh trace (and fresh function handles and marker numbers) for a case. */
export function resetTrace(): void {
  trace = [];
  markers = [];
  maps = [];
  FakeMapGL.count = 0;
  fnIds = new WeakMap();
  nextFn = 0;
  FakeMarker.count = 0;
}

/** A bit-exact, order-keeping text for a value: numbers by their shortest round-trip form. */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'function') {
    let n = fnIds.get(v);
    if (n === undefined) {
      n = ++nextFn;
      fnIds.set(v, n);
    }
    return `fn#${n}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}(${Array.from(v as unknown as ArrayLike<number>).join(',')})`;
  if (typeof HTMLElement !== 'undefined' && v instanceof HTMLElement) return `<${v.tagName.toLowerCase()} style=${JSON.stringify(v.style.cssText)}>`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}
const t = (line: string) => void trace.push(line);

export class FakeGeoJSONSource {
  readonly type = 'geojson';
  constructor(
    readonly id: string,
    readonly spec: Record<string, unknown>,
  ) {}
  setData(data: unknown) {
    t(`source ${this.id}.setData ${canon(data)}`);
    return this;
  }
  updateData(diff: unknown) {
    t(`source ${this.id}.updateData ${canon(diff)}`);
    return this;
  }
  getClusterExpansionZoom(id: unknown) {
    t(`source ${this.id}.getClusterExpansionZoom ${canon(id)}`);
    return Promise.resolve(7);
  }
}

export class FakeTileSource {
  tiles: string[];
  constructor(
    readonly id: string,
    readonly spec: Record<string, unknown>,
  ) {
    this.tiles = [...((spec.tiles as string[]) ?? [])];
  }
  get type() {
    return this.spec.type;
  }
  setTiles(tiles: string[]) {
    t(`source ${this.id}.setTiles ${canon(tiles)}`);
    this.tiles = [...tiles];
    return this;
  }
}

type Handler = (e: unknown) => void;
interface Listener {
  type: string;
  layer: string | null;
  fn: Handler;
  once?: boolean;
}

/** A layer's features under an event. */
export interface Hit {
  layer: string;
  features: Record<string, unknown>[];
}

export class FakeMap {
  sources = new Map<string, FakeGeoJSONSource | FakeTileSource>();
  layers = new Map<string, Record<string, unknown>>();
  /** The layers added that went under one of the basemap's, each with that layer, in the order they came. */
  private underBasemap: { id: string; style: string }[] = [];
  /** The other layers added, lowest first. */
  private overBasemap: string[] = [];
  container: HTMLElement = document.createElement('div');
  listeners: Listener[] = [];
  images = new Set<string>();
  hits: Hit[] = [];
  zoom = 3;
  styleLayers: { id: string; type: string }[] = [
    { id: 'basemap-background', type: 'background' },
    { id: 'basemap-labels', type: 'symbol' },
  ];
  private canvas = {
    style: new Proxy({} as Record<string, string>, {
      set: (o, k, v) => {
        t(`canvas.style.${String(k)} = ${canon(v)}`);
        o[k as string] = v;
        return true;
      },
    }),
    // What <Map> uses of the canvas: its touch and click listeners, and where it sits on the page.
    addEventListener: (type: string, fn: (e: unknown) => void, options?: boolean | AddEventListenerOptions) => {
      const o = typeof options === 'object' ? options : { capture: !!options };
      t(`canvas.addEventListener ${type} ${canon(fn)} ${canon(o)}`);
      this.canvasListeners.push({ type, fn, once: !!o.once, capture: !!o.capture });
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      t(`canvas.removeEventListener ${type} ${canon(fn)}`);
      this.canvasListeners = this.canvasListeners.filter((l) => !(l.type === type && l.fn === fn));
    },
    getBoundingClientRect: () => ({ left: 10, top: 20, right: 810, bottom: 620, width: 800, height: 600, x: 10, y: 20 }),
  };
  private canvasListeners: { type: string; fn: (e: unknown) => void; once: boolean; capture: boolean }[] = [];

  /** Sends an event to the canvas's own listeners (capture ones first), as the browser would. */
  canvasEvent(type: string, event: Record<string, unknown>) {
    t(`-- canvas ${type}`);
    const ls = this.canvasListeners.filter((l) => l.type === type);
    for (const l of [...ls.filter((x) => x.capture), ...ls.filter((x) => !x.capture)]) {
      if (l.once) this.canvasListeners = this.canvasListeners.filter((x) => x !== l);
      l.fn(event);
    }
  }

  getSource(id: string) {
    return this.sources.get(id);
  }
  addSource(id: string, spec: Record<string, unknown>) {
    t(`addSource ${id} ${canon(spec)}`);
    if (this.sources.has(id)) throw new Error(`There is already a source with ID "${id}".`);
    const tiled = spec.type === 'vector' || spec.type === 'raster-dem' || spec.type === 'raster';
    this.sources.set(id, tiled ? new FakeTileSource(id, spec) : new FakeGeoJSONSource(id, spec));
    return this;
  }
  removeSource(id: string) {
    t(`removeSource ${id}`);
    this.sources.delete(id);
    return this;
  }
  getLayer(id: string) {
    return this.layers.get(id) ?? this.styleLayers.find((l) => l.id === id);
  }
  /** Every layer, the basemap's and the added ones, lowest first: MapLibre's getLayersOrder(). */
  getLayersOrder(): string[] {
    const out: string[] = [];
    for (const l of this.styleLayers) {
      for (const u of this.underBasemap) if (u.style === l.id) out.push(u.id);
      out.push(l.id);
    }
    return [...out, ...this.overBasemap];
  }
  /** The layers added, lowest first: the stacking a case reads. */
  get order(): string[] {
    return this.getLayersOrder().filter((id) => this.layers.has(id));
  }
  addLayer(spec: Record<string, unknown>, ...rest: unknown[]) {
    t(`addLayer ${canon(spec)}${rest.length ? ` before ${canon(rest[0])}` : ''}`);
    const id = spec.id as string;
    const before = rest[0] as string | undefined;
    // On top, or under the layer named: one of the layers added, or one of the basemap's.
    const under = this.underBasemap.findIndex((u) => u.id === before);
    if (before === undefined) this.overBasemap.push(id);
    else if (this.overBasemap.includes(before)) this.overBasemap.splice(this.overBasemap.indexOf(before), 0, id);
    else if (under !== -1) this.underBasemap.splice(under, 0, { id, style: this.underBasemap[under].style });
    else if (this.styleLayers.some((l) => l.id === before)) this.underBasemap.push({ id, style: before });
    else throw new Error(`Cannot add layer "${id}" before non-existing layer "${before}".`);
    this.layers.set(id, spec);
    return this;
  }
  /** The map's own element: a FakeMap stands alone, in none of the page (FakeMapGL has <Map>'s). */
  getContainer(): HTMLElement {
    return this.container;
  }
  removeLayer(id: string) {
    t(`removeLayer ${id}`);
    this.layers.delete(id);
    this.overBasemap = this.overBasemap.filter((l) => l !== id);
    this.underBasemap = this.underBasemap.filter((u) => u.id !== id);
    return this;
  }
  setPaintProperty(layer: string, name: string, value: unknown) {
    t(`setPaintProperty ${layer} ${name} ${canon(value)}`);
    return this;
  }
  setLayoutProperty(layer: string, name: string, value: unknown) {
    t(`setLayoutProperty ${layer} ${name} ${canon(value)}`);
    return this;
  }
  setFilter(layer: string, filter: unknown) {
    t(`setFilter ${layer} ${canon(filter)}`);
    return this;
  }
  on(type: string, a: string | Handler, b?: Handler) {
    const l: Listener = typeof a === 'string' ? { type, layer: a, fn: b as Handler } : { type, layer: null, fn: a };
    t(`on ${type}${l.layer ? ` @${l.layer}` : ''} ${canon(l.fn)}`);
    this.listeners.push(l);
    return this;
  }
  off(type: string, a: string | Handler, b?: Handler) {
    const layer = typeof a === 'string' ? a : null;
    const fn = typeof a === 'string' ? b : a;
    t(`off ${type}${layer ? ` @${layer}` : ''} ${canon(fn)}`);
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.layer === layer && l.fn === fn));
    return this;
  }
  once(type: string, fn: Handler) {
    t(`once ${type} ${canon(fn)}`);
    this.listeners.push({ type, layer: null, fn, once: true });
    return this;
  }
  fire(e: { type: string; originalEvent?: unknown }) {
    t(`fire ${e.type} ${e.constructor?.name ?? ''}`);
    this.deliver(e.type, e as unknown as Record<string, unknown>);
    return this;
  }
  getCanvas() {
    return this.canvas;
  }
  queryRenderedFeatures(geometry: unknown, options?: { layers?: string[] }) {
    const want = options?.layers ?? [];
    const out = this.hits.filter((h) => want.includes(h.layer)).flatMap((h) => h.features);
    t(`queryRenderedFeatures ${canon(geometry)} ${canon(want)} → ${out.length}`);
    return out;
  }
  hasImage(id: string) {
    return this.images.has(id);
  }
  addImage(id: string, image: { width: number; height: number; data: unknown }, options?: unknown) {
    t(`addImage ${id} ${image.width}x${image.height} ${canon(image.data)} ${canon(options)}`);
    this.images.add(id);
    return this;
  }
  getStyle() {
    const basemap = new Map(this.styleLayers.map((l) => [l.id, l]));
    return { version: 8, layers: this.getLayersOrder().map((id) => basemap.get(id) ?? { id, type: this.layers.get(id)?.type as string }) };
  }
  easeTo(o: unknown) {
    t(`easeTo ${canon(o)}`);
    return this;
  }
  getZoom() {
    return this.zoom;
  }
  project(ll: [number, number]) {
    return { x: ll[0] * 2 + 400, y: -ll[1] * 2 + 300 };
  }
  unproject(p: [number, number]) {
    return { lng: (p[0] - 400) / 2, lat: -(p[1] - 300) / 2 };
  }
  /** What setStyle does to the layers' state: every source, layer and image is gone. */
  wipe() {
    t('-- the style is replaced: sources, layers and images are gone');
    this.sources.clear();
    this.layers.clear();
    this.overBasemap = [];
    this.underBasemap = [];
    this.images.clear();
  }
  /** Delivers an event to the listeners MapLibre would call, with these hits under it. */
  emit(type: string, event: Record<string, unknown>, hits: Hit[]) {
    this.hits = hits;
    t(`-- event ${type}${hits.length ? ` over ${hits.map((h) => `${h.layer}(${h.features.length})`).join(', ')}` : ''}`);
    this.deliver(type, event);
    this.hits = [];
  }
  private deliver(type: string, event: Record<string, unknown>) {
    for (const l of [...this.listeners]) {
      if (l.type !== type) continue;
      if (l.layer && !this.hits.some((h) => h.layer === l.layer && (h.features.length > 0 || type === 'mouseleave'))) continue;
      if (l.once) this.listeners = this.listeners.filter((x) => x !== l);
      l.fn(event);
    }
  }
}

/**
 * A MapLibre mouse event as the layers read it: `point`, `lngLat` (the fake's projection) and an
 * `originalEvent` whose writes (`_layerHandled`) and `stopPropagation()` go into the trace.
 */
export function mouse(x: number, y: number, extra: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    clientX: x + 10,
    clientY: y + 20,
    stopPropagation: () => t('originalEvent.stopPropagation()'),
    preventDefault: () => t('originalEvent.preventDefault()'),
  };
  const originalEvent = new Proxy(base, {
    set: (o, k, v) => {
      t(`originalEvent.${String(k)} = ${canon(v)}`);
      o[k as string] = v;
      return true;
    },
  });
  return {
    point: { x, y },
    lngLat: { lat: -(y - 300) / 2, lng: (x - 400) / 2 },
    originalEvent,
    preventDefault: () => t('event.preventDefault()'),
    ...extra,
  };
}

export class FakeMarker {
  static count = 0;
  readonly n = ++FakeMarker.count;
  handlers: Record<string, Handler> = {};
  lngLat = { lng: 0, lat: 0 };
  constructor(readonly options: { element: HTMLElement; draggable: boolean }) {
    markers.push(this);
    t(`new Marker#${this.n} ${canon({ draggable: options.draggable })} element ${canon(options.element)}`);
  }
  setLngLat(ll: [number, number]) {
    t(`Marker#${this.n}.setLngLat ${canon(ll)}`);
    this.lngLat = { lng: ll[0], lat: ll[1] };
    return this;
  }
  addTo(_map: unknown) {
    t(`Marker#${this.n}.addTo`);
    return this;
  }
  setDraggable(d: boolean) {
    t(`Marker#${this.n}.setDraggable ${canon(d)}`);
    return this;
  }
  on(type: string, fn: Handler) {
    t(`Marker#${this.n}.on ${type}`);
    this.handlers[type] = fn;
    return this;
  }
  getLngLat() {
    const { lng, lat } = this.lngLat;
    return { lng, lat, wrap: () => ({ lat, lng: ((((lng + 180) % 360) + 360) % 360) - 180 }) };
  }
  remove() {
    t(`Marker#${this.n}.remove`);
    return this;
  }
}

export class FakeMapMouseEvent {
  constructor(
    readonly type: string,
    readonly target: unknown,
    readonly originalEvent: unknown,
  ) {}
}

/** A control <Map> adds: it says what it is, and draws into the map's container as MapLibre's do. */
interface FakeControl {
  describe(): string;
  onAdd(map: FakeMapGL): void;
}

export class FakeAttributionControl implements FakeControl {
  constructor(readonly options: { compact?: boolean } = {}) {}
  describe() {
    return `AttributionControl ${canon(this.options)}`;
  }
  /** MapLibre's compact attribution starts expanded: `maplibregl-compact maplibregl-compact-show`. */
  onAdd(map: FakeMapGL) {
    const el = document.createElement('details');
    el.className = `maplibregl-ctrl maplibregl-ctrl-attrib${this.options.compact ? ' maplibregl-compact maplibregl-compact-show' : ''}`;
    map.container.append(el);
  }
}

export class FakeNavigationControl implements FakeControl {
  constructor(readonly options: Record<string, unknown> = {}) {}
  describe() {
    return `NavigationControl ${canon(this.options)}`;
  }
  onAdd(map: FakeMapGL) {
    const el = document.createElement('div');
    el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    map.container.append(el);
  }
}

/**
 * `new maplibregl.Map(options)`, as <Map> makes it: a FakeMap that records its options, the controls
 * added, style changes (which drop the layers' sources, layers and images, as setStyle does; the
 * basemap's layers become the new style's), the camera and remove(). It fires nothing by itself: a
 * case sends `load`, `idle` and the mouse events.
 */
export class FakeMapGL extends FakeMap {
  static count = 0;
  readonly n = ++FakeMapGL.count;
  constructor(options: Record<string, unknown>) {
    super();
    maps.push(this);
    this.container = options.container as HTMLElement;
    t(`new Map#${this.n} ${canon({ ...options, container: `<${this.container?.tagName?.toLowerCase()}>` })}`);
    this.useStyle(options.style);
  }
  private useStyle(style: unknown) {
    const layers = (style as { layers?: { id: string; type: string }[] } | undefined)?.layers;
    if (layers) this.styleLayers = layers.map((l) => ({ id: l.id, type: l.type }));
  }
  setStyle(style: unknown) {
    t(`Map#${this.n}.setStyle ${canon(style)}`);
    this.wipe();
    this.useStyle(style);
    return this;
  }
  addControl(control: FakeControl, position?: string) {
    t(`Map#${this.n}.addControl ${control.describe()}${position === undefined ? '' : ` ${position}`}`);
    control.onAdd(this);
    return this;
  }
  fitBounds(bounds: unknown, options?: unknown) {
    t(`Map#${this.n}.fitBounds ${canon(bounds)} ${canon(options)}`);
    return this;
  }
  flyTo(options: unknown) {
    t(`Map#${this.n}.flyTo ${canon(options)}`);
    return this;
  }
  setCenter(center: unknown) {
    t(`Map#${this.n}.setCenter ${canon(center)}`);
    return this;
  }
  setZoom(zoom: number) {
    t(`Map#${this.n}.setZoom ${canon(zoom)}`);
    this.zoom = zoom;
    return this;
  }
  remove() {
    t(`Map#${this.n}.remove`);
  }
}

// The library's own names (maplibre-gl 6 has no default export), exported under aliases so the file's
// own Map stays JavaScript's.
export {
  FakeMapGL as Map,
  FakeAttributionControl as AttributionControl,
  FakeNavigationControl as NavigationControl,
  FakeMarker as Marker,
  FakeMapMouseEvent as MapMouseEvent,
};
export const addProtocol = (name: string) => t(`addProtocol ${name}`);
export const removeProtocol = (name: string) => t(`removeProtocol ${name}`);
/** Map.tsx names the library's worker file as it loads: nothing to record. */
export const setWorkerUrl = (_url: string) => {};
