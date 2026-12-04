/**
 * Where things are in the sky at a given instant, and how that relates to a
 * place on Earth. Everything here works in ONE frame, the true equator and
 * equinox of date ("EQD"): apparent star directions, planet directions and the
 * observer's zenith all live in it, so the solver never mixes frames.
 *
 *   catalogue (ICRS, epoch 1991.25)
 *     → proper motion to the photo's date
 *     → annual aberration (Earth's velocity, ~20″)
 *     → precession + nutation (J2000 → date, ~0.37° by 2026)   = apparent EQD
 *
 *   observer at (φ, λ):  zenith = (cosφ·cosθ, cosφ·sinθ, sinφ),  θ = GAST + λ
 *
 * The zenith is the plumb line, which is the ellipsoid normal to within the
 * deflection of the vertical (≲ 10″ almost everywhere), so φ is geodetic
 * latitude. Polar motion (~10 m), diurnal aberration (0.3″) and UT1−UTC
 * (< 0.9 s) are below anything a photo can measure and are ignored.
 *
 * Precession, nutation, sidereal time, Earth's velocity and the planets come
 * from astronomy-engine (MIT, Don Cross).
 */

import { AstroTime, BaryState, Body, GeoVector, Illumination, Rotation_EQJ_EQD, RotateVector, SiderealTime, Vector } from 'astronomy-engine';
import type { M3, V3 } from './vec';

const DEG = Math.PI / 180;
const MAS = DEG / 3_600_000;
/** Speed of light in AU per day. */
const C_AU_PER_DAY = 173.144632674;

export function skyTime(date: Date): AstroTime {
  return new AstroTime(date);
}

/** Julian year (e.g. 2026.79) of an instant — for proper motion. */
export function julianYear(date: Date): number {
  return 2000 + (date.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 86_400_000);
}

/** Row-major EQJ → EQD rotation (precession + nutation) at `time`. */
export function precessionNutation(time: AstroTime): M3 {
  const rot = Rotation_EQJ_EQD(time);
  // Build from basis images so we don't depend on the library's storage order.
  const col = (x: number, y: number, z: number) => {
    const v = RotateVector(rot, new Vector(x, y, z, time));
    return [v.x, v.y, v.z];
  };
  const c0 = col(1, 0, 0),
    c1 = col(0, 1, 0),
    c2 = col(0, 0, 1);
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
}

/** Earth's barycentric velocity / c, in EQJ — the annual-aberration vector β. */
export function aberrationBeta(time: AstroTime): V3 {
  const s = BaryState(Body.Earth, time);
  return [s.vx / C_AU_PER_DAY, s.vy / C_AU_PER_DAY, s.vz / C_AU_PER_DAY];
}

/** Greenwich apparent sidereal time, radians. */
export function gast(time: AstroTime): number {
  return (SiderealTime(time) * 15 * DEG) % (2 * Math.PI);
}

/** Earth's rotation rate relative to the stars, rad/s. */
export const EARTH_ROTATION_RAD_PER_S = 7.292115e-5;

export interface CatalogLike {
  count: number;
  ra: Float32Array;
  dec: Float32Array;
  pmra: Int16Array;
  pmde: Int16Array;
  epoch: number;
}

/**
 * Apparent EQD unit vectors for the first `count` catalogue stars at `date`
 * (packed xyz). Proper motion is applied along the tangent plane, aberration
 * as s′ = normalise(s + β) (first order; the β² term is 0.001″).
 */
export function apparentStars(cat: CatalogLike, date: Date, count = cat.count): Float64Array {
  const time = skyTime(date);
  const P = precessionNutation(time);
  const beta = aberrationBeta(time);
  const dt = julianYear(date) - cat.epoch;
  const out = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = cat.ra[i],
      d = cat.dec[i];
    const ca = Math.cos(a),
      sa = Math.sin(a),
      cd = Math.cos(d),
      sd = Math.sin(d);
    const mua = cat.pmra[i] * MAS * dt,
      mud = cat.pmde[i] * MAS * dt;
    // s + μα*·p + μδ·q,  p = ∂s/∂α / cosδ,  q = ∂s/∂δ
    let x = cd * ca - mua * sa - mud * sd * ca + beta[0];
    let y = cd * sa + mua * ca - mud * sd * sa + beta[1];
    let z = sd + mud * cd + beta[2];
    const n = Math.hypot(x, y, z);
    x /= n;
    y /= n;
    z /= n;
    out[i * 3] = P[0] * x + P[1] * y + P[2] * z;
    out[i * 3 + 1] = P[3] * x + P[4] * y + P[5] * z;
    out[i * 3 + 2] = P[6] * x + P[7] * y + P[8] * z;
  }
  return out;
}

/** A J2000 (EQJ) direction given as RA/Dec degrees, made apparent for `date`. */
export function apparentFromJ2000(raDeg: number, decDeg: number, P: M3, beta: V3): V3 {
  const a = raDeg * DEG,
    d = decDeg * DEG;
  let x = Math.cos(d) * Math.cos(a) + beta[0];
  let y = Math.cos(d) * Math.sin(a) + beta[1];
  let z = Math.sin(d) + beta[2];
  const n = Math.hypot(x, y, z);
  x /= n;
  y /= n;
  z /= n;
  return [P[0] * x + P[1] * y + P[2] * z, P[3] * x + P[4] * y + P[5] * z, P[6] * x + P[7] * y + P[8] * z];
}

export interface PlanetPosition {
  name: string;
  /** Apparent geocentric EQD unit vector. */
  dir: V3;
  mag: number;
  /** Distance, AU — its horizontal parallax is 8.794″ / distance. */
  distAu: number;
}

const PLANETS: Array<[Body, string]> = [
  [Body.Mercury, 'Mercury'],
  [Body.Venus, 'Venus'],
  [Body.Mars, 'Mars'],
  [Body.Jupiter, 'Jupiter'],
  [Body.Saturn, 'Saturn'],
];

/**
 * The naked-eye planets — they look like bright stars in a photo and would
 * otherwise confuse the pattern match. Geocentric; the leftover parallax is
 * < 0.6′ even for Venus at its closest, which the solver budgets for.
 */
export function planetPositions(date: Date): PlanetPosition[] {
  const time = skyTime(date);
  const P = precessionNutation(time);
  return PLANETS.map(([body, name]) => {
    const v = GeoVector(body, time, true);
    const n = Math.hypot(v.x, v.y, v.z);
    const j: V3 = [v.x / n, v.y / n, v.z / n];
    return {
      name,
      dir: [P[0] * j[0] + P[1] * j[1] + P[2] * j[2], P[3] * j[0] + P[4] * j[1] + P[5] * j[2], P[6] * j[0] + P[7] * j[1] + P[8] * j[2]],
      mag: Illumination(body, time).mag,
      distAu: n,
    };
  });
}

// ── Observer ↔ zenith ────────────────────────────────────────────────────────

/** Zenith unit vector (EQD) of the place at geodetic lat/lon (radians) when sidereal time is `gastRad`. */
export function zenithOf(latRad: number, lonRad: number, gastRad: number): V3 {
  const th = gastRad + lonRad;
  return [Math.cos(latRad) * Math.cos(th), Math.cos(latRad) * Math.sin(th), Math.sin(latRad)];
}

/** The place whose zenith is `z` (EQD) at sidereal time `gastRad`: lat/lon in degrees, lon in (−180, 180]. */
export function placeOfZenith(z: V3, gastRad: number): { lat: number; lng: number } {
  const lat = Math.asin(Math.max(-1, Math.min(1, z[2]))) / DEG;
  let lng = (Math.atan2(z[1], z[0]) - gastRad) / DEG;
  lng = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (lng === -180) lng = 180;
  return { lat, lng };
}

/** Local north and east unit vectors (EQD) at zenith `z` — the tangent frame the fix's ellipse lives in. */
export function northEast(z: V3): { north: V3; east: V3 } {
  const r = Math.hypot(z[0], z[1]);
  if (r < 1e-12) return { north: [1, 0, 0], east: [0, 1, 0] };
  const east: V3 = [-z[1] / r, z[0] / r, 0];
  const north: V3 = [(-z[2] * z[0]) / r, (-z[2] * z[1]) / r, r];
  return { north, east };
}

/** Sub-stellar point: where on Earth `dir` (EQD) is straight overhead at sidereal time `gastRad`. */
export function subStellarPoint(dir: V3, gastRad: number): { lat: number; lng: number } {
  return placeOfZenith(dir, gastRad);
}

// ── Atmosphere ───────────────────────────────────────────────────────────────

/**
 * Astronomical refraction, radians, for a star at TRUE altitude h (radians):
 * Saemundsson's formula (Sky & Telescope 1986) at 1010 hPa / 10 °C, offset so
 * it is exactly 0 at the zenith, scaled by κ (pressure/temperature). Accurate
 * to ~0.1′ above 15°; nearer the horizon real refraction varies with the
 * weather, which the solver budgets for separately. Below −1.5° (where no star
 * can be seen anyway) the value is held constant to keep the maths smooth.
 */
export function refraction(hTrue: number, kappa = 1): number {
  const h = Math.max(-1.5, hTrue / DEG);
  const arcmin = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) + 0.0019279;
  return Math.max(0, arcmin) * (DEG / 60) * kappa;
}

/** Refraction scale κ for pressure (from elevation) and temperature, relative to 1010 hPa / 10 °C. */
export function refractionScale(elevationM: number, temperatureC: number): number {
  const pressure = 1013.25 * Math.pow(Math.max(0.2, 1 - 2.25577e-5 * elevationM), 5.25588);
  return (pressure / 1010) * (283 / (273 + temperatureC));
}

/**
 * Dip of the sea horizon below the astronomical horizon for an eye `heightM`
 * above the water, radians: 1.76′·√h, the navigators' formula, which already
 * includes standard terrestrial refraction.
 */
export function horizonDip(heightM: number): number {
  return (1.76 / 60) * DEG * Math.sqrt(Math.max(0, heightM));
}
