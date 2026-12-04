/**
 * User-defined camera + lens presets.
 *
 * The FOV chain in fov.ts derives the field of view from EXIF automatically,
 * but sometimes there's no usable EXIF (screenshots, scans, stripped exports)
 * or the user simply knows their gear. A profile stores a sensor size and a
 * focal length so the FOV can be recomputed for any photo's aspect ratio and
 * applied in one click.
 *
 * This is the explicit, user-curated sibling of the implicit EXIF-keyed
 * calibration memory in lens-profile.ts: that one silently corrects a camera
 * the user has calibrated against landmarks; this one is a named preset the
 * user sets up by hand.
 */

import { hfovFromSensor } from '@tpg-kit/pinpoint';

const STORAGE_KEY = 'tpg_pinpoint_camera_profiles';

export interface CameraProfile {
  id: string;
  name: string;
  /** Physical sensor size, mm. For an equivalent-focal preset this is 36×24. */
  sensorWidthMm: number;
  sensorHeightMm: number;
  /** Human label for the sensor ("full frame", "35mm-equivalent", "custom"). */
  sensorLabel: string;
  /** Focal length, mm — read against the sensor above. */
  focalMm: number;
  /** True when focalMm is a 35mm-equivalent (sensor is the 36×24 frame). */
  equiv: boolean;
  updatedAt: string;
}

/** Horizontal FOV (degrees) this profile gives for a photo of the given size. */
export function profileHfov(profile: CameraProfile, orientedWidth: number, orientedHeight: number): number {
  return hfovFromSensor(
    { focalLengthMm: profile.focalMm },
    { widthMm: profile.sensorWidthMm, heightMm: profile.sensorHeightMm },
    orientedWidth,
    orientedHeight,
  );
}

/** One-line description for the chip title / source string. */
export function describeProfile(profile: CameraProfile): string {
  return profile.equiv ? `${profile.focalMm}mm equivalent` : `${profile.focalMm}mm on a ${profile.sensorLabel} sensor`;
}

function isProfile(v: unknown): v is CameraProfile {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.sensorWidthMm === 'number' &&
    p.sensorWidthMm > 0 &&
    typeof p.sensorHeightMm === 'number' &&
    p.sensorHeightMm > 0 &&
    typeof p.focalMm === 'number' &&
    p.focalMm > 0
  );
}

export function loadCameraProfiles(): CameraProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isProfile) : [];
  } catch {
    return [];
  }
}

function persist(profiles: CameraProfile[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch {}
}

/** Add or replace (by id) a profile; returns the updated list. */
export function saveCameraProfile(profile: CameraProfile): CameraProfile[] {
  const profiles = loadCameraProfiles().filter((p) => p.id !== profile.id);
  profiles.push(profile);
  persist(profiles);
  return profiles;
}

export function deleteCameraProfile(id: string): CameraProfile[] {
  const profiles = loadCameraProfiles().filter((p) => p.id !== id);
  persist(profiles);
  return profiles;
}
