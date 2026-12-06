import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { Map as MapView } from '@tpg-kit/map';
import { useMapContext } from '@tpg-kit/map';
import { MarkerLayer } from '@tpg-kit/map';
import { BatchedMarkerLayer, type MarkerDefinition } from '@tpg-kit/map';
import { BatchedArcLayer, type ArcDefinition } from '@tpg-kit/map';
import type { ClickedPoint, TargetLabel } from '@tpg-kit/map';
import { getDistanceToTargets, getDestination } from '@tpg-kit/geo';
import { fieldFrame, frameOf, type MapFrame } from '@tpg-kit/geo';
import { colorMapOf, rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from '@tpg-kit/board';
import { stripFlagEmojis } from '@tpg-kit/ui';
import { scoreAsMenuMetadata } from '@tpg-kit/scoring';
import { breakdownFor } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { isDistanceOnly } from '@tpg-kit/board';
import { signed } from '@tpg-kit/scoring';
import { fmtPts, isGauntlet } from '@tpg-kit/board';
import type { Coordinate } from '@tpg-kit/geo';

const TARGET_COLOR = '#ef4444';
/** 'Score as' accent — the dashed hop + ring to where a ruling scored. */
const SCORE_AS_COLOR = '#22d3ee';

/**
 * Fires for clicks / right-clicks that no marker layer consumed. MUST be
 * rendered AFTER the interactive layers, so its handlers run after theirs and
 * see the `_layerHandled` flag they set.
 */
function BareMapEvents(props: { onBareClick: () => void; onBareContextMenu: () => void }) {
  const { map, isReady } = useMapContext();
  createEffect(
    () => (isReady() ? map() : null),
    (m) => {
      if (!m) return;
      const onClick = (e: maplibregl.MapMouseEvent) => {
        if (!(e.originalEvent as any)._layerHandled) props.onBareClick();
      };
      const onContext = (e: maplibregl.MapMouseEvent) => {
        if (!(e.originalEvent as any)._layerHandled) props.onBareContextMenu();
      };
      m.on('click', onClick);
      m.on('contextmenu', onContext);
      return () => {
        m.off('click', onClick);
        m.off('contextmenu', onContext);
      };
    },
  );
  return null;
}

export interface LeaderboardMapProps {
  snapshot: LeaderboardSnapshot;
  /** A specific round index, or 'all' for every round. */
  scope: number | 'all';
  showPoints?: boolean;
  showArcs?: boolean;
  /** Highlight one competitor (dims the rest). */
  highlightKey?: string | null;
  /** Restrict to one competitor's submissions (player profile). */
  onlyKey?: string | null;
  /** Fired with a competitor key when one of their submission points is clicked. */
  onPointClick?: (key: string) => void;
  /** Fired when the map is clicked away from any point (clears selections). */
  onBackgroundClick?: () => void;
  /** When set, the map flies to frame this competitor's submission(s) + touch point(s). */
  flyToKey?: string | null;
  /** Gauntlet emphasis: competitors at risk of elimination (orange halo). */
  atRiskKeys?: Set<string>;
  /** Gauntlet emphasis: already-eliminated competitors (dimmed + red halo). */
  eliminatedKeys?: Set<string>;
  class?: string;
}

interface Plotted {
  row: SnapshotRow;
  key: string;
  color: string;
  round: SnapshotRound;
}

/** A round's shared scoring inputs for getDistanceToTargets. */
function roundTargets(round: SnapshotRound) {
  return round.targets.map((t) => ({ coord: t.coord, lineEnd: t.lineEnd ?? null }));
}
function roundRadius(round: SnapshotRound): number | undefined {
  return round.targets.find((t) => t.radius != null)?.radius;
}

/** Circle outline as great-circle arc segments around a center. */
function ringArcs(center: Coordinate, radiusKm: number): ArcDefinition[] {
  const segs = 64;
  const arcs: ArcDefinition[] = [];
  for (let i = 0; i < segs; i++) {
    const b1 = (i / segs) * 360 - 180;
    const b2 = ((i + 1) / segs) * 360 - 180;
    arcs.push({ start: getDestination(center, radiusKm, b1), end: getDestination(center, radiusKm, b2), color: TARGET_COLOR, opacity: 0.55 });
  }
  return arcs;
}

export function LeaderboardMap(props: LeaderboardMapProps) {
  const colors = createMemo(() => colorMapOf(props.snapshot));

  const scopedRounds = createMemo<SnapshotRound[]>(() => {
    if (props.scope === 'all') return props.snapshot.rounds;
    const r = props.snapshot.rounds.find((rr) => rr.index === props.scope);
    return r ? [r] : [];
  });

  /** The competitor being focused (player profile or a highlight), if any. */
  const focusKey = createMemo(() => props.onlyKey ?? props.highlightKey ?? null);

  const plotted = createMemo<Plotted[]>(() => {
    const out: Plotted[] = [];
    const colorMap = colors();
    for (const round of scopedRounds()) {
      for (const row of round.rows) {
        const key = rowKey(row);
        if (props.onlyKey && key !== props.onlyKey) continue;
        out.push({ row, key, color: colorMap.get(key) ?? '#94a3b8', round });
      }
    }
    return out;
  });

  // Which target index the focused competitor's score is measured against, per
  // round — so with several targets we can emphasise the one that mattered.
  const activeByRound = createMemo(() => {
    const map = new Map<number, Set<number>>();
    const key = focusKey();
    if (!key) return map;
    for (const round of scopedRounds()) {
      const row = round.rows.find((r) => rowKey(r) === key);
      if (!row) continue;
      const res = getDistanceToTargets(row.scoredAt ?? row.coord, roundTargets(round), round.targetMode, roundRadius(round));
      if (!map.has(round.index)) map.set(round.index, new Set());
      map.get(round.index)!.add(res.matchedIndex);
    }
    return map;
  });

  // Target geometry — small end-cap markers + clear line/ring guides, mode-aware.
  // With a focus, the matched target stays solid and the rest fade back.
  // Line guides are kept separate from ring guides: lines need a high render
  // resolution so the drawn geodesic actually passes through the perpendicular
  // foot point (low-res chords visibly bow away from it); ring segments are
  // already short and stay cheap.
  const targetGeo = createMemo(() => {
    const liveMarkers: Coordinate[] = [];
    const fadedMarkers: Coordinate[] = [];
    const lineGuides: ArcDefinition[] = [];
    const ringGuides: ArcDefinition[] = [];
    const focus = focusKey();
    const active = activeByRound();
    for (const round of scopedRounds()) {
      const activeSet = active.get(round.index);
      round.targets.forEach((t, ti) => {
        const isActive = !focus || (activeSet?.has(ti) ?? false);
        const bucket = isActive ? liveMarkers : fadedMarkers;
        const opacity = isActive ? 0.8 : 0.1;
        if (round.targetMode === 'line' && t.lineEnd) {
          // The line itself is the target — no end-cap dots, just the great-circle.
          lineGuides.push({ start: t.coord, end: t.lineEnd, color: TARGET_COLOR, opacity });
        } else if (round.targetMode === 'circle' && (t.radius ?? 0) > 0) {
          bucket.push(t.coord);
          for (const a of ringArcs(t.coord, t.radius!)) ringGuides.push({ ...a, opacity });
        } else {
          bucket.push(t.coord);
        }
      });
    }
    return { liveMarkers, fadedMarkers, lineGuides, ringGuides };
  });

  // Submission markers — crisp white-stroked dots (the closest/midpoint tools'
  // marker style), one per plotted row, id = index into `plotted`. ONE circle
  // per submission: gauntlet status rides on the stroke (orange = at risk,
  // red = out), and the round winner is simply a bigger dot (single-round
  // views) — no stacked halo/ring layers.
  const markers = createMemo<MarkerDefinition[]>(() => {
    const dim = props.highlightKey;
    const out = props.eliminatedKeys;
    const risk = props.atRiskKeys;
    const markWinners = props.scope !== 'all';
    return plotted().map((p, i) => ({
      id: String(i),
      point: p.row.coord,
      color: p.color,
      size: markWinners && p.row.rank === 1 ? 9 : 6,
      opacity: dim ? (p.key === dim ? 1 : 0.15) : out?.has(p.key) ? 0.3 : 0.95,
      // Not yet verified: a plain ring in the player's colour, no filled dot.
      ...(p.row.unverified ? { hollow: true, strokeColor: p.color } : {}),
      ...(risk?.has(p.key) ? { strokeColor: '#f59e0b' } : out?.has(p.key) ? { strokeColor: '#ef4444' } : {}),
    }));
  });

  // ─── Context-menu enrichment ───
  // Clicking/right-clicking a marker feeds the map's BUILT-IN context menu a
  // ClickedPoint — the same mechanism the closest/midpoint pages use — so the
  // menu opens with the submission's name, place, points and screenshot links
  // on top of the standard copy/maps entries.
  const [clicked, setClicked] = createSignal<ClickedPoint | null>(null);

  function clickedFromPlot(p: Plotted): ClickedPoint {
    const metadata: Record<string, string | number> = {};
    if (!isGauntlet(props.snapshot) && !isDistanceOnly(p.round)) {
      metadata.score = `${fmtPts(p.row.points)} pts`;
      // The score's breakdown, one line per rule, right under it (zeros are
      // left out by the menu). Same numbers as the receipt on every other page.
      for (const l of breakdownFor(props.snapshot, p.round.index, p.key, BOARD_SCORING)?.lines ?? []) {
        if (l.points !== 0) metadata[l.byHand ? `${l.name} (by hand)` : l.name] = signed(l.points);
      }
    }
    if (props.atRiskKeys?.has(p.key)) metadata.status = 'at risk';
    else if (props.eliminatedKeys?.has(p.key)) metadata.status = 'eliminated';
    if (p.row.unverified) metadata.verified = 'not yet';
    if (p.row.imageUrls?.[0]) metadata.image = p.row.imageUrls[0];
    Object.assign(metadata, scoreAsMenuMetadata(p.row, p.row.scoreAs?.tiedWith ?? []));
    return {
      coord: p.row.coord,
      point: {
        ...p.row.coord,
        // The name renders big (description); the round labels the badge row.
        description: stripFlagEmojis(p.row.name),
        ...(p.row.location ? { location: p.row.location } : {}),
        metadata,
      },
      listType: 'A',
      isIgnored: false,
      customName: `${p.round.name ?? `Round ${p.round.index}`} · ${p.round.rows.length} players`,
      customColor: p.color,
      rank: p.row.rank,
    };
  }

  /** A marker was clicked or right-clicked: select + enrich the menu. */
  function pointHit(markerId: string) {
    const p = plotted()[Number(markerId)];
    if (!p) return;
    setClicked(clickedFromPlot(p));
    props.onPointClick?.(p.key);
  }

  /** Targets (mode-aware) so the menu shows "X km to target" for any click. */
  const menuTargets = createMemo<TargetLabel[]>(() => {
    const rounds = scopedRounds();
    const multi = rounds.length > 1;
    const out: TargetLabel[] = [];
    for (const round of rounds) {
      round.targets.forEach((t, i) => {
        out.push({
          coord: t.coord,
          label: multi ? `R${round.index} target` : round.targets.length > 1 ? `Target #${i + 1}` : 'target',
          lineEnd: t.lineEnd ?? null,
          mode: round.targetMode,
          circleRadius: t.radius,
        });
      });
    }
    return out;
  });

  // Arcs submission → measured target point (cross-track foot for lines,
  // boundary point for circles, the target for points). A "score as" ruling
  // measures from somewhere else, so its arc leaves from there.
  const arcs = createMemo<ArcDefinition[]>(() => {
    const dim = props.highlightKey;
    const out: ArcDefinition[] = [];
    for (const p of plotted()) {
      const at = p.row.scoredAt ?? p.row.coord;
      const res = getDistanceToTargets(at, roundTargets(p.round), p.round.targetMode, roundRadius(p.round));
      if (!res.nearestPoint) continue;
      out.push({
        start: at,
        end: res.nearestPoint,
        color: p.color,
        opacity: dim ? (p.key === dim ? 0.95 : 0.08) : p.row.unverified ? 0.3 : 0.55,
      });
    }
    return out;
  });

  // "Score as" rulings: the dot stays where it was submitted; a dashed hop
  // runs to a ring where it was scored. For a manual tie that ring sits on the
  // other player's dot, so the tie reads at a glance.
  const scoreAsHops = createMemo<ArcDefinition[]>(() => {
    const dim = props.highlightKey;
    return plotted()
      .filter((p) => p.row.scoredAt)
      .map((p) => ({
        start: p.row.coord,
        end: p.row.scoredAt!,
        opacity: dim ? (p.key === dim ? 1 : 0.12) : 0.9,
      }));
  });
  const scoreAsRings = createMemo<MarkerDefinition[]>(() => {
    const dim = props.highlightKey;
    return plotted()
      .filter((p) => p.row.scoredAt)
      .map((p, i) => ({
        id: String(i),
        point: p.row.scoredAt!,
        color: SCORE_AS_COLOR,
        strokeColor: SCORE_AS_COLOR,
        // Wider than a dot, so on a manual tie it rings the other player's marker.
        size: 9,
        hollow: true,
        opacity: dim ? (p.key === dim ? 1 : 0.15) : 0.95,
      }));
  });

  // The first view: every scoped target (a line's ends, a ring's compass
  // points) plus the core of the field — far-off outliers stay drawn but out of
  // the framing, and the band of longitudes takes the short way round (see
  // lib/geo/frame). Flying to a competitor frames just their submission(s) and
  // where each touches the target.
  const anchors = createMemo<Coordinate[]>(() => {
    const out: Coordinate[] = [];
    for (const round of scopedRounds()) {
      for (const t of round.targets) {
        out.push(t.coord);
        if (round.targetMode === 'line' && t.lineEnd) out.push(t.lineEnd);
        if (round.targetMode === 'circle' && (t.radius ?? 0) > 0) {
          for (const b of [0, 90, 180, 270]) out.push(getDestination(t.coord, t.radius!, b));
        }
      }
    }
    return out;
  });

  // A live round re-folds as posts land, so the same view keeps its camera:
  // new submissions never pull the map away from where someone is looking.
  let framedView = '';
  const frame = createMemo<MapFrame | null>((previous) => {
    const view = `${props.scope}␟${props.flyToKey ?? ''}␟${props.onlyKey ?? ''}`;
    if (previous && view === framedView) return previous;
    framedView = view;
    const key = props.flyToKey;
    if (key) {
      const coords: Coordinate[] = [];
      for (const round of scopedRounds()) {
        const row = round.rows.find((r) => rowKey(r) === key);
        if (!row) continue;
        coords.push(row.coord);
        const res = getDistanceToTargets(row.coord, roundTargets(round), round.targetMode, roundRadius(round));
        if (res.nearestPoint) coords.push(res.nearestPoint);
      }
      if (coords.length) return frameOf(coords, { minPad: 0.5 });
    }
    return fieldFrame(
      anchors(),
      plotted().map((p) => ({ coord: p.row.coord, distanceKm: p.row.distanceKm })),
    );
  });

  return (
    <div class={props.class ?? 'w-full h-full'}>
      <MapView
        flyToBounds={frame()?.bounds ?? null}
        flyTo={frame()?.flyTo ?? null}
        flyToMaxZoom={props.flyToKey ? 9 : 7}
        showNavigationControl={false}
        targets={menuTargets()}
        clickedPoint={clicked()}
        onContextMenuClose={() => setClicked(null)}
      >
        {/* Arcs */}
        <Show when={props.showArcs !== false && arcs().length > 0}>
          <BatchedArcLayer id="lb-arcs" arcs={arcs()} width={2.4} resolution={36} />
        </Show>
        <Show when={props.showPoints !== false && scoreAsHops().length > 0}>
          <BatchedArcLayer id="lb-score-as" arcs={scoreAsHops()} color={SCORE_AS_COLOR} width={2} dashArray={[2, 2]} resolution={24} />
          <BatchedMarkerLayer id="lb-score-as-rings" markers={scoreAsRings()} strokeWidth={2} />
        </Show>

        {/* Submission markers — click selects; right-click / tap opens the
            context menu enriched with the submission (see clickedFromPlot). */}
        <Show when={props.showPoints !== false && markers().length > 0}>
          <BatchedMarkerLayer id="lb-points" markers={markers()} strokeWidth={1.5} onClick={(m) => pointHit(m.id)} onContextMenu={(m) => pointHit(m.id)} />
        </Show>

        {/* Target line(s) — high resolution so the drawn geodesic passes
            through the perpendicular foot point. */}
        <Show when={targetGeo().lineGuides.length > 0}>
          <BatchedArcLayer id="lb-target-lines" arcs={targetGeo().lineGuides} width={2} resolution={96} adaptive />
        </Show>

        {/* Circle outline segments — already short, stay cheap. */}
        <Show when={targetGeo().ringGuides.length > 0}>
          <BatchedArcLayer id="lb-target-rings" arcs={targetGeo().ringGuides} width={2} resolution={8} />
        </Show>

        {/* Faded (non-matched) target end-caps */}
        <Show when={targetGeo().fadedMarkers.length > 0}>
          <MarkerLayer id="lb-targets-faded" points={targetGeo().fadedMarkers} color={TARGET_COLOR} size={3} opacity={0.35} strokeWidth={0} />
        </Show>

        {/* Active target end-caps */}
        <Show when={targetGeo().liveMarkers.length > 0}>
          <MarkerLayer id="lb-targets" points={targetGeo().liveMarkers} color={TARGET_COLOR} size={focusKey() ? 7 : 5} strokeWidth={1.5} />
        </Show>

        {/* AFTER the marker layer, so it sees the _layerHandled flag: a bare
            click clears the selection; a bare right-click clears the menu's
            point enrichment (it should show plain coordinates). */}
        <BareMapEvents
          onBareClick={() => {
            setClicked(null);
            props.onBackgroundClick?.();
          }}
          onBareContextMenu={() => setClicked(null)}
        />
      </MapView>
    </div>
  );
}
