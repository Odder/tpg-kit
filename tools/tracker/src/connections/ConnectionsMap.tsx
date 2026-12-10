// The map workspace: every guess, coloured by whatever the tab is about —
// islands, someone's ripple, a chain, or who a connector holds together.

import { createMemo, Show } from 'solid-js';
import { Map as MapComponent, BatchedCircleLayer, type CircleGroup } from '@tpg-kit/map';
import { mapTheme } from '@tpg-kit/shell/settings';
import type { Coordinate, Point } from '@tpg-kit/geo';
import { useConnections } from './state';
import { createPaint, CHAIN_COLOR } from './paint';
import { ChainLayer } from './ChainLayer';
import { PeopleLayer } from './PeopleLayer';

type Camera = { bounds: [Coordinate, Coordinate] } | { fly: { center: Coordinate; zoom: number } };
/** The camera, and what it was last made from. */
interface Looked {
  camera: Camera | null;
  stops: Coordinate[];
  from: number | null;
  to: number | null;
  points: Point[][];
  spotlight: number | null;
  view: string;
  connector: number | null;
  flyTo: { center: Coordinate; zoom: number } | null;
}

/**
 * Frame a set of points. Longitudes are wrapped to the tightest arc that holds
 * them all (so a Pacific cluster doesn't span the globe); a spread wider than a
 * hemisphere just shows the world.
 */
function frame(points: Coordinate[]): Camera | null {
  if (!points.length) return null;
  let south = 90,
    north = -90;
  const lngs = points
    .map((p) => {
      south = Math.min(south, p.lat);
      north = Math.max(north, p.lat);
      return p.lng;
    })
    .sort((a, b) => a - b);
  // The widest empty gap between consecutive longitudes is what to leave out.
  let gap = lngs[0] + 360 - lngs[lngs.length - 1],
    east = lngs[lngs.length - 1],
    west = lngs[0];
  for (let i = 1; i < lngs.length; i++) {
    const g = lngs[i] - lngs[i - 1];
    if (g > gap) {
      gap = g;
      west = lngs[i];
      east = lngs[i - 1];
    }
  }
  if (360 - gap > 180) return { fly: { center: { lat: 25, lng: 0 }, zoom: 1.2 } };
  return {
    bounds: [
      { lat: south, lng: west },
      { lat: north, lng: east },
    ],
  };
}

export function ConnectionsMap() {
  const c = useConnections();
  const paint = createPaint(c);

  /** Each person's guesses as map points (for the hover highlight and framing). */
  const points = createMemo<Point[][]>(() => {
    const p = c.people();
    if (!p) return [];
    const out: Point[][] = [];
    for (let v = 0; v < p.count; v++) {
      const pts: Point[] = [];
      for (let i = p.ownerStart[v]; i < p.ownerStart[v + 1]; i++) pts.push({ lat: p.latlng[2 * i], lng: p.latlng[2 * i + 1] });
      out.push(pts);
    }
    return out;
  });

  const hoverGroups = createMemo<CircleGroup[]>(() => {
    const h = c.hovered();
    return h === null ? [] : [{ id: String(h), points: points()[h] ?? [], color: '#ffffff' }];
  });

  /** Meeting spots along the chain, in order. */
  const stops = createMemo<Coordinate[]>(() => (c.hops() ?? []).map((h) => ({ lat: (h.at[0].lat + h.at[1].lat) / 2, lng: (h.at[0].lng + h.at[1].lng) / 2 })));

  // ─── Camera ───
  // Where the map looks: at whatever moved last. Each of these moves it when it changes, and only
  // then, so the memo keeps what it last saw of each beside the camera it made. A new camera is a
  // new object every time, which is what makes the map fly again to a place it has been.
  const pointsOf = (people: Iterable<number>) => {
    const out: Coordinate[] = [];
    for (const v of people) out.push(...(points()[v] ?? []));
    return out;
  };
  const looked = createMemo((seen: Looked | undefined): Looked => {
    const now = {
      stops: stops(),
      from: c.from(),
      to: c.to(),
      points: points(),
      spotlight: c.spotlight(),
      view: c.view(),
      connector: c.connector(),
      flyTo: c.flyTo(),
    };
    let camera = seen?.camera ?? null;
    const go = (next: Camera | null) => {
      if (next) camera = next;
    };
    // The chain's meeting spots, and one player's submissions: as the map opens, too.
    if (now.stops !== seen?.stops && now.stops.length) go(frame(now.stops));
    if ((!seen || now.from !== seen.from || now.to !== seen.to || now.points !== seen.points) && now.from !== null && now.to === null) {
      go(frame(pointsOf([now.from])));
    }
    // An island picked out, a connector taken out, a meeting place asked for: only once the map is open.
    if (seen && (now.spotlight !== seen.spotlight || now.view !== seen.view)) {
      const b = c.graph();
      if (now.view === 'islands' && now.spotlight !== null && b) {
        const members: number[] = [];
        for (let v = 0; v < b.label.length; v++) if (b.label[v] === now.spotlight) members.push(v);
        go(frame(pointsOf(members)));
      }
    }
    if (seen && now.connector !== seen.connector && now.connector !== null) go(frame(pointsOf([now.connector, ...c.stranded()])));
    if (seen && now.flyTo !== seen.flyTo && now.flyTo) go({ fly: now.flyTo });
    return { ...now, camera };
  });
  const cam = createMemo(() => looked().camera);

  return (
    <MapComponent
      flyToBounds={(() => {
        const k = cam();
        return k && 'bounds' in k ? k.bounds : null;
      })()}
      flyTo={(() => {
        const k = cam();
        return k && 'fly' in k ? k.fly : null;
      })()}
      flyToMaxZoom={14}
    >
      <PeopleLayer
        id="connections-people"
        people={c.people()}
        color={paint()?.pointColor ?? null}
        alpha={paint()?.pointAlpha ?? null}
        front={paint()?.emphasis}
        radius={mapTheme().pointSize}
        onPick={c.pick}
      />
      <BatchedCircleLayer id="connections-hover" groups={hoverGroups()} minPixelRadius={mapTheme().pointSize + 2} strokeWidth={1} />
      <Show when={c.view() === 'path' && stops().length}>
        <ChainLayer id="connections-chain" stops={stops()} color={CHAIN_COLOR} />
      </Show>
    </MapComponent>
  );
}
