import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { Map as MapView } from '@tpg-kit/map';
import { useMapContext } from '@tpg-kit/map';
import { MarkerLayer } from '@tpg-kit/map';
import { PinLayer } from '@tpg-kit/map';
import { BatchedMarkerLayer, type MarkerDefinition } from '@tpg-kit/map';
import { BatchedArcLayer, type ArcDefinition } from '@tpg-kit/map';
import type { ClickedPoint, TargetLabel } from '@tpg-kit/map';
import { stripFlagEmojis } from '@tpg-kit/ui';
import { fmtDist } from '@tpg-kit/board';
import { ordinal } from '@tpg-kit/format';
import { coord, continentColor, isTopQuarter, playerRounds, fmtHours, resultLatLng } from '@tpg-kit/board';
import type { LatLng, SeasonFile, SeasonResult, SeasonRound } from '@tpg-kit/board';

interface Placed {
  r: SeasonResult;
  ll: LatLng;
}
import { fieldFrame, frameOf, worldFrame, type MapFrame } from '@tpg-kit/geo';
import { NumberedMarkers, type NumberedMarker } from './NumberedMarkers';
import { type ExplorerLayers, type ExplorerView, FINDER_COLOR, SUBMISSION_COLOR, TARGET_COLOR, BEST_COLOR, CROWD_COLOR } from './state';

/** Clicks that no marker layer consumed. Render AFTER the interactive layers. */
function BareMapClicks(props: { onBare: () => void }) {
  const { map, isReady } = useMapContext();
  createEffect(
    () => (isReady() ? map() : null),
    (m) => {
      if (!m) return;
      const onClick = (e: maplibregl.MapMouseEvent) => {
        if (!(e.originalEvent as { _layerHandled?: boolean })._layerHandled) props.onBare();
      };
      m.on('click', onClick);
      return () => m.off('click', onClick);
    },
  );
  return null;
}

export interface ExplorerMapProps {
  season: SeasonFile;
  view: ExplorerView;
  round: SeasonRound;
  player: string | null;
  highlight: string | null;
  layers: ExplorerLayers;
  /** Select a round without leaving the current view. */
  onPickRound: (n: number) => void;
  /** Open a round in the round view. */
  onOpenRound: (n: number) => void;
  onHighlight: (name: string | null) => void;
}

export function ExplorerMap(props: ExplorerMapProps) {
  const [clicked, setClicked] = createSignal<ClickedPoint | null>(null);

  // ─── Round view ───────────────────────────────────────────
  /** Every result with a place on the map — a 5K sits on the target. */
  const placed = createMemo<Placed[]>(() =>
    props.round.results.flatMap((r) => {
      const ll = resultLatLng(r, props.round);
      return ll ? [{ r, ll }] : [];
    }),
  );
  const dimmed = (name: string) => !!props.highlight && props.highlight !== name;

  const roundMarkers = createMemo<MarkerDefinition[]>(() => {
    // Finders last, so they draw on top.
    const rows = [...placed()].sort((a, b) => (a.r.found ? 1 : 0) - (b.r.found ? 1 : 0));
    return rows.map(({ r, ll }) => ({
      id: r.p,
      point: coord(ll),
      color: r.found ? FINDER_COLOR : SUBMISSION_COLOR,
      size: r.fiveK ? 11 : r.found || props.highlight === r.p ? 9 : 6,
      opacity: dimmed(r.p) ? 0.15 : 0.95,
    }));
  });

  // A 5K's badge sits just below the target pin instead of on top of it.
  const finderBadges = createMemo<NumberedMarker[]>(() =>
    placed()
      .filter((x) => x.r.found)
      .map(({ r, ll }) => ({
        coord: coord(ll),
        label: String(r.found),
        color: FINDER_COLOR,
        dim: dimmed(r.p),
        ...(r.fiveK ? { offset: [0, 16] as [number, number] } : {}),
      })),
  );

  const target = createMemo(() => coord(props.round.target));

  const roundArcs = createMemo<ArcDefinition[]>(() => {
    const out: ArcDefinition[] = [];
    const t = target();
    for (const { r, ll } of placed()) {
      if (props.layers.lines && !r.fiveK) {
        out.push({ start: coord(ll), end: t, color: r.found ? FINDER_COLOR : SUBMISSION_COLOR, opacity: dimmed(r.p) ? 0.06 : r.found ? 0.6 : 0.35 });
      }
      if (props.layers.best && r.best && r.bestKm != null && r.km != null && r.km - r.bestKm > 1) {
        out.push({ start: coord(ll), end: coord(r.best), color: BEST_COLOR, opacity: dimmed(r.p) ? 0.05 : 0.55 });
      }
    }
    if (props.layers.changes) {
      const finals = new Map(placed().map((x) => [x.r.p, x.ll]));
      for (const post of props.round.posts) {
        const fin = finals.get(post.p);
        if (post.final || !fin) continue;
        out.push({ start: coord(post.ll), end: coord(fin), color: '#64748b', opacity: dimmed(post.p) ? 0.05 : 0.6 });
      }
    }
    return out;
  });

  const extraMarkers = createMemo<MarkerDefinition[]>(() => {
    const out: MarkerDefinition[] = [];
    if (props.layers.best) {
      for (const { r } of placed()) {
        if (r.best && r.bestKm != null && r.km != null && r.km - r.bestKm > 1) {
          out.push({ id: `best:${r.p}`, point: coord(r.best), color: BEST_COLOR, size: 5, opacity: dimmed(r.p) ? 0.12 : 0.9 });
        }
      }
    }
    if (props.layers.changes) {
      for (const post of props.round.posts) {
        if (!post.final) out.push({ id: `post:${post.p}:${post.h}`, point: coord(post.ll), color: '#64748b', size: 4, opacity: dimmed(post.p) ? 0.12 : 0.85 });
      }
    }
    return out;
  });

  function resultPoint({ r, ll }: Placed, round: SeasonRound): ClickedPoint {
    const metadata: Record<string, string | number> = {};
    if (r.fiveK) metadata.distance = '5K (within 100 m)';
    else if (r.km != null) metadata.distance = fmtDist(r.km, 0);
    if (r.found) metadata.found = `${ordinal(r.found)} to find it`;
    if (r.h != null && round.hours != null) metadata.posted = `${fmtHours(Math.max(0, round.hours - r.h))} before close`;
    return {
      coord: coord(ll),
      point: { ...coord(ll), description: stripFlagEmojis(r.p), metadata },
      listType: 'A',
      isIgnored: false,
      customName: `Round ${round.n} · ${r.rank ?? '–'} of ${round.alive}`,
      customColor: r.found ? FINDER_COLOR : SUBMISSION_COLOR,
      rank: r.rank ?? undefined,
    };
  }

  function roundHit(id: string, menu: boolean) {
    const x = placed().find((p) => p.r.p === id);
    if (!x) return;
    if (menu) setClicked(resultPoint(x, props.round));
    else props.onHighlight(props.highlight === id ? null : id);
  }

  // ─── Player view ──────────────────────────────────────────
  const mine = createMemo(() => {
    if (!props.player) return [];
    return playerRounds(props.season, props.player).flatMap((x) => {
      const ll = resultLatLng(x.result, x.round);
      return ll ? [{ ...x, ll }] : [];
    });
  });

  const playerMarkers = createMemo<MarkerDefinition[]>(() =>
    mine().map((x) => {
      const top = x.result.rank != null && isTopQuarter(x.result.rank, x.round.alive);
      const sel = x.round.n === props.round.n;
      return {
        id: String(x.round.n),
        point: coord(x.ll),
        color: top ? SUBMISSION_COLOR : BEST_COLOR,
        size: sel ? 10 : 6,
        opacity: sel ? 1 : 0.85,
        ...(x.result.found ? { strokeColor: FINDER_COLOR } : {}),
      };
    }),
  );

  const playerArc = createMemo<ArcDefinition[]>(() => {
    const x = mine().find((m) => m.round.n === props.round.n);
    return x && !x.result.fiveK ? [{ start: coord(x.ll), end: coord(x.round.target), color: SUBMISSION_COLOR, opacity: 0.8 }] : [];
  });

  const allTargets = createMemo(() => props.season.rounds.map((r) => coord(r.target)));

  function playerHit(id: string, menu: boolean) {
    const x = mine().find((m) => String(m.round.n) === id);
    if (!x) return;
    if (menu) setClicked(resultPoint({ r: x.result, ll: x.ll }, x.round));
    else props.onPickRound(x.round.n);
  }

  // ─── Season view ──────────────────────────────────────────
  const seasonTargets = createMemo<MarkerDefinition[]>(() =>
    props.season.rounds.map((r) => ({
      id: String(r.n),
      point: coord(r.target),
      color: continentColor(r.continent),
      size: r.n === props.round.n ? 10 : 7,
    })),
  );

  const spotMarkers = createMemo<MarkerDefinition[]>(() =>
    props.season.stats.spots.map((s, i) => ({
      id: String(i),
      point: coord(s.ll),
      color: '#e2e8f0',
      size: 5 + Math.sqrt(s.finals) * 1.6,
      opacity: 0.35,
      strokeColor: '#e2e8f0',
    })),
  );

  function seasonHit(id: string, menu: boolean) {
    const r = props.season.rounds.find((x) => String(x.n) === id);
    if (!r) return;
    if (menu) {
      setClicked({
        coord: coord(r.target),
        point: { ...coord(r.target), description: r.label, metadata: { found: `${r.finders.length} of ${r.alive}` } },
        listType: 'A',
        isIgnored: false,
        customName: `Round ${r.n} · ${r.continent}`,
        customColor: continentColor(r.continent),
      });
    } else props.onOpenRound(r.n);
  }

  function spotHit(id: string) {
    const s = props.season.stats.spots[Number(id)];
    if (!s) return;
    setClicked({
      coord: coord(s.ll),
      point: { ...coord(s.ll), description: 'Popular spot', metadata: { finals: s.finals, players: s.players, rounds: s.rounds } },
      listType: 'A',
      isIgnored: false,
      customName: `${s.finals} counted submissions within 25 km`,
      customColor: '#e2e8f0',
    });
  }

  // ─── Framing ──────────────────────────────────────────────
  const playerFrame = createMemo(() =>
    frameOf(
      mine().map((x) => coord(x.ll)),
      { minPad: 4 },
    ),
  );
  const frame = createMemo<MapFrame | null>(() => {
    if (props.view === 'season') return worldFrame();
    if (props.view === 'player') return playerFrame();
    // A round frames its target and the core of its field (far-off answers stay
    // drawn, just out of the first view); one with no known submissions
    // (round 1) frames its target regionally.
    return placed().length
      ? fieldFrame(
          [target()],
          placed().map((x) => ({ coord: coord(x.ll), distanceKm: x.r.km ?? 0 })),
          { minPad: 3 },
        )
      : frameOf([target()], { minPad: 14 });
  });

  const menuTargets = createMemo<TargetLabel[]>(() => (props.view === 'season' ? [] : [{ coord: target(), label: `R${props.round.n} target` }]));

  return (
    <MapView
      flyToBounds={frame()?.bounds ?? null}
      flyTo={frame()?.flyTo ?? null}
      flyToMaxZoom={6}
      targets={menuTargets()}
      clickedPoint={clicked()}
      onContextMenuClose={() => setClicked(null)}
    >
      {/* The layers of each view are written in the order they stack, lowest first. */}
      <Show when={props.view === 'round'}>
        <Show when={roundArcs().length > 0}>
          <BatchedArcLayer id="se-round-arcs" arcs={roundArcs()} width={1.8} resolution={36} />
        </Show>
        <Show when={extraMarkers().length > 0}>
          <BatchedMarkerLayer id="se-round-extra" markers={extraMarkers()} strokeWidth={1} />
        </Show>
        <Show when={roundMarkers().length > 0}>
          <BatchedMarkerLayer
            id="se-round-points"
            markers={roundMarkers()}
            strokeWidth={1.5}
            onClick={(m) => roundHit(m.id, false)}
            onContextMenu={(m) => roundHit(m.id, true)}
          />
        </Show>
        <NumberedMarkers markers={finderBadges()} />
        <Show when={props.layers.crowd && props.round.crowd}>
          {(crowd) => <MarkerLayer id="se-crowd" points={[coord(crowd().ll)]} color={CROWD_COLOR} size={7} strokeWidth={2} />}
        </Show>
        <PinLayer id="se-round-target" points={[target()]} color={TARGET_COLOR} />
      </Show>

      <Show when={props.view === 'player'}>
        <MarkerLayer id="se-all-targets" points={allTargets()} color={TARGET_COLOR} size={3} opacity={0.35} strokeWidth={0} />
        <Show when={playerArc().length > 0}>
          <BatchedArcLayer id="se-player-arc" arcs={playerArc()} width={2.2} resolution={48} />
        </Show>
        <Show when={playerMarkers().length > 0}>
          <BatchedMarkerLayer
            id="se-player-points"
            markers={playerMarkers()}
            strokeWidth={1.5}
            onClick={(m) => playerHit(m.id, false)}
            onContextMenu={(m) => playerHit(m.id, true)}
          />
        </Show>
        <PinLayer id="se-player-target" points={[target()]} color={TARGET_COLOR} height={28} />
      </Show>

      <Show when={props.view === 'season'}>
        <Show when={props.layers.spots}>
          <BatchedMarkerLayer id="se-spots" markers={spotMarkers()} strokeWidth={1} onContextMenu={(m) => spotHit(m.id)} />
        </Show>
        <BatchedMarkerLayer
          id="se-season-targets"
          markers={seasonTargets()}
          strokeWidth={1.5}
          onClick={(m) => seasonHit(m.id, false)}
          onContextMenu={(m) => seasonHit(m.id, true)}
        />
      </Show>

      {/* Under a <Show>, as the layers with a click of their own are: Solid makes what is under a <Show>
          after its plain neighbours, and this listener has to be added after theirs, which mark a click as
          taken before this one reads the mark. */}
      <Show when={props.view}>
        <BareMapClicks
          onBare={() => {
            setClicked(null);
            props.onHighlight(null);
          }}
        />
      </Show>
    </MapView>
  );
}
