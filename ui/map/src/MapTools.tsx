import { type Accessor, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import type { Coordinate } from '@tpg-kit/geo';
import { useMapSettings } from './settings';
import { circleRing, getDistance } from '@tpg-kit/geo';
import { BatchedArcLayer, type ArcDefinition } from './layers/BatchedArcLayer';
import { ArcLayer } from './layers/ArcLayer';
import { MarkerLayer } from './layers/MarkerLayer';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

// Tool accent colours — deliberately distinct from the data colours
// (blue/purple/red/green) so measurements and scratch circles read as
// "tooling" rather than dataset content.
const MEASURE_COLOR = '#fbbf24'; // amber-400
const CIRCLE_COLOR = '#38bdf8'; // sky-400

// Touch has no right-click and rarely a keyboard — the hints and finish
// affordances adapt.
const isTouchToolsDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

type ToolKind = 'measure' | 'circle' | 'lasso';

/** A request to start a tool (from the context menu, or a draw button). */
export interface ToolRequest {
  tool: ToolKind;
  /** Starting coordinate (measure/circle); omitted for the lasso. */
  coord?: Coordinate;
  /** Free-form label passed back on completion (e.g. 'include' / 'exclude'). */
  tag?: string;
  /** Monotonic id so repeated requests re-trigger even at the same coordinate. */
  id: number;
}

/** Imperative handle the parent Map uses to drive the active tool. */
export interface MapToolsApi {
  /** Left-click on the map while a tool is active. */
  handleClick: (coord: Coordinate) => void;
  /** Pointer moved over the map while a tool is active. */
  handlePointer: (coord: Coordinate, screenX: number, screenY: number) => void;
  /** Right-click / Escape — finish (measure) or cancel the in-progress draft (circle). */
  finishOrCancel: () => void;
}

interface MapToolsProps {
  request: Accessor<ToolRequest | null>;
  /** Notify the parent when a tool becomes active/inactive (controls click routing). */
  onActiveChange: (tool: ToolKind | null) => void;
  /** Hand the parent our imperative API once mounted. */
  onReady: (api: MapToolsApi) => void;
  /** Fired when a lasso polygon is finished (≥3 points), with its request tag. */
  onLassoComplete?: (path: Coordinate[], tag: string) => void;
}

const LASSO_INCLUDE = THEMES[DEFAULT_THEME]['accent-green'];
const LASSO_EXCLUDE = THEMES[DEFAULT_THEME]['accent-red'];

interface CircleShape {
  id: number;
  center: Coordinate;
  radiusKm: number;
}

// The ring's chords are @tpg-kit/geo's circleRing: the target circles'
// segment density, so rings stay smooth at large radii without
// over-tessellating small ones.
function ringArcs(center: Coordinate, radiusKm: number, color: string): ArcDefinition[] {
  if (radiusKm <= 0) return [];
  return circleRing(center, radiusKm).map(({ start, end }) => ({ start, end, color, opacity: 0.85 }));
}

export function MapTools(props: MapToolsProps) {
  const { formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel } = useMapSettings();
  const [tool, setTool] = createSignal<ToolKind | null>(null);

  // Measure: locked vertices of the path; the live leg runs from the last
  // vertex to the cursor.
  const [measurePts, setMeasurePts] = createSignal<Coordinate[]>([]);

  // Circle: the draft being sized, plus the committed circles.
  const [draftCenter, setDraftCenter] = createSignal<Coordinate | null>(null);
  const [draftRadius, setDraftRadius] = createSignal(0);
  const [circles, setCircles] = createSignal<CircleShape[]>([]);

  // Lasso: the polygon vertices being drawn + a caller-supplied tag.
  const [lassoPts, setLassoPts] = createSignal<Coordinate[]>([]);
  const [lassoTag, setLassoTag] = createSignal('');
  const lassoColor = () => (lassoTag() === 'exclude' ? LASSO_EXCLUDE : LASSO_INCLUDE);

  // Cursor position (viewport coords) for the floating readout + live geometry.
  const [cursor, setCursor] = createSignal<{ coord: Coordinate; x: number; y: number } | null>(null);

  // While the radius input is focused we freeze cursor-driven sizing so typing
  // isn't fought by mouse movement.
  const [radiusFocused, setRadiusFocused] = createSignal(false);
  const [panelOpen, setPanelOpen] = createSignal(true);

  let circleId = 0;
  let lastRequestId = -1;

  const setActive = (t: ToolKind | null) => {
    setTool(t);
    props.onActiveChange(t);
  };

  // ─── Tool lifecycle ───
  function startMeasure(coord: Coordinate) {
    setMeasurePts([coord]);
    setCursor(null);
    setActive('measure');
  }

  function startCircle(coord: Coordinate) {
    setDraftCenter(coord);
    setDraftRadius(0);
    setRadiusFocused(false);
    setCursor(null);
    setActive('circle');
  }

  function startLasso(tag: string) {
    setLassoTag(tag);
    setLassoPts([]);
    setCursor(null);
    setActive('lasso');
  }

  /** `r` is the radius when the caller has just set it: the signal shows a write only at the next flush. */
  function commitCircle(r = draftRadius()) {
    const center = draftCenter();
    if (center && r > 0) {
      setCircles((prev) => [...prev, { id: ++circleId, center, radiusKm: Math.round(r * 10) / 10 }]);
    }
    setDraftCenter(null);
    setDraftRadius(0);
    setCursor(null);
    setActive(null);
  }

  // React to context-menu requests.
  createEffect(
    () => props.request(),
    (req) => {
      if (!req || req.id === lastRequestId) return;
      lastRequestId = req.id;
      if (req.tool === 'measure') startMeasure(req.coord!);
      else if (req.tool === 'circle') startCircle(req.coord!);
      else startLasso(req.tag ?? '');
    },
  );

  const api: MapToolsApi = {
    handleClick(coord) {
      const t = tool();
      if (t === 'measure') {
        setMeasurePts((prev) => [...prev, coord]);
      } else if (t === 'circle') {
        const center = draftCenter();
        if (center && !radiusFocused()) {
          const radius = getDistance(center, coord);
          setDraftRadius(radius);
          commitCircle(radius);
        } else commitCircle();
      } else if (t === 'lasso') {
        setLassoPts((prev) => [...prev, coord]);
      }
    },
    handlePointer(coord, x, y) {
      setCursor({ coord, x, y });
      if (tool() === 'circle' && !radiusFocused()) {
        const center = draftCenter();
        if (center) setDraftRadius(getDistance(center, coord));
      }
    },
    finishOrCancel() {
      const t = tool();
      if (t === 'measure') {
        // Keep the drawn path; just stop adding legs.
        setCursor(null);
        setActive(null);
      } else if (t === 'circle') {
        // Discard the in-progress draft.
        setDraftCenter(null);
        setDraftRadius(0);
        setCursor(null);
        setActive(null);
      } else if (t === 'lasso') {
        const pts = lassoPts();
        if (pts.length >= 3) props.onLassoComplete?.(pts, lassoTag());
        setLassoPts([]);
        setCursor(null);
        setActive(null);
      }
    },
  };

  onSettled(() => {
    props.onReady(api);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && tool()) api.finishOrCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  // ─── Derived geometry ───

  // Locked legs + (while measuring) the live leg to the cursor.
  const measureLegs = createMemo(() => {
    const pts = measurePts();
    const arcs: ArcDefinition[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      arcs.push({ start: pts[i], end: pts[i + 1], color: MEASURE_COLOR, opacity: 0.9 });
    }
    return arcs;
  });

  const liveLeg = createMemo(() => {
    if (tool() !== 'measure') return null;
    const pts = measurePts();
    const c = cursor();
    if (pts.length === 0 || !c) return null;
    return { start: pts[pts.length - 1], end: c.coord };
  });

  const measureTotal = createMemo(() => {
    const pts = measurePts();
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) total += getDistance(pts[i], pts[i + 1]);
    const leg = liveLeg();
    if (leg) total += getDistance(leg.start, leg.end);
    return total;
  });

  const liveLegDistance = createMemo(() => {
    const leg = liveLeg();
    return leg ? getDistance(leg.start, leg.end) : 0;
  });

  const draftRingArcs = createMemo(() => (draftCenter() ? ringArcs(draftCenter()!, draftRadius(), CIRCLE_COLOR) : []));

  // Lasso edges (locked vertices + a faint closing edge); the live edge follows the cursor.
  const lassoArcs = createMemo(() => {
    const pts = lassoPts();
    const arcs: ArcDefinition[] = [];
    for (let i = 0; i < pts.length - 1; i++) arcs.push({ start: pts[i], end: pts[i + 1], color: lassoColor(), opacity: 0.9 });
    if (pts.length >= 3) arcs.push({ start: pts[pts.length - 1], end: pts[0], color: lassoColor(), opacity: 0.35 });
    return arcs;
  });
  const lassoLive = createMemo(() => {
    if (tool() !== 'lasso') return null;
    const pts = lassoPts();
    const c = cursor();
    return pts.length === 0 || !c ? null : { start: pts[pts.length - 1], end: c.coord };
  });

  const hasContent = createMemo(() => tool() !== null || measurePts().length > 0 || circles().length > 0);

  function updateCircleRadius(id: number, value: number) {
    const r = Math.max(0.1, value);
    setCircles((prev) => prev.map((c) => (c.id === id ? { ...c, radiusKm: r } : c)));
  }

  function clearMeasure() {
    setMeasurePts([]);
    if (tool() === 'measure') setActive(null);
    setCursor(null);
  }

  function clearCircles() {
    setCircles([]);
  }

  return (
    <>
      {/* ─── Map layers ─── */}

      {/* Persisted circles */}
      <For each={circles()}>
        {(c) => (
          <>
            <BatchedArcLayer id={`tool-circle-${c.id}`} arcs={ringArcs(c.center, c.radiusKm, CIRCLE_COLOR)} width={2} opacity={0.85} resolution={6} />
            <MarkerLayer id={`tool-circle-center-${c.id}`} points={[c.center]} color={CIRCLE_COLOR} size={5} strokeWidth={1} />
          </>
        )}
      </For>

      {/* Draft circle being sized */}
      <Show when={draftCenter()}>
        <BatchedArcLayer id="tool-circle-draft" arcs={draftRingArcs()} width={2} opacity={0.9} resolution={6} />
        <MarkerLayer id="tool-circle-draft-center" points={[draftCenter()!]} color={CIRCLE_COLOR} size={5} strokeWidth={1} />
      </Show>

      {/* Lasso polygon being drawn */}
      <Show when={lassoArcs().length > 0}>
        <BatchedArcLayer id="tool-lasso" arcs={lassoArcs()} width={2} opacity={0.9} resolution={8} />
      </Show>
      <Show when={lassoLive()}>
        <ArcLayer id="tool-lasso-live" start={lassoLive()!.start} end={lassoLive()!.end} color={lassoColor()} width={2} opacity={0.6} dashArray={[2, 2]} />
      </Show>
      <Show when={lassoPts().length > 0}>
        <MarkerLayer id="tool-lasso-pts" points={lassoPts()} color={lassoColor()} size={5} strokeWidth={1} />
      </Show>

      {/* Measure path */}
      <Show when={measureLegs().length > 0}>
        <BatchedArcLayer id="tool-measure-legs" arcs={measureLegs()} width={2.5} opacity={0.9} resolution={10} />
      </Show>
      <Show when={liveLeg()}>
        <ArcLayer id="tool-measure-live" start={liveLeg()!.start} end={liveLeg()!.end} color={MEASURE_COLOR} width={2.5} opacity={0.7} dashArray={[2, 2]} />
      </Show>
      <Show when={measurePts().length > 0}>
        <MarkerLayer id="tool-measure-pts" points={measurePts()} color={MEASURE_COLOR} size={5} strokeWidth={1} />
      </Show>

      {/* ─── Cursor readout ─── */}
      <Show when={cursor() && tool()}>
        {(() => {
          const c = cursor()!;
          return (
            <div
              class="fixed z-[9998] pointer-events-none px-2 py-1 rounded-md text-xs font-medium shadow-lg border"
              style={{
                left: `${c.x + 14}px`,
                top: `${c.y + 14}px`,
                background: 'rgba(17,17,20,0.92)',
                'border-color': tool() === 'measure' ? `${MEASURE_COLOR}66` : `${CIRCLE_COLOR}66`,
                color: tool() === 'measure' ? MEASURE_COLOR : CIRCLE_COLOR,
              }}
            >
              <Show when={tool() === 'measure'}>
                <div>{formatDistance(liveLegDistance())}</div>
                <Show when={measurePts().length > 1}>
                  <div class="opacity-70">total {formatDistance(measureTotal())}</div>
                </Show>
              </Show>
              <Show when={tool() === 'circle'}>
                <div>r = {formatDistance(draftRadius())}</div>
              </Show>
            </div>
          );
        })()}
      </Show>

      {/* ─── Floating panel ─── */}
      <Show when={hasContent()}>
        {/* z-30: must clear page overlays (e.g. the Lab's bottom sheet at z-20) */}
        <div class="absolute bottom-4 left-2 md:left-40 z-30 w-56 max-w-[calc(100vw-16px)] bg-bg-secondary backdrop-blur-xl border border-white/20 rounded-xl shadow-2xl text-text-primary overflow-hidden">
          {/* Header */}
          <button class="w-full px-3 py-2 flex items-center justify-between hover:bg-white/5 transition-colors" onClick={() => setPanelOpen((v) => !v)}>
            <span class="flex items-center gap-1.5 text-[10px] font-semibold text-text-muted uppercase tracking-wider">
              <span class="text-sm">📐</span>
              <span>Map tools</span>
            </span>
            <svg
              class={`w-3 h-3 text-text-muted transition-transform ${panelOpen() ? '' : 'rotate-180'}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          <Show when={panelOpen()}>
            <div class="px-3 pb-2.5 space-y-2.5">
              {/* Active-tool hint — touch has no right-click or Esc, so it
                  gets its own copy and an explicit Done/Cancel button. */}
              <Show when={tool() === 'measure'}>
                <div class="flex items-center justify-between gap-2">
                  <div class="text-[11px] text-text-muted leading-snug" style={{ color: `${MEASURE_COLOR}` }}>
                    {isTouchToolsDevice ? 'Tap to add a point' : 'Click to add a point · right-click or Esc to finish'}
                  </div>
                  <Show when={isTouchToolsDevice}>
                    <button
                      type="button"
                      class="text-[11px] px-2.5 py-1.5 rounded-md bg-white/10 text-text-primary shrink-0"
                      onClick={() => api.finishOrCancel()}
                    >
                      Done
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={tool() === 'circle'}>
                <div class="flex items-center justify-between gap-2">
                  <div class="text-[11px] leading-snug" style={{ color: `${CIRCLE_COLOR}` }}>
                    {isTouchToolsDevice ? 'Move to size, tap to place — or type a radius' : 'Move to size, click to place — or type a radius · Esc cancels'}
                  </div>
                  <Show when={isTouchToolsDevice}>
                    <button
                      type="button"
                      class="text-[11px] px-2.5 py-1.5 rounded-md bg-white/10 text-text-primary shrink-0"
                      onClick={() => api.finishOrCancel()}
                    >
                      Cancel
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={tool() === 'lasso'}>
                <div class="flex items-center justify-between gap-2">
                  <div class="text-[11px] leading-snug" style={{ color: lassoColor() }}>
                    {isTouchToolsDevice
                      ? `Tap to add points (${lassoPts().length})`
                      : `Click to add points · right-click to finish (${lassoPts().length}) · Esc cancels`}
                  </div>
                  <Show when={isTouchToolsDevice}>
                    <button
                      type="button"
                      class="text-[11px] px-2.5 py-1.5 rounded-md bg-white/10 text-text-primary shrink-0"
                      onClick={() => api.finishOrCancel()}
                    >
                      Done
                    </button>
                  </Show>
                </div>
              </Show>

              {/* Draft circle radius input */}
              <Show when={tool() === 'circle' && draftCenter()}>
                <div class="flex items-center gap-1.5">
                  <span class="text-[11px] text-text-secondary flex-shrink-0">Radius</span>
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    class="w-full bg-bg-tertiary border border-white/20 rounded-md px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                    value={draftRadius() ? Math.round(convertDistance(draftRadius()) * 100) / 100 : ''}
                    placeholder={getDistanceUnitLabel()}
                    onFocus={() => setRadiusFocused(true)}
                    onBlur={() => setRadiusFocused(false)}
                    onInput={(e) => setDraftRadius(Math.max(0, kmFromDisplay(Number(e.currentTarget.value) || 0)))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitCircle();
                    }}
                  />
                  <span class="text-[11px] text-text-muted">{getDistanceUnitLabel()}</span>
                  <button class="text-[11px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 transition-colors flex-shrink-0" onClick={() => commitCircle()}>
                    Place
                  </button>
                </div>
              </Show>

              {/* Measurement summary */}
              <Show when={measurePts().length > 0}>
                <div class="space-y-1">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] text-text-secondary flex items-center gap-1.5">
                      <span class="w-2 h-2 rounded-full" style={{ background: MEASURE_COLOR }} />
                      Distance
                    </span>
                    <span class="text-xs font-semibold" style={{ color: MEASURE_COLOR }}>
                      {formatDistance(measureTotal())}
                    </span>
                  </div>
                  <Show when={measurePts().length > 2}>
                    <div class="text-[10px] text-text-muted">{measurePts().length - 1} legs</div>
                  </Show>
                  <button class="text-[11px] text-text-muted hover:text-text-primary transition-colors" onClick={clearMeasure}>
                    Clear measurement
                  </button>
                </div>
              </Show>

              {/* Committed circles */}
              <Show when={circles().length > 0}>
                <div class="space-y-1.5 pt-0.5 border-t border-white/10">
                  <For each={circles()}>
                    {(c, i) => (
                      <div class="flex items-center gap-1.5">
                        <span class="w-2 h-2 rounded-full flex-shrink-0" style={{ background: CIRCLE_COLOR }} />
                        <span class="text-[11px] text-text-secondary flex-shrink-0">#{i() + 1}</span>
                        <input
                          type="number"
                          min="0.1"
                          step="any"
                          class="w-full min-w-0 bg-bg-tertiary border border-white/20 rounded-md px-1.5 py-0.5 text-[11px] text-text-primary focus:outline-none focus:border-accent-blue/50"
                          value={Math.round(convertDistance(c.radiusKm) * 100) / 100}
                          onInput={(e) => updateCircleRadius(c.id, kmFromDisplay(Number(e.currentTarget.value) || 0))}
                        />
                        <span class="text-[10px] text-text-muted flex-shrink-0">{getDistanceUnitLabel()}</span>
                        <button
                          class="text-text-muted hover:text-accent-red transition-colors flex-shrink-0"
                          title="Remove circle"
                          onClick={() => setCircles((prev) => prev.filter((x) => x.id !== c.id))}
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </For>
                  <Show when={circles().length > 1}>
                    <button class="text-[11px] text-text-muted hover:text-text-primary transition-colors" onClick={clearCircles}>
                      Clear all circles
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </>
  );
}
