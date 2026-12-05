// What the Round page hands its map and its target card, written into the DOM (the classic Closest's
// probes, tools/proximity/src/closest.probes.test-utils.tsx, are the pattern): stand-ins for the map, its
// layer menu and the layers HostMap draws, and for TargetCard. round.equivalence.test.tsx puts them in for
// @tpg-kit/map's and @tpg-kit/widgets'.
// The real map, layers and card have goldens of their own (ui/map, ui/widgets); here what matters
// is what the host's pages draw and hand over, and what they do when the map or the card calls back.
//
// Each probe writes its props as JSON (`data-props`), every getter read so the attribute follows it, and
// the names of the functions it was given (`data-fns`). A list of more than eight is its length, its
// first and a digest; a GeoJSON collection its feature count and a digest. Buttons call back what a
// person would: a click on the map, "Set target here", a target typed or picked on the map.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { For, splitProps } from 'solid-js';

// biome-ignore lint/suspicious/noExplicitAny: the probes take the props the pages pass
type Props = Record<string, any>;

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** A prop's value as the probe writes it down. */
function show(v: unknown): unknown {
  if (Array.isArray(v)) return v.length > 8 ? { n: v.length, first: show(v[0]), digest: digest(v) } : v.map(show);
  if (typeof v === 'function') return undefined;
  if (typeof Node !== 'undefined' && v instanceof Node) return '[node]';
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.type === 'FeatureCollection' && Array.isArray(o.features)) return { features: o.features.length, digest: digest(o) };
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) out[k] = show(o[k]);
    return out;
  }
  return v;
}
const json = (props: Props, omit: string[] = []) => {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(props)) if (!omit.includes(k) && typeof props[k] !== 'function') out[k] = show(props[k]);
  return JSON.stringify(out);
};
const fns = (props: Props) =>
  Object.keys(props)
    .filter((k) => typeof props[k] === 'function')
    .sort()
    .join(' ');

/** Where the map probe's clicks land: a spot north of the equator (land, by the cases' coastline). */
export const MAP_CLICK = { lat: 41.5, lng: 12.25 };

// ── the map ──

/** Stand-ins for the layer menu's icons: the page passes them through, so a word each will do. */
export const LayerIcons = new Proxy({} as Record<string, string>, { get: (_, k) => `icon:${String(k)}` });

export function Map(props: Props) {
  const [own, rest] = splitProps(props, ['children']);
  return (
    <div data-probe="Map" data-props={json(rest)} data-fns={fns(rest)}>
      <button type="button" onClick={() => rest.onMapClick?.(MAP_CLICK)}>
        map: click
      </button>
      <button type="button" onClick={() => rest.onSetTarget?.(MAP_CLICK)}>
        map: set the target here
      </button>
      <button type="button" onClick={() => rest.onContextMenuClose?.()}>
        map: close the menu
      </button>
      {own.children}
    </div>
  );
}

export function MapDisplayOptions(props: Props) {
  return (
    <div data-probe="MapDisplayOptions">
      <For each={props.layers as Props[]}>
        {(l) => (
          <button type="button" data-probe-layer={l.id} data-props={json(l)} onClick={() => l.onChange(!l.checked)}>
            {`layer ${l.id}`}
          </button>
        )}
      </For>
    </div>
  );
}

/** A layer: its props written down. */
function layer(name: string) {
  return (props: Props): JSX.Element => <div data-probe={name} data-props={json(props)} data-fns={fns(props)} />;
}

export const MarkerLayer = layer('MarkerLayer');
export const ArcLayer = layer('ArcLayer');
export const BatchedArcLayer = layer('BatchedArcLayer');
export const BatchedCircleLayer = layer('BatchedCircleLayer');
export const BatchedMarkerLayer = layer('BatchedMarkerLayer');
export const GeoJsonAreaLayer = layer('GeoJsonAreaLayer');
export const PenaltyFillLayer = layer('PenaltyFillLayer');

// ── the target card ──

export function TargetCard(props: Props) {
  let input!: HTMLInputElement;
  const values = () =>
    JSON.stringify(
      show({
        title: props.title,
        storageKey: props.storageKey,
        targets: props.targets,
        activePickTargetId: props.activePickTargetId,
        activePickField: props.activePickField,
        showModeSelector: props.showModeSelector,
        targetMode: props.targetMode?.(),
        circleRadius: props.circleRadius?.(),
      }),
    );
  const id = (i: number) => props.targets[i]?.id;
  return (
    <div data-probe="TargetCard" data-props={values()} data-fns={fns(props)}>
      <input data-probe="target-input" ref={input} />
      <button type="button" onClick={() => props.onUpdateTarget(id(0), input.value)}>
        target: type #1
      </button>
      <button type="button" onClick={() => props.onAddTarget()}>
        target: add
      </button>
      <button type="button" onClick={() => props.onRemoveTarget(id(props.targets.length - 1))}>
        target: remove the last
      </button>
      <button type="button" onClick={() => props.onPickTarget(id(0), 'coord')}>
        target: pick #1 on the map
      </button>
      <button type="button" onClick={() => props.onCancelPick()}>
        target: cancel the pick
      </button>
      <button type="button" onClick={() => props.onTargetModeChange('circle')}>
        target: circle
      </button>
      <button type="button" onClick={() => props.onCircleRadiusChange(250)}>
        target: radius 250
      </button>
      <button
        type="button"
        onClick={() =>
          props.onBulkImport([
            { input: '1, 1', lineEndInput: '' },
            { input: '2, 2', lineEndInput: '' },
          ])
        }
      >
        target: bulk import two
      </button>
    </div>
  );
}
