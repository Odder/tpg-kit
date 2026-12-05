import { createMemo, createSignal, Show } from 'solid-js';
import { Map as MapCanvas, type ClickedPoint, type TargetLabel } from '@tpg-kit/map';
import { BatchedCircleLayer, type CircleGroup } from '@tpg-kit/map';
import { MarkerLayer } from '@tpg-kit/map';
import { ArcLayer } from '@tpg-kit/map';
import { formatPoints } from '@tpg-kit/board';
import type { Coordinate, Point } from '@tpg-kit/geo';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

export interface MapField {
  coord: Coordinate;
  place: number;
  pending?: boolean;
  /** Explicit pin color (e.g. per-game on a profile); else derived from place. */
  color?: string;
  /** Who submitted this guess — shown when you right-click the pin. */
  name?: string;
  points?: number;
  distanceKm?: number;
}

interface GamesMapProps {
  target: Coordinate | null;
  field?: MapField[];
  /** Draw great-circle arcs from the top-N submissions to the target. */
  arcsForTop?: number;
  class?: string;
}

const PLACE_COLORS: Record<number, string> = {
  1: '#fcd34d', // gold
  2: '#cbd5e1', // silver
  3: '#d8a373', // bronze
};
const FIELD_COLOR = THEMES[DEFAULT_THEME]['accent-blue']; // accent blue
const PENDING_COLOR = THEMES[DEFAULT_THEME]['accent-orange']; // accent orange
const colorFor = (f: MapField) => f.color ?? (f.pending ? PENDING_COLOR : (PLACE_COLORS[f.place] ?? FIELD_COLOR));

/**
 * A read-only spectator map for a round: red target marker, submissions as
 * colored circles (podium colors for the top 3), optional arcs to the target.
 * Right-clicking a pin opens the standard map context menu showing who it is.
 */
export function GamesMap(props: GamesMapProps) {
  // Right-clicked submission, surfaced through the Map's shared context menu.
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);

  // coord key → field entry, to resolve a clicked pin back to its submitter.
  const byCoord = createMemo(() => {
    const m = new Map<string, MapField>();
    for (const f of props.field ?? []) m.set(`${f.coord.lat.toFixed(5)},${f.coord.lng.toFixed(5)}`, f);
    return m;
  });

  function onPinContextMenu(point: Point) {
    const f = byCoord().get(`${point.lat.toFixed(5)},${point.lng.toFixed(5)}`);
    if (!f) return;
    const metadata: Record<string, string | number> = {};
    if (f.pending) metadata.status = 'Pending (not scored)';
    else {
      if (f.place > 0) metadata.place = `#${f.place}`;
      if (f.points !== undefined) metadata.points = formatPoints(f.points);
    }
    if (f.distanceKm !== undefined) metadata.distance = `${Math.round(f.distanceKm).toLocaleString()} km`;
    setClickedPoint({
      coord: f.coord,
      point: { lat: f.coord.lat, lng: f.coord.lng, metadata },
      listType: 'A',
      isIgnored: false,
      customName: f.name ?? 'Submission',
      customColor: colorFor(f),
    });
  }

  const targets = createMemo<TargetLabel[]>(() => (props.target ? [{ coord: props.target, label: 'Target' }] : []));

  const groups = createMemo<CircleGroup[]>(() => {
    const field = props.field ?? [];
    if (field.length === 0) return [];
    const byColor = new Map<string, MapField[]>();
    for (const f of field) {
      const color = colorFor(f);
      const list = byColor.get(color) ?? [];
      list.push(f);
      byColor.set(color, list);
    }
    return [...byColor.entries()].map(([color, items]) => ({
      id: `games-field-${color}`,
      color,
      points: items.map((i) => ({ lat: i.coord.lat, lng: i.coord.lng })),
    }));
  });

  const bounds = createMemo<[Coordinate, Coordinate] | null>(() => {
    const pts: Coordinate[] = [...(props.field ?? []).map((f) => f.coord)];
    if (props.target) pts.push(props.target);
    if (pts.length === 0) return null;
    let minLat = Infinity,
      minLng = Infinity,
      maxLat = -Infinity,
      maxLng = -Infinity;
    for (const p of pts) {
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
      minLng = Math.min(minLng, p.lng);
      maxLng = Math.max(maxLng, p.lng);
    }
    return [
      { lat: minLat, lng: minLng },
      { lat: maxLat, lng: maxLng },
    ];
  });

  const arcs = createMemo(() => {
    const n = props.arcsForTop ?? 0;
    if (!n || !props.target) return [];
    return (props.field ?? [])
      .filter((f) => !f.pending)
      .slice()
      .sort((a, b) => a.place - b.place)
      .slice(0, n);
  });

  return (
    <div class={props.class ?? 'w-full h-full'}>
      <MapCanvas
        center={props.target ?? { lat: 20, lng: 0 }}
        zoom={2}
        flyToBounds={bounds()}
        flyToMaxZoom={6}
        showNavigationControl={false}
        renderWorldCopies={false}
        minZoom={0.5}
        targets={targets()}
        clickedPoint={clickedPoint()}
        onContextMenuClose={() => setClickedPoint(null)}
      >
        <Show when={props.field && props.field.length > 0}>
          <BatchedCircleLayer id="games-field" groups={groups()} minPixelRadius={5} opacity={0.92} onContextMenu={(point) => onPinContextMenu(point)} />
        </Show>
        {/* Under a <Show> like its neighbours, so the arcs are made in their turn, after the field's
            layer and before the target's: the map stacks its layers in the order they're added. */}
        <Show when={arcs().length > 0}>
          {arcs().map((f) => (
            <ArcLayer
              id={`games-arc-${f.place}-${f.coord.lat.toFixed(3)}`}
              start={f.coord}
              end={props.target!}
              color={PLACE_COLORS[f.place] ?? FIELD_COLOR}
              width={1.5}
              opacity={0.5}
            />
          ))}
        </Show>
        <Show when={props.target}>
          <MarkerLayer id="games-target" points={[props.target!]} color={THEMES[DEFAULT_THEME]['accent-red']} size={8} />
        </Show>
      </MapCanvas>
    </div>
  );
}
