import { describe, it, expect } from 'vitest';
import {
  solvePinpoint,
  calibrateFov,
  explainPinpoint,
  predictLandmarkCone,
  hfovToFocalPx,
  fovFitIsTrustworthy,
  compassPose,
  compassView,
  compassLandmarkCone,
  type PinpointObservation,
} from './solver';
import { estimateHfov, hfovFromEquivFocal } from './fov';
import { decodeDarktableClipping } from './exif';
import { lookupSensor, SENSOR_FORMATS } from './sensor-db';
import type { Coordinate } from '@tpg-kit/base';

const R_EARTH = 6371008.8;
const DEG = Math.PI / 180;

/**
 * Ground-truth projection: where does a landmark land horizontally in the
 * frame for a camera at `camera` looking along `headingDeg`? Uses its own
 * equirectangular frame (centred on the camera, unlike the solver's
 * landmark-centroid frame) so it isn't just mirroring the implementation.
 */
function projectPx(camera: Coordinate, headingDeg: number, landmark: Coordinate, hfovDeg: number, imageWidthPx: number): number {
  const x = (landmark.lng - camera.lng) * DEG * Math.cos(camera.lat * DEG) * R_EARTH;
  const y = (landmark.lat - camera.lat) * DEG * R_EARTH;
  const bearing = Math.atan2(x, y);
  let rel = bearing - headingDeg * DEG;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel < -Math.PI) rel += 2 * Math.PI;
  return imageWidthPx / 2 + hfovToFocalPx(hfovDeg, imageWidthPx) * Math.tan(rel);
}

function metersBetween(a: Coordinate, b: Coordinate): number {
  const x = (b.lng - a.lng) * DEG * Math.cos(a.lat * DEG) * R_EARTH;
  const y = (b.lat - a.lat) * DEG * R_EARTH;
  return Math.hypot(x, y);
}

function makeObservations(camera: Coordinate, headingDeg: number, hfovDeg: number, imageWidthPx: number, landmarks: Coordinate[]): PinpointObservation[] {
  return landmarks.map((coord, i) => ({
    id: `lm${i + 1}`,
    px: projectPx(camera, headingDeg, coord, hfovDeg, imageWidthPx),
    coord,
  }));
}

// A camera in Copenhagen looking north-east across the harbour.
const CAMERA: Coordinate = { lat: 55.6761, lng: 12.5683 };
const HEADING = 40;
const HFOV = 62;
const IMG_W = 6000;

// Landmarks 0.8–4 km away, spread across the field of view.
const LANDMARKS: Coordinate[] = [
  { lat: 55.6925, lng: 12.5745 }, // far left of frame
  { lat: 55.689, lng: 12.595 },
  { lat: 55.6832, lng: 12.601 },
  { lat: 55.68, lng: 12.612 },
  { lat: 55.677, lng: 12.625 }, // far right of frame
];

describe('solvePinpoint', () => {
  it('recovers the camera exactly from 3 landmarks (analytic resection)', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 3));
    const result = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });

    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    expect(metersBetween(result.camera, CAMERA)).toBeLessThan(15);
    expect(Math.abs(result.headingDeg - HEADING)).toBeLessThan(0.3);
    expect(result.exactFit).toBe(true);
    expect(result.rmsDeg).toBeLessThan(0.1);
    expect(result.arcs).toHaveLength(2);
    expect(result.rays).toHaveLength(3);
    expect(result.fovWedge.length).toBeGreaterThan(10);
  });

  it('recovers the camera from 5 landmarks with pixel noise', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS);
    // Deterministic ±2px "click error"
    const noisy = obs.map((o, i) => ({ ...o, px: o.px + (i % 2 === 0 ? 2 : -2) }));
    const result = solvePinpoint({ observations: noisy, hfovDeg: HFOV, imageWidthPx: IMG_W });

    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    expect(metersBetween(result.camera, CAMERA)).toBeLessThan(100);
    expect(Math.abs(result.headingDeg - HEADING)).toBeLessThan(0.5);
    expect(result.exactFit).toBe(false);
    expect(result.uncertaintyM).not.toBeNull();
    expect(result.uncertaintyM!).toBeGreaterThan(0);
  });

  it('residual sight lines pass through the landmarks', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const result = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });
    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    for (const r of result.residuals) {
      expect(Math.abs(r.errorDeg)).toBeLessThan(0.1);
      expect(r.distanceM).toBeGreaterThan(500);
      expect(r.distanceM).toBeLessThan(5000);
      // The projected "should be here" pixel column lands on the click.
      const clicked = obs.find((o) => o.id === r.id)!.px;
      expect(Math.abs(r.predictedPx - clicked)).toBeLessThan(10);
    }
  });

  it('returns the locus arc for 2 landmarks, and the true camera lies on it', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, [LANDMARKS[0], LANDMARKS[4]]);
    const result = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });

    expect(result.status).toBe('locus');
    if (result.status !== 'locus') return;
    expect(result.arc.path.length).toBeGreaterThan(50);
    const minDist = Math.min(...result.arc.path.map((p) => metersBetween(p, CAMERA)));
    // The arc is sampled, so allow up to roughly one sample spacing.
    expect(minDist).toBeLessThan(200);
  });

  it('sizes the FOV wedge to a user-set view depth', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 3));
    const base = { observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W };
    const auto = solvePinpoint(base);
    const deep = solvePinpoint({ ...base, viewDepthM: 50_000 });
    expect(auto.status).toBe('solved');
    expect(deep.status).toBe('solved');
    if (auto.status !== 'solved' || deep.status !== 'solved') return;
    // Wedge ring points (excluding the camera at both ends) sit at the radius.
    const autoR = metersBetween(auto.camera, auto.fovWedge[1]);
    const deepR = metersBetween(deep.camera, deep.fovWedge[1]);
    expect(deepR).toBeGreaterThan(49_500);
    expect(deepR).toBeLessThan(50_500);
    expect(autoR).toBeLessThan(10_000); // auto: 1.18× farthest landmark (~4.5km)
  });

  it('needs at least 2 landmarks', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, [LANDMARKS[0]]);
    const result = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });
    expect(result.status).toBe('insufficient');
  });

  it('rejects a nonsense FOV', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 3));
    expect(solvePinpoint({ observations: obs, hfovDeg: 0, imageWidthPx: IMG_W }).status).toBe('insufficient');
    expect(solvePinpoint({ observations: obs, hfovDeg: 180, imageWidthPx: IMG_W }).status).toBe('insufficient');
  });

  it('survives degenerate geometry (landmarks in nearly the same direction) without throwing', () => {
    // Three landmarks almost exactly behind each other as seen from the camera.
    const inline: Coordinate[] = [
      { lat: 55.685, lng: 12.582 },
      { lat: 55.694, lng: 12.5958 },
      { lat: 55.703, lng: 12.6097 },
    ];
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, inline);
    const result = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });
    expect(['solved', 'insufficient']).toContain(result.status);
    if (result.status === 'solved') {
      expect(isFinite(result.camera.lat)).toBe(true);
      expect(isFinite(result.camera.lng)).toBe(true);
    }
  });

  it('has no systematic bias for far, wide-spread landmarks (mountain-range scale)', () => {
    // Observations generated with EXACT spherical bearings. At these spans
    // the flat-plane bearing is off by several tenths of a degree for the
    // far side landmarks (meridian convergence), which used to read as
    // "overcompensation" on exactly those points.
    const sphericalBearing = (from: Coordinate, to: Coordinate) => {
      const p1 = from.lat * DEG,
        p2 = to.lat * DEG,
        dl = (to.lng - from.lng) * DEG;
      return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
    };
    const destination = (o: Coordinate, bearingDeg: number, distM: number): Coordinate => {
      const d = distM / R_EARTH,
        b = bearingDeg * DEG,
        p1 = o.lat * DEG;
      const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
      const l2 = o.lng * DEG + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
      return { lat: p2 / DEG, lng: l2 / DEG };
    };

    const hfov = 65,
      imgW = 6000,
      heading = 38;
    const fpx = hfovToFocalPx(hfov, imgW);
    const farLandmarks = [
      destination(CAMERA, 8, 25_000),
      destination(CAMERA, 24, 70_000), // far, left-centre
      destination(CAMERA, 44, 40_000),
      destination(CAMERA, 66, 55_000), // far, way off to the right
    ];
    const obs: PinpointObservation[] = farLandmarks.map((coord, i) => {
      let rel = sphericalBearing(CAMERA, coord) - heading * DEG;
      while (rel > Math.PI) rel -= 2 * Math.PI;
      while (rel < -Math.PI) rel += 2 * Math.PI;
      return { id: `far${i + 1}`, px: imgW / 2 + fpx * Math.tan(rel), coord };
    });

    const result = solvePinpoint({ observations: obs, hfovDeg: hfov, imageWidthPx: imgW });
    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    expect(metersBetween(result.camera, CAMERA)).toBeLessThan(50);
    expect(result.rmsDeg).toBeLessThan(0.05);
    expect(Math.abs(result.headingDeg - heading)).toBeLessThan(0.1);
  });

  it('works in a portrait crop (narrow FOV from a zoomed lens)', () => {
    const hfov = 15.5;
    const imgW = 4000;
    const obs = makeObservations(CAMERA, HEADING, hfov, imgW, [
      { lat: 55.69, lng: 12.586 },
      { lat: 55.688, lng: 12.5915 },
      { lat: 55.6858, lng: 12.596 },
    ]);
    const result = solvePinpoint({ observations: obs, hfovDeg: hfov, imageWidthPx: imgW });
    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    expect(metersBetween(result.camera, CAMERA)).toBeLessThan(60);
  });
});

describe('camera tilt (pitch / roll)', () => {
  // Independent ground-truth projection through explicit rotation matrices
  // (world → camera), so it doesn't mirror the solver's forward model. A
  // landmark is placed at a relative azimuth (bearing − heading) and a chosen
  // elevation, then projected into a camera tilted by pitch φ and roll ρ.
  function projectTilted(
    camera: Coordinate,
    headingDeg: number,
    pitchDeg: number,
    rollDeg: number,
    landmark: Coordinate,
    elevationDeg: number,
    hfovDeg: number,
    imgW: number,
    imgH: number,
  ): { px: number; py: number } {
    const x = (landmark.lng - camera.lng) * DEG * Math.cos(camera.lat * DEG) * R_EARTH;
    const y = (landmark.lat - camera.lat) * DEG * R_EARTH;
    let alpha = Math.atan2(x, y) - headingDeg * DEG;
    while (alpha > Math.PI) alpha -= 2 * Math.PI;
    while (alpha < -Math.PI) alpha += 2 * Math.PI;
    const eps = elevationDeg * DEG;
    // Heading-relative world ray: E = sinα cosε, N = cosα cosε, U = sinε.
    const E = Math.sin(alpha) * Math.cos(eps);
    const N = Math.cos(alpha) * Math.cos(eps);
    const U = Math.sin(eps);
    // M0⁻¹: (E,N,U) → camera-level (Xc, Yc, Zc) = (E, −U, N).
    let Xc = E;
    let Yc = -U;
    let Zc = N;
    // Undo pitch (rotation about camera x by −φ).
    const phi = pitchDeg * DEG;
    const Yp = Yc * Math.cos(phi) + Zc * Math.sin(phi);
    const Zp = -Yc * Math.sin(phi) + Zc * Math.cos(phi);
    Yc = Yp;
    Zc = Zp;
    // Undo roll (rotation about camera z by −ρ).
    const rho = rollDeg * DEG;
    const Xr = Xc * Math.cos(rho) + Yc * Math.sin(rho);
    const Yr = -Xc * Math.sin(rho) + Yc * Math.cos(rho);
    Xc = Xr;
    Yc = Yr;
    const f = hfovToFocalPx(hfovDeg, imgW);
    return { px: imgW / 2 + (f * Xc) / Zc, py: imgH / 2 + (f * Yc) / Zc };
  }

  const HFOV = 62;
  const IMG_W = 6000;
  const IMG_H = 4000;
  const HEADING = 40;
  const PITCH = 13; // tilted up at a skyline
  const ROLL = -6; // horizon tips down to the left
  const atBearing = (bearingDeg: number, distM: number): Coordinate => ({
    lat: CAMERA.lat + (distM * Math.cos(bearingDeg * DEG)) / (R_EARTH * DEG),
    lng: CAMERA.lng + (distM * Math.sin(bearingDeg * DEG)) / (R_EARTH * DEG * Math.cos(CAMERA.lat * DEG)),
  });
  // Landmarks spanning the frame in bearing AND in elevation (vertical spread
  // is what makes tilt separable from a level camera).
  const SCENE: Array<[number, number, number]> = [
    [22, 3200, 9], // bearing°, distance m, elevation°
    [31, 1500, 2],
    [40, 5000, 11],
    [49, 1800, 4],
    [58, 4200, 8],
  ];
  const makeTiltObs = (): (PinpointObservation & { py: number })[] =>
    SCENE.map(([b, d, e], i) => {
      const coord = atBearing(b, d);
      const { px, py } = projectTilted(CAMERA, HEADING, PITCH, ROLL, coord, e, HFOV, IMG_W, IMG_H);
      return { id: `lm${i}`, px, py, coord };
    });

  it('recovers the camera when pitch and roll are supplied', () => {
    const obs = makeTiltObs();
    const result = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      imageHeightPx: IMG_H,
      pitchDeg: PITCH,
      rollDeg: ROLL,
    });
    expect(result.status).toBe('solved');
    if (result.status !== 'solved') return;
    expect(metersBetween(result.camera, CAMERA)).toBeLessThan(30);
    expect(Math.abs(result.headingDeg - HEADING)).toBeLessThan(0.2);
    expect(result.rmsDeg).toBeLessThan(0.05);
  });

  it('is biased if the tilt is ignored (level model on tilted data)', () => {
    const obs = makeTiltObs();
    const tilted = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      imageHeightPx: IMG_H,
      pitchDeg: PITCH,
      rollDeg: ROLL,
    });
    const level = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      imageHeightPx: IMG_H,
    });
    expect(tilted.status).toBe('solved');
    expect(level.status).toBe('solved');
    if (tilted.status !== 'solved' || level.status !== 'solved') return;
    // Ignoring a real 13°/6° tilt leaves a residual the tilt-aware fit clears,
    // and shifts the fix well away from truth.
    expect(level.rmsDeg).toBeGreaterThan(0.12);
    expect(level.rmsDeg).toBeGreaterThan(tilted.rmsDeg * 4);
    expect(metersBetween(level.camera, CAMERA)).toBeGreaterThan(metersBetween(tilted.camera, CAMERA) * 3);
  });

  it('is identical to the level model at zero tilt', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const withZeros = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      pitchDeg: 0,
      rollDeg: 0,
    });
    const without = solvePinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });
    expect(withZeros.status).toBe('solved');
    expect(without.status).toBe('solved');
    if (withZeros.status !== 'solved' || without.status !== 'solved') return;
    expect(withZeros.camera.lat).toBeCloseTo(without.camera.lat, 10);
    expect(withZeros.camera.lng).toBeCloseTo(without.camera.lng, 10);
  });
});

describe('calibrateFov', () => {
  // Telephoto scene with depth diversity: near buildings + a far landmark,
  // spread across the frame — the geometry that makes FOV identifiable.
  const TRUE_HFOV = 8;
  const TELE_IMG_W = 6000;
  const TELE_HEADING = 30;
  // Place landmarks by bearing/distance from the camera so they land inside
  // the 8° frame (bearings 26°–34°): near buildings + two far "bridges".
  const atBearing = (bearingDeg: number, distM: number): Coordinate => ({
    lat: CAMERA.lat + (distM * Math.cos(bearingDeg * DEG)) / (R_EARTH * DEG),
    lng: CAMERA.lng + (distM * Math.sin(bearingDeg * DEG)) / (R_EARTH * DEG * Math.cos(CAMERA.lat * DEG)),
  });
  const TELE_LANDMARKS: Coordinate[] = [
    atBearing(26.5, 900),
    atBearing(29, 1100),
    atBearing(31.5, 950),
    atBearing(33.5, 5500), // far, right of frame
    atBearing(27.5, 5600), // far, left-centre
  ];

  it('recovers the true FOV when the assumed FOV is 10% off', () => {
    const obs = makeObservations(CAMERA, TELE_HEADING, TRUE_HFOV, TELE_IMG_W, TELE_LANDMARKS);
    // Solve believing the FOV is 8.8° when the photo was really 8°.
    const cal = calibrateFov({ observations: obs, hfovDeg: 8.8, imageWidthPx: TELE_IMG_W });
    expect(cal).not.toBeNull();
    // Small tolerance: the test's projection frame differs slightly from the
    // solver's (camera-centred vs landmark-centroid tangent plane).
    expect(Math.abs(cal!.hfovDeg - TRUE_HFOV)).toBeLessThan(0.15);
    expect(cal!.rmsAfterDeg).toBeLessThan(cal!.rmsBeforeDeg);
    expect(cal!.sigmaHfovDeg).toBeLessThan(0.5);
    // The wrong FOV had pushed the camera along the view axis — co-fitting
    // should move it back by a meaningful amount.
    expect(cal!.cameraShiftM).toBeGreaterThan(10);
  });

  it('confirms a correct FOV instead of inventing a change', () => {
    const obs = makeObservations(CAMERA, TELE_HEADING, TRUE_HFOV, TELE_IMG_W, TELE_LANDMARKS);
    const cal = calibrateFov({ observations: obs, hfovDeg: TRUE_HFOV, imageWidthPx: TELE_IMG_W });
    expect(cal).not.toBeNull();
    expect(Math.abs(cal!.hfovDeg - TRUE_HFOV)).toBeLessThan(0.1);
  });

  it('reports high uncertainty for clustered landmarks (no depth/bearing diversity)', () => {
    // Four landmarks at nearly the same bearing AND distance — near-duplicate
    // constraints that must NOT be allowed to "calibrate" the FOV.
    const clustered: Coordinate[] = [atBearing(29.5, 5000), atBearing(30.2, 5030), atBearing(29.8, 4970), atBearing(30.6, 5050)];
    const obs = makeObservations(CAMERA, TELE_HEADING, TRUE_HFOV, TELE_IMG_W, clustered);
    const cal = calibrateFov({ observations: obs, hfovDeg: 8.8, imageWidthPx: TELE_IMG_W });
    // Either the fit collapses entirely, or the uncertainty is far too large
    // to act on (the UI applies nothing above ~8% of the FOV).
    if (cal) expect(cal.sigmaHfovDeg).toBeGreaterThan(8.8 * 0.08);
  });

  it('needs at least 4 landmarks', () => {
    const obs = makeObservations(CAMERA, TELE_HEADING, TRUE_HFOV, TELE_IMG_W, TELE_LANDMARKS.slice(0, 3));
    expect(calibrateFov({ observations: obs, hfovDeg: 8.8, imageWidthPx: TELE_IMG_W })).toBeNull();
  });
});

describe('fovFitIsTrustworthy (Auto FOV gate)', () => {
  // A far, wide-spread scene (tens of km): a fixed noise floor inflates the
  // reported FOV sigma into degrees, but the fit is exact — Auto must still
  // adopt it. Regression for "Auto FOV never updates on distant photos".
  const sphBearing = (from: Coordinate, to: Coordinate) => {
    const p1 = from.lat * DEG,
      p2 = to.lat * DEG,
      dl = (to.lng - from.lng) * DEG;
    return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
  };
  const HEADING = 40;
  const atBearing = (bDeg: number, dM: number): Coordinate => ({
    lat: CAMERA.lat + (dM * Math.cos(bDeg * DEG)) / (R_EARTH * DEG),
    lng: CAMERA.lng + (dM * Math.sin(bDeg * DEG)) / (R_EARTH * DEG * Math.cos(CAMERA.lat * DEG)),
  });
  const projectFar = (scene: Coordinate[], hfovDeg: number, imgW: number): PinpointObservation[] => {
    const fpx = hfovToFocalPx(hfovDeg, imgW);
    return scene.map((coord, i) => {
      let rel = sphBearing(CAMERA, coord) - HEADING * DEG;
      while (rel > Math.PI) rel -= 2 * Math.PI;
      while (rel < -Math.PI) rel += 2 * Math.PI;
      return { id: `lm${i}`, px: imgW / 2 + fpx * Math.tan(rel), coord };
    });
  };
  const IMG_W = 6000;
  const farScene = [atBearing(35, 42_000), atBearing(38, 78_000), atBearing(41, 55_000), atBearing(44, 65_000), atBearing(46, 48_000)];

  it('adopts a real correction on a far, wide-spread scene despite large sigma', () => {
    // True FOV 14°, seeded 12° — the exact case a user reported.
    const obs = projectFar(farScene, 14, IMG_W);
    const cal = calibrateFov({ observations: obs, hfovDeg: 12, imageWidthPx: IMG_W });
    expect(cal).not.toBeNull();
    expect(cal!.hfovDeg).toBeCloseTo(14, 1);
    // The absolute-sigma gate would have rejected this…
    expect(cal!.sigmaHfovDeg).toBeGreaterThan(12 * 0.08);
    // …but the residual collapse makes it trustworthy.
    expect(cal!.rmsAfterDeg).toBeLessThan(cal!.rmsBeforeDeg * 0.6);
    expect(fovFitIsTrustworthy(cal!, 12)).toBe(true);
  });

  it('rejects a clustered (single-depth) scene where the FOV is undetermined', () => {
    const clustered = [atBearing(39.6, 70_000), atBearing(40.2, 70_400), atBearing(39.9, 69_700), atBearing(40.5, 70_200), atBearing(40.1, 70_050)];
    const obs = projectFar(clustered, 14, IMG_W);
    const cal = calibrateFov({ observations: obs, hfovDeg: 12, imageWidthPx: IMG_W });
    if (cal) expect(fovFitIsTrustworthy(cal, 12)).toBe(false);
  });

  it('makes no change when the FOV is already right (no residual to recover)', () => {
    const obs = projectFar(farScene, 14, IMG_W);
    const cal = calibrateFov({ observations: obs, hfovDeg: 14, imageWidthPx: IMG_W });
    expect(cal).not.toBeNull();
    // Already correct → no meaningful residual drop → not "trustworthy change".
    expect(fovFitIsTrustworthy(cal!, 14)).toBe(false);
  });

  it('FOV-only stays trustworthy at 6 points where distortion co-fit does not', () => {
    // Adding a 6th point used to flip Auto into co-fitting k₁, which the
    // far / narrow-angle geometry can't separate from the FOV — it lurched.
    // Auto now fits FOV only: that stays solid; the distortion co-fit does not.
    const six = [...farScene, atBearing(37, 60_000)];
    const obs = projectFar(six, 14, IMG_W).map((o, i) => ({ ...o, py: 1000 + i * 350 }));
    const base = { observations: obs, hfovDeg: 12, imageWidthPx: IMG_W, imageHeightPx: 4000 };
    const fovOnly = calibrateFov(base);
    expect(fovOnly).not.toBeNull();
    expect(fovOnly!.hfovDeg).toBeCloseTo(14, 1);
    expect(fovFitIsTrustworthy(fovOnly!, 12)).toBe(true);
    // The distortion-inclusive fit is not adoptable here (null or untrustworthy).
    const withK1 = calibrateFov(base, { fitDistortion: true });
    expect(withK1 === null || !fovFitIsTrustworthy(withK1, 12)).toBe(true);
  });

  // Auto with no FOV set starts from an assumed 60° — which can be ×7 off.
  describe('from an assumed 60° (wide)', () => {
    const tele = [atBearing(36.8, 900), atBearing(38.5, 5500), atBearing(40.2, 1100), atBearing(42, 5600), atBearing(43.3, 950)];
    const ultraWide = [atBearing(-6, 80), atBearing(15, 400), atBearing(38, 200), atBearing(62, 600), atBearing(85, 150)];
    const fitFrom60 = (obs: PinpointObservation[], wide = true) => calibrateFov({ observations: obs, hfovDeg: 60, imageWidthPx: IMG_W }, { wide });

    it.each([
      ['an 8° telephoto', tele, 8],
      ['a far 14° scene', farScene, 14],
      ['a 110° ultra-wide', ultraWide, 110],
    ] as const)('finds %s', (_, scene, truth) => {
      const cal = fitFrom60(projectFar([...scene], truth, IMG_W));
      expect(cal).not.toBeNull();
      expect(cal!.hfovDeg).toBeCloseTo(truth, 1);
      expect(fovFitIsTrustworthy(cal!, 60)).toBe(true);
    });

    it('still lands close with realistic click noise', () => {
      const noisy = projectFar(tele, 8, IMG_W).map((o, i) => ({ ...o, px: o.px + [2, -3, 1, 3, -2][i] }));
      const cal = fitFrom60(noisy);
      expect(Math.abs(cal!.hfovDeg - 8)).toBeLessThan(0.1);
    });

    it('needs `wide` — the default ×2 window from 60° stops at ~32°', () => {
      expect(fitFrom60(projectFar(tele, 8, IMG_W), false)).toBeNull();
    });

    it('adopts nothing from a clustered scene', () => {
      const clustered = [atBearing(39.6, 70_000), atBearing(40.2, 70_400), atBearing(39.9, 69_700), atBearing(40.5, 70_200), atBearing(40.1, 70_050)];
      const cal = fitFrom60(projectFar(clustered, 14, IMG_W));
      if (cal) expect(fovFitIsTrustworthy(cal, 60)).toBe(false);
    });
  });
});

describe('predictLandmarkCone', () => {
  const bearingFrom = (from: Coordinate, to: Coordinate) => {
    const x = (to.lng - from.lng) * DEG * Math.cos(from.lat * DEG) * R_EARTH;
    const y = (to.lat - from.lat) * DEG * R_EARTH;
    return (((Math.atan2(x, y) / DEG) % 360) + 360) % 360;
  };

  const insideRing = (ring: Coordinate[], p: Coordinate): boolean => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) {
        hit = !hit;
      }
    }
    return hit;
  };

  it('puts an unplaced landmark inside its 80% region', () => {
    // Solve from 4 landmarks, then "click" a 5th on the photo only.
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const input = { observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W };
    const sol = solvePinpoint(input);
    expect(sol.status).toBe('solved');
    if (sol.status !== 'solved') return;

    const newLandmark = LANDMARKS[4];
    const px = projectPx(CAMERA, HEADING, newLandmark, HFOV, IMG_W);
    const cone = predictLandmarkCone(input, sol, { x: px });
    expect(cone).not.toBeNull();

    // The true position lies inside the region, which points the right way.
    expect(insideRing(cone!.polygon, newLandmark)).toBe(true);
    const trueBearing = bearingFrom(sol.camera, newLandmark);
    let diff = Math.abs(trueBearing - cone!.bearingDeg);
    if (diff > 180) diff = 360 - diff;
    expect(diff).toBeLessThan(cone!.halfAngleDeg);
    expect(metersBetween(sol.camera, newLandmark)).toBeLessThan(cone!.lengthM);

    // Far-field slope is the honest marginal heading uncertainty — sane, but
    // the real win is the waist below.
    expect(cone!.halfAngleDeg).toBeGreaterThan(0.15);
    expect(cone!.halfAngleDeg).toBeLessThan(3);

    // Closed envelope with both edges sampled, pinched at the waist where
    // position and heading errors cancel (relative geometry preserved).
    expect(cone!.polygon.length).toBeGreaterThan(40);
    expect(cone!.polygon[0]).toEqual(cone!.polygon[cone!.polygon.length - 1]);
    const farHalfWidth = metersBetween(cone!.polygon[24], cone!.polygon[25]) / 2;
    expect(cone!.waistM).toBeLessThan(farHalfWidth);
    expect(cone!.waistM).toBeLessThan(60);
    const nearHalfWidth = metersBetween(cone!.polygon[0], cone!.polygon[cone!.polygon.length - 2]) / 2;
    expect(cone!.waistM).toBeLessThanOrEqual(nearHalfWidth + 1e-9);
    // At scene-typical distance (~60% out) the corridor stays tight — this is
    // the "relative positions are preserved" effect the covariance carries.
    const midIndex = 14;
    const midHalfWidth = metersBetween(cone!.polygon[midIndex], cone!.polygon[49 - midIndex]) / 2;
    expect(midHalfWidth).toBeLessThan(80);
  });

  it('widens the cone when the FOV is poorly known', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const input = { observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W };
    const sol = solvePinpoint(input);
    if (sol.status !== 'solved') throw new Error('expected solve');
    // A click far from the existing landmarks' frame positions.
    const edgePx = { x: IMG_W * 0.98 };
    const confident = predictLandmarkCone(input, sol, edgePx, { fovScaleSigma: 0.002 })!;
    const vague = predictLandmarkCone(input, sol, edgePx, { fovScaleSigma: 0.03 })!;
    expect(vague.halfAngleDeg).toBeGreaterThan(confident.halfAngleDeg);
  });

  it('honours a user-set reach, clamped to sane bounds', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const input = { observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W };
    const sol = solvePinpoint(input);
    if (sol.status !== 'solved') throw new Error('expected solve');
    const px = { x: IMG_W * 0.6 };

    const custom = predictLandmarkCone(input, sol, px, { lengthM: 50_000 })!;
    expect(custom.lengthM).toBe(50_000);
    // The polygon actually reaches that far: the far-arc midpoint sits ~50km out.
    const farPoint = custom.polygon[24];
    expect(metersBetween(sol.camera, farPoint)).toBeGreaterThan(49_000);

    expect(predictLandmarkCone(input, sol, px, { lengthM: 10 })!.lengthM).toBe(500);
    expect(predictLandmarkCone(input, sol, px, { lengthM: 9e9 })!.lengthM).toBe(200_000);
  });

  it('rejects clicks outside the plausible frame', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 4));
    const input = { observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W };
    const sol = solvePinpoint(input);
    if (sol.status !== 'solved') throw new Error('expected solve');
    expect(predictLandmarkCone(input, sol, { x: IMG_W * 500 })).toBeNull();
  });
});

describe('explainPinpoint', () => {
  it('reports observations and pair arcs consistent with the solve', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 3));
    const ex = explainPinpoint({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W });
    expect(ex).not.toBeNull();
    expect(ex!.focalPx).toBeCloseTo(hfovToFocalPx(HFOV, IMG_W), 6);
    expect(ex!.observations).toHaveLength(3);
    // Angles must invert the projection: obs = atan((px − cx) / f).
    for (const o of ex!.observations) {
      const expected = Math.atan(o.offsetPx / ex!.focalPx) * (180 / Math.PI);
      expect(o.obsDeg).toBeCloseTo(expected, 9);
    }
    // Sorted by viewing angle, with one arc per consecutive pair.
    const angles = ex!.observations.map((o) => o.obsDeg);
    expect([...angles].sort((a, b) => a - b)).toEqual(angles);
    expect(ex!.pairs).toHaveLength(2);
    for (const pair of ex!.pairs) {
      // R = D / (2·sin δ) — the checkable inscribed-angle radius.
      expect(pair.arcRadiusM).not.toBeNull();
      expect(pair.arcRadiusM!).toBeCloseTo(pair.chordM / (2 * Math.sin(Math.abs(pair.separationDeg) * (Math.PI / 180))), 6);
    }
  });

  it('returns null without a usable FOV', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 2));
    expect(explainPinpoint({ observations: obs, hfovDeg: 0, imageWidthPx: IMG_W })).toBeNull();
    expect(explainPinpoint({ observations: [], hfovDeg: HFOV, imageWidthPx: IMG_W })).toBeNull();
  });
});

describe('cropped photos', () => {
  // The real crop from concept/0002.jpg (Sony A6300 + darktable): keep
  // x ∈ [10.57%, 100%], y ∈ [10.57%, 85.8%] of the 6000×4000 original.
  const DARKTABLE_CROP = {
    left: 0.10568,
    top: 0.10567,
    right: 1,
    bottom: 0.85825,
    source: 'darktable',
  };

  it('decodes darktable clipping params (the real bytes from 0002.jpg)', () => {
    const crop = decodeDarktableClipping('00000000506dd83d1b68d83d0000803f65b65b3f0000000000000000cdcc4c3e');
    expect(crop).not.toBeNull();
    expect(crop!.left).toBeCloseTo(0.10568, 4);
    expect(crop!.top).toBeCloseTo(0.10567, 4);
    expect(crop!.right).toBe(1);
    expect(crop!.bottom).toBeCloseTo(0.85825, 4);
    expect(crop!.angleDeg).toBeUndefined();
    expect(decodeDarktableClipping('nonsense')).toBeNull();
  });

  it('corrects FOV and optical centre for a recorded off-centre crop', () => {
    const est = estimateHfov({ focalLength35mm: 124, crop: DARKTABLE_CROP }, 5383, 3028);
    expect(est).not.toBeNull();
    // Native-frame FOV narrowed by the kept width fraction: ~14.8° (the
    // naive uncropped-aspect computation would say ~17.3°).
    expect(est!.hfovDeg).toBeCloseTo(14.78, 1);
    // Full right edge kept, 10.6% cut left → optical centre left of middle.
    expect(est!.principalXPx).toBeCloseTo(2373, 0);
    expect(est!.principalYPx).toBeCloseTo(1587, 0);
    expect(est!.source).toContain('darktable');
    expect(est!.cropSuspected).toBeUndefined();
  });

  it('infers a centred crop when recorded dimensions disagree with the aspect', () => {
    // 4:3 capture (4000×3000 recorded) exported as full-width 16:9.
    const est = estimateHfov({ focalLength35mm: 28, exifImageWidth: 4000, exifImageHeight: 3000 }, 4000, 2250);
    expect(est).not.toBeNull();
    // Full width kept → hfov from the NATIVE 4:3 aspect (63.4°), not the
    // displayed 16:9 aspect (which would claim 67.9°).
    expect(est!.hfovDeg).toBeCloseTo(63.4, 0);
    // Centred → principal point stays at the centre (omitted).
    expect(est!.principalXPx).toBeUndefined();
    expect(est!.principalYPx).toBeUndefined();
    expect(est!.source).toContain('centred crop');
  });

  it('flags a suspected crop when the aspect defies the known sensor', () => {
    const est = estimateHfov(
      { make: 'Canon', model: 'Canon EOS 80D', focalLengthMm: 55 },
      6000,
      3375, // 16:9 from a 3:2 sensor, nothing recorded
    );
    expect(est).not.toBeNull();
    expect(est!.cropSuspected).toBe(true);
    expect(est!.source).toContain('unrecorded crop');
    // Assumed full width kept → same hfov as the uncropped sensor width.
    expect(est!.hfovDeg).toBeCloseTo(22.9, 0);
  });

  it('solves accurately with the crop principal point, poorly without', () => {
    // Wide lens, principal shifted 400px left of centre (off-centre crop).
    const hfov = 90;
    const imgW = 6000;
    const cxTrue = imgW / 2 - 400;
    const fpx = hfovToFocalPx(hfov, imgW);
    const scene = LANDMARKS.slice(0, 5);
    const obs: PinpointObservation[] = scene.map((coord, i) => {
      const px = projectPx(CAMERA, HEADING, coord, hfov, imgW);
      // projectPx assumes a centred principal — re-express around cxTrue.
      const rel = Math.atan((px - imgW / 2) / fpx);
      return { id: `lm${i}`, px: cxTrue + fpx * Math.tan(rel), coord };
    });

    const corrected = solvePinpoint({
      observations: obs,
      hfovDeg: hfov,
      imageWidthPx: imgW,
      principalXPx: cxTrue,
    });
    const naive = solvePinpoint({ observations: obs, hfovDeg: hfov, imageWidthPx: imgW });
    expect(corrected.status).toBe('solved');
    expect(naive.status).toBe('solved');
    if (corrected.status !== 'solved' || naive.status !== 'solved') return;
    expect(metersBetween(corrected.camera, CAMERA)).toBeLessThan(30);
    expect(metersBetween(naive.camera, CAMERA)).toBeGreaterThan(metersBetween(corrected.camera, CAMERA) * 3);
  });

  it('recovers an unknown principal point from landmarks (fitPrincipal)', () => {
    const hfov = 90;
    const imgW = 6000;
    const cxTrue = imgW / 2 - 400;
    const fpx = hfovToFocalPx(hfov, imgW);
    // 7 landmarks spanning the frame: near + far, both edges.
    const scene = [...LANDMARKS, { lat: 55.693, lng: 12.56 }, { lat: 55.679, lng: 12.632 }];
    const obs: PinpointObservation[] = scene.map((coord, i) => {
      const px = projectPx(CAMERA, HEADING, coord, hfov, imgW);
      const rel = Math.atan((px - imgW / 2) / fpx);
      return { id: `lm${i}`, px: cxTrue + fpx * Math.tan(rel), coord };
    });

    const cal = calibrateFov({ observations: obs, hfovDeg: hfov, imageWidthPx: imgW }, { fitPrincipal: true });
    expect(cal).not.toBeNull();
    expect(cal!.principalXPx).toBeDefined();
    expect(Math.abs(cal!.principalXPx! - cxTrue)).toBeLessThan(Math.max(3 * (cal!.sigmaPrincipalPx ?? 0), 60));
    expect(cal!.rmsAfterDeg).toBeLessThan(cal!.rmsBeforeDeg);
  });

  it('skips principal fitting below 6 landmarks', () => {
    const obs = makeObservations(CAMERA, HEADING, HFOV, IMG_W, LANDMARKS.slice(0, 5));
    const cal = calibrateFov({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W }, { fitPrincipal: true });
    expect(cal).not.toBeNull();
    expect(cal!.principalXPx).toBeUndefined();
  });
});

describe('lens distortion (k1)', () => {
  const HFOV = 65;
  const IMG_W = 6000;
  const IMG_H = 4000;
  const HEADING = 38;
  const K1_TRUE = -0.12;
  const FPX = hfovToFocalPx(HFOV, IMG_W);

  const atBearing = (bearingDeg: number, distM: number): Coordinate => ({
    lat: CAMERA.lat + (distM * Math.cos(bearingDeg * DEG)) / (R_EARTH * DEG),
    lng: CAMERA.lng + (distM * Math.sin(bearingDeg * DEG)) / (R_EARTH * DEG * Math.cos(CAMERA.lat * DEG)),
  });

  /** Project through the distorting lens: corrected angle → distorted pixel. */
  function distortedObs(coord: Coordinate, py: number, k1: number): PinpointObservation & { py: number } {
    const x = (coord.lng - CAMERA.lng) * DEG * Math.cos(CAMERA.lat * DEG) * R_EARTH;
    const y = (coord.lat - CAMERA.lat) * DEG * R_EARTH;
    let rel = Math.atan2(x, y) - HEADING * DEG;
    while (rel > Math.PI) rel -= 2 * Math.PI;
    while (rel < -Math.PI) rel += 2 * Math.PI;
    const g = Math.tan(rel);
    const yn = (py - IMG_H / 2) / FPX;
    let xn = g;
    for (let i = 0; i < 12; i++) xn = g / (1 + k1 * (xn * xn + yn * yn));
    return { id: `d${py}`, px: IMG_W / 2 + FPX * xn, py, coord };
  }

  // 7 landmarks spanning the frame edge-to-edge, near and far, at varied
  // click heights — the geometry that separates k1 (cubic in frame offset)
  // from FOV (linear).
  const SCENE: Array<[number, number, number]> = [
    [8, 900, 800], // bearing, distance m, click y px
    [18, 5200, 2000],
    [28, 1400, 1400],
    [38, 2500, 2400],
    [48, 4700, 1800],
    [58, 1100, 2800],
    [68, 6000, 1200],
  ];
  const makeScene = (k1: number) => SCENE.map(([b, d, py], i) => ({ ...distortedObs(atBearing(b, d), py, k1), id: `lm${i}` }));

  it('recovers k1 and FOV jointly from a distorted lens', () => {
    const obs = makeScene(K1_TRUE);
    const cal = calibrateFov({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W, imageHeightPx: IMG_H }, { fitDistortion: true });
    expect(cal).not.toBeNull();
    expect(cal!.k1).toBeDefined();
    expect(Math.abs(cal!.k1! - K1_TRUE)).toBeLessThan(0.04);
    expect(cal!.sigmaK1!).toBeLessThan(0.05);
    expect(Math.abs(cal!.hfovDeg - HFOV)).toBeLessThan(0.5);
    expect(cal!.rmsAfterDeg).toBeLessThan(cal!.rmsBeforeDeg);
  });

  it('applying the recovered k1 fixes the solve', () => {
    const obs = makeScene(K1_TRUE);
    const uncorrected = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      imageHeightPx: IMG_H,
    });
    const corrected = solvePinpoint({
      observations: obs,
      hfovDeg: HFOV,
      imageWidthPx: IMG_W,
      imageHeightPx: IMG_H,
      distortionK1: K1_TRUE,
    });
    expect(uncorrected.status).toBe('solved');
    expect(corrected.status).toBe('solved');
    if (uncorrected.status !== 'solved' || corrected.status !== 'solved') return;
    expect(corrected.rmsDeg).toBeLessThan(uncorrected.rmsDeg / 3);
    expect(metersBetween(corrected.camera, CAMERA)).toBeLessThan(30);
    expect(metersBetween(corrected.camera, CAMERA)).toBeLessThan(metersBetween(uncorrected.camera, CAMERA));
  });

  it('reports no k1 for an ideal lens', () => {
    const obs = makeScene(0);
    const cal = calibrateFov({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W, imageHeightPx: IMG_H }, { fitDistortion: true });
    expect(cal).not.toBeNull();
    expect(Math.abs(cal!.k1!)).toBeLessThan(0.01);
  });

  it('falls back to the FOV-only fit below 6 landmarks', () => {
    const obs = makeScene(K1_TRUE).slice(0, 5);
    const cal = calibrateFov({ observations: obs, hfovDeg: HFOV, imageWidthPx: IMG_W, imageHeightPx: IMG_H }, { fitDistortion: true });
    expect(cal).not.toBeNull();
    expect(cal!.k1).toBeUndefined();
  });
});

describe('estimateHfov', () => {
  it('derives HFOV from a 35mm-equivalent focal length (phone photo, 4:3)', () => {
    const est = estimateHfov({ focalLength35mm: 24 }, 4032, 3024);
    expect(est).not.toBeNull();
    expect(est!.hfovDeg).toBeCloseTo(71.6, 0);
  });

  it('uses the short sensor side for portrait photos', () => {
    const landscape = estimateHfov({ focalLength35mm: 24 }, 4032, 3024)!;
    const portrait = estimateHfov({ focalLength35mm: 24 }, 3024, 4032)!;
    expect(portrait.hfovDeg).toBeLessThan(landscape.hfovDeg);
    expect(portrait.hfovDeg).toBeCloseTo(56.9, 0);
  });

  it('derives HFOV from focal length + focal-plane resolution (Canon 80D at 55mm)', () => {
    // 22.3×14.9mm APS-C sensor, 6000×4000px, resolutions in dots-per-inch.
    const est = estimateHfov(
      {
        focalLengthMm: 55,
        focalPlaneXResolution: 6000 / (22.3 / 25.4),
        focalPlaneYResolution: 4000 / (14.9 / 25.4),
        focalPlaneResolutionUnit: 2,
        exifImageWidth: 6000,
        exifImageHeight: 4000,
      },
      6000,
      4000,
    );
    expect(est).not.toBeNull();
    expect(est!.hfovDeg).toBeCloseTo(22.9, 0);
  });

  it('applies digital zoom when the 35mm equivalent clearly misses it (Android style)', () => {
    // Samsung-style: main lens 6.3mm ≈ 23mm equiv, pinch-zoomed 3× but f35
    // left at the lens value. Implied base crop 23/6.3/3 ≈ 1.2 → not baked in.
    const zoomed = estimateHfov({ focalLengthMm: 6.3, focalLength35mm: 23, digitalZoomRatio: 3 }, 4000, 3000)!;
    const reference = estimateHfov({ focalLength35mm: 69 }, 4000, 3000)!;
    expect(zoomed.hfovDeg).toBeCloseTo(reference.hfovDeg, 6);
    expect(zoomed.source).toContain('digital zoom');
  });

  it('does not double-apply digital zoom that is already baked in (iPhone style)', () => {
    // Apple-style: 2× zoom already reflected in f35 (24mm → 48mm equiv).
    // Implied base crop 48/6.86/2 ≈ 3.5 → plausible sensor, zoom is baked in.
    const zoomed = estimateHfov({ focalLengthMm: 6.86, focalLength35mm: 48, digitalZoomRatio: 2 }, 4032, 3024)!;
    const reference = estimateHfov({ focalLength35mm: 48 }, 4032, 3024)!;
    expect(zoomed.hfovDeg).toBeCloseTo(reference.hfovDeg, 6);
    expect(zoomed.source).not.toContain('digital zoom');
  });

  it('derives HFOV from focal length + the camera-model sensor database', () => {
    const est = estimateHfov({ make: 'Canon', model: 'Canon EOS 80D', focalLengthMm: 55 }, 6000, 4000);
    expect(est).not.toBeNull();
    expect(est!.hfovDeg).toBeCloseTo(22.9, 0);
    expect(est!.source).toContain('APS-C (Canon)');
  });

  it('handles old phones without a 35mm equivalent (HTC One S, IMAG0506-style EXIF)', () => {
    // Exactly what concept/IMAG0506.jpg carries: focal length + model only.
    const est = estimateHfov({ make: 'HTC', model: 'HTC One S', focalLengthMm: 3.63 }, 3264, 1840);
    expect(est).not.toBeNull();
    // 1/3.2" sensor, full-width 16:9 crop: 2·atan(4.54 / (2·3.63)) ≈ 64.0°
    expect(est!.hfovDeg).toBeCloseTo(64.0, 0);
    expect(est!.source).toContain('early-2010s phone');
  });

  it('prefers the 35mm equivalent over the model database', () => {
    const est = estimateHfov({ make: 'Canon', model: 'Canon EOS 80D', focalLengthMm: 55, focalLength35mm: 88 }, 6000, 4000);
    expect(est!.source).toContain('35mm-equivalent');
  });

  it('returns null when EXIF has nothing usable', () => {
    expect(estimateHfov({}, 4000, 3000)).toBeNull();
    expect(estimateHfov({ focalLengthMm: 55, model: 'Mystery Cam 9000' }, 4000, 3000)).toBeNull();
  });

  it('hfovFromEquivFocal matches the EXIF path', () => {
    const est = estimateHfov({ focalLength35mm: 35 }, 6000, 4000)!;
    expect(hfovFromEquivFocal(35, 6000, 4000)).toBeCloseTo(est.hfovDeg, 6);
  });
});

describe('lookupSensor', () => {
  const cases: Array<[string, string, keyof typeof SENSOR_FORMATS | null]> = [
    ['Canon', 'Canon EOS 80D', 'apscCanon'],
    ['Canon', 'Canon EOS Rebel T7', 'apscCanon'],
    ['Canon', 'Canon EOS R5', 'fullFrame'],
    ['Canon', 'Canon EOS R7', 'apscCanon'],
    ['Canon', 'Canon EOS 5D Mark IV', 'fullFrame'],
    ['NIKON CORPORATION', 'NIKON D5600', 'apsc'],
    ['NIKON CORPORATION', 'NIKON D750', 'fullFrame'],
    ['NIKON CORPORATION', 'NIKON Z 6_2', 'fullFrame'],
    ['NIKON CORPORATION', 'NIKON Z 50', 'apsc'],
    ['SONY', 'ILCE-7M3', 'fullFrame'],
    ['SONY', 'ILCE-6400', 'apsc'],
    ['SONY', 'DSC-RX100M7', 'oneInch'],
    ['FUJIFILM', 'X-T4', 'apsc'],
    ['FUJIFILM', 'GFX 100S', 'mediumGfx'],
    ['OM Digital Solutions', 'OM-1', 'm43'],
    ['Panasonic', 'DC-G9', 'm43'],
    ['Weird', 'Unknown Model', null],
  ];
  for (const [make, model, expected] of cases) {
    it(`${model} → ${expected ?? 'unknown'}`, () => {
      const spec = lookupSensor(make, model);
      if (expected === null) expect(spec).toBeNull();
      else expect(spec?.label).toBe(SENSOR_FORMATS[expected].label);
    });
  }
});

describe('compass guess (photo GPS + GPSImgDirection)', () => {
  const at = (bDeg: number, dM: number): Coordinate => ({
    lat: CAMERA.lat + (dM * Math.cos(bDeg * DEG)) / (R_EARTH * DEG),
    lng: CAMERA.lng + (dM * Math.sin(bDeg * DEG)) / (R_EARTH * DEG * Math.cos(CAMERA.lat * DEG)),
  });
  const bearingTo = (c: Coordinate) => {
    const x = (c.lng - CAMERA.lng) * DEG * Math.cos(CAMERA.lat * DEG);
    const y = (c.lat - CAMERA.lat) * DEG;
    return (((Math.atan2(x, y) / DEG) % 360) + 360) % 360;
  };
  /** Ray-casting point-in-polygon on lat/lng (fine at these scales). */
  const inside = (p: Coordinate, ring: Coordinate[]) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i],
        b = ring[j];
      if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) hit = !hit;
    }
    return hit;
  };
  const pose = compassPose({ gps: CAMERA, gpsImgDirectionDeg: 40, gpsImgDirectionRef: 'T', gpsPositionErrorM: 5 })!;

  it('needs both a position and a heading', () => {
    expect(compassPose({ gps: CAMERA })).toBeNull();
    expect(compassPose({ gpsImgDirectionDeg: 40 })).toBeNull();
    expect(pose).toMatchObject({ headingDeg: 40, sigmaHeadingDeg: 10, sigmaPositionM: 5, magnetic: false });
  });

  it('widens the error for magnetic north and falls back to a default GPS accuracy', () => {
    const magnetic = compassPose({ gps: CAMERA, gpsImgDirectionDeg: 360, gpsImgDirectionRef: 'M' })!;
    expect(magnetic.headingDeg).toBe(0);
    expect(magnetic.magnetic).toBe(true);
    expect(magnetic.sigmaHeadingDeg).toBeGreaterThan(pose.sigmaHeadingDeg);
    expect(magnetic.sigmaPositionM).toBe(15);
  });

  it('draws the FOV widened by the 80% compass error, from the GPS position', () => {
    const view = compassView(pose, 60)!;
    expect(view.spreadDeg).toBeCloseTo(12.82, 2);
    expect(view.wedge[0]).toEqual(CAMERA);
    expect(view.reachM).toBe(5000); // nothing placed yet
    const edges = [view.wedge[1], view.wedge[view.wedge.length - 2]].map(bearingTo);
    expect(edges[0]).toBeCloseTo(360 + 40 - 30 - 12.82, 0); // −2.8° wraps to 357.2°
    expect(edges[1]).toBeCloseTo(40 + 30 + 12.82, 0);
  });

  it('reaches past the landmarks already placed, or as deep as asked', () => {
    expect(compassView(pose, 60, { placed: [at(40, 3000)] })!.reachM).toBeCloseTo(4500, -1);
    expect(compassView(pose, 60, { placed: [at(40, 3000)], viewDepthM: 20_000 })!.reachM).toBe(20_000);
  });

  it("points a landmark's cone along heading + its pixel angle", () => {
    const input = { hfovDeg: 60, imageWidthPx: 6000 };
    expect(compassLandmarkCone(pose, input, { x: 3000 }, 5000)!.bearingDeg).toBeCloseTo(40, 6);
    // The frame's right edge is half the FOV clockwise of the heading.
    expect(compassLandmarkCone(pose, input, { x: 6000 }, 5000)!.bearingDeg).toBeCloseTo(70, 6);
  });

  it('holds a landmark the compass is 8° off about, but not one 25° off', () => {
    const input = { hfovDeg: 60, imageWidthPx: 6000 };
    const cone = compassLandmarkCone(pose, input, { x: 3000 }, 5000)!;
    expect(cone.halfAngleDeg).toBeCloseTo(12.82, 1);
    expect(inside(at(48, 2500), cone.polygon)).toBe(true);
    expect(inside(at(32, 2500), cone.polygon)).toBe(true);
    expect(inside(at(65, 2500), cone.polygon)).toBe(false);
  });
});
