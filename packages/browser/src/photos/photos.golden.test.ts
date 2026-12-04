// Equivalence with the recording (golden.test-utils.ts says how the digests were taken; the cases
// are in photos.golden.test-utils.ts): the lens and camera profiles, the decode client and
// openPhoto give the same values, stored bytes, posts, timers, busy messages, object URLs and
// canvas calls as recorded.
//
// openPhoto is handed createDecodeClient's decodeInWorker over the same scripted Worker. Without a
// decoder at all, openPhoto is checked in open-photo.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { digest } from '../golden.test-utils';
import {
  CAMERA_SEEDS,
  type CameraModule,
  DECODE_CLIENT_SEEDS,
  LENS_SEEDS,
  type LensModule,
  type MakeDecodeClient,
  type MakeOpenPhoto,
  OPEN_SEEDS,
  PROFILE_BACKENDS,
  cameraCase,
  decodeClientCase,
  decodeEndings,
  lensCase,
  openEndings,
  openPhotoCase,
  profileWritesRefused,
} from './photos.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const lens = async (): Promise<LensModule> => {
  vi.resetModules();
  return import('./lens-profile');
};
const camera = async (): Promise<CameraModule> => {
  vi.resetModules();
  return import('./camera-profiles');
};
const client: MakeDecodeClient = async (spawn) => {
  vi.resetModules();
  const { createDecodeClient } = await import('./decode-client');
  return createDecodeClient(spawn);
};
const open: MakeOpenPhoto = async (spawn) => {
  vi.resetModules();
  const { createDecodeClient } = await import('./decode-client');
  const { openPhoto, PhotoLoadError } = await import('./open-photo');
  const { decodeInWorker } = createDecodeClient(spawn);
  return { openPhoto: (file, onBusy) => openPhoto(file, onBusy, decodeInWorker), PhotoLoadError };
};

const golden = digestGoldens(import.meta.url);

describe('the photo code matches the recording', () => {
  it(`lens and camera profiles, ${LENS_SEEDS.length} + ${CAMERA_SEEDS.length} scripts on each of ${PROFILE_BACKENDS.join(' and ')}, through refused writes`, async () => {
    const before = profileWritesRefused();
    for (const backend of PROFILE_BACKENDS) {
      const got: string[] = [];
      for (const seed of LENS_SEEDS) got.push(digest(await lensCase(lens, backend, seed)));
      golden.check(got, 'GOLDEN', 'lens', backend);
      const cams: string[] = [];
      for (const seed of CAMERA_SEEDS) cams.push(digest(await cameraCase(camera, backend, seed)));
      golden.check(cams, 'GOLDEN', 'camera', backend);
    }
    // The full quota really refused writes, as many as in the recording.
    const refused = profileWritesRefused() - before;
    golden.check(refused, 'GOLDEN', 'refused');
    expect(refused).toBeGreaterThan(0);
  });

  it(`the decode client, ${DECODE_CLIENT_SEEDS.length} scripts, every way a job ends`, async () => {
    const got: string[] = [];
    for (const seed of DECODE_CLIENT_SEEDS) got.push(digest(await decodeClientCase(client, seed)));
    golden.check(got, 'GOLDEN', 'client');
    // Every ending happened, as often as in the recording.
    const endings = decodeEndings();
    golden.check(endings, 'GOLDEN', 'clientEndings');
    for (const ending of [
      'resolved',
      'rejected: Decoding timed out',
      'rejected: Decoder worker crashed',
      'rejected: Decoding failed',
      'spawn throws',
      'unreadable',
    ])
      expect(endings[ending], ending).toBeGreaterThan(0);
  });

  it(`openPhoto, ${OPEN_SEEDS.length} scripts`, async () => {
    const got: string[] = [];
    for (const seed of OPEN_SEEDS) got.push(digest(await openPhotoCase(open, seed)));
    golden.check(got, 'GOLDEN', 'open');
    golden.check(openEndings(), 'GOLDEN', 'openEndings');
  });
});
