import { describe, it, expect } from 'vitest';
import { profileHfov, describeProfile, type CameraProfile } from './camera-profiles';
import { hfovFromEquivFocal, estimateHfov } from '@tpg-kit/pinpoint';

const mk = (p: Partial<CameraProfile>): CameraProfile => ({
  id: 'x',
  name: 'test',
  sensorWidthMm: 36,
  sensorHeightMm: 24,
  sensorLabel: 'full frame',
  focalMm: 50,
  equiv: false,
  updatedAt: '',
  ...p,
});

describe('profileHfov', () => {
  it('matches the equivalent-focal path for a 35mm-equivalent preset', () => {
    const p = mk({ sensorWidthMm: 36, sensorHeightMm: 24, focalMm: 24, equiv: true });
    expect(profileHfov(p, 6000, 4000)).toBeCloseTo(hfovFromEquivFocal(24, 6000, 4000), 6);
  });

  it('matches the EXIF sensor path for a real focal on APS-C', () => {
    const p = mk({ sensorWidthMm: 22.3, sensorHeightMm: 14.9, sensorLabel: 'APS-C (Canon)', focalMm: 55 });
    const viaExif = estimateHfov({ make: 'Canon', model: 'Canon EOS 80D', focalLengthMm: 55 }, 6000, 4000)!;
    expect(profileHfov(p, 6000, 4000)).toBeCloseTo(viaExif.hfovDeg, 4);
  });

  it('narrows for a portrait photo (short sensor side)', () => {
    const p = mk({ focalMm: 35 });
    expect(profileHfov(p, 4000, 6000)).toBeLessThan(profileHfov(p, 6000, 4000));
  });
});

describe('describeProfile', () => {
  it('labels equivalent vs sensor presets', () => {
    expect(describeProfile(mk({ focalMm: 24, equiv: true }))).toBe('24mm equivalent');
    expect(describeProfile(mk({ focalMm: 55, sensorLabel: 'APS-C (Canon)' }))).toBe('55mm on a APS-C (Canon) sensor');
  });
});
