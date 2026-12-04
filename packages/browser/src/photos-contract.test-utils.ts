// The stored-format contract for ./photos: Pinpoint's two localStorage keys, the lens profile key's
// format and each value's encoding, as literals. A changed name or format loses people's
// calibrations, so each is written out here rather than read from the code.
// storage-contract.test-utils.ts does the same for ./storage and ./datasets,
// players-caches-contract.test-utils.ts for ./players and ./caches.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPlatform, installLocal, type MemoryStorage } from './golden.test-utils';
import type { CameraModule, LensModule } from './photos/photos.golden.test-utils';

/** Each module, imported fresh after localStorage is installed (as at a page load). */
export interface LoadPhotos {
  lens(): Promise<LensModule>;
  camera(): Promise<CameraModule>;
}

const T0 = 1_700_000_000_000; // 2023-11-14T22:13:20.000Z

export function photosContract(load: LoadPhotos): void {
  let storage: MemoryStorage;
  const fresh = () => {
    clearPlatform();
    storage = installLocal();
  };

  describe('the stored formats of ./photos', () => {
    afterEach(() => {
      vi.useRealTimers();
      clearPlatform();
    });

    it('lens profiles: the key of a lens setting is make|model|lens|f=focal mm|e=35 mm equivalent|z=zoom', async () => {
      fresh();
      const m = await load.lens();
      const tele = { make: 'Acme', model: 'Model One', lensModel: 'Lens Tele', focalLengthMm: 6, focalLength35mm: 78, digitalZoomRatio: 2 };
      expect(m.lensProfileKey(tele)).toBe('Acme|Model One|Lens Tele|f=6.00|e=78.0|z=2.00');
      expect(m.lensProfileKey({ model: 'Model One', focalLengthMm: 4.25 })).toBe('|Model One||f=4.25|e=0.0|z=1.00');
      expect(m.lensProfileKey({ make: 'Acme', focalLength35mm: 77.95, digitalZoomRatio: 0.5 })).toBe('Acme|||f=0.00|e=78.0|z=1.00');
      expect(m.lensProfileKey({ make: 'Acme', model: 'Model One', focalLengthMm: 12.345, focalLength35mm: 26, digitalZoomRatio: 10.125 })).toBe(
        'Acme|Model One||f=12.35|e=26.0|z=10.13',
      );
      expect(m.lensProfileKey({ make: 'Acme', model: 'Model One' })).toBeNull();
      expect(m.lensProfileKey({ focalLengthMm: 6 })).toBeNull();
    });

    it('lens profiles: one JSON object in "tpg_pinpoint_lens_profiles", {fovScale, k1?, samples, updatedAt} per key', async () => {
      fresh();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
      const m = await load.lens();
      const tele = { make: 'Acme', model: 'Model One', lensModel: 'Lens Tele', focalLengthMm: 6, focalLength35mm: 78 };
      const wide = { make: 'Acme', model: 'Model One', focalLengthMm: 4.25, focalLength35mm: 26 };
      m.saveLensProfile(tele, { fovScale: 0.962, k1: -0.02 });
      expect([...storage.map.keys()]).toEqual(['tpg_pinpoint_lens_profiles']);
      expect(storage.getItem('tpg_pinpoint_lens_profiles')).toBe(
        '{"Acme|Model One|Lens Tele|f=6.00|e=78.0|z=1.00":{"fovScale":0.962,"k1":-0.02,"samples":1,"updatedAt":"2023-11-14T22:13:20.000Z"}}',
      );
      vi.setSystemTime(T0 + 60_000);
      // A recalibration replaces the values and counts the sample; a k1 of 0 isn't stored.
      m.saveLensProfile(tele, { fovScale: 0.958, k1: 0 });
      m.saveLensProfile(wide, { fovScale: 1.02 });
      expect(storage.getItem('tpg_pinpoint_lens_profiles')).toBe(
        '{"Acme|Model One|Lens Tele|f=6.00|e=78.0|z=1.00":{"fovScale":0.958,"samples":2,"updatedAt":"2023-11-14T22:14:20.000Z"},' +
          '"Acme|Model One||f=4.25|e=26.0|z=1.00":{"fovScale":1.02,"samples":1,"updatedAt":"2023-11-14T22:14:20.000Z"}}',
      );
      m.clearLensProfile(tele);
      expect(storage.getItem('tpg_pinpoint_lens_profiles')).toBe(
        '{"Acme|Model One||f=4.25|e=26.0|z=1.00":{"fovScale":1.02,"samples":1,"updatedAt":"2023-11-14T22:14:20.000Z"}}',
      );
    });

    it('lens profiles: what the site has stored reads back', async () => {
      fresh();
      storage.setItem(
        'tpg_pinpoint_lens_profiles',
        '{"Lumen|Model Two|Lens Wide|f=4.76|e=26.0|z=1.50":{"fovScale":0.97,"k1":-0.035,"samples":3,"updatedAt":"2025-06-01T12:00:00.000Z"}}',
      );
      const m = await load.lens();
      expect(
        m.loadLensProfile({ make: 'Lumen', model: 'Model Two', lensModel: 'Lens Wide', focalLengthMm: 4.76, focalLength35mm: 26, digitalZoomRatio: 1.5 }),
      ).toEqual({
        fovScale: 0.97,
        k1: -0.035,
        samples: 3,
        updatedAt: '2025-06-01T12:00:00.000Z',
      });
    });

    it('camera profiles: a JSON array in "tpg_pinpoint_camera_profiles", each preset as given, replaced by id at the end', async () => {
      fresh();
      const m = await load.camera();
      const main = {
        id: 'p1',
        name: 'Main',
        sensorWidthMm: 36,
        sensorHeightMm: 24,
        sensorLabel: '35mm-equivalent',
        focalMm: 26,
        equiv: true,
        updatedAt: '2025-06-01T12:00:00.000Z',
      };
      const tele = {
        id: 'p2',
        name: 'Tele',
        sensorWidthMm: 23.5,
        sensorHeightMm: 15.6,
        sensorLabel: 'APS-C',
        focalMm: 135,
        equiv: false,
        updatedAt: '2025-06-02T12:00:00.000Z',
      };
      m.saveCameraProfile(main);
      m.saveCameraProfile(tele);
      m.saveCameraProfile({ ...main, focalMm: 28 });
      expect([...storage.map.keys()]).toEqual(['tpg_pinpoint_camera_profiles']);
      expect(storage.getItem('tpg_pinpoint_camera_profiles')).toBe(
        '[{"id":"p2","name":"Tele","sensorWidthMm":23.5,"sensorHeightMm":15.6,"sensorLabel":"APS-C","focalMm":135,"equiv":false,"updatedAt":"2025-06-02T12:00:00.000Z"},' +
          '{"id":"p1","name":"Main","sensorWidthMm":36,"sensorHeightMm":24,"sensorLabel":"35mm-equivalent","focalMm":28,"equiv":true,"updatedAt":"2025-06-01T12:00:00.000Z"}]',
      );
      m.deleteCameraProfile('p2');
      expect(storage.getItem('tpg_pinpoint_camera_profiles')).toBe(
        '[{"id":"p1","name":"Main","sensorWidthMm":36,"sensorHeightMm":24,"sensorLabel":"35mm-equivalent","focalMm":28,"equiv":true,"updatedAt":"2025-06-01T12:00:00.000Z"}]',
      );
    });

    it('camera profiles: what the site has stored reads back, minus entries that are no preset', async () => {
      fresh();
      storage.setItem(
        'tpg_pinpoint_camera_profiles',
        '[{"id":"p3","name":"Wide","sensorWidthMm":6.17,"sensorHeightMm":4.55,"sensorLabel":"custom","focalMm":4.25,"equiv":false,"updatedAt":"2025-06-03T12:00:00.000Z"},{"id":"p4","name":"Broken","sensorWidthMm":0,"sensorHeightMm":24,"focalMm":50}]',
      );
      const m = await load.camera();
      expect(m.loadCameraProfiles()).toEqual([
        {
          id: 'p3',
          name: 'Wide',
          sensorWidthMm: 6.17,
          sensorHeightMm: 4.55,
          sensorLabel: 'custom',
          focalMm: 4.25,
          equiv: false,
          updatedAt: '2025-06-03T12:00:00.000Z',
        },
      ]);
    });
  });
}
