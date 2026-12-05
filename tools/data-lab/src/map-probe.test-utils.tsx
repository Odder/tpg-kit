// What the Data Lab hands its map, written into the DOM: the stand-in for the map, its layer menu and
// its three layers in the equivalence cases (as tools/verify's probe is). The equivalence test puts it
// in for @tpg-kit/map's. The map itself is @tpg-kit/map's, with goldens of its own in ui/map; here
// what matters is what the page draws: the targets by continent, the order arcs, the tint, the layer
// menu's choices, and what the page does when a target is clicked.
//
// Each prop but the children goes in as JSON, every getter read so the attribute follows it. Two
// props are too big to write down: a tint layer's GeoJSON (the continent's countries) is its feature
// count and a digest, and the circle groups' points their count, the first and a digest. The layer
// menu is a button per layer (clicking it toggles that layer, as the menu's switch does), and each
// circle group a button per point (clicking it is a click on that target).
import { createHash } from 'node:crypto';
import type { JSX } from '@solidjs/web';
import { For, splitProps } from 'solid-js';

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const json = (props: object) => JSON.stringify(props);

/** Stand-ins for the layer menu's icons: the page passes them through, so a word each will do. */
export const LayerIcons = { points: 'icon:points', paths: 'icon:paths', voronoi: 'icon:voronoi', heatmap: 'icon:heatmap' };

export function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['children']);
  return (
    <div data-probe="Map" data-props={json(rest)}>
      {own.children}
    </div>
  );
}

interface LayerOption {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  [k: string]: unknown;
}

export function MapDisplayOptions(props: { layers: LayerOption[]; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['layers']);
  return (
    <div data-probe="MapDisplayOptions" data-props={json(rest)}>
      <For each={own.layers}>
        {(l) => (
          <button type="button" data-probe-layer={l.id} data-props={json({ ...l, onChange: undefined })} onClick={() => l.onChange(!l.checked)}>
            {l.label}
          </button>
        )}
      </For>
    </div>
  );
}

export function GeoJsonAreaLayer(props: { data: { features: unknown[] }; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['data']);
  return <div data-probe="GeoJsonAreaLayer" data-props={json(rest)} data-features={`${own.data.features.length} ${digest(own.data)}`} />;
}

export function BatchedArcLayer(props: Record<string, unknown>) {
  return <div data-probe="BatchedArcLayer" data-props={json(props)} />;
}

interface Group {
  id: string;
  points: { lat: number; lng: number; description?: string }[];
  [k: string]: unknown;
}

export function BatchedCircleLayer(props: { groups: Group[]; onClick?: (p: Group['points'][number]) => void; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['groups', 'onClick']);
  return (
    <div data-probe="BatchedCircleLayer" data-props={json(rest)}>
      <For each={own.groups}>
        {(g) => (
          <div data-probe-group={g.id} data-props={json({ ...g, points: undefined })} data-points={`${g.points.length} ${digest(g.points)}`}>
            <For each={g.points}>
              {(p) => (
                <button type="button" data-probe-point={p.description ?? ''} onClick={() => own.onClick?.(p)}>
                  {`${p.lat},${p.lng}`}
                </button>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}
