/**
 * Per-lens calibration memory.
 *
 * Phone EXIF FOV is only approximately honest: the 35mm-equivalent focal
 * length is marketing-rounded, and processing pipelines crop a few percent
 * off the sensor — so a given camera+lens+zoom setting tends to be
 * consistently off by the same factor (e.g. a OnePlus 7 Pro telephoto
 * reporting 26.3° while truly delivering 25.3°). Once the user calibrates
 * that against landmarks, remember the correction and auto-apply it to every
 * future photo from the same camera + lens + zoom setting.
 */

import type { PhotoExif } from '@tpg-kit/pinpoint';

const STORAGE_KEY = 'tpg_pinpoint_lens_profiles';

export interface LensProfile {
  /** Multiplier for the EXIF-derived HFOV: calibrated ÷ EXIF. */
  fovScale: number;
  /** Radial distortion (k₁) for this lens, when it was calibrated too. */
  k1?: number;
  /** How many calibrations have been saved into this profile. */
  samples: number;
  updatedAt: string;
}

/**
 * Identity of a lens setting. FOV error is a property of camera + lens +
 * focal length + zoom (each phone camera module and zoom step misreports
 * differently), so all of them key the profile.
 */
export function lensProfileKey(exif: PhotoExif): string | null {
  if (!exif.make && !exif.model) return null;
  if (!exif.focalLengthMm && !exif.focalLength35mm) return null;
  const zoom = exif.digitalZoomRatio && exif.digitalZoomRatio > 1 ? exif.digitalZoomRatio : 1;
  return [
    exif.make ?? '',
    exif.model ?? '',
    exif.lensModel ?? '',
    `f=${(exif.focalLengthMm ?? 0).toFixed(2)}`,
    `e=${(exif.focalLength35mm ?? 0).toFixed(1)}`,
    `z=${zoom.toFixed(2)}`,
  ].join('|');
}

function loadAll(): Record<string, LensProfile> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persist(profiles: Record<string, LensProfile>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch {}
}

export function loadLensProfile(exif: PhotoExif): LensProfile | null {
  const key = lensProfileKey(exif);
  if (!key) return null;
  const profile = loadAll()[key];
  if (!profile || typeof profile.fovScale !== 'number') return null;
  // Sanity: a correction beyond ±30% is not a calibration, it's corruption.
  if (!(profile.fovScale > 0.7 && profile.fovScale < 1.3)) return null;
  if (profile.k1 !== undefined && !(Math.abs(profile.k1) < 0.5)) return null;
  return profile;
}

export function saveLensProfile(exif: PhotoExif, data: { fovScale: number; k1?: number }): void {
  const key = lensProfileKey(exif);
  if (!key) return;
  if (!(data.fovScale > 0.7 && data.fovScale < 1.3)) return;
  const profiles = loadAll();
  const existing = profiles[key];
  profiles[key] = {
    fovScale: data.fovScale,
    k1: data.k1 !== undefined && data.k1 !== 0 ? data.k1 : undefined,
    samples: (existing?.samples ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  persist(profiles);
}

export function clearLensProfile(exif: PhotoExif): void {
  const key = lensProfileKey(exif);
  if (!key) return;
  const profiles = loadAll();
  if (key in profiles) {
    delete profiles[key];
    persist(profiles);
  }
}
