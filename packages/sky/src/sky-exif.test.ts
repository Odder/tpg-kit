import { describe, expect, it } from 'vitest';
import { appleAcceleration, deviceToCamera, interpret, parseOffset, photoInstant, timeSigmaS } from './sky-exif';

/** A minimal Apple MakerNote (big-endian) carrying AccelerationVector. */
function makerNote(v: [number, number, number], prefix = 7): Uint8Array {
  const head = new TextEncoder().encode('Apple iOS\0');
  const buf = new Uint8Array(prefix + 16 + 12 + 4 + 24);
  const at = prefix;
  buf.set(head, at);
  const dv = new DataView(buf.buffer, at);
  dv.setUint16(10, 1);
  buf[at + 12] = 0x4d;
  buf[at + 13] = 0x4d; // 'MM'
  dv.setUint16(14, 1);
  dv.setUint16(16, 0x0008);
  dv.setUint16(18, 10);
  dv.setUint32(20, 3);
  dv.setUint32(24, 32);
  v.forEach((x, k) => {
    dv.setInt32(32 + 8 * k, Math.round(x * 1e6));
    dv.setInt32(36 + 8 * k, 1e6);
  });
  return buf;
}

describe('sky metadata', () => {
  it('reads the iPhone accelerometer from the MakerNote', () => {
    const a = appleAcceleration(makerNote([-0.8412, 0.1035, 0.5317]))!;
    expect(a[0]).toBeCloseTo(-0.8412, 4);
    expect(a[2]).toBeCloseTo(0.5317, 4);
    expect(appleAcceleration(new Uint8Array(100))).toBeNull();
  });

  it('maps device "up" into the displayed image for each orientation', () => {
    // Landscape, tilted 15° up: up points to the top of the frame and forward.
    const land = deviceToCamera([-0.966, 0, 0.259], 1)!;
    expect(land[1]).toBeLessThan(-0.9);
    expect(land[2]).toBeCloseTo(0.259, 2);
    // Portrait (EXIF 6), held upright: up = toward the phone's top = −Y device.
    const port = deviceToCamera([0, -1, 0], 6)!;
    expect(port[0]).toBeCloseTo(0, 6);
    expect(port[1]).toBeCloseTo(-1, 6);
    // Upside-down landscape (EXIF 3) mirrors the landscape case.
    const flip = deviceToCamera([0.966, 0, 0.259], 3)!;
    expect(flip[1]).toBeLessThan(-0.9);
    expect(deviceToCamera([0, -1, 0], 2)).toBeNull();
    expect(deviceToCamera([0, -1, 0], 1, 'iPhone 16 Pro front camera 2.69mm')).toBeNull();
  });

  it('turns EXIF wall-clock + zone into the mid-exposure instant', () => {
    expect(parseOffset('-05:00')).toBe(-300);
    expect(parseOffset('+05:45')).toBe(345);
    const meta = interpret({
      DateTimeOriginal: '2026:03:14 22:41:09',
      OffsetTimeOriginal: '-05:00',
      SubSecTimeOriginal: '512',
      ExposureTime: 10,
      Make: 'Apple',
    });
    expect(meta.localTime).toBe('2026-03-14T22:41:09.512');
    expect(meta.isPhone).toBe(true);
    expect(photoInstant(meta.localTime!, meta.utcOffsetMin!, meta.exposureS).toISOString()).toBe('2026-03-15T03:41:14.512Z');
    expect(timeSigmaS({ isPhone: true, exposureS: 0 })).toBe(1);
    expect(timeSigmaS({ isPhone: false })).toBe(60);
  });

  it('derives the zone from the GPS clock when the photo has none', () => {
    const meta = interpret({ DateTimeOriginal: '2026:01:15 23:00:05', GPSDateStamp: '2026:01:15', GPSTimeStamp: [22, 0, 3] });
    expect(meta.utcOffsetMin).toBe(60);
    expect(meta.offsetSource).toBe('gps-clock');
  });
});

describe('sky metadata fallbacks', () => {
  it('uses IFD0 DateTime + SubSecTime when DateTimeOriginal is missing', () => {
    const meta = interpret({ DateTime: '2021:12:12 23:07:41', SubSecTime: '377', Make: 'Xiaomi', ExposureTime: 20 });
    expect(meta.localTime).toBe('2021-12-12T23:07:41.377');
    expect(meta.utcOffsetMin).toBeUndefined();
    expect(meta.isPhone).toBe(true);
  });
});
