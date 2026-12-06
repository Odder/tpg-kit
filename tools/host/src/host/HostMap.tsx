import type { JSX } from '@solidjs/web';
import { type Accessor, createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { Map as MapComponent, MapDisplayOptions, LayerIcons, type TargetLabel, type ClickedPoint, type ContextMenuExtraOption, type CoordinateStat, type LayerOption } from '@tpg-kit/map';
import {
  MarkerLayer,
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  GeoJsonAreaLayer,
  PenaltyFillLayer,
  type ArcDefinition,
  type CircleGroup,
  type MarkerDefinition,
} from '@tpg-kit/map';
import { scoreAsMenuMetadata } from '@tpg-kit/scoring';
import { competitorKey } from '@tpg-kit/scoring';
import { fieldFeatures, PENALTY_COLOR } from '@tpg-kit/targets';
import type { SimulationResult } from '@tpg-kit/scoring';
import { mapTheme, formatDistance } from '@tpg-kit/shell/settings';
import { hostTargets } from '../stores/host';
import { working, genProgress } from '../stores/host';
import { getDistanceToTargets } from '@tpg-kit/geo';
import { formatCoordinate } from '@tpg-kit/geo';
import { destination as turfDestination, point as turfPoint } from '@turf/turf';
import type { Coordinate } from '@tpg-kit/geo';
import type { HostLeaderboardRow } from '@tpg-kit/scoring';
import type { LineAnchorPoint, GeneratedTarget } from '@tpg-kit/targets';

interface HostMapProps {
  /** Generation area outline (countries / custom GeoJSON). */
  areaGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** Regions the host has switched off — shown dimmed in red. */
  excludedAreaGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** "Don't pick here" circles to outline. */
  exclusionCircles?: Accessor<{ id: string; center: Coordinate; radiusKm: number }[]>;
  /** "Don't pick here" GeoJSON overlays. */
  exclusionGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** Zones carried in from earlier rounds — derived, not part of the host's
   *  own no-pick list, so they get their own colour and toggle. */
  carriedCircles?: Accessor<{ id: string; center: Coordinate; radiusKm: number; soft: boolean }[]>;
  /** Bias-heat choropleth: regions with a precomputed `properties.color`. */
  biasFeatures?: Accessor<GeoJSON.Feature[]>;
  /** Every country, faint — the clickable base for picking the Countries dataset. */
  allCountriesGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** The region highlighted across map + sidebar. */
  focusedGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** Drawn "include" areas (green) — generation is clipped to inside these. */
  includeMaskGeoJson?: Accessor<GeoJSON.FeatureCollection | null>;
  /** Fixed line-anchor points (fixed / pairs / intersect anchoring). */
  lineAnchorPoints?: Accessor<LineAnchorPoint[]>;
  /** Leaderboard rows to plot (Submissions page). */
  rows?: Accessor<HostLeaderboardRow[]>;
  /** Ephemeral "sample round" preview (Generators page) — not a committed round. */
  sampleTargets?: Accessor<GeneratedTarget[]>;
  /** Ephemeral "distribution" preview cloud (Generators page). */
  sampleCloud?: Accessor<Coordinate[]>;
  /** Ephemeral "simulate" preview — played back a round at a time. */
  simulation?: Accessor<SimulationResult | null>;
  /**
   * The penalty field for regions: how unlikely each region is, as red. Always
   * on, including during playback — it's a property of the generator, not of
   * any one round.
   */
  regionField?: Accessor<GeoJSON.Feature[]>;
  /**
   * The penalty field for the zones carried into the CURRENT round. Replaced by
   * the simulated round's own zones while a playback is running.
   */
  zoneField?: Accessor<GeoJSON.Feature[]>;
  flyToBounds?: Accessor<[Coordinate, Coordinate] | null>;
  onMapClick?: (coord: Coordinate) => void;
  /** Right-click → "Set target here" (sets the first round target). */
  onSetTarget?: (coord: Coordinate) => void;
  /** Page-specific right-click actions (e.g. "Add no-pick zone here"). */
  extraContextOptions?: ContextMenuExtraOption[];
  /** Stat for the location under the cursor (the selected auto-weight metric). */
  coordinateInfo?: (coord: Coordinate) => CoordinateStat | null;
  /** Start the polygon-draw tool when this changes. */
  drawRequest?: () => { tag: string; id: number } | null;
  /** A drawn polygon finished (≥3 points). */
  onLassoComplete?: (path: Coordinate[], tag: string) => void;
}

/** A coordinate copied out of the store: what a map layer is handed is plain (its effect's second half reads it). */
const plain = (c: Coordinate): Coordinate => ({ lat: c.lat, lng: c.lng });

/**
 * Makes a <For>'s rows now, in their turn among the layers around it. The map stacks its layers in the
 * order they're added, and a <For> otherwise makes its rows when the map takes its children: after
 * every layer beside it, so the circles and lines it draws would lie over the markers meant to be on top.
 */
function inTurn(rows: JSX.Element): JSX.Element {
  if (typeof rows === 'function') (rows as () => unknown)();
  return rows;
}

const EXCLUDE_COLOR = '#ef4444';
/** Line anchors: List-A blue — distinct from targets (red) and submissions (orange). */
const ANCHOR_COLOR = '#3b82f6';
/** Generator preview: amber — reads as "example", distinct from the red target. */
const PREVIEW_COLOR = '#f59e0b';
/** Where the round being played back landed — bright, against the red field. */
const SIM_NOW_COLOR = '#ffffff';
/** Earlier rounds still holding ground (the centres of the live red zones). */
const SIM_HOLD_COLOR = '#f59e0b';
/** Rounds that have aged out of the window — history, no longer in the way. */
const SIM_PAST_COLOR = '#64748b';
/** How long each round is held during playback. */
const SIM_FRAME_MS = 800;

export function HostMap(props: HostMapProps) {
  const validTargets = hostTargets.validTargets;
  const mode = hostTargets.targetMode;
  const circleRadius = hostTargets.circleRadius;

  const targetCoords = createMemo(() => validTargets().map(t => plain(t.coord)));
  const lineEnds = createMemo(() =>
    mode() === 'line' ? validTargets().filter(t => t.lineEnd).map(t => plain(t.lineEnd!)) : []
  );

  const targetLabels = createMemo((): TargetLabel[] => {
    const targets = validTargets();
    const single = targets.length === 1;
    return targets.map((t, i) => ({
      coord: t.coord,
      label: single ? 'target' : `Target #${i + 1}`,
      lineEnd: t.lineEnd,
      mode: mode(),
      circleRadius: circleRadius(),
    }));
  });

  const rows = () => props.rows?.() ?? [];

  // Right-clicked submission/source marker — feeds the shared context menu's
  // header (name, distance, points) like the player pages do.
  const [clickedSubmission, setClickedSubmission] = createSignal<ClickedPoint | null>(null);

  function submissionClicked(row: HostLeaderboardRow) {
    const metadata: Record<string, string | number> = {
      rank: row.rank,
      distance: formatDistance(row.distanceKm),
    };
    if (row.breakdown.length > 0) metadata.score = row.points.toLocaleString();
    const tied = new Set(row.scoreAs?.tiedWith ?? []);
    Object.assign(metadata, scoreAsMenuMetadata(row,
      rows().filter(r => tied.has(competitorKey(r.playerIds))).map(r => r.name)));
    setClickedSubmission({
      coord: row.coord,
      point: { ...row.coord, description: row.name, metadata },
      listType: 'A',
      isIgnored: false,
      customName: row.name,
      customColor: '#f97316',
    });
  }

  const anchorPts = () => props.lineAnchorPoints?.() ?? [];

  /** Right-clicked line anchor — names it in the shared context-menu header. */
  function anchorClicked(index: number) {
    const pt = anchorPts()[index];
    if (!pt) return;
    const name = pt.label ?? formatCoordinate(pt.lat, pt.lng, 4);
    setClickedSubmission({
      coord: { lat: pt.lat, lng: pt.lng },
      point: { lat: pt.lat, lng: pt.lng, description: `Line anchor ${index + 1}` },
      listType: 'A',
      isIgnored: false,
      customName: name,
      customColor: ANCHOR_COLOR,
    });
  }

  function sourceClicked(coord: Coordinate, index: number) {
    // Map a flat source index back to its row/player.
    let i = index;
    for (const row of rows()) {
      if (row.sourceCoords.length <= 1) continue;
      if (i < row.sourceCoords.length) {
        const player = row.players[i] ?? row.name;
        setClickedSubmission({
          coord,
          point: { ...coord, description: `${player} (${row.name})` },
          listType: 'A',
          isIgnored: false,
          customName: player,
          customColor: '#a855f7',
        });
        return;
      }
      i -= row.sourceCoords.length;
    }
  }

  const submissionCoords = createMemo(() => rows().map(r => plain(r.coord)));

  // ─── Generator preview (ephemeral; Generators page only) ───
  const sampleTargets = () => props.sampleTargets?.() ?? [];
  const sampleCloud = () => props.sampleCloud?.() ?? [];
  const sampleLineEnds = createMemo(() => sampleTargets().filter(t => t.lineEnd).map(t => t.lineEnd!));

  // ─── Simulation playback ───
  // A season doesn't read as a scatter, however you colour it. It reads by
  // being played: at each step the red field shows where that round COULDN'T
  // go, the target drops in clear of it, and the oldest zone lets go as it ages
  // out. That's the whole rule, shown rather than described.

  const sim = () => props.simulation?.() ?? null;
  const simRounds = () => sim()?.rounds ?? [];
  const hasSim = () => simRounds().length > 0;
  const hasPreview = () => sampleTargets().length > 0 || sampleCloud().length > 0 || hasSim();

  // A fresh simulation rewinds and plays itself — the first thing you see is
  // the story, not a control you have to discover. Both start over with each simulation.
  const [simStep, setSimStep] = createSignal<number>(() => {
    sim();
    return 0;
  });
  const [simPlaying, setSimPlaying] = createSignal<boolean>(() => (sim()?.rounds.length ?? 0) > 1);

  createEffect(
    () => simPlaying(),
    playing => {
      if (!playing) return;
      // The timer runs outside Solid: each tick reads the step the last one left.
      const timer = setInterval(() => {
        const next = simStep() + 1;
        if (next >= simRounds().length) setSimPlaying(false);
        else setSimStep(next);
      }, SIM_FRAME_MS);
      return () => clearInterval(timer);
    },
  );

  const stepAt = () => Math.min(simStep(), Math.max(0, simRounds().length - 1));
  const atEnd = () => stepAt() >= simRounds().length - 1;

  function scrubTo(i: number) {
    setSimPlaying(false);
    setSimStep(Math.max(0, Math.min(simRounds().length - 1, i)));
  }
  function togglePlay() {
    // Hitting play at the end replays from the top rather than doing nothing.
    if (!simPlaying() && atEnd()) setSimStep(0);
    setSimPlaying(p => !p);
  }

  const pointsOf = (t: GeneratedTarget[]) => t.flatMap(x => (x.lineEnd ? [x.coord, x.lineEnd] : [x.coord]));

  /**
   * The three tiers that make the window legible: the round just drawn, the
   * earlier rounds still holding ground, and the ones that have aged out.
   */
  const simFrame = createMemo(() => {
    const list = simRounds();
    if (list.length === 0) return null;
    const k = stepAt();
    const lookback = sim()?.lookback ?? 0;
    const holdFrom = lookback > 0 ? Math.max(0, k - lookback) : k;
    return {
      now: list[k],
      holding: list.slice(holdFrom, k),
      past: list.slice(0, holdFrom),
    };
  });

  const simGroups = createMemo((): CircleGroup[] => {
    const f = simFrame();
    if (!f) return [];
    return [
      { id: 'sim-past', points: f.past.flatMap(r => pointsOf(r.targets)), color: SIM_PAST_COLOR, opacity: 0.4 },
      { id: 'sim-hold', points: f.holding.flatMap(r => pointsOf(r.targets)), color: SIM_HOLD_COLOR, opacity: 0.9 },
      { id: 'sim-now', points: pointsOf(f.now.targets), color: SIM_NOW_COLOR },
    ].filter(g => g.points.length > 0);
  });

  /** Line targets, in the same three tiers. */
  const simArcs = createMemo((): ArcDefinition[] => {
    const f = simFrame();
    if (!f) return [];
    const arcs = (rounds: { targets: GeneratedTarget[] }[], color: string, opacity: number) =>
      rounds.flatMap(r => r.targets.filter(t => t.lineEnd)
        .map(t => ({ start: t.coord, end: t.lineEnd!, color, opacity })));
    return [
      ...arcs(f.past, SIM_PAST_COLOR, 0.25),
      ...arcs(f.holding, SIM_HOLD_COLOR, 0.6),
      ...arcs([f.now], SIM_NOW_COLOR, 0.95),
    ];
  });

  /**
   * The red field on screen: region weights always, plus either the simulated
   * round's own zones (during playback) or the ones carried into the real
   * round. One layer, so overlapping penalties composite to the combined odds.
   */
  const penaltyFeatures = createMemo((): GeoJSON.Feature[] => {
    const regions = props.regionField?.() ?? [];
    const f = simFrame();
    if (f) return [...regions, ...fieldFeatures(f.now.zones)];
    return [...regions, ...(props.zoneField?.() ?? [])];
  });

  /** Only the midpoint scorer has team source points worth showing. */
  const showSources = () => working.scoring.scorer === 'midpoint';

  /** Midpoint teams: the two source coordinates behind each midpoint. */
  const sourceCoords = createMemo(() =>
    showSources() ? rows().flatMap(r => (r.sourceCoords.length > 1 ? r.sourceCoords.map(plain) : [])) : []
  );

  /** Pair arcs (team member → member) plus submission → nearest target arcs. */
  const submissionArcs = createMemo((): ArcDefinition[] => {
    const targets = validTargets();
    const arcs: ArcDefinition[] = [];
    for (const row of rows()) {
      if (showSources() && row.sourceCoords.length > 1) {
        arcs.push({ start: row.sourceCoords[0], end: row.sourceCoords[1], group: 'pair' });
      }
      if (targets.length > 0) {
        // From where it's SCORED — a "score as" ruling moves this, not the dot.
        const at = row.scoredAt ?? row.coord;
        const { nearestPoint } = getDistanceToTargets(at, targets, mode(), circleRadius());
        arcs.push({ start: at, end: nearestPoint, group: 'toTarget' });
      }
    }
    return arcs;
  });

  /** "Score as" rulings: a dashed hop from the submission to a ring where it's scored. */
  const scoreAsHops = createMemo((): ArcDefinition[] =>
    rows().filter(r => r.scoredAt).map(r => ({ start: r.coord, end: r.scoredAt! })));
  const scoreAsRings = createMemo((): MarkerDefinition[] =>
    rows().filter(r => r.scoredAt).map((r, i) => ({
      id: String(i),
      point: r.scoredAt!,
      color: '#06b6d4',
      strokeColor: '#06b6d4',
      size: mapTheme().pointSize + 4,
      hollow: true,
    })));

  // ─── Display-layer toggles (the "Layers" panel) ───
  const [showDataset, setShowDataset] = createSignal(true);
  const [showBias, setShowBias] = createSignal(true); // the weight heatmap is the centerpiece
  const [showExcluded, setShowExcluded] = createSignal(true);
  const [showNoPick, setShowNoPick] = createSignal(true);
  const [showCarried, setShowCarried] = createSignal(true);
  const [showAnchors, setShowAnchors] = createSignal(true);
  const [showTargets, setShowTargets] = createSignal(true);
  const [showLineEnds, setShowLineEnds] = createSignal(true);

  const hasArea = () => !!props.areaGeoJson?.();
  const hasPenalty = () => penaltyFeatures().length > 0;
  const hasExcluded = () => !!props.excludedAreaGeoJson?.();
  const hasNoPick = () => (props.exclusionCircles?.().length ?? 0) > 0 || !!props.exclusionGeoJson?.();
  const carriedCircles = () => props.carriedCircles?.() ?? [];

  const layerOptions = createMemo<LayerOption[]>(() => {
    const out: LayerOption[] = [];
    if (hasArea()) out.push({ id: 'dataset', label: 'Dataset', icon: LayerIcons.filter, color: '#22c55e', checked: showDataset(), onChange: setShowDataset, description: 'Where targets can land' });
    if (hasPenalty()) out.push({ id: 'bias', label: 'Less likely', icon: LayerIcons.contour, color: EXCLUDE_COLOR, checked: showBias(), onChange: setShowBias, description: 'The redder, the smaller the odds' });
    if (hasExcluded()) out.push({ id: 'excluded', label: 'Excluded regions', color: EXCLUDE_COLOR, checked: showExcluded(), onChange: setShowExcluded });
    if (hasNoPick()) out.push({ id: 'nopick', label: 'No-pick zones', color: EXCLUDE_COLOR, checked: showNoPick(), onChange: setShowNoPick });
    if (carriedCircles().length > 0) out.push({ id: 'carried', label: 'Recent rounds', color: EXCLUDE_COLOR, checked: showCarried(), onChange: setShowCarried, description: 'Carried over from the rounds before this one' });
    if (anchorPts().length > 0) out.push({ id: 'anchors', label: 'Line anchors', icon: LayerIcons.points, color: ANCHOR_COLOR, checked: showAnchors(), onChange: setShowAnchors, description: 'Fixed points the lines build on' });
    if (validTargets().length > 0) out.push({ id: 'targets', label: 'Targets', icon: LayerIcons.target, color: mapTheme().targetColor, checked: showTargets(), onChange: setShowTargets });
    if (mode() === 'line' && validTargets().length > 0 && showTargets()) out.push({ id: 'line-ends', label: 'Line ends', icon: LayerIcons.points, color: mapTheme().targetColor, checked: showLineEnds(), onChange: setShowLineEnds, description: 'The dots at each end of a line' });
    return out;
  });

  return (
    <div class="flex-1 relative">
      <MapComponent
        center={{ lat: 20, lng: 0 }}
        zoom={2}
        targets={targetLabels()}
        flyToBounds={props.flyToBounds?.() ?? null}
        onMapClick={props.onMapClick ? (coord) => props.onMapClick!(coord) : undefined}
        onSetTarget={props.onSetTarget}
        showTargetOption={!!props.onSetTarget}
        contextMenuExtraOptions={props.extraContextOptions}
        coordinateInfo={props.coordinateInfo}
        drawRequest={props.drawRequest}
        onLassoComplete={props.onLassoComplete}
        clickedPoint={clickedSubmission()}
        onContextMenuClose={() => setClickedSubmission(null)}
        class="absolute inset-0"
      >
        {/* Faint base of every country — context + click target for picking */}
        <GeoJsonAreaLayer
          id="host-all-countries"
          data={props.allCountriesGeoJson?.() ?? null}
          color="#64748b"
          fillOpacity={0.04}
          lineOpacity={0.25}
        />

        {/* The penalty field — region weights, no-pick carve-outs and rounds
            carried forward, all in one red. Drawn under the area outline so the
            dataset boundary stays readable through it. */}
        <Show when={showBias() && hasPenalty()}>
          <PenaltyFillLayer id="host-penalty" features={penaltyFeatures()} color={PENALTY_COLOR} />
        </Show>

        <Show when={showDataset()}>
          <GeoJsonAreaLayer
            id="host-area"
            data={props.areaGeoJson?.() ?? null}
            color="#22c55e"
          />
        </Show>

        {/* Drawn include areas — generation is clipped to inside these */}
        <GeoJsonAreaLayer
          id="host-include-mask"
          data={props.includeMaskGeoJson?.() ?? null}
          color="#22c55e"
          fillOpacity={0.1}
          lineWidth={2.5}
          lineOpacity={0.85}
        />

        {/* Focused region highlight (hover/click in the sidebar or on the map) */}
        <GeoJsonAreaLayer
          id="host-focus"
          data={props.focusedGeoJson?.() ?? null}
          color="#e2e8f0"
          fillOpacity={0.05}
          lineWidth={2.5}
          lineOpacity={0.9}
        />

        {/* Excluded regions + no-pick zones (red) */}
        <Show when={showExcluded()}>
          <GeoJsonAreaLayer
            id="host-excluded-regions"
            data={props.excludedAreaGeoJson?.() ?? null}
            color={EXCLUDE_COLOR}
            fillOpacity={0.12}
          />
        </Show>
        <Show when={showNoPick()}>
          <GeoJsonAreaLayer
            id="host-exclusion-geo"
            data={props.exclusionGeoJson?.() ?? null}
            color={EXCLUDE_COLOR}
            fillOpacity={0.15}
          />
          {inTurn(
          <For each={props.exclusionCircles?.() ?? []}>
            {zone => (
              <TargetCircle
                id={`host-exclusion-${zone.id}`}
                center={zone.center}
                radiusKm={zone.radiusKm}
                color={EXCLUDE_COLOR}
              />
            )}
          </For>,
          )}
        </Show>

        {/* Outlines for the rounds carried into this one. The red fill under
            them says how hard each pushes; the ring says where it ends — solid
            for a block, faint for a zone you can still land in. */}
        <Show when={showCarried()}>
          {inTurn(
          <For each={carriedCircles()}>
            {zone => (
              <TargetCircle
                id={`host-carry-${zone.id}`}
                center={zone.center}
                radiusKm={zone.radiusKm}
                color={EXCLUDE_COLOR}
                opacity={zone.soft ? 0.3 : 0.7}
              />
            )}
          </For>,
          )}
        </Show>

        {/* Line anchor points — the fixed points lines are built from
            (only fed on the generator/round pages; under the targets) */}
        <Show when={showAnchors()}>
          <MarkerLayer
            id="host-line-anchors"
            points={anchorPts().map(plain)}
            color={ANCHOR_COLOR}
            size={mapTheme().pointSize + 1}
            onContextMenu={(_point, _pos, index) => anchorClicked(index)}
          />
        </Show>

        {/* Submissions under targets */}
        <BatchedArcLayer
          id="host-submission-arcs"
          arcs={submissionArcs()}
          groupColors={{ pair: '#a855f7', toTarget: '#f97316' }}
          width={1.5}
          opacity={0.6}
        />
        <BatchedArcLayer
          id="host-score-as-hops"
          arcs={scoreAsHops()}
          color="#06b6d4"
          width={2}
          opacity={0.85}
          dashArray={[2, 2]}
        />
        <BatchedMarkerLayer id="host-score-as-rings" markers={scoreAsRings()} />
        <MarkerLayer
          id="host-source-points"
          points={sourceCoords()}
          color="#a855f7"
          size={mapTheme().pointSize}
          onContextMenu={(point, _pos, index) => sourceClicked({ lat: point.lat, lng: point.lng }, index)}
        />
        <MarkerLayer
          id="host-submissions"
          points={submissionCoords()}
          color="#f97316"
          size={mapTheme().pointSize + 1}
          onContextMenu={(_point, _pos, index) => {
            const row = rows()[index];
            if (row) submissionClicked(row);
          }}
        />

        {/* ─── Generator preview — ephemeral, drawn under the real targets ─── */}
        {/* Simulation: the round being played, what still blocks it, what's past */}
        <Show when={hasSim()}>
          {/* Outlines so a hard block reads as a wall and a soft zone shows
              where it stops mattering — the fill alone can't say which. */}
          {inTurn(
          <For each={simFrame()?.now.zones ?? []}>
            {(zone, i) => (
              <TargetCircle
                id={`host-sim-zone-${i()}`}
                center={zone.center}
                radiusKm={zone.radiusKm}
                color={EXCLUDE_COLOR}
                opacity={zone.weight <= 0 ? 0.75 : 0.3}
              />
            )}
          </For>,
          )}
          <BatchedArcLayer id="host-sim-lines" arcs={simArcs()} width={2} opacity={1} />
          <BatchedCircleLayer
            id="host-sim-points"
            groups={simGroups()}
            opacity={1}
            minPixelRadius={4}
            strokeWidth={1}
          />
        </Show>
        <Show when={sampleCloud().length > 0}>
          <BatchedCircleLayer
            id="host-sample-cloud"
            groups={[{ id: 'cloud', points: sampleCloud(), color: PREVIEW_COLOR }]}
            opacity={0.45}
            minPixelRadius={2}
            strokeWidth={0}
          />
        </Show>
        <Show when={sampleTargets().length > 0}>
          {inTurn(
          <For each={sampleTargets().filter(t => t.lineEnd)}>
            {(t, i) => (
              <ArcLayer id={`host-sample-line-${i()}`} start={t.coord} end={t.lineEnd!} color={PREVIEW_COLOR} width={2} />
            )}
          </For>,
          )}
          {inTurn(
          <For each={sampleTargets().filter(t => t.radius)}>
            {(t, i) => (
              <TargetCircle id={`host-sample-circle-${i()}`} center={t.coord} radiusKm={t.radius!} color={PREVIEW_COLOR} />
            )}
          </For>,
          )}
          <MarkerLayer
            id="host-sample-line-ends"
            points={sampleLineEnds()}
            color={PREVIEW_COLOR}
            size={Math.max(4, mapTheme().targetSize - 3)}
            opacity={0.9}
          />
          <MarkerLayer
            id="host-sample-targets"
            points={sampleTargets().map(t => t.coord)}
            color={PREVIEW_COLOR}
            size={mapTheme().targetSize}
            opacity={0.9}
          />
        </Show>

        {/* Targets on top */}
        <Show when={showTargets()}>
        <Show when={mode() === 'line'}>
          {inTurn(
          <For each={validTargets().filter(t => t.lineEnd)}>
            {target => (
              <ArcLayer
                id={`host-target-line-${target.id}`}
                start={target.coord}
                end={target.lineEnd!}
                color={mapTheme().targetColor}
                width={3}
              />
            )}
          </For>,
          )}
        </Show>
        <Show when={mode() === 'circle'}>
          {inTurn(
          <For each={validTargets()}>
            {target => (
              <TargetCircle
                id={`host-target-circle-${target.id}`}
                center={target.coord}
                radiusKm={circleRadius()}
                color={mapTheme().targetColor}
              />
            )}
          </For>,
          )}
        </Show>
        {/* End dots — in line mode they can be hidden to leave just the arcs */}
        <Show when={mode() !== 'line' || showLineEnds()}>
          <MarkerLayer
            id="host-target-line-ends"
            points={lineEnds()}
            color={mapTheme().targetColor}
            size={Math.max(4, mapTheme().targetSize - 3)}
          />
          <MarkerLayer
            id="host-targets"
            points={targetCoords()}
            color={mapTheme().targetColor}
            size={mapTheme().targetSize}
          />
        </Show>
        </Show>

        <MapDisplayOptions layers={layerOptions()} />
      </MapComponent>

      {/* Generation progress overlay */}
      <Show when={genProgress()}>
        {p => (
          <div class="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div class="px-4 py-3 rounded-xl bg-bg-secondary/95 backdrop-blur border border-white/15 shadow-2xl flex items-center gap-3">
              <svg class="w-5 h-5 animate-spin text-accent-blue" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                <path class="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z" />
              </svg>
              <div class="text-sm text-text-primary">
                Generating <span class="tabular-nums font-medium">{p().done}/{p().total}</span>
              </div>
            </div>
          </div>
        )}
      </Show>

      {/* Preview banner — nothing here is a committed round. A simulation says
          so in its own transport bar, so it doesn't need this too. */}
      <Show when={hasPreview() && !hasSim()}>
        <div
          class="absolute top-4 left-1/2 -translate-x-1/2 z-10 px-3 py-1.5 rounded-full bg-bg-secondary/90 backdrop-blur border shadow-lg pointer-events-none flex items-center gap-2"
          style={{ 'border-color': `${PREVIEW_COLOR}66` }}
        >
          <span class="w-2 h-2 rounded-full" style={{ background: PREVIEW_COLOR }} />
          <span class="text-[11px] font-medium" style={{ color: PREVIEW_COLOR }}>Preview — example only, not saved</span>
        </div>
      </Show>

      {/* Simulation transport — step through the season and watch the window move */}
      <Show when={hasSim()}>
        <SimTransport
          step={stepAt()}
          count={simRounds().length}
          playing={simPlaying()}
          onScrub={scrubTo}
          onTogglePlay={togglePlay}
        />
      </Show>

      {/* One legend, one direction: red means less likely, solid means never */}
      <Show when={showBias() && hasPenalty()}>
        <div class="absolute bottom-8 right-4 z-10 bg-bg-secondary/90 backdrop-blur border border-white/15 rounded-lg px-3 py-2 shadow-xl pointer-events-none">
          <div class="h-2 w-32 rounded" style={{ background: `linear-gradient(to right, ${PENALTY_COLOR}, transparent)` }} />
          <div class="flex justify-between text-[9px] text-text-muted mt-0.5"><span>never</span><span>most likely</span></div>
        </div>
      </Show>
    </div>
  );
}

/**
 * Playback controls for a simulation, over the map. Deliberately a video
 * transport: nobody needs teaching what play and a scrubber do, and dragging
 * through the rounds is the fastest way to see whether the rule keeps the draw
 * moving or lets it settle back onto old ground.
 */
function SimTransport(props: {
  step: number;
  count: number;
  playing: boolean;
  onScrub: (i: number) => void;
  onTogglePlay: () => void;
}) {
  const btn = 'p-1.5 rounded text-text-secondary hover:text-text-primary hover:bg-white/10 transition-colors disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div class="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 w-[min(90%,32rem)]">
      {/* The key sits ABOVE the bar — below it collides with the map attribution */}
      <div class="mb-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10px] text-text-muted">
        <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full" style={{ background: SIM_NOW_COLOR }} />this round</span>
        <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full" style={{ background: SIM_HOLD_COLOR }} />still blocking</span>
        <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full" style={{ background: SIM_PAST_COLOR }} />aged out</span>
        <span>· simulation, nothing saved</span>
      </div>
      <div class="flex items-center gap-2 px-3 py-2 rounded-xl bg-bg-secondary/95 backdrop-blur border border-white/15 shadow-2xl">
        <button class={btn} title="First round" disabled={props.step === 0} onClick={() => props.onScrub(0)}>
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M6 4h2v12H6zM16 4l-8 6 8 6z" /></svg>
        </button>
        <button class={btn} title="Previous round" disabled={props.step === 0} onClick={() => props.onScrub(props.step - 1)}>
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M14 4l-8 6 8 6z" /></svg>
        </button>
        <button
          class="p-1.5 rounded-lg bg-accent-blue/15 text-accent-blue hover:bg-accent-blue/25 transition-colors"
          title={props.playing ? 'Pause' : 'Play the season'}
          onClick={props.onTogglePlay}
        >
          <Show
            when={props.playing}
            fallback={<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M5 3l12 7-12 7z" /></svg>}
          >
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M5 3h4v14H5zM11 3h4v14h-4z" /></svg>
          </Show>
        </button>
        <button class={btn} title="Next round" disabled={props.step >= props.count - 1} onClick={() => props.onScrub(props.step + 1)}>
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M6 4l8 6-8 6z" /></svg>
        </button>
        <button class={btn} title="Last round" disabled={props.step >= props.count - 1} onClick={() => props.onScrub(props.count - 1)}>
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M12 4h2v12h-2zM4 4l8 6-8 6z" /></svg>
        </button>

        <input
          type="range"
          class="flex-1 h-1 accent-accent-blue cursor-pointer"
          min={0}
          max={Math.max(0, props.count - 1)}
          value={props.step}
          onInput={e => props.onScrub(Number(e.currentTarget.value))}
        />

        <span class="text-[11px] text-text-secondary tabular-nums flex-shrink-0 w-14 text-right">
          {props.step + 1} / {props.count}
        </span>
      </div>
    </div>
  );
}

// Circle-mode target outline (same construction as the Closest map).

function circleSegments(radiusKm: number): number {
  return Math.min(256, Math.max(64, Math.round(radiusKm / 50) * 8));
}

interface TargetCircleProps {
  id: string;
  center: Coordinate;
  radiusKm: number;
  color: string;
  /** Ring opacity — lower reads as "soft" (a discouraged, not blocked, zone). */
  opacity?: number;
}

function TargetCircle(props: TargetCircleProps) {
  const opacity = () => props.opacity ?? 0.7;
  const circleArcs = createMemo((): ArcDefinition[] => {
    const origin = turfPoint([props.center.lng, props.center.lat]);
    const segments = circleSegments(props.radiusKm);
    const arcs: ArcDefinition[] = [];
    for (let i = 0; i < segments; i++) {
      const dest1 = turfDestination(origin, props.radiusKm, (i / segments) * 360 - 180, { units: 'kilometers' });
      const dest2 = turfDestination(origin, props.radiusKm, ((i + 1) / segments) * 360 - 180, { units: 'kilometers' });
      arcs.push({
        start: { lat: dest1.geometry.coordinates[1], lng: dest1.geometry.coordinates[0] },
        end: { lat: dest2.geometry.coordinates[1], lng: dest2.geometry.coordinates[0] },
        color: props.color,
        opacity: opacity(),
      });
    }
    return arcs;
  });

  return <BatchedArcLayer id={props.id} arcs={circleArcs()} width={3} opacity={opacity()} resolution={10} />;
}
