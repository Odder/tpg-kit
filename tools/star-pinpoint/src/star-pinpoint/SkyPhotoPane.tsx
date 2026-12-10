/**
 * The photo, zoomable, with the sky drawn over it: every detected star, the
 * identified ones (named where they have a name), the constellation figures,
 * and — once there's a fix — the horizon and altitude rings the solve implies.
 * Also where the vertical clues are drawn: drag a line along something that is
 * vertical in the world, click points along a sea horizon, or set the tilt by
 * hand — the Tilt tool (or Ctrl/⌘- or right-drag anywhere, as in Pinpoint):
 * drag up/down and the horizon line follows the pointer; drag sideways and it
 * rotates (0.2°/px). One axis per drag, decided by the first few pixels;
 * Shift for fine control.
 *
 * Everything is drawn in image pixels inside one transformed layer, so the
 * overlays can't drift from the photo; stroke widths and label sizes are
 * divided by the zoom so they stay the same size on screen.
 */

import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import type { StarDetection } from '@tpg-kit/sky';
import type { PixelPoint, VerticalLine } from '@tpg-kit/sky';
import type { SkyLabel, SkyOverlayPath } from '@tpg-kit/sky';

export type SkyTool = 'pan' | 'vertical' | 'horizon' | 'tilt';

export interface FitCurve {
  /** Flat [x, y, …] polylines in image pixels. */
  paths: number[][];
  /** horizon/ring = what all the clues imply; manual = the tilt set by hand. */
  kind: 'horizon' | 'ring' | 'manual' | 'manual-ring';
  label: string;
}

interface Props {
  url: string | null;
  width: number;
  height: number;
  busy: string | null;
  loadError: string | null;
  detections: StarDetection[];
  /** Detection indices the fix used. */
  matched: Set<number>;
  labels: SkyLabel[];
  constellations: SkyOverlayPath[];
  fitCurves: FitCurve[];
  verticals: VerticalLine[];
  horizon: PixelPoint[];
  tool: SkyTool;
  show: { detections: boolean; constellations: boolean; labels: boolean; fit: boolean };
  onFiles: (files: FileList | File[]) => void;
  onAddVertical: (line: VerticalLine) => void;
  onRemoveVertical: (index: number) => void;
  onAddHorizon: (p: PixelPoint) => void;
  onRemoveHorizon: (index: number) => void;
  onExitTool: () => void;
  /** Where a hand-tilt gesture starts from (the current hand tilt, or the best guess); null = can't tilt yet. */
  tiltStart: { pitchDeg: number; rollDeg: number } | null;
  focalPx: number | null;
  /** Where "straight up" lands for the hand tilt — the handle when the horizon is out of frame. */
  manualZenith: { x: number; y: number } | null;
  onTilt: (pitchDeg: number, rollDeg: number) => void;
  accept: string;
}

const MIN_SCALE = 0.02,
  MAX_SCALE = 16;
/** Sideways drag → roll, as in Pinpoint's straighten gesture. */
const ROLL_DEG_PER_PX = 0.2;

export function SkyPhotoPane(props: Props) {
  let box: HTMLDivElement | undefined;
  let fileInput: HTMLInputElement | undefined;
  const [view, setView] = createSignal({ scale: 1, tx: 0, ty: 0 });
  const [dragOver, setDragOver] = createSignal(false);
  const [draft, setDraft] = createSignal<VerticalLine | null>(null);
  let gesture: {
    kind: 'pan' | 'draw' | 'tilt';
    x: number;
    y: number;
    tx: number;
    ty: number;
    moved: boolean;
    axis?: 'x' | 'y' | null;
    pitch0?: number;
    roll0?: number;
    /** The line being drawn, as the handlers have it (the `draft` signal shows it a flush later). */
    line?: VerticalLine;
  } | null = null;
  const [tilting, setTilting] = createSignal(false);
  let fittedUrl: string | null = null;

  const toImage = (clientX: number, clientY: number): PixelPoint => {
    const r = box!.getBoundingClientRect();
    const v = view();
    return { x: (clientX - r.left - v.tx) / v.scale, y: (clientY - r.top - v.ty) / v.scale };
  };

  /** Fits a photo of this size to the pane. */
  function fitTo(width: number, height: number) {
    if (!box || !width) return;
    const r = box.getBoundingClientRect();
    const scale = Math.min(r.width / width, r.height / height) * 0.98;
    setView({ scale, tx: (r.width - width * scale) / 2, ty: (r.height - height * scale) / 2 });
  }
  /** Fits the photo on show (from a handler: the FIT button, the pane changing size). */
  const fit = () => fitTo(props.width, props.height);

  // A new photo is fitted once, when the pane has it: compute reads which photo and its size, apply
  // measures the pane.
  createEffect(
    () => (props.url && props.width ? { url: props.url, width: props.width, height: props.height } : null),
    (photo) => {
      if (!photo || photo.url === fittedUrl) return;
      fittedUrl = photo.url;
      fitTo(photo.width, photo.height);
    },
  );

  onSettled(() => {
    const ro = new ResizeObserver(() => fit());
    if (box) ro.observe(box);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // A line being drawn is dropped: letting go of the pointer adds nothing.
        if (gesture) gesture.line = undefined;
        setDraft(null);
        props.onExitTool();
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      ro.disconnect();
      window.removeEventListener('keydown', key);
    };
  });

  function zoomAt(clientX: number, clientY: number, factor: number) {
    const r = box!.getBoundingClientRect();
    setView((v) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
      const k = scale / v.scale;
      const px = clientX - r.left,
        py = clientY - r.top;
      return { scale, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k };
    });
  }

  const onWheel: JSX.EventHandler<HTMLDivElement, WheelEvent> = (e) => {
    if (!props.url) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
  };

  const onPointerDown: JSX.EventHandler<HTMLDivElement, PointerEvent> = (e) => {
    if (!props.url) return;
    const wantsTilt = props.tool === 'tilt' || e.ctrlKey || e.metaKey || e.button === 2;
    if (e.button === 2 && !(wantsTilt && props.tiltStart && props.focalPx)) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const v = view();
    if (wantsTilt && props.tiltStart && props.focalPx) {
      gesture = {
        kind: 'tilt',
        x: e.clientX,
        y: e.clientY,
        tx: v.tx,
        ty: v.ty,
        moved: false,
        axis: null,
        pitch0: props.tiltStart.pitchDeg,
        roll0: props.tiltStart.rollDeg,
      };
      setTilting(true);
    } else if (props.tool === 'vertical') {
      const p = toImage(e.clientX, e.clientY);
      const line = { a: p, b: p };
      setDraft(line);
      gesture = { kind: 'draw', x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, moved: false, line };
    } else {
      gesture = { kind: 'pan', x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, moved: false };
    }
  };

  const onPointerMove: JSX.EventHandler<HTMLDivElement, PointerEvent> = (e) => {
    if (!gesture) return;
    if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 4) gesture.moved = true;
    if (gesture.kind === 'tilt') {
      const g = gesture;
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (!g.axis) {
        if (Math.hypot(dx, dy) < 6) return;
        g.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
      }
      const fine = e.shiftKey ? 0.25 : 1;
      // Vertical: the horizon follows the pointer — a line moved Δy image px is atan(Δy/f) of pitch.
      if (g.axis === 'y') props.onTilt(g.pitch0! + (Math.atan((dy * fine) / view().scale / props.focalPx!) * 180) / Math.PI, g.roll0!);
      else props.onTilt(g.pitch0!, g.roll0! + dx * ROLL_DEG_PER_PX * fine);
    } else if (gesture.kind === 'pan') {
      const g = gesture;
      setView((v) => ({ ...v, tx: g.tx + e.clientX - g.x, ty: g.ty + e.clientY - g.y }));
    } else if (gesture.line) {
      gesture.line = { a: gesture.line.a, b: toImage(e.clientX, e.clientY) };
      setDraft(gesture.line);
    }
  };

  const onPointerUp: JSX.EventHandler<HTMLDivElement, PointerEvent> = (e) => {
    const g = gesture;
    gesture = null;
    setTilting(false);
    if (!g) return;
    if (g.kind === 'tilt') return;
    if (g.kind === 'draw') {
      const d = g.line;
      setDraft(null);
      if (d && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * view().scale > 12) props.onAddVertical(d);
      return;
    }
    if (!g.moved && props.tool === 'horizon') props.onAddHorizon(toImage(e.clientX, e.clientY));
  };

  const s = () => view().scale;
  const poly = (flat: number[]) => {
    let out = '';
    for (let i = 0; i < flat.length; i += 2) out += `${flat[i].toFixed(1)},${flat[i + 1].toFixed(1)} `;
    return out;
  };
  // Only the brightest get names — a phone sees dozens of faint IAU-named stars.
  const labelled = createMemo(() => props.labels.filter((l) => l.name && (l.planet || l.mag < 3.2)));
  const cursor = () => (tilting() || props.tool === 'tilt' ? 'ns-resize' : props.tool === 'pan' ? (gesture ? 'grabbing' : 'grab') : 'crosshair');

  return (
    <div
      ref={box}
      class={`relative h-full w-full overflow-hidden bg-black select-none touch-none ${dragOver() ? 'ring-2 ring-inset ring-accent-blue' : ''}`}
      style={{ cursor: props.url ? cursor() : 'default' }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        gesture = null;
        setDraft(null);
      }}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer?.files.length) props.onFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        accept={props.accept}
        class="hidden"
        onChange={(e) => {
          if (e.currentTarget.files?.length) props.onFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <Show
        when={props.url}
        fallback={
          <button class="absolute inset-0 grid place-items-center p-6 text-center cursor-pointer w-full" onClick={() => fileInput?.click()}>
            <div class="max-w-md space-y-4">
              <svg class="w-14 h-14 mx-auto text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M11.48 3.5a.56.56 0 011.04 0l2.13 5.11a.56.56 0 00.48.35l5.52.44c.5.04.7.66.32.98l-4.2 3.6a.56.56 0 00-.18.56l1.28 5.39a.56.56 0 01-.84.61l-4.73-2.89a.56.56 0 00-.58 0l-4.73 2.89a.56.56 0 01-.84-.61l1.28-5.39a.56.56 0 00-.18-.56l-4.2-3.6a.56.56 0 01.32-.98l5.52-.44a.56.56 0 00.47-.35z"
                />
              </svg>
              <Show when={!props.busy} fallback={<div class="text-sm text-text-primary animate-pulse">{props.busy}</div>}>
                <div class="text-text-primary font-medium">Drop a night-sky photo here, or click to browse</div>
                <Show when={!props.loadError} fallback={<div class="text-sm text-accent-red">{props.loadError}</div>}>
                  <ol class="text-sm text-text-secondary text-left space-y-1.5 list-decimal list-inside">
                    <li>I find the stars and work out exactly where in the sky the camera pointed</li>
                    <li>Then I need to know which way was up — an iPhone records it, or draw a building edge or mark a sea horizon</li>
                    <li>Up + the stars + the photo's time = where on Earth you stood</li>
                  </ol>
                </Show>
                <div class="text-xs text-text-muted">
                  Works best with the original file (it keeps the time, and on iPhones the tilt). Nothing leaves your browser.
                </div>
                <div class="text-[10px] text-text-muted/70">
                  Stars: ESA Hipparcos · names: IAU WGSN · figures: d3-celestial (Olaf Frohn) · sky maths: astronomy-engine
                </div>
              </Show>
            </div>
          </button>
        }
      >
        <div
          class="absolute top-0 left-0 origin-top-left will-change-transform"
          style={{ transform: `translate(${view().tx}px, ${view().ty}px) scale(${s()})`, width: `${props.width}px`, height: `${props.height}px` }}
        >
          <img src={props.url!} width={props.width} height={props.height} class="block max-w-none pointer-events-none" draggable="false" alt="" />
          <svg class="absolute inset-0 overflow-hidden" width={props.width} height={props.height} viewBox={`0 0 ${props.width} ${props.height}`}>
            <Show when={props.show.constellations}>
              <For each={props.constellations}>
                {(c) => (
                  <g>
                    <For each={c.paths}>
                      {(p) => (
                        <polyline points={poly(p)} fill="none" stroke="#7dd3fc" stroke-opacity="0.55" stroke-width={1.2} vector-effect="non-scaling-stroke" />
                      )}
                    </For>
                    <Show when={props.show.labels && c.label}>
                      <text
                        x={c.label![0]}
                        y={c.label![1]}
                        fill="#7dd3fc"
                        fill-opacity="0.75"
                        font-size={String(12 / s())}
                        font-style="italic"
                        text-anchor="middle"
                      >
                        {c.name}
                      </text>
                    </Show>
                  </g>
                )}
              </For>
            </Show>

            <Show when={props.show.fit}>
              <For each={props.fitCurves.filter((c) => c.kind === 'horizon' || c.kind === 'ring')}>
                {(c) => (
                  <For each={c.paths}>
                    {(p) => (
                      <polyline
                        points={poly(p)}
                        fill="none"
                        stroke="#f59e0b"
                        stroke-opacity={c.kind === 'horizon' ? 0.95 : 0.35}
                        stroke-width={c.kind === 'horizon' ? 2 : 1}
                        stroke-dasharray={c.kind === 'horizon' ? '8 5' : '3 6'}
                        vector-effect="non-scaling-stroke"
                      />
                    )}
                  </For>
                )}
              </For>
            </Show>
            {/* The hand-set tilt: always shown — it's the person's own input */}
            <For each={props.fitCurves.filter((c) => c.kind === 'manual-ring')}>
              {(c) => (
                <For each={c.paths}>
                  {(p) => (
                    <polyline
                      points={poly(p)}
                      fill="none"
                      stroke="#fde047"
                      stroke-opacity="0.45"
                      stroke-width={1}
                      stroke-dasharray="4 5"
                      vector-effect="non-scaling-stroke"
                    />
                  )}
                </For>
              )}
            </For>
            <Show when={props.manualZenith}>
              {(z) => (
                <g>
                  <circle
                    cx={z().x}
                    cy={z().y}
                    r={14 / s()}
                    fill="none"
                    stroke="#000"
                    stroke-opacity="0.6"
                    stroke-width={4}
                    vector-effect="non-scaling-stroke"
                  />
                  <circle cx={z().x} cy={z().y} r={14 / s()} fill="none" stroke="#fde047" stroke-width={2} vector-effect="non-scaling-stroke" />
                  <line
                    x1={z().x - 22 / s()}
                    y1={z().y}
                    x2={z().x + 22 / s()}
                    y2={z().y}
                    stroke="#fde047"
                    stroke-width={1.5}
                    vector-effect="non-scaling-stroke"
                  />
                  <line
                    x1={z().x}
                    y1={z().y - 22 / s()}
                    x2={z().x}
                    y2={z().y + 22 / s()}
                    stroke="#fde047"
                    stroke-width={1.5}
                    vector-effect="non-scaling-stroke"
                  />
                  <text
                    x={z().x + 18 / s()}
                    y={z().y - 18 / s()}
                    fill="#fde047"
                    font-size={String(12 / s())}
                    font-weight="700"
                    paint-order="stroke"
                    stroke="#000"
                    stroke-width={3 / s()}
                  >
                    straight up
                  </text>
                </g>
              )}
            </Show>
            <For each={props.fitCurves.filter((c) => c.kind === 'manual')}>
              {(c) => (
                <For each={c.paths}>
                  {(p) => (
                    <g>
                      <polyline points={poly(p)} fill="none" stroke="#000" stroke-opacity="0.6" stroke-width={4.5} vector-effect="non-scaling-stroke" />
                      <polyline points={poly(p)} fill="none" stroke="#fde047" stroke-width={2.2} vector-effect="non-scaling-stroke" />
                    </g>
                  )}
                </For>
              )}
            </For>

            <Show when={props.show.detections}>
              <For each={props.detections}>
                {(d, i) => (
                  <Show when={!props.matched.has(i())}>
                    <circle
                      cx={d.x}
                      cy={d.y}
                      r={5 / s()}
                      fill="none"
                      stroke="#94a3b8"
                      stroke-opacity="0.6"
                      stroke-width={1}
                      vector-effect="non-scaling-stroke"
                    />
                  </Show>
                )}
              </For>
            </Show>

            <For each={props.labels}>
              {(l) => (
                <circle
                  cx={l.x}
                  cy={l.y}
                  r={(l.planet ? 9 : 7) / s()}
                  fill="none"
                  stroke={l.planet ? '#fbbf24' : '#22d3ee'}
                  stroke-width={1.4}
                  vector-effect="non-scaling-stroke"
                />
              )}
            </For>
            <Show when={props.show.labels}>
              <For each={labelled()}>
                {(l) => (
                  <text
                    x={l.x + 10 / s()}
                    y={l.y - 8 / s()}
                    fill={l.planet ? '#fbbf24' : '#a5f3fc'}
                    font-size={String(12 / s())}
                    font-weight="600"
                    paint-order="stroke"
                    stroke="#000"
                    stroke-width={3 / s()}
                    stroke-opacity="0.6"
                  >
                    {l.name}
                  </text>
                )}
              </For>
            </Show>

            <For each={props.verticals}>
              {(v, i) => (
                <g>
                  <line x1={v.a.x} y1={v.a.y} x2={v.b.x} y2={v.b.y} stroke="#000" stroke-opacity="0.5" stroke-width={4} vector-effect="non-scaling-stroke" />
                  <line x1={v.a.x} y1={v.a.y} x2={v.b.x} y2={v.b.y} stroke="#c084fc" stroke-width={2} vector-effect="non-scaling-stroke" />
                  <text
                    x={(v.a.x + v.b.x) / 2 + 8 / s()}
                    y={(v.a.y + v.b.y) / 2}
                    fill="#e9d5ff"
                    font-size={String(12 / s())}
                    font-weight="700"
                    paint-order="stroke"
                    stroke="#000"
                    stroke-width={3 / s()}
                  >
                    {`V${i() + 1}`}
                  </text>
                </g>
              )}
            </For>
            <Show when={draft()}>
              {(d) => (
                <line
                  x1={d().a.x}
                  y1={d().a.y}
                  x2={d().b.x}
                  y2={d().b.y}
                  stroke="#c084fc"
                  stroke-width={2}
                  stroke-dasharray="6 4"
                  vector-effect="non-scaling-stroke"
                />
              )}
            </Show>
            <For each={props.horizon}>
              {(p) => (
                <g stroke="#2dd4bf" stroke-width={2} vector-effect="non-scaling-stroke">
                  <line x1={p.x - 8 / s()} y1={p.y} x2={p.x + 8 / s()} y2={p.y} vector-effect="non-scaling-stroke" />
                  <line x1={p.x} y1={p.y - 8 / s()} x2={p.x} y2={p.y + 8 / s()} vector-effect="non-scaling-stroke" />
                </g>
              )}
            </For>
          </svg>
        </div>

        {/* Zoom controls — touch screens have no wheel */}
        <div class="absolute bottom-3 right-3 flex flex-col gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <For
            each={
              [
                ['+', 1.4],
                ['−', 1 / 1.4],
              ] as const
            }
          >
            {([label, f]) => (
              <button
                class="w-8 h-8 rounded-lg bg-bg-secondary/90 border border-white/10 text-text-primary text-lg leading-none hover:bg-bg-tertiary"
                onClick={() => {
                  const r = box!.getBoundingClientRect();
                  zoomAt(r.left + r.width / 2, r.top + r.height / 2, f);
                }}
              >
                {label}
              </button>
            )}
          </For>
          <button
            class="w-8 h-8 rounded-lg bg-bg-secondary/90 border border-white/10 text-text-secondary text-[10px] font-semibold hover:bg-bg-tertiary"
            onClick={fit}
            title="Fit the photo"
          >
            FIT
          </button>
        </div>

        <Show when={props.busy}>
          <div class="absolute inset-x-0 top-2 flex justify-center pointer-events-none">
            <div class="bg-bg-secondary/90 border border-white/10 text-text-primary text-xs font-medium px-3 py-1.5 rounded-full shadow-lg animate-pulse">
              {props.busy}
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
