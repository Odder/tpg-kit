// The frame's equivalence cases: <Map> (its basemaps, controls, stored choices, camera, context menu
// and tools), ContextMenu on its own over every kind of clickable, InfoPopup, MapDisplayOptions with
// the two layer-option builders, RoundsByServer and MapTools. Each case is a view over a reactive prop
// bag and a script of prop changes, map, canvas and DOM events and time, played on the components
// `k` (the kit, frame.kit.test-utils.ts) to record the goldens or to compare with them.
//
// Synthetic data only: "Place 1", "player-a", "Game One", SERVER-A, example.invalid; the places the
// geocoder labels are public landmarks or made-up open-sea points.
import { createSignal, flush } from 'solid-js';
import * as dom from './equiv.test-utils';
import { $, $$ } from './equiv.test-utils';
import type { Hit } from './fake-maplibre.test-utils';
import type { FrameCase, FrameCtx } from './frame.harness.test-utils';

type F = Record<string, unknown>;
const hit = (layer: string, ...features: F[]): Hit => ({ layer, features });

// A person's click, key or typing is a task of its own, and Solid has flushed before the next one.
// A step here plays several in a row and looks for the next element straight after each, so these
// flush once the event has run.
const flushed =
  <A extends unknown[]>(event: (...args: A) => unknown) =>
  (...args: A) => {
    event(...args);
    flush();
  };
const click = flushed(dom.click);
const key = flushed(dom.key);
const mousedown = flushed(dom.mousedown);
const typeInto = flushed(dom.typeInto);
/** MapTools' api as <Map> calls it: from a map event, which is a task of its own too. */
const tools = (c: FrameCtx) => {
  const api = c.refs.tools;
  return { handleClick: flushed(api.handleClick), handlePointer: flushed(api.handlePointer), finishOrCancel: flushed(api.finishOrCancel) };
};

/** The button whose text includes `text`, or null. */
const button = (text: string) => ($$('button') as HTMLElement[]).find((b) => (b.textContent ?? '').replace(/\s+/g, ' ').includes(text)) ?? null;
const press = (text: string) => click(button(text));
/** A style in <Map>'s style menu (the toggle shows the current style's name too, so not press()). */
const pickStyle = (name: string) => click(($$('[data-style-menu] .absolute button') as HTMLElement[]).find((b) => b.textContent?.trim() === name) ?? null);
/** The menu's own element (it renders into <body> through a Portal). */
const menu = () => $('div.fixed.z-\\[9999\\]');

// Places (public landmarks, and the open sea).
const PARIS = { lat: 48.8584, lng: 2.2945 };
const BRUSSELS = { lat: 50.8467, lng: 4.3525 };
const LYON = { lat: 45.764, lng: 4.8357 };
const SEA = { lat: 0.5, lng: -30.25 };

const targets = [
  { coord: { lat: 48.85, lng: 2.35 }, label: 'Target 1' },
  { coord: BRUSSELS, label: 'Target 2', mode: 'circle', circleRadius: 20 },
  { coord: LYON, label: 'Target 3', mode: 'line', lineEnd: { lat: 45.2, lng: 5.7 } },
];

const occurrences = [
  { type: 'tracker', game: 'Game One', season: '2', round: '4', server: 'SERVER-A' },
  { type: 'tracker', game: 'Game Two', season: '', round: '1', server: 'Official TPG API' },
  { type: 'tracker', game: 'Game Three', season: '1', round: '', server: 'SERVER-A' },
  { type: 'official', game_id: 7, round: 3 },
  { type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Round 2' },
];

const pointA = { lat: 48.8584, lng: 2.2945, description: 'Place 1' };
const pointB = { lat: 50.8467, lng: 4.3525, description: 'https://example.invalid/photo-b.jpg', location: '🇧🇪 Belgium' };
const midpoint = { lat: 49.86, lng: 3.32 };

/** Every menu handler, logging what it's given. */
function handlers(c: FrameCtx) {
  const at = (name: string) => (coord: F) => c.log(`${name} ${coord.lat},${coord.lng}`);
  return {
    onClose: () => c.log('close'),
    onMeasureFrom: at('measure from'),
    onDrawCircleAt: at('circle at'),
    onSetTarget: at('set target'),
    onSetPointA: at('point A'),
    onSetPointB: at('point B'),
    onAddToListA: at('add to A'),
    onAddToListB: at('add to B'),
    onAddToDataset: at('add to dataset'),
    onIgnorePoint: (p: F, list: string) => c.log(`ignore ${p.description} ${list}`),
    onUnignorePoint: (p: F, list: string) => c.log(`include ${p.description} ${list}`),
    onSelectMidpoint: (rank: number) => c.log(`select ${rank}`),
    onFilterByPoint: (p: F, list: string) => c.log(`filter ${p.description} ${list}`),
    onEditPoint: (i: number) => c.log(`edit ${i}`),
    onDeletePoint: (i: number) => c.log(`delete ${i}`),
  };
}

/** The menu of a case, with every option on. */
function fullMenu(k: Parameters<FrameCase['view']>[0], c: FrameCtx) {
  return (
    <k.ContextMenu
      position={c.p().position}
      coordinate={c.p().coordinate}
      targets={c.p().targets}
      clickedPoint={c.p().clickedPoint}
      clickedMidpoint={c.p().clickedMidpoint}
      clickedReflection={c.p().clickedReflection}
      clickedEditorPoint={c.p().clickedEditorPoint}
      clickedVoronoiCell={c.p().clickedVoronoiCell}
      clickedCustom={c.p().clickedCustom}
      {...handlers(c)}
      showTargetOption={c.p().showTargetOption}
      showPointOptions={c.p().showPointOptions}
      showListOptions={c.p().showListOptions}
      showDatasetOption={c.p().showDatasetOption}
      listAName={c.p().listAName}
      listBName={c.p().listBName}
      extraOptions={c.p().extraOptions}
      coordinateInfo={c.p().coordinateInfo}
      contextStats={c.p().contextStats}
    />
  );
}

const kmlState = (c: FrameCtx) => {
  const [data, setData] = createSignal<F | null>(null);
  const [name, setName] = createSignal<string | null>(null);
  const [visible, setVisible] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  c.refs.kml = { setData, setName, setVisible, setLoading };
  return {
    kmlData: data,
    kmlFileName: name,
    kmlVisible: visible,
    kmlLoading: loading,
    setKmlVisible: (v: boolean) => {
      c.log(`setKmlVisible ${v}`);
      setVisible(v);
    },
    promptKmlUpload: () => c.log('promptKmlUpload'),
    clearKml: () => c.log('clearKml'),
    loadFromMyMapsUrl: (url: string) => {
      c.log(`loadFromMyMapsUrl ${url}`);
      return url.includes('fail') ? Promise.reject(new Error('the map is private')) : Promise.resolve();
    },
    isMyMapsUrl: (url: string) => url.includes('/maps/d/'),
  };
};

const filterState = (c: FrameCtx) => {
  const [data, setData] = createSignal<F | null>(null);
  const [name, setName] = createSignal<string | null>(null);
  const [visible, setVisible] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [active, setActive] = createSignal(false);
  c.refs.filter = { setData, setName, setVisible, setLoading, setActive };
  return {
    polygonFilterData: data,
    polygonFilterFileName: name,
    polygonFilterVisible: visible,
    setPolygonFilterVisible: (v: boolean) => {
      c.log(`setPolygonFilterVisible ${v}`);
      setVisible(v);
    },
    polygonFilterLoading: loading,
    polygonFilterActive: active,
    promptPolygonFilterUpload: () => c.log('promptPolygonFilterUpload'),
    clearPolygonFilter: () => c.log('clearPolygonFilter'),
  };
};
const area = { type: 'FeatureCollection', features: [] };

export const frameCases: FrameCase[] = [
  // ─── ContextMenu on its own ────────────────────────────────────────────────────────────────
  {
    id: 'ContextMenu: a place on the map, identified; the targets, a stat; every option; copying, in km then miles',
    props: {
      position: { x: 120, y: 80 },
      coordinate: PARIS,
      targets,
      coordinateInfo: (coord: F) => ({ label: 'Score', value: `${Math.round((coord.lat as number) * 10)}` }),
      contextStats: (_coord: F, point: F | null) => [
        { label: 'Rank', value: point ? 'a point' : '3', tone: 'good' },
        { label: 'Gap', value: '2 km', tone: 'warn' },
        { label: 'Plain', value: 'x' },
      ],
      showTargetOption: true,
      showPointOptions: true,
      showListOptions: true,
      showDatasetOption: true,
      listAName: 'Players A',
      extraOptions: [
        { label: 'Move point here', icon: '↦', action: () => undefined, divider: true, shortcut: 'P' },
        { label: 'Another action', icon: '★', action: () => undefined },
      ],
    },
    view: fullMenu,
    steps: [
      ['copy the coordinates', () => press('Copy coordinates')],
      ['1.5 s later', (c) => c.advance(1500)],
      ['copy the Google Maps URL', () => press('Copy Google Maps URL')],
      ['open it in Google Maps', () => press('Open in Google Maps')],
      ['measure from here', () => press('Measure distance')],
      ['a circle here', () => press('Draw radius circle')],
      ['the page’s own action', () => press('Move point here')],
      ['set as target', () => press('Set as target')],
      [
        'point A, point B',
        () => {
          press('Set as Point A');
          press('Set as Point B');
        },
      ],
      [
        'add to the lists and the dataset',
        () => {
          press('Add to Players A');
          press('Add to List B');
          press('Add to dataset');
        },
      ],
      ['in miles', (c) => c.settings.setUnit('miles')],
      ['another place: Brussels', (c) => c.set({ coordinate: BRUSSELS })],
    ],
  },
  {
    id: 'ContextMenu: on a target, at sea (no label); the map theme changes',
    props: { position: { x: 300, y: 300 }, coordinate: { lat: 0.5001, lng: -30.2501 }, targets: [{ coord: SEA, label: 'The sea target' }] },
    view: fullMenu,
    steps: [['the A and B colours change', (c) => c.settings.setMapTheme({ colorA: '#101010', colorB: '#202020' })]],
  },
  {
    id: 'ContextMenu: a point with metadata, links and rounds; ranked, renamed; ignore and filter',
    props: {
      position: { x: 40, y: 50 },
      coordinate: { lat: 48.86, lng: 2.3 },
      targets,
      clickedPoint: {
        coord: PARIS,
        point: {
          ...PARIS,
          description: 'Place 1',
          metadata: {
            count: 4,
            server: 'SERVER-A',
            channel: 'tpg-one',
            score: 120,
            submitted_at: '2030-03-01',
            'scored as': 'spot',
            zero: 0,
            empty: '',
            lat: 1,
            link: 'https://example.invalid/round/1',
            image_url: 'https://example.invalid/a.png',
            photo: 'https://example.invalid/b',
            some_field: 'value',
            camelCaseKey: 'v',
          },
          occurrences,
        },
        listType: 'A',
        isIgnored: false,
        rank: 2,
        customName: 'player-a',
        customColor: '#123456',
      },
      contextStats: (_coord: F, point: F | null) => (point ? [{ label: 'Distance', value: '3 km' }] : []),
    },
    view: fullMenu,
    steps: [
      ['view all the rounds', () => press('View all')],
      ['open the link', () => press('Open Link')],
      ['view the image', () => press('View image')],
      ['ignore the point', () => press('Ignore this point')],
      ['midpoints using it', () => press('Show midpoints using this')],
    ],
  },
  {
    id: 'ContextMenu: an ignored list B point, with its own location and an image for a name',
    props: {
      position: { x: 40, y: 50 },
      coordinate: BRUSSELS,
      listBName: 'Players B',
      clickedPoint: {
        coord: BRUSSELS,
        point: {
          ...BRUSSELS,
          description: 'https://example.invalid/pic.png',
          location: '🇧🇪 Belgium',
          metadata: { tracker: '50.84670,4.35250', 'tracker rounds': 'Game One S2 R4' },
        },
        listType: 'B',
        isIgnored: true,
      },
      showListOptions: true,
    },
    view: fullMenu,
    steps: [['include it again', () => press('Include this point')]],
  },
  {
    id: 'ContextMenu: a team midpoint; the TPG string with the default template; select it',
    props: {
      position: { x: 10, y: 10 },
      coordinate: midpoint,
      listAName: 'Players A',
      listBName: 'Players B',
      clickedMidpoint: {
        coord: midpoint,
        result: { pointA, pointB, midpoint, distanceAB: 231.4, distanceToTarget: 12.5 },
        rank: 0,
        team: { name: 'Team 1', color: '#abcdef', playerAName: 'player-a', playerBName: 'player-b' },
      },
    },
    view: fullMenu,
    steps: [
      ['copy the TPG string', () => press('Copy TPG string')],
      ['1.5 s later', (c) => c.advance(1500)],
      ['select it', () => press('Select this result')],
    ],
  },
  {
    id: 'ContextMenu: a midpoint without a team or a target; a template of its own, in miles',
    settings: {
      unit: 'miles',
      tpgCopyTemplate: '{{player1.name}} & {{player2.name}}: {{midpoint.coordinate}} {{midpoint.country}} {{midpoint.flag}} (~{{distance.miles}} mi)',
    },
    props: {
      position: { x: 10, y: 10 },
      coordinate: midpoint,
      clickedMidpoint: {
        coord: midpoint,
        result: {
          pointA: { lat: 45.764, lng: 4.8357 },
          pointB: { ...pointA, location: '🇫🇷 France' },
          midpoint: { ...midpoint, location: '🇫🇷 Somewhere' },
          distanceAB: 0.4,
        },
        rank: 4,
      },
    },
    view: fullMenu,
    steps: [['copy the TPG string', () => press('Copy TPG string')]],
  },
  {
    id: 'ContextMenu: reflections from A (far) and from B',
    props: {
      position: { x: 10, y: 10 },
      coordinate: LYON,
      clickedReflection: {
        coord: LYON,
        reflectionPoint: LYON,
        sourcePoint: { ...PARIS, description: 'Place 1' },
        sourceList: 'A',
        distanceFromSource: 392.2,
        isGood: false,
      },
      showDatasetOption: true,
    },
    view: fullMenu,
    steps: [
      [
        'from B, unnamed',
        (c) =>
          c.set({ clickedReflection: { coord: LYON, reflectionPoint: LYON, sourcePoint: BRUSSELS, sourceList: 'B', distanceFromSource: 0.75, isGood: true } }),
      ],
    ],
  },
  {
    id: 'ContextMenu: editor points, named and unnamed; edit and delete',
    props: {
      position: { x: 10, y: 10 },
      coordinate: PARIS,
      targets,
      listAName: 'My dataset',
      clickedEditorPoint: {
        coord: PARIS,
        point: { ...PARIS, description: 'Place 1', metadata: { image: 'https://example.invalid/c.jpg', note: 'hi', count: 2, server: 'SERVER-A' } },
        index: 3,
      },
    },
    view: fullMenu,
    steps: [
      ['edit', () => press('Edit name')],
      ['delete', () => press('Delete point')],
      [
        'an unnamed one with a location',
        (c) => c.set({ listAName: undefined, clickedEditorPoint: { coord: LYON, point: { ...LYON, location: '🇫🇷 France' }, index: 0 } }),
      ],
    ],
  },
  {
    id: 'ContextMenu: a Voronoi cell, with and without an owner name',
    props: {
      position: { x: 10, y: 10 },
      coordinate: LYON,
      targets,
      clickedVoronoiCell: { coord: LYON, clickedAt: LYON, ownerPoint: { ...PARIS, description: 'Place 1' }, ownerName: 'player-a', ownerColor: '#654321' },
    },
    view: fullMenu,
    steps: [['an anonymous owner', (c) => c.set({ clickedVoronoiCell: { coord: SEA, clickedAt: SEA, ownerPoint: { lat: 1.5, lng: -29.5 } } })]],
  },
  {
    id: 'ContextMenu: a page’s own clickable draws its own header',
    props: {
      position: { x: 10, y: 10 },
      coordinate: PARIS,
      clickedCustom: { coord: BRUSSELS, render: () => <p class="custom">The page’s block</p> },
    },
    view: fullMenu,
    steps: [['copy (it snaps to the clickable)', () => press('Copy coordinates')]],
  },
  {
    id: 'ContextMenu: Escape and an outside press close it, the press only after 100 ms',
    props: { position: { x: 10, y: 10 }, coordinate: SEA },
    view: (k, c) => (
      <>
        <button type="button" id="outside">
          elsewhere
        </button>
        {fullMenu(k, c)}
      </>
    ),
    steps: [
      ['press outside at once', () => mousedown($('#outside'))],
      ['100 ms later', (c) => c.advance(100)],
      ['press inside', () => mousedown(menu())],
      ['press outside', () => mousedown($('#outside'))],
      ['Escape', () => key(document.body, 'Escape')],
      ['another key', () => key(document.body, 'Enter')],
      ['closed by the page', (c) => c.set({ position: null })],
      ['Escape when closed', () => key(document.body, 'Escape')],
    ],
  },
  {
    id: 'ContextMenu on touch: armed only 350 ms after it opens',
    touch: true,
    props: { position: { x: 10, y: 10 }, coordinate: PARIS },
    view: fullMenu,
    steps: [
      ['349 ms', (c) => c.advance(349)],
      ['350 ms', (c) => c.advance(1)],
      ['moved: disarmed again', (c) => c.set({ position: { x: 20, y: 20 } })],
    ],
  },

  // ─── RoundsByServer, InfoPopup ─────────────────────────────────────────────────────────────
  {
    id: 'RoundsByServer: grouped, the official one first, limited, then all; one server without a header',
    props: { occurrences, limit: 2 },
    view: (k, c) => <k.RoundsByServer occurrences={c.p().occurrences} limit={c.p().limit} />,
    steps: [
      ['view all', () => press('View all')],
      ['no limit', (c) => c.set({ limit: undefined })],
      ['rounds from no server', (c) => c.set({ occurrences: occurrences.slice(3) })],
    ],
  },
  {
    id: 'InfoPopup: every type, a distance and lines of its own; copy; the Maps link; close',
    props: {
      data: { coordinate: PARIS, title: 'Place 1', type: 'target', distance: 12.25, description: 'A place', additionalInfo: [{ label: 'Rank', value: '1' }] },
      position: { x: 50, y: 60 },
    },
    view: (k, c) => <k.InfoPopup data={c.p().data} position={c.p().position} onClose={() => c.log('close')} />,
    steps: [
      ['copy', () => press('Copy')],
      ['close', () => click($('div.fixed button'))],
      ['a midpoint', (c) => c.set({ data: { coordinate: LYON, type: 'midpoint' } })],
      [
        'a reflection, in miles',
        (c) => {
          c.set({ data: { coordinate: LYON, type: 'reflection', distance: 0.5 } });
          c.settings.setUnit('miles');
        },
      ],
      ['a point', (c) => c.set({ data: { coordinate: SEA } })],
      ['far right', (c) => c.set({ position: { x: 5000, y: 5000 } })],
      ['no data', (c) => c.set({ data: null })],
    ],
  },

  // ─── MapDisplayOptions and the two layer options ───────────────────────────────────────────
  {
    id: 'MapDisplayOptions: layers, settings, sub-settings of every kind, the members',
    props: { checked: true, members: ['a', 'b'] },
    view: (k, c) => (
      <k.MapDisplayOptions
        title="Map layers"
        layers={[
          {
            id: 'points',
            label: 'Points',
            icon: k.LayerIcons.points,
            color: '#3355aa',
            checked: c.p().checked,
            onChange: (v: boolean) => {
              c.log(`points ${v}`);
              c.set({ checked: v });
            },
            description: 'Every dataset',
            subSettings: [
              {
                type: 'select',
                label: 'Style',
                value: 2,
                options: [
                  { label: 'One', value: 1 },
                  { label: 'Two', value: 2 },
                  { label: 'Word', value: 'word' },
                ],
                onChange: (v: unknown) => c.log(`style ${v}`),
              },
              { type: 'number', label: 'Size', value: 6, min: 1, max: 20, onChange: (v: unknown) => c.log(`size ${v}`) },
              { type: 'toggle', label: 'Borders', value: true, onChange: (v: unknown) => c.log(`borders ${v}`) },
              { type: 'button', label: 'Reset', value: '', onChange: () => c.log('reset') },
              { type: 'button', label: 'Remove', value: '', buttonLabel: 'Remove all', buttonVariant: 'danger', onChange: () => c.log('remove') },
            ],
            children: [
              { id: 'a', label: 'player-a', checked: c.p().members.includes('a'), color: '#aa0000' },
              { id: 'b', label: 'player-b', checked: c.p().members.includes('b') },
              { id: 'c', label: 'player-c', checked: c.p().members.includes('c'), color: '#00aa00' },
            ],
            onChildrenChange: (ids: string[]) => {
              c.log(`members ${ids.join(',')}`);
              c.set({ members: ids });
            },
          },
          { id: 'arcs', label: 'Arcs', color: '#884400', checked: false, onChange: (v: boolean) => c.log(`arcs ${v}`) },
          { id: 'voronoi', label: 'Voronoi', icon: k.LayerIcons.voronoi, checked: false, onChange: (v: boolean) => c.log(`voronoi ${v}`) },
        ]}
        settings={[
          {
            id: 'labels',
            label: 'Labels',
            checked: true,
            onChange: (v: boolean) => c.log(`labels ${v}`),
            description: 'Place names',
            subSettings: [{ type: 'toggle', label: 'Bold', value: false, onChange: (v: unknown) => c.log(`bold ${v}`) }],
          },
          { id: 'grid', label: 'Grid', checked: false, onChange: (v: boolean) => c.log(`grid ${v}`) },
        ]}
        customSettings={<p>custom</p>}
      />
    ),
    steps: [
      ['open', () => press('Layers')],
      ['the points off', () => click($('input[type=checkbox]'))],
      ['the points on again', () => click($('input[type=checkbox]'))],
      ['the points settings', () => click($('button[title="Layer settings"]'))],
      [
        'pick a style',
        () => {
          const s = $('select') as HTMLSelectElement;
          s.value = '1';
          s.dispatchEvent(new Event('change', { bubbles: true }));
          s.value = 'word';
          s.dispatchEvent(new Event('change', { bubbles: true }));
        },
      ],
      [
        'a size',
        () => {
          const i = $('input[type=number]') as HTMLInputElement;
          i.value = '9';
          i.dispatchEvent(new Event('change', { bubbles: true }));
          i.value = 'x';
          i.dispatchEvent(new Event('change', { bubbles: true }));
        },
      ],
      [
        'toggle the borders, the buttons',
        () => {
          press('Reset');
          press('Remove all');
          click(($$('button') as HTMLElement[]).find((b) => b.className.includes('w-8 h-5')) ?? null);
        },
      ],
      ['the members', () => click($('button[title="Show or hide each one"]'))],
      ['only player-c', () => click(($$('button') as HTMLElement[]).filter((b) => b.textContent?.trim() === 'only')[2])],
      ['all', () => press('All')],
      ['none', () => press('None')],
      ['one on', () => click(($$('input[type=checkbox]') as HTMLElement[])[2])],
      ['the label settings', () => click($('button[title="Setting options"]'))],
      ['bold', () => click(($$('button') as HTMLElement[]).find((b) => b.className.includes('w-8 h-5')) ?? null)],
      ['a setting on', () => click(($$('input[type=checkbox]') as HTMLElement[]).at(-1) ?? null)],
      ['close', () => press('Layers')],
    ],
  },
  {
    id: 'MapDisplayOptions: a distance sub-setting in km, then in miles',
    view: (k, c) => (
      <k.MapDisplayOptions
        layers={[
          {
            id: 'radius',
            label: 'Radius',
            icon: k.LayerIcons.radius,
            checked: true,
            onChange: () => undefined,
            subSettings: [
              { type: 'number', label: 'Radius', value: 25, min: 1, max: 500, isDistance: true, onChange: (v: unknown) => c.log(`radius ${v}`) },
              { type: 'number', label: 'No bounds', value: 3.25, isDistance: true, onChange: (v: unknown) => c.log(`free ${v}`) },
            ],
          },
        ]}
      />
    ),
    steps: [
      [
        'open the radius settings',
        () => {
          press('Layers');
          click($('button[title="Layer settings"]'));
        },
      ],
      [
        'type 40 km',
        () => {
          const i = $('input[type=number]') as HTMLInputElement;
          i.value = '40';
          i.dispatchEvent(new Event('change', { bubbles: true }));
        },
      ],
      ['in miles', (c) => c.settings.setUnit('miles')],
      [
        'type 40 miles',
        () => {
          const i = $('input[type=number]') as HTMLInputElement;
          i.value = '40';
          i.dispatchEvent(new Event('change', { bubbles: true }));
        },
      ],
    ],
  },
  ...[767, 768].map(
    (width): FrameCase => ({
      id: `MapDisplayOptions at ${width} px: where it sits and opens`,
      width,
      view: (k) => <k.MapDisplayOptions layers={[{ id: 'pins', label: 'Pins', icon: k.LayerIcons.pin, checked: true, onChange: () => undefined }]} />,
      steps: [['open', () => press('Layers')]],
    }),
  ),
  {
    id: 'MapDisplayOptions: nothing to show, then a click outside closes it and is swallowed',
    view: (k, c) => (
      <>
        <k.MapDisplayOptions />
        <k.MapDisplayOptions settings={[{ id: 's', label: 'Only a setting', checked: false, onChange: () => undefined }]} />
        <button type="button" id="outside" onClick={() => c.log('the click reached the page')}>
          elsewhere
        </button>
      </>
    ),
    steps: [
      ['open', () => press('Layers')],
      [
        'press and click outside',
        () => {
          mousedown($('#outside'));
          click($('#outside'));
        },
      ],
      [
        'a click outside while closed',
        () => {
          mousedown($('#outside'));
          click($('#outside'));
        },
      ],
    ],
  },
  {
    id: 'getKmlLayerOption: no file, loading, loaded; upload, My Maps (cancelled, not a My Maps URL, failing, loading), clear',
    prompts: [null, 'https://example.invalid/not-a-map', 'https://example.invalid/maps/d/fail', 'https://example.invalid/maps/d/view?mid=1'],
    view: (k, c) => {
      const kml = kmlState(c);
      return <k.MapDisplayOptions layers={[k.kmlOption(kml)]} />;
    },
    steps: [
      [
        'open the overlay settings',
        () => {
          press('Layers');
          click($('button[title="Layer settings"]'));
        },
      ],
      ['upload', () => press('Upload file')],
      ['My Maps, cancelled', () => press('Import URL')],
      ['My Maps, not a My Maps URL', () => press('Import URL')],
      ['My Maps, failing', () => press('Import URL')],
      ['My Maps, loading', () => press('Import URL')],
      ['loading', (c) => c.refs.kml.setLoading(true)],
      [
        'loaded, unnamed',
        (c) => {
          c.refs.kml.setLoading(false);
          c.refs.kml.setData(area);
        },
      ],
      ['named', (c) => c.refs.kml.setName('places.kml')],
      ['shown', () => click($('input[type=checkbox]'))],
      ['replace', () => press('Replace')],
      ['clear', () => press('Remove')],
    ],
  },
  {
    id: 'getPolygonFilterLayerOption: no filter, loading, loaded, active; upload, clear',
    view: (k, c) => {
      const filter = filterState(c);
      return <k.MapDisplayOptions layers={[k.polygonOption(filter)]} />;
    },
    steps: [
      [
        'open the filter settings',
        () => {
          press('Layers');
          click($('button[title="Layer settings"]'));
        },
      ],
      ['upload', () => press('Upload file')],
      ['loading', (c) => c.refs.filter.setLoading(true)],
      [
        'loaded',
        (c) => {
          c.refs.filter.setLoading(false);
          c.refs.filter.setData(area);
        },
      ],
      [
        'named and active',
        (c) => {
          c.refs.filter.setName('zone.kml');
          c.refs.filter.setActive(true);
        },
      ],
      ['shown', () => click($('input[type=checkbox]'))],
      ['clear', () => press('Remove')],
    ],
  },

  // ─── MapTools on a layer map ───────────────────────────────────────────────────────────────
  {
    id: 'MapTools: measuring: legs, the live leg and its readout, finish, clear',
    layerMap: true,
    props: { request: null },
    view: (k, c) => (
      <k.MapTools
        request={() => c.p().request}
        onActiveChange={(t: string | null) => c.log(`active ${t}`)}
        onReady={(api: unknown) => (c.refs.tools = api)}
        onLassoComplete={() => c.log('lasso')}
      />
    ),
    steps: [
      ['measure from Paris', (c) => c.set({ request: { tool: 'measure', coord: PARIS, id: 1 } })],
      ['the pointer moves', (c) => tools(c).handlePointer(LYON, 300, 200)],
      ['a click: a leg', (c) => tools(c).handleClick(LYON)],
      ['the pointer again', (c) => tools(c).handlePointer(BRUSSELS, 320, 180)],
      ['another leg', (c) => tools(c).handleClick(BRUSSELS)],
      [
        'a third, then the pointer',
        (c) => {
          tools(c).handleClick(PARIS);
          tools(c).handlePointer({ lat: 48.9, lng: 2.4 }, 330, 170);
        },
      ],
      ['the same request again does nothing', (c) => c.set({ request: { tool: 'measure', coord: PARIS, id: 1 } })],
      ['finish (right-click)', (c) => tools(c).finishOrCancel()],
      ['fold the panel', () => press('Map tools')],
      ['unfold it', () => press('Map tools')],
      ['clear', () => press('Clear measurement')],
    ],
  },
  {
    id: 'MapTools: circles: sized by the pointer, a typed radius, Enter, edited, removed, cleared; in miles',
    layerMap: true,
    props: { request: null },
    view: (k, c) => (
      <k.MapTools request={() => c.p().request} onActiveChange={(t: string | null) => c.log(`active ${t}`)} onReady={(api: unknown) => (c.refs.tools = api)} />
    ),
    steps: [
      ['a circle at Paris', (c) => c.set({ request: { tool: 'circle', coord: PARIS, id: 2 } })],
      ['sized by the pointer', (c) => tools(c).handlePointer(BRUSSELS, 300, 200)],
      ['placed by a click', (c) => tools(c).handleClick(BRUSSELS)],
      ['another at Lyon', (c) => c.set({ request: { tool: 'circle', coord: LYON, id: 3 } })],
      [
        'a typed radius, and Enter',
        () => {
          const input = $('input[placeholder]') as HTMLInputElement;
          input.dispatchEvent(new FocusEvent('focus'));
          typeInto(input, '12.5');
          key(input, 'Enter');
        },
      ],
      [
        'another at Lyon, typed: 1,000 km (the ring takes more segments)',
        (c) => {
          c.set({ request: { tool: 'circle', coord: LYON, id: 30 } });
          flush(); // the tool starts at the flush after the request, before the events below
          const input = $('input[placeholder]') as HTMLInputElement;
          typeInto(input, '1000');
          key(input, 'Enter');
        },
      ],
      [
        'a third, cancelled',
        (c) => {
          c.set({ request: { tool: 'circle', coord: SEA, id: 4 } });
          flush(); // the tool starts at the flush after the request, before the events below
          tools(c).handlePointer(SEA, 1, 1);
        },
      ],
      ['Escape', () => key(document.body, 'Escape')],
      ['in miles', (c) => c.settings.setUnit('miles')],
      ['the first circle: 30 miles', () => typeInto(($$('input[type=number]') as HTMLElement[])[0], '30')],
      [
        'a third, placed with the button at 0',
        (c) => {
          c.set({ request: { tool: 'circle', coord: SEA, id: 5 } });
          flush(); // the tool starts at the flush after the request, before the events below
          press('Place');
        },
      ],
      ['remove the second', () => click(($$('button[title="Remove circle"]') as HTMLElement[])[1])],
      [
        'one more',
        (c) => {
          c.set({ request: { tool: 'circle', coord: BRUSSELS, id: 6 } });
          flush(); // the tool starts at the flush after the request, before the events below
          tools(c).handlePointer(PARIS, 2, 2);
          tools(c).handleClick(PARIS);
        },
      ],
      ['clear all', () => press('Clear all circles')],
    ],
  },
  {
    id: 'MapTools: the lasso, including then excluding; too few points; Escape',
    layerMap: true,
    props: { request: null },
    view: (k, c) => (
      <k.MapTools
        request={() => c.p().request}
        onActiveChange={(t: string | null) => c.log(`active ${t}`)}
        onReady={(api: unknown) => (c.refs.tools = api)}
        onLassoComplete={(path: F[], tag: string) => c.log(`lasso ${tag} ${path.length}`)}
      />
    ),
    steps: [
      ['include', (c) => c.set({ request: { tool: 'lasso', tag: 'include', id: 6 } })],
      [
        'three points and the pointer',
        (c) => {
          tools(c).handleClick(PARIS);
          tools(c).handleClick(LYON);
          tools(c).handlePointer(BRUSSELS, 5, 5);
          tools(c).handleClick(BRUSSELS);
        },
      ],
      ['finish', (c) => tools(c).finishOrCancel()],
      [
        'exclude, two points',
        (c) => {
          c.set({ request: { tool: 'lasso', tag: 'exclude', id: 7 } });
          flush(); // the tool starts at the flush after the request, before the events below
          tools(c).handleClick(PARIS);
          tools(c).handleClick(SEA);
        },
      ],
      ['Escape: too few, dropped', () => key(document.body, 'Escape')],
    ],
  },
  {
    id: 'MapTools on touch: the hints, and Done and Cancel',
    touch: true,
    layerMap: true,
    props: { request: null },
    view: (k, c) => (
      <k.MapTools
        request={() => c.p().request}
        onActiveChange={(t: string | null) => c.log(`active ${t}`)}
        onReady={(api: unknown) => (c.refs.tools = api)}
        onLassoComplete={(_p: F[], tag: string) => c.log(`lasso ${tag}`)}
      />
    ),
    steps: [
      ['measure', (c) => c.set({ request: { tool: 'measure', coord: PARIS, id: 1 } })],
      ['done', () => press('Done')],
      ['a circle', (c) => c.set({ request: { tool: 'circle', coord: LYON, id: 2 } })],
      ['cancel', () => press('Cancel')],
      [
        'a lasso with three points',
        (c) => {
          c.set({ request: { tool: 'lasso', tag: 'include', id: 3 } });
          flush(); // the tool starts at the flush after the request, before the events below
          tools(c).handleClick(PARIS);
          tools(c).handleClick(LYON);
          tools(c).handleClick(BRUSSELS);
        },
      ],
      ['done', () => press('Done')],
    ],
  },

  // ─── <Map> ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'Map: the dark basemap on a desktop; loaded; labels, projection and the style menu, remembered',
    view: (k, c) => <k.Map onMapClick={(coord: F, pos: F) => c.log(`map click ${coord.lat},${coord.lng} ${pos.x},${pos.y}`)} />,
    steps: [
      ['the map loads', (c) => c.emit('load', 0, 0)],
      ['hide the labels', () => click($('button[title="Hide map labels"]'))],
      ['show them', () => click($('button[title="Show map labels"]'))],
      ['the globe', () => click($('button[title="Switch to Globe view"]'))],
      ['the style settles', (c) => c.emit('idle', 0, 0)],
      ['open the style menu', () => click($('button[title="Change map style"]'))],
      [
        'a click inside it keeps it open',
        async (c) => {
          await c.advance(1);
          click($('[data-style-menu] .text-\\[10px\\]'));
        },
      ],
      ['a click outside closes it', () => click(document.body)],
      [
        'open it again, pick OSM',
        async (c) => {
          click($('button[title="Change map style"]'));
          await c.advance(1);
          pickStyle('OSM Dark');
        },
      ],
      ['the style settles', (c) => c.emit('idle', 0, 0)],
      [
        'the same style again',
        async (c) => {
          click($('button[title="Change map style"]'));
          await c.advance(1);
          pickStyle('OSM Dark');
        },
      ],
      [
        'Mercator again, then Topo, Satellite, Hybrid, Streets, Light, OSM',
        async (c) => {
          click($('button[title="Switch to Mercator view"]'));
          await c.advance(1);
          for (const name of ['Topo', 'Satellite', 'Hybrid', 'Streets', 'Light']) {
            click($('button[title="Change map style"]'));
            await c.advance(1);
            pickStyle(name);
            await c.advance(1);
          }
          click($('button[title="Change map style"]'));
          await c.advance(1);
          pickStyle('OSM');
        },
      ],
      [
        'the style settles, labels hidden first',
        async (c) => {
          click($('button[title="Hide map labels"]'));
          c.emit('idle', 0, 0);
        },
      ],
      ['a click on the map', (c) => c.emit('click', 404, 200)],
      ['a click a layer took', (c) => c.emit('click', 404, 200, [], { originalEvent: { _layerHandled: true, clientX: 1, clientY: 2 } })],
    ],
  },
  {
    id: 'Map: the remembered globe, satellite and hidden labels; a shared view flies in on load',
    seed: { tpg_map_projection: 'globe', tpg_map_tile_style: 'satellite', tpg_map_labels: 'false', tpg_import_view: '{"lat":10.5,"lng":20.25,"zoom":6}' },
    view: (k) => <k.Map center={{ lat: 1, lng: 2 }} zoom={4} />,
    steps: [['the map loads', (c) => c.emit('load', 0, 0)]],
  },
  {
    id: 'Map: unknown stored choices are ignored; a broken shared view is dropped',
    seed: { tpg_map_projection: 'cylinder', tpg_map_tile_style: 'neon', tpg_import_view: '{broken' },
    view: (k) => <k.Map />,
    steps: [['the map loads', (c) => c.emit('load', 0, 0)]],
  },
  ...[767, 768].map(
    (width): FrameCase => ({
      id: `Map at ${width} px: the attribution control and the navigation control`,
      width,
      view: (k) => <k.Map />,
      steps: [
        ['a frame', (c) => c.advance(16)],
        [
          'the map loads, then idles',
          (c) => {
            c.emit('load', 0, 0);
            c.emit('idle', 0, 0);
          },
        ],
      ],
    }),
  ),
  {
    id: 'Map: an embed (no navigation control, no world copies, a zoom floor); the camera props; across the antimeridian and past the poles',
    props: { center: { lat: 10, lng: 20 }, zoom: 5 },
    view: (k, c) => (
      <k.Map
        class="embed"
        showNavigationControl={false}
        renderWorldCopies={false}
        minZoom={2}
        center={c.p().center}
        zoom={c.p().zoom}
        flyToBounds={c.p().bounds}
        flyToMaxZoom={c.p().maxZoom}
        flyToPadding={c.p().padding}
        flyTo={c.p().flyTo}
      >
        <p class="child">a child</p>
      </k.Map>
    ),
    steps: [
      ['the map loads', (c) => c.emit('load', 0, 0)],
      ['the same camera again', (c) => c.set({ center: { lat: 10, lng: 20 }, zoom: 5 })],
      ['a new camera', (c) => c.set({ center: { lat: 11, lng: 21 }, zoom: 6 })],
      ['fit two points', (c) => c.set({ bounds: [PARIS, LYON] })],
      ['the same bounds again', (c) => c.set({ bounds: [{ ...PARIS }, { ...LYON }] })],
      [
        'across the antimeridian, a padding and a cap',
        (c) =>
          c.set({
            bounds: [
              { lat: -10, lng: 175 },
              { lat: 20, lng: -170 },
            ],
            maxZoom: 14,
            padding: { top: 1, bottom: 2, left: 3, right: 4 },
          }),
      ],
      [
        'the other way round',
        (c) =>
          c.set({
            bounds: [
              { lat: 20, lng: -170 },
              { lat: -10, lng: 175 },
            ],
          }),
      ],
      [
        'past the poles',
        (c) =>
          c.set({
            bounds: [
              { lat: -95, lng: 0 },
              { lat: 120, lng: 10 },
            ],
          }),
      ],
      [
        'no bounds, then the same ones again',
        (c) => {
          c.set({ bounds: null });
          flush(); // two changes: in one flush the map would only see the bounds it has
          c.set({
            bounds: [
              { lat: -95, lng: 0 },
              { lat: 120, lng: 10 },
            ],
          });
        },
      ],
      ['fly to a point', (c) => c.set({ flyTo: { center: LYON, zoom: 9 } })],
      ['the same again', (c) => c.set({ flyTo: { center: { ...LYON }, zoom: 9 } })],
      [
        'no target, then it again',
        (c) => {
          c.set({ flyTo: null });
          flush(); // two changes, as above
          c.set({ flyTo: { center: LYON, zoom: 9 } });
        },
      ],
    ],
  },
  {
    id: 'Map: a right-click opens the menu where it was; a drag closes it; tools from the menu; a lasso from drawRequest',
    props: { draw: null },
    view: (k, c) => (
      <k.Map
        targets={[{ coord: BRUSSELS, label: 'Target 2' }]}
        onContextMenuClose={() => c.log('menu closed')}
        onMapClick={(coord: F) => c.log(`map click ${coord.lat},${coord.lng}`)}
        onSetTarget={(coord: F) => c.log(`set target ${coord.lat},${coord.lng}`)}
        showTargetOption
        drawRequest={() => c.p().draw}
        onLassoComplete={(path: F[], tag: string) => c.log(`lasso ${tag} ${path.length}`)}
        contextMenuExtraOptions={[{ label: 'Move point here', icon: '↦', action: (coord: F) => c.log(`move ${coord.lat},${coord.lng}`) }]}
        coordinateInfo={() => ({ label: 'Score', value: '7' })}
      />
    ),
    steps: [
      ['the map loads', (c) => c.emit('load', 0, 0)],
      ['a right-click', (c) => c.emit('contextmenu', 404, 200)],
      ['a left click doesn’t open it on a desktop', (c) => c.emit('click', 410, 210)],
      ['the map moves: it closes', (c) => c.emit('movestart', 0, 0)],
      ['a move when closed', (c) => c.emit('movestart', 0, 0)],
      [
        'a right-click, then “Set as target”',
        (c) => {
          c.emit('contextmenu', 410, 190);
          press('Set as target');
        },
      ],
      [
        'a right-click, then the page’s own action',
        (c) => {
          c.emit('contextmenu', 412, 188);
          press('Move point here');
        },
      ],
      [
        'measure from the menu',
        (c) => {
          c.emit('contextmenu', 404, 200);
          press('Measure distance');
        },
      ],
      [
        'the pointer, then a click: a leg',
        (c) => {
          c.emit('mousemove', 420, 180);
          c.emit('click', 420, 180);
        },
      ],
      ['a right-click finishes', (c) => c.emit('contextmenu', 420, 180)],
      [
        'a circle from the menu',
        (c) => {
          c.emit('contextmenu', 404, 200);
          press('Draw radius circle');
        },
      ],
      [
        'sized, then placed',
        (c) => {
          c.emit('mousemove', 406, 196);
          c.emit('click', 406, 196);
        },
      ],
      ['the page asks for a lasso', (c) => c.set({ draw: { tag: 'include', id: 1 } })],
      [
        'three clicks, a right-click',
        (c) => {
          c.emit('click', 400, 300);
          c.emit('click', 420, 300);
          c.emit('click', 410, 280);
          c.emit('contextmenu', 410, 280);
        },
      ],
      ['the same request again does nothing', (c) => c.set({ draw: { tag: 'include', id: 1 } })],
      ['the map goes away', () => undefined],
    ],
  },
  {
    id: 'Map on touch: a tap opens the menu; a long-press too, with a buzz; a move cancels it; the click after it is swallowed',
    touch: true,
    view: (k, c) => <k.Map onMapClick={(coord: F) => c.log(`map click ${coord.lat},${coord.lng}`)} />,
    steps: [
      ['the map loads', (c) => c.emit('load', 0, 0)],
      ['a tap', (c) => c.emit('click', 404, 200)],
      ['the map moves', (c) => c.emit('movestart', 0, 0)],
      [
        'a long-press',
        async (c) => {
          c.gl().canvasEvent('touchstart', { touches: [{ clientX: 300, clientY: 220 }] });
          await c.advance(500);
        },
      ],
      ['the finger lifts', (c) => c.gl().canvasEvent('touchend', {})],
      ['the click after it', (c) => c.gl().canvasEvent('click', { stopPropagation: () => c.log('click stopped') })],
      ['another click goes through', (c) => c.gl().canvasEvent('click', { stopPropagation: () => c.log('click stopped') })],
      [
        'a press that moves',
        async (c) => {
          c.emit('movestart', 0, 0);
          c.gl().canvasEvent('touchstart', { touches: [{ clientX: 300, clientY: 220 }] });
          c.gl().canvasEvent('touchmove', { touches: [{ clientX: 305, clientY: 221 }] });
          c.gl().canvasEvent('touchmove', { touches: [{ clientX: 320, clientY: 221 }] });
          await c.advance(600);
          c.gl().canvasEvent('touchend', {});
        },
      ],
      [
        'two fingers',
        async (c) => {
          c.gl().canvasEvent('touchstart', {
            touches: [
              { clientX: 1, clientY: 1 },
              { clientX: 2, clientY: 2 },
            ],
          });
          await c.advance(600);
        },
      ],
    ],
  },

  // ─── The timing boundaries, and a draft in miles ──────────────────────────────────────────
  // A step 1 ms before each threshold and one at it, so a shorter timeout fails as a longer one
  // does. Appended last: the harness moves the clock on per case, so the earlier recordings stay as
  // they were.
  {
    id: 'ContextMenu: “Copied!” for 1,500 ms: still there at 1,499, gone at 1,500',
    props: { position: { x: 10, y: 10 }, coordinate: PARIS },
    view: fullMenu,
    steps: [
      ['copy the coordinates', () => press('Copy coordinates')],
      ['1,499 ms later', (c) => c.advance(1499)],
      ['1 ms more', (c) => c.advance(1)],
    ],
  },
  {
    id: 'ContextMenu: an outside press 99 ms after it opens does nothing; at 100 ms it closes it',
    props: { position: { x: 10, y: 10 }, coordinate: SEA },
    view: (k, c) => (
      <>
        <button type="button" id="outside">
          elsewhere
        </button>
        {fullMenu(k, c)}
      </>
    ),
    steps: [
      ['99 ms later', (c) => c.advance(99)],
      ['press outside', () => mousedown($('#outside'))],
      ['1 ms more', (c) => c.advance(1)],
      ['press outside again', () => mousedown($('#outside'))],
    ],
  },
  {
    id: 'Map on touch: a press held 499 ms opens nothing; at 500 ms the menu, with a buzz',
    touch: true,
    view: (k, c) => <k.Map onMapClick={(coord: F) => c.log(`map click ${coord.lat},${coord.lng}`)} />,
    steps: [
      ['the map loads', (c) => c.emit('load', 0, 0)],
      [
        'a press, held 499 ms',
        async (c) => {
          c.gl().canvasEvent('touchstart', { touches: [{ clientX: 300, clientY: 220 }] });
          await c.advance(499);
        },
      ],
      ['1 ms more', (c) => c.advance(1)],
      ['the finger lifts', (c) => c.gl().canvasEvent('touchend', {})],
    ],
  },
  {
    id: 'MapTools: a circle’s draft in miles: the unit and placeholder, the pointer’s radius, a typed one, placed',
    layerMap: true,
    settings: { unit: 'miles' },
    props: { request: null },
    view: (k, c) => (
      <k.MapTools request={() => c.p().request} onActiveChange={(t: string | null) => c.log(`active ${t}`)} onReady={(api: unknown) => (c.refs.tools = api)} />
    ),
    steps: [
      ['a circle at Paris: the empty draft', (c) => c.set({ request: { tool: 'circle', coord: PARIS, id: 1 } })],
      ['sized by the pointer', (c) => tools(c).handlePointer(BRUSSELS, 300, 200)],
      ['what the radius field reads', (c) => c.note(`radius field: ${($('input[placeholder]') as HTMLInputElement).value}`)],
      ['a typed radius: 10 miles', () => typeInto($('input[placeholder]'), '10')],
      ['what it reads now', (c) => c.note(`radius field: ${($('input[placeholder]') as HTMLInputElement).value}`)],
      ['Enter: placed', () => key($('input[placeholder]'), 'Enter')],
    ],
  },
];

/** A Hit, for cases that need layer hits (exported for the touch cases' use). */
export { hit };
