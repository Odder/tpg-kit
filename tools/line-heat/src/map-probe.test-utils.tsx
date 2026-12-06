// What Line Heat hands its map, written into the DOM: the stand-in for the map, its context and the
// arc layer in the equivalence cases (as tools/verify's probe is). The equivalence test puts it in for
// @tpg-kit/map's. The map itself is @tpg-kit/map's, with goldens of its own in ui/map.
//
// - Map: its props as JSON (every getter read, so the attribute follows it), and what its right-click
//   menu would show (`contextStats`) at three places, as JSON too.
// - useMapContext: the world's fake map, ready (line-heat.world.test-utils.ts), which logs what the
//   page's heat layer (HeatGridLayer, the page's own file, as it is) and its cursor probe do to it.
// - BatchedArcLayer: its props as JSON (the arcs' count and a digest stand for the arcs).
// - createLayerPlace: @tpg-kit/map/mock's stand-in, for the heat layer's place among the layers: it adds the
//   layer under the labels the layer names, as the layer did itself, and asks the world's map nothing else.
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { omit } from 'solid-js';
import { world } from './line-heat.world.test-utils';

export { createLayerPlace } from '@tpg-kit/map/mock';

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const json = (props: object) => JSON.stringify(props);

/** Where the probe asks for the right-click menu's lines: inside the canned grid, at its edge, and outside it. */
const PLACES = [
  { lat: 47, lng: 10 },
  { lat: 34.5, lng: -9.5 },
  { lat: -20, lng: 120 },
];

export function Map(props: { children?: JSX.Element; contextStats?: (c: { lat: number; lng: number }) => unknown; [prop: string]: unknown }) {
  const rest = omit(props, 'children', 'contextStats');
  return (
    <div data-probe="Map" data-props={json(rest)} data-context-stats={json(PLACES.map((c) => props.contextStats?.(c) ?? null))}>
      {props.children}
    </div>
  );
}

export function useMapContext() {
  const m = world().map;
  return { map: () => m, isReady: () => true };
}

export function BatchedArcLayer(props: { arcs: unknown[]; [prop: string]: unknown }) {
  const rest = omit(props, 'arcs');
  return <div data-probe="BatchedArcLayer" data-props={json(rest)} data-arcs={`${props.arcs.length} ${digest(props.arcs)}`} />;
}
