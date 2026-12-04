/**
 * Camera model → physical sensor size.
 *
 * Standard EXIF carries the real focal length but NOT the sensor size, and
 * without the sensor size a focal length says nothing about field of view.
 * Make/Model are always present though, and a camera model pins down its
 * sensor format exactly — so a pattern table over model names lets us derive
 * the FOV from EXIF alone for the vast majority of dedicated cameras.
 *
 * Patterns are matched against a lowercased "make model" string, first hit
 * wins — so put the more specific rule (e.g. Canon's APS-C R models) above
 * the broader one (Canon's full-frame R series).
 */

export interface SensorSpec {
  widthMm: number;
  heightMm: number;
  label: string;
}

export const SENSOR_FORMATS = {
  fullFrame: { widthMm: 36, heightMm: 24, label: 'full frame' },
  apscCanon: { widthMm: 22.3, heightMm: 14.9, label: 'APS-C (Canon)' },
  apsc: { widthMm: 23.5, heightMm: 15.6, label: 'APS-C' },
  apsh: { widthMm: 27.9, heightMm: 18.6, label: 'APS-H' },
  m43: { widthMm: 17.3, heightMm: 13, label: 'Micro Four Thirds' },
  oneInch: { widthMm: 13.2, heightMm: 8.8, label: '1-inch' },
  mediumGfx: { widthMm: 43.8, heightMm: 32.9, label: 'medium format (44×33)' },
  /** Compacts, drones, action cams. */
  compact: { widthMm: 6.17, heightMm: 4.55, label: '1/2.3-inch (compact / drone)' },
  /**
   * Early-2010s phone main cameras (8MP era). These phones predate the
   * FocalLengthIn35mmFormat tag, so the model rules below are the only way
   * their EXIF yields a FOV.
   */
  phoneEarly: { widthMm: 4.54, heightMm: 3.42, label: '1/3.2-inch (early-2010s phone)' },
} as const satisfies Record<string, SensorSpec>;

const F = SENSOR_FORMATS;

const RULES: Array<[RegExp, SensorSpec]> = [
  // ── Canon ──
  [/eos[- ]?1d[- ]?(mark|mk)? ?(ii|iii|iv|n)?\b(?!.*x)/, F.apsh], // 1D II–IV (APS-H)
  [/eos[- ]?(1d ?x|1ds|5d|6d|ra?\b|r[3568]\b|rp\b)/, F.fullFrame],
  [/eos[- ]?r(7|10|50|100)\b/, F.apscCanon],
  [/eos[- ]?m\d*\b/, F.apscCanon],
  [/eos[- ]?(\d{1,4}d|7d|kiss|rebel)/, F.apscCanon], // 7D/xxD/xxxD/xxxxD, Rebel, Kiss
  [/powershot g\d+ ?x/, F.oneInch],
  // ── Nikon ──
  [/nikon.*\bd(1|2|3|4|5|6)\b/, F.fullFrame], // single-digit pro bodies
  [/nikon.*\bd(6\d{2}|7\d{2}|8\d{2}|df)\b/i, F.fullFrame],
  [/nikon.*\bd(4\d{2}|5\d{2}|3\d{3}|5\d{3}|7\d{3})\b/, F.apsc],
  [/nikon.*\bz ?(30|50|fc)\b/, F.apsc],
  // No trailing boundary: real model strings look like "Z 6_2", "Z7II".
  // Safe because the APS-C Z rule above catches Z 30/50/fc first.
  [/nikon.*\bz ?(5|6|7|8|9|f)/, F.fullFrame],
  // ── Sony ──
  [/ilce-?(7|9|1)\w*/, F.fullFrame], // A7/A9/A1 families
  [/ilce-?(5\d{3}|6\d{3})/, F.apsc], // A5xxx/A6xxx
  [/dsc-rx1\b|dsc-rx1r/, F.fullFrame],
  [/dsc-rx10|dsc-rx100/, F.oneInch],
  [/zv-1\b/, F.oneInch],
  [/zv-e10|ilme-fx30/, F.apsc],
  [/zv-e1|ilme-fx3\b/, F.fullFrame],
  // ── Fujifilm ──
  [/fujifilm.*gfx/, F.mediumGfx],
  [/fujifilm.*x-?[a-z]?\d/, F.apsc], // X-T4, X100V, X-Pro3, X-S10…
  // ── Micro Four Thirds (Olympus / OM System / Panasonic G) ──
  [/olympus|om digital|om-\d/, F.m43],
  [/panasonic.*(dmc-|dc-)?g/, F.m43],
  // ── Pentax ──
  [/pentax.*k-?1\b/, F.fullFrame],
  [/pentax.*k/, F.apsc],
  // ── Leica ──
  [/leica.*(m1[01]|m9|m8|sl|q\d?)/, F.fullFrame],
  // ── Old phones without FocalLengthIn35mmFormat (documented 1/3.2″ mains) ──
  [/htc one ?[sx]l?\b/, F.phoneEarly], // One S / One X / One XL
  [/gt-i9100|gt-i9300|galaxy s ?ii\b|galaxy s ?iii\b/, F.phoneEarly], // Galaxy S2 / S3
];

export function lookupSensor(make?: string, model?: string): SensorSpec | null {
  const key = `${make ?? ''} ${model ?? ''}`.toLowerCase().trim();
  if (!key) return null;
  for (const [pattern, spec] of RULES) {
    if (pattern.test(key)) return spec;
  }
  return null;
}
