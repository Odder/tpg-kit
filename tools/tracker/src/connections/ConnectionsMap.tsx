// The map workspace: every guess, coloured by whatever the tab is about —
// islands, someone's ripple, a chain, or who a connector holds together.

import { Show, createEffect, createMemo, createSignal, on } from 'solid-js';
import { Map as MapComponent, BatchedCircleLayer, type CircleGroup } from '@tpg-kit/map';
import { mapTheme } from '@tpg-kit/shell/settings';
import type { Coordinate, Point } from '@tpg-kit/geo';
import { useConnections } from './state';
import { createPaint, CHAIN_COLOR } from './paint';
import { ChainLayer } from './ChainLayer';
import { PeopleLayer } from './PeopleLayer';

type Camera = { bounds: [Coordinate, Coordinate] } | { fly: { center: Coordinate; zoom: number } };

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
  const [camera, setCamera] = createSignal<Camera | null>(null);
  const pointsOf = (people: Iterable<number>) => {
    const out: Coordinate[] = [];
    for (const v of people) out.push(...(points()[v] ?? []));
    return out;
  };
  const go = (cam: Camera | null) => {
    if (cam) setCamera(cam);
  };

  createEffect(
    on(stops, (s) => {
      if (s.length) go(frame(s));
    }),
  );
  createEffect(
    on([c.from, c.to, points], ([f, t]) => {
      if (f !== null && t === null) go(frame(pointsOf([f])));
    }),
  );
  createEffect(
    on(
      [c.spotlight, () => c.view()],
      ([k, view]) => {
        const b = c.graph();
        if (view !== 'islands' || k === null || !b) return;
        const members: number[] = [];
        for (let v = 0; v < b.label.length; v++) if (b.label[v] === k) members.push(v);
        go(frame(pointsOf(members)));
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      c.connector,
      (sel) => {
        if (sel !== null) go(frame(pointsOf([sel, ...c.stranded()])));
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      c.flyTo,
      (f) => {
        if (f) go({ fly: f });
      },
      { defer: true },
    ),
  );

  const cam = camera;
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
