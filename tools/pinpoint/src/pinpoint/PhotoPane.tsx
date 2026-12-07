/**
 * PhotoPane — the photo half of the Pinpoint workspace.
 *
 * Pan/zoom viewer with landmark pins. Click an empty spot to add a landmark,
 * drag a pin to refine it, scroll to zoom (anchored on the cursor).
 *
 * Straightening, the Google Maps way: Ctrl/⌘-drag (or right-drag) tilts with
 * up/down and rotates with sideways movement, one axis per drag; on touch,
 * two fingers twist to rotate and slide to tilt. "Draw two verticals" mode
 * turns drags into guide lines that solve the tilt exactly.
 */

import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { rectifyHomography, recenterH, applyH, invertH, cssMatrix3d, tiltFromVerticals, type PhotoSegment } from '@tpg-kit/pinpoint';
import type { Landmark, LoadedPhoto } from './types';
import { PHOTO_ACCEPT } from '@tpg-kit/pinpoint';

interface PhotoPaneProps {
  photo: LoadedPhoto | null;
  loadError: string | null;
  /** Progress message while a photo is being prepared (e.g. HEIC conversion). */
  busy: string | null;
  /**
   * Vertical "should be here" indicators: for each landmark, the image-x
   * column where the solved solution puts its bearing. A line through the
   * pin = that landmark agrees; an offset line = the residual, visibly.
   */
  alignLines: { id: string; px: number; py: number; color: string }[];
  landmarks: Landmark[];
  selectedId: string | null;
  /** Landmark waiting for its photo position (map-first flow). */
  pendingPhotoId: string | null;
  /**
   * Live "leveled" preview: CSS-warp the photo to undo the camera tilt so the
   * user sees what a dead-level shot would look like. View-only (pins hidden).
   */
  levelPreview?: boolean;
  pitchDeg?: number;
  rollDeg?: number;
  /** Focal length in image px — the perspective distance for the level warp. */
  focalPx?: number;
  principalXPx?: number;
  principalYPx?: number;
  /** Show a draggable horizontal reference line to check the horizon against. */
  showHorizonGuide?: boolean;
  onPhotoClick: (x: number, y: number) => void;
  onMovePin: (id: string, x: number, y: number) => void;
  onSelect: (id: string) => void;
  onFiles: (files: FileList | File[]) => void;
  /** New camera tilt from a gesture on the photo, or from two drawn verticals. */
  onTilt?: (pitchDeg: number, rollDeg: number, how: 'drag' | 'verticals') => void;
  /** "Draw two verticals": plain drags draw guide lines instead of panning. */
  drawingVerticals?: boolean;
  onStopDrawing?: () => void;
}

interface View {
  scale: number;
  tx: number;
  ty: number;
}

const CLICK_SLOP_PX = 5;
/** Straightening gains, per screen pixel of drag (Shift: a quarter). */
const TILT_DEG_PER_PX = 0.1;
const ROLL_DEG_PER_PX = 0.2;
/** Movement before a tilt drag commits to one axis. */
const AXIS_LOCK_PX = 6;
const TILT_LIMIT_DEG = 60;
const TIP_KEY = 'tpg_pinpoint_tilt_tip_seen';
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl';
const COARSE_POINTER = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

function readTipSeen(): boolean {
  try {
    return localStorage.getItem(TIP_KEY) === '1';
  } catch {
    return false;
  }
}

const signedDeg = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}°`;

export function PhotoPane(props: PhotoPaneProps) {
  let containerRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  const [view, setView] = createSignal<View>({ scale: 1, tx: 0, ty: 0 });
  const [dragOver, setDragOver] = createSignal(false);
  /** Screen-space y of the draggable horizon reference line (null = centre). */
  const [guideY, setGuideY] = createSignal<number | null>(null);
  let guideDragging = false;
  let imgRef: HTMLImageElement | undefined;
  let loupeRef: HTMLCanvasElement | undefined;
  // Gesture bookkeeping (not reactive — pointermove runs at frame rate).
  let pointer: {
    mode: 'pan' | 'pin' | 'tilt' | 'twist' | 'guide';
    pinId?: string;
    startX: number;
    startY: number;
    startView: View;
    moved: boolean;
    /** Tilt/twist: the tilt when the gesture began, and the committed axis. */
    pitch0?: number;
    roll0?: number;
    axis?: 'x' | 'y' | null;
    /** Twist: finger-pair angle tracking (unwrapped across ±180°). */
    lastAngle?: number;
    turned?: number;
    midY0?: number;
    /** Guide: which line and which end is being drawn or moved. */
    guide?: number;
    end?: 'a' | 'b';
  } | null = null;
  const touches = new Map<number, { x: number; y: number }>();
  let userTouchedView = false;
  let fittedUrl: string | null = null;

  /** Two-verticals guide lines, in original photo px. They belong to the photo they were drawn on: a new photo starts with none. */
  const [guides, setGuides] = createSignal<PhotoSegment[]>(() => {
    void props.photo?.url;
    return [];
  });
  /** Original-px point under a guide end being dragged — feeds the loupe. */
  const [loupeAt, setLoupeAt] = createSignal<{ x: number; y: number } | null>(null);
  const [modHeld, setModHeld] = createSignal(false);
  const [hovering, setHovering] = createSignal(false);
  /** The axis an active straighten gesture drives; 'both' for two fingers. */
  const [tiltAxis, setTiltAxis] = createSignal<'x' | 'y' | 'both' | 'pending' | null>(null);
  const [tipSeen, setTipSeen] = createSignal(readTipSeen());

  const canTilt = () => !!props.onTilt && !!props.focalPx;
  /** Straighten HUD + grid: while the key is held over the photo, or mid-gesture. */
  const straightening = () => tiltAxis() !== null || (hovering() && modHeld() && !!props.onTilt);

  function markTipSeen() {
    if (tipSeen()) return;
    setTipSeen(true);
    try {
      localStorage.setItem(TIP_KEY, '1');
    } catch {}
  }

  function emitTilt(pitch: number, roll: number) {
    const clamp = (v: number) => Math.max(-TILT_LIMIT_DEG, Math.min(TILT_LIMIT_DEG, Math.round(v * 10) / 10));
    props.onTilt?.(clamp(pitch), clamp(roll), 'drag');
  }

  function twoFingers(): { angle: number; midY: number } | null {
    if (touches.size < 2) return null;
    const [a, b] = [...touches.values()];
    return { angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, midY: (a.y + b.y) / 2 };
  }

  onSettled(() => {
    const isMod = (e: KeyboardEvent) => e.key === 'Control' || e.key === 'Meta';
    const down = (e: KeyboardEvent) => {
      if (isMod(e)) setModHeld(true);
      if (e.key === 'Escape' && props.drawingVerticals) props.onStopDrawing?.();
    };
    const up = (e: KeyboardEvent) => {
      if (isMod(e)) setModHeld(false);
    };
    const blur = () => setModHeld(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  });

  // The loupe: original pixels around the guide end, 4× and unwarped. Compute reads where the end
  // is, apply draws.
  createEffect(loupeAt, (at) => {
    const ctx = loupeRef?.getContext('2d');
    if (!at || !ctx || !imgRef) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 120, 120);
    ctx.drawImage(imgRef, at.x - 15, at.y - 15, 30, 30, 0, 0, 120, 120);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(60, 0);
    ctx.lineTo(60, 120);
    ctx.moveTo(0, 60);
    ctx.lineTo(120, 60);
    ctx.stroke();
  });

  function fitToContainer() {
    const p = props.photo;
    if (!p || !containerRef) return;
    const cw = containerRef.clientWidth;
    const ch = containerRef.clientHeight;
    if (cw < 10 || ch < 10) return;
    const scale = Math.min(cw / p.width, ch / p.height) * 0.98;
    setView({
      scale,
      tx: (cw - p.width * scale) / 2,
      ty: (ch - p.height * scale) / 2,
    });
  }

  // Fit whenever a new photo arrives; refit on container resize until the
  // user has taken over the view.
  createEffect(
    () => props.photo?.url ?? null,
    (url) => {
      if (!url || url === fittedUrl) return;
      fittedUrl = url;
      userTouchedView = false;
      // Wait a frame so the container has its final size.
      requestAnimationFrame(fitToContainer);
    },
  );

  onSettled(() => {
    const observer = new ResizeObserver(() => {
      if (!userTouchedView) fitToContainer();
    });
    if (containerRef) observer.observe(containerRef);
    return () => observer.disconnect();
  });

  function clientToImage(clientX: number, clientY: number): { x: number; y: number } {
    const rect = containerRef!.getBoundingClientRect();
    const v = view();
    return {
      x: (clientX - rect.left - v.tx) / v.scale,
      y: (clientY - rect.top - v.ty) / v.scale,
    };
  }

  function clampToImage(pt: { x: number; y: number }): { x: number; y: number } {
    const p = props.photo!;
    return {
      x: Math.max(0, Math.min(p.width, pt.x)),
      y: Math.max(0, Math.min(p.height, pt.y)),
    };
  }

  function handleWheel(e: WheelEvent) {
    if (!props.photo || !containerRef) return;
    e.preventDefault();
    userTouchedView = true;
    const rect = containerRef.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    setView((v) => {
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const scale = Math.max(0.02, Math.min(24, v.scale * factor));
      const px = (mx - v.tx) / v.scale;
      const py = (my - v.ty) / v.scale;
      return { scale, tx: mx - px * scale, ty: my - py * scale };
    });
  }

  /** Original photo px → container px (through the leveled warp). */
  function toScreen(pt: { x: number; y: number }): { x: number; y: number } | null {
    const local = toLocal(pt.x, pt.y);
    if (!local) return null;
    const v = view();
    return { x: local.x * v.scale + v.tx, y: local.y * v.scale + v.ty };
  }

  /** A drag in "draw two verticals": grab a line end, or start a new line. */
  function startGuide(e: PointerEvent) {
    const rect = containerRef!.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const base = { startX: e.clientX, startY: e.clientY, startView: view(), moved: false };
    const current = guides();
    for (let i = 0; i < current.length; i++) {
      for (const end of ['a', 'b'] as const) {
        const s = toScreen(current[i][end]);
        if (s && Math.hypot(s.x - sx, s.y - sy) < 14) {
          pointer = { mode: 'guide', guide: i, end, ...base };
          return;
        }
      }
    }
    const local = clientToImage(e.clientX, e.clientY);
    const orig = toOriginal(local.x, local.y);
    if (!orig) return;
    const pt = clampToImage(orig);
    // A third line replaces the oldest: there are only ever two.
    const next = [...current.slice(current.length >= 2 ? 1 : 0), { a: pt, b: pt }];
    setGuides(next);
    pointer = { mode: 'guide', guide: next.length - 1, end: 'b', ...base };
  }

  function finishGuides() {
    setLoupeAt(null);
    // Drop stray taps — a guide needs some length to say anything.
    const kept = guides().filter((g) => {
      const a = toScreen(g.a),
        b = toScreen(g.b);
      return a && b && Math.hypot(a.x - b.x, a.y - b.y) > 12;
    });
    setGuides(kept);
    const p = props.photo;
    if (kept.length < 2 || !p || !props.focalPx) return;
    const t = tiltFromVerticals(kept[0], kept[1], props.focalPx, props.principalXPx ?? p.width / 2, props.principalYPx ?? p.height / 2);
    if (t) props.onTilt?.(Math.round(t.pitchDeg * 100) / 100, Math.round(t.rollDeg * 100) / 100, 'verticals');
  }

  function handlePointerDown(e: PointerEvent, pinId?: string) {
    if (!props.photo) return;
    e.preventDefault();
    if (pinId) e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const base = { startX: e.clientX, startY: e.clientY, startView: view(), moved: false };
    const tilt0 = { pitch0: props.pitchDeg ?? 0, roll0: props.rollDeg ?? 0 };

    // A second finger turns whatever the first was doing into a twist.
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pair = twoFingers();
      if (pair && canTilt()) {
        pointer = { mode: 'twist', ...base, ...tilt0, lastAngle: pair.angle, turned: 0, midY0: pair.midY };
        setTiltAxis('both');
        markTipSeen();
        return;
      }
    }
    // Ctrl/⌘ or the right button: straighten, Google Maps style.
    if ((e.ctrlKey || e.metaKey || e.button === 2) && canTilt()) {
      pointer = { mode: 'tilt', ...base, ...tilt0, axis: null };
      setTiltAxis('pending');
      markTipSeen();
      return;
    }
    if (e.button === 2) return;
    if (props.drawingVerticals && !pinId) {
      startGuide(e);
      return;
    }
    pointer = { mode: pinId ? 'pin' : 'pan', pinId, ...base };
    if (pinId) props.onSelect(pinId);
  }

  function handlePointerMove(e: PointerEvent) {
    if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (!pointer || !props.photo) return;
    const dx = e.clientX - pointer.startX;
    const dy = e.clientY - pointer.startY;
    const fine = e.shiftKey ? 0.25 : 1;

    if (pointer.mode === 'twist') {
      const pair = twoFingers();
      if (!pair) return;
      // Unwrap so a twist through ±180° keeps turning the same way.
      const step = ((pair.angle - pointer.lastAngle! + 540) % 360) - 180;
      pointer.lastAngle = pair.angle;
      pointer.turned! += step;
      emitTilt(pointer.pitch0! - (pair.midY - pointer.midY0!) * TILT_DEG_PER_PX, pointer.roll0! + pointer.turned!);
      return;
    }
    if (pointer.mode === 'tilt') {
      // One axis per drag: the first few pixels decide which.
      if (!pointer.axis) {
        if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
        pointer.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        setTiltAxis(pointer.axis);
      }
      // Up opens the top (more pitch); right turns the photo clockwise.
      if (pointer.axis === 'y') emitTilt(pointer.pitch0! - dy * TILT_DEG_PER_PX * fine, pointer.roll0!);
      else emitTilt(pointer.pitch0!, pointer.roll0! + dx * ROLL_DEG_PER_PX * fine);
      return;
    }
    if (pointer.mode === 'guide') {
      const local = clientToImage(e.clientX, e.clientY);
      const orig = toOriginal(local.x, local.y);
      if (!orig) return;
      const pt = clampToImage(orig);
      const i = pointer.guide!;
      setGuides((gs) => gs.map((g, k) => (k === i ? { ...g, [pointer!.end!]: pt } : g)));
      setLoupeAt(pt);
      return;
    }

    if (Math.hypot(dx, dy) > CLICK_SLOP_PX) pointer.moved = true;
    if (!pointer.moved) return;
    if (pointer.mode === 'pan') {
      userTouchedView = true;
      setView({
        scale: pointer.startView.scale,
        tx: pointer.startView.tx + dx,
        ty: pointer.startView.ty + dy,
      });
    } else if (pointer.pinId) {
      const local = clientToImage(e.clientX, e.clientY);
      const orig = toOriginal(local.x, local.y);
      if (orig) {
        const pt = clampToImage(orig);
        props.onMovePin(pointer.pinId, pt.x, pt.y);
      }
    }
  }

  function handlePointerUp(e: PointerEvent, cancelled = false) {
    touches.delete(e.pointerId);
    if (!pointer) return;
    const mode = pointer.mode;
    if (mode === 'twist' || mode === 'tilt') {
      // Lifting one of two fingers ends the twist; the other waits for a fresh touch.
      pointer = null;
      setTiltAxis(null);
      return;
    }
    if (mode === 'guide') {
      pointer = null;
      finishGuides();
      return;
    }
    const wasClick = !pointer.moved && !cancelled;
    pointer = null;
    if (wasClick && mode === 'pan' && props.photo) {
      const local = clientToImage(e.clientX, e.clientY);
      const orig = toOriginal(local.x, local.y);
      if (orig && orig.x >= 0 && orig.x <= props.photo.width && orig.y >= 0 && orig.y <= props.photo.height) {
        props.onPhotoClick(orig.x, orig.y);
      }
    }
  }

  function zoomBy(factor: number) {
    if (!containerRef || !props.photo) return;
    userTouchedView = true;
    const cw = containerRef.clientWidth;
    const ch = containerRef.clientHeight;
    setView((v) => {
      const scale = Math.max(0.02, Math.min(24, v.scale * factor));
      const px = (cw / 2 - v.tx) / v.scale;
      const py = (ch / 2 - v.ty) / v.scale;
      return { scale, tx: cw / 2 - px * scale, ty: ch / 2 - py * scale };
    });
  }

  const pinScreenPos = (lm: Landmark): { x: number; y: number } | null => {
    // A pin whose landmark has just lost its place on the photo (another photo's size) has none.
    const local = lm.pixel ? toLocal(lm.pixel.x, lm.pixel.y) : null;
    if (!local) return null; // rectified off to infinity (steep tilt) — hide it
    const v = view();
    return { x: local.x * v.scale + v.tx, y: local.y * v.scale + v.ty };
  };

  function guideDown(e: PointerEvent) {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    guideDragging = true;
  }
  function guideMove(e: PointerEvent) {
    if (!guideDragging || !containerRef) return;
    const rect = containerRef.getBoundingClientRect();
    setGuideY(Math.max(0, Math.min(rect.height, e.clientY - rect.top)));
  }
  function guideUp() {
    guideDragging = false;
  }

  /**
   * The rectifying homography (tilted-photo px → leveled px) for the current
   * tilt, when the leveled working surface is on. Null when off or no focal.
   * The SAME matrix drives the image warp, the overlay positions and the
   * click-mapping, so the picture and the maths can't disagree.
   */
  const rectifyH = createMemo(() => {
    const p = props.photo;
    if (!props.levelPreview || !props.focalPx || !p) return null;
    const H = rectifyHomography(props.pitchDeg ?? 0, props.rollDeg ?? 0, props.focalPx, props.principalXPx ?? p.width / 2, props.principalYPx ?? p.height / 2);
    // Pivot the rectification around the photo centre so it doesn't drift up
    // or down the canvas as the tilt changes.
    return recenterH(H, p.width / 2, p.height / 2);
  });
  const rectifyHinv = createMemo(() => {
    const H = rectifyH();
    return H ? invertH(H) : null;
  });

  /** Original photo px → container-local px (leveled when the surface is on). */
  const toLocal = (x: number, y: number): { x: number; y: number } | null => {
    const H = rectifyH();
    return H ? applyH(H, x, y) : { x, y };
  };
  /** Container-local px → original photo px (inverts the rectification). */
  const toOriginal = (x: number, y: number): { x: number; y: number } | null => {
    const Hi = rectifyHinv();
    return Hi ? applyH(Hi, x, y) : { x, y };
  };

  /** CSS transform for the photo `<img>` — the leveled warp, or none. */
  const imgTransform = () => {
    const H = rectifyH();
    return H ? { transform: cssMatrix3d(H), 'transform-origin': '0 0' } : undefined;
  };

  return (
    <div
      ref={containerRef}
      class={`relative w-full h-full overflow-hidden bg-black/50 select-none ${
        props.photo ? (straightening() && canTilt() ? 'cursor-move' : 'cursor-crosshair') : ''
      } ${dragOver() ? 'ring-2 ring-inset ring-accent-blue' : ''}`}
      style={{ 'touch-action': 'none' }}
      onWheel={handleWheel}
      onPointerDown={(e) => handlePointerDown(e)}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => handlePointerUp(e)}
      onPointerCancel={(e) => handlePointerUp(e, true)}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onContextMenu={(e) => {
        // Right-drag straightens the photo — keep the browser menu out of it.
        if (props.photo) e.preventDefault();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer?.files?.length) props.onFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={PHOTO_ACCEPT}
        class="hidden"
        onChange={(e) => {
          if (e.currentTarget.files?.length) props.onFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />

      <Show
        when={props.photo}
        fallback={
          <button class="absolute inset-0 grid place-items-center p-6 text-center cursor-pointer w-full" onClick={() => fileInputRef?.click()}>
            <div class="max-w-sm space-y-4">
              <svg class="w-14 h-14 mx-auto text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <Show when={!props.busy} fallback={<div class="text-sm text-text-primary animate-pulse">{props.busy}</div>}>
                <div class="text-text-primary font-medium">Drop a photo here, or click to browse</div>
                <Show when={!props.loadError} fallback={<div class="text-sm text-accent-red">{props.loadError}</div>}>
                  <ol class="text-sm text-text-secondary text-left space-y-1.5 list-decimal list-inside">
                    <li>Upload a photo — I'll read the camera's field of view from its EXIF</li>
                    <li>Click landmarks you recognize, here and on the map</li>
                    <li>The sight lines cross where the photo was taken</li>
                  </ol>
                </Show>
                <div class="text-xs text-text-muted">
                  JPEG, HEIC, PNG, WebP, AVIF, TIFF, JPEG XL, or camera RAW — DNG, CR2/CR3, NEF, ARW, RAF, ORF, RW2, PEF (I use the camera's embedded preview).
                  You can also paste an image from the clipboard.
                </div>
              </Show>
            </div>
          </button>
        }
      >
        {(photo) => (
          <>
            <div
              class="absolute top-0 left-0 origin-top-left will-change-transform"
              style={{
                transform: `translate(${view().tx}px, ${view().ty}px) scale(${view().scale})`,
                width: `${photo().width}px`,
                height: `${photo().height}px`,
              }}
            >
              <img
                ref={imgRef}
                src={photo().url}
                alt={photo().fileName}
                draggable="false"
                class="w-full h-full pointer-events-none will-change-transform"
                style={imgTransform()}
              />
            </div>

            {/* Pin overlay — screen-space so badges stay crisp at any zoom.
                On the leveled surface every position is mapped through H, so
                the align lines stand vertical and the pins follow the photo. */}
            <div class="absolute inset-0 pointer-events-none overflow-hidden">
              {/* Solution alignment lines: columns of constant bearing. Every solve makes them anew: a line is kept by its landmark. */}
              <For each={props.alignLines} keyed={(line) => line.id}>
                {(line) => (
                  <Show when={toLocal(line().px, line().py)}>
                    {(p) => {
                      const v = () => view();
                      return (
                        <div
                          class="absolute w-px inset-y-0"
                          style={{
                            left: `${p().x * v().scale + v().tx}px`,
                            background: `repeating-linear-gradient(to bottom, ${line().color} 0 7px, transparent 7px 12px)`,
                            opacity: 0.75,
                          }}
                        />
                      );
                    }}
                  </Show>
                )}
              </For>
              <For each={props.landmarks.filter((lm) => lm.pixel)}>
                {(lm) => {
                  const idx = () => props.landmarks.indexOf(lm);
                  return (
                    <Show when={pinScreenPos(lm)}>
                      {(pos) => (
                        <div
                          class={`absolute cursor-grab active:cursor-grabbing ${props.drawingVerticals ? 'pointer-events-none' : 'pointer-events-auto'}`}
                          style={{ left: `${pos().x}px`, top: `${pos().y}px` }}
                          title={lm.name || `Landmark ${idx() + 1}`}
                          onPointerDown={(e) => handlePointerDown(e, lm.id)}
                        >
                          {/* Exact-point crosshair */}
                          <div class="absolute -translate-x-1/2 -translate-y-1/2">
                            <div class="w-3.5 h-px bg-white/90" />
                            <div class="w-px h-3.5 bg-white/90 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
                          </div>
                          {/* Numbered badge above the point */}
                          <div
                            class={`absolute -translate-x-1/2 -translate-y-[26px] w-[22px] h-[22px] rounded-full grid place-items-center
                                text-[11px] font-bold text-white border-2 shadow-lg
                                ${props.selectedId === lm.id ? 'border-white scale-110' : 'border-white/70'}
                                ${!lm.coord ? 'animate-pulse' : ''}`}
                            style={{ 'background-color': lm.color }}
                          >
                            {idx() + 1}
                          </div>
                        </div>
                      )}
                    </Show>
                  );
                }}
              </For>
            </div>

            {/* Straightening grid: screen-space, so verticals can be judged against it */}
            <Show when={straightening() && canTilt()}>
              <div
                class="absolute inset-0 pointer-events-none opacity-40"
                style={{
                  'background-image':
                    'linear-gradient(to right, rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.5) 1px, transparent 1px)',
                  'background-size': '48px 48px',
                  'background-position': 'center center',
                }}
              />
            </Show>

            {/* Two-verticals guide lines (original px, drawn through the warp) */}
            <Show when={props.drawingVerticals}>
              <svg class="absolute inset-0 w-full h-full pointer-events-none overflow-visible">
                <For each={guides()}>
                  {(g) => (
                    <Show when={toScreen(g.a) && toScreen(g.b) ? [toScreen(g.a)!, toScreen(g.b)!] : null}>
                      {(ends) => (
                        <g>
                          <line
                            x1={ends()[0].x}
                            y1={ends()[0].y}
                            x2={ends()[1].x}
                            y2={ends()[1].y}
                            stroke="rgba(0,0,0,0.6)"
                            stroke-width="4"
                            stroke-linecap="round"
                          />
                          <line x1={ends()[0].x} y1={ends()[0].y} x2={ends()[1].x} y2={ends()[1].y} stroke="#22d3ee" stroke-width="2" stroke-linecap="round" />
                          <For each={ends()}>{(p) => <circle cx={p.x} cy={p.y} r="6" fill="#0f0f1a" stroke="#22d3ee" stroke-width="2" />}</For>
                        </g>
                      )}
                    </Show>
                  )}
                </For>
              </svg>
              <canvas
                ref={loupeRef}
                width="120"
                height="120"
                class="absolute right-2 top-12 rounded-full border-2 border-cyan-400 bg-black shadow-xl pointer-events-none"
                style={{ display: loupeAt() ? 'block' : 'none' }}
              />
              <div class="absolute inset-x-0 top-0 py-2 pl-2 pr-24 flex justify-center pointer-events-none">
                <div class="flex items-center gap-2 bg-cyan-500/90 text-white text-xs font-medium pl-3 pr-1 py-1 rounded-full shadow-lg pointer-events-auto max-w-full min-w-0">
                  <span class="truncate">
                    {guides().length === 0
                      ? 'Draw along an edge that’s vertical in real life — a building corner, a pole'
                      : guides().length === 1
                        ? 'Now a second vertical edge, ideally across the photo'
                        : 'Leveled from your two lines — drag their ends to fine-tune'}
                  </span>
                  <button
                    class="shrink-0 px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => props.onStopDrawing?.()}
                  >
                    Done
                  </button>
                </div>
              </div>
            </Show>

            {/* Straighten readout while the key is held or a gesture runs */}
            <Show when={straightening()}>
              <div class="absolute inset-x-0 bottom-2 pointer-events-none flex justify-center">
                <div class="flex items-center gap-3 bg-bg-secondary/90 backdrop-blur-sm border border-cyan-400/60 text-text-secondary text-xs font-mono px-3 py-1.5 rounded-full shadow-lg">
                  <Show when={canTilt()} fallback={<span class="font-sans">Set a field of view first — straightening needs it</span>}>
                    <span class={tiltAxis() === 'y' || tiltAxis() === 'both' ? 'text-cyan-300' : ''}>↕ tilt {signedDeg(props.pitchDeg ?? 0)}</span>
                    <span class={tiltAxis() === 'x' || tiltAxis() === 'both' ? 'text-cyan-300' : ''}>↔ rotate {signedDeg(props.rollDeg ?? 0)}</span>
                  </Show>
                </div>
              </div>
            </Show>

            {/* First-photo tip: straightening is invisible until you know it */}
            <Show when={!tipSeen() && canTilt() && !props.busy && !straightening() && !props.drawingVerticals}>
              <div class="absolute inset-x-0 bottom-2 flex justify-center pointer-events-none px-12">
                <div class="flex items-center gap-2 bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary text-xs pl-3 pr-1 py-1 rounded-full shadow-lg pointer-events-auto max-w-full">
                  <span class="truncate">
                    {COARSE_POINTER
                      ? 'Straighten with two fingers: twist to rotate, slide up or down to tilt'
                      : `Hold ${MOD_KEY} and drag to straighten: up and down tilts, sideways rotates`}
                  </span>
                  <button
                    class="shrink-0 w-5 h-5 grid place-items-center rounded-full text-text-muted hover:text-text-primary hover:bg-white/10"
                    title="Got it"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={markTipSeen}
                  >
                    ×
                  </button>
                </div>
              </div>
            </Show>

            {/* Draggable horizontal reference line to check the horizon against */}
            <Show when={props.showHorizonGuide}>
              <div
                class="absolute left-0 right-0 h-4 -translate-y-1/2 z-10 cursor-ns-resize pointer-events-auto flex items-center"
                style={{ top: guideY() != null ? `${guideY()}px` : '50%' }}
                onPointerDown={guideDown}
                onPointerMove={guideMove}
                onPointerUp={guideUp}
                title="Drag to the horizon — a level shot keeps the horizon on this line"
              >
                <div class="w-full border-t border-dashed border-amber-400/80" />
                <span class="absolute right-1 -top-4 text-[10px] text-amber-300 bg-black/50 px-1 rounded pointer-events-none">horizon</span>
              </div>
            </Show>

            {/* Leveled working-surface badge (the drawing banner speaks for itself) */}
            <Show when={props.levelPreview && !props.drawingVerticals}>
              <div class="absolute top-2 left-2 pointer-events-none">
                <div class="bg-cyan-500/90 text-white text-xs font-medium px-2.5 py-1 rounded-full shadow-lg">Leveled view — click &amp; edit here</div>
              </div>
            </Show>

            {/* Replacing the photo with a HEIC/TIFF/RAW: decoding progress */}
            <Show when={props.busy}>
              <div class="absolute inset-x-0 bottom-2 pointer-events-none flex justify-center">
                <div class="bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary text-xs px-3 py-1.5 rounded-full shadow-lg animate-pulse">
                  {props.busy}
                </div>
              </div>
            </Show>

            {/* Pending map-first landmark: full-pane hint tint */}
            <Show when={props.pendingPhotoId && !props.drawingVerticals}>
              <div class="absolute inset-x-0 top-0 p-2 pointer-events-none flex justify-center">
                <div class="bg-accent-blue/90 text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg">Click that landmark's spot in the photo</div>
              </div>
            </Show>

            {/* Viewer controls */}
            <div class="absolute bottom-2 right-2 flex flex-col gap-1">
              <button
                class="w-8 h-8 grid place-items-center rounded-lg bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary hover:bg-bg-secondary text-sm"
                title="Zoom in"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => zoomBy(1.5)}
              >
                +
              </button>
              <button
                class="w-8 h-8 grid place-items-center rounded-lg bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary hover:bg-bg-secondary text-sm"
                title="Zoom out"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => zoomBy(1 / 1.5)}
              >
                −
              </button>
              <button
                class="w-8 h-8 grid place-items-center rounded-lg bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary hover:bg-bg-secondary"
                title="Fit photo to view"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  userTouchedView = false;
                  fitToContainer();
                }}
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
                  />
                </svg>
              </button>
            </div>

            {/* Replace photo */}
            <div class="absolute top-2 right-2">
              <button
                class="px-2.5 py-1.5 rounded-lg bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-xs text-text-secondary hover:text-text-primary hover:bg-bg-secondary flex items-center gap-1.5"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => fileInputRef?.click()}
                title="Replace the photo"
              >
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                Replace
              </button>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
