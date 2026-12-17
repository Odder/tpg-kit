/**
 * Pinpoint — find where a photo was taken.
 *
 * Upload a photo (EXIF gives the field of view), match landmarks between the
 * photo and the map, and the sight lines cross at the camera position. All
 * the working is drawn on the map — rays, construction arcs, FOV wedge — so
 * the conclusion is easy to share and check.
 */

import { createEffect, createMemo, createSignal, createStore, For, onSettled, Show } from 'solid-js';
import { Map } from '@tpg-kit/map';
import { useMapContext } from '@tpg-kit/map';
import { Button } from '@tpg-kit/ui';
import { Input } from '@tpg-kit/ui';
import type { ContextMenuExtraOption } from '@tpg-kit/map';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { solvePinpoint, calibrateFov, explainPinpoint, predictLandmarkCone, hfovToFocalPx, fovFitIsTrustworthy, CONE_CONFIDENCE, compassPose, compassView, compassLandmarkCone, type PinpointSolution } from '@tpg-kit/pinpoint';
import { MathsModal } from './pinpoint/MathsModal';
import { PhotoInfoModal } from './pinpoint/PhotoInfoModal';
import { summarizeExif, type PhotoExif } from '@tpg-kit/pinpoint';
import { estimateHfov, hfovFromEquivFocal, hfovFromSensor } from '@tpg-kit/pinpoint';
import { loadLensProfile, saveLensProfile, clearLensProfile } from '@tpg-kit/browser/photos';
import {
  loadCameraProfiles,
  saveCameraProfile,
  deleteCameraProfile,
  profileHfov,
  describeProfile,
  type CameraProfile,
} from '@tpg-kit/browser/photos';
import { openPhoto, PhotoLoadError, type OpenedPhoto } from '@tpg-kit/browser/photos';
import { PHOTO_ACCEPT, isPhotoCandidate } from '@tpg-kit/pinpoint';
import { SENSOR_FORMATS } from '@tpg-kit/pinpoint';
import { renderAnnotatedPhoto, downloadBlob, type AnnotateMapView, type AnnotatePin } from '@tpg-kit/browser/photos';
import { PhotoPane } from './pinpoint/PhotoPane';
import { PinpointMapLayers } from './pinpoint/PinpointMapLayers';
import { landmarkColor, formatHeading, formatMeters, sessionFileName, type Landmark, type LoadedPhoto } from './pinpoint/types';
import type { Coordinate } from '@tpg-kit/base';
import { photoDecoder } from '@tpg-kit/shell/photos';
import { installedSite } from '@tpg-kit/shell';
import { displayFromKm, getDistanceUnitLabel, kmFromDisplay } from '@tpg-kit/shell/settings';

const PIN_ICON = 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z';

const VIEW_DEPTH_KEY = 'tpg_pinpoint_view_depth_km';

function loadViewDepthKm(): number | null {
  try {
    const v = parseFloat(localStorage.getItem(VIEW_DEPTH_KEY) ?? '');
    return isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** The four ways to set the field of view — shown one at a time. */
const FOV_MODES = [
  { id: 'exif', label: 'From photo', title: 'Detected from the photo’s camera info on import' },
  { id: 'preset', label: 'Preset', title: 'A saved or newly built camera + lens' },
  { id: 'manual', label: 'Manual', title: 'Type the FOV, or a 35mm-equivalent focal length' },
  { id: 'fit', label: 'Auto', title: 'Fit the FOV to your landmarks automatically' },
] as const;

/** Where Auto starts when no FOV has been set: a typical phone main camera / normal lens. */
const AUTO_START_FOV_DEG = 60;

export function Pinpoint() {
  const [photo, setPhoto] = createSignal<LoadedPhoto | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [exif, setExif] = createSignal<PhotoExif | null>(null);

  const [fovDeg, setFovDeg] = createSignal<number | null>(null);
  const [fovSource, setFovSource] = createSignal('');
  const [fovOpen, setFovOpen] = createSignal(false);
  /**
   * How the field of view is being set — the FOV control shows only the active
   * mode's inputs so it never overwhelms:
   *   'exif'   — detected from the photo's camera info on import
   *   'preset' — a saved / newly-built camera + lens
   *   'manual' — typed FOV or 35mm-equivalent focal length
   *   'fit'    — "Auto": fit the FOV to the landmarks
   */
  type FovMode = 'exif' | 'preset' | 'manual' | 'fit';
  const [fovMode, setFovMode] = createSignal<FovMode>('exif');
  /** The EXIF-detected FOV + its description, so 'From photo' can be restored. */
  const [exifFovSource, setExifFovSource] = createSignal('');
  // Saved camera/lens presets + the "set up a camera" builder.
  const [cameraProfiles, setCameraProfiles] = createSignal<CameraProfile[]>(loadCameraProfiles());
  const [builderOpen, setBuilderOpen] = createSignal(false);
  const [bSensor, setBSensor] = createSignal('fullFrame');
  const [bFocal, setBFocal] = createSignal('');
  const [bCustomW, setBCustomW] = createSignal('');
  const [bCustomH, setBCustomH] = createSignal('');
  const [bName, setBName] = createSignal('');
  /** Radial lens-distortion coefficient k₁ (0 = ideal pinhole). */
  const [k1, setK1] = createSignal(0);
  /** Camera tilt in degrees — pitch (up +) and roll (clockwise +). 0/0 = level. */
  const [tilt, setTilt] = createSignal<{ pitch: number; roll: number }>({ pitch: 0, roll: 0 });
  const [tiltSource, setTiltSource] = createSignal('');
  const [tiltOpen, setTiltOpen] = createSignal(false);
  /** The leveled working surface (on by default) + a horizontal horizon guide. */
  const [levelPreview, setLevelPreview] = createSignal(true);
  const [horizonGuide, setHorizonGuide] = createSignal(false);
  /** "Draw two verticals" on the photo — drags draw guide lines that solve the tilt. */
  const [drawingVerticals, setDrawingVerticals] = createSignal(false);
  const isTilted = () => tilt().pitch !== 0 || tilt().roll !== 0;
  /** Optical centre in displayed px (null = image centre) — off-centre crops move it. */
  const [principal, setPrincipal] = createSignal<{ x?: number; y?: number } | null>(null);
  /** Aspect hints at an unrecorded crop — FOV is rough, calibration should co-fit the centre. */
  const [cropSuspected, setCropSuspected] = createSignal(false);
  /** Raw EXIF-derived HFOV for this photo (before any saved lens profile). */
  const [exifFov, setExifFov] = createSignal<number | null>(null);
  /** True when a saved per-camera calibration is currently applied. */
  const [profileActive, setProfileActive] = createSignal(false);

  const [landmarks, setLandmarks] = createStore<Landmark[]>([]);
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  /** Landmark placed on the photo, waiting for its map position. */
  const [pendingMapId, setPendingMapId] = createSignal<string | null>(null);
  /** Landmark placed on the map, waiting for its photo position. */
  const [pendingPhotoId, setPendingPhotoId] = createSignal<string | null>(null);

  const [showRays, setShowRays] = createSignal(true);
  const [showArcs, setShowArcs] = createSignal(true);
  const [showWedge, setShowWedge] = createSignal(true);
  const [showAlign, setShowAlign] = createSignal(true);
  /** View depth in km — sizes the FOV wedge and the search cones on the map;
   *  null = automatic (scaled from the farthest landmark). */
  const [viewDepthKm, setViewDepthKm] = createSignal<number | null>(loadViewDepthKm());

  function updateViewDepth(km: number | null) {
    setViewDepthKm(km);
    try {
      if (km) localStorage.setItem(VIEW_DEPTH_KEY, String(km));
      else localStorage.removeItem(VIEW_DEPTH_KEY);
    } catch {}
  }
  const [detailsOpen, setDetailsOpen] = createSignal(false);
  const [mathsOpen, setMathsOpen] = createSignal(false);
  const [infoOpen, setInfoOpen] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const [flyToBounds, setFlyToBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  const [flyToPoint, setFlyToPoint] = createSignal<{ center: Coordinate; zoom: number } | null>(null);
  let importInputRef: HTMLInputElement | undefined;
  let landmarkListRef: HTMLDivElement | undefined;
  let autoFitted = false;
  /** Live MapLibre instance, handed up by MapCaptureBridge for PNG export. */
  let liveMap: import('maplibre-gl').Map | null = null;

  const solveObservations = () =>
    landmarks
      .filter((l) => l.pixel && l.coord)
      .map((l) => ({ id: l.id, px: l.pixel!.x, py: l.pixel!.y, coord: l.coord! }));

  const completeCount = () => landmarks.filter((l) => l.pixel && l.coord).length;

  /** Build a solve input at an explicit FOV — the one place the knobs live. */
  const buildInput = (fov: number) => {
    const p = photo();
    if (!p) return null;
    return {
      observations: solveObservations(),
      hfovDeg: fov,
      imageWidthPx: p.width,
      imageHeightPx: p.height,
      distortionK1: k1(),
      principalXPx: principal()?.x,
      principalYPx: principal()?.y,
      pitchDeg: tilt().pitch || undefined,
      rollDeg: tilt().roll || undefined,
    };
  };

  /** Auto with nothing set starts from an assumed FOV rather than waiting for one. */
  const fovAssumed = () => fovMode() === 'fit' && fovDeg() === null;

  /** The FOV before any auto fit: the one that was set, or Auto's assumed start. */
  const fixedFov = (): number | null => (fovAssumed() ? AUTO_START_FOV_DEG : fovDeg());

  // "FoV: Auto" — the RMS-minimising FOV, found by co-fitting it against the
  // landmarks. Deliberately seeded from the FIXED FOV (not the effective one)
  // so it never feeds on its own output; returns null when the geometry can't
  // pin the FOV down (large sigma), leaving the fixed value in charge.
  const autoFov = createMemo<number | null>(() => {
    if (fovMode() !== 'fit') return null;
    const fixed = fixedFov();
    if (!fixed || completeCount() < 4) return null;
    const input = buildInput(fixed);
    if (!input) return null;
    // Auto fits ONLY the FOV — a stable, predictable "slide it to min RMS".
    // Co-fitting lens distortion or the optical centre adds parameters that
    // can't be separated from the FOV on far / narrow-angle scenes and make
    // the estimate lurch; those stay opt-in via the result-card suggestion.
    // An assumed start is just a guess, so it may travel to any lens (a 5°
    // telephoto or a 110° ultra-wide); a set FOV stays within ×2 of itself.
    const cal = calibrateFov(input, { wide: fovAssumed() });
    if (!cal) return null;
    return fovFitIsTrustworthy(cal, fixed) ? Math.round(cal.hfovDeg * 100) / 100 : null;
  });

  /** The FOV actually used: the auto fit when it resolved, else the fixed value. */
  const effectiveFov = (): number | null => {
    const a = autoFov();
    return fovMode() === 'fit' && a !== null ? a : fixedFov();
  };

  /** Label on the toolbar FOV chip — a plain accessor so it stays reactive. */
  const fovChipLabel = (): string => {
    const f = effectiveFov();
    if (f === null) return 'Set FOV';
    const auto = fovMode() === 'fit' && autoFov() !== null;
    return `${auto ? '⌁ ' : ''}FOV ${f.toFixed(f < 15 ? 2 : 1)}°${fovAssumed() && !auto ? '?' : ''}`;
  };

  /** Where the FOV in use came from, for tooltips and the result card. */
  const fovSourceLabel = (): string => {
    if (fovMode() !== 'fit') return fovSource();
    const start = fovAssumed() ? `Assumed ${AUTO_START_FOV_DEG}° to start` : fovSource();
    return autoFov() !== null ? `${start} · auto-fitted to the landmarks` : start;
  };

  /** The solve input shared by every consumer, so the knobs can't drift. */
  const baseInput = () => {
    const fov = effectiveFov();
    return fov ? buildInput(fov) : null;
  };

  const solution = createMemo<PinpointSolution | null>(() => {
    const input = baseInput();
    if (!input) return null;
    const depth = viewDepthKm();
    return solvePinpoint({ ...input, viewDepthM: depth ? depth * 1000 : undefined });
  });

  const solved = () => {
    const s = solution();
    return s?.status === 'solved' ? s : null;
  };

  // FOV cross-check: co-fit the FOV with the position and see whether the
  // landmarks support a correction. Clustered landmarks (similar bearing AND
  // distance) carry almost no FOV information — that surfaces as a large
  // sigma here, and we refuse to suggest anything we can't actually resolve.
  const fovCheck = createMemo(() => {
    const input = baseInput();
    const p = photo();
    const fov = effectiveFov();
    if (!input || !p || !fov || !solved() || completeCount() < 4) return null;
    const cal = calibrateFov(input, {
      // With 6+ landmarks, also co-fit the radial lens distortion.
      fitDistortion: completeCount() >= 6,
      // Co-fit the optical centre when a crop is in play: either one we've
      // read from metadata (refine it) or one the aspect merely hints at.
      fitPrincipal: (cropSuspected() || principal() !== null) && completeCount() >= 6,
    });
    if (!cal) return null;
    const reliable = cal.sigmaHfovDeg < fov * 0.08;
    const fovSignificant =
      reliable && Math.abs(cal.hfovDeg - fov) > Math.max(2 * cal.sigmaHfovDeg, fov * 0.004);
    const k1Reliable = cal.k1 !== undefined && cal.sigmaK1 !== undefined && cal.sigmaK1 < 0.05;
    const k1Significant =
      k1Reliable && Math.abs(cal.k1! - k1()) > Math.max(2 * cal.sigmaK1!, 0.01);
    const currentCx = principal()?.x ?? p.width / 2;
    const cxReliable =
      cal.principalXPx !== undefined &&
      cal.sigmaPrincipalPx !== undefined &&
      cal.sigmaPrincipalPx < p.width * 0.05;
    const cxSignificant =
      cxReliable &&
      Math.abs(cal.principalXPx! - currentCx) > Math.max(2 * cal.sigmaPrincipalPx!, p.width * 0.005);
    const significant =
      (fovSignificant || k1Significant || cxSignificant) &&
      cal.rmsAfterDeg < cal.rmsBeforeDeg * 0.85;
    return { ...cal, reliable, significant, k1Significant, cxSignificant, currentFov: fov };
  });

  // The solve's working, for the "show me the maths" modal.
  const explanation = createMemo(() => {
    const input = baseInput();
    if (!input || !solved()) return null;
    return explainPinpoint(input);
  });

  // A starting guess from the photo's own GPS + compass heading, drawn on the
  // map only until the landmarks solve the real pose — never fed into the
  // solve or used to judge it (see compassPose in solver.ts).
  const compass = createMemo(() => {
    if (solved()) return null;
    const meta = exif();
    const pose = meta ? compassPose(meta) : null;
    const fov = effectiveFov();
    if (!pose || !fov) return null;
    const depth = viewDepthKm();
    const view = compassView(pose, fov, {
      viewDepthM: depth ? depth * 1000 : undefined,
      placed: landmarks.filter((l) => l.coord).map((l) => l.coord!),
    });
    return view ? { pose, ...view } : null;
  });

  // Search cones (80% confidence): once the origin is solved, each landmark
  // that's been clicked on the photo but not yet placed on the map gets a
  // shaded cone showing where it should be — click inside it. Before that,
  // the compass guess (when the photo has one) gives a rougher cone.
  const searchCones = createMemo(() => {
    const sol = solved();
    const input = baseInput();
    const pending = landmarks.filter((l) => l.pixel && !l.coord);
    if (pending.length === 0 || !input) return [];
    if (!sol) {
      const guess = compass();
      if (!guess) return [];
      return pending.flatMap((lm) => {
        const cone = compassLandmarkCone(guess.pose, input, lm.pixel!, guess.reachM);
        return cone ? [{ id: lm.id, color: lm.color, polygon: cone.polygon, estimate: true }] : [];
      });
    }
    const cal = fovCheck();
    const fovScaleSigma =
      cal?.reliable ? cal.sigmaHfovDeg / cal.currentFov : undefined;
    const depth = viewDepthKm();
    return pending.flatMap((lm) => {
      const cone = predictLandmarkCone(
        input,
        sol,
        { x: lm.pixel!.x, y: lm.pixel!.y },
        { fovScaleSigma, lengthM: depth ? depth * 1000 : undefined }
      );
      return cone ? [{ id: lm.id, color: lm.color, polygon: cone.polygon, estimate: false }] : [];
    });
  });

  // Vertical "should be here" columns on the photo, from the solved bearings.
  const alignLines = createMemo(() => {
    const sol = solved();
    const p = photo();
    if (!sol || !p || !showAlign()) return [];
    return sol.residuals
      .filter((r) => isFinite(r.predictedPx) && r.predictedPx >= 0 && r.predictedPx <= p.width)
      .map((r) => {
        const lm = landmarks.find((l) => l.id === r.id);
        return {
          id: r.id,
          px: r.predictedPx,
          py: lm?.pixel?.y ?? p.height / 2,
          color: lm?.color ?? '#ffffff',
        };
      });
  });

  // Focal length in pixels for the current FOV — the bridge between the tilt
  // angles and image pixels (horizon overlay, horizon-mark reading).
  const focalPx = () => {
    const p = photo();
    const fov = fixedFov();
    return p && fov ? hfovToFocalPx(fov, p.width) : null;
  };

  function applyCalibratedFov() {
    const cal = fovCheck();
    if (!cal) return;
    setFovDeg(Math.round(cal.hfovDeg * 100) / 100);
    // The lens correction as it will be: the signal shows a new one a flush from now.
    let nextK1 = k1();
    if (cal.k1Significant && cal.k1 !== undefined) {
      nextK1 = Math.round(cal.k1 * 1000) / 1000;
      setK1(nextK1);
      setFovSource(
        `Calibrated against ${completeCount()} landmarks, incl. lens distortion (was ${cal.currentFov.toFixed(2)}°).`
      );
    } else {
      setFovSource(
        `Calibrated against ${completeCount()} landmarks (was ${cal.currentFov.toFixed(2)}°).`
      );
    }
    // A calibrated optical centre corrects an off-centre crop.
    if (cal.cxSignificant && cal.principalXPx !== undefined) {
      setPrincipal({ x: Math.round(cal.principalXPx), y: principal()?.y });
    }
    // Remember the correction for this camera+lens+zoom, so the next photo
    // from it starts out already calibrated. Never from cropped photos —
    // the crop fraction is per-photo, not a property of the lens.
    const meta = exif();
    const rawFov = exifFov();
    if (meta && rawFov && !meta.crop && !cropSuspected()) {
      saveLensProfile(meta, { fovScale: cal.hfovDeg / rawFov, k1: nextK1 || undefined });
      setProfileActive(true);
    }
  }

  /** Switch the FOV input mode, restoring the detected value for 'From photo'. */
  function selectFovMode(mode: FovMode) {
    setFovMode(mode);
    if (mode === 'exif') {
      const ev = exifFov();
      if (ev != null) {
        setFovDeg(Math.round(ev * 100) / 100);
        setFovSource(exifFovSource() || 'From the photo’s camera info.');
      }
    }
  }

  function forgetLensProfile() {
    const meta = exif();
    if (meta) clearLensProfile(meta);
    setProfileActive(false);
    const rawFov = exifFov();
    if (rawFov) {
      setFovDeg(Math.round(rawFov * 100) / 100);
      setK1(0);
      setFovSource('From EXIF — saved camera calibration removed.');
    }
  }

  // ── Camera / lens presets ──────────────────────────────────────────────

  /** Resolve the builder's sensor selection to physical dimensions. */
  function builderSensor(): { widthMm: number; heightMm: number; label: string; equiv: boolean } | null {
    const sel = bSensor();
    if (sel === 'equiv') return { widthMm: 36, heightMm: 24, label: '35mm-equivalent', equiv: true };
    if (sel === 'custom') {
      const w = parseFloat(bCustomW());
      const h = parseFloat(bCustomH());
      return isFinite(w) && w > 0 && isFinite(h) && h > 0
        ? { widthMm: w, heightMm: h, label: 'custom', equiv: false }
        : null;
    }
    const s = SENSOR_FORMATS[sel as keyof typeof SENSOR_FORMATS];
    return s ? { widthMm: s.widthMm, heightMm: s.heightMm, label: s.label, equiv: false } : null;
  }

  /** Live HFOV the builder would produce for the current photo, or null. */
  const builderHfov = createMemo(() => {
    const p = photo();
    const spec = builderSensor();
    const focal = parseFloat(bFocal());
    if (!p || !spec || !(focal > 0)) return null;
    return profileHfov(
      { focalMm: focal, sensorWidthMm: spec.widthMm, sensorHeightMm: spec.heightMm } as CameraProfile,
      p.width,
      p.height
    );
  });

  function applyCameraProfile(profile: CameraProfile) {
    const p = photo();
    if (!p) return;
    const deg = profileHfov(profile, p.width, p.height);
    setFovDeg(Math.round(deg * 100) / 100);
    setProfileActive(false);
    setFovSource(`From your “${profile.name}” preset (${describeProfile(profile)}).`);
  }

  function saveCurrentCamera() {
    const spec = builderSensor();
    const focal = parseFloat(bFocal());
    if (!spec || !(focal > 0)) return;
    const name = bName().trim() || `${focal}mm · ${spec.label}`;
    const profile: CameraProfile = {
      id: crypto.randomUUID(),
      name,
      sensorWidthMm: spec.widthMm,
      sensorHeightMm: spec.heightMm,
      sensorLabel: spec.label,
      focalMm: focal,
      equiv: spec.equiv,
      updatedAt: new Date().toISOString(),
    };
    setCameraProfiles(saveCameraProfile(profile));
    applyCameraProfile(profile);
    setBuilderOpen(false);
    setBName('');
    setBFocal('');
  }

  /** Tilt set on the photo itself — by Ctrl/right/two-finger drag, or two drawn verticals. */
  function tiltFromPhoto(pitch: number, roll: number, how: 'drag' | 'verticals') {
    setTilt({ pitch, roll });
    setTiltSource(how === 'verticals' ? 'From the two vertical edges you drew.' : 'Set by dragging on the photo.');
    // The leveled view is how the result shows — make sure it's on.
    if (!levelPreview() && focalPx()) setLevelPreview(true);
  }

  function startDrawingVerticals() {
    setTiltOpen(false);
    if (focalPx()) setLevelPreview(true);
    setDrawingVerticals(true);
  }

  function removeCameraProfile(id: string) {
    setCameraProfiles(deleteCameraProfile(id));
  }

  // ── Photo loading ──────────────────────────────────────────────────────

  /** Bumped per load, so a slow decode can't land on top of a newer photo. */
  let loadSeq = 0;

  async function loadPhotoFile(file: File) {
    const seq = ++loadSeq;
    setLoadError(null);
    let opened: OpenedPhoto;
    try {
      // HEIC/TIFF decoding, RAW previews and orientation all happen in here.
      opened = await openPhoto(file, (message) => {
        if (seq === loadSeq) setBusy(message);
      }, photoDecoder());
    } catch (err) {
      if (seq === loadSeq) {
        setLoadError(
          err instanceof PhotoLoadError
            ? err.message
            : `I couldn't open ${file.name} — export it as JPEG and try again.`
        );
      }
      return;
    } finally {
      if (seq === loadSeq) setBusy(null);
    }
    const { url, width, height } = opened;
    if (seq !== loadSeq) {
      URL.revokeObjectURL(url);
      return;
    }
    const prev = photo();
    if (prev) URL.revokeObjectURL(prev.url);
    // A different photo makes the pixel positions meaningless; keep the
    // map coordinates and names, they're usually still the same landmarks.
    if (prev && (prev.width !== width || prev.height !== height)) {
      setLandmarks((list) => {
        for (const l of list) l.pixel = null;
      });
      if (landmarks.length > 0) setPendingPhotoId(landmarks[0]?.id ?? null);
    }
    setPhoto({
      url,
      width,
      height,
      fileName: file.name,
      fileSize: file.size,
      format: opened.format,
      fromPreview: opened.fromPreview,
      readMetadata: opened.readMetadata,
    });
    setK1(0); // lens correction is per-photo
    setPrincipal(null);
    setCropSuspected(false);
    setTilt({ pitch: 0, roll: 0 }); // tilt is per-photo
    setTiltSource('');
    setDrawingVerticals(false);
    setLevelPreview(true);
    setFovMode('exif'); // a fresh photo starts from its own camera info
    setExifFovSource('');
    autoFitted = false;
    void opened.meta.then((meta) => {
      if (seq !== loadSeq) return;
      setExif(meta);
      // Device pose, when the file carries one (rare — GPano panoramas etc.).
      if (meta && (meta.pitchDeg !== undefined || meta.rollDeg !== undefined)) {
        setTilt({ pitch: meta.pitchDeg ?? 0, roll: meta.rollDeg ?? 0 });
        setTiltSource('From the photo’s recorded device pose.');
      }
      const est = meta ? estimateHfov(meta, width, height) : null;
      setExifFov(est?.hfovDeg ?? null);
      setCropSuspected(!!est?.cropSuspected);
      setPrincipal(
        est && (est.principalXPx !== undefined || est.principalYPx !== undefined)
          ? { x: est.principalXPx, y: est.principalYPx }
          : null
      );
      // Lens profiles describe the FULL frame — a cropped photo would both
      // mis-apply and poison them, so skip profiles entirely for crops.
      const cropInvolved = !!(meta?.crop || est?.cropSuspected);
      const profile = meta && est && !cropInvolved ? loadLensProfile(meta) : null;
      if (est && profile) {
        // This camera+lens+zoom was calibrated before — start corrected.
        setFovDeg(Math.round(est.hfovDeg * profile.fovScale * 100) / 100);
        setK1(profile.k1 ?? 0);
        setProfileActive(true);
        const src = `From your saved calibration for this camera (EXIF ${est.hfovDeg.toFixed(2)}°, corrected).`;
        setFovSource(src);
        setExifFovSource(src);
      } else if (est) {
        setFovDeg(Math.round(est.hfovDeg * 10) / 10);
        setProfileActive(false);
        setFovSource(`From the photo — ${est.source}.`);
        setExifFovSource(`From the photo — ${est.source}.`);
      } else {
        setProfileActive(false);
        if (fovDeg() === null) setFovSource('');
        setExifFovSource('');
      }
      // Only now — with the FOV settled too — can the compass guess be drawn: once
      // what this wrote has landed, since the guess is read from the memos.
      onSettled(() => {
        if (seq === loadSeq) frameLocation();
      });
    });
  }

  /**
   * When the photo knows where it was taken, show it: fly to its compass
   * guess, or just its GPS marker. Once per photo, on load — after that the
   * view is the user's (and a solve frames itself, see fitAll).
   */
  function frameLocation() {
    if (solved()) return;
    const guess = compass();
    if (guess) {
      const lats = guess.wedge.map((c) => c.lat);
      const lngs = guess.wedge.map((c) => c.lng);
      const bounds: [Coordinate, Coordinate] = [
        { lat: Math.min(...lats), lng: Math.min(...lngs) },
        { lat: Math.max(...lats), lng: Math.max(...lngs) },
      ];
      // Clear first, so reloading the same photo still flies back to it. The map
      // flies when its target changes, and two writes in one flush are no change:
      // the target is set once the clearing has landed.
      setFlyToBounds(null);
      onSettled(() => {
        setFlyToBounds(bounds);
      });
      return;
    }
    const gps = exif()?.gps;
    if (gps) {
      const center = { lat: gps.lat, lng: gps.lng };
      setFlyToPoint(null);
      onSettled(() => {
        setFlyToPoint({ center, zoom: 14 });
      });
    }
  }

  function handleFiles(files: FileList | File[]) {
    const file = Array.from(files).find(isPhotoCandidate);
    if (file) void loadPhotoFile(file);
    else setLoadError("That doesn't look like an image file.");
  }

  onSettled(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (file) void loadPhotoFile(file);
    };
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('paste', onPaste);
      const p = photo();
      if (p) URL.revokeObjectURL(p.url);
    };
  });

  // ── Landmark operations ────────────────────────────────────────────────

  function updateLandmark(id: string, patch: Partial<Landmark>) {
    setLandmarks((list) => {
      const lm = list.find((l) => l.id === id);
      if (lm) Object.assign(lm, patch);
    });
  }

  function addFromPhoto(x: number, y: number) {
    const pending = pendingPhotoId();
    if (pending) {
      updateLandmark(pending, { pixel: { x, y } });
      setPendingPhotoId(null);
      setSelectedId(pending);
      // If it still lacks a map position, ask for it next.
      const lm = landmarks.find((l) => l.id === pending);
      if (lm && !lm.coord) setPendingMapId(pending);
      return;
    }
    const lm: Landmark = {
      id: crypto.randomUUID(),
      name: '',
      color: landmarkColor(landmarks.length),
      pixel: { x, y },
      coord: null,
      coordText: '',
    };
    setLandmarks((list) => {
      list.push(lm);
    });
    setSelectedId(lm.id);
    setPendingMapId(lm.id);
  }

  function placeOnMap(id: string, coord: Coordinate) {
    updateLandmark(id, { coord, coordText: formatCoordinate(coord.lat, coord.lng, 6) });
    if (pendingMapId() === id) setPendingMapId(null);
    setSelectedId(id);
  }

  function handleMapClick(coord: Coordinate) {
    const id = pendingMapId() ?? landmarks.find((l) => l.pixel && !l.coord)?.id;
    if (id) placeOnMap(id, coord);
  }

  function addFromMap(coord: Coordinate) {
    const lm: Landmark = {
      id: crypto.randomUUID(),
      name: '',
      color: landmarkColor(landmarks.length),
      pixel: null,
      coord,
      coordText: formatCoordinate(coord.lat, coord.lng, 6),
    };
    setLandmarks((list) => {
      list.push(lm);
    });
    setSelectedId(lm.id);
    if (photo()) setPendingPhotoId(lm.id);
  }

  function removeLandmark(id: string) {
    setLandmarks((list) => {
      const at = list.findIndex((l) => l.id === id);
      if (at >= 0) list.splice(at, 1);
      list.forEach((l, i) => {
        l.color = landmarkColor(i);
      });
    });
    if (pendingMapId() === id) setPendingMapId(null);
    if (pendingPhotoId() === id) setPendingPhotoId(null);
    if (selectedId() === id) setSelectedId(null);
  }

  function clearAll() {
    setLandmarks(() => []);
    setPendingMapId(null);
    setPendingPhotoId(null);
    setSelectedId(null);
  }

  const contextMenuOptions = createMemo<ContextMenuExtraOption[]>(() => {
    const options: ContextMenuExtraOption[] = [];
    const pending = pendingMapId();
    if (pending) {
      const idx = landmarks.findIndex((l) => l.id === pending);
      options.push({
        label: `Place landmark ${idx + 1} here`,
        icon: PIN_ICON,
        action: (coord) => placeOnMap(pending, coord),
      });
    }
    options.push({
      label: 'Add landmark here',
      icon: PIN_ICON,
      action: (coord) => addFromMap(coord),
    });
    return options;
  });

  // ── View helpers ───────────────────────────────────────────────────────

  /** The corners around everything placed: the landmarks, the solved camera, the photo's GPS tag. Null with fewer than two. */
  const allBounds = (): [Coordinate, Coordinate] | null => {
    const coords = landmarks.flatMap((l) => (l.coord ? [{ lat: l.coord.lat, lng: l.coord.lng }] : []));
    const cam = solved()?.camera;
    if (cam) coords.push(cam);
    const gps = exif()?.gps;
    if (gps) coords.push(gps);
    if (coords.length < 2) return null;
    return [
      { lat: Math.min(...coords.map((c) => c.lat)), lng: Math.min(...coords.map((c) => c.lng)) },
      { lat: Math.max(...coords.map((c) => c.lat)), lng: Math.max(...coords.map((c) => c.lng)) },
    ];
  };

  function fitAll() {
    const bounds = allBounds();
    if (bounds) setFlyToBounds(bounds);
  }

  // Fly to the answer once, the first time a solve appears. After that the
  // view is the user's — the Fit button re-frames on demand. It stays an effect:
  // the Fit button and a photo's own location send the map somewhere too. Compute
  // reads the frame while a solve is waiting for one (apply reads no store).
  createEffect(
    () => (solved() && !autoFitted ? { bounds: allBounds() } : null),
    (first) => {
      if (!first || autoFitted) return;
      autoFitted = true;
      if (first.bounds) setFlyToBounds(first.bounds);
    },
  );

  // A newly added landmark lands at the bottom of the list, which scrolls —
  // bring it into view so the coordinate field is right there.
  createEffect(
    () => landmarks.length,
    (count, before = 0) => {
      if (count > before) {
        requestAnimationFrame(() => {
          landmarkListRef?.scrollTo({ top: landmarkListRef.scrollHeight, behavior: 'smooth' });
        });
      }
    },
  );

  const mapHint = () => {
    if (!photo()) return null;
    if (pendingMapId()) {
      const idx = landmarks.findIndex((l) => l.id === pendingMapId());
      const cone = searchCones().find((c) => c.id === pendingMapId());
      if (cone?.estimate) {
        return `Landmark ${idx + 1} is probably in its shaded cone — a GPS + compass guess`;
      }
      return cone
        ? `Landmark ${idx + 1} should be inside its shaded cone (${CONE_CONFIDENCE}) — click it there`
        : `Now click the same spot on the map to place landmark ${idx + 1} — or paste its coordinates below`;
    }
    if (solution()?.status === 'locus') {
      return 'Two landmarks narrow it to the red line — add a third to pin the exact spot';
    }
    const guess = compass();
    if (guess && showWedge()) {
      const spread = `±${Math.round(guess.spreadDeg)}°${guess.pose.magnetic ? ', magnetic' : ''}`;
      return `Green wedge: the photo’s own GPS + compass guess (${spread}) — until 3 landmarks`;
    }
    return null;
  };

  const photoHint = () => {
    if (!photo() || landmarks.length > 0 || pendingPhotoId() || drawingVerticals()) return null;
    return 'Click a recognizable point in the photo — a spire, a corner, a mast…';
  };

  // ── Export / import ────────────────────────────────────────────────────

  function exportJson() {
    const p = photo();
    const data = {
      app: 'tpg-pinpoint',
      version: 1,
      hfovDeg: effectiveFov(),
      distortionK1: k1() !== 0 ? k1() : undefined,
      principalXPx: principal()?.x,
      principalYPx: principal()?.y,
      pitchDeg: tilt().pitch || undefined,
      rollDeg: tilt().roll || undefined,
      image: p ? { width: p.width, height: p.height, name: p.fileName } : null,
      landmarks: landmarks.map((l) => ({
        name: l.name || undefined,
        x: l.pixel?.x,
        y: l.pixel?.y,
        lat: l.coord?.lat,
        lng: l.coord?.lng,
      })),
    };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), sessionFileName(p?.fileName));
  }

  function importJson(file: File) {
    void file.text().then((text) => {
      try {
        const data = JSON.parse(text);
        const rawList = Array.isArray(data.landmarks) ? data.landmarks : [];
        const imported: Landmark[] = rawList.map((raw: any, i: number) => {
          const lat = Number(raw.lat);
          const lng = Number(raw.lng ?? raw.lon); // PoC files used `lon`
          const x = Number(raw.x);
          const y = Number(raw.y);
          const coord = isFinite(lat) && isFinite(lng) ? { lat, lng } : null;
          return {
            id: crypto.randomUUID(),
            name: typeof raw.name === 'string' ? raw.name : '',
            color: landmarkColor(i),
            pixel: isFinite(x) && isFinite(y) ? { x, y } : null,
            coord,
            coordText: coord ? formatCoordinate(coord.lat, coord.lng, 6) : '',
          };
        });
        setLandmarks(() => imported);
        setPendingMapId(null);
        setPendingPhotoId(null);
        const fov = Number(data.hfovDeg ?? data.hfov);
        if (isFinite(fov) && fov > 0 && fov < 170) {
          setFovDeg(fov);
          setFovSource('From an imported session.');
        }
        const importedK1 = Number(data.distortionK1);
        setK1(isFinite(importedK1) && Math.abs(importedK1) < 0.5 ? importedK1 : 0);
        const importedPitch = Number(data.pitchDeg);
        const importedRoll = Number(data.rollDeg);
        const okPitch = isFinite(importedPitch) && Math.abs(importedPitch) < 80;
        const okRoll = isFinite(importedRoll) && Math.abs(importedRoll) < 80;
        if (okPitch || okRoll) {
          setTilt({ pitch: okPitch ? importedPitch : 0, roll: okRoll ? importedRoll : 0 });
          setTiltSource('From an imported session.');
        } else {
          setTilt({ pitch: 0, roll: 0 });
          setTiltSource('');
        }
        const importedPx = Number(data.principalXPx);
        const importedPy = Number(data.principalYPx);
        setPrincipal(
          isFinite(importedPx) || isFinite(importedPy)
            ? {
                x: isFinite(importedPx) ? importedPx : undefined,
                y: isFinite(importedPy) ? importedPy : undefined,
              }
            : null
        );
      } catch {
        setLoadError('Could not read that JSON file.');
      }
    });
  }

  /**
   * Snapshot the map canvas plus the DOM markers (which don't live on the
   * WebGL canvas). Capture must happen synchronously inside a render frame —
   * MapLibre clears the drawing buffer right after presenting.
   */
  function captureMapView(): Promise<AnnotateMapView | null> {
    const m = liveMap;
    if (!m) return Promise.resolve(null);
    return new Promise((resolve) => {
      const bail = setTimeout(() => resolve(null), 3000);
      try {
        m.once('render', () => {
          clearTimeout(bail);
          try {
            const canvas = m.getCanvas();
            const dataUrl = canvas.toDataURL('image/png');
            const ratio = canvas.width / canvas.clientWidth;
            const pins: AnnotatePin[] = [];
            landmarks.forEach((lm, i) => {
              if (!lm.coord) return;
              const pt = m.project([lm.coord.lng, lm.coord.lat]);
              pins.push({
                x: pt.x * ratio,
                y: pt.y * ratio,
                color: lm.color,
                label: String(i + 1),
              });
            });
            const sol = solved();
            if (sol) {
              const pt = m.project([sol.camera.lng, sol.camera.lat]);
              pins.push({ x: pt.x * ratio, y: pt.y * ratio, color: '#ef4444', label: '📷' });
            }
            resolve({ dataUrl, pins });
          } catch {
            resolve(null);
          }
        });
        m.triggerRepaint();
      } catch {
        clearTimeout(bail);
        resolve(null);
      }
    });
  }

  async function exportPng() {
    const p = photo();
    if (!p) return;
    const mapView = await captureMapView();
    const sol = solved();
    const footer = sol
      ? `Estimated camera: ${formatCoordinate(sol.camera.lat, sol.camera.lng, 6)}` +
        (sol.uncertaintyM ? ` (±${formatMeters(sol.uncertaintyM)})` : '') +
        ` · heading ${formatHeading(sol.headingDeg)}° true · ${completeCount()} landmarks · ${installedSite().name}`
      : undefined;
    void renderAnnotatedPhoto({
      imageUrl: p.url,
      map: mapView ?? undefined,
      verticals: alignLines().map((l) => ({ x: l.px, color: l.color })),
      pins: landmarks
        .filter((l) => l.pixel)
        .map((l, _i) => ({
          x: l.pixel!.x,
          y: l.pixel!.y,
          color: l.color,
          label: String(landmarks.indexOf(l) + 1),
          name: l.name || undefined,
        })),
      footer,
    })
      .then((blob) => downloadBlob(blob, `pinpoint-${p.fileName.replace(/\.[^.]+$/, '')}.png`))
      .catch(() => setLoadError('PNG export failed.'));
  }

  function copyResult() {
    const sol = solved();
    if (!sol) return;
    void navigator.clipboard.writeText(formatCoordinate(sol.camera.lat, sol.camera.lng, 6)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  /**
   * Closes a popover on a click outside it, while it's open. The check waits until the click's own
   * changes are on the page: a button its click removed (Save & use, a preset's ×, a Reset) is
   * outside by then and closes the popover, as it always has.
   */
  const closeOnOutsideClick = (selector: string, close: () => void) => (open: boolean) => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      onSettled(() => {
        if (!target.closest(selector)) close();
      });
    };
    const listen = setTimeout(() => document.addEventListener('click', onClick), 0);
    return () => {
      clearTimeout(listen);
      document.removeEventListener('click', onClick);
    };
  };
  createEffect(fovOpen, closeOnOutsideClick('[data-fov-popover]', () => setFovOpen(false)));
  createEffect(tiltOpen, closeOnOutsideClick('[data-tilt-popover]', () => setTiltOpen(false)));

  const gpsDelta = () => {
    const sol = solved();
    const gps = exif()?.gps;
    if (!sol || !gps) return null;
    return haversineM(sol.camera, gps);
  };

  return (
    <div class="h-full flex flex-col">
      {/* ── Toolbar ── */}
      <div class="flex flex-wrap items-center gap-2 px-3 py-2 bg-bg-secondary border-b border-white/10">
        <label class="cursor-pointer">
          <input
            type="file"
            accept={PHOTO_ACCEPT}
            class="hidden"
            onChange={(e) => {
              if (e.currentTarget.files?.length) handleFiles(e.currentTarget.files);
              e.currentTarget.value = '';
            }}
          />
          <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-bg-tertiary hover:bg-bg-tertiary/80 text-text-primary border border-white/10 transition-colors">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            {photo() ? 'Replace photo' : 'Upload photo'}
          </span>
        </label>

        {/* FOV control */}
        <Show when={photo()}>
          <div class="relative" data-fov-popover>
            <button
              class={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                effectiveFov() === null
                  ? 'border-accent-orange/50 text-accent-orange bg-accent-orange/10 animate-pulse'
                  : fovMode() === 'fit' && autoFov() !== null
                    ? 'border-accent-blue/40 text-accent-blue bg-accent-blue/10 hover:bg-accent-blue/15'
                    : 'border-white/10 text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/80'
              }`}
              onClick={() => setFovOpen((v) => !v)}
              title={fovSourceLabel() || 'Set the horizontal field of view'}
            >
              {/* Narrow (zoomed) FOVs need the extra decimal — 0.05° matters at 8°. */}
              {fovChipLabel()}
            </button>
            <Show when={fovOpen()}>
              <div class="absolute top-full left-0 mt-1 z-30 w-80 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2.5 shadow-xl">
                {/* One source at a time — the selector reveals only its inputs */}
                <div class="grid grid-cols-4 rounded-lg border border-white/10 overflow-hidden text-[11px] font-medium">
                  <For each={FOV_MODES}>
                    {(m) => (
                      <button
                        class={`px-1 py-1.5 transition-colors ${
                          fovMode() === m.id
                            ? 'bg-accent-blue/20 text-accent-blue'
                            : 'text-text-muted hover:text-text-primary hover:bg-white/5'
                        }`}
                        title={m.title}
                        onClick={() => selectFovMode(m.id)}
                      >
                        {m.label}
                      </button>
                    )}
                  </For>
                </div>

                {/* ── Preset ── */}
                <Show when={fovMode() === 'preset'}>
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-medium text-text-secondary">Saved cameras</span>
                    <button
                      class="text-xs text-accent-blue hover:underline"
                      onClick={() => setBuilderOpen((v) => !v)}
                    >
                      {builderOpen() ? 'Cancel' : '+ Set up a camera'}
                    </button>
                  </div>
                  <Show when={cameraProfiles().length > 0}>
                    <div class="flex flex-wrap gap-1">
                      <For each={cameraProfiles()}>
                        {(cp) => (
                          <span class="inline-flex items-center rounded bg-bg-tertiary border border-white/10 text-xs text-text-primary overflow-hidden">
                            <button
                              class="pl-2 pr-1 py-0.5 hover:text-accent-blue hover:bg-white/5 transition-colors"
                              title={describeProfile(cp)}
                              onClick={() => applyCameraProfile(cp)}
                            >
                              {cp.name}
                            </button>
                            <button
                              class="px-1 py-0.5 text-text-muted hover:text-accent-red hover:bg-white/5"
                              title="Delete this camera"
                              onClick={() => removeCameraProfile(cp.id)}
                            >
                              ×
                            </button>
                          </span>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={builderOpen()}>
                    <div class="space-y-1.5 pt-1">
                      <input
                        class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                        placeholder="Name — e.g. a6300 + 16mm"
                        value={bName()}
                        onInput={(e) => setBName(e.currentTarget.value)}
                      />
                      <div class="flex gap-1.5">
                        <select
                          class="flex-1 bg-bg-tertiary border border-white/10 rounded px-1.5 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                          value={bSensor()}
                          onChange={(e) => setBSensor(e.currentTarget.value)}
                        >
                          <option value="equiv">35mm-equivalent</option>
                          <For each={Object.entries(SENSOR_FORMATS)}>
                            {([key, s]) => <option value={key}>{s.label}</option>}
                          </For>
                          <option value="custom">Custom (mm)…</option>
                        </select>
                        <input
                          type="number"
                          step="0.1"
                          min="1"
                          class="w-20 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                          placeholder="focal"
                          value={bFocal()}
                          onInput={(e) => setBFocal(e.currentTarget.value)}
                        />
                      </div>
                      <Show when={bSensor() === 'custom'}>
                        <div class="flex gap-1.5">
                          <input
                            type="number"
                            step="0.1"
                            class="flex-1 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                            placeholder="sensor width mm"
                            value={bCustomW()}
                            onInput={(e) => setBCustomW(e.currentTarget.value)}
                          />
                          <input
                            type="number"
                            step="0.1"
                            class="flex-1 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                            placeholder="height mm"
                            value={bCustomH()}
                            onInput={(e) => setBCustomH(e.currentTarget.value)}
                          />
                        </div>
                      </Show>
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs text-text-muted font-mono">
                          {builderHfov() !== null
                            ? `= ${builderHfov()!.toFixed(1)}° wide`
                            : 'enter a focal length'}
                        </span>
                        <button
                          class="px-2 py-1 rounded text-xs font-medium bg-accent-blue/20 border border-accent-blue/40 text-accent-blue hover:bg-accent-blue/30 disabled:opacity-40 disabled:cursor-not-allowed"
                          disabled={builderHfov() === null}
                          onClick={saveCurrentCamera}
                        >
                          Save &amp; use
                        </button>
                      </div>
                    </div>
                  </Show>
                  <Show when={cameraProfiles().length === 0 && !builderOpen()}>
                    <p class="text-[11px] text-text-muted">
                      Save a sensor + focal length once and reuse it on any photo — handy when
                      there's no usable camera info.
                    </p>
                  </Show>
                </div>
                </Show>

                {/* ── From photo (EXIF) ── */}
                <Show when={fovMode() === 'exif'}>
                <Show
                  when={fovDeg() === null && exif()?.focalLengthMm}
                  fallback={
                    <p class="text-xs text-text-secondary">
                      {fovDeg() !== null
                        ? fovSource() || 'Detected from the photo’s camera info.'
                        : 'No camera info in this photo — try a preset, set it manually, or use Auto.'}
                    </p>
                  }
                >
                  {(focalMm) => (
                    <div class="space-y-1.5">
                      <p class="text-xs text-text-secondary">
                        The photo has a focal length ({focalMm()}mm) but not the sensor.
                        What kind of camera is it?
                      </p>
                      <div class="flex flex-wrap gap-1">
                        <For
                          each={[
                            SENSOR_FORMATS.fullFrame,
                            SENSOR_FORMATS.apsc,
                            SENSOR_FORMATS.apscCanon,
                            SENSOR_FORMATS.m43,
                            SENSOR_FORMATS.oneInch,
                            SENSOR_FORMATS.compact,
                            SENSOR_FORMATS.phoneEarly,
                          ]}
                        >
                          {(sensor) => (
                            <button
                              class="px-2 py-1 rounded text-xs bg-bg-tertiary border border-white/10 text-text-primary hover:border-accent-blue/50 transition-colors"
                              onClick={() => {
                                const p = photo();
                                const meta = exif();
                                if (!p || !meta) return;
                                const deg = hfovFromSensor(meta, sensor, p.width, p.height);
                                setFovDeg(Math.round(deg * 10) / 10);
                                setFovSource(
                                  `From the EXIF focal length (${meta.focalLengthMm}mm) on a ${sensor.label} sensor, picked manually.`
                                );
                              }}
                            >
                              {sensor.label}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Show>
                </Show>

                {/* ── Manual ── */}
                <Show when={fovMode() === 'manual'}>
                <Input
                  label="Horizontal field of view (degrees)"
                  type="number"
                  step="0.1"
                  min="1"
                  max="169"
                  value={fovDeg() ?? ''}
                  onInput={(e) => {
                    const v = parseFloat(e.currentTarget.value);
                    if (isFinite(v) && v > 0 && v < 170) {
                      setFovDeg(v);
                      setFovSource('Set manually.');
                    }
                  }}
                />
                <Input
                  label="…or a 35mm-equivalent focal length (mm)"
                  type="number"
                  step="1"
                  min="1"
                  placeholder="e.g. 24 for a phone main camera"
                  onChange={(e) => {
                    const f = parseFloat(e.currentTarget.value);
                    const p = photo();
                    if (isFinite(f) && f > 0 && p) {
                      setFovDeg(Math.round(hfovFromEquivFocal(f, p.width, p.height) * 10) / 10);
                      setFovSource(`From a 35mm-equivalent focal length (${f}mm), set manually.`);
                    }
                  }}
                />
                <Show when={fovMode() === 'manual' && fovSource()}>
                  <p class="text-xs text-text-muted">{fovSource()}</p>
                </Show>
                </Show>

                {/* ── Auto (fit to landmarks) ── */}
                <Show when={fovMode() === 'fit'}>
                  <p class="text-xs text-text-secondary">
                    Auto keeps nudging the FOV to whatever lines your landmarks up with the least
                    error — the same thing you'd do by eye with the align lines.
                  </p>
                  <p class="text-[11px] text-text-muted">
                    {completeCount() < 4
                      ? fovAssumed()
                        ? `Starting from ${AUTO_START_FOV_DEG}° (a typical main camera) — add at least 4 landmarks and I’ll fit the real value.`
                        : 'Add at least 4 landmarks and I’ll fit it for you.'
                      : autoFov() !== null
                        ? `Fitted to ${effectiveFov()!.toFixed(2)}° from ${completeCount()} landmarks, ${fovAssumed() ? `starting from an assumed ${AUTO_START_FOV_DEG}°` : `seeded from ${fixedFov()!.toFixed(fixedFov()! < 15 ? 2 : 1)}°`}.`
                        : fovAssumed()
                          ? `Still on the assumed ${AUTO_START_FOV_DEG}° — the landmarks either agree with it or don’t have enough spread in bearing and distance to pin the FOV down yet.`
                          : 'Keeping your set value — the landmarks either already agree with it or don’t have enough spread in bearing and distance to pin the FOV down.'}
                  </p>
                </Show>
                {/* Lens corrections — surfaced only when something is actually set */}
                <Show when={k1() !== 0 || principal() !== null || profileActive()}>
                <div class="pt-2 border-t border-white/10 space-y-1.5">
                <Show when={k1() !== 0}>
                  <div class="flex items-center justify-between text-xs text-text-secondary">
                    <span>Lens correction k₁ = {k1().toFixed(3)}</span>
                    <button
                      class="px-1.5 py-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/5"
                      onClick={() => setK1(0)}
                    >
                      Reset
                    </button>
                  </div>
                </Show>
                <Show when={principal() !== null}>
                  <div class="flex items-center justify-between text-xs text-text-secondary">
                    <span>
                      Optical centre{principal()?.x !== undefined ? ` x=${Math.round(principal()!.x!)}px` : ''}
                      {principal()?.y !== undefined ? ` y=${Math.round(principal()!.y!)}px` : ''} (crop)
                    </span>
                    <button
                      class="px-1.5 py-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/5"
                      title="Back to assuming the optical centre is the image centre"
                      onClick={() => setPrincipal(null)}
                    >
                      Reset
                    </button>
                  </div>
                </Show>
                <Show when={profileActive()}>
                  <div class="flex items-center justify-between text-xs text-accent-green">
                    <span>Saved calibration for this camera is on</span>
                    <button
                      class="px-1.5 py-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/5"
                      title="Remove the saved calibration and go back to the raw EXIF value"
                      onClick={forgetLensProfile}
                    >
                      Forget
                    </button>
                  </div>
                </Show>
                </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        {/* Camera tilt (pitch / roll) */}
        <Show when={photo()}>
          <div class="relative" data-tilt-popover>
            <button
              class={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                isTilted()
                  ? 'border-cyan-400/40 text-cyan-300 bg-cyan-400/5 hover:bg-cyan-400/10'
                  : 'border-white/10 text-text-secondary bg-bg-tertiary hover:bg-bg-tertiary/80'
              }`}
              onClick={() => setTiltOpen((v) => !v)}
              title={tiltSource() || 'Camera tilt — Ctrl-drag on the photo, draw two verticals, or type pitch and roll.'}
            >
              {isTilted()
                ? `Tilt ${tilt().pitch >= 0 ? '+' : ''}${Number(tilt().pitch.toFixed(1))}°↕ ${tilt().roll >= 0 ? '+' : ''}${Number(tilt().roll.toFixed(1))}°⟲`
                : 'Level'}
            </button>
            <Show when={tiltOpen()}>
              <div class="absolute top-full left-0 mt-1 z-30 w-72 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2.5 shadow-xl">
                <p class="text-xs text-text-secondary">
                  A tilted camera bends where a landmark's bearing lands in the frame — most for
                  points high or low in a shot taken looking up or down. Straighten the photo until
                  vertical edges stand up.
                </p>
                <div class="rounded-md bg-white/5 border border-white/10 px-2.5 py-2 space-y-1">
                  <p class="text-xs text-text-primary">
                    <span class="font-medium">Hold {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} and drag on the photo</span>
                    {' '}— up and down tilts, sideways rotates.
                  </p>
                  <p class="text-[11px] text-text-muted">
                    Right-drag works too; on a phone, twist and slide with two fingers. Shift for fine
                    moves.
                  </p>
                </div>
                <div class="space-y-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    fullWidth
                    class="flex items-center justify-center gap-2"
                    disabled={!focalPx()}
                    onClick={startDrawingVerticals}
                  >
                    {/* The two guide lines, ends and all — what this draws */}
                    <svg class="w-4 h-4 text-cyan-300 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-width="2" d="M7.5 18.5L8.5 5.5M16.5 18.5L15.5 5.5" />
                      <circle cx="7.5" cy="19" r="1.8" fill="currentColor" stroke="none" />
                      <circle cx="8.5" cy="5" r="1.8" fill="currentColor" stroke="none" />
                      <circle cx="16.5" cy="19" r="1.8" fill="currentColor" stroke="none" />
                      <circle cx="15.5" cy="5" r="1.8" fill="currentColor" stroke="none" />
                    </svg>
                    Draw two verticals
                  </Button>
                  <p class="text-[11px] text-text-muted">
                    {focalPx()
                      ? 'Trace two building corners or poles and I’ll set the tilt exactly.'
                      : 'Set a field of view first — drawing verticals needs it.'}
                  </p>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <label class="text-xs text-text-muted space-y-1">
                    <span>Pitch (up +)</span>
                    <input
                      type="number"
                      step="0.5"
                      class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 font-mono text-xs text-text-primary focus:outline-none focus:border-cyan-400/50"
                      value={tilt().pitch}
                      onInput={(e) => {
                        const v = parseFloat(e.currentTarget.value);
                        if (isFinite(v) && Math.abs(v) < 80) {
                          setTilt({ pitch: v, roll: tilt().roll });
                          setTiltSource('Set manually.');
                        }
                      }}
                    />
                  </label>
                  <label class="text-xs text-text-muted space-y-1">
                    <span>Roll (cw +)</span>
                    <input
                      type="number"
                      step="0.5"
                      class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 font-mono text-xs text-text-primary focus:outline-none focus:border-cyan-400/50"
                      value={tilt().roll}
                      onInput={(e) => {
                        const v = parseFloat(e.currentTarget.value);
                        if (isFinite(v) && Math.abs(v) < 80) {
                          setTilt({ pitch: tilt().pitch, roll: v });
                          setTiltSource('Set manually.');
                        }
                      }}
                    />
                  </label>
                </div>
                <div class="space-y-1.5 pt-1.5 border-t border-white/10">
                  <label class="flex items-center justify-between gap-2 cursor-pointer">
                    <span class="text-xs text-text-secondary">
                      Leveled view <span class="text-text-muted">— straighten & work on it</span>
                    </span>
                    <input
                      type="checkbox"
                      class="accent-cyan-400"
                      checked={levelPreview()}
                      disabled={!focalPx()}
                      onChange={(e) => setLevelPreview(e.currentTarget.checked)}
                    />
                  </label>
                  <label class="flex items-center justify-between gap-2 cursor-pointer">
                    <span class="text-xs text-text-secondary">
                      Horizon guide line <span class="text-text-muted">— drag it to the horizon</span>
                    </span>
                    <input
                      type="checkbox"
                      class="accent-amber-400"
                      checked={horizonGuide()}
                      onChange={(e) => setHorizonGuide(e.currentTarget.checked)}
                    />
                  </label>
                  <p class="text-[11px] text-text-muted">
                    The grid appears while you straighten; the guide line helps check the horizon.
                  </p>
                </div>
                <div class="flex items-center justify-between">
                  <Show when={tiltSource()}>
                    <span class="text-xs text-text-muted">{tiltSource()}</span>
                  </Show>
                  <Show when={isTilted()}>
                    <button
                      class="text-xs text-text-muted hover:text-text-primary px-1.5 py-0.5 rounded hover:bg-white/5 ml-auto"
                      onClick={() => {
                        setTilt({ pitch: 0, roll: 0 });
                        setTiltSource('');
                      }}
                    >
                      Reset to level
                    </button>
                  </Show>
                </div>
              </div>
            </Show>
          </div>
        </Show>

        {/* View depth — sizes the FOV wedge and search cones on the map */}
        <Show when={photo()}>
          <label
            class="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 bg-bg-tertiary text-xs text-text-secondary"
            title="How deep the view is drawn on the map — the FOV wedge and the search cones. Empty = automatic (scaled from your farthest landmark)."
          >
            Depth:
            <input
              type="number"
              min={displayFromKm(0.5)}
              max={displayFromKm(200)}
              step="1"
              placeholder="auto"
              class="w-11 bg-transparent text-right font-mono text-text-primary placeholder:text-text-muted focus:outline-none"
              value={viewDepthKm() === null ? '' : displayFromKm(viewDepthKm()!)}
              onInput={(e) => {
                const v = parseFloat(e.currentTarget.value);
                updateViewDepth(isFinite(v) && v > 0 ? kmFromDisplay(v) : null);
              }}
            />
            {getDistanceUnitLabel()}
          </label>
        </Show>

        {/* EXIF summary chip — opens every tag the photo carries */}
        <Show when={photo()}>
          <button
            class="inline-flex items-center gap-1.5 max-w-xs px-2.5 py-1.5 rounded-lg text-xs text-text-secondary bg-white/5 border border-white/5 hover:bg-white/10 hover:text-text-primary transition-colors"
            title={`${exif() ? `${summarizeExif(exif()!)} — ` : ''}see all of the photo’s metadata`}
            onClick={() => setInfoOpen(true)}
          >
            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span class="hidden lg:inline truncate">
              {(exif() && summarizeExif(exif()!)) || 'Photo info'}
            </span>
          </button>
        </Show>

        {/* Its "beta" status lives on the nav entry, not in the toolbar */}
        <div class="flex-1" />

        {/* Work-visuals toggles (just FOV for the compass guess before a solve) */}
        <Show when={solved() || compass()}>
          <div class="flex items-center rounded-lg border border-white/10 overflow-hidden">
            <Show when={solved()}>
              <ToggleChip label="Rays" active={showRays()} onToggle={() => setShowRays((v) => !v)} />
              <ToggleChip label="Arcs" active={showArcs()} onToggle={() => setShowArcs((v) => !v)} />
            </Show>
            <ToggleChip label="FOV" active={showWedge()} onToggle={() => setShowWedge((v) => !v)} />
            <Show when={solved()}>
              <ToggleChip
                label="Align"
                active={showAlign()}
                onToggle={() => setShowAlign((v) => !v)}
                title="Vertical lines on the photo where each landmark should sit for this solution"
              />
            </Show>
          </div>
        </Show>


        <Show when={photo() && landmarks.length > 0}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void exportPng()}
            title="Download the photo and current map view with the landmarks and result burned in"
          >
            PNG
          </Button>
        </Show>
        <Show when={landmarks.length > 0}>
          <Button size="sm" variant="secondary" onClick={exportJson} title="Save landmarks + FOV as JSON">
            JSON
          </Button>
        </Show>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          class="hidden"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            if (f) importJson(f);
            e.currentTarget.value = '';
          }}
        />
        <Button size="sm" variant="ghost" onClick={() => importInputRef?.click()} title="Load a saved Pinpoint JSON">
          Import
        </Button>
        <Show when={landmarks.length > 0}>
          <Button size="sm" variant="ghost" class="text-accent-red" onClick={clearAll}>
            Clear
          </Button>
        </Show>
      </div>

      {/* ── Workspace ── */}
      <div class="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Photo side */}
        <div class="h-[42%] md:h-full md:w-1/2 flex flex-col border-b md:border-b-0 md:border-r border-white/10">
          <div class="flex-1 relative overflow-hidden">
            <PhotoPane
              photo={photo()}
              loadError={loadError()}
              busy={busy()}
              alignLines={alignLines()}
              landmarks={landmarks}
              selectedId={selectedId()}
              pendingPhotoId={pendingPhotoId()}
              levelPreview={levelPreview()}
              pitchDeg={tilt().pitch}
              rollDeg={tilt().roll}
              focalPx={focalPx() ?? undefined}
              principalXPx={principal()?.x}
              principalYPx={principal()?.y}
              showHorizonGuide={horizonGuide()}
              onPhotoClick={addFromPhoto}
              onMovePin={(id, x, y) => updateLandmark(id, { pixel: { x, y } })}
              onSelect={setSelectedId}
              onFiles={handleFiles}
              onTilt={tiltFromPhoto}
              drawingVerticals={drawingVerticals()}
              onStopDrawing={() => setDrawingVerticals(false)}
            />
            <Show when={photoHint()}>
              <div class="absolute inset-x-0 top-0 p-2 pointer-events-none flex justify-center">
                <div class="bg-bg-secondary/90 backdrop-blur-sm border border-white/10 text-text-primary text-xs font-medium px-3 py-1.5 rounded-full shadow-lg">
                  {photoHint()}
                </div>
              </div>
            </Show>
          </div>

          {/* Landmark list */}
          <Show when={landmarks.length > 0}>
            <div
              ref={landmarkListRef}
              class="max-h-44 overflow-y-auto bg-bg-secondary border-t border-white/10 divide-y divide-white/5"
            >
              <For each={landmarks}>
                {(lm, i) => (
                  <div
                    class={`flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer transition-colors ${
                      selectedId() === lm.id ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                    }`}
                    onClick={() => setSelectedId(lm.id)}
                  >
                    <div
                      class="w-5 h-5 rounded-full grid place-items-center text-[10px] font-bold text-white border border-white/60 flex-shrink-0"
                      style={{ 'background-color': lm.color }}
                    >
                      {i() + 1}
                    </div>
                    <input
                      class="w-24 md:w-32 bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none border-b border-transparent focus:border-white/20"
                      placeholder={`Landmark ${i() + 1}`}
                      value={lm.name}
                      onInput={(e) => updateLandmark(lm.id, { name: e.currentTarget.value })}
                    />
                    <input
                      class={`flex-1 min-w-0 bg-bg-tertiary/60 rounded px-2 py-1 font-mono text-xs text-text-primary placeholder:text-text-muted focus:outline-none border ${
                        lm.coordText.trim() && !parseCoordinate(lm.coordText)
                          ? 'border-accent-red/60'
                          : 'border-white/10 focus:border-accent-blue/50'
                      }`}
                      placeholder="lat, lng — or paste a maps link"
                      value={lm.coordText}
                      onInput={(e) => {
                        const text = e.currentTarget.value;
                        const coord = parseCoordinate(text);
                        updateLandmark(lm.id, coord ? { coordText: text, coord } : { coordText: text });
                        if (coord && pendingMapId() === lm.id) setPendingMapId(null);
                      }}
                    />
                    <button
                      class={`p-1 rounded flex-shrink-0 transition-colors ${
                        pendingPhotoId() === lm.id
                          ? 'text-white bg-accent-blue'
                          : lm.pixel
                            ? 'text-text-muted hover:text-text-primary'
                            : 'text-accent-orange animate-pulse'
                      }`}
                      title={lm.pixel ? 'Re-place on the photo' : 'Missing photo position — click, then click the photo'}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingPhotoId(pendingPhotoId() === lm.id ? null : lm.id);
                        setPendingMapId(null);
                      }}
                    >
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    </button>
                    <button
                      class={`p-1 rounded flex-shrink-0 transition-colors ${
                        pendingMapId() === lm.id
                          ? 'text-white bg-accent-blue'
                          : lm.coord
                            ? 'text-text-muted hover:text-text-primary'
                            : 'text-accent-orange animate-pulse'
                      }`}
                      title={lm.coord ? 'Re-place on the map' : 'Missing map position — click, then click the map'}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingMapId(pendingMapId() === lm.id ? null : lm.id);
                        setPendingPhotoId(null);
                      }}
                    >
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={PIN_ICON} />
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    </button>
                    <button
                      class="p-1 rounded text-text-muted hover:text-accent-red flex-shrink-0"
                      title="Remove landmark"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeLandmark(lm.id);
                      }}
                    >
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>

        {/* Map side */}
        <div class="flex-1 relative min-h-0">
          <Map
            center={{ lat: 30, lng: 10 }}
            zoom={2}
            flyToBounds={flyToBounds()}
            flyToMaxZoom={15}
            flyTo={flyToPoint()}
            onMapClick={handleMapClick}
            contextMenuExtraOptions={contextMenuOptions()}
            targets={solved() ? [{ coord: solved()!.camera, label: 'Camera' }] : []}
          >
            <MapCaptureBridge onMap={(m) => (liveMap = m)} />
            <PinpointMapLayers
              landmarks={landmarks}
              selectedId={selectedId()}
              solution={solution()}
              searchCones={searchCones()}
              compassWedge={compass()?.wedge ?? null}
              exifGps={exif()?.gps ?? null}
              showRays={showRays()}
              showArcs={showArcs()}
              showWedge={showWedge()}
              onMoveLandmark={(id, coord) => placeOnMap(id, coord)}
              onSelect={setSelectedId}
            />

            {/* Guidance chip — below the map's own control row, so it never hides under it */}
            <Show when={mapHint()}>
              <div class="absolute inset-x-0 top-14 pointer-events-none flex justify-center z-10">
                <div class="bg-accent-blue/90 text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg max-w-[90%] text-center">
                  {mapHint()}
                </div>
              </div>
            </Show>

            {/* Result card */}
            <Show when={solved()}>
              {(sol) => (
                <div class="absolute bottom-2 left-2 z-10 w-[21rem] max-w-[calc(100%-1rem)] bg-bg-secondary/95 backdrop-blur-sm border border-white/10 rounded-lg shadow-xl">
                  <div class="px-3 py-2.5 space-y-1.5">
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-1.5 text-xs font-semibold text-accent-green">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        Camera position
                      </div>
                      <button
                        class="text-xs text-text-secondary hover:text-text-primary px-2 py-0.5 rounded hover:bg-white/5"
                        onClick={fitAll}
                      >
                        Fit view
                      </button>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="font-mono text-sm text-text-primary">
                        {formatCoordinate(sol().camera.lat, sol().camera.lng, 6)}
                      </span>
                      <button
                        class="text-text-muted hover:text-text-primary"
                        title="Copy coordinates"
                        onClick={copyResult}
                      >
                        <Show
                          when={!copied()}
                          fallback={
                            <svg class="w-4 h-4 text-accent-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                            </svg>
                          }
                        >
                          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        </Show>
                      </button>
                      <a
                        class="text-text-muted hover:text-text-primary"
                        title="Open in Google Maps"
                        target="_blank"
                        rel="noopener"
                        href={`https://www.google.com/maps?q=${sol().camera.lat.toFixed(7)},${sol().camera.lng.toFixed(7)}`}
                      >
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                      </a>
                    </div>
                    <div class="text-xs text-text-secondary">
                      <Show when={sol().uncertaintyM !== null} fallback={<>heading {formatHeading(sol().headingDeg)}° true</>}>
                        ±{formatMeters(sol().uncertaintyM!)} · heading {formatHeading(sol().headingDeg)}° true
                      </Show>
                      <Show when={!sol().exactFit}> · RMS {sol().rmsDeg.toFixed(2)}°</Show>
                    </div>
                    <Show when={sol().exactFit}>
                      <div class="text-xs text-text-muted">
                        Exact 3-landmark fit — a 4th landmark would cross-check it.
                      </div>
                    </Show>
                    <Show when={!sol().exactFit && sol().rmsDeg > 1.5}>
                      <div class="text-xs text-accent-orange">
                        The sight lines don't agree well — double-check the FOV and the landmark positions.
                      </div>
                    </Show>
                    {/* FOV cross-check (needs 4+ landmarks with diverse geometry) */}
                    <Show when={fovCheck()}>
                      {(cal) => (
                        <Show
                          when={cal().significant}
                          fallback={
                            <div class="text-xs text-text-muted">
                              <Show
                                when={cal().reliable}
                                fallback={
                                  <>FOV cross-check: landmarks too similar in bearing/distance to verify the FOV — a landmark much nearer or farther would.</>
                                }
                              >
                                FOV cross-check: best fit {cal().hfovDeg.toFixed(2)}° ±{' '}
                                {cal().sigmaHfovDeg.toFixed(2)}° — consistent with {cal().currentFov.toFixed(2)}°.
                              </Show>
                            </div>
                          }
                        >
                          <div class="text-xs text-accent-orange flex items-center gap-2 flex-wrap">
                            <span>
                              The sight lines fit better with FOV {cal().hfovDeg.toFixed(2)}° (±
                              {cal().sigmaHfovDeg.toFixed(2)}°)
                              <Show when={cal().k1Significant}>
                                {' '}and lens correction k₁ {cal().k1?.toFixed(3)} (±{cal().sigmaK1?.toFixed(3)})
                              </Show>
                              <Show when={cal().cxSignificant}>
                                {' '}and optical centre at {Math.round(cal().principalXPx!)}px (±
                                {Math.round(cal().sigmaPrincipalPx!)}) — an off-centre crop signature
                              </Show>{' '}
                              than {cal().currentFov.toFixed(2)}° — RMS {cal().rmsBeforeDeg.toFixed(2)}° →{' '}
                              {cal().rmsAfterDeg.toFixed(2)}°.
                            </span>
                            <button
                              class="px-2 py-0.5 rounded bg-accent-orange/20 border border-accent-orange/40 hover:bg-accent-orange/30 font-medium"
                              onClick={applyCalibratedFov}
                            >
                              Apply
                            </button>
                          </div>
                        </Show>
                      )}
                    </Show>
                    <Show when={gpsDelta() !== null}>
                      <div class="text-xs text-text-muted">
                        For reference: the photo's EXIF GPS tag (green marker) is{' '}
                        {formatMeters(gpsDelta()!)} from this solution. It plays no part in the
                        solve and isn't treated as ground truth.
                      </div>
                    </Show>
                    <button
                      class="text-xs text-text-secondary hover:text-text-primary flex items-center gap-1"
                      title="The full chain of evidence — formulas, arcs, line-ups and uncertainty"
                      onClick={() => setMathsOpen(true)}
                    >
                      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 5H5l6 7-6 7h14" />
                      </svg>
                      Show me the maths
                    </button>
                    <button
                      class="text-xs text-text-secondary hover:text-text-primary flex items-center gap-1"
                      onClick={() => setDetailsOpen((v) => !v)}
                    >
                      <svg
                        class={`w-3 h-3 transition-transform ${detailsOpen() ? 'rotate-90' : ''}`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                      </svg>
                      How it lines up, per landmark
                    </button>
                    <Show when={detailsOpen()}>
                      <div class="space-y-1 pt-0.5">
                        <For each={sol().residuals}>
                          {(r) => {
                            const lm = () => landmarks.find((l) => l.id === r.id);
                            const idx = () => landmarks.findIndex((l) => l.id === r.id);
                            return (
                              <div class="flex items-center gap-2 text-xs text-text-secondary">
                                <div
                                  class="w-4 h-4 rounded-full grid place-items-center text-[9px] font-bold text-white flex-shrink-0"
                                  style={{ 'background-color': lm()?.color ?? '#888' }}
                                >
                                  {idx() + 1}
                                </div>
                                <span class="flex-1 truncate">{lm()?.name || `Landmark ${idx() + 1}`}</span>
                                <span>{formatMeters(r.distanceM)} away</span>
                                <span class={Math.abs(r.errorDeg) > 1 ? 'text-accent-orange' : ''}>
                                  {r.errorDeg >= 0 ? '+' : ''}{r.errorDeg.toFixed(2)}°
                                </span>
                              </div>
                            );
                          }}
                        </For>
                        <div class="text-[11px] text-text-muted pt-0.5">
                          The dashed grey arcs are the possible positions each landmark pair allows —
                          the camera sits where they all cross.
                        </div>
                      </div>
                    </Show>
                  </div>
                </div>
              )}
            </Show>
          </Map>
        </div>
      </div>

      <PhotoInfoModal isOpen={infoOpen()} onClose={() => setInfoOpen(false)} photo={photo()} />
      <MathsModal
        isOpen={mathsOpen()}
        onClose={() => setMathsOpen(false)}
        photo={photo()}
        exifSummary={exif() ? summarizeExif(exif()!) : ''}
        fovDeg={effectiveFov()}
        fovSource={fovSourceLabel()}
        k1={k1()}
        landmarks={landmarks}
        solution={solution()}
        explanation={explanation()}
        fovCheck={fovCheck()}
        gpsDeltaM={gpsDelta()}
      />
    </div>
  );
}

/** Hands the live MapLibre instance up to the page (for the PNG export). */
function MapCaptureBridge(props: { onMap: (m: import('maplibre-gl').Map | null) => void }) {
  const { map } = useMapContext();
  createEffect(
    () => ({ m: map(), onMap: props.onMap }),
    ({ m, onMap }) => {
      onMap(m);
    },
  );
  return null;
}

function ToggleChip(props: { label: string; active: boolean; onToggle: () => void; title?: string }) {
  return (
    <button
      class={`px-2.5 py-1.5 text-xs font-medium transition-colors ${
        props.active
          ? 'bg-accent-blue/20 text-accent-blue'
          : 'text-text-muted hover:text-text-primary hover:bg-white/5'
      }`}
      title={props.title}
      onClick={() => props.onToggle()}
    >
      {props.label}
    </button>
  );
}

function haversineM(a: Coordinate, b: Coordinate): number {
  const R = 6371008.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export default Pinpoint;
