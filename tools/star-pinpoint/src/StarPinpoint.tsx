/**
 * Star Pinpoint — where on Earth was this night-sky photo taken?
 *
 * The stars fix the camera's pointing exactly (plate solving), but the sky
 * looks the same from everywhere, just rotated: the missing piece is which way
 * was UP. That comes from the phone's accelerometer (iPhones record it), from
 * vertical edges drawn on the photo, from a marked sea horizon — or, weakly,
 * from the atmosphere's refraction of stars near the horizon. One model fits
 * them all together (lib/sky/fix.ts); this page gathers the clues and shows
 * the answer with its honest uncertainty.
 */

import { createEffect, createMemo, createSignal, createStore, For, onSettled, Show } from 'solid-js';
import { Map } from '@tpg-kit/map';
import { openPhoto, PhotoLoadError, type OpenedPhoto } from '@tpg-kit/browser/photos';
import { PHOTO_ACCEPT, isPhotoCandidate } from '@tpg-kit/pinpoint';
import { estimateHfov } from '@tpg-kit/pinpoint';
import type { PhotoExif } from '@tpg-kit/pinpoint';
import { focalFromHfov, hfovFromFocal } from '@tpg-kit/sky';
import { readSkyMeta, photoInstant, timeSigmaS, type SkyMeta } from '@tpg-kit/sky';
import { SkyClient } from '@tpg-kit/sky';
import type { AnalyzeResponse, FixRequest } from '@tpg-kit/sky';
import type { FixResult, PixelPoint, VerticalLine } from '@tpg-kit/sky';
import { altitudeCurve, ellipseRing, smallCircle, type LatLng } from '@tpg-kit/sky';
import { tiltFromUp, upFromTilt, uprightTilt, wrapDeg } from '@tpg-kit/sky';
import { projectCam } from '@tpg-kit/sky';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { photoDecoder } from '@tpg-kit/shell/photos';
import { SkyPhotoPane, type FitCurve, type SkyTool } from './star-pinpoint/SkyPhotoPane';
import { SkyMapLayers, type StarCircle } from './star-pinpoint/SkyMapLayers';
import { AnswerBar } from './star-pinpoint/AnswerBar';
import { formatAbout, formatOffset, UTC_OFFSETS } from './star-pinpoint/format';

/** Roll σ for "held level", at the horizon (it loosens as cos(pitch) pointing up). Real rolls seen so far: 0.0°, 0.3°, 4.4°, 6.1°. */
const LEVEL_SIGMA_DEG = 3.5;
/** An answer with a place on it (not just a line, not nothing). */
const placed = (f: FixResult | null) => !!f && (f.quality === 'fix' || f.quality === 'weak');

interface Photo extends Pick<OpenedPhoto, 'url' | 'width' | 'height'> {
  file: File;
}

const STAGE_LABEL = {
  decoding: 'Reading the photo…',
  detecting: 'Finding stars…',
  matching: 'Recognising the sky…',
} as const;

const EARTH_SIDEREAL_DEG_PER_HOUR = 15.041;

export function StarPinpoint() {
  usePageTitle('Star Pinpoint', installedSite().name);
  const client = new SkyClient(() => new Worker(new URL('./sky.worker.ts', import.meta.url), { type: 'module' }));

  const [photo, setPhoto] = createSignal<Photo | null>(null);
  /** The photo on show, for what runs outside Solid (the next load, the page's teardown): its object URL is theirs to revoke. */
  let shownUrl: string | null = null;
  const [busy, setBusy] = createSignal<string | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [exif, setExif] = createSignal<PhotoExif | null>(null);
  const [meta, setMeta] = createSignal<SkyMeta | null>(null);
  const [analysis, setAnalysis] = createSignal<AnalyzeResponse | null>(null);
  const [analysisError, setAnalysisError] = createSignal<string | null>(null);

  // ── Clues ──
  const [localTime, setLocalTime] = createSignal<string>('');
  const [utcOffset, setUtcOffset] = createSignal<number | null>(null);
  const [useAccel, setUseAccel] = createSignal(true);
  /** Assume the picture's horizontal edge was level — on unless something measures or sets the roll. */
  const [heldLevel, setHeldLevel] = createSignal(true);
  const [verticals, setVerticals] = createStore<VerticalLine[]>([]);
  const [horizon, setHorizon] = createStore<PixelPoint[]>([]);
  const [eyeHeight, setEyeHeight] = createSignal(2);
  /** Tilt against the horizon, set by hand (null = not used). */
  const [manualTilt, setManualTilt] = createSignal<{ pitchDeg: number; rollDeg: number } | null>(null);
  const [manualSigma, setManualSigma] = createSignal(1);
  const [elevation, setElevation] = createSignal<number | null>(null);
  const [temperature, setTemperature] = createSignal<number | null>(null);
  const [hfovHint, setHfovHint] = createSignal<number | null>(null);
  const [tool, setTool] = createSignal<SkyTool>('pan');
  const [show, setShow] = createStore({ detections: false, constellations: true, labels: true, fit: true, circles: true });
  const [openPanel, setOpenPanel] = createSignal<'time' | 'horizon' | 'atmosphere' | 'lens' | 'layers' | 'tilt' | null>(null);

  const [fix, setFix] = createSignal<FixResult | null>(null);
  const [fixMatched, setFixMatched] = createSignal<number[]>([]);
  const [fixing, setFixing] = createSignal(false);

  // ── Photo loading ──
  async function loadPhotoFile(file: File) {
    setLoadError(null);
    setAnalysis(null);
    setAnalysisError(null);
    setFix(null);
    setVerticals(() => []);
    setHorizon(() => []);
    setManualTilt(null);
    setTool('pan');
    setBusy('Opening the photo…');
    try {
      const opened = await openPhoto(file, (m) => setBusy(m), photoDecoder());
      if (shownUrl) URL.revokeObjectURL(shownUrl);
      shownUrl = opened.url;
      const next: Photo = { url: opened.url, width: opened.width, height: opened.height, file };
      setPhoto(next);
      const [ex, sm] = await Promise.all([opened.meta, readSkyMeta(file)]);
      setExif(ex);
      setMeta(sm);
      setLocalTime(sm.localTime ?? '');
      setUtcOffset(sm.utcOffsetMin ?? null);
      setUseAccel(!!sm.accelUp);
      void analyze(next);
    } catch (e) {
      setBusy(null);
      setLoadError(e instanceof PhotoLoadError ? e.message : "I couldn't open that photo.");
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
      if (shownUrl) URL.revokeObjectURL(shownUrl);
      client.dispose();
    };
  });

  const exifHfov = createMemo(() => {
    const p = photo(), ex = exif();
    return p && ex ? estimateHfov(ex, p.width, p.height)?.hfovDeg ?? null : null;
  });

  // ── Time ──
  /** The zone actually used: the photo's own, else the viewer's for that date (flagged). */
  const effectiveOffset = createMemo(() => {
    const o = utcOffset();
    if (o !== null) return o;
    const lt = localTime();
    if (!lt) return null;
    return -new Date(lt).getTimezoneOffset();
  });
  const instant = createMemo(() => {
    const lt = localTime(), off = effectiveOffset();
    if (!lt || off === null) return null;
    const d = photoInstant(lt, off, meta()?.exposureS);
    return isNaN(d.getTime()) ? null : d;
  });
  const zoneKnown = () => utcOffset() !== null;

  /** Analyses the photo on show, or the one a load has just set (the signal shows that one a flush later). */
  async function analyze(p: Photo | null = photo()) {
    if (!p) return;
    setAnalysisError(null);
    setBusy(STAGE_LABEL.decoding);
    try {
      const blob = await fetch(p.url).then((r) => r.blob());
      // Read after the wait: what the load wrote just before (the EXIF, the time) has landed by now.
      const hint = hfovHint() ?? exifHfov() ?? undefined;
      const res = await client.analyze(
        { blob, dateISO: instant()?.toISOString(), hfovDeg: hint, hfovRelSigma: hfovHint() ? 0.04 : 0.08 },
        (stage) => setBusy(STAGE_LABEL[stage])
      );
      if (!res) return;
      setAnalysis(res);
      setBusy(null);
      if (!res.plate) {
        setAnalysisError(
          res.detections.length < 6
            ? `I found only ${res.detections.length} star${res.detections.length === 1 ? '' : 's'} — I need a few more to recognise the sky.`
            : `I found ${res.detections.length} points of light but couldn't match them to the sky. If the photo is cropped or zoomed, set its field of view and try again.`
        );
      }
    } catch (e) {
      setBusy(null);
      setAnalysisError(e instanceof Error ? e.message : 'The analysis failed.');
    }
  }

  // Held level steps aside when the roll is measured (tilt sensor) or set (tilt by hand).
  const sensorRoll = () => useAccel() && !!meta()?.accelUp;
  const levelApplies = () => heldLevel() && !sensorRoll() && !manualTilt();

  // ── The fix: re-run whenever any clue changes ──
  // The work waits 120 ms and runs in the Worker, so it stays an effect: compute reads every clue
  // (copies of the drawn ones: apply reads no store), apply starts the wait and returns what calls it
  // off. An answer to a question that's been replaced is dropped.
  createEffect(
    () => {
      const a = analysis();
      const when = instant();
      const m = meta();
      const tilt = manualTilt();
      const hfov = exifHfov();
      const req = {
        analysisId: a?.id ?? -1,
        dateISO: (when ?? new Date()).toISOString(),
        timeSigmaS: m ? timeSigmaS(m) : 60,
        accel: useAccel() && m?.accelUp ? { up: m.accelUp, sigmaDeg: Math.abs((m.accelMagnitudeG ?? 1) - 1) > 0.05 ? 3 : 1.5 } : undefined,
        manual: tilt ? { up: upFromTilt(tilt.pitchDeg, tilt.rollDeg), sigmaDeg: manualSigma() } : undefined,
        level: levelApplies() ? { sigmaDeg: LEVEL_SIGMA_DEG } : undefined,
        verticals: verticals.map((v) => ({ a: { ...v.a }, b: { ...v.b } })),
        horizon: horizon.length ? { points: horizon.map((p) => ({ ...p })), heightM: eyeHeight() } : undefined,
        atmosphere: { elevationM: elevation() ?? undefined, temperatureC: temperature() ?? undefined },
        focalPrior: hfov && a ? { f: focalFromHfov(hfov, a.width), relSigma: 0.06 } : undefined,
      } satisfies Omit<FixRequest, 'type' | 'id'>;
      return a?.plate ? req : null;
    },
    (req) => {
      if (!req) {
        setFixing(false);
        return;
      }
      let calledOff = false;
      const timer = setTimeout(async () => {
        setFixing(true);
        try {
          const res = await client.fix(req);
          if (res && !calledOff) {
            setFix(res.result);
            setFixMatched(res.matchedDets ?? []);
          }
        } catch {
          if (!calledOff) setFix(null);
        } finally {
          if (!calledOff) setFixing(false);
        }
      }, 120);
      return () => {
        calledOff = true;
        clearTimeout(timer);
      };
    },
  );

  // ── Tilt by hand ──
  /** The lens to draw with: the fit's once there is one, else the plate solve's. */
  const drawK = () => fix()?.K ?? analysis()?.plate?.K ?? null;
  /** The fit's tilt, when something set it. A line answer counts: it knows the roll firmly and the pitch from its best point. */
  const fitTilt = createMemo(() => {
    const f = fix();
    return f && (placed(f) || f.contributions.some((c) => c.source !== 'refraction')) ? uprightTilt(tiltFromUp(f.upCam)) : null;
  });
  /** Where a hand tilt starts: the one already set, else what the clues say, else level. */
  const tiltGuess = createMemo(() => {
    const t = manualTilt();
    if (t) return t;
    const ft = fitTilt(), m = meta();
    if (ft) return ft;
    if (useAccel() && m?.accelUp) return uprightTilt(tiltFromUp(m.accelUp));
    return { pitchDeg: 0, rollDeg: 0 };
  });
  const setTilt = (pitchDeg: number, rollDeg: number) =>
    setManualTilt({
      pitchDeg: Math.round(wrapDeg(pitchDeg) * 100) / 100,
      rollDeg: Math.round(wrapDeg(rollDeg) * 100) / 100,
    });
  function startTilt() {
    if (!analysis()?.plate) return;
    if (!manualTilt()) setTilt(tiltGuess().pitchDeg, tiltGuess().rollDeg);
    setTool('tilt');
    setOpenPanel('tilt');
  }
  /** Where "straight up" lands in the photo for the hand tilt (null when it's behind the camera). */
  const manualZenith = createMemo(() => {
    const t = manualTilt(), K = drawK();
    if (!t || !K) return null;
    const p = projectCam(K, upFromTilt(t.pitchDeg, t.rollDeg));
    return p ? { x: p[0], y: p[1] } : null;
  });
  const nudge = (key: 'pitchDeg' | 'rollDeg', by: number) => {
    const t = manualTilt();
    if (!t) return;
    if (key === 'pitchDeg') setTilt(t.pitchDeg + by, t.rollDeg);
    else setTilt(t.pitchDeg, t.rollDeg + by);
  };

  // ── What the photo pane draws ──
  const matchedSet = createMemo(() => new Set(analysis()?.labels.map((l) => l.det) ?? []));
  const fitCurves = createMemo<FitCurve[]>(() => {
    const f = fix(), a = analysis(), t = manualTilt(), K = drawK();
    const out: FitCurve[] = [];
    if (f && a && placed(f)) {
      out.push({ kind: 'horizon', label: 'Horizon', paths: altitudeCurve(f.upCam, f.K, a.width, a.height, 0) });
      for (const alt of [10, 30, 60]) out.push({ kind: 'ring', label: `${alt}°`, paths: altitudeCurve(f.upCam, f.K, a.width, a.height, alt) });
    }
    if (t && a && K) {
      const up = upFromTilt(t.pitchDeg, t.rollDeg);
      out.push({ kind: 'manual', label: 'Your horizon', paths: altitudeCurve(up, K, a.width, a.height, 0) });
      // High up the horizon is far out of frame — rings near the zenith give the eye something to line up.
      for (const alt of [60, 80]) out.push({ kind: 'manual-ring', label: `${alt}°`, paths: altitudeCurve(up, K, a.width, a.height, alt) });
    }
    return out;
  });

  // ── What the map draws ──
  // Without a time only the latitude means anything: the sky turns 15° an hour.
  const timeKnown = () => !!localTime();
  const answer = createMemo<LatLng | null>(() => {
    const f = fix();
    return f && timeKnown() ? { lat: f.lat, lng: f.lng } : null;
  });
  const latitudeBand = createMemo(() => {
    const f = fix();
    if (!f || timeKnown() || !placed(f)) return null;
    const half = (2.45 * Math.sqrt(f.covKm[0][0])) / 111.19;
    return { south: Math.max(-89, f.lat - half), north: Math.min(89, f.lat + half) };
  });
  const outline = createMemo(() => {
    const f = fix();
    if (!f || !timeKnown() || f.line) return null;
    if (f.region && f.region.length > 2) return [...f.region, f.region[0]];
    return ellipseRing(f, f.covKm, 2.45);
  });
  const inner = createMemo(() => {
    const f = fix();
    return f && timeKnown() && !f.region && !f.line ? ellipseRing(f, f.covKm, 1) : null;
  });
  /** A line answer (or a long, narrow one): drawn as its band. */
  const line = createMemo(() => {
    const f = fix();
    return f?.line && timeKnown() ? f.line : null;
  });
  const circles = createMemo<StarCircle[]>(() => {
    const f = fix(), a = analysis();
    if (!f || !a || !show.circles || !placed(f) || !timeKnown()) return [];
    const matched = fixMatched();
    const named = f.altitudes
      .map((alt) => ({ alt, label: a.labels.find((l) => l.det === matched[alt.star]) }))
      .filter((x) => x.label?.name)
      .sort((p, q) => p.label!.mag - q.label!.mag)
      .slice(0, 5);
    return named.map(({ alt, label }) => ({ name: label!.name!, gp: alt.gp, ring: smallCircle(alt.gp, 90 - alt.altDeg) }));
  });
  const zoneCandidates = createMemo(() => {
    const f = fix(), off = effectiveOffset();
    if (!f || zoneKnown() || off === null || !placed(f)) return [];
    const out: Array<{ at: LatLng; label: string }> = [];
    for (let h = -12; h <= 14; h++) {
      const dOff = h - off / 60;
      if (Math.abs(dOff) < 0.01) continue;
      let lng = f.lng + EARTH_SIDEREAL_DEG_PER_HOUR * dOff;
      lng = ((((lng + 180) % 360) + 360) % 360) - 180;
      out.push({ at: { lat: f.lat, lng }, label: formatOffset(h * 60) });
    }
    return out;
  });

  // Frame the answer once per photo; after that the map is the user's. The memo keeps the frame it
  // made for a photo (its last value) until another photo has an answer to frame.
  const framed = createMemo<{ url: string; bounds: [LatLng, LatLng] } | null>((prev) => {
    const f = fix(), ring = outline(), p = photo();
    if (!f || !ring || !p || prev?.url === p.url || f.quality !== 'fix') return prev ?? null;
    const lats = ring.map((q) => q.lat), lngs = ring.map((q) => q.lng);
    return {
      url: p.url,
      bounds: [
        { lat: Math.max(-85, Math.min(...lats)), lng: Math.min(...lngs) },
        { lat: Math.min(85, Math.max(...lats)), lng: Math.max(...lngs) },
      ],
    };
  });
  const flyToBounds = () => framed()?.bounds ?? null;

  const plateFov = () => {
    const a = analysis();
    return a?.plate ? hfovFromFocal(a.plate.K.f, a.width) : null;
  };

  const chip = (active: boolean, tone: 'blue' | 'purple' | 'teal' | 'orange' | 'plain' = 'plain') =>
    `inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
      active
        ? {
            blue: 'border-accent-blue/40 text-accent-blue bg-accent-blue/10',
            purple: 'border-purple-400/50 text-purple-300 bg-purple-400/10',
            teal: 'border-teal-400/50 text-teal-300 bg-teal-400/10',
            orange: 'border-accent-orange/50 text-accent-orange bg-accent-orange/10',
            plain: 'border-white/20 text-text-primary bg-white/10',
          }[tone]
        : 'border-white/10 text-text-secondary bg-bg-tertiary hover:text-text-primary'
    }`;

  return (
    <div class="h-full flex flex-col">
      {/* ── Toolbar ── */}
      <div class="flex flex-wrap items-center gap-2 px-3 py-2 bg-bg-secondary border-b border-white/10 relative z-20">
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

        <Show when={photo()}>
          {/* Time */}
          <div class="relative">
            <button
              class={chip(true, !localTime() || !zoneKnown() ? 'orange' : 'plain')}
              onClick={() => setOpenPanel((p) => (p === 'time' ? null : 'time'))}
              title="When the photo was taken — the stars turn 15° an hour, so this sets your longitude"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" stroke-width="2" />
                <path stroke-linecap="round" stroke-width="2" d="M12 7v5l3 2" />
              </svg>
              {localTime() ? `${localTime().replace('T', ' ').slice(0, 19)} ${utcOffset() !== null ? formatOffset(utcOffset()!) : '· zone?'}` : 'Set the time'}
            </button>
            <Show when={openPanel() === 'time'}>
              <div class="absolute top-full left-0 mt-1 w-80 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2.5 shadow-xl">
                <label class="block text-xs text-text-secondary space-y-1">
                  <span>Local time on the camera's clock</span>
                  <input
                    type="datetime-local"
                    step="1"
                    class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary"
                    value={localTime().slice(0, 19)}
                    onChange={(e) => setLocalTime(e.currentTarget.value.length === 16 ? `${e.currentTarget.value}:00` : e.currentTarget.value)}
                  />
                </label>
                <label class="block text-xs text-text-secondary space-y-1">
                  <span>Time zone of that clock</span>
                  <select
                    class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary"
                    value={utcOffset() === null ? '' : String(utcOffset())}
                    onChange={(e) => setUtcOffset(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}
                  >
                    <option value="">Unknown — show me every option</option>
                    <For each={UTC_OFFSETS}>{(o) => <option value={o}>{formatOffset(o)}</option>}</For>
                  </select>
                </label>
                <p class="text-[11px] text-text-muted leading-relaxed">
                  <Show when={meta()?.offsetSource === 'exif'} fallback={meta()?.offsetSource === 'gps-clock' ? 'I worked the zone out from the GPS clock in the file.' : "The photo doesn't say which zone its clock was in. Until you pick one, the map shows where each zone would put you."}>
                    Read from the photo.
                  </Show>{' '}
                  Each minute off moves the answer ~15′ of longitude east–west.
                </p>
              </div>
            </Show>
          </div>

          {/* Lens */}
          <div class="relative">
            <button class={chip(!!plateFov(), 'blue')} onClick={() => setOpenPanel((p) => (p === 'lens' ? null : 'lens'))} title="Field of view — measured from the stars once they're matched">
              {plateFov() ? `FOV ${plateFov()!.toFixed(1)}° (measured)` : exifHfov() ? `FOV ${exifHfov()!.toFixed(1)}°?` : 'FOV ?'}
            </button>
            <Show when={openPanel() === 'lens'}>
              <div class="absolute top-full left-0 mt-1 w-72 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2 shadow-xl text-xs text-text-secondary">
                <p>
                  The stars measure the lens exactly once they're recognised. The photo's EXIF only gives the starting guess
                  {exifHfov() ? ` (${exifHfov()!.toFixed(1)}°)` : ''} — if the photo was cropped or zoomed and matching failed, give a better one:
                </p>
                <div class="flex gap-2">
                  <input
                    type="number"
                    min="5"
                    max="130"
                    step="0.5"
                    placeholder="e.g. 69"
                    class="flex-1 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary"
                    value={hfovHint() ?? ''}
                    onChange={(e) => setHfovHint(e.currentTarget.value ? Number(e.currentTarget.value) : null)}
                  />
                  <button class="px-2.5 py-1 rounded bg-accent-blue/20 text-accent-blue font-medium" onClick={() => void analyze()}>
                    Re-match
                  </button>
                </div>
                <Show when={analysis()?.plate}>
                  {(p) => (
                    <p class="text-text-muted">
                      k₁ {fix()?.K.k1.toFixed(4) ?? p().K.k1.toFixed(4)} · centre {(fix()?.K.cx ?? p().K.cx).toFixed(0)}, {(fix()?.K.cy ?? p().K.cy).toFixed(0)} px
                    </p>
                  )}
                </Show>
              </div>
            </Show>
          </div>

          <span class="w-px h-5 bg-white/10 mx-0.5" />

          {/* Vertical clues */}
          <div class="relative flex items-center">
            <button
              class={chip(tool() === 'tilt' || !!manualTilt(), 'orange')}
              disabled={!analysis()?.plate}
              onClick={() => {
                if (tool() === 'tilt') {
                  setTool('pan');
                  setOpenPanel(null);
                } else startTilt();
              }}
              title="Set the camera's tilt yourself: drag the yellow horizon line until it sits where the real horizon is"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-width="2" d="M3 15l18-5M12 5v3m0 8v3" />
              </svg>
              {tool() === 'tilt'
                ? 'Tilting — Esc to stop'
                : manualTilt()
                  ? `Tilt ${manualTilt()!.pitchDeg.toFixed(1)}° · roll ${manualTilt()!.rollDeg.toFixed(1)}°`
                  : 'Tilt by hand'}
            </button>
            <Show when={openPanel() === 'tilt' && manualTilt()}>
              {(tilt) => (
                <div class="absolute top-full left-0 mt-1 w-80 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2.5 shadow-xl text-xs text-text-secondary">
                  <p>
                    Drag on the photo: <b class="text-text-primary">up/down</b> tilts (the yellow horizon follows your pointer), <b class="text-text-primary">sideways</b> rotates
                    (Shift for fine). Ctrl/⌘- or right-drag works any time. Put the line where level really is — or, pointing high, put the yellow
                    cross where straight up was.
                  </p>
                  <div class="grid grid-cols-2 gap-2">
                    <For each={[['pitchDeg', 'Pitch (90° = straight up)'], ['rollDeg', 'Roll (clockwise +)']] as const}>
                      {([key, label]) => (
                        <label class="space-y-1">
                          <span>{label}</span>
                          <div class="flex items-center gap-1">
                            <button class="w-6 h-7 rounded bg-bg-tertiary border border-white/10 text-text-primary" onClick={() => nudge(key, -0.1)}>
                              −
                            </button>
                            <input
                              type="number"
                              step="0.1"
                              class="w-full min-w-0 bg-bg-tertiary border border-white/10 rounded px-1.5 py-1 text-sm text-text-primary"
                              value={tilt()[key].toFixed(2)}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value);
                                const t = manualTilt();
                                if (t && Number.isFinite(v)) nudge(key, v - t[key]);
                              }}
                            />
                            <button class="w-6 h-7 rounded bg-bg-tertiary border border-white/10 text-text-primary" onClick={() => nudge(key, 0.1)}>
                              +
                            </button>
                          </div>
                        </label>
                      )}
                    </For>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-text-muted">Quick:</span>
                    <button class="px-2 py-0.5 rounded-full border border-white/10 bg-bg-tertiary text-text-primary hover:bg-white/10" onClick={() => setTilt(0, manualTilt()?.rollDeg ?? 0)}>
                      Level
                    </button>
                    <button
                      class="px-2 py-0.5 rounded-full border border-white/10 bg-bg-tertiary text-text-primary hover:bg-white/10"
                      title="Pointing straight overhead — the yellow cross sits in the middle of the photo"
                      onClick={() => setTilt(90, manualTilt()?.rollDeg ?? 0)}
                    >
                      Straight up
                    </button>
                    <span class="text-text-muted">— past 90° means leaning back over your head</span>
                  </div>
                  <div class="space-y-1">
                    <span>How sure are you?</span>
                    <div class="grid grid-cols-3 rounded-lg border border-white/10 overflow-hidden text-[11px] font-medium">
                      <For each={[[0.3, 'Lined up'], [1, 'Eyeballed'], [3, 'Rough']] as const}>
                        {([sigma, label]) => (
                          <button
                            class={`px-1 py-1.5 transition-colors ${manualSigma() === sigma ? 'bg-accent-orange/20 text-accent-orange' : 'text-text-muted hover:text-text-primary hover:bg-white/5'}`}
                            onClick={() => setManualSigma(sigma)}
                            title={`Counts as good to ±${sigma}° (1° of tilt ≈ ${formatAbout(110)})`}
                          >
                            {label} ±{sigma}°
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                  <div class="flex items-center justify-between pt-0.5">
                    <button
                      class="text-accent-blue hover:underline disabled:opacity-40"
                      disabled={!fitTilt()}
                      onClick={() => {
                        const t = fitTilt();
                        if (t) setTilt(t.pitchDeg, t.rollDeg);
                      }}
                    >
                      Snap to the current answer
                    </button>
                    <button
                      class="text-text-muted hover:text-accent-red"
                      onClick={() => {
                        setManualTilt(null);
                        setTool('pan');
                        setOpenPanel(null);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                  <p class="text-text-muted">Over the sea from up high the horizon dips a little below level — the Sea horizon tool corrects for that; this one doesn't.</p>
                </div>
              )}
            </Show>
          </div>
          <Show when={meta()?.accelUp}>
            <button
              class={chip(useAccel(), 'blue')}
              onClick={() => setUseAccel((v) => !v)}
              title={`The phone's accelerometer, recorded in the photo: which way gravity pointed (good to ~1–2°, about ${formatAbout(100, 200)})`}
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19V5m0 0l-5 5m5-5l5 5" />
              </svg>
              Phone's tilt sensor {useAccel() ? 'on' : 'off'}
            </button>
          </Show>
          <button
            class={chip(levelApplies(), 'blue')}
            disabled={sensorRoll() || !!manualTilt()}
            onClick={() => setHeldLevel((v) => !v)}
            title={
              sensorRoll()
                ? "The phone's tilt sensor measured how level you held it, so I don't need to assume it"
                : manualTilt()
                  ? 'Your hand tilt sets the roll, so I don\'t assume it'
                  : `I assume the picture's long edge was level, to about ±${LEVEL_SIGMA_DEG}° — people hold phones square to the horizon. That puts you on a line on the map. Turn it off if you tilted the phone on purpose. Pointing straight up there's no "level", and it has no say.`
            }
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <rect x="3" y="9" width="18" height="6" rx="3" stroke-width="2" />
              <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
            </svg>
            Held level {levelApplies() ? 'on' : 'off'}
          </button>
          <div class="flex items-center">
            <button
              class={chip(tool() === 'vertical' || verticals.length > 0, 'purple')}
              onClick={() => setTool((t) => (t === 'vertical' ? 'pan' : 'vertical'))}
              title="Drag along anything that stands straight up in the world — a building edge, a pole, a door frame"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-width="2" d="M12 3v18M8 3h8M8 21h8" />
              </svg>
              {tool() === 'vertical' ? 'Drawing verticals — Esc to stop' : `Verticals${verticals.length ? ` (${verticals.length})` : ''}`}
            </button>
            <Show when={verticals.length}>
              <button class="ml-1 text-[11px] text-text-muted hover:text-accent-red" onClick={() => setVerticals((v) => { v.pop(); })} title="Remove the last vertical">
                undo
              </button>
            </Show>
          </div>
          <div class="relative flex items-center">
            <button
              class={chip(tool() === 'horizon' || horizon.length > 0, 'teal')}
              onClick={() => {
                // The tool as it will be: the signal shows it a flush from now.
                const next = tool() === 'horizon' ? 'pan' : 'horizon';
                setTool(next);
                setOpenPanel(next === 'horizon' ? 'horizon' : null);
              }}
              title="Click points along a SEA horizon (hills and buildings aren't level, so they don't count)"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-width="2" d="M3 14h18M5 18c2-1 4-1 6 0s4 1 6 0" />
              </svg>
              {tool() === 'horizon' ? 'Marking sea horizon — Esc to stop' : `Sea horizon${horizon.length ? ` (${horizon.length})` : ''}`}
            </button>
            <Show when={horizon.length}>
              <button class="ml-1 text-[11px] text-text-muted hover:text-accent-red" onClick={() => setHorizon((h) => { h.pop(); })} title="Remove the last point">
                undo
              </button>
            </Show>
            <Show when={openPanel() === 'horizon'}>
              <div class="absolute top-full left-0 mt-1 w-72 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2 shadow-xl text-xs text-text-secondary">
                <p>Click along the line where sea meets sky, across as much of the frame as you can.</p>
                <label class="flex items-center gap-2">
                  <span class="flex-1">Your eyes were about</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    class="w-20 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary"
                    value={eyeHeight()}
                    onChange={(e) => setEyeHeight(Math.max(0, Number(e.currentTarget.value) || 0))}
                  />
                  <span>m above the water</span>
                </label>
                <p class="text-text-muted">From higher up the sea horizon dips below level — 2 m dips it 2.5′, 50 m dips it 12′. I correct for it.</p>
              </div>
            </Show>
          </div>
          <div class="relative">
            <button
              class={chip(elevation() !== null || temperature() !== null)}
              onClick={() => setOpenPanel((p) => (p === 'atmosphere' ? null : 'atmosphere'))}
              title="Air pressure and temperature set how much the air bends starlight near the horizon"
            >
              Atmosphere
            </button>
            <Show when={openPanel() === 'atmosphere'}>
              <div class="absolute top-full left-0 mt-1 w-72 bg-bg-secondary border border-white/10 rounded-lg p-3 space-y-2 shadow-xl text-xs text-text-secondary">
                <p>Optional. The air lifts stars near the horizon by up to half a degree; knowing the weather sharpens that clue. Leave blank and I'll fit it.</p>
                <label class="flex items-center gap-2">
                  <span class="flex-1">Elevation</span>
                  <input type="number" step="10" class="w-24 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary" value={elevation() ?? ''} onChange={(e) => setElevation(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))} />
                  <span>m</span>
                </label>
                <label class="flex items-center gap-2">
                  <span class="flex-1">Temperature</span>
                  <input type="number" step="1" class="w-24 bg-bg-tertiary border border-white/10 rounded px-2 py-1 text-sm text-text-primary" value={temperature() ?? ''} onChange={(e) => setTemperature(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))} />
                  <span>°C</span>
                </label>
              </div>
            </Show>
          </div>

          <span class="w-px h-5 bg-white/10 mx-0.5" />

          {/* What's drawn — one menu, so the toolbar stays a single row */}
          <div class="relative">
            <button class={chip(openPanel() === 'layers')} onClick={() => setOpenPanel((p) => (p === 'layers' ? null : 'layers'))}>
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 3l9 5-9 5-9-5 9-5zm-9 10l9 5 9-5" />
              </svg>
              Layers
            </button>
            <Show when={openPanel() === 'layers'}>
              <div class="absolute top-full right-0 sm:left-0 sm:right-auto mt-1 w-60 bg-bg-secondary border border-white/10 rounded-lg p-1.5 shadow-xl">
                <For
                  each={[
                    ['constellations', 'Constellation figures', 'on the photo'],
                    ['labels', 'Star names', 'the brightest ones'],
                    ['detections', 'Every dot I found', "including the ones I couldn't name"],
                    ['fit', 'Fitted horizon', 'and the 10° / 30° / 60° rings'],
                    ['circles', 'Star circles', 'on the map — where each star stood that high'],
                  ] as const}
                >
                  {([key, label, hint]) => (
                    <label class="flex items-start gap-2 px-2 py-1.5 rounded hover:bg-white/5 cursor-pointer">
                      <input type="checkbox" class="mt-0.5 accent-[#3b82f6]" checked={show[key]} onChange={() => setShow((s) => { s[key] = !s[key]; })} />
                      <span class="text-xs">
                        <span class="text-text-primary">{label}</span>
                        <span class="block text-text-muted">{hint}</span>
                      </span>
                    </label>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* ── Photo | map ── */}
      <div class="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div class="relative flex-1 min-h-[45%] lg:min-h-0 lg:w-1/2 border-b lg:border-b-0 lg:border-r border-white/10" onClick={() => openPanel() && openPanel() !== 'tilt' && setOpenPanel(null)}>
          <SkyPhotoPane
            url={photo()?.url ?? null}
            width={analysis()?.width ?? photo()?.width ?? 0}
            height={analysis()?.height ?? photo()?.height ?? 0}
            busy={busy()}
            loadError={loadError()}
            detections={analysis()?.detections ?? []}
            matched={matchedSet()}
            labels={analysis()?.labels ?? []}
            constellations={analysis()?.constellations ?? []}
            fitCurves={fitCurves()}
            verticals={verticals}
            horizon={horizon}
            tool={tool()}
            show={show}
            accept={PHOTO_ACCEPT}
            onFiles={handleFiles}
            onAddVertical={(l) => setVerticals((v) => { v.push(l); })}
            onRemoveVertical={(i) => setVerticals((v) => { v.splice(i, 1); })}
            onAddHorizon={(p) => setHorizon((h) => { h.push(p); })}
            onRemoveHorizon={(i) => setHorizon((h) => { h.splice(i, 1); })}
            onExitTool={() => {
              setTool('pan');
              if (openPanel() === 'tilt') setOpenPanel(null);
            }}
            tiltStart={analysis()?.plate ? tiltGuess() : null}
            focalPx={drawK()?.f ?? null}
            onTilt={setTilt}
            manualZenith={manualZenith()}
          />
        </div>
        <div class="relative flex-1 min-h-[35%] lg:min-h-0">
          <Map center={{ lat: 30, lng: 10 }} zoom={1.6} flyToBounds={flyToBounds()} flyToMaxZoom={9}>
            <SkyMapLayers
              answer={answer()}
              outline={outline()}
              line={line()}
              band={latitudeBand()}
              inner={inner()}
              quality={fix()?.quality ?? null}
              circles={circles()}
              zoneCandidates={zoneCandidates()}
              exifGps={exif()?.gps ?? null}
            />
          </Map>
        </div>
      </div>

      <AnswerBar
        hasPhoto={!!photo()}
        analysis={analysis()}
        analysisError={analysisError()}
        fix={fix()}
        fixing={fixing()}
        timeKnown={!!localTime()}
        zoneKnown={zoneKnown()}
        accelAvailable={!!meta()?.accelUp}
        hasVerticals={verticals.length > 0}
        hasHorizon={horizon.length > 0}
        exifGps={exif()?.gps ?? null}
      />
    </div>
  );
}

export default StarPinpoint;
