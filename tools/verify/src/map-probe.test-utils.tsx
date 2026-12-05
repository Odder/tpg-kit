// What the verify page hands its map, written into the DOM: the stand-in for the map and its two
// layers in the equivalence cases. verify.equivalence.test.tsx puts it in for @tpg-kit/map's three.
// The map itself is @tpg-kit/map's, with goldens of its own in ui/map (its frame and layers goldens);
// here what matters is what the page draws: the targets' markers and arcs, their colours, where the
// map flies, and nothing else.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';

/** Every prop but the children, as JSON (each getter read, so the attribute follows it). */
const json = (props: object) => JSON.stringify(props);

export function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['children']);
  return (
    <div data-probe="Map" data-props={json(rest)}>
      {own.children}
    </div>
  );
}

export function BatchedMarkerLayer(props: Record<string, unknown>) {
  return <div data-probe="BatchedMarkerLayer" data-props={json(props)} />;
}

export function BatchedArcLayer(props: Record<string, unknown>) {
  return <div data-probe="BatchedArcLayer" data-props={json(props)} />;
}
