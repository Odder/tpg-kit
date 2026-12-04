import { describe, it, expect, beforeEach } from 'vitest';
import { lensProfileKey, loadLensProfile, saveLensProfile, clearLensProfile } from './lens-profile';
import type { PhotoExif } from '@tpg-kit/pinpoint';

// Minimal localStorage for the node test environment.
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

// A OnePlus 7 Pro telephoto shot — the motivating case.
const ONEPLUS_TELE: PhotoExif = {
  make: 'OnePlus',
  model: 'GM1913',
  focalLengthMm: 6,
  focalLength35mm: 78,
};

describe('lens profiles', () => {
  it('round-trips a calibration for the same camera + lens setting', () => {
    expect(loadLensProfile(ONEPLUS_TELE)).toBeNull();
    // Calibrated 25.3° against an EXIF-derived 26.3°.
    saveLensProfile(ONEPLUS_TELE, { fovScale: 25.3 / 26.3, k1: -0.02 });
    const profile = loadLensProfile(ONEPLUS_TELE);
    expect(profile).not.toBeNull();
    expect(profile!.fovScale).toBeCloseTo(0.962, 3);
    expect(profile!.k1).toBeCloseTo(-0.02, 5);
    expect(profile!.samples).toBe(1);
  });

  it('keys profiles by lens setting — the main camera is a different profile', () => {
    saveLensProfile(ONEPLUS_TELE, { fovScale: 0.962 });
    const mainCamera: PhotoExif = { ...ONEPLUS_TELE, focalLengthMm: 4.76, focalLength35mm: 26 };
    expect(loadLensProfile(mainCamera)).toBeNull();
    expect(lensProfileKey(mainCamera)).not.toBe(lensProfileKey(ONEPLUS_TELE));
    // Digital zoom is part of the setting too.
    const zoomed: PhotoExif = { ...ONEPLUS_TELE, digitalZoomRatio: 2 };
    expect(lensProfileKey(zoomed)).not.toBe(lensProfileKey(ONEPLUS_TELE));
  });

  it('re-calibrating updates the profile and counts samples', () => {
    saveLensProfile(ONEPLUS_TELE, { fovScale: 0.962 });
    saveLensProfile(ONEPLUS_TELE, { fovScale: 0.958 });
    const profile = loadLensProfile(ONEPLUS_TELE)!;
    expect(profile.fovScale).toBeCloseTo(0.958, 3);
    expect(profile.samples).toBe(2);
  });

  it('rejects implausible corrections and corrupted storage', () => {
    saveLensProfile(ONEPLUS_TELE, { fovScale: 0.4 }); // ±30% guard
    expect(loadLensProfile(ONEPLUS_TELE)).toBeNull();
    store.set('tpg_pinpoint_lens_profiles', '{not json');
    expect(loadLensProfile(ONEPLUS_TELE)).toBeNull();
  });

  it('needs a camera identity and a focal length to key on', () => {
    expect(lensProfileKey({})).toBeNull();
    expect(lensProfileKey({ make: 'OnePlus', model: 'GM1913' })).toBeNull();
  });

  it('forget removes only that lens setting', () => {
    const wide: PhotoExif = { ...ONEPLUS_TELE, focalLengthMm: 4.76, focalLength35mm: 26 };
    saveLensProfile(ONEPLUS_TELE, { fovScale: 0.962 });
    saveLensProfile(wide, { fovScale: 0.98 });
    clearLensProfile(ONEPLUS_TELE);
    expect(loadLensProfile(ONEPLUS_TELE)).toBeNull();
    expect(loadLensProfile(wide)).not.toBeNull();
  });
});
