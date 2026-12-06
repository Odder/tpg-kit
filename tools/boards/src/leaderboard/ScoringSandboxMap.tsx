// The Scoring sandbox's map: the round's target (point, line or ring), one
// draggable pin per example submission, and a line from each pin to where its
// distance is measured. Clicking the map adds a submission there.

import { createMemo, For, Show } from 'solid-js';
import { Map as MapView } from '@tpg-kit/map';
import { DraggableMarker } from '@tpg-kit/map';
import { MarkerLayer } from '@tpg-kit/map';
import { BatchedArcLayer, type ArcDefinition } from '@tpg-kit/map';
import type { TargetLabel } from '@tpg-kit/map';
import { getDestination, getDistanceToTargets } from '@tpg-kit/geo';
import { fieldFrame, type MapFrame } from '@tpg-kit/geo';
import type { SandboxRound } from '@tpg-kit/board';
import type { Coordinate } from '@tpg-kit/geo';

const TARGET_COLOR = '#ef4444';

export interface SandboxPin {
  id: string;
  name: string;
  coord: Coordinate;
  color: string;
}

function ringArcs(center: Coordinate, radiusKm: number): ArcDefinition[] {
  const arcs: ArcDefinition[] = [];
  const steps = 72;
  for (let i = 0; i < steps; i++) {
    const b1 = (i / steps) * 360;
    const b2 = ((i + 1) / steps) * 360;
    arcs.push({ start: getDestination(center, radiusKm, b1), end: getDestination(center, radiusKm, b2), color: TARGET_COLOR, opacity: 0.6 });
  }
  return arcs;
}

export function ScoringSandboxMap(props: {
  round: SandboxRound;
  pins: SandboxPin[];
  /** Changes when the sandbox is re-seeded — the map re-frames only then. */
  fitKey: number;
  onMove: (id: string, coord: Coordinate) => void;
  onAdd: (coord: Coordinate) => void;
}) {
  const radius = () => props.round.targets.find((t) => t.radius != null)?.radius;
  const targetsFor = () => props.round.targets.map((t) => ({ coord: t.coord, lineEnd: t.lineEnd ?? null }));

  const geo = createMemo(() => {
    const lines: ArcDefinition[] = [];
    const rings: ArcDefinition[] = [];
    const caps: Coordinate[] = [];
    for (const t of props.round.targets) {
      if (props.round.targetMode === 'line' && t.lineEnd) lines.push({ start: t.coord, end: t.lineEnd, color: TARGET_COLOR, opacity: 0.9 });
      else if (props.round.targetMode === 'circle' && (t.radius ?? 0) > 0) rings.push(...ringArcs(t.coord, t.radius!));
      else caps.push(t.coord);
    }
    return { lines, rings, caps };
  });

  const arcs = createMemo<ArcDefinition[]>(() =>
    props.pins.map((p) => {
      const res = getDistanceToTargets(p.coord, targetsFor(), props.round.targetMode, radius());
      return { start: p.coord, end: res.nearestPoint, color: p.color, opacity: 0.6 };
    }),
  );

  const menuTargets = createMemo<TargetLabel[]>(() =>
    props.round.targets.map((t, i) => ({
      coord: t.coord,
      label: props.round.targets.length > 1 ? `Target #${i + 1}` : 'target',
      lineEnd: t.lineEnd ?? null,
      mode: props.round.targetMode,
      circleRadius: t.radius,
    })),
  );

  // Frame the target and the core of the field when the sandbox is (re)seeded —
  // never while someone is dragging pins about: the frame made for a key is
  // kept until the key changes. Same framing as the Map tab.
  const framed = createMemo<{ key: number; frame: MapFrame | null }>((was) => {
    if (was && was.key === props.fitKey) return was;
    const anchors: Coordinate[] = [];
    for (const t of props.round.targets) {
      anchors.push(t.coord);
      if (t.lineEnd) anchors.push(t.lineEnd);
      if (t.radius) for (const b of [0, 90, 180, 270]) anchors.push(getDestination(t.coord, t.radius, b));
    }
    const field = props.pins.map((p) => ({
      coord: p.coord,
      distanceKm: getDistanceToTargets(p.coord, targetsFor(), props.round.targetMode, radius()).distance,
    }));
    return { key: props.fitKey, frame: fieldFrame(anchors, field) };
  });
  const frame = () => framed().frame;

  return (
    <MapView
      flyToBounds={frame()?.bounds ?? null}
      flyTo={frame()?.flyTo ?? null}
      flyToMaxZoom={8}
      showNavigationControl={false}
      targets={menuTargets()}
      onMapClick={(coord) => props.onAdd(coord)}
    >
      <Show when={arcs().length > 0}>
        <BatchedArcLayer id="sc-arcs" arcs={arcs()} width={2} resolution={36} />
      </Show>
      <Show when={geo().lines.length > 0}>
        <BatchedArcLayer id="sc-target-lines" arcs={geo().lines} width={2.5} resolution={96} adaptive />
      </Show>
      <Show when={geo().rings.length > 0}>
        <BatchedArcLayer id="sc-target-rings" arcs={geo().rings} width={2} resolution={8} />
      </Show>
      <Show when={geo().caps.length > 0}>
        <MarkerLayer id="sc-targets" points={geo().caps} color={TARGET_COLOR} size={7} strokeWidth={2} />
      </Show>
      {/* By position, not identity: pins come in entry order, so a marker stays
          put while its numbers change instead of being torn down and rebuilt. */}
      <For keyed={false} each={props.pins}>
        {(pin) => <DraggableMarker coord={pin().coord} color={pin().color} label={pin().name} swallowClicks onDragEnd={(c) => props.onMove(pin().id, c)} />}
      </For>
    </MapView>
  );
}
